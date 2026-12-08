"""Configuration loader with precedence CLI > env > YAML > defaults."""

from __future__ import annotations

import copy
import os
from collections.abc import Mapping
from pathlib import Path
from typing import Any

import yaml

from yanhe_engine.plugins.yanhe_stage0.models import PipelineConfig

DEFAULT_HF_ENDPOINT = "https://hf-mirror.com"

_PLACEHOLDER_SECRETS = frozenset(
    {
        "your_api_key",
        "your-api-key",
        "changeme",
        "change-me",
        "replace-me",
        "replace_me",
        "sk-xxx",
        "sk-your-api-key",
        "null",
        "none",
        "placeholder",
        "todo",
        "xxx",
    }
)

_FLAT_CLI_ALIASES: dict[str, tuple[str, ...]] = {
    "vlm_api_key": ("vlm", "api_key"),
    "vlm_base_url": ("vlm", "base_url"),
    "vlm_model": ("vlm", "model_id"),
    "mock_vlm": ("vlm", "mock_vlm"),
    "ocr_backend": ("stage1", "ocr_backend"),
    "asr_backend": ("stage2", "asr_backend"),
    "export_pdf": ("export_notes_pdf",),
    "ffmpeg_path": ("media", "ffmpeg_path"),
    "ffprobe_path": ("media", "ffprobe_path"),
}


class ConfigError(ValueError):
    """Raised when configuration loading or live VLM validation fails."""


def ensure_hf_mirror(endpoint: str = DEFAULT_HF_ENDPOINT) -> str:
    """Default HF_ENDPOINT to hf-mirror.com if unset or blank."""
    current = os.environ.get("HF_ENDPOINT", "").strip()
    if not current:
        os.environ["HF_ENDPOINT"] = endpoint
        return endpoint
    return current


def is_placeholder_secret(value: str | None) -> bool:
    """Return True if value is empty, templated, or a known placeholder."""
    if value is None:
        return True
    stripped = value.strip()
    if not stripped:
        return True
    lowered = stripped.lower()
    if stripped.startswith("${") and stripped.endswith("}"):
        return True
    if lowered.startswith(("your-", "your_", "<your", "<set ")):
        return True
    return lowered in _PLACEHOLDER_SECRETS


def validate_live_vlm_config(config: PipelineConfig) -> None:
    """Validate that live VLM mode has non-placeholder credentials and endpoint."""
    if config.vlm.mock_vlm:
        return
    if is_placeholder_secret(config.vlm.api_key):
        raise ConfigError(
            "Live VLM mode requires a real API key. Set VLM_API_KEY (or OPENAI_API_KEY), "
            "pass --vlm-api-key, or use --mock-vlm for offline mode."
        )
    if not config.vlm.base_url or not config.vlm.base_url.strip():
        raise ConfigError(
            "Live VLM mode requires a base_url. Set VLM_BASE_URL (or OPENAI_BASE_URL), "
            "configure vlm.base_url in YAML, or pass --vlm-base-url."
        )
    if not config.vlm.model_id or not config.vlm.model_id.strip():
        raise ConfigError(
            "Live VLM mode requires a model_id. Set VLM_MODEL, "
            "configure vlm.model_id in YAML, or pass --vlm-model."
        )


def _first_nonempty(env: Mapping[str, str], *keys: str) -> str | None:
    for key in keys:
        raw = env.get(key)
        if raw is not None and raw.strip():
            return raw.strip()
    return None


def _set_nested(target: dict[str, Any], path: tuple[str, ...], value: Any) -> None:
    cursor = target
    for part in path[:-1]:
        existing = cursor.get(part)
        if not isinstance(existing, dict):
            existing = {}
            cursor[part] = existing
        cursor = existing
    cursor[path[-1]] = value


def _merge_non_none_nested(target: dict[str, Any], source: Mapping[str, Any]) -> None:
    for key, val in source.items():
        if val is None:
            continue
        if isinstance(val, Mapping):
            existing = target.get(key)
            if not isinstance(existing, dict):
                existing = {}
                target[key] = existing
            _merge_non_none_nested(existing, val)
        else:
            target[key] = val


