from __future__ import annotations

import time
from pathlib import Path

import cv2
import numpy as np

from yanhe_engine.kernel.cache import StageCache
from yanhe_engine.kernel.config import AppConfig
from yanhe_engine.kernel.storage import LocalStore
from yanhe_engine.pipeline import slide_extractor
from yanhe_engine.pipeline.ppt_filter import evaluate_frame_is_ppt, is_visually_non_ppt


def _make_black_frame() -> np.ndarray:
    return np.zeros((360, 640, 3), dtype=np.uint8)


def _make_solid_blue_frame() -> np.ndarray:
    frame = np.zeros((360, 640, 3), dtype=np.uint8)
    frame[:, :] = (200, 40, 20)
    return frame


def _make_no_signal_frame() -> np.ndarray:
    frame = np.zeros((360, 640, 3), dtype=np.uint8)
    frame[:, :] = (12, 12, 18)
    cv2.rectangle(frame, (240, 155), (400, 205), (45, 45, 55), -1)
    cv2.putText(frame, "NO SIGNAL", (255, 188), cv2.FONT_HERSHEY_SIMPLEX, 0.75, (230, 230, 230), 2)
    return frame


def _make_desktop_frame() -> np.ndarray:
    frame = np.full((360, 640, 3), (110, 85, 65), dtype=np.uint8)
    # Bottom Windows taskbar strip (flat dark bar)
    frame[340:, :] = (28, 28, 32)
    cv2.rectangle(frame, (8, 344), (24, 356), (220, 180, 90), -1)
    # Small sparse desktop icons on left
    for y in (30, 85, 140):
        cv2.rectangle(frame, (24, y), (48, y + 24), (220, 220, 230), -1)
    return frame


def _make_ppt_frame(title: str, lines: list[str], variant: int = 0) -> np.ndarray:
    frame = np.full((360, 640, 3), (248, 248, 250), dtype=np.uint8)
    cv2.rectangle(frame, (0, 0), (640, 56), (32, 64, 120), -1)
    cv2.putText(frame, title, (28, 38), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (255, 255, 255), 2)
    if variant == 1:
        cv2.rectangle(frame, (360, 85), (600, 310), (40, 120, 180), -1)
        cv2.circle(frame, (480, 195), 65, (240, 220, 90), -1)
    elif variant == 2:
        cv2.rectangle(frame, (30, 220), (610, 330), (45, 75, 60), -1)
    for idx, line in enumerate(lines):
        y = 105 + idx * 45
        cv2.putText(frame, line, (40, y), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (25, 25, 30), 2)
        cv2.line(frame, (40, y + 10), (340 if variant == 1 else 560, y + 10), (200, 205, 215), 1)
    return frame


def test_opencv_visual_filter_blocks_junk_and_keeps_ppt() -> None:
    junk_frames = {
        "black": _make_black_frame(),
        "solid_blue": _make_solid_blue_frame(),
        "no_signal": _make_no_signal_frame(),
        "desktop": _make_desktop_frame(),
    }
    for name, img in junk_frames.items():
        bad, reason = is_visually_non_ppt(img)
        assert bad, f"{name} should be pre-filtered by OpenCV, got reason={reason}"

    ppt_frames = [
        _make_ppt_frame("Chapter 1 Linear Algebra", ["1. Matrix Rank and Basis", "2. Row Reduction Method", "3. Orthogonal Vectors"]),
        _make_ppt_frame("Chapter 2 Eigenvalues", ["1. Characteristic Polynomial", "2. Diagonalization", "3. Spectral Theorem"]),
        _make_ppt_frame("Chapter 3 SVD", ["1. Singular Value Decomposition", "2. Low Rank Approximation", "3. PCA Link"]),
    ]
    for idx, img in enumerate(ppt_frames, 1):
        bad, reason = is_visually_non_ppt(img)
        assert not bad, f"PPT {idx} falsely rejected: {reason}"
        ev = evaluate_frame_is_ppt(img, "Chapter Linear Algebra Matrix Rank Eigenvalues", enable_filter=True)
        assert ev.is_ppt


def test_parallel_ocr_speedup_and_ordered_output(tmp_path: Path, monkeypatch) -> None:
    video_path = tmp_path / "lecture_sample.mp4"
    writer = cv2.VideoWriter(str(video_path), cv2.VideoWriter_fourcc(*"mp4v"), 1.0, (640, 360))
    assert writer.isOpened()

    # Sequence: 3s black -> 4s PPT1 -> 3s No Signal -> 4s PPT2 -> 3s Desktop -> 4s PPT3
    frames_seq = (
        [_make_black_frame()] * 3
        + [_make_ppt_frame("Slide 1 Matrix", ["Matrix Rank", "Linear Independence", "Column Space"], variant=0)] * 4
        + [_make_no_signal_frame()] * 3
        + [_make_ppt_frame("Slide 2 Determinant", ["Laplace Expansion", "Invertibility", "Cramer Rule"], variant=1)] * 4
        + [_make_desktop_frame()] * 3
        + [_make_ppt_frame("Slide 3 Eigenvalue", ["Characteristic Eq", "Trace and Det", "Diagonal Form"], variant=2)] * 4
    )
    for f in frames_seq:
        writer.write(f)
    writer.release()

    # Simulate realistic per-frame OCR latency (0.18s)
    def fake_ocr_task(bgr: np.ndarray, use_gpu: bool) -> str:
        time.sleep(0.18)
        # Identify slide by top-region brightness/hash
        mean_val = int(np.mean(bgr[80:280, 40:580]))
        return f"Lecture Slide Content Key={mean_val}"

    monkeypatch.setattr(slide_extractor, "_run_ocr_task", fake_ocr_task)

    # Baseline simulation: serial 6 frames (3 junk + 3 PPT) without visual pre-filter = 6 * 0.18s = 1.08s
    serial_simulated_sec = 6 * 0.18

    store = LocalStore(tmp_path / "dl")
    sess = store.session_paths("2026-2027-1", "线性代数", "第01讲")
    cfg = AppConfig()
    cfg.hardware.prefer_gpu = False
    cfg.slides.sample_fps = 1.0
    cache = StageCache(sess.cache)

    t0 = time.perf_counter()
    res = slide_extractor.extract_slides_stage(
        video_path=video_path,
        session_paths=sess,
        cfg=cfg,
        cache=cache,
        slide_fp="fp_test_ppt_3",
        slides_index_path=sess.slides / "slides_index.json",
        slides_ocr_path=sess.slides / "slides_ocr.md",
        emit=lambda *args, **kwargs: None,
    )
    parallel_sec = time.perf_counter() - t0
    speedup = serial_simulated_sec / max(0.01, parallel_sec)

    print(
        f"\n[PPT 过滤与并行对比] 改造前串行预估={serial_simulated_sec:.2f}s (6帧全送OCR) | "
        f"改造后(OpenCV预过滤+3线程OCR)={parallel_sec:.2f}s (加速 {speedup:.2f}x) | "
        f"有效PPT={res.unique_slides}页, 拦截非PPT={res.non_ppt_filtered}帧"
    )
    assert res.unique_slides == 3
    assert res.non_ppt_filtered >= 3
    assert parallel_sec < serial_simulated_sec
