"""GPU-accelerated Phase 0 pipeline runner with real-time progress events (A06, C01-C03, D02-D06)."""

from __future__ import annotations

import array
import json
import re
import threading
import time
import wave
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import asdict, dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

from yanhe_engine.hardware.gpu import probe_hardware
from yanhe_engine.kernel import gpu_pack
from yanhe_engine.kernel.cache import StageCache, compute_params_hash
from yanhe_engine.kernel.cancel import PipelineCancelledError, check_cancelled
from yanhe_engine.kernel.config import AppConfig
from yanhe_engine.kernel.jsonio import load_json_or
from yanhe_engine.kernel.storage import SessionPaths
from yanhe_engine.pipeline.asr_cleanup import (
    HomophoneCorrector,
    HotwordHomophoneCorrector,
    SlideAlignedCorrector,
    TermGlossary,
    clean_asr_text,
)
from yanhe_engine.pipeline.asr_runner import transcribe_with_faster_whisper
from yanhe_engine.pipeline.model_hub import UnifiedModelHub
from yanhe_engine.pipeline.note_synthesizer import (
    build_slide_context,
    find_models_dir,
    generate_structured_notes,
    resolve_course_name,
)
from yanhe_engine.pipeline.ppt_filter import filter_clean_hotwords
from yanhe_engine.pipeline.slide_extractor import SlideExtractionResult, extract_slides_stage
from yanhe_engine.pipeline.transcript_io import load_local_transcript
from yanhe_engine.pipeline.transcript_polish import polish_segments, render_transcript_text

ProgressCallback = Callable[[dict[str, Any]], None]


@dataclass
class PipelineMetrics:
    total_frames_sampled: int
    non_ppt_filtered: int
    revisit_merged: int
    unique_slides: int
    hotwords_count: int
    asr_segments_cleaned: int
    homophone_fixes: int
    elapsed_sec: float
    gpu_backend: str
    gpu_device: str
    cache_hit_slides: bool = False
    skipped_empty: bool = False
    skip_reason: str = ""
    api_usage: dict[str, Any] = field(default_factory=dict)


def _resolve_session_id(session_paths: SessionPaths, explicit_id: str = "") -> str:
    if explicit_id and explicit_id.strip():
        return explicit_id.strip()
    sm = load_json_or(session_paths.media / "session_meta.json", {})
    if isinstance(sm, dict) and str(sm.get("session_id") or "").strip():
        return str(sm["session_id"]).strip()
    old_meta = load_json_or(session_paths.meta_file, {})
    if isinstance(old_meta, dict) and str(old_meta.get("session_id") or "").strip():
        return str(old_meta["session_id"]).strip()
    return ""


def _estimate_active_speech_seconds(wav_path: Path, *, chunk_sec: float = 0.25, rms_threshold: float = 420.0) -> float:
    """Fast energy-based estimate of active non-silent audio seconds on 16kHz mono PCM WAV."""
    if not wav_path.exists():
        return 0.0
    try:
        with wave.open(str(wav_path), "rb") as wf:
            rate = wf.getframerate()
            channels = wf.getnchannels()
            sampwidth = wf.getsampwidth()
            if rate <= 0 or sampwidth != 2:
                return 0.0
            frames_per_chunk = max(1, int(rate * chunk_sec))
            active = 0.0
            while True:
                raw = wf.readframes(frames_per_chunk)
                if not raw:
                    break
                samples = array.array("h")
                samples.frombytes(raw)
                n = len(samples)
                if n == 0:
                    break
                step = max(1, channels)
                sq_sum = 0.0
                cnt = 0
                for idx in range(0, n, step * 4):
                    v = samples[idx]
                    sq_sum += v * v
                    cnt += 1
                if cnt > 0:
                    rms = (sq_sum / cnt) ** 0.5
                    if rms >= rms_threshold:
                        active += (n / channels) / float(rate)
            return round(active, 2)
    except Exception:
        return 0.0


