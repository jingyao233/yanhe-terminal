"""Shared Pydantic data contracts and configuration models for yanhe-notes."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


def _blank_to_none(value: Any) -> Any:
    if isinstance(value, str):
        stripped = value.strip()
        return stripped if stripped else None
    return value


class _BaseContract(BaseModel):
    """Base model ignoring unknown fields for forward/backward JSON compatibility."""

    model_config = ConfigDict(extra="ignore")


# ---------------------------------------------------------------------------
# Media Toolchain Models
# ---------------------------------------------------------------------------


class MediaBinaries(_BaseContract):
    """Resolved paths to FFmpeg toolchain executables."""

    ffmpeg_path: Path
    ffprobe_path: Path | None = None
    discovery_source: str = "unknown"


class MediaStreamInfo(_BaseContract):
    """Metadata for a single media stream."""

    index: int = Field(ge=0)
    codec_type: Literal["video", "audio", "subtitle", "data", "unknown"] = "unknown"
    codec_name: str = ""
    start_time: float = 0.0
    duration_sec: float = Field(default=0.0, ge=0.0)
    width: int | None = Field(default=None, ge=0)
    height: int | None = Field(default=None, ge=0)
    fps: float | None = Field(default=None, ge=0.0)
    nb_frames: int | None = Field(default=None, ge=0)
    sample_rate: int | None = Field(default=None, ge=0)
    channels: int | None = Field(default=None, ge=0)
    bit_rate: int | None = Field(default=None, ge=0)


class MediaProbeInfo(_BaseContract):
    """Container and primary stream metadata extracted via ffprobe or PyAV."""

    path: str
    format_name: str = ""
    duration_sec: float = Field(default=0.0, ge=0.0)
    start_time: float = 0.0
    has_video: bool = False
    has_audio: bool = False
    video_streams: list[MediaStreamInfo] = Field(default_factory=list)
    audio_streams: list[MediaStreamInfo] = Field(default_factory=list)
    video_start_time: float | None = None
    audio_start_time: float | None = None
    width: int | None = None
    height: int | None = None
    fps: float | None = None
    avg_gop_sec: float | None = None
    sample_rate: int | None = None
    channels: int | None = None
    probe_backend: Literal["ffprobe", "pyav"] = "ffprobe"

    def compute_audio_vga_offset(self, audio_probe: MediaProbeInfo | None = None) -> float:
        """Compute audio-to-video PTS offset in seconds: audio_start_time - video_start_time."""
        video_start = self.video_start_time if self.video_start_time is not None else 0.0
        if audio_probe is not None:
            audio_start = (
                audio_probe.audio_start_time if audio_probe.audio_start_time is not None else 0.0
            )
        else:
            audio_start = self.audio_start_time if self.audio_start_time is not None else 0.0
        return float(audio_start - video_start)


class SampledFrame(_BaseContract):
    """A single sampled video frame with its presentation timestamp."""

    index: int = Field(ge=0)
    pts_sec: float = Field(ge=0.0)
    path: Path


# ---------------------------------------------------------------------------
# Pipeline Artifact Models
# ---------------------------------------------------------------------------


class SessionMeta(_BaseContract):
    """Metadata emitted by Stage 0 (`session_meta.json`)."""

    session_id: str = Field(min_length=1)
    course_name: str = Field(default="Unknown Course", min_length=1)
    duration_sec: float = Field(ge=0.0)
    has_vga: bool = True
    audio_source: Literal["vga", "bluetooth_aac", "video", "local"]
    audio_vga_offset_sec: float = 0.0
    source_url: str | None = None
    video_path: str | None = None
    audio_path: str | None = None


class SlideAppearance(_BaseContract):
    """A contiguous time span during which a slide is visible."""

    start_sec: float = Field(ge=0.0)
    end_sec: float = Field(ge=0.0)

    @model_validator(mode="after")
    def _validate_range(self) -> Self:
        if self.end_sec < self.start_sec:
            raise ValueError("SlideAppearance end_sec must be >= start_sec")
        return self


class SlideEntry(_BaseContract):
    """Metadata for a deduplicated slide in `slides_index.json`."""

    slide_id: int = Field(ge=0)
    image_path: str = Field(min_length=1)
    start_sec: float = Field(ge=0.0)
    end_sec: float = Field(ge=0.0)
    duration_sec: float = Field(ge=0.0)
    appearances: list[SlideAppearance] = Field(default_factory=list)
    phash: str = ""
    ocr_confidence: float = Field(default=0.0, ge=0.0, le=1.0)
    has_heavy_math_or_diagram: bool = False
    ocr_text: str = ""
    slide_group: str | None = None
    reused_from_slide_id: int | None = None

    @field_validator("image_path", mode="before")
    @classmethod
    def _normalize_image_path(cls, value: Any) -> Any:
        if isinstance(value, str):
            return value.replace("\\", "/")
        return value

    @model_validator(mode="before")
    @classmethod
    def _populate_duration_if_omitted(cls, data: Any) -> Any:
        if isinstance(data, dict) and data.get("duration_sec") is None:
            start = data.get("start_sec")
            end = data.get("end_sec")
            if isinstance(start, (int, float)) and isinstance(end, (int, float)):
                if end >= start:
                    data = dict(data)
                    data["duration_sec"] = round(float(end) - float(start), 6)
        return data

    @model_validator(mode="after")
    def _validate_and_populate_appearances(self) -> Self:
        if self.end_sec < self.start_sec:
            raise ValueError("SlideEntry end_sec must be >= start_sec")
        if not self.appearances:
            self.appearances = [
                SlideAppearance(start_sec=self.start_sec, end_sec=self.end_sec)
            ]
        return self


class SlidesIndex(_BaseContract):
    """Root schema for Stage 1 `slides_index.json`."""

    session_id: str = Field(min_length=1)
    course_name: str = "Unknown Course"
    duration_sec: float = Field(ge=0.0)
    source_stream: Literal["VGA", "Video", "Local"] = "VGA"
    slides: list[SlideEntry] = Field(default_factory=list)


class TranscriptSegment(_BaseContract):
    """Single timestamped ASR segment."""

    seg_id: int = Field(ge=0)
    start_sec: float = Field(ge=0.0)
    end_sec: float = Field(ge=0.0)
    text: str
    confidence: float = Field(default=1.0, ge=0.0, le=1.0)

    @model_validator(mode="after")
    def _validate_range(self) -> Self:
        if self.end_sec < self.start_sec:
            raise ValueError("TranscriptSegment end_sec must be >= start_sec")
        return self


class Transcript(_BaseContract):
    """Root schema for Stage 2 `transcript.json`."""

    session_id: str = Field(min_length=1)
    engine: str = Field(min_length=1)
    language: str = "zh-en"
    audio_vga_offset_sec: float = 0.0
    pts_calibrated: bool = True
    segments: list[TranscriptSegment] = Field(default_factory=list)


class AlignedSegment(_BaseContract):
    """Transcript segment tagged with slide boundary context."""

    seg_id: int = Field(ge=0)
    start_sec: float = Field(ge=0.0)
    end_sec: float = Field(ge=0.0)
    text: str
    confidence: float = Field(default=1.0, ge=0.0, le=1.0)
    boundary_tag: Literal["[上一页过渡]", "[本页主体]", "[下一页前导]", "[未对齐]"] = "[本页主体]"
    appearance_index: int = Field(default=0, ge=0)

    @model_validator(mode="after")
    def _validate_range(self) -> Self:
        if self.end_sec < self.start_sec:
            raise ValueError("AlignedSegment end_sec must be >= start_sec")
        return self


class AlignedSlideBundle(_BaseContract):
    """Cross-modal aligned bundle combining a slide with its soft-window transcript."""

    slide: SlideEntry
    segments: list[AlignedSegment] = Field(default_factory=list)
    window_start_sec: float = Field(default=0.0, ge=0.0)
    window_end_sec: float = Field(default=0.0, ge=0.0)
    windows: list[SlideAppearance] = Field(default_factory=list)
    is_silent: bool = False
    hotwords_matched: list[str] = Field(default_factory=list)
    source_stream: Literal["VGA", "Video", "Local"] = "VGA"

    @model_validator(mode="after")
    def _sync_window_and_silence(self) -> Self:
        if "window_start_sec" not in self.model_fields_set:
            self.window_start_sec = self.slide.start_sec
        if "window_end_sec" not in self.model_fields_set:
            self.window_end_sec = self.slide.end_sec
        if self.window_end_sec < self.window_start_sec:
            raise ValueError("AlignedSlideBundle window_end_sec must be >= window_start_sec")
        if "is_silent" not in self.model_fields_set and len(self.segments) == 0:
            self.is_silent = True
        return self


# ---------------------------------------------------------------------------
# Configuration Models
# ---------------------------------------------------------------------------


class Stage0Config(_BaseContract):
    """Configuration for Stage 0 legitimate CAS SSO session media acquisition."""

    api_base_url: str = "https://cbiz.yanhekt.cn"
    auth_token: str | None = Field(default=None, repr=False)
    request_timeout_sec: float = Field(default=30.0, gt=0.0)

    @field_validator("auth_token", mode="before")
    @classmethod
    def _normalize_token(cls, value: Any) -> Any:
        return _blank_to_none(value)

    @field_validator("api_base_url", mode="before")
    @classmethod
    def _normalize_base_url(cls, value: Any) -> Any:
        if isinstance(value, str):
            cleaned = value.strip().rstrip("/")
            return cleaned or "https://cbiz.yanhekt.cn"
        return value


class VLMConfig(_BaseContract):
    """Configuration for Stage 3 externalized OpenAI-compatible VLM client."""

    mock_vlm: bool = False
    api_key: str | None = Field(default=None, repr=False)
    base_url: str | None = "https://api.deepseek.com/v1"
    model_id: str = "deepseek-flash"
    batch_size: int = Field(default=8, ge=1, le=20)
    image_max_width: int = Field(default=960, ge=64)
    image_max_height: int = Field(default=540, ge=64)
    max_concurrency: int = Field(default=4, ge=1, le=32)
    media_resolution: Literal["low", "medium", "high"] | None = None
    timeout_sec: float = Field(default=60.0, gt=0.0)
    max_retries: int = Field(default=3, ge=0, le=10)
    temperature: float = Field(default=0.2, ge=0.0, le=2.0)
    max_tokens: int = Field(default=4096, ge=256)
    soft_window_delta_sec: float = Field(default=4.0, ge=0.0, le=30.0)

    @field_validator("api_key", "base_url", mode="before")
    @classmethod
    def _normalize_optional_strings(cls, value: Any) -> Any:
        return _blank_to_none(value)

    @model_validator(mode="after")
    def _enforce_glm_concurrency(self) -> Self:
        if "glm-4.6v-flash" in self.model_id.lower():
            self.max_concurrency = 1
        return self


class Stage1Config(_BaseContract):
    """Configuration for Stage 1 slide extraction, dedup, and OCR."""

    sample_fps: float = Field(default=1.0, gt=0.0, le=10.0)
    short_gop_threshold_sec: float = Field(default=2.0, gt=0.0)
    ssim_jump_threshold: float = Field(default=0.92, gt=0.0, lt=1.0)
    ssim_gray_zone_upper: float = Field(default=0.97, gt=0.0, lt=1.0)
    ssim_stable_threshold: float = Field(default=0.98, gt=0.0, lt=1.0)
    edge_delta_threshold: float = Field(default=0.02, ge=0.0, le=1.0)
    grid_max_delta_threshold: float = Field(default=0.08, ge=0.0, le=1.0)
    stable_secs: float = Field(default=2.5, ge=0.5, le=15.0)
    camera_stable_secs: float = Field(default=5.0, ge=1.0, le=15.0)
    camera_ssim_jump_threshold: float = Field(default=0.95, gt=0.0, lt=1.0)
    long_change_milestone_sec: float = Field(default=30.0, ge=5.0)
    phash_hamming_threshold: int = Field(default=24, ge=0, le=256)
    phash_borderline_low: int = Field(default=12, ge=0, le=256)
    phash_borderline_high: int = Field(default=32, ge=0, le=256)
    ocr_jaccard_threshold: float = Field(default=0.45, ge=0.0, le=1.0)
    dark_mode_luma_threshold: float = Field(default=85.0, ge=0.0, le=255.0)
    ocr_backend: Literal["auto", "rapidocr", "winrt", "mock"] = "auto"
    device: Literal["cpu", "cuda", "auto"] = "cpu"
    max_hotwords: int = Field(default=200, ge=10, le=500)
    enable_roi_masking: bool = True
    enable_pip_exclusion: bool = True
    export_pdf: bool = True


class Stage2Config(_BaseContract):
    """Configuration for Stage 2 audio extraction, VAD, and local ASR."""

    asr_backend: Literal[
        "auto", "funasr", "sensevoice", "seaco-paraformer", "faster-whisper", "mock"
    ] = "auto"
    funasr_model: str = "iic/SenseVoiceSmall"
    whisper_model: str = "large-v3-turbo"
    language: str = "zh-en"
    device: Literal["cpu", "cuda", "auto"] = "cpu"
    audio_sample_rate: int = Field(default=16000, ge=8000)
    audio_channels: int = Field(default=1, ge=1, le=2)
    mp3_bitrate: str = "32k"
    vad_enabled: bool = True
    vad_min_silence_ms: int = Field(default=650, ge=100, le=5000)
    vad_min_chunk_sec: float = Field(default=15.0, ge=1.0)
    vad_max_chunk_sec: float = Field(default=30.0, ge=5.0)
    vad_threshold: float = Field(default=0.5, ge=0.0, le=1.0)
    calibrate_pts: bool = True
    hf_endpoint: str = "https://hf-mirror.com"


class MediaConfig(_BaseContract):
    """Configuration for FFmpeg discovery, loudness detection, and HLS download."""

    ffmpeg_path: str | None = None
    ffprobe_path: str | None = None
    auto_fetch_static_ffmpeg: bool = False
    silence_threshold_db: float = Field(default=-60.0, le=0.0)
    prefer_vga: bool = True
    download_timeout_sec: float = Field(default=30.0, gt=0.0)
    download_retries: int = Field(default=3, ge=0, le=10)
    hls_concurrency: int = Field(default=4, ge=1, le=32)

    @field_validator("ffmpeg_path", "ffprobe_path", mode="before")
    @classmethod
    def _normalize_paths(cls, value: Any) -> Any:
        return _blank_to_none(value)


class PipelineConfig(_BaseContract):
    """Top-level configuration aggregating all pipeline stages."""

    stage0: Stage0Config = Field(default_factory=Stage0Config)
    vlm: VLMConfig = Field(default_factory=VLMConfig)
    stage1: Stage1Config = Field(default_factory=Stage1Config)
    stage2: Stage2Config = Field(default_factory=Stage2Config)
    media: MediaConfig = Field(default_factory=MediaConfig)
    yanhe_auth_token: str | None = Field(default=None, repr=False)
    yanhe_base_url: str = "https://cbiz.yanhekt.cn"
    export_notes_pdf: bool = False
    hf_endpoint: str = "https://hf-mirror.com"

    @field_validator("yanhe_auth_token", mode="before")
    @classmethod
    def _normalize_auth_token(cls, value: Any) -> Any:
        return _blank_to_none(value)

    @field_validator("yanhe_base_url", mode="before")
    @classmethod
    def _normalize_yanhe_url(cls, value: Any) -> Any:
        if isinstance(value, str):
            cleaned = value.strip().rstrip("/")
            return cleaned or "https://cbiz.yanhekt.cn"
        return value

    @model_validator(mode="after")
    def _sync_stage0_and_hf(self) -> Self:
        stage0_set = "stage0" in self.model_fields_set
        stage0_url_set = stage0_set and "api_base_url" in self.stage0.model_fields_set
        top_url_set = "yanhe_base_url" in self.model_fields_set

        if stage0_url_set and not top_url_set:
            self.yanhe_base_url = self.stage0.api_base_url
        elif top_url_set and not stage0_url_set:
            self.stage0.api_base_url = self.yanhe_base_url
        elif stage0_url_set and top_url_set:
            self.yanhe_base_url = self.stage0.api_base_url

        stage0_tok_set = stage0_set and "auth_token" in self.stage0.model_fields_set
        top_tok_set = "yanhe_auth_token" in self.model_fields_set

        if stage0_tok_set and not top_tok_set:
            self.yanhe_auth_token = self.stage0.auth_token
        elif top_tok_set and not stage0_tok_set:
            self.stage0.auth_token = self.yanhe_auth_token
        elif stage0_tok_set and top_tok_set:
            if self.stage0.auth_token is not None:
                self.yanhe_auth_token = self.stage0.auth_token
            else:
                self.stage0.auth_token = self.yanhe_auth_token

        if "hf_endpoint" in self.model_fields_set and not (
            "stage2" in self.model_fields_set
            and "hf_endpoint" in self.stage2.model_fields_set
        ):
            self.stage2.hf_endpoint = self.hf_endpoint
        elif "stage2" in self.model_fields_set and "hf_endpoint" in self.stage2.model_fields_set:
            self.hf_endpoint = self.stage2.hf_endpoint

        return self
