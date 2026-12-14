"""Tests for filtering embedded/playback video frames from PPTs and exporting standalone clips."""

from __future__ import annotations

import json
from pathlib import Path

import cv2
import numpy as np
import pytest

from yanhe_engine.kernel.cache import StageCache
from yanhe_engine.kernel.config import AppConfig
from yanhe_engine.kernel.storage import LocalStore
from yanhe_engine.pipeline import slide_extractor
from yanhe_engine.pipeline.ppt_filter import compute_color_entropy, evaluate_frame_is_ppt


def _make_slide_frame(title: str, variant: int = 0) -> np.ndarray:
    if variant == 0:
        img = np.full((360, 640, 3), 245, dtype=np.uint8)
        cv2.rectangle(img, (24, 24), (616, 84), (160, 60, 30), -1)
        cv2.putText(img, title, (40, 65), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (255, 255, 255), 2)
        for k in range(3):
            cv2.putText(img, f"Keypoint {k+1}: Matrix Rank & Span", (50, 140 + k * 50), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (25, 25, 25), 2)
        return img
    img = np.full((360, 640, 3), 232, dtype=np.uint8)
    cv2.rectangle(img, (20, 20), (220, 340), (30, 110, 50), -1)
    cv2.putText(img, title, (240, 80), cv2.FONT_HERSHEY_SIMPLEX, 0.85, (20, 20, 20), 2)
    cv2.circle(img, (440, 220), 65, (40, 80, 160), 3)
    return img


