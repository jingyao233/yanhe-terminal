"""Slide extraction, parallel RapidOCR recognition, visual pre-filtering, and checkpoint-based deduplication."""

from __future__ import annotations

import json
import threading
from collections import deque
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Callable

import cv2
import numpy as np

from yanhe_engine.hardware.gpu import probe_hardware
from yanhe_engine.kernel.cache import StageCache
from yanhe_engine.kernel.cancel import PipelineCancelledError
from yanhe_engine.kernel.config import AppConfig
from yanhe_engine.kernel.jsonio import load_json_or
from yanhe_engine.kernel.storage import SessionPaths
from yanhe_engine.pipeline.ppt_filter import (
    CanonicalSlide,
    GlobalSlideDeduplicator,
    SlideSegment,
    _has_windows_taskbar,
    compute_color_entropy,
    crop_black_borders,
    evaluate_frame_is_ppt,
    has_taskbar_non_ppt_evidence,
    is_visually_non_ppt,
    normalize_ocr_tokens,
)
from yanhe_engine.pipeline.video_frames import open_video_frame_stream

_MAX_OCR_WORKERS = 3
_MAX_IN_FLIGHT_FRAMES = 6

# 分步动画（表格、图注逐条点出来）在 64x36 缩略图 + 8x8 指纹上几乎看不出变化——实测同一页
# 多出一整张细线表格，两个旧指标只有 1.55~3.34 和 2~3，都低于原门槛（3.5 / 4），于是引擎
# 认为“画面没变”，第一张只认到半页字的截图就被永久留下了。这里同页在屏期间再挂一把细尺子。
_PAGE_DRIFT_SIZE = (640, 360)
_PAGE_DRIFT_THRESHOLD = 2.0
_PAGE_DRIFT_STABLE_FRAMES = 2
_MAX_REFRESH_PER_SLIDE = 5
_OCR_MAX_INPUT_WIDTH = 1440
_MIN_REFRESH_INTERVAL_SEC = 2.0


class OcrEngineWrapper:
    """Lazy-loaded RapidOCR wrapper supporting CUDA / DirectML / CPU."""

    def __init__(self, use_gpu: bool = True) -> None:
        self.use_gpu = use_gpu
        self._ocr: Any = None
        self._lock = threading.Lock()
        self.active_backend = "cpu"

    def _ensure_loaded(self) -> None:
        if self._ocr is not None:
            return
        from rapidocr_onnxruntime import RapidOCR  # type: ignore

        hw = probe_hardware(prefer_gpu=self.use_gpu)
        use_cuda = hw.backend == "cuda" and "CUDAExecutionProvider" in hw.onnx_providers
        use_dml = hw.backend == "directml" and "DmlExecutionProvider" in hw.onnx_providers
        try:
            self._ocr = RapidOCR(
                det_use_cuda=use_cuda,
                cls_use_cuda=use_cuda,
                rec_use_cuda=use_cuda,
                det_use_dml=use_dml,
                cls_use_dml=use_dml,
                rec_use_dml=use_dml,
            )
            self.active_backend = "cuda" if use_cuda else ("directml" if use_dml else "cpu")
        except Exception:
            self._ocr = RapidOCR()
            self.active_backend = "cpu"

    def extract_text(self, bgr: np.ndarray) -> str:
        ocr_input = bgr
        if bgr is not None and bgr.size > 0 and bgr.shape[1] > _OCR_MAX_INPUT_WIDTH:
            new_h = max(2, int(round(bgr.shape[0] * (_OCR_MAX_INPUT_WIDTH / bgr.shape[1]))))
            ocr_input = cv2.resize(bgr, (_OCR_MAX_INPUT_WIDTH, new_h), interpolation=cv2.INTER_AREA)
        with self._lock:
            self._ensure_loaded()
            res, _ = self._ocr(ocr_input)
        if not res:
            return ""
        return "\n".join(str(item[1]) for item in res if len(item) >= 2 and item[1])


_OCR_CACHE: dict[bool, OcrEngineWrapper] = {}
_THREAD_LOCAL_OCR = threading.local()


