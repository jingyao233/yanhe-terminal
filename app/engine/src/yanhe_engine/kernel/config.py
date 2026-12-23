"""Hierarchical configuration: Global default -> Course override -> Session override."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from yanhe_engine.kernel.jsonio import JsonReadError, backup_broken_file, load_json


class HardwareConfig(BaseModel):
    prefer_gpu: bool = True
    device_policy: Literal["auto", "cuda", "directml", "cpu"] = "auto"
    max_workers: int = 4
    low_power_mode: bool = False


class SlideFilterConfig(BaseModel):
    sample_fps: float = 1.0
    non_ppt_filter_enabled: bool = True
    dedup_revisit_enabled: bool = True
    phash_threshold: int = 8
    text_jaccard_threshold: float = 0.72
    min_slide_duration_sec: float = 3.0


class AsrConfig(BaseModel):
    engine: Literal["faster-whisper", "sensevoice", "paraformer", "groq-whisper", "cloud"] = "faster-whisper"
    provider: Literal["local", "siliconflow", "groq", "aliyun-paraformer", "openai-compatible"] = "local"
    base_url: str = "https://api.siliconflow.cn/v1"
    model: str = "FunAudioLLM/SenseVoiceSmall"
    whisper_model_size: Literal["tiny", "base", "small", "medium", "large-v3-turbo"] = "small"
    repetition_penalty: float = 1.0
    clean_emoji_and_foreign_kana: bool = True
    local_homophone_correction: bool = True
    llm_contextual_correction: bool = False
    inject_window_hotwords: bool = True
    custom_hotwords: list[str] = Field(default_factory=list)


class LlmPolicyConfig(BaseModel):
    """Unified Model Hub & AI-induction toggles for learning-critical stages."""

    provider: str = "openai-compatible"
    model: str = "qwen3.5-flash"
    base_url: str = "https://dashscope.aliyuncs.com/compatible-mode/v1"
    note_preset: Literal["detailed", "exam", "formula", "code"] = "detailed"
    note_source_focus: Literal["balanced", "speech", "slides"] = "balanced"
    enable_ai_notes: bool = True
    enable_ai_hotwords: bool = False
    enable_ai_title: bool = True
    enable_ai_asr_fix: bool = False


class RetentionConfig(BaseModel):
    """Unchecked artifacts are skipped without processing."""

    keep_video: bool = False
    keep_audio: bool = False
    keep_slides: bool = True
    keep_transcript: bool = True
    keep_notes: bool = True


class UpdateConfig(BaseModel):
    """In-app auto-update configuration for GitHub releases & source sync."""

    repo: str = ""
    branch: str = "main"
    mirror_prefix: str = ""


class AppConfig(BaseModel):
    storage_root: str = "./download"
    theme: str = "rhinelab-dark"
    auto_poll_enabled: bool = False
    hardware: HardwareConfig = Field(default_factory=HardwareConfig)
    slides: SlideFilterConfig = Field(default_factory=SlideFilterConfig)
    asr: AsrConfig = Field(default_factory=AsrConfig)
    llm: LlmPolicyConfig = Field(default_factory=LlmPolicyConfig)
    retention: RetentionConfig = Field(default_factory=RetentionConfig)
    update: UpdateConfig = Field(default_factory=UpdateConfig)


def _deep_merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    merged = dict(base)
    for k, v in override.items():
        if isinstance(v, dict) and isinstance(merged.get(k), dict):
            merged[k] = _deep_merge(merged[k], v)
        elif v is not None:
            merged[k] = v
    return merged


class ConfigManager:
    """Resolves Global -> Course -> Session configuration hierarchy."""

    def __init__(self, config_dir: Path) -> None:
        self.config_dir = config_dir
        self.global_file = config_dir / "global_config.json"
        #: One-shot note written when a broken config was auto-recovered; consumed by the API layer.
        self.notice_file = config_dir / "config_recovered.txt"

    def load_global(self) -> AppConfig:
        """Load global settings, tolerating a BOM or a corrupted file instead of failing hard."""
        if not self.global_file.exists():
            cfg = AppConfig()
            self.save_global(cfg)
            return cfg
        try:
            data = load_json(self.global_file)
            if not isinstance(data, dict):
                raise JsonReadError(self.global_file, "文件内容不是一份配置对象（应当以 { 开头）")
            return AppConfig.model_validate(data)
        except (JsonReadError, OSError, ValueError) as exc:
            reason = exc.reason if isinstance(exc, JsonReadError) else str(exc)
            backup = backup_broken_file(self.global_file)
            backup_note = f"原文件已备份为 {backup.name}" if backup else "原文件备份失败"
            cfg = AppConfig()
            self.save_global(cfg)
            self._write_recovery_notice(
                f"配置文件 global_config.json 读取失败（{reason}），"
                f"已自动恢复默认设置，{backup_note}。"
            )
            return cfg

    def _write_recovery_notice(self, message: str) -> None:
        try:
            self.notice_file.write_text(message, encoding="utf-8")
        except OSError:
            pass

    def pop_recovery_notice(self) -> str:
        """Return and clear the pending recovery note so the UI shows it exactly once."""
        try:
            if not self.notice_file.exists():
                return ""
            message = self.notice_file.read_text(encoding="utf-8-sig").strip()
            self.notice_file.unlink()
        except OSError:
            return ""
        return message

    def save_global(self, cfg: AppConfig) -> None:
        self.config_dir.mkdir(parents=True, exist_ok=True)
        self.global_file.write_text(
            cfg.model_dump_json(indent=2, exclude_none=True),
            encoding="utf-8",
        )

    def resolve(
        self,
        course_override: dict[str, Any] | None = None,
        session_override: dict[str, Any] | None = None,
    ) -> AppConfig:
        merged = self.load_global().model_dump()
        if course_override:
            merged = _deep_merge(merged, course_override)
        if session_override:
            merged = _deep_merge(merged, session_override)
        return AppConfig.model_validate(merged)
