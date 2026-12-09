"""Microkernel plugin registry and manifest protocol (A01)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field

from yanhe_engine.kernel.jsonio import JsonReadError, load_json, load_json_or


class PluginManifest(BaseModel):
    id: str
    name: str
    version: str
    category: Literal["platform", "vision", "asr", "notes", "theme", "sync", "study", "knowledge", "system"]
    description: str
    entrypoint: str
    installed: bool = True
    enabled: bool = True
    optional: bool = True
    dependencies: list[str] = Field(default_factory=list)


class PluginRegistry:
    """Discovers and manages microkernel plugins from `plugins/`."""

    def __init__(self, plugins_dir: Path, state_file: Path | None = None) -> None:
        self.plugins_dir = plugins_dir
        self.state_file = state_file
        self._plugins: dict[str, PluginManifest] = {}
        #: Human-readable descriptions of manifests skipped during the last :meth:`scan`.
        self.scan_errors: list[str] = []

    def _load_saved_states(self) -> dict[str, bool]:
        if not self.state_file or not self.state_file.exists():
            return {}
        raw = load_json_or(self.state_file, {})
        if isinstance(raw, dict):
            return {str(k): bool(v) for k, v in raw.items()}
        return {}

    def _save_states(self) -> None:
        if not self.state_file:
            return
        self.state_file.parent.mkdir(parents=True, exist_ok=True)
        payload = {pid: p.enabled for pid, p in self._plugins.items()}
        self.state_file.write_text(
            json.dumps(payload, indent=2, ensure_ascii=False),
            encoding="utf-8",
        )

    def scan(self) -> list[PluginManifest]:
        self._plugins.clear()
        self.scan_errors = []
        if not self.plugins_dir.exists():
            return []
        saved_states = self._load_saved_states()
        for manifest_path in sorted(self.plugins_dir.glob("*/manifest.json")):
            try:
                data = load_json(manifest_path)
                manifest = PluginManifest.model_validate(data)
            except (OSError, JsonReadError, ValueError) as exc:
                reason = exc.reason if isinstance(exc, JsonReadError) else str(exc)
                self.scan_errors.append(f"{manifest_path.parent.name}/manifest.json：{reason}")
                continue
            if manifest.id in saved_states:
                manifest = manifest.model_copy(update={"enabled": saved_states[manifest.id]})
            self._plugins[manifest.id] = manifest
        return list(self._plugins.values())

    def list_plugins(self) -> list[PluginManifest]:
        if not self._plugins:
            self.scan()
        return list(self._plugins.values())

    def set_enabled(self, plugin_id: str, enabled: bool) -> PluginManifest:
        if not self._plugins:
            self.scan()
        if plugin_id not in self._plugins:
            raise KeyError(f"Unknown plugin: {plugin_id}")
        manifest = self._plugins[plugin_id]
        updated = manifest.model_copy(update={"enabled": enabled})
        self._plugins[plugin_id] = updated
        if self.state_file is not None:
            self._save_states()
        else:
            manifest_path = self.plugins_dir / plugin_id / "manifest.json"
            if manifest_path.exists():
                manifest_path.write_text(updated.model_dump_json(indent=2), encoding="utf-8")
        return updated
