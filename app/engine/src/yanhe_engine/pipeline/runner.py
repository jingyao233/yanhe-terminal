"""GPU-accelerated Phase 0 pipeline runner with real-time progress events (A06, C01-C03, D02-D06)."""

from __future__ import annotations

import json
import threading
import time
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Callable

from yanhe_engine.hardware.gpu import probe_hardware
from yanhe_engine.kernel import gpu_pack
from yanhe_engine.kernel.cache import StageCache, compute_params_hash
from yanhe_engine.kernel.config import AppConfig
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
    on_progress: ProgressCallback | None = None,
) -> PipelineMetrics:
    """Execute Phase 0/1 pipeline: Slide Extraction, ASR/Transcript Import, AI Hub & Notes."""
    t0 = time.perf_counter()
    session_paths.ensure_dirs()
    cache = StageCache(session_paths.cache)
    hw = probe_hardware(
        prefer_gpu=cfg.hardware.prefer_gpu,
        policy=cfg.hardware.device_policy,
        cuda_pack_dir=gpu_pack.pack_dir(session_paths.root.parents[2]),
    )
    hub = UnifiedModelHub(cfg.llm, llm_api_key)

    def emit(stage: str, percent: float, message: str, **extra: Any) -> None:
        if on_progress:
            on_progress(
                {
                    "stage": stage,
                    "percent": round(percent, 1),
                    "message": message,
                    "elapsed_sec": round(time.perf_counter() - t0, 2),
                    **extra,
                }
            )

    emit("init", 2.0, f"硬件探测完成: {hw.device_name} ({hw.backend.upper()})", gpu=hw.to_dict())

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
        emit=emit,
        hw=hw,
        hub=hub,
        cache=cache,
    )
    _cleanup_unretained_media(video_path=video_path, session_paths=session_paths, cfg=cfg)
    return metrics


def _cleanup_unretained_media(
    *,
    video_path: Path,
    session_paths: SessionPaths,
    cfg: AppConfig,
) -> None:
    """Always remove temporary downloaded video / extracted wav if not marked to keep."""
    if not cfg.retention.keep_video and video_path.exists():
        try:
            if video_path.resolve().parent == session_paths.media.resolve():
                video_path.unlink(missing_ok=True)
        except Exception:
            pass
    if not cfg.retention.keep_audio:
        wav_path = session_paths.cache / "audio_16k.wav"
        if wav_path.exists():
            try:
                wav_path.unlink(missing_ok=True)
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
    emit: Callable[..., None],
    hw: Any,
    hub: UnifiedModelHub,
    cache: StageCache,
) -> PipelineMetrics:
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

    def _run_asr_branch() -> list[dict[str, Any]]:
        if slides_done_evt.is_set():
            emit("asr", 78.0, "正在执行高精度语音识别...")
        return transcribe_with_faster_whisper(
            video_path=video_path,
            session_paths=session_paths,
            hotwords=list(cfg.asr.custom_hotwords),
            model_size=cfg.asr.whisper_model_size,
            cfg=cfg,
            asr_api_key=asr_api_key,
            emit=emit,
            slides_done_evt=slides_done_evt,
        )

    if need_live_asr and (need_live_slides or has_manual_slides):
        with ThreadPoolExecutor(max_workers=2) as stage_pool:
            slides_fut: Future[SlideExtractionResult] = stage_pool.submit(_run_slides_branch)
            asr_fut: Future[list[dict[str, Any]]] = stage_pool.submit(_run_asr_branch)
            slide_res = slides_fut.result()
            raw_segments = asr_fut.result()
    else:
        slide_res = _run_slides_branch()
        if has_manual_transcript and existing_transcript_json is not None:
            emit("asr", 78.0, f"正在导入本地逐字稿: {existing_transcript_json.name}")
            raw_segments = load_local_transcript(existing_transcript_json)
        elif has_cached_transcript:
            emit("asr", 78.0, "命中逐字稿断点缓存，跳过重复语音识别")
            cleaned_segments = json.loads(existing_cleaned_json.read_text(encoding="utf-8"))
            asr_cleaned_count = len(cleaned_segments)
        elif has_cached_raw_asr:
            emit("asr", 90.0, "命中原始听写断点缓存，跳过重复语音识别")
            staged = json.loads(existing_raw_json.read_text(encoding="utf-8"))
            asr_cleaned_count = len(staged)
        elif need_live_asr:
            raw_segments = _run_asr_branch()

    local_hotwords = filter_clean_hotwords(slide_res.all_ocr_texts, max_terms=20)
    hotwords = hub.summarize_hotwords(slide_res.all_ocr_texts, local_hotwords)
    hotwords_path.write_text("\n".join(hotwords), encoding="utf-8")
    emit("hotwords", 76.0, f"已生成洁净学科热词 {len(hotwords)} 条")

    models_dir = find_models_dir(session_paths.root)
    course_name = resolve_course_name(session_paths.root)
    glossary_fixes = 0
    slide_aligned_fixes = 0
    merged_hotwords = list(dict.fromkeys([*hotwords, *cfg.asr.custom_hotwords]))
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
            entry = {**seg, "text": cleaned, "raw_text": text}
            if seg_fixes:
                entry["ppt_aligned_fixes"] = seg_fixes
            staged.append(entry)

        existing_raw_json.write_text(
            json.dumps(staged, indent=2, ensure_ascii=False), encoding="utf-8"
        )
    elif staged and cfg.asr.local_homophone_correction:
        custom_dict = models_dir / "homophones.json" if models_dir else None
        corrector = HomophoneCorrector.load_with_builtin(custom_dict if custom_dict and custom_dict.exists() else None)
        for seg in staged:
            cleaned = str(seg.get("text", ""))
            cleaned, pairs = corrector.apply(cleaned)
            homophone_fixes += len(pairs)
            cleaned, hw_pairs = hotword_homophone.apply(cleaned)
            homophone_fixes += len(hw_pairs)
            seg["text"] = cleaned
        s_count, _ = slide_corrector.apply_to_segments(staged)
        slide_aligned_fixes += s_count

    if staged:
        glossary_custom = models_dir / "glossary.json" if models_dir else None
        glossary = TermGlossary.load_with_builtin(glossary_custom if glossary_custom and glossary_custom.exists() else None)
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
    meta_payload = {
        "primary_title": primary_title,
        "time_slot": time_slot or session_paths.root.name,
        "course_name": resolve_course_name(session_paths.root),
        "hotwords_count": len(hotwords),
    }
    session_paths.meta_file.write_text(json.dumps(meta_payload, indent=2, ensure_ascii=False), encoding="utf-8")

    if generate_notes:
        slides_data = (
            json.loads(slides_index_path.read_text(encoding="utf-8"))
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
    )
    emit("done", 100.0, f"处理完成，总耗时 {elapsed}s", metrics=asdict(metrics))
    return metrics
