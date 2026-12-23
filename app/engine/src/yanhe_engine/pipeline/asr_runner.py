"""ASR model routing and local/cloud transcription runner."""

from __future__ import annotations

import json
import re
import threading
from pathlib import Path
from typing import Any, Callable

from yanhe_engine.kernel import gpu_pack
from yanhe_engine.kernel.cancel import check_cancelled
from yanhe_engine.kernel.config import AppConfig
from yanhe_engine.kernel.storage import SessionPaths

_WHISPER_CACHE: dict[str, Any] = {}

#: 强特征：出现即判幻觉（这些词在正常课堂讲解里几乎不会出现）。
_SUBTITLE_STRONG_KEYS: tuple[str, ...] = ("点点栏目",)
#: 弱特征：短句里出现才判幻觉（避免误杀课程里正常提到的“谢谢观看”之类）。
_SUBTITLE_WEAK_KEYS: tuple[str, ...] = ("小铃铛", "字幕由", "谢谢观看", "感谢观看")
#: 「明镜」本身可能只是语音把别的词听错，必须配上这些字幕用语、或整句很短，才算幻觉。
#: 只放课堂上几乎不会出现的词——“转发/支持”容易和“转发展/支持这个观点”撞车，故意不收。
_SUBTITLE_CONTEXT_KEYS: tuple[str, ...] = ("订阅", "打赏", "栏目", "点赞")
_MINGJING_MAX_LEN_NO_CONTEXT = 30
_SUBTITLE_BOILERPLATE_PAIRS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("点赞", ("订阅", "转发", "打赏", "关注")),
)
#: 提示词回声至少要有这么长才算（防“课堂讲解”4 个字被误判）。
_PROMPT_ECHO_MIN_LEN = 6

#: 结尾多久以内算“片尾”（这些时段的超长低置信段最可疑）。
_TAIL_WINDOW_SEC = 180.0
#: 片尾段至少这么长才用置信度判（“下课。”这种 1 秒真话要留住）。
_TAIL_MIN_DURATION_SEC = 2.0
#: 片尾判为噪声的门槛（实测校准：真实的尾巴/正课内容至少有一项不达标）。
_TAIL_MAX_LOGPROB = -0.55
_TAIL_MIN_NO_SPEECH = 0.5
#: 初始提示词及其常见碎片：模型会在静音处把它们吐出来，通常粘在真句子尾巴上。
_PROMPT_FRAGMENTS: tuple[str, ...] = (
    "以下是大学课堂普通话讲解",
    "大学课堂普通话讲解",
    "普通话课堂录音",
    "大学课堂讲解",
    "课堂普通话讲解",
)
#: 片尾下课后闲聊关键词与保留学术关键词
_TAIL_DISMISS_RE = re.compile(r"(?:下课|今天就(?:先)?到这|讲到这里|先讲到这|今天就讲到这|散会)")
_TAIL_CHITCHAT_RE = re.compile(r"^(?:拜拜|再见|老师再见|老师辛苦|辛苦了|谢谢老师|拜|走吧|走了|嗯+|哦+|好+)$")
_TAIL_KEEP_ACADEMIC_RE = re.compile(r"(?:作业|考试|实验|复习|重点|DDL|截止|下周|提交|报告|答疑|题目)", re.IGNORECASE)


def _compact(text: str) -> str:
    return re.sub(r"[\s，,。.!！？?、；;：:·…\"'“”‘’]+", "", text or "")


def _looks_like_subtitle_boilerplate(text: str) -> bool:
    """Detect the classic Whisper hallucination drawn from YouTube subtitle boilerplate."""
    compact = _compact(text)
    if not compact:
        return False
    if any(key in compact for key in _SUBTITLE_STRONG_KEYS):
        return True
    if any(head in compact and any(tail in compact for tail in tails) for head, tails in _SUBTITLE_BOILERPLATE_PAIRS):
        return True
    # 「明镜」容易是别的词被听错（真实案例：把航天器讲解听成「明镜与工程」），
    # 所以只有配上字幕用语、或整句很短时才认定是幻觉。
    if "明镜" in compact:
        has_context = any(key in compact for key in _SUBTITLE_CONTEXT_KEYS)
        if has_context or len(compact) <= _MINGJING_MAX_LEN_NO_CONTEXT:
            return True
    return len(compact) <= 16 and any(key in compact for key in _SUBTITLE_WEAK_KEYS)


def _strip_prompt_fragments(text: str) -> tuple[str, bool]:
    """Remove the ASR prompt/eight-second boilerplate glued to the tail of a real sentence.

    Returns ``(remaining_text, stripped_anything)``.  Real lecture speech often survives with the
    echo appended ("核酸的突变故意导致有些课堂普通话讲解。"), so we cut the echo instead of the
    whole sentence; the caller only drops the segment when nothing meaningful is left.
    """
    out = text
    stripped = False
    for fragment in _PROMPT_FRAGMENTS:
        if fragment in out:
            out = out.replace(fragment, "")
            stripped = True
    if stripped:
        out = re.sub(r"[\s，,。.!！？?、；;：:]+$", "", out)
        out = re.sub(r"^[\s，,。.!！？?、；;：:]+", "", out)
    return out, stripped