def get_ocr_engine(use_gpu: bool) -> OcrEngineWrapper:
    if use_gpu not in _OCR_CACHE:
        _OCR_CACHE[use_gpu] = OcrEngineWrapper(use_gpu=use_gpu)
    return _OCR_CACHE[use_gpu]


def _get_thread_ocr_engine(use_gpu: bool) -> OcrEngineWrapper:
    """Return a per-thread OcrEngineWrapper instance so 3 worker threads run RapidOCR safely."""
    engines: dict[bool, OcrEngineWrapper] | None = getattr(_THREAD_LOCAL_OCR, "engines", None)
    if engines is None:
        engines = {}
        _THREAD_LOCAL_OCR.engines = engines
    if use_gpu not in engines:
        engines[use_gpu] = OcrEngineWrapper(use_gpu=use_gpu)
    return engines[use_gpu]


def _resolve_ocr_worker_count(use_gpu: bool) -> int:
    """DirectML crashes under multi-thread concurrent OrtInferSession calls; serialize it to 1 worker."""
    hw = probe_hardware(prefer_gpu=use_gpu)
    if hw.backend == "directml":
        return 1
    return _MAX_OCR_WORKERS


def _run_ocr_task(bgr: np.ndarray, use_gpu: bool) -> str:
    engine = get_ocr_engine(use_gpu) if _resolve_ocr_worker_count(use_gpu) == 1 else _get_thread_ocr_engine(use_gpu)
    return engine.extract_text(bgr)


@dataclass
class SlideExtractionResult:
    total_sampled: int
    non_ppt_filtered: int
    revisit_merged: int
    unique_slides: int
    all_ocr_texts: list[str]
    cache_hit_slides: bool
    video_clips: list[dict[str, Any]] | None = None


def _is_real_video_motion(
    video_path: Path,
    start_sec: float,
    end_sec: float,
    *,
    samples: int = 5,
    min_active_ratio: float = 0.45,
    diff_threshold: float = 4.5,
) -> bool:
    """Verify a candidate span actually shows continuous video motion rather than a static PPT slide/animation."""
    dur = end_sec - start_sec
    if dur < 6.0 or not video_path.exists():
        return False
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return True
    try:
        prev_gray: Any = None
        active_steps = 0
        total_steps = 0
        step_sec = dur / max(2, samples)
        for i in range(samples):
            t_ms = (start_sec + step_sec * (i + 0.5)) * 1000.0
            cap.set(cv2.CAP_PROP_POS_MSEC, max(0.0, t_ms))
            ok, frame = cap.read()
            if not ok or frame is None:
                continue
            gray = cv2.resize(cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY), (160, 90))
            if prev_gray is not None:
                mean_diff = float(np.mean(np.abs(gray.astype(np.float32) - prev_gray.astype(np.float32))))
                total_steps += 1
                if mean_diff >= diff_threshold:
                    active_steps += 1
            prev_gray = gray
        if total_steps == 0:
            return True
        return (active_steps / total_steps) >= min_active_ratio
    except Exception:
        return True
    finally:
        cap.release()


