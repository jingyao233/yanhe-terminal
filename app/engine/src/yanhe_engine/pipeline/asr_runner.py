"""ASR model routing and local/cloud transcription runner."""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Any, Callable

from yanhe_engine.kernel import gpu_pack
from yanhe_engine.kernel.config import AppConfig
from yanhe_engine.kernel.storage import SessionPaths

_WHISPER_CACHE: dict[str, Any] = {}


def _add_dll_dir(folder: Path) -> None:
    """把目录同时登记进 DLL 搜索路径与 PATH（CTranslate2 是底层懒加载，双保险）。"""
    import os

    try:
        os.add_dll_directory(str(folder))
    except Exception:
        pass
    entries = os.environ.get("PATH", "").split(os.pathsep)
    if str(folder) not in entries:
        os.environ["PATH"] = str(folder) + os.pathsep + os.environ.get("PATH", "")


def register_nvidia_dlls(pack_root: Path | None = None) -> bool:
    """Register CUDA DLL directories: pip-installed nvidia wheels and the optional GPU pack."""
    import sys

    found = False
    for site_dir in sys.path:
        nvidia_root = Path(site_dir) / "nvidia"
        if not nvidia_root.is_dir():
            continue
        for bin_dir in nvidia_root.glob("*/bin"):
            if bin_dir.is_dir():
                _add_dll_dir(bin_dir)
                found = True
    if pack_root is not None:
        from yanhe_engine.kernel import gpu_pack

        if gpu_pack.activate(pack_root):
            found = True
    return found


def cuda_runtime_available(pack_root: Path | None = None) -> bool:
    """Whether CUDA runtime DLLs can be located (without loading any model)."""
    return register_nvidia_dlls(pack_root)


def clear_whisper_cache() -> None:
    """Drop cached models so a newly installed/removed GPU pack takes effect immediately."""
    _WHISPER_CACHE.clear()


def _silero_vad_available() -> bool:
    """Check whether Faster-Whisper's bundled Silero VAD ONNX asset is present on disk."""
    try:
        from faster_whisper.utils import get_assets_path  # type: ignore

        return any(Path(get_assets_path()).glob("silero_vad*.onnx"))
    except Exception:
        return True


def _is_vad_asset_error(exc: BaseException) -> bool:
    """Detect onnxruntime failures caused by a missing or unreadable VAD model file."""
    text = f"{type(exc).__name__} {exc}".lower()
    if "onnx" not in text:
        return False
    return any(token in text for token in ("no_suchfile", "no such file", "doesn't exist", "not found"))


