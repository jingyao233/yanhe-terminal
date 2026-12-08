"""FFmpeg/FFprobe discovery, PyAV fallback probing, loudness, muxing, and sampling."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
from collections.abc import Mapping
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal

from yanhe_engine.plugins.yanhe_stage0.models import (
    MediaBinaries,
    MediaConfig,
    MediaProbeInfo,
    MediaStreamInfo,
    PipelineConfig,
    SampledFrame,
)

__all__ = [
    "MediaBinaries",
    "MediaBinaryError",
    "MediaCommandError",
    "MediaError",
    "MediaProbeInfo",
    "MediaStreamInfo",
    "SampledFrame",
    "choose_sampling_mode",
    "detect_audio_loudness",
    "discover_binaries",
    "extract_audio_copy",
    "extract_frame_at",
    "extract_mp3_32k",
    "extract_wav_16k_mono",
    "mux_av_copy",
    "mux_hls_copy",
    "probe_media",
    "sample_frames",
]

_BILIDOWN_FFMPEG = Path(r"C:\Program Files\bilidown\resources\bin\ffmpeg.exe")
_VOLUMEDETECT_RE = re.compile(r"mean_volume:\s*(-?[\d.]+|-inf)\s*dB")
_SHOWINFO_PTS_RE = re.compile(r"\bpts_time:\s*([+-]?\d+(?:\.\d+)?)")


class MediaError(RuntimeError):
    """Base error for media toolchain operations."""


class MediaBinaryError(MediaError, FileNotFoundError):
    """Raised when required FFmpeg/FFprobe executables cannot be found."""


class MediaCommandError(MediaError):
    """Raised when an FFmpeg/FFprobe subprocess fails unexpectedly."""


def _run_subprocess(args: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        args,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )


def _exe_name(stem: str) -> str:
    return f"{stem}.exe" if sys.platform == "win32" else stem


def _resolve_static_ffmpeg(auto_fetch: bool) -> tuple[Path | None, Path | None]:
    try:
        import static_ffmpeg.run as sf_run  # type: ignore[import-untyped]
    except Exception:
        return None, None

    try:
        if auto_fetch:
            ffmpeg_str, ffprobe_str = sf_run.get_or_fetch_platform_executables_else_raise()
            ffmpeg_p = Path(ffmpeg_str) if ffmpeg_str else None
            ffprobe_p = Path(ffprobe_str) if ffprobe_str else None
            if ffmpeg_p and ffmpeg_p.is_file():
                return ffmpeg_p, (ffprobe_p if ffprobe_p and ffprobe_p.is_file() else None)
            return None, None

        platform_dir = Path(sf_run.get_platform_dir())
        ffmpeg_candidate = platform_dir / _exe_name("ffmpeg")
        ffprobe_candidate = platform_dir / _exe_name("ffprobe")
        if (platform_dir / "installed.crumb").is_file() and ffmpeg_candidate.is_file():
            return (
                ffmpeg_candidate,
                ffprobe_candidate if ffprobe_candidate.is_file() else None,
            )
    except Exception:
        return None, None

    return None, None


def _resolve_imageio_ffmpeg() -> Path | None:
    try:
        import imageio_ffmpeg  # type: ignore[import-untyped]

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe:
            path = Path(exe)
            if path.is_file():
                return path
    except Exception:
        return None
    return None


def discover_binaries(
    config: PipelineConfig | MediaConfig | None = None,
) -> MediaBinaries:
    """Discover ffmpeg (required) and ffprobe (optional, PyAV fallback available)."""
    if isinstance(config, PipelineConfig):
        media_cfg = config.media
    elif isinstance(config, MediaConfig):
        media_cfg = config
    else:
        media_cfg = MediaConfig()

    ffmpeg_path: Path | None = None
    ffprobe_path: Path | None = None
    source = "unknown"
    static_ffprobe: Path | None = None

    # 1. Explicit config ffmpeg_path
    if media_cfg.ffmpeg_path:
        candidate = Path(media_cfg.ffmpeg_path)
        if not candidate.is_file():
            raise MediaBinaryError(f"Configured media.ffmpeg_path does not exist: {candidate}")
        ffmpeg_path = candidate
        source = "config"

    # 2. YANHE_FFMPEG_PATH env var
    if ffmpeg_path is None:
        env_ffmpeg = os.environ.get("YANHE_FFMPEG_PATH", "").strip()
        if env_ffmpeg:
            candidate = Path(env_ffmpeg)
            if not candidate.is_file():
                raise MediaBinaryError(
                    f"YANHE_FFMPEG_PATH points to missing file: {candidate}"
                )
            ffmpeg_path = candidate
            source = "env"

    # 3. System PATH
    if ffmpeg_path is None:
        which_ffmpeg = shutil.which("ffmpeg")
        if which_ffmpeg:
            ffmpeg_path = Path(which_ffmpeg)
            source = "path"

    # 4. static_ffmpeg (cached by default, or fetch if auto_fetch_static_ffmpeg=True)
    if ffmpeg_path is None:
        sf_ffmpeg, static_ffprobe = _resolve_static_ffmpeg(media_cfg.auto_fetch_static_ffmpeg)
        if sf_ffmpeg is not None:
            ffmpeg_path = sf_ffmpeg
            source = "static_ffmpeg"

    # 5. imageio_ffmpeg bundled binary
    if ffmpeg_path is None:
        iio_ffmpeg = _resolve_imageio_ffmpeg()
        if iio_ffmpeg is not None:
            ffmpeg_path = iio_ffmpeg
            source = "imageio_ffmpeg"

    # 6. Windows bilidown fallback
    if ffmpeg_path is None and sys.platform == "win32" and _BILIDOWN_FFMPEG.is_file():
        ffmpeg_path = _BILIDOWN_FFMPEG
        source = "bilidown"

    if ffmpeg_path is None:
        raise MediaBinaryError(
            "Unable to locate ffmpeg binary. Install static-ffmpeg / imageio-ffmpeg / "
            "system FFmpeg, or set YANHE_FFMPEG_PATH / media.ffmpeg_path."
        )

    # ffprobe discovery: config -> env -> PATH -> sibling dir -> static_ffmpeg -> None
    if media_cfg.ffprobe_path:
        probe_candidate = Path(media_cfg.ffprobe_path)
        if not probe_candidate.is_file():
            raise MediaBinaryError(
                f"Configured media.ffprobe_path does not exist: {probe_candidate}"
            )
        ffprobe_path = probe_candidate
    else:
        env_ffprobe = os.environ.get("YANHE_FFPROBE_PATH", "").strip()
        if env_ffprobe:
            probe_candidate = Path(env_ffprobe)
            if not probe_candidate.is_file():
                raise MediaBinaryError(
                    f"YANHE_FFPROBE_PATH points to missing file: {probe_candidate}"
                )
            ffprobe_path = probe_candidate
        else:
            which_ffprobe = shutil.which("ffprobe")
            if which_ffprobe:
                ffprobe_path = Path(which_ffprobe)
            else:
                sibling_probe = ffmpeg_path.parent / _exe_name("ffprobe")
                if sibling_probe.is_file():
                    ffprobe_path = sibling_probe
                elif static_ffprobe is not None and static_ffprobe.is_file():
                    ffprobe_path = static_ffprobe

    return MediaBinaries(
        ffmpeg_path=ffmpeg_path,
        ffprobe_path=ffprobe_path,
        discovery_source=source,
    )


def _safe_float(value: Any, default: float = 0.0) -> float:
    if value is None:
        return default
    try:
        parsed = float(value)
        return parsed if parsed == parsed else default
    except (TypeError, ValueError):
        return default


def _safe_int(value: Any) -> int | None:
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _parse_fps(rate_str: Any) -> float | None:
    if not rate_str or not isinstance(rate_str, str):
        return None
    rate_str = rate_str.strip()
    if "/" in rate_str:
        num_s, den_s = rate_str.split("/", 1)
        try:
            num = float(num_s)
            den = float(den_s)
            if den <= 0.0 or num <= 0.0:
                return None
            return round(num / den, 6)
        except ValueError:
            return None
    try:
        val = float(rate_str)
        return val if val > 0.0 else None
    except ValueError:
        return None


def _compute_avg_gop_from_keyframes(
    keyframe_pts: list[float], duration_sec: float
) -> float | None:
    if len(keyframe_pts) >= 2:
        span = keyframe_pts[-1] - keyframe_pts[0]
        if span > 0.0:
            return round(span / (len(keyframe_pts) - 1), 6)
    if len(keyframe_pts) == 1 and duration_sec > 0.0:
        return round(min(duration_sec, 60.0), 6)
    return None


def _probe_via_ffprobe(media_path: Path, ffprobe_path: Path) -> MediaProbeInfo:
    proc = _run_subprocess(
        [
            str(ffprobe_path),
            "-v",
            "error",
            "-show_format",
            "-show_streams",
            "-of",
            "json",
            str(media_path),
        ]
    )
    if proc.returncode != 0:
        raise MediaCommandError(
            f"ffprobe failed ({proc.returncode}) on {media_path}: {proc.stderr.strip()}"
        )

    try:
        payload = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise MediaCommandError(f"ffprobe returned invalid JSON for {media_path}: {exc}") from exc

    fmt = payload.get("format") or {}
    format_name = str(fmt.get("format_name") or "")
    duration_sec = max(0.0, _safe_float(fmt.get("duration"), 0.0))
    start_time = _safe_float(fmt.get("start_time"), 0.0)

    video_streams: list[MediaStreamInfo] = []
    audio_streams: list[MediaStreamInfo] = []

    for idx, raw_stream in enumerate(payload.get("streams") or []):
        raw_type = str(raw_stream.get("codec_type") or "unknown")
        codec_type: Literal["video", "audio", "subtitle", "data", "unknown"]
        if raw_type in ("video", "audio", "subtitle", "data"):
            codec_type = raw_type  # type: ignore[assignment]
        else:
            codec_type = "unknown"

        s_dur = max(0.0, _safe_float(raw_stream.get("duration"), duration_sec))
        s_start = _safe_float(raw_stream.get("start_time"), start_time)
        fps = _parse_fps(raw_stream.get("avg_frame_rate")) or _parse_fps(
            raw_stream.get("r_frame_rate")
        )
        stream_info = MediaStreamInfo(
            index=int(raw_stream.get("index", idx)),
            codec_type=codec_type,
            codec_name=str(raw_stream.get("codec_name") or ""),
            start_time=s_start,
            duration_sec=s_dur,
            width=_safe_int(raw_stream.get("width")),
            height=_safe_int(raw_stream.get("height")),
            fps=fps,
            nb_frames=_safe_int(raw_stream.get("nb_frames")),
            sample_rate=_safe_int(raw_stream.get("sample_rate")),
            channels=_safe_int(raw_stream.get("channels")),
            bit_rate=_safe_int(raw_stream.get("bit_rate")),
        )
        if codec_type == "video":
            video_streams.append(stream_info)
        elif codec_type == "audio":
            audio_streams.append(stream_info)

    avg_gop_sec: float | None = None
    if video_streams:
        pkt_proc = _run_subprocess(
            [
                str(ffprobe_path),
                "-v",
                "error",
                "-select_streams",
                "v:0",
                "-show_packets",
                "-show_entries",
                "packet=pts_time,flags",
                "-read_intervals",
                "%+60",
                "-of",
                "json",
                str(media_path),
            ]
        )
        if pkt_proc.returncode == 0 and pkt_proc.stdout.strip():
            try:
                pkt_data = json.loads(pkt_proc.stdout)
                kf_pts: list[float] = []
                for pkt in pkt_data.get("packets") or []:
                    flags = str(pkt.get("flags") or "")
                    if "K" in flags and pkt.get("pts_time") is not None:
                        try:
                            kf_pts.append(float(pkt["pts_time"]))
                        except (TypeError, ValueError):
                            continue
                avg_gop_sec = _compute_avg_gop_from_keyframes(kf_pts, duration_sec)
            except json.JSONDecodeError:
                avg_gop_sec = None

    primary_v = video_streams[0] if video_streams else None
    primary_a = audio_streams[0] if audio_streams else None

    if duration_sec == 0.0:
        stream_durs = [s.duration_sec for s in (*video_streams, *audio_streams)]
        duration_sec = max(stream_durs, default=0.0)

    return MediaProbeInfo(
        path=str(media_path),
        format_name=format_name,
        duration_sec=duration_sec,
        start_time=start_time,
        has_video=bool(video_streams),
        has_audio=bool(audio_streams),
        video_streams=video_streams,
        audio_streams=audio_streams,
        video_start_time=primary_v.start_time if primary_v else None,
        audio_start_time=primary_a.start_time if primary_a else None,
        width=primary_v.width if primary_v else None,
        height=primary_v.height if primary_v else None,
        fps=primary_v.fps if primary_v else None,
        avg_gop_sec=avg_gop_sec,
        sample_rate=primary_a.sample_rate if primary_a else None,
        channels=primary_a.channels if primary_a else None,
        probe_backend="ffprobe",
    )


def _probe_via_pyav(media_path: Path) -> MediaProbeInfo:
    import av

    try:
        with av.open(str(media_path), mode="r") as container:
            duration_sec = (
                max(0.0, float(container.duration / av.time_base))
                if container.duration
                else 0.0
            )
            start_time = (
                float(container.start_time / av.time_base)
                if container.start_time is not None
                else 0.0
            )
            format_name = str(getattr(container.format, "name", "") or "")

            video_streams: list[MediaStreamInfo] = []
            audio_streams: list[MediaStreamInfo] = []
            first_av_video_stream = None

            for stream in container.streams:
                raw_type = str(getattr(stream, "type", "unknown"))
                codec_type: Literal["video", "audio", "subtitle", "data", "unknown"]
                if raw_type in ("video", "audio", "subtitle", "data"):
                    codec_type = raw_type  # type: ignore[assignment]
                else:
                    codec_type = "unknown"

                tb = stream.time_base
                s_start = (
                    float(stream.start_time * tb)
                    if (stream.start_time is not None and tb is not None)
                    else 0.0
                )
                s_dur = (
                    max(0.0, float(stream.duration * tb))
                    if (stream.duration is not None and tb is not None)
                    else duration_sec
                )
                codec_ctx = getattr(stream, "codec_context", None)
                raw_name = getattr(codec_ctx, "name", "") or getattr(stream, "name", "")
                codec_name = str(raw_name or "")
                bit_rate = _safe_int(getattr(codec_ctx, "bit_rate", None))

                fps: float | None = None
                width: int | None = None
                height: int | None = None
                nb_frames: int | None = None
                sample_rate: int | None = None
                channels: int | None = None

                if codec_type == "video":
                    width = _safe_int(getattr(stream, "width", None))
                    height = _safe_int(getattr(stream, "height", None))
                    avg_rate = getattr(stream, "average_rate", None)
                    guessed_rate = getattr(stream, "guessed_rate", None)
                    if avg_rate:
                        fps = round(float(avg_rate), 6)
                    elif guessed_rate:
                        fps = round(float(guessed_rate), 6)
                    frames = _safe_int(getattr(stream, "frames", None))
                    nb_frames = frames if frames and frames > 0 else None
                    if first_av_video_stream is None:
                        first_av_video_stream = stream
                elif codec_type == "audio":
                    sample_rate = _safe_int(getattr(stream, "sample_rate", None))
                    channels = _safe_int(getattr(stream, "channels", None))

                info = MediaStreamInfo(
                    index=int(stream.index),
                    codec_type=codec_type,
                    codec_name=codec_name,
                    start_time=s_start,
                    duration_sec=s_dur,
                    width=width,
                    height=height,
                    fps=fps,
                    nb_frames=nb_frames,
                    sample_rate=sample_rate,
                    channels=channels,
                    bit_rate=bit_rate,
                )
                if codec_type == "video":
                    video_streams.append(info)
                elif codec_type == "audio":
                    audio_streams.append(info)

            avg_gop_sec: float | None = None
            if first_av_video_stream is not None:
                kf_pts: list[float] = []
                first_pkt_t: float | None = None
                fallback_tb = first_av_video_stream.time_base
                try:
                    for pkt in container.demux(first_av_video_stream):
                        tb = pkt.time_base or fallback_tb
                        if pkt.pts is None or tb is None:
                            continue
                        t = float(pkt.pts * tb)
                        if first_pkt_t is None:
                            first_pkt_t = t
                        if pkt.is_keyframe:
                            kf_pts.append(t)
                        if t - first_pkt_t > 60.0 and len(kf_pts) >= 2:
                            break
                except Exception:
                    pass
                avg_gop_sec = _compute_avg_gop_from_keyframes(kf_pts, duration_sec)
    except Exception as exc:
        raise MediaCommandError(f"PyAV failed to probe {media_path}: {exc}") from exc

    if duration_sec == 0.0:
        stream_durs = [s.duration_sec for s in (*video_streams, *audio_streams)]
        duration_sec = max(stream_durs, default=0.0)

    primary_v = video_streams[0] if video_streams else None
    primary_a = audio_streams[0] if audio_streams else None

    return MediaProbeInfo(
        path=str(media_path),
        format_name=format_name,
        duration_sec=duration_sec,
        start_time=start_time,
        has_video=bool(video_streams),
        has_audio=bool(audio_streams),
        video_streams=video_streams,
        audio_streams=audio_streams,
        video_start_time=primary_v.start_time if primary_v else None,
        audio_start_time=primary_a.start_time if primary_a else None,
        width=primary_v.width if primary_v else None,
        height=primary_v.height if primary_v else None,
        fps=primary_v.fps if primary_v else None,
        avg_gop_sec=avg_gop_sec,
        sample_rate=primary_a.sample_rate if primary_a else None,
        channels=primary_a.channels if primary_a else None,
        probe_backend="pyav",
    )


def probe_media(
    path: str | Path, binaries: MediaBinaries | None = None
) -> MediaProbeInfo:
    """Probe media container/streams using ffprobe, falling back to PyAV."""
    media_path = Path(path)
    if not media_path.is_file():
        raise FileNotFoundError(f"Media file not found: {media_path}")

    resolved = binaries or discover_binaries()
    if resolved.ffprobe_path is not None:
        try:
            return _probe_via_ffprobe(media_path, resolved.ffprobe_path)
        except MediaCommandError:
            try:
                return _probe_via_pyav(media_path)
            except MediaCommandError:
                raise
    return _probe_via_pyav(media_path)


def detect_audio_loudness(
    path: str | Path, binaries: MediaBinaries | None = None
) -> float | None:
    """Return mean_volume in dB via FFmpeg volumedetect, or None if no audio stream."""
    media_path = Path(path)
    if not media_path.is_file():
        raise FileNotFoundError(f"Media file not found: {media_path}")

    resolved = binaries or discover_binaries()
    proc = _run_subprocess(
        [
            str(resolved.ffmpeg_path),
            "-hide_banner",
            "-nostats",
            "-i",
            str(media_path),
            "-vn",
            "-af",
            "volumedetect",
            "-f",
            "null",
            "-",
        ]
    )
    stderr = proc.stderr or ""
    match = _VOLUMEDETECT_RE.search(stderr)
    if match:
        token = match.group(1)
        if token == "-inf":
            return -120.0
        return float(token)

    lowered = stderr.lower()
    if (
        "does not contain any stream" in lowered
        or "matches no streams" in lowered
        or "stream map" in lowered
    ):
        return None

    try:
        probe = probe_media(media_path, resolved)
        if not probe.has_audio:
            return None
    except MediaError:
        pass

    if proc.returncode != 0:
        raise MediaCommandError(
            f"ffmpeg volumedetect failed ({proc.returncode}) on {media_path}: {stderr.strip()}"
        )
    return None


def mux_hls_copy(
    m3u8_path: str | Path,
    output_path: str | Path,
    *,
    binaries: MediaBinaries | None = None,
    allow_network: bool = False,
    headers: Mapping[str, str] | None = None,
) -> Path:
    """Remux an HLS playlist into an MP4/TS container without re-encoding."""
    resolved = binaries or discover_binaries()
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)

    whitelist = "file,http,https,tcp,tls,crypto" if allow_network else "file,crypto,data"
    cmd = [
        str(resolved.ffmpeg_path),
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-protocol_whitelist",
        whitelist,
        "-allowed_extensions",
        "ALL",
    ]
    if headers:
        header_blob = "".join(f"{k}: {v}\r\n" for k, v in headers.items())
        cmd.extend(["-headers", header_blob])

    cmd.extend(["-i", str(m3u8_path), "-c", "copy"])
    if out.suffix.lower() == ".mp4":
        cmd.extend(["-movflags", "+faststart"])
    cmd.append(str(out))

    proc = _run_subprocess(cmd)
    if proc.returncode != 0 or not out.is_file():
        raise MediaCommandError(
            f"mux_hls_copy failed ({proc.returncode}) for {m3u8_path}: {proc.stderr.strip()}"
        )
    return out


def mux_av_copy(
    video_path: str | Path,
    audio_path: str | Path,
    output_path: str | Path,
    *,
    binaries: MediaBinaries | None = None,
    shortest: bool = False,
) -> Path:
    """Mux separate video and audio streams into a single container via stream copy."""
    v_path = Path(video_path)
    a_path = Path(audio_path)
    if not v_path.is_file():
        raise FileNotFoundError(f"Video file not found: {v_path}")
    if not a_path.is_file():
        raise FileNotFoundError(f"Audio file not found: {a_path}")

    resolved = binaries or discover_binaries()
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)

    cmd = [
        str(resolved.ffmpeg_path),
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(v_path),
        "-i",
        str(a_path),
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-c",
        "copy",
    ]
    if shortest:
        cmd.append("-shortest")
    cmd.append(str(out))

    proc = _run_subprocess(cmd)
    if proc.returncode != 0 or not out.is_file():
        raise MediaCommandError(
            f"mux_av_copy failed ({proc.returncode}): {proc.stderr.strip()}"
        )
    return out


def extract_audio_copy(
    input_path: str | Path,
    output_path: str | Path,
    *,
    binaries: MediaBinaries | None = None,
) -> Path:
    """Extract audio stream without re-encoding (`-vn -c:a copy`)."""
    src = Path(input_path)
    if not src.is_file():
        raise FileNotFoundError(f"Input media file not found: {src}")

    resolved = binaries or discover_binaries()
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)

    proc = _run_subprocess(
        [
            str(resolved.ffmpeg_path),
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(src),
            "-vn",
            "-c:a",
            "copy",
            str(out),
        ]
    )
    if proc.returncode != 0 or not out.is_file():
        raise MediaCommandError(
            f"extract_audio_copy failed ({proc.returncode}) on {src}: {proc.stderr.strip()}"
        )
    return out


def extract_wav_16k_mono(
    input_path: str | Path,
    output_path: str | Path,
    *,
    binaries: MediaBinaries | None = None,
    sample_rate: int = 16000,
    channels: int = 1,
) -> Path:
    """Extract 16kHz mono PCM S16LE WAV audio for local VAD + ASR."""
    src = Path(input_path)
    if not src.is_file():
        raise FileNotFoundError(f"Input media file not found: {src}")

    resolved = binaries or discover_binaries()
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)

    proc = _run_subprocess(
        [
            str(resolved.ffmpeg_path),
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(src),
            "-vn",
            "-acodec",
            "pcm_s16le",
            "-ac",
            str(channels),
            "-ar",
            str(sample_rate),
            str(out),
        ]
    )
    if proc.returncode != 0 or not out.is_file():
        raise MediaCommandError(
            f"extract_wav_16k_mono failed ({proc.returncode}) on {src}: {proc.stderr.strip()}"
        )
    return out


def extract_mp3_32k(
    input_path: str | Path,
    output_path: str | Path,
    *,
    binaries: MediaBinaries | None = None,
    bitrate: str = "32k",
    sample_rate: int = 16000,
    channels: int = 1,
) -> Path:
    """Extract low-bitrate mono MP3 audio (`32kbps` default)."""
    src = Path(input_path)
    if not src.is_file():
        raise FileNotFoundError(f"Input media file not found: {src}")

    resolved = binaries or discover_binaries()
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)

    proc = _run_subprocess(
        [
            str(resolved.ffmpeg_path),
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(src),
            "-vn",
            "-c:a",
            "libmp3lame",
            "-b:a",
            bitrate,
            "-ac",
            str(channels),
            "-ar",
            str(sample_rate),
            str(out),
        ]
    )
    if proc.returncode != 0 or not out.is_file():
        raise MediaCommandError(
            f"extract_mp3_32k failed ({proc.returncode}) on {src}: {proc.stderr.strip()}"
        )
    return out


def choose_sampling_mode(
    probe: MediaProbeInfo, short_gop_threshold_sec: float = 2.0
) -> Literal["fps", "nokey"]:
    """Select keyframe-only sampling iff avg_gop_sec <= short_gop_threshold_sec."""
    if probe.avg_gop_sec is not None and probe.avg_gop_sec <= short_gop_threshold_sec:
        return "nokey"
    return "fps"


@lru_cache(maxsize=16)
def _vfr_flag(ffmpeg_path: str) -> str:
    """Return '-fps_mode' on FFmpeg >= 5.1 (incl. 9.x) or '-vsync' on FFmpeg <= 5.0."""
    proc = _run_subprocess([ffmpeg_path, "-hide_banner", "-h", "long"])
    combined = (proc.stdout or "") + "\n" + (proc.stderr or "")
    if "-fps_mode" in combined:
        return "-fps_mode"
    if "-vsync" in combined:
        return "-vsync"
    return "-vsync"


def sample_frames(
    video_path: str | Path,
    output_dir: str | Path,
    *,
    binaries: MediaBinaries | None = None,
    fps: float = 1.0,
    use_nokey: bool = False,
    grayscale: bool = False,
    max_width: int | None = None,
) -> list[SampledFrame]:
    """Sample video frames as PNGs and capture exact PTS timestamps via showinfo."""
    src = Path(video_path)
    if not src.is_file():
        raise FileNotFoundError(f"Video file not found: {src}")

    resolved = binaries or discover_binaries()
    out_dir = Path(output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    for stale in out_dir.glob("frame_*.png"):
        stale.unlink()

    filters: list[str] = []
    if not use_nokey:
        filters.append(f"fps={fps}")
    if max_width is not None:
        filters.append(f"scale='min(iw,{max_width})':-2")
    if grayscale:
        filters.append("format=gray")
    filters.append("showinfo")

    cmd: list[str] = [
        str(resolved.ffmpeg_path),
        "-y",
        "-hide_banner",
        "-loglevel",
        "info",
    ]
    if use_nokey:
        cmd.extend(["-skip_frame", "nokey"])
    cmd.extend(
        [
            "-i",
            str(src),
            "-vf",
            ",".join(filters),
            _vfr_flag(str(resolved.ffmpeg_path)),
            "vfr",
            str(out_dir / "frame_%06d.png"),
        ]
    )

    proc = _run_subprocess(cmd)
    if proc.returncode != 0:
        raise MediaCommandError(
            f"sample_frames failed ({proc.returncode}) on {src}: {proc.stderr.strip()}"
        )

    pts_values = [
        max(0.0, float(match.group(1)))
        for match in _SHOWINFO_PTS_RE.finditer(proc.stderr or "")
    ]
    frame_paths = sorted(out_dir.glob("frame_*.png"))

    results: list[SampledFrame] = []
    for idx, frame_path in enumerate(frame_paths):
        pts_sec = pts_values[idx] if idx < len(pts_values) else round(idx / max(fps, 0.1), 6)
        results.append(SampledFrame(index=idx, pts_sec=pts_sec, path=frame_path))
    return results


def extract_frame_at(
    video_path: str | Path,
    timestamp_sec: float,
    output_path: str | Path,
    *,
    binaries: MediaBinaries | None = None,
) -> Path:
    """Extract a single frame at the specified timestamp in seconds."""
    src = Path(video_path)
    if not src.is_file():
        raise FileNotFoundError(f"Video file not found: {src}")

    resolved = binaries or discover_binaries()
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)

    proc = _run_subprocess(
        [
            str(resolved.ffmpeg_path),
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-ss",
            f"{max(0.0, timestamp_sec):.3f}",
            "-i",
            str(src),
            "-frames:v",
            "1",
            str(out),
        ]
    )
    if proc.returncode != 0 or not out.is_file():
        raise MediaCommandError(
            f"extract_frame_at failed ({proc.returncode}) on {src}: {proc.stderr.strip()}"
        )
    return out