def _merge_and_export_video_clips(
    raw_spans: list[dict[str, Any]],
    *,
    video_path: Path,
    slides_dir: Path,
    duration_sec: float,
) -> list[dict[str, Any]]:
    """Merge adjacent detected video playback spans (>= 6s with real continuous motion) and export mp4 clips."""
    if not raw_spans or not video_path.exists():
        return []
    ordered = sorted(raw_spans, key=lambda x: float(x["start_sec"]))
    merged: list[dict[str, Any]] = []
    for sp in ordered:
        st = max(0.0, float(sp["start_sec"]))
        en = min(duration_sec, float(sp["end_sec"])) if duration_sec > 0 else float(sp["end_sec"])
        if en <= st:
            continue
        if merged and (st - merged[-1]["end_sec"] <= 4.0):
            merged[-1]["end_sec"] = max(merged[-1]["end_sec"], en)
        else:
            merged.append(
                {
                    "start_sec": round(st, 2),
                    "end_sec": round(en, 2),
                    "after_slide_id": sp.get("after_slide_id"),
                }
            )

    valid = [
        m
        for m in merged
        if (m["end_sec"] - m["start_sec"]) >= 6.0
        and _is_real_video_motion(video_path, float(m["start_sec"]), float(m["end_sec"]))
    ][:12]
    if not valid:
        return []

    import subprocess
    import imageio_ffmpeg  # type: ignore

    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    for old_clip in slides_dir.glob("clip_*.mp4"):
        old_clip.unlink(missing_ok=True)
    for old_thumb in slides_dir.glob("clip_*_thumb.png"):
        old_thumb.unlink(missing_ok=True)

    exported: list[dict[str, Any]] = []
    for idx, item in enumerate(valid, start=1):
        clip_id = f"clip_{idx:03d}"
        out_mp4 = slides_dir / f"{clip_id}.mp4"
        thumb_png = slides_dir / f"{clip_id}_thumb.png"
        dur = min(900.0, max(1.0, float(item["end_sec"]) - float(item["start_sec"])))
        try:
            subprocess.run(
                [
                    ffmpeg_exe,
                    "-y",
                    "-ss",
                    f"{item['start_sec']:.2f}",
                    "-t",
                    f"{dur:.2f}",
                    "-i",
                    str(video_path),
                    "-c:v",
                    "libx264",
                    "-preset",
                    "ultrafast",
                    "-crf",
                    "26",
                    "-c:a",
                    "aac",
                    "-movflags",
                    "+faststart",
                    str(out_mp4),
                ],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=True,
                timeout=180,
            )
            if out_mp4.exists() and out_mp4.stat().st_size > 1024:
                thumb_name = ""
                try:
                    c_cap = cv2.VideoCapture(str(out_mp4))
                    if c_cap.isOpened():
                        c_cap.set(cv2.CAP_PROP_POS_MSEC, dur * 350.0)
                        ok_t, t_frame = c_cap.read()
                        if not ok_t:
                            c_cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                            ok_t, t_frame = c_cap.read()
                        if ok_t and t_frame is not None and t_frame.size > 0:
                            ok_enc, enc_buf = cv2.imencode(".png", crop_black_borders(t_frame))
                            if ok_enc:
                                thumb_png.write_bytes(enc_buf.tobytes())
                                thumb_name = thumb_png.name
                    c_cap.release()
                except Exception:
                    thumb_name = ""
                entry: dict[str, Any] = {
                    "clip_id": clip_id,
                    "file": out_mp4.name,
                    "start_sec": round(float(item["start_sec"]), 2),
                    "end_sec": round(float(item["start_sec"]) + dur, 2),
                    "duration_sec": round(dur, 1),
                    "after_slide_id": item.get("after_slide_id"),
                }
                if thumb_name:
                    entry["thumb"] = thumb_name
                exported.append(entry)
        except Exception:
            out_mp4.unlink(missing_ok=True)
            continue
    return exported


