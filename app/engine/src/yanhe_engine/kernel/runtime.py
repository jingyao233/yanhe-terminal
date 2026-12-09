"""Shared runtime context for storage, config, secrets, schedule, study, and plugins."""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any

from fastapi import HTTPException

from yanhe_engine.kernel.config import ConfigManager
from yanhe_engine.kernel.jsonio import load_json_or
from yanhe_engine.kernel.plugins import PluginRegistry
from yanhe_engine.kernel.schedule import ScheduleStore
from yanhe_engine.kernel.secrets import SecretStore
from yanhe_engine.kernel.storage import LocalStore
from yanhe_engine.kernel.study_tools import StudyJsonStore


def _is_frozen() -> bool:
    return bool(getattr(sys, "frozen", False))


def _default_app_root() -> Path:
    res_dir = os.environ.get("YANHE_RESOURCES_DIR", "").strip()
    if res_dir:
        return Path(res_dir).resolve()
    if _is_frozen():
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parents[4]


def _default_data_root() -> Path:
    data_dir = os.environ.get("YANHE_DATA_DIR", "").strip()
    if data_dir:
        return Path(data_dir).resolve()
    if _is_frozen():
        return (Path.home() / "Documents" / "YanheStudyStudio").resolve()
    return _default_app_root()


APP_ROOT = _default_app_root()
DATA_ROOT = _default_data_root()
DATA_ROOT.mkdir(parents=True, exist_ok=True)
_BOOTSTRAP_FILE = DATA_ROOT / ".storage_root.json"


def _load_download_root() -> Path:
    if _BOOTSTRAP_FILE.exists():
        data = load_json_or(_BOOTSTRAP_FILE, {})
        if isinstance(data, dict):
            try:
                p = Path(str(data["storage_root"])).resolve()
            except (KeyError, OSError, ValueError):
                return DATA_ROOT / "download"
            if p.exists() or p.parent.exists():
                return p
    return DATA_ROOT / "download"


class RuntimeContext:
    def __init__(self) -> None:
        download_root = _load_download_root()
        self.plugins_root = APP_ROOT / "plugins"
        self.plugin_registry = PluginRegistry(
            self.plugins_root,
            state_file=DATA_ROOT / "plugins_state.json",
        )
        self.bind_storage_root(download_root)

    def bind_storage_root(self, root: Path) -> None:
        self._store = LocalStore(root)
        self._config_mgr = ConfigManager(self._store.config_dir)
        self._secret_store = SecretStore(self._store.config_dir)
        self._schedule_store = ScheduleStore(self._store.config_dir)
        self._study_store = StudyJsonStore(self._store.root)
        srv = sys.modules.get("yanhe_engine.server")
        if srv is not None:
            setattr(srv, "store", self._store)
            setattr(srv, "config_mgr", self._config_mgr)
            setattr(srv, "secret_store", self._secret_store)
            setattr(srv, "schedule_store", self._schedule_store)
            setattr(srv, "study_store", self._study_store)

    def _from_server_or(self, attr: str, fallback: Any) -> Any:
        srv = sys.modules.get("yanhe_engine.server")
        if srv is not None and hasattr(srv, attr):
            return getattr(srv, attr)
        return fallback

    @property
    def store(self) -> LocalStore:
        return self._from_server_or("store", self._store)

    @property
    def config_mgr(self) -> ConfigManager:
        return self._from_server_or("config_mgr", self._config_mgr)

    @property
    def secret_store(self) -> SecretStore:
        return self._from_server_or("secret_store", self._secret_store)

    @property
    def schedule_store(self) -> ScheduleStore:
        return self._from_server_or("schedule_store", self._schedule_store)

    @property
    def study_store(self) -> StudyJsonStore:
        return self._from_server_or("study_store", self._study_store)

    def switch_storage_root(self, new_root_str: str) -> Path:
        new_root = Path(new_root_str).expanduser().resolve()
        new_root.mkdir(parents=True, exist_ok=True)
        _BOOTSTRAP_FILE.write_text(
            json.dumps({"storage_root": str(new_root)}, ensure_ascii=False),
            encoding="utf-8",
        )
        self.bind_storage_root(new_root)
        return self.store.root

    def assert_in_root(self, path_str: str | Path) -> Path:
        """Resolve target path and verify it resides inside store.root (case-safe on Windows)."""
        target = Path(path_str).resolve()
        root = self.store.root.resolve()
        if not target.is_relative_to(root):
            raise HTTPException(status_code=403, detail="Access denied")
        return target


ctx = RuntimeContext()