def _apply_course_config_override(cfg: AppConfig, session_root: Path) -> AppConfig:
    """Merge per-course config_override.json (if present) onto a deep copy of AppConfig."""
    override_file = session_root.parent / "config_override.json"
    if not override_file.exists():
        return cfg
    override = load_json_or(override_file, {})
    if not isinstance(override, dict) or not override:
        return cfg
    merged = cfg.model_copy(deep=True)
    for section in ("llm", "asr", "slides", "hardware", "retention"):
        patch = override.get(section)
        if not isinstance(patch, dict):
            continue
        sub = getattr(merged, section, None)
        if sub is None:
            continue
        for k, v in patch.items():
            if hasattr(sub, k) and v is not None:
                try:
                    setattr(sub, k, v)
                except Exception:
                    pass
    return merged


class PipelineProgressMapper:
    """将各子阶段原始进度按真实耗时权重映射到单调不倒退的 [start, end] 区间。"""

    _BASE_WEIGHTS = {
        "slides": 18.0,
        "asr": 32.0,
        "asr_cleanup": 16.0,
        "notes": 20.0,
    }
    _RAW_RANGES = {
        "slides": (3.0, 72.0),
        "hotwords": (72.0, 76.0),
        "asr": (78.0, 90.5),
        "asr_cleanup": (91.5, 93.0),
        "notes": (93.5, 98.0),
    }

    def __init__(
        self,
        *,
        start_percent: float = 2.0,
        end_percent: float = 98.0,
        extract_slides: bool = True,
        transcribe_asr: bool = True,
        ai_proofread: bool = True,
        generate_notes: bool = True,
    ) -> None:
        self._start = max(0.0, min(95.0, float(start_percent)))
        self._end = max(self._start + 1.0, min(99.0, float(end_percent)))
        self._max_pct = self._start

        enabled: list[tuple[str, float]] = []
        if extract_slides:
            enabled.append(("slides", self._BASE_WEIGHTS["slides"]))
        if transcribe_asr:
            enabled.append(("asr", self._BASE_WEIGHTS["asr"]))
        if ai_proofread or transcribe_asr:
            enabled.append(("asr_cleanup", self._BASE_WEIGHTS["asr_cleanup"]))
        if generate_notes:
            enabled.append(("notes", self._BASE_WEIGHTS["notes"]))
        if not enabled:
            enabled = [("notes", 1.0)]

        total_w = sum(w for _, w in enabled)
        span = self._end - self._start
        self._ranges: dict[str, tuple[float, float]] = {}
        cursor = self._start
        for name, w in enabled:
            nxt = cursor + span * (w / total_w)
            self._ranges[name] = (cursor, nxt)
            cursor = nxt

    def map_percent(self, stage: str, raw_percent: float) -> float:
        s = (stage or "").lower()
        if s == "done":
            self._max_pct = 100.0
            return 100.0
        if s in ("error", "cancelled"):
            return round(max(0.0, float(raw_percent)), 1)
        if s in ("init", "prepare", "fetch", "download", "local", "queued"):
            mapped = max(self._start, min(self._start + 1.0, float(raw_percent)))
        elif s == "hotwords":
            if "slides" in self._ranges:
                mapped = self._ranges["slides"][1]
            elif "asr" in self._ranges:
                mapped = self._ranges["asr"][0]
            else:
                mapped = self._start
        elif s in self._ranges:
            lo, hi = self._ranges[s]
            raw_lo, raw_hi = self._RAW_RANGES[s]
            ratio = (float(raw_percent) - raw_lo) / max(0.1, raw_hi - raw_lo)
            ratio = max(0.0, min(1.0, ratio))
            mapped = lo + ratio * (hi - lo)
        else:
            mapped = float(raw_percent)

        mapped = min(99.9, max(self._max_pct, mapped))
        self._max_pct = mapped
        return round(mapped, 1)