def _looks_like_prompt_echo(text: str, prompt: str) -> bool:
    """Detect the model echoing back the `initial_prompt` (it does this on long silences)."""
    compact = _compact(text)
    seed = _compact(prompt)
    if not compact or not seed or len(compact) < _PROMPT_ECHO_MIN_LEN:
        return False
    return len(compact) <= max(24, len(seed) * 2) and (seed in compact or compact in seed)


#: 回声指纹匹配的最长时长（同一批解码出来的短句才会共享同一组概率）。
_ECHO_RESIDUE_MAX_DURATION_SEC = 5.0


def sanitize_transcribed_segments(
    segments: list[dict[str, Any]],
    *,
    total_duration: float = 0.0,
    prompt: str = "",
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Drop ASR hallucinations while keeping every real sentence.

    Returns ``(kept, dropped)``; each dropped entry carries ``start`` / ``text`` / ``reason`` so the
    caller can report what happened instead of silently losing content.
    """
    kept: list[dict[str, Any]] = []
    dropped: list[dict[str, Any]] = []
    tail_from = max(0.0, total_duration - _TAIL_WINDOW_SEC) if total_duration > 0 else float("inf")
    echo_fingerprint: tuple[Any, Any] | None = None
    dismissed_at: float | None = None

    for seg in segments:
        text = str(seg.get("text", "")).strip()
        if not text:
            continue
        start = float(seg.get("start", seg.get("start_sec", 0.0)))
        end = float(seg.get("end", start))
        duration = max(0.0, end - start)
        fingerprint = (seg.get("avg_logprob"), seg.get("no_speech_prob"))
        compact = _compact(text)

        if _looks_like_subtitle_boilerplate(text):
            dropped.append({"start": start, "text": text, "reason": "字幕套话幻觉"})
            echo_fingerprint = None
            continue

        # Prompt echo: cut the echo out of the sentence; drop only if nothing real is left.
        remaining, had_echo = _strip_prompt_fragments(text)
        if had_echo and len(_compact(remaining)) <= 4:
            dropped.append({"start": start, "text": text, "reason": "提示词回声幻觉"})
            echo_fingerprint = fingerprint
            continue
        if had_echo:
            seg = {**seg, "text": remaining}
            text = remaining
            compact = _compact(text)
        elif _looks_like_prompt_echo(text, prompt):
            dropped.append({"start": start, "text": text, "reason": "提示词回声幻觉"})
            echo_fingerprint = fingerprint
            continue

        # Right after an echo, the same decode batch often outputs a few more junk fragments that
        # share exactly the same probabilities. Only those (short + identical fingerprint) follow it.
        if (
            echo_fingerprint is not None
            and fingerprint == echo_fingerprint
            and duration <= _ECHO_RESIDUE_MAX_DURATION_SEC
        ):
            dropped.append({"start": start, "text": text, "reason": "回声批残留"})
            continue
        echo_fingerprint = None

        # Very end of the lecture: poor confidence + high silence probability means music/noise, not
        # a lecture. Measured on real data: this only fires on the trailing garbage segment.
        if (
            start >= tail_from
            and duration >= _TAIL_MIN_DURATION_SEC
            and (seg.get("avg_logprob") is not None and float(seg["avg_logprob"]) < _TAIL_MAX_LOGPROB)
            and (seg.get("no_speech_prob") is not None and float(seg["no_speech_prob"]) > _TAIL_MIN_NO_SPEECH)
        ):
            dropped.append({"start": start, "text": text, "reason": "片尾低置信长段"})
            continue

        # 片尾明确宣布下课之后，隔了较长静音出现的零星告别/闲聊短句过滤（保留作业/考试提醒）
        if start >= tail_from and not _TAIL_KEEP_ACADEMIC_RE.search(text):
            if dismissed_at is not None and (
                _TAIL_CHITCHAT_RE.match(compact)
                or (start - dismissed_at >= 8.0 and len(compact) <= 14)
            ):
                dropped.append({"start": start, "text": text, "reason": "片尾下课后闲聊"})
                continue
            if _TAIL_DISMISS_RE.search(text) and len(compact) <= 24:
                dismissed_at = end

        kept.append(seg)

    return kept, dropped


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
    cancel_event: threading.Event | None = None,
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
                cancel_event=cancel_event,
            )
            if cloud_segs:
                cloud_clean, _cloud_dropped = sanitize_transcribed_segments(
                    dedup_and_merge_segments(cloud_segs)
                )
                return cloud_clean
        except Exception as exc:
            emit("asr", 81.0, f"云端 ASR 调用失败 ({exc})，已自动降级至本地 Faster-Whisper...")

    if cfg and cfg.asr.provider == "local" and cfg.asr.engine == "sensevoice":
        try:
            sv_dir = session_paths.root.parents[2] / "_models" / "sensevoice"
            sv_segs = transcribe_local_sensevoice(
                wav_path=wav_path,
                models_dir=sv_dir,
                emit=emit,
                cancel_event=cancel_event,
            )
            if sv_segs:
                sv_dur = 0.0
                try:
                    import wave
                    with wave.open(str(wav_path), "rb") as wf:
                        fr = wf.getframerate()
                        if fr > 0:
                            sv_dur = wf.getnframes() / float(fr)
                except Exception:
                    sv_dur = max((float(s.get("end", 0.0)) for s in sv_segs), default=0.0)
                sv_clean, _sv_dropped = sanitize_transcribed_segments(
                    dedup_and_merge_segments(sv_segs),
                    total_duration=sv_dur,
                )
                return sv_clean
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
    hotwords_clean = [w.strip() for w in (hotwords or []) if w and w.strip()]
    hotwords_str = ", ".join(list(dict.fromkeys(hotwords_clean))[:30])
    cfg_rep = float(cfg.asr.repetition_penalty) if cfg else 1.0
    rep_pen = max(1.1, cfg_rep) if cfg_rep <= 1.0 else cfg_rep
    temp_schedule = (0.0, 0.2, 0.4)
    vad_params = {
        "threshold": 0.25,
        "min_speech_duration_ms": 100,
        "min_silence_duration_ms": 400,
        "speech_pad_ms": 300,
        "max_speech_duration_s": 15.0,
    }

    def _pick_cuda_batch_sizes() -> list[int]:
        """Pick adaptive batch_size sequence by GPU VRAM (Scheme A) with OOM fallbacks."""
        vram_gb = 0.0
        try:
            import torch

            if torch.cuda.is_available():
                vram_gb = torch.cuda.get_device_properties(0).total_memory / (1024**3)
        except Exception:
            vram_gb = 0.0
        if vram_gb >= 7.5:
            return [16, 8, 4]
        if vram_gb >= 5.5:
            return [12, 8, 4]
        return [8, 4]

    def _transcribe_pass(*, vad_filter: bool) -> list[dict[str, Any]]:
        """Run one complete transcription pass; VAD is optional so a missing asset cannot kill the run."""
        vad_kwargs: dict[str, Any] = {"vad_filter": vad_filter}
        if vad_filter:
            vad_kwargs["vad_parameters"] = vad_params
        if hotwords_str:
            vad_kwargs["hotwords"] = hotwords_str
        segments_iter = None
        info = None
        if device == "cuda":
            batched = BatchedInferencePipeline(model=model)
            for bsz in _pick_cuda_batch_sizes():
                try:
                    segments_iter, info = batched.transcribe(
                        str(wav_path),
                        language="zh",
                        batch_size=bsz,
                        beam_size=2,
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
                    break
                except Exception as exc:
                    if "out of memory" in str(exc).lower():
                        continue
                    segments_iter = None
                    break
            if segments_iter is None:
                segments_iter, info = model.transcribe(
                    str(wav_path),
                    language="zh",
                    beam_size=2,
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
            check_cancelled(cancel_event)
            entry: dict[str, Any] = {
                "start": round(float(seg.start), 2),
                "end": round(float(seg.end), 2),
                "text": seg.text.strip(),
            }
            # Confidence signals travel with the segment so later stages can reject hallucinations.
            logprob = getattr(seg, "avg_logprob", None)
            no_speech = getattr(seg, "no_speech_prob", None)
            if logprob is not None:
                entry["avg_logprob"] = round(float(logprob), 4)
            if no_speech is not None:
                entry["no_speech_prob"] = round(float(no_speech), 4)
            results.append(entry)
            now_t = time.monotonic()
            if now_t - last_emit_t >= 1.5:
                last_emit_t = now_t
                if total_audio_sec > 0:
                    ratio = min(1.0, float(seg.end) / total_audio_sec)
                    pct = 82.0 + ratio * 8.0
                    _emit_asr(pct, f"语音转写中 ({int(seg.end)}s / {int(total_audio_sec)}s) · 已识别 {len(results)} 段")
                else:
                    _emit_asr(85.0, f"语音转写中 · 已识别 {len(results)} 段")
        merged = dedup_and_merge_segments(results)
        kept, dropped = sanitize_transcribed_segments(
            merged, total_duration=total_audio_sec, prompt=prompt
        )
        if dropped:
            # 留个可查的账本：删了哪些、为什么删，用户和我都能复核（绝不静默丢内容）。
            try:
                (session_paths.transcript / "asr_dropped.json").write_text(
                    json.dumps(dropped, ensure_ascii=False, indent=2), encoding="utf-8"
                )
            except OSError:
                pass
            _emit_asr(90.5, f"已剔除 {len(dropped)} 段疑似片尾幻觉（如点赞/订阅套话、静音回声）")
        return kept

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