def _make_natural_video_frame(seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    # High-entropy smooth gradient + colorful moving shapes simulating natural video playback
    x = np.linspace(0, 255, 640, dtype=np.uint8)
    y = np.linspace(0, 255, 360, dtype=np.uint8)[:, None]
    base = np.stack([
        np.tile(x, (360, 1)),
        np.tile(y, (1, 640)),
        ((np.tile(x, (360, 1)).astype(np.int32) + np.tile(y, (1, 640)).astype(np.int32) + seed * 37) % 256).astype(np.uint8),
    ], axis=-1)
    noise = rng.integers(0, 45, size=(360, 640, 3), dtype=np.uint8)
    frame = cv2.add(base, noise)
    cx = 80 + (seed * 55) % 480
    cy = 80 + (seed * 33) % 200
    cv2.circle(frame, (cx, cy), 48, (30, 210, 240), -1)
    return frame


def test_evaluate_frame_blocks_high_entropy_no_text_video_frame() -> None:
    v_frame = _make_natural_video_frame(1)
    assert compute_color_entropy(v_frame) >= 6.4
    ev = evaluate_frame_is_ppt(v_frame, ocr_text="", enable_filter=True)
    assert not ev.is_ppt
    assert ev.reason == "video_playback_frame"


def test_extract_slides_filters_playback_video_and_exports_clip(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    video_path = tmp_path / "lecture_with_video.mp4"
    writer = cv2.VideoWriter(str(video_path), cv2.VideoWriter_fourcc(*"mp4v"), 1.0, (640, 360))
    assert writer.isOpened()

    # 4s Slide 1 -> 6s continuous dynamic natural video -> 4s Slide 2
    for _ in range(4):
        writer.write(_make_slide_frame("Slide 1 Introduction", variant=0))
    for s in range(6):
        writer.write(_make_natural_video_frame(s + 1))
    for _ in range(4):
        writer.write(_make_slide_frame("Slide 2 Conclusion", variant=1))
    writer.release()

    def fake_ocr_task(bgr: np.ndarray, use_gpu: bool) -> str:
        top_mean = int(np.mean(bgr[30:70, 40:200, 0]))
        if top_mean > 100:
            return "Slide 1 Introduction Matrix Rank Span"
        return "Slide 2 Conclusion Eigenvalue Basis"

    monkeypatch.setattr(slide_extractor, "_run_ocr_task", fake_ocr_task)

    store = LocalStore(tmp_path / "dl")
    sess = store.session_paths("2026-2027-1", "高等数学", "第1周 星期一 第1大节")
    cfg = AppConfig()
    cfg.hardware.prefer_gpu = False
    cfg.slides.sample_fps = 1.0

    res = slide_extractor.extract_slides_stage(
        video_path=video_path,
        session_paths=sess,
        cfg=cfg,
        cache=StageCache(sess.cache),
        slide_fp="fp_vid_clip",
        slides_index_path=sess.slides / "slides_index.json",
        slides_ocr_path=sess.slides / "slides_ocr.md",
        emit=lambda *args, **kwargs: None,
    )

    assert res.unique_slides == 2
    assert res.video_clips and len(res.video_clips) == 1
    clip = res.video_clips[0]
    assert clip["after_slide_id"] == "slide_001"
    assert (sess.slides / clip["file"]).exists()
    saved_idx = json.loads((sess.slides / "slides_index.json").read_text(encoding="utf-8"))
    assert len(saved_idx["video_clips"]) == 1


def test_merge_and_export_video_clips_does_not_merge_distant_same_slide_fragments(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import subprocess

    vid = tmp_path / "vga.mp4"
    vid.write_bytes(b"fake")
    slides_dir = tmp_path / "slides"
    slides_dir.mkdir()

    def fake_run(cmd, **kwargs):
        out_path = Path(cmd[-1])
        out_path.write_bytes(b"0" * 2048)

    monkeypatch.setattr(subprocess, "run", fake_run)

    raw_spans = [
        # 相邻两段（间隔 2s <= 4s）应合并为 1 段
        {"start_sec": 1124.0, "end_sec": 1132.0, "after_slide_id": "slide_005"},
        {"start_sec": 1134.0, "end_sec": 1142.0, "after_slide_id": "slide_005"},
        # 相隔超过 1 分钟的同页碎片绝不硬拼
        {"start_sec": 1204.0, "end_sec": 1212.0, "after_slide_id": "slide_005"},
        {"start_sec": 1508.0, "end_sec": 1516.0, "after_slide_id": "slide_005"},
        {"start_sec": 2100.0, "end_sec": 2120.0, "after_slide_id": "slide_012"},
    ]
    clips = slide_extractor._merge_and_export_video_clips(
        raw_spans,
        video_path=vid,
        slides_dir=slides_dir,
        duration_sec=3000.0,
    )
    assert len(clips) == 4
    assert clips[0]["after_slide_id"] == "slide_005"
    assert clips[0]["start_sec"] == 1124.0
    assert clips[0]["end_sec"] == 1142.0
    assert clips[1]["start_sec"] == 1204.0
    assert clips[2]["start_sec"] == 1508.0
    assert clips[3]["after_slide_id"] == "slide_012"


def test_export_interleaves_video_clip_thumbs_and_keeps_short_text_slides(tmp_path: Path) -> None:
    from yanhe_engine.pipeline.exporter import _ordered_slide_export_entries, export_slides_pdf
    from yanhe_engine.pipeline.ppt_filter import GlobalSlideDeduplicator

    slides_dir = tmp_path / "slides"
    slides_dir.mkdir()
    cv2.imwrite(str(slides_dir / "slide_001.png"), _make_slide_frame("Slide 1"))
    cv2.imwrite(str(slides_dir / "slide_002.png"), _make_slide_frame("Slide 2"))
    cv2.imwrite(str(slides_dir / "clip_001_thumb.png"), _make_natural_video_frame(1))
    (slides_dir / "slides_index.json").write_text(
        json.dumps(
            {
                "slides": [
                    {"slide_id": "slide_001", "image": "slide_001.png", "ocr_text": "Page 1"},
                    {"slide_id": "slide_002", "image": "slide_002.png", "ocr_text": "Page 2"},
                ],
                "video_clips": [
                    {
                        "clip_id": "clip_001",
                        "file": "clip_001.mp4",
                        "thumb": "clip_001_thumb.png",
                        "after_slide_id": "slide_001",
                    }
                ],
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    entries = _ordered_slide_export_entries(slides_dir)
    assert [e["path"].name for e in entries] == ["slide_001.png", "clip_001_thumb.png", "slide_002.png"]
    out_pdf = slides_dir / "slides.pdf"
    export_slides_pdf(slides_dir, out_pdf)
    assert out_pdf.exists() and out_pdf.stat().st_size > 1000

    # Short-lived text-bearing slide (0.8s, >=4 tokens) must NOT be pruned
    dedup = GlobalSlideDeduplicator()
    p1 = tmp_path / "s1.png"
    p2 = tmp_path / "s2.png"
    p1.write_bytes(b"1")
    p2.write_bytes(b"2")
    dedup.register_observation(
        phash_str="0000000000000000",
        ocr_text="Overview Introduction Outline Summary",
        image_path=p1,
        start_sec=0.0,
        end_sec=0.8,
    )
    dedup.register_observation(
        phash_str="ffffffffffffffff",
        ocr_text="Chapter One Matrix Theory Basics",
        image_path=p2,
        start_sec=1.0,
        end_sec=10.0,
    )
    pruned = dedup.prune_transient_slides(min_duration_sec=1.2)
    assert pruned == 0
    assert len(dedup.slides) == 2