def run_phase0_pipeline(
    *,
    video_path: Path,
    session_paths: SessionPaths,
    cfg: AppConfig,
    existing_transcript_json: Path | None = None,
    existing_slides_file: Path | None = None,
    llm_api_key: str = "",
    asr_api_key: str = "",
    time_slot: str = "",
    extract_slides: bool = True,
    transcribe_asr: bool = True,
    ai_proofread: bool = True,
    generate_notes: bool = True,
    force_run: bool = False,
    session_id: str = "",
    start_percent: float = 2.0,
    on_progress: ProgressCallback | None = None,
    cancel_event: threading.Event | None = None,
) -> PipelineMetrics:
    """Execute Phase 0/1 pipeline: Slide Extraction, ASR/Transcript Import, AI Hub & Notes."""
    t0 = time.perf_counter()
    session_paths.ensure_dirs()
    cfg = _apply_course_config_override(cfg, session_paths.root)
    cache = StageCache(session_paths.cache)
    hw = probe_hardware(
        prefer_gpu=cfg.hardware.prefer_gpu,
        policy=cfg.hardware.device_policy,
        cuda_pack_dir=gpu_pack.pack_dir(session_paths.root.parents[2]),
    )
    hub = UnifiedModelHub(cfg.llm, llm_api_key, cancel_event=cancel_event)

    progress_mapper = PipelineProgressMapper(
        start_percent=start_percent,
        extract_slides=extract_slides,
        transcribe_asr=transcribe_asr,
        ai_proofread=ai_proofread,
        generate_notes=generate_notes,
    )

    def emit(stage: str, percent: float, message: str, **extra: Any) -> None:
        if on_progress:
            on_progress(
                {
                    "stage": stage,
                    "percent": progress_mapper.map_percent(stage, percent),
                    "message": message,
                    "elapsed_sec": round(time.perf_counter() - t0, 2),
                    **extra,
                }
            )

    def _mark_session_status(status: str) -> None:
        old = load_json_or(session_paths.meta_file, {})
        payload: dict[str, Any] = dict(old) if isinstance(old, dict) else {}
        resolved_sid = _resolve_session_id(session_paths, session_id)
        payload.setdefault("time_slot", time_slot or session_paths.root.name)
        payload.setdefault("course_name", resolve_course_name(session_paths.root))
        payload.setdefault("primary_title", time_slot or session_paths.root.name)
        if resolved_sid:
            payload["session_id"] = resolved_sid
        payload["status"] = status
        if status == "interrupted":
            payload["interrupted_at"] = datetime.now().astimezone().isoformat(timespec="seconds")
        try:
            session_paths.meta_file.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass

    check_cancelled(cancel_event)
    _mark_session_status("processing")
    emit("init", 2.0, f"硬件探测完成: {hw.device_name} ({hw.backend.upper()})", gpu=hw.to_dict())

    try:
        metrics = _run_pipeline_inner(
            t0=t0,
            video_path=video_path,
            session_paths=session_paths,
            cfg=cfg,
            existing_transcript_json=existing_transcript_json,
            existing_slides_file=existing_slides_file,
            llm_api_key=llm_api_key,
            asr_api_key=asr_api_key,
            time_slot=time_slot,
            extract_slides=extract_slides,
            transcribe_asr=transcribe_asr,
            ai_proofread=ai_proofread,
            generate_notes=generate_notes,
            force_run=force_run,
            session_id=session_id,
            emit=emit,
            hw=hw,
            hub=hub,
            cache=cache,
            cancel_event=cancel_event,
        )
    except PipelineCancelledError:
        _mark_session_status("interrupted")
        raise
    _cleanup_unretained_media(video_path=video_path, session_paths=session_paths, cfg=cfg)
    return metrics


def _cleanup_unretained_media(
    *,
    video_path: Path,
    session_paths: SessionPaths,
    cfg: AppConfig,
) -> None:
    """Always remove temporary downloaded video / audio / media metadata if not marked to keep."""
    if not cfg.retention.keep_video:
        if video_path.exists():
            try:
                if video_path.resolve().parent == session_paths.media.resolve():
                    video_path.unlink(missing_ok=True)
            except Exception:
                pass
        for name in ("vga.mp4", "video.mp4", "session_meta.json"):
            p = session_paths.media / name
            if p.exists():
                try:
                    p.unlink(missing_ok=True)
                except Exception:
                    pass
        for pat in ("*.part", "*.tmp"):
            for p in session_paths.media.glob(pat):
                try:
                    p.unlink(missing_ok=True)
                except Exception:
                    pass
    if not cfg.retention.keep_audio:
        wav_path = session_paths.cache / "audio_16k.wav"
        if wav_path.exists():
            try:
                wav_path.unlink(missing_ok=True)
            except Exception:
                pass
        for pat in ("*.aac", "*.m4a"):
            for p in session_paths.media.glob(pat):
                try:
                    p.unlink(missing_ok=True)
                except Exception:
                    pass
    if not cfg.retention.keep_video and not cfg.retention.keep_audio:
        ckpt = session_paths.cache / "slides_ckpt.json"
        if ckpt.exists():
            try:
                ckpt.unlink(missing_ok=True)
            except Exception:
                pass