def _apply_synced_override(
    merged: dict[str, Any], path: tuple[str, ...], value: Any
) -> None:
    _set_nested(merged, path, value)
    if path == ("yanhe_auth_token",) or path == ("stage0", "auth_token"):
        _set_nested(merged, ("yanhe_auth_token",), value)
        _set_nested(merged, ("stage0", "auth_token"), value)
    elif path in (
        ("yanhe_base_url",),
        ("yanhe_api_base_url",),
        ("stage0", "api_base_url"),
    ):
        _set_nested(merged, ("yanhe_base_url",), value)
        _set_nested(merged, ("stage0", "api_base_url"), value)
    elif path == ("hf_endpoint",) or path == ("stage2", "hf_endpoint"):
        _set_nested(merged, ("hf_endpoint",), value)
        _set_nested(merged, ("stage2", "hf_endpoint"), value)


def _apply_cli_overrides(merged: dict[str, Any], overrides: Mapping[str, Any]) -> None:
    for key, value in overrides.items():
        if value is None:
            continue
        if isinstance(value, Mapping):
            existing = merged.get(key)
            if not isinstance(existing, dict):
                existing = {}
                merged[key] = existing
            _merge_non_none_nested(existing, value)
            if key == "stage0":
                if "api_base_url" in value and value["api_base_url"] is not None:
                    merged["yanhe_base_url"] = value["api_base_url"]
                if "auth_token" in value and value["auth_token"] is not None:
                    merged["yanhe_auth_token"] = value["auth_token"]
            elif key == "stage2" and "hf_endpoint" in value and value["hf_endpoint"] is not None:
                merged["hf_endpoint"] = value["hf_endpoint"]
            continue

        if key in _FLAT_CLI_ALIASES:
            _apply_synced_override(merged, _FLAT_CLI_ALIASES[key], value)
        elif key == "yanhe_api_base_url":
            _apply_synced_override(merged, ("stage0", "api_base_url"), value)
        elif "." in key:
            parts = tuple(p for p in key.split(".") if p)
            if parts:
                _apply_synced_override(merged, parts, value)
        else:
            _apply_synced_override(merged, (key,), value)


def load_config(
    config_path: str | Path | None = None,
    *,
    cli_overrides: Mapping[str, Any] | None = None,
    env: Mapping[str, str] | None = None,
    require_vlm_key: bool = False,
) -> PipelineConfig:
    """Load PipelineConfig with precedence: CLI overrides > env vars > YAML > defaults."""
    merged: dict[str, Any] = {}

    if config_path is not None:
        path = Path(config_path)
        if not path.is_file():
            raise FileNotFoundError(f"Configuration file not found: {path}")
        raw = yaml.safe_load(path.read_text(encoding="utf-8"))
        if raw is None:
            merged = {}
        elif not isinstance(raw, dict):
            raise ConfigError(
                f"Configuration root in {path} must be a mapping, got {type(raw).__name__}"
            )
        else:
            merged = copy.deepcopy(raw)

    active_env = env if env is not None else os.environ

    vlm_api_key = _first_nonempty(active_env, "VLM_API_KEY", "OPENAI_API_KEY")
    if vlm_api_key is not None:
        _set_nested(merged, ("vlm", "api_key"), vlm_api_key)

    vlm_base_url = _first_nonempty(active_env, "VLM_BASE_URL", "OPENAI_BASE_URL")
    if vlm_base_url is not None:
        _set_nested(merged, ("vlm", "base_url"), vlm_base_url)

    vlm_model = _first_nonempty(active_env, "VLM_MODEL")
    if vlm_model is not None:
        _set_nested(merged, ("vlm", "model_id"), vlm_model)

    yanhe_token = _first_nonempty(active_env, "YANHE_AUTH_TOKEN")
    if yanhe_token is not None:
        _apply_synced_override(merged, ("stage0", "auth_token"), yanhe_token)

    yanhe_api_url = _first_nonempty(active_env, "YANHE_API_BASE_URL")
    if yanhe_api_url is not None:
        _apply_synced_override(merged, ("stage0", "api_base_url"), yanhe_api_url)

    ffmpeg_path = _first_nonempty(active_env, "YANHE_FFMPEG_PATH")
    if ffmpeg_path is not None:
        _set_nested(merged, ("media", "ffmpeg_path"), ffmpeg_path)

    ffprobe_path = _first_nonempty(active_env, "YANHE_FFPROBE_PATH")
    if ffprobe_path is not None:
        _set_nested(merged, ("media", "ffprobe_path"), ffprobe_path)

    hf_endpoint = _first_nonempty(active_env, "HF_ENDPOINT")
    if hf_endpoint is not None:
        _apply_synced_override(merged, ("hf_endpoint",), hf_endpoint)

    if cli_overrides:
        _apply_cli_overrides(merged, cli_overrides)

    cfg = PipelineConfig.model_validate(merged)
    if require_vlm_key:
        validate_live_vlm_config(cfg)
    return cfg