def extract_slides_stage(
    *,
    video_path: Path,
    session_paths: SessionPaths,
    cfg: AppConfig,
    cache: StageCache,
    slide_fp: str,
    slides_index_path: Path,
    slides_ocr_path: Path,
    emit: Callable[..., None],
    cancel_event: threading.Event | None = None,
) -> SlideExtractionResult:
    """Run single-thread video frame sampling + bounded 3-thread RapidOCR + ordered dedup."""
    total_sampled = 0
    non_ppt_filtered = 0
    revisit_merged = 0
    unique_slides = 0
    all_ocr_texts: list[str] = []
    cache_hit_slides = False

    if cache.is_valid("slides", slide_fp, [slides_index_path, slides_ocr_path]):
        cache_hit_slides = True
        saved = load_json_or(slides_index_path, {"slides": []})
        unique_slides = len(saved.get("slides", []))
        all_ocr_texts = [s.get("ocr_text", "") for s in saved.get("slides", [])]
        emit("slides", 70.0, f"命中阶段缓存，复用 {unique_slides} 页去重 PPT", cache_hit=True)
        return SlideExtractionResult(
            total_sampled=0,
            non_ppt_filtered=0,
            revisit_merged=0,
            unique_slides=unique_slides,
            all_ocr_texts=all_ocr_texts,
            cache_hit_slides=True,
        )

    from PIL import Image

    ckpt_path = session_paths.cache / "slides_ckpt.json"
    resume_sec = 0.0
    prev_thumb: np.ndarray | None = None
    prev_dhash: int | None = None
    last_submitted_thumb: np.ndarray | None = None
    last_submitted_dhash: int | None = None
    last_valid_slide: CanonicalSlide | None = None
    pending_change_sec: float | None = None
    # 同一页在屏期间“补拍”用的状态：基准画面、本页已补拍次数、本课已补拍总次数。
    page_settled_fine: np.ndarray | None = None
    slide_refresh_count = 0
    session_refresh_count = 0
    last_refresh_sec = 0.0
    drift_hits = 0

    dedup = GlobalSlideDeduplicator(
        phash_threshold=cfg.slides.phash_threshold,
        text_jaccard_threshold=cfg.slides.text_jaccard_threshold,
    )

    restored = False
    if ckpt_path.exists():
        try:
            ckpt = load_json_or(ckpt_path, {})
            if ckpt.get("fingerprint") == slide_fp and float(ckpt.get("last_sec", 0.0)) > 0:
                resume_sec = float(ckpt["last_sec"])
                non_ppt_filtered = int(ckpt.get("non_ppt_filtered", 0))
                revisit_merged = int(ckpt.get("revisit_merged", 0))
                for item in ckpt.get("slides", []):
                    img_p = session_paths.slides / item["image"]
                    if not img_p.exists():
                        continue
                    rec = CanonicalSlide(
                        slide_id=item["slide_id"],
                        image_path=img_p,
                        phash=item["phash"],
                        ocr_text=item.get("ocr_text", ""),
                        normalized_tokens=normalize_ocr_tokens(item.get("ocr_text", "")),
                        segments=[
                            SlideSegment(start_sec=float(sg["start_sec"]), end_sec=float(sg["end_sec"]))
                            for sg in item.get("segments", [])
                        ],
                    )
                    dedup.slides.append(rec)
                    all_ocr_texts.append(rec.ocr_text)
                if dedup.slides:
                    last_valid_slide = dedup.slides[-1]
                restored = True
                emit(
                    "slides",
                    8.0,
                    f"断点续跑：从 {int(resume_sec)}s 继续（已恢复 {len(dedup.slides)} 页 PPT）",
                )
        except Exception:
            restored = False

    if not restored:
        for old_png in session_paths.slides.glob("slide_*.png"):
            old_png.unlink(missing_ok=True)

    emit("slides", 3.0, "正在解析视频流并初始化 PPT 视觉分析引擎...")
    frame_iter, duration_sec = open_video_frame_stream(
        video_path=video_path,
        sample_fps=cfg.slides.sample_fps,
        prefer_gpu=cfg.hardware.prefer_gpu,
        start_sec=resume_sec,
    )
    emit(
        "slides",
        4.5,
        f"视频流就绪（总长 {max(0, int(duration_sec // 60))} 分钟），开始扫描 PPT 帧...",
    )

    max_session_refresh = max(60, int(duration_sec / 45.0)) if duration_sec > 0 else 120
    sample_interval = 1.0 / max(0.2, cfg.slides.sample_fps)
    # Each entry: [obs_start, obs_end, clean_frame, future]
    pending_futures: deque[list[Any]] = deque()
    last_drained_sec = resume_sec
    detected_video_spans: list[dict[str, Any]] = []
    dynamic_motion_start: float | None = None
    last_motion_sec: float | None = None
    last_pending_frame: np.ndarray | None = None
    last_pending_sec: float = 0.0

    def _save_ckpt(ckpt_sec: float) -> None:
        try:
            ckpt_payload = {
                "fingerprint": slide_fp,
                "last_sec": round(ckpt_sec, 2),
                "non_ppt_filtered": non_ppt_filtered,
                "revisit_merged": revisit_merged,
                "slides": [
                    {
                        "slide_id": s.slide_id,
                        "image": s.image_path.name,
                        "phash": s.phash,
                        "ocr_text": s.ocr_text,
                        "segments": [asdict(seg) for seg in s.segments],
                    }
                    for s in dedup.slides
                ],
            }
            ckpt_path.write_text(json.dumps(ckpt_payload, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass

    def _drain_oldest() -> None:
        nonlocal non_ppt_filtered, revisit_merged, last_valid_slide, last_drained_sec
        entry = pending_futures.popleft()
        obs_start, obs_end, clean_frame, fut = entry[0], entry[1], entry[2], entry[3]
        refresh_target: CanonicalSlide | None = entry[4] if len(entry) > 4 else None
        has_taskbar: bool | None = entry[5] if len(entry) > 5 else None
        ocr_text = fut.result()
        eval_res = evaluate_frame_is_ppt(
            clean_frame,
            ocr_text,
            enable_filter=cfg.slides.non_ppt_filter_enabled,
        )
        if (
            cfg.slides.non_ppt_filter_enabled
            and eval_res.is_ppt
            and has_taskbar_non_ppt_evidence(bool(has_taskbar), ocr_text)
        ):
            eval_res = type(eval_res)(False, "windows_taskbar_detected", 0.2, eval_res.phash, eval_res.normalized_text)
        if refresh_target is not None:
            # 这一帧是“同一页动画播完后的补拍”：只在明显更完整时替换文字与截图。
            if eval_res.is_ppt and dedup.refresh_slide_text(
                refresh_target, ocr_text=ocr_text, phash_str=eval_res.phash
            ):
                ok, buf = cv2.imencode(".png", clean_frame)
                if ok:
                    try:
                        refresh_target.image_path.write_bytes(buf.tobytes())
                    except Exception:
                        pass
            # 补拍的这一帧同样属于这一页在屏时间，别把窗口截断在补拍时刻。
            if refresh_target.segments:
                refresh_target.segments[-1].end_sec = max(refresh_target.segments[-1].end_sec, obs_end)
            last_drained_sec = max(last_drained_sec, obs_end)
            return
        if not eval_res.is_ppt:
            non_ppt_filtered += 1
            if eval_res.reason == "video_playback_frame":
                detected_video_spans.append(
                    {
                        "start_sec": obs_start,
                        "end_sec": obs_end,
                        "after_slide_id": last_valid_slide.slide_id if last_valid_slide else None,
                    }
                )
        else:
            if last_valid_slide is not None and dedup.is_progressive_step_of(
                last_valid_slide, eval_res.phash, ocr_text
            ):
                ok, buf = cv2.imencode(".png", clean_frame)
                if ok:
                    try:
                        last_valid_slide.image_path.write_bytes(buf.tobytes())
                    except Exception:
                        pass
                dedup.upgrade_progressive_slide(
                    last_valid_slide,
                    phash_str=eval_res.phash,
                    ocr_text=ocr_text,
                    start_sec=obs_start,
                    end_sec=obs_end,
                )
            else:
                slide_num = len(dedup.slides) + 1
                img_path = session_paths.slides / f"slide_{slide_num:03d}.png"
                slide, is_new = dedup.register_observation(
                    phash_str=eval_res.phash,
                    ocr_text=ocr_text,
                    image_path=img_path,
                    start_sec=obs_start,
                    end_sec=obs_end,
                )
                if is_new:
                    ok, buf = cv2.imencode(".png", clean_frame)
                    if ok:
                        img_path.write_bytes(buf.tobytes())
                    else:
                        Image.fromarray(cv2.cvtColor(clean_frame, cv2.COLOR_BGR2RGB)).save(img_path)
                else:
                    if last_valid_slide is not None and last_valid_slide.slide_id != slide.slide_id:
                        revisit_merged += 1
                last_valid_slide = slide
        last_drained_sec = max(last_drained_sec, obs_end)

    ocr_workers = _resolve_ocr_worker_count(cfg.hardware.prefer_gpu)
    max_in_flight = 2 if ocr_workers == 1 else _MAX_IN_FLIGHT_FRAMES
    with ThreadPoolExecutor(max_workers=ocr_workers) as ocr_pool:
        for cur_sec, frame in frame_iter:
            if cancel_event is not None and cancel_event.is_set():
                if last_drained_sec > resume_sec:
                    _save_ckpt(last_drained_sec)
                raise PipelineCancelledError("任务已被用户手动终止")
            total_sampled += 1

            gray_full = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            gray_small = cv2.resize(gray_full, (64, 36))
            cur_fine = cv2.resize(gray_full, _PAGE_DRIFT_SIZE)
            dh_img = cv2.resize(gray_small, (9, 8))
            bits = (dh_img[:, 1:] > dh_img[:, :-1]).flatten()
            cur_dhash = int(np.packbits(bits).view(np.uint64)[0])

            should_submit_ocr = False
            if prev_thumb is None or prev_dhash is None:
                prev_thumb = gray_small
                prev_dhash = cur_dhash
                pending_change_sec = cur_sec
            else:
                frame_motion = cv2.mean(cv2.absdiff(gray_small, prev_thumb))[0]
                frame_dhash_dist = (cur_dhash ^ prev_dhash).bit_count()
                prev_thumb = gray_small
                prev_dhash = cur_dhash

                if frame_motion >= 3.5 or frame_dhash_dist > 4:
                    if pending_change_sec is None:
                        pending_change_sec = cur_sec
                    if dynamic_motion_start is None:
                        dynamic_motion_start = cur_sec
                    last_motion_sec = cur_sec
                    last_pending_frame = frame
                    last_pending_sec = cur_sec
                    # Force-sample animated or subtly changing PPT slides after 2s, but skip high-entropy natural video playback
                    if cur_sec - pending_change_sec >= 2.0 and compute_color_entropy(frame) < 6.4:
                        should_submit_ocr = True
                        pending_change_sec = cur_sec
                else:
                    if dynamic_motion_start is not None and last_motion_sec is not None:
                        if last_motion_sec - dynamic_motion_start >= 4.0:
                            detected_video_spans.append(
                                {
                                    "start_sec": dynamic_motion_start,
                                    "end_sec": last_motion_sec,
                                    "after_slide_id": last_valid_slide.slide_id if last_valid_slide else None,
                                }
                            )
                            pending_change_sec = cur_sec
                    dynamic_motion_start = None
                    last_motion_sec = None
                    if last_submitted_thumb is not None and last_submitted_dhash is not None:
                        reg_diff = cv2.mean(cv2.absdiff(gray_small, last_submitted_thumb))[0]
                        reg_dhash_dist = (cur_dhash ^ last_submitted_dhash).bit_count()
                        if reg_diff < 2.2 and reg_dhash_dist <= 3:
                            # 跟上次提交的画面基本一致 —— 那才有资格是“同一页动画又多了内容”。
                            # 先判换页再判补拍，否则真换页会被误判成同页补拍（整页内容被覆盖）。
                            if (
                                page_settled_fine is not None
                                and page_settled_fine.shape == cur_fine.shape
                                and slide_refresh_count < _MAX_REFRESH_PER_SLIDE
                                and session_refresh_count < max_session_refresh
                                and cur_sec - last_refresh_sec >= _MIN_REFRESH_INTERVAL_SEC
                            ):
                                drift = float(cv2.mean(cv2.absdiff(cur_fine, page_settled_fine))[0])
                                drift_hits = drift_hits + 1 if drift >= _PAGE_DRIFT_THRESHOLD else 0
                                if drift_hits >= _PAGE_DRIFT_STABLE_FRAMES:
                                    # 连续两秒都“稳定地多了内容”才算数，同时排空队列，
                                    # 保证 last_valid_slide 就是当前这一页（否则它还停在几页之前）。
                                    while pending_futures:
                                        _drain_oldest()
                                    raw_taskbar = _has_windows_taskbar(frame)
                                    refresh_frame = crop_black_borders(frame)
                                    if last_valid_slide is not None and not (
                                        cfg.slides.non_ppt_filter_enabled
                                        and (
                                            is_visually_non_ppt(refresh_frame)[0]
                                            or (raw_taskbar and is_visually_non_ppt(frame)[0])
                                        )
                                    ):
                                        fut_refresh: Future[str] = ocr_pool.submit(
                                            _run_ocr_task, refresh_frame, cfg.hardware.prefer_gpu
                                        )
                                        pending_futures.append(
                                            [
                                                cur_sec,
                                                cur_sec + sample_interval,
                                                refresh_frame,
                                                fut_refresh,
                                                last_valid_slide,
                                                raw_taskbar,
                                            ]
                                        )
                                        slide_refresh_count += 1
                                        session_refresh_count += 1
                                        last_refresh_sec = cur_sec
                                        page_settled_fine = cur_fine
                                        drift_hits = 0
                                        last_submitted_thumb = gray_small
                                        last_submitted_dhash = cur_dhash
                                        while len(pending_futures) >= max_in_flight:
                                            _drain_oldest()
                                        continue
                            else:
                                drift_hits = 0
                            if pending_futures:
                                pending_futures[-1][1] = cur_sec + sample_interval
                            elif last_valid_slide is not None and last_valid_slide.segments:
                                last_valid_slide.segments[-1].end_sec = cur_sec
                            pending_change_sec = None
                        else:
                            should_submit_ocr = True
                    else:
                        should_submit_ocr = True

            if should_submit_ocr:
                if (
                    dynamic_motion_start is not None
                    and last_motion_sec is not None
                    and last_motion_sec - dynamic_motion_start >= 4.0
                ):
                    detected_video_spans.append(
                        {
                            "start_sec": dynamic_motion_start,
                            "end_sec": last_motion_sec,
                            "after_slide_id": last_valid_slide.slide_id if last_valid_slide else None,
                        }
                    )
                dynamic_motion_start = None
                last_motion_sec = None
                raw_taskbar = _has_windows_taskbar(frame)
                clean_frame = crop_black_borders(frame)
                if cfg.slides.non_ppt_filter_enabled:
                    vis_bad, _ = is_visually_non_ppt(clean_frame)
                    if not vis_bad and raw_taskbar:
                        vis_bad, _ = is_visually_non_ppt(frame)
                    if vis_bad:
                        non_ppt_filtered += 1
                        pending_change_sec = None
                        continue

                obs_start = pending_change_sec if pending_change_sec is not None else cur_sec
                obs_end = cur_sec + sample_interval

                # Pre-OCR visual dedup: 仅当画面与“当前正在讲的上一页”极度一致(phash<=1)时跳过 OCR，
                # 回看其它历史页一律送 OCR 后交给 GlobalSlideDeduplicator 做文字+指纹双校验，杜绝假回看。
                if last_valid_slide is not None and cfg.slides.dedup_revisit_enabled:
                    import imagehash
                    from PIL import Image as _PilImg

                    quick_hash = imagehash.phash(_PilImg.fromarray(cv2.cvtColor(clean_frame, cv2.COLOR_BGR2RGB)))
                    if (quick_hash - imagehash.hex_to_hash(last_valid_slide.phash)) <= 1:
                        matched_slide = last_valid_slide
                        if matched_slide.segments and abs(matched_slide.segments[-1].end_sec - obs_start) <= 2.5:
                            matched_slide.segments[-1].end_sec = max(matched_slide.segments[-1].end_sec, obs_end)
                        else:
                            matched_slide.segments.append(SlideSegment(start_sec=obs_start, end_sec=obs_end))
                        last_submitted_thumb = gray_small
                        last_submitted_dhash = cur_dhash
                        pending_change_sec = None
                        last_drained_sec = max(last_drained_sec, obs_end)
                        page_settled_fine = cur_fine
                        slide_refresh_count = 0
                        drift_hits = 0
                        continue

                fut: Future[str] = ocr_pool.submit(_run_ocr_task, clean_frame, cfg.hardware.prefer_gpu)
                pending_futures.append([obs_start, obs_end, clean_frame, fut, None, raw_taskbar])
                last_submitted_thumb = gray_small
                last_submitted_dhash = cur_dhash
                pending_change_sec = None
                last_pending_frame = None
                page_settled_fine = cur_fine
                slide_refresh_count = 0
                drift_hits = 0

                while len(pending_futures) >= max_in_flight:
                    _drain_oldest()

            if total_sampled % 15 == 0 and not pending_futures:
                _save_ckpt(max(last_drained_sec, cur_sec))
            elif total_sampled % 15 == 0 and last_drained_sec > resume_sec:
                _save_ckpt(last_drained_sec)

            if (
                total_sampled == 1
                or (total_sampled < 30 and total_sampled % 5 == 0)
                or total_sampled % 30 == 0
            ) and duration_sec > 0:
                pct = 5.0 + min(65.0, (cur_sec / duration_sec) * 65.0)
                emit(
                    "slides",
                    pct,
                    f"PPT 并行提取与去重中 ({int(cur_sec)}s / {int(duration_sec)}s) · 有效 {len(dedup.slides)} 页 · 过滤切屏 {non_ppt_filtered} 帧",
                )

        # Flush trailing pending slide if lecture ended while a slide was still stabilizing
        if pending_change_sec is not None and last_pending_frame is not None:
            tail_taskbar = _has_windows_taskbar(last_pending_frame)
            tail_clean = crop_black_borders(last_pending_frame)
            vis_bad = cfg.slides.non_ppt_filter_enabled and (
                is_visually_non_ppt(tail_clean)[0]
                or (tail_taskbar and is_visually_non_ppt(last_pending_frame)[0])
            )
            if not vis_bad:
                fut_tail: Future[str] = ocr_pool.submit(_run_ocr_task, tail_clean, cfg.hardware.prefer_gpu)
                pending_futures.append([pending_change_sec, last_pending_sec + sample_interval, tail_clean, fut_tail, None, tail_taskbar])

        while pending_futures:
            _drain_oldest()

    if dynamic_motion_start is not None and last_motion_sec is not None:
        if last_motion_sec - dynamic_motion_start >= 4.0:
            detected_video_spans.append(
                {
                    "start_sec": dynamic_motion_start,
                    "end_sec": last_motion_sec,
                    "after_slide_id": last_valid_slide.slide_id if last_valid_slide else None,
                }
            )

    transitions_pruned = dedup.prune_transient_slides(min_duration_sec=1.2)
    progressive_merged = dedup.merge_adjacent_progressive_slides()
    for sp in detected_video_spans:
        if not sp.get("after_slide_id"):
            st = float(sp["start_sec"])
            prior = [
                sl.slide_id
                for sl in dedup.slides
                if sl.segments and sl.segments[0].start_sec <= st
            ]
            if prior:
                sp["after_slide_id"] = prior[-1]
    video_clips = _merge_and_export_video_clips(
        detected_video_spans,
        video_path=video_path,
        slides_dir=session_paths.slides,
        duration_sec=duration_sec,
    )
    all_ocr_texts = [s.ocr_text for s in dedup.slides if s.ocr_text]
    unique_slides = len(dedup.slides)

    slides_payload = {
        "video_path": str(video_path),
        "duration_sec": round(duration_sec, 2),
        "non_ppt_filtered": non_ppt_filtered,
        "revisit_merged": revisit_merged,
        "transitions_pruned": transitions_pruned,
        "progressive_merged": progressive_merged,
        "video_clips": video_clips,
        "slides": [
            {
                "slide_id": s.slide_id,
                "image": s.image_path.name,
                "phash": s.phash,
                "ocr_text": s.ocr_text,
                "segments": [asdict(seg) for seg in s.segments],
            }
            for s in dedup.slides
        ],
    }
    slides_index_path.write_text(json.dumps(slides_payload, indent=2, ensure_ascii=False), encoding="utf-8")
    ocr_md_lines = [
        f"## {s.slide_id} ({s.segments[0].start_sec:.1f}s)\n\n{s.ocr_text}\n"
        for s in dedup.slides
    ]
    slides_ocr_path.write_text("\n".join(ocr_md_lines), encoding="utf-8")

    slide_imgs = [s.image_path for s in dedup.slides if s.image_path.exists()]
    if slide_imgs:
        try:
            from yanhe_engine.pipeline.exporter import export_slides_pdf

            export_slides_pdf(session_paths.slides, session_paths.slides / "slides.pdf")
        except Exception:
            pass

    cache.mark_done("slides", slide_fp, [slides_index_path, slides_ocr_path])
    ckpt_path.unlink(missing_ok=True)
    emit(
        "slides",
        72.0,
        f"PPT 提取完成: 有效 {unique_slides} 页，过滤非 PPT {non_ppt_filtered} 帧，过滤转场 {transitions_pruned} 帧，合并回退 {revisit_merged} 次"
        + (f"，切出嵌入视频 {len(video_clips)} 段" if video_clips else ""),
    )

    return SlideExtractionResult(
        total_sampled=total_sampled,
        non_ppt_filtered=non_ppt_filtered,
        revisit_merged=revisit_merged,
        unique_slides=unique_slides,
        all_ocr_texts=all_ocr_texts,
        cache_hit_slides=cache_hit_slides,
        video_clips=video_clips,
    )