def _run_pipeline_inner(
    *,
    t0: float,
    video_path: Path,
    session_paths: SessionPaths,
    cfg: AppConfig,
    existing_transcript_json: Path | None,
    existing_slides_file: Path | None,
    llm_api_key: str,
    asr_api_key: str = "",
    time_slot: str,
    extract_slides: bool = True,
    transcribe_asr: bool = True,
    ai_proofread: bool = True,
    generate_notes: bool = True,
    force_run: bool = False,
    session_id: str = "",
    emit: Callable[..., None],
    hw: Any,
    hub: UnifiedModelHub,
    cache: StageCache,
    cancel_event: threading.Event | None = None,
) -> PipelineMetrics:
    resolved_session_id = _resolve_session_id(session_paths, session_id)

    def _build_empty_skip_result(reason: str, slide_res_obj: SlideExtractionResult, hw_list: list[str], asr_cnt: int) -> PipelineMetrics:
        meta_payload: dict[str, Any] = {
            "primary_title": f"{time_slot or session_paths.root.name}（空课）",
            "time_slot": time_slot or session_paths.root.name,
            "course_name": resolve_course_name(session_paths.root),
            "hotwords_count": len(hw_list),
            "processed_at": datetime.now().astimezone().isoformat(timespec="seconds"),
            "status": "skipped_empty",
            "skipped_empty": True,
            "skip_reason": reason,
        }
        if resolved_session_id:
            meta_payload["session_id"] = resolved_session_id
        session_paths.meta_file.write_text(json.dumps(meta_payload, indent=2, ensure_ascii=False), encoding="utf-8")
        elapsed = round(time.perf_counter() - t0, 2)
        m = PipelineMetrics(
            total_frames_sampled=slide_res_obj.total_sampled,
            non_ppt_filtered=slide_res_obj.non_ppt_filtered,
            revisit_merged=slide_res_obj.revisit_merged,
            unique_slides=slide_res_obj.unique_slides,
            hotwords_count=len(hw_list),
            asr_segments_cleaned=asr_cnt,
            homophone_fixes=0,
            elapsed_sec=elapsed,
            gpu_backend=hw.backend,
            gpu_device=hw.device_name,
            cache_hit_slides=slide_res_obj.cache_hit_slides,
            skipped_empty=True,
            skip_reason=reason,
        )
        emit("done", 100.0, f"检测到空课（{reason}），已标记并跳过识别", metrics=asdict(m))
        return m
    slides_index_path = session_paths.slides / "slides_index.json"
    slides_ocr_path = session_paths.slides / "slides_ocr.md"
    hotwords_path = session_paths.transcript / "hotwords.txt"

    slide_fp = compute_params_hash(
        {
            "video": str(video_path),
            "size": video_path.stat().st_size if video_path.exists() else 0,
            "slides": cfg.slides.model_dump(),
            "extractor_v": 2,
        }
    )

    asr_cleaned_count = 0
    homophone_fixes = 0
    existing_cleaned_json = session_paths.transcript / "transcript_cleaned.json"
    existing_raw_json = session_paths.transcript / "asr_raw.json"
    has_cached_transcript = existing_cleaned_json.exists() and existing_cleaned_json.stat().st_size > 10
    has_cached_raw_asr = existing_raw_json.exists() and existing_raw_json.stat().st_size > 10

    raw_segments: list[dict[str, Any]] = []
    cleaned_segments: list[dict[str, Any]] = []
    staged: list[dict[str, Any]] = []

    has_manual_slides = bool(existing_slides_file and existing_slides_file.exists())
    has_manual_transcript = bool(existing_transcript_json and existing_transcript_json.exists())
    need_live_slides = not has_manual_slides and extract_slides and video_path.exists()
    need_live_asr = (
        not has_manual_transcript
        and not has_cached_transcript
        and not has_cached_raw_asr
        and transcribe_asr
        and video_path.exists()
    )

    slides_done_evt = threading.Event()

    def _run_slides_branch() -> SlideExtractionResult:
        try:
            if has_manual_slides and existing_slides_file is not None:
                from yanhe_engine.pipeline.slide_importer import import_slides_from_file

                emit("slides", 15.0, f"正在导入本地课件: {existing_slides_file.name}...")
                imp = import_slides_from_file(
                    existing_slides_file,
                    session_paths,
                    mode="replace",
                    prefer_gpu=cfg.hardware.prefer_gpu,
                )
                res = SlideExtractionResult(
                    total_sampled=imp["imported_count"],
                    non_ppt_filtered=0,
                    revisit_merged=0,
                    unique_slides=imp["total_slides"],
                    all_ocr_texts=imp["all_ocr_texts"],
                    cache_hit_slides=False,
                )
                emit("slides", 72.0, f"已导入本地课件共 {imp['total_slides']} 页，跳过视频抽帧")
                return res
            if need_live_slides:
                return extract_slides_stage(
                    video_path=video_path,
                    session_paths=session_paths,
                    cfg=cfg,
                    cache=cache,
                    slide_fp=slide_fp,
                    slides_index_path=slides_index_path,
                    slides_ocr_path=slides_ocr_path,
                    emit=emit,
                    cancel_event=cancel_event,
                )
            return SlideExtractionResult(
                total_sampled=0,
                non_ppt_filtered=0,
                revisit_merged=0,
                unique_slides=0,
                all_ocr_texts=[],
                cache_hit_slides=False,
            )
        finally:
            slides_done_evt.set()

    def _run_asr_branch(asr_hotwords: list[str] | None = None) -> list[dict[str, Any]]:
        if slides_done_evt.is_set():
            emit("asr", 78.0, "正在执行高精度语音识别...")
        return transcribe_with_faster_whisper(
            video_path=video_path,
            session_paths=session_paths,
            hotwords=list(asr_hotwords if asr_hotwords is not None else cfg.asr.custom_hotwords),
            model_size=cfg.asr.whisper_model_size,
            cfg=cfg,
            asr_api_key=asr_api_key,
            emit=emit,
            slides_done_evt=slides_done_evt,
            cancel_event=cancel_event,
        )

    def _pre_extract_audio() -> None:
        from yanhe_engine.pipeline.asr_engines import extract_clean_audio

        wav_path = session_paths.cache / "audio_16k.wav"
        if not wav_path.exists():
            extract_clean_audio(video_path, wav_path)

    if need_live_asr and (need_live_slides or has_manual_slides):
        # 先并发跑“PPT 提取”和“16kHz 音频提取”，拿到当堂 PPT 热词后再带热词语音识别
        with ThreadPoolExecutor(max_workers=2) as stage_pool:
            slides_fut: Future[SlideExtractionResult] = stage_pool.submit(_run_slides_branch)
            audio_fut: Future[None] = stage_pool.submit(_pre_extract_audio)
            slide_res = slides_fut.result()
            audio_fut.result()
    else:
        slide_res = _run_slides_branch()

    # 空课第一道闸门（在跑 ASR 之前快速省去 GPU/AI 耗时）：无有效课件且整课活跃人声 < 30 秒
    wav_probe = session_paths.cache / "audio_16k.wav"
    if (
        not force_run
        and extract_slides
        and transcribe_asr
        and not has_manual_transcript
        and not has_manual_slides
        and not has_cached_transcript
        and slide_res.unique_slides == 0
        and wav_probe.exists()
    ):
        active_sec = _estimate_active_speech_seconds(wav_probe)
        if active_sec < 30.0:
            return _build_empty_skip_result(
                f"无有效课件且有效人声仅 {active_sec:.0f} 秒（疑似放假/调课空课）",
                slide_res,
                [],
                0,
            )

    local_hotwords = filter_clean_hotwords(slide_res.all_ocr_texts, max_terms=20)
    hotwords = hub.summarize_hotwords(slide_res.all_ocr_texts, local_hotwords)
    course_glossary_path = session_paths.root.parent / "glossary.json"
    course_terms_map = TermGlossary.merge_course_hotwords(course_glossary_path, hotwords)
    course_std_terms = list(course_terms_map.keys())
    hotwords_path.write_text("\n".join(hotwords), encoding="utf-8")
    emit("hotwords", 76.0, f"已生成洁净学科热词 {len(hotwords)} 条（课程术语库 {len(course_std_terms)} 条）")
    merged_hotwords = list(dict.fromkeys([*hotwords, *course_std_terms, *cfg.asr.custom_hotwords]))

    if not (need_live_asr and (need_live_slides or has_manual_slides)):
        if has_manual_transcript and existing_transcript_json is not None:
            emit("asr", 78.0, f"正在导入本地逐字稿: {existing_transcript_json.name}")
            raw_segments = load_local_transcript(existing_transcript_json)
        elif has_cached_transcript:
            emit("asr", 78.0, "命中逐字稿断点缓存，跳过重复语音识别")
            cleaned_segments = load_json_or(existing_cleaned_json, [])
            asr_cleaned_count = len(cleaned_segments)
        elif has_cached_raw_asr:
            emit("asr", 90.0, "命中原始听写断点缓存，跳过重复语音识别")
            staged = load_json_or(existing_raw_json, [])
            asr_cleaned_count = len(staged)
        elif need_live_asr:
            raw_segments = _run_asr_branch(merged_hotwords)
    else:
        raw_segments = _run_asr_branch(merged_hotwords)

    # 空课第二道闸门（防止挂着 1 页待机公告屏但老师没来）：有效 PPT <= 1 页且有效人声文字 < 60 字
    if not force_run and extract_slides and transcribe_asr and slide_res.unique_slides <= 1 and not has_cached_transcript:
        raw_chars = sum(len(re.findall(r"[\u4e00-\u9fffA-Za-z0-9]", str(s.get("text", "")))) for s in (raw_segments or staged))
        if raw_chars < 60:
            return _build_empty_skip_result(
                f"仅检测到 {slide_res.unique_slides} 页静态画面且有效讲解不足 {raw_chars} 字",
                slide_res,
                hotwords,
                0,
            )

    models_dir = find_models_dir(session_paths.root)
    course_name = resolve_course_name(session_paths.root)
    glossary_fixes = 0
    slide_aligned_fixes = 0
    hotword_homophone = HotwordHomophoneCorrector(merged_hotwords)
    slide_contexts = build_slide_context(slides_index_path)
    slide_corrector = SlideAlignedCorrector(slide_contexts)

    if raw_segments:
        custom_dict = models_dir / "homophones.json" if models_dir else None
        corrector = HomophoneCorrector.load_with_builtin(custom_dict if custom_dict and custom_dict.exists() else None)

        staged = []
        for seg in raw_segments:
            text = str(seg.get("text", ""))
            cleaned = clean_asr_text(
                text,
                remove_emoji=cfg.asr.clean_emoji_and_foreign_kana,
                remove_foreign_kana=cfg.asr.clean_emoji_and_foreign_kana,
            )
            seg_fixes: list[dict[str, Any]] = []
            if cfg.asr.local_homophone_correction:
                cleaned, pairs = corrector.apply(cleaned)
                homophone_fixes += len(pairs)
                cleaned, hw_pairs = hotword_homophone.apply(cleaned)
                homophone_fixes += len(hw_pairs)
                s_start = float(seg.get("start", seg.get("start_sec", 0.0)) or 0.0)
                s_end = float(seg.get("end", seg.get("end_sec", s_start + 3.0)) or (s_start + 3.0))
                cleaned, seg_fixes = slide_corrector.correct_segment(cleaned, s_start, s_end)
                slide_aligned_fixes += len(seg_fixes)
            asr_cleaned_count += 1
            entry = {**seg, "text": cleaned, "raw_text": text, "homophone_applied": bool(cfg.asr.local_homophone_correction)}
            if seg_fixes:
                entry["ppt_aligned_fixes"] = seg_fixes
            staged.append(entry)

        existing_raw_json.write_text(
            json.dumps(staged, indent=2, ensure_ascii=False), encoding="utf-8"
        )
    elif staged and cfg.asr.local_homophone_correction:
        pending_segs = [s for s in staged if not s.get("homophone_applied")]
        if pending_segs:
            custom_dict = models_dir / "homophones.json" if models_dir else None
            corrector = HomophoneCorrector.load_with_builtin(custom_dict if custom_dict and custom_dict.exists() else None)
            for seg in pending_segs:
                cleaned = str(seg.get("text", ""))
                cleaned, pairs = corrector.apply(cleaned)
                homophone_fixes += len(pairs)
                cleaned, hw_pairs = hotword_homophone.apply(cleaned)
                homophone_fixes += len(hw_pairs)
                seg["text"] = cleaned
                seg["homophone_applied"] = True
            s_count, _ = slide_corrector.apply_to_segments(pending_segs)
            slide_aligned_fixes += s_count

    if staged:
        glossary_custom = models_dir / "glossary.json" if models_dir else None
        glossary = TermGlossary.load_with_builtin(
            glossary_custom if glossary_custom and glossary_custom.exists() else None,
            course_glossary_path=course_glossary_path if course_glossary_path.exists() else None,
        )
        ai_proofread_enabled = ai_proofread and hub.is_ready
        if ai_proofread_enabled:
            emit("asr_cleanup", 91.5, f"AI 整段整理逐字稿（{len(staged)} 段 · 课程「{course_name}」）...")

            def _on_window(done: int, total: int) -> None:
                emit(
                    "asr_cleanup",
                    91.5 + min(1.2, done / max(1, total) * 1.2),
                    f"AI 整段整理逐字稿 ({done}/{total} 窗口)...",
                )

            cleaned_segments, report = hub.proofread_transcript(
                staged,
                hotwords,
                course_name=course_name,
                context_blocks=slide_contexts,
                glossary=glossary,
                workers=3,
                progress=_on_window,
            )
            glossary_fixes = report.glossary_fixes
            for seg in cleaned_segments:
                fixed, hw_pairs = hotword_homophone.apply(str(seg.get("text", "")))
                if fixed != str(seg.get("text", "")):
                    seg["text"] = fixed
                    glossary_fixes += len(hw_pairs)
            if cfg.asr.local_homophone_correction:
                s_count, _ = slide_corrector.apply_to_segments(cleaned_segments)
                slide_aligned_fixes += s_count
            (session_paths.transcript / "proofread_report.json").write_text(
                json.dumps(report.to_dict(), indent=2, ensure_ascii=False), encoding="utf-8"
            )
            if report.windows_ok == 0:
                emit("asr_cleanup", 92.8, f"AI 校对未生效（{report.error or '未知原因'}），已回退本地规则整理")
            else:
                emit(
                    "asr_cleanup",
                    92.8,
                    f"AI 校对完成: {report.windows_ok}/{report.windows_total} 窗口成功"
                    + (f"，{report.windows_failed} 窗口回退" if report.windows_failed else "")
                    + (f"，术语表修正 {report.glossary_fixes} 处" if report.glossary_fixes else ""),
                )
        else:
            cleaned_segments = polish_segments(staged)
            for seg in cleaned_segments:
                fixed, pairs = glossary.apply(str(seg.get("text", "")))
                if fixed != str(seg.get("text", "")):
                    seg["text"] = fixed
                    glossary_fixes += len(pairs)
                fixed2, hw_pairs = hotword_homophone.apply(str(seg.get("text", "")))
                if fixed2 != str(seg.get("text", "")):
                    seg["text"] = fixed2
                    glossary_fixes += len(hw_pairs)
            if cfg.asr.local_homophone_correction:
                s_count, _ = slide_corrector.apply_to_segments(cleaned_segments)
                slide_aligned_fixes += s_count
            if not ai_proofread and hub.is_ready:
                emit("asr_cleanup", 91.8, "AI 校对未勾选，使用本地规则整理逐字稿")

        out_json = session_paths.transcript / "transcript_cleaned.json"
        out_txt = session_paths.transcript / "transcript_cleaned.txt"
        out_json.write_text(json.dumps(cleaned_segments, indent=2, ensure_ascii=False), encoding="utf-8")
        out_txt.write_text(render_transcript_text(cleaned_segments), encoding="utf-8")
        emit(
            "asr_cleanup",
            93.0,
            f"逐字稿整理完成: {asr_cleaned_count} 段 → {len(cleaned_segments)} 句，"
            f"同音词 {homophone_fixes} 处，时间段PPT印证 {slide_aligned_fixes} 处，术语表 {glossary_fixes} 处",
        )

    fallback_title = session_paths.root.name
    speech_snippets = [str(s.get("text", "")) for s in cleaned_segments[:20]]
    primary_title = hub.summarize_lecture_title(slide_res.all_ocr_texts, speech_snippets, fallback_title)
    meta_payload: dict[str, Any] = {
        "primary_title": primary_title,
        "time_slot": time_slot or session_paths.root.name,
        "course_name": resolve_course_name(session_paths.root),
        "hotwords_count": len(hotwords),
        "processed_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "status": "completed",
        "skipped_empty": False,
        "skip_reason": "",
    }
    if resolved_session_id:
        meta_payload["session_id"] = resolved_session_id
    session_paths.meta_file.write_text(json.dumps(meta_payload, indent=2, ensure_ascii=False), encoding="utf-8")

    if generate_notes:
        slides_data = (
            load_json_or(slides_index_path, {"slides": []})
            if slides_index_path.exists()
            else {"slides": []}
        )
        def _on_notes_progress(done: int, total: int, msg: str) -> None:
            pct = 93.5 + min(4.2, (done / max(1, total)) * 4.2)
            emit("notes", pct, msg)

        ai_md = hub.synthesize_notes(
            course_name=resolve_course_name(session_paths.root),
            primary_title=primary_title,
            time_slot=str(meta_payload["time_slot"]),
            slides=slides_data.get("slides", []),
            cleaned_segments=cleaned_segments,
            hotwords=hotwords,
            progress=_on_notes_progress,
        )
        if ai_md:
            (session_paths.notes / "notes.md").write_text(ai_md, encoding="utf-8")
            emit("notes", 98.0, "已通过统一大模型生成结构化笔记 notes.md")
        else:
            generate_structured_notes(
                session_paths=session_paths,
                slides_index_path=slides_index_path,
                cleaned_segments=cleaned_segments,
                hotwords=hotwords,
            )
            emit("notes", 98.0, "已生成本地结构化课程笔记 notes.md")

    elapsed = round(time.perf_counter() - t0, 2)
    metrics = PipelineMetrics(
        total_frames_sampled=slide_res.total_sampled,
        non_ppt_filtered=slide_res.non_ppt_filtered,
        revisit_merged=slide_res.revisit_merged,
        unique_slides=slide_res.unique_slides,
        hotwords_count=len(hotwords),
        asr_segments_cleaned=asr_cleaned_count,
        homophone_fixes=homophone_fixes,
        elapsed_sec=elapsed,
        gpu_backend=hw.backend,
        gpu_device=hw.device_name,
        cache_hit_slides=slide_res.cache_hit_slides,
        api_usage=hub.get_usage_summary(),
    )
    usage_summary = metrics.api_usage
    cost_hint = (
        f" · AI 消耗 {usage_summary.get('total_tokens', 0)} Token（约 ¥{usage_summary.get('estimated_cost_rmb', 0.0):.3f}）"
        if usage_summary.get("calls", 0) > 0
        else ""
    )
    emit("done", 100.0, f"处理完成，总耗时 {elapsed}s{cost_hint}", metrics=asdict(metrics))
    return metrics
