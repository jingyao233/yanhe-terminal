"""Microkernel plugin registry and manifest protocol (A01)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field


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

    def __init__(self, plugins_dir: Path) -> None:
        self.plugins_dir = plugins_dir
        self._plugins: dict[str, PluginManifest] = {}

    def scan(self) -> list[PluginManifest]:
        self._plugins.clear()
        if not self.plugins_dir.exists():
            return []
        for manifest_path in sorted(self.plugins_dir.glob("*/manifest.json")):
            data = json.loads(manifest_path.read_text(encoding="utf-8"))
            manifest = PluginManifest.model_validate(data)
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
        manifest_path = self.plugins_dir / plugin_id / "manifest.json"
        if manifest_path.exists():
            manifest_path.write_text(updated.model_dump_json(indent=2), encoding="utf-8")
        return updated