def transcribe_with_faster_whisper(
    *,
    video_path: Path,
    session_paths: SessionPaths,
    hotwords: list[str],
    model_size: str = "small",
    cfg: AppConfig | None = None,
    asr_api_key: str = "",
    emit: Callable[..., None],
    slides_done_evt: threading.Event | None = None,
) -> list[dict[str, Any]]:
    """Extract noise-filtered 16kHz mono WAV and run Cloud ASR (SiliconFlow/Groq) or Local Faster-Whisper."""
    import os
    import time
    from yanhe_engine.pipeline.asr_engines import (
        dedup_and_merge_segments,
        extract_clean_audio,
        transcribe_cloud_openai_audio,
        transcribe_local_sensevoice,
    )

    def _emit_asr(pct: float, msg: str) -> None:
        if slides_done_evt is None or slides_done_evt.is_set():
            emit("asr", pct, msg)

    wav_path = session_paths.cache / "audio_16k.wav"
    if not wav_path.exists():
        _emit_asr(78.5, "正在提取 16kHz 降噪音频流...")
        extract_clean_audio(video_path, wav_path)

    if cfg and cfg.asr.provider in {"siliconflow", "groq", "openai-compatible"} and asr_api_key.strip() and cfg.asr.base_url:
        try:
            cloud_segs = transcribe_cloud_openai_audio(
                wav_path=wav_path,
                base_url=cfg.asr.base_url,
                api_key=asr_api_key.strip(),
                model=cfg.asr.model,
                hotwords=hotwords,
                emit=emit,
            )
            if cloud_segs:
                return dedup_and_merge_segments(cloud_segs)
        except Exception as exc:
            emit("asr", 81.0, f"云端 ASR 调用失败 ({exc})，已自动降级至本地 Faster-Whisper...")

    if cfg and cfg.asr.provider == "local" and cfg.asr.engine == "sensevoice":
        try:
            sv_dir = session_paths.root.parents[2] / "_models" / "sensevoice"
            sv_segs = transcribe_local_sensevoice(wav_path=wav_path, models_dir=sv_dir, emit=emit)
            if sv_segs:
                return dedup_and_merge_segments(sv_segs)
        except Exception as exc:
            emit("asr", 81.5, f"本地 SenseVoice 不可用 ({exc})，自动切换至 Faster-Whisper...")

    has_cuda_dlls = register_nvidia_dlls(gpu_pack.pack_dir(session_paths.root.parents[2]))
    from faster_whisper import BatchedInferencePipeline, WhisperModel  # type: ignore

    os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")
    models_dir = session_paths.root.parents[2] / "_models" / "whisper"
    models_dir.mkdir(parents=True, exist_ok=True)
    device = "cuda" if has_cuda_dlls else "cpu"
    compute_type = "int8_float16" if has_cuda_dlls else "int8"
    device_mem_label = "显存" if device == "cuda" else "内存"
    cache_key = f"{model_size}:{device}:{compute_type}"
    _emit_asr(79.5, f"正在加载语音识别模型 (Faster-Whisper {model_size} · {device.upper()})...")
    if cache_key in _WHISPER_CACHE:
        model = _WHISPER_CACHE[cache_key]
    else:
        load_done = threading.Event()

        def _monitor_model_download() -> None:
            while not load_done.wait(2.0):
                if slides_done_evt is not None and not slides_done_evt.is_set():
                    continue
                try:
                    incomplete = list(models_dir.rglob("*.incomplete"))
                    if incomplete:
                        mb = max(p.stat().st_size for p in incomplete) / (1024 * 1024)
                        _emit_asr(79.8, f"正在下载模型权重 ({model_size}) · 已缓存 {mb:.0f} MB...")
                    else:
                        _emit_asr(80.5, f"正在将 {model_size} 模型载入 {device.upper()} {device_mem_label}...")
                except Exception:
                    pass

        mon_thread = threading.Thread(target=_monitor_model_download, daemon=True)
        mon_thread.start()
        try:
            try:
                model = WhisperModel(model_size, device=device, compute_type=compute_type, download_root=str(models_dir))
            except Exception:
                if device == "cuda":
                    try:
                        model = WhisperModel(model_size, device="cuda", compute_type="float16", download_root=str(models_dir))
                    except Exception:
                        device = "cpu"
                        model = WhisperModel(model_size, device="cpu", compute_type="int8", download_root=str(models_dir))
                else:
                    model = WhisperModel(model_size, device="cpu", compute_type="int8", download_root=str(models_dir))
            _WHISPER_CACHE[cache_key] = model
        finally:
            load_done.set()

    _emit_asr(81.5, f"模型就绪，开始 {device.upper()} 批处理语音转写 ({model_size})...")
    prompt = "以下是大学课堂普通话讲解。"
    cfg_rep = float(cfg.asr.repetition_penalty) if cfg else 1.0
    rep_pen = max(1.1, cfg_rep) if cfg_rep <= 1.0 else cfg_rep
    temp_schedule = (0.0, 0.2, 0.4, 0.6, 0.8, 1.0)
    vad_params = {
        "threshold": 0.25,
        "min_speech_duration_ms": 100,
        "min_silence_duration_ms": 400,
        "speech_pad_ms": 300,
        "max_speech_duration_s": 15.0,
    }
    def _transcribe_pass(*, vad_filter: bool) -> list[dict[str, Any]]:
        """Run one complete transcription pass; VAD is optional so a missing asset cannot kill the run."""
        vad_kwargs: dict[str, Any] = {"vad_filter": vad_filter}
        if vad_filter:
            vad_kwargs["vad_parameters"] = vad_params
        if device == "cuda":
            try:
                batched = BatchedInferencePipeline(model=model)
                segments_iter, info = batched.transcribe(
                    str(wav_path),
                    language="zh",
                    batch_size=8,
                    beam_size=5,
                    temperature=temp_schedule,
                    without_timestamps=False,
                    condition_on_previous_text=False,
                    no_speech_threshold=0.65,
                    compression_ratio_threshold=2.4,
                    log_prob_threshold=-1.2,
                    repetition_penalty=rep_pen,
                    no_repeat_ngram_size=3,
                    initial_prompt=prompt,
                    **vad_kwargs,
                )
            except Exception:
                segments_iter, info = model.transcribe(
                    str(wav_path),
                    language="zh",
                    beam_size=5,
                    condition_on_previous_text=False,
                    no_speech_threshold=0.65,
                    compression_ratio_threshold=2.4,
                    log_prob_threshold=-1.2,
                    temperature=temp_schedule,
                    repetition_penalty=rep_pen,
                    no_repeat_ngram_size=3,
                    initial_prompt=prompt,
                    **vad_kwargs,
                )
        else:
            segments_iter, info = model.transcribe(
                str(wav_path),
                language="zh",
                beam_size=5,
                condition_on_previous_text=False,
                no_speech_threshold=0.65,
                compression_ratio_threshold=2.4,
                log_prob_threshold=-1.2,
                temperature=temp_schedule,
                repetition_penalty=rep_pen,
                no_repeat_ngram_size=3,
                initial_prompt=prompt,
                **vad_kwargs,
            )
        total_audio_sec = float(getattr(info, "duration", 0.0) or 0.0)
        results: list[dict[str, Any]] = []
        last_emit_t = time.monotonic()
        for seg in segments_iter:
            results.append(
                {
                    "start": round(float(seg.start), 2),
                    "end": round(float(seg.end), 2),
                    "text": seg.text.strip(),
                }
            )
            now_t = time.monotonic()
            if now_t - last_emit_t >= 1.5:
                last_emit_t = now_t
                if total_audio_sec > 0:
                    ratio = min(1.0, float(seg.end) / total_audio_sec)
                    pct = 82.0 + ratio * 8.0
                    _emit_asr(pct, f"语音转写中 ({int(seg.end)}s / {int(total_audio_sec)}s) · 已识别 {len(results)} 段")
                else:
                    _emit_asr(85.0, f"语音转写中 · 已识别 {len(results)} 段")
        return dedup_and_merge_segments(results)

    vad_ready = _silero_vad_available()
    if not vad_ready:
        _emit_asr(81.8, "未检测到人声检测组件（安装包缺少 VAD 小模型），已自动关闭静音过滤继续转写，识别结果不受影响...")
    try:
        return _transcribe_pass(vad_filter=vad_ready)
    except Exception as exc:
        if not vad_ready or not _is_vad_asset_error(exc):
            raise
        _emit_asr(82.0, "人声检测组件加载失败，已自动关闭静音过滤重新转写，识别结果不受影响...")
        return _transcribe_pass(vad_filter=False)
