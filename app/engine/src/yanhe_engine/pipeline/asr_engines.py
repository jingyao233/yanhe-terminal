"""Multi-ASR engine router: SiliconFlow SenseVoiceSmall, Groq Whisper-v3-turbo, FunASR/Paraformer, and overlap chunking."""

from __future__ import annotations

from difflib import SequenceMatcher
from pathlib import Path
import re
import subprocess
from typing import Any, Callable
import wave


def get_wav_duration_sec(wav_path: Path) -> float:
    """Return WAV audio duration in seconds without spawning a subprocess."""
    try:
        with wave.open(str(wav_path), "rb") as wf:
            frames = wf.getnframes()
            rate = wf.getframerate()
            return frames / float(rate) if rate > 0 else 0.0
    except Exception:
        return 0.0


def extract_clean_audio(video_path: Path, wav_path: Path) -> None:
    """Extract 16kHz mono WAV with lightweight high-pass filter for fast, clear ASR."""
    import imageio_ffmpeg  # type: ignore

    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    base_cmd = [
        ffmpeg_exe,
        "-y",
        "-i",
        str(video_path),
        "-vn",
        "-af",
        "highpass=f=80",
        "-acodec",
        "pcm_s16le",
        "-ar",
        "16000",
        "-ac",
        "1",
        str(wav_path),
    ]
    try:
        subprocess.run(base_cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
    except subprocess.CalledProcessError:
        # Fallback without audio filter if a stream rejects highpass
        fallback_cmd = [
            ffmpeg_exe,
            "-y",
            "-i",
            str(video_path),
            "-vn",
            "-acodec",
            "pcm_s16le",
            "-ar",
            "16000",
            "-ac",
            "1",
            str(wav_path),
        ]
        subprocess.run(fallback_cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)


def split_audio_for_cloud(
    wav_path: Path,
    chunk_sec: int = 720,
    overlap_sec: int = 15,
) -> list[tuple[Path, float, float]]:
    """Split WAV into <= 12-minute 48kbps MP3 chunks with 15s overlap to prevent boundary word loss."""
    import imageio_ffmpeg  # type: ignore

    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    chunks_dir = wav_path.parent / "asr_chunks"
    chunks_dir.mkdir(parents=True, exist_ok=True)
    for old in chunks_dir.glob("chunk_*.mp3"):
        old.unlink(missing_ok=True)

    total_sec = get_wav_duration_sec(wav_path)
    safe_overlap = max(0, min(overlap_sec, chunk_sec // 3))
    step = max(1, chunk_sec - safe_overlap)

    if total_sec <= 0.0 or total_sec <= float(chunk_sec):
        out_path = chunks_dir / "chunk_000.mp3"
        subprocess.run(
            [
                ffmpeg_exe,
                "-y",
                "-i",
                str(wav_path),
                "-c:a",
                "libmp3lame",
                "-b:a",
                "48k",
                "-ar",
                "16000",
                "-ac",
                "1",
                str(out_path),
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=True,
        )
        dur = total_sec if total_sec > 0.0 else float(chunk_sec)
        return [(out_path, 0.0, dur)]

    chunks: list[tuple[Path, float, float]] = []
    start = 0.0
    idx = 0
    while start < total_sec - 0.5:
        dur = min(float(chunk_sec), total_sec - start)
        if dur < 0.5:
            break
        out_path = chunks_dir / f"chunk_{idx:03d}.mp3"
        subprocess.run(
            [
                ffmpeg_exe,
                "-y",
                "-ss",
                f"{start:.3f}",
                "-t",
                f"{dur:.3f}",
                "-i",
                str(wav_path),
                "-c:a",
                "libmp3lame",
                "-b:a",
                "48k",
                "-ar",
                "16000",
                "-ac",
                "1",
                str(out_path),
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=True,
        )
        chunks.append((out_path, round(start, 3), round(dur, 3)))
        if start + dur >= total_sec - 0.5:
            break
        start += float(step)
        idx += 1
    return chunks


def _norm_zh(text: str) -> str:
    return re.sub(r"[\s，,。.!！？?、；;：:\"“”'‘’()（）]", "", text)


def _is_overlap_duplicate(prev_text: str, next_text: str) -> bool:
    """Return True if next_text substantially duplicates prev_text in an overlap seam."""
    a = _norm_zh(prev_text)
    b = _norm_zh(next_text)
    if not a or not b:
        return False
    if a == b or (len(b) >= 4 and b in a) or (len(a) >= 4 and a in b):
        return True
    ratio = SequenceMatcher(None, a, b).ratio()
    return ratio >= 0.55


def merge_overlapped_chunk_segments(
    chunk_results: list[tuple[float, float, list[dict[str, Any]]]],
    overlap_sec: float = 15.0,
) -> list[dict[str, Any]]:
    """Merge segments from overlapped audio chunks, deduplicating the seam smoothly."""
    merged: list[dict[str, Any]] = []
    for chunk_idx, (offset_sec, _chunk_dur, segs) in enumerate(chunk_results):
        if chunk_idx == 0:
            merged.extend(segs)
            continue

        seam_end = offset_sec + overlap_sec
        # Keep existing segments whose midpoint is safely before the seam end,
        # and inspect incoming segments inside [offset_sec, seam_end + 2.0] for overlap duplicates.
        tail_window = [s for s in merged if float(s["end"]) >= offset_sec - 2.0]
        for seg in segs:
            st = float(seg["start"])
            en = float(seg["end"])
            txt = str(seg["text"]).strip()
            if not txt:
                continue
            if st <= seam_end + 1.5:
                dup = any(
                    (abs(st - float(p["start"])) <= overlap_sec + 2.0)
                    and _is_overlap_duplicate(str(p["text"]), txt)
                    for p in tail_window
                )
                if dup:
                    continue
            merged.append({"start": round(st, 2), "end": round(en, 2), "text": txt})
    return merged


def _estimate_sentence_segments(text: str, offset_sec: float, total_dur_sec: float) -> list[dict[str, Any]]:
    """Split text into sentences and distribute timestamps proportionally by character count."""
    sentences = [s.strip() for s in re.split(r"(?<=[。！？!?])", text) if s.strip()]
    if not sentences:
        return []
    weights = [max(1, len(_norm_zh(s))) for s in sentences]
    total_w = float(sum(weights))
    dur = max(float(len(sentences)), total_dur_sec)
    cursor = offset_sec
    out: list[dict[str, Any]] = []
    for sent, w in zip(sentences, weights):
        seg_dur = dur * (w / total_w)
        out.append(
            {
                "start": round(cursor, 2),
                "end": round(cursor + seg_dur, 2),
                "text": sent,
            }
        )
        cursor += seg_dur
    return out


def transcribe_cloud_openai_audio(
    *,
    wav_path: Path,
    base_url: str,
    api_key: str,
    model: str,
    hotwords: list[str],
    emit: Callable[..., None],
    overlap_sec: int = 15,
    cancel_event: Any | None = None,
) -> list[dict[str, Any]]:
    """Transcribe audio via OpenAI-compatible /audio/transcriptions with concurrent chunk upload."""
    import threading
    from concurrent.futures import ThreadPoolExecutor, as_completed
    from openai import OpenAI
    from yanhe_engine.kernel.cancel import check_cancelled

    check_cancelled(cancel_event)
    chunks = split_audio_for_cloud(wav_path, chunk_sec=720, overlap_sec=overlap_sec)
    if not chunks:
        raise RuntimeError("音频切片失败")

    prompt = "、".join(hotwords[:12]) if hotwords else None
    results_map: dict[int, tuple[float, float, list[dict[str, Any]]]] = {}
    lock = threading.Lock()
    done_cnt = 0
    total_chunks = len(chunks)
    base = base_url.rstrip("/")

    def _run_chunk(idx: int, chunk_path: Path, offset_sec: float, chunk_dur: float) -> None:
        nonlocal done_cnt
        check_cancelled(cancel_event)
        client = OpenAI(api_key=api_key, base_url=base)
        with chunk_path.open("rb") as fh:
            resp = client.audio.transcriptions.create(
                model=model,
                file=fh,
                language="zh",
                prompt=prompt,
                response_format="verbose_json",
            )
        segs = getattr(resp, "segments", None)
        chunk_segs: list[dict[str, Any]] = []
        if segs:
            for seg in segs:
                st = float(seg.get("start", 0.0) if isinstance(seg, dict) else getattr(seg, "start", 0.0))
                en = float(seg.get("end", st + 3.0) if isinstance(seg, dict) else getattr(seg, "end", st + 3.0))
                txt = str(seg.get("text", "") if isinstance(seg, dict) else getattr(seg, "text", "")).strip()
                if txt:
                    chunk_segs.append({"start": round(offset_sec + st, 2), "end": round(offset_sec + en, 2), "text": txt})
        else:
            text = str(getattr(resp, "text", "") or "").strip()
            if text:
                chunk_segs = _estimate_sentence_segments(text, offset_sec, chunk_dur)
        with lock:
            results_map[idx] = (offset_sec, chunk_dur, chunk_segs)
            done_cnt += 1
            emit("asr", 82.0 + (done_cnt / max(1, total_chunks)) * 8.0, f"云端并发识别中 ({model} · {done_cnt}/{total_chunks} 段)...")

    emit("asr", 82.0, f"开始云端并发识别 ({model} · 共 {total_chunks} 段)...")
    workers = min(3, total_chunks)
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futs = [pool.submit(_run_chunk, idx, cp, off, dur) for idx, (cp, off, dur) in enumerate(chunks)]
        for fut in as_completed(futs):
            check_cancelled(cancel_event)
            fut.result()

    chunk_results = [results_map[i] for i in range(total_chunks)]
    return merge_overlapped_chunk_segments(chunk_results, overlap_sec=float(overlap_sec))


def to_simplified_chinese(text: str) -> str:
    """Convert common Traditional Chinese characters from Whisper output into Simplified Chinese."""
    from yanhe_engine.pipeline.transcript_polish import to_simplified_chinese as _convert

    return _convert(text)


def dedup_and_merge_segments(segments: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Eliminate Whisper repetition loops, prompt echoes, normalize to Simplified Chinese, and merge choppy fragments."""
    from yanhe_engine.pipeline.transcript_polish import clean_disfluency

    cleaned: list[dict[str, Any]] = []
    prev_norm = ""
    for seg in segments:
        txt = to_simplified_chinese(clean_disfluency(str(seg.get("text", "")).strip()))
        if not txt:
            continue
        norm = re.sub(r"[\s，,。.!！？?、；;：:\-]", "", txt)
        if not norm or norm == prev_norm:
            continue
        prev_norm = norm

        st = float(seg.get("start", seg.get("start_sec", 0.0)))
        en = float(seg.get("end", st + 3.0))
        entry: dict[str, Any] = {"start": st, "end": en, "text": txt}
        # Keep the recognizer's confidence signals: they are the only way to tell a real sentence
        # from a hallucination on silence (e.g. Whisper regurgitating subtitle boilerplate).
        for key in ("avg_logprob", "no_speech_prob"):
            if seg.get(key) is not None:
                entry[key] = float(seg[key])

        prev = cleaned[-1] if cleaned else None
        if (
            prev is not None
            and len(prev["text"]) < 65
            and not re.search(r"[。！？!?]$", prev["text"])
            and st - prev["end"] < 2.2
        ):
            prev["text"] = f"{prev['text']}，{txt}".replace("，，", "，")
            prev["end"] = en
            # Merged span keeps the worst confidence of its parts.
            if "avg_logprob" in entry:
                prev_lp = prev.get("avg_logprob")
                prev["avg_logprob"] = entry["avg_logprob"] if prev_lp is None else min(prev_lp, entry["avg_logprob"])
            if "no_speech_prob" in entry:
                prev_ns = prev.get("no_speech_prob")
                prev["no_speech_prob"] = entry["no_speech_prob"] if prev_ns is None else max(prev_ns, entry["no_speech_prob"])
        else:
            cleaned.append(entry)
    return cleaned


def _parse_funasr_result(res: Any, wav_path: Path) -> list[dict[str, Any]]:
    """Parse FunASR output (sentence_info / timestamp / text) into standard [{start, end, text}] segments."""
    if not isinstance(res, list) or not res:
        return []
    item = res[0] if isinstance(res[0], dict) else {}
    sent_info = item.get("sentence_info") if isinstance(item, dict) else None
    if isinstance(sent_info, list) and sent_info:
        out: list[dict[str, Any]] = []
        for s in sent_info:
            txt = re.sub(r"<\|[^|]+\|>", "", str(s.get("text", ""))).strip()
            if not txt:
                continue
            st = float(s.get("start", 0.0)) / 1000.0
            en = float(s.get("end", st * 1000.0 + 3000.0)) / 1000.0
            out.append({"start": round(st, 2), "end": round(en, 2), "text": txt})
        if out:
            return out

    raw_text = str(item.get("text", "") if isinstance(item, dict) else getattr(res[0], "text", ""))
    clean_text = re.sub(r"<\|[^|]+\|>", "", raw_text).strip()
    if not clean_text:
        return []
    total_dur = get_wav_duration_sec(wav_path)
    return _estimate_sentence_segments(clean_text, 0.0, total_dur if total_dur > 0 else 4.0)


def transcribe_local_sensevoice(
    *,
    wav_path: Path,
    models_dir: Path,
    emit: Callable[..., None],
    cancel_event: Any | None = None,
) -> list[dict[str, Any]]:
    """Run local FunASR SenseVoice-Small when funasr is installed, returning timestamped segments."""
    from yanhe_engine.kernel.cancel import check_cancelled

    check_cancelled(cancel_event)
    from funasr import AutoModel  # type: ignore
    emit("asr", 82.0, "正在加载本地 FunASR SenseVoice-Small 中文高精度模型...")
    model = AutoModel(
        model="iic/SenseVoiceSmall",
        vad_model="fsmn-vad",
        vad_kwargs={"max_single_segment_time": 30000},
        hub="ms",
        disable_update=True,
    )
    check_cancelled(cancel_event)
    res = model.generate(input=str(wav_path), cache={}, language="zh", use_itn=True, batch_size_s=60)
    check_cancelled(cancel_event)
    return _parse_funasr_result(res, wav_path)


def transcribe_funasr_paraformer(
    *,
    wav_path: Path,
    hotwords: list[str],
    emit: Callable[..., None],
) -> list[dict[str, Any]]:
    """Standardized FunASR Paraformer-zh + FSMN-VAD + CT-Punc interface returning sentence timestamps."""
    from funasr import AutoModel  # type: ignore

    emit("asr", 82.0, "正在加载 FunASR Paraformer 中文工业级语音识别模型...")
    model = AutoModel(
        model="paraformer-zh",
        vad_model="fsmn-vad",
        punc_model="ct-punc",
        vad_kwargs={"max_single_segment_time": 30000},
        hub="ms",
        disable_update=True,
    )
    hotword_str = " ".join(hotwords[:20]) if hotwords else ""
    res = model.generate(input=str(wav_path), batch_size_s=300, hotword=hotword_str)
    return _parse_funasr_result(res, wav_path)
