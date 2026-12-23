"""Unified cancellation signal and active-task registry for single, local, and batch runs."""

from __future__ import annotations

import threading
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


class PipelineCancelledError(BaseException):
    """Raised when the user requests cancellation of an active download or pipeline run.

    Inherits from BaseException (like asyncio.CancelledError) so internal `except Exception:`
    fallbacks inside ASR/LLM/HTTP stages never swallow a user-initiated cancellation.
    """


@dataclass
class _TaskSlot:
    active_dirs: set[str] = field(default_factory=set)
    cancel_event: threading.Event | None = None
    mode: str = ""


class ActiveTaskGuard:
    """Tracks currently running task(s) per named channel with isolated cancel Events."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._channels: dict[str, _TaskSlot] = {}

    def _slot(self, channel: str) -> _TaskSlot:
        slot = self._channels.get(channel)
        if slot is None:
            slot = _TaskSlot()
            self._channels[channel] = slot
        return slot

    def is_channel_active(self, channel: str = "pipeline") -> bool:
        with self._lock:
            slot = self._channels.get(channel)
            if slot is None:
                return False
            return bool(slot.active_dirs) or (slot.cancel_event is not None)

    def begin(
        self,
        mode: str,
        session_dir: Path | None = None,
        *,
        channel: str = "pipeline",
        allow_replace: bool = True,
    ) -> threading.Event:
        with self._lock:
            slot = self._slot(channel)
            if not allow_replace and (slot.active_dirs or slot.cancel_event is not None):
                raise RuntimeError(f"通道「{channel}」已有任务正在运行")
            ev = threading.Event()
            slot.cancel_event = ev
            slot.mode = mode
            if session_dir is not None:
                slot.active_dirs.add(str(session_dir.resolve()))
            return ev

    def register_dir(self, session_dir: Path, *, channel: str = "pipeline") -> None:
        with self._lock:
            self._slot(channel).active_dirs.add(str(session_dir.resolve()))

    def unregister_dir(self, session_dir: Path, *, channel: str = "pipeline") -> None:
        with self._lock:
            slot = self._channels.get(channel)
            if slot is not None:
                slot.active_dirs.discard(str(session_dir.resolve()))

    def finish(self, session_dir: Path | None = None, *, channel: str = "pipeline") -> None:
        with self._lock:
            slot = self._channels.get(channel)
            if slot is None:
                return
            if session_dir is not None:
                slot.active_dirs.discard(str(session_dir.resolve()))
            else:
                slot.active_dirs.clear()
            if not slot.active_dirs:
                slot.cancel_event = None
                slot.mode = ""

    def cancel(self, channel: str | None = None) -> dict[str, Any]:
        with self._lock:
            if channel is not None:
                slot = self._channels.get(channel)
                if slot is not None and slot.cancel_event is not None:
                    slot.cancel_event.set()
            else:
                for slot in self._channels.values():
                    if slot.cancel_event is not None:
                        slot.cancel_event.set()
            return self.snapshot(channel=channel)

    def is_dir_active(self, session_dir: Path, *, channel: str | None = None) -> bool:
        key = str(session_dir.resolve())
        with self._lock:
            if channel is not None:
                slot = self._channels.get(channel)
                return bool(slot and key in slot.active_dirs)
            return any(key in slot.active_dirs for slot in self._channels.values())

    def snapshot(self, channel: str | None = None) -> dict[str, Any]:
        with self._lock:
            if channel is not None:
                slot = self._channels.get(channel)
                active = bool(slot and (slot.active_dirs or slot.cancel_event is not None))
                cancelled = bool(slot and slot.cancel_event is not None and slot.cancel_event.is_set())
                return {
                    "active": active,
                    "cancelled": cancelled,
                    "mode": slot.mode if slot else "",
                    "active_count": len(slot.active_dirs) if slot else 0,
                    "channel": channel,
                }
            channels_info: dict[str, dict[str, Any]] = {}
            any_active = False
            any_cancelled = False
            primary_mode = ""
            total_dirs = 0
            for ch_name, slot in self._channels.items():
                ch_active = bool(slot.active_dirs) or (slot.cancel_event is not None)
                ch_cancelled = bool(slot.cancel_event is not None and slot.cancel_event.is_set())
                if ch_active:
                    any_active = True
                    if not primary_mode or ch_name == "pipeline":
                        primary_mode = slot.mode
                if ch_cancelled:
                    any_cancelled = True
                total_dirs += len(slot.active_dirs)
                channels_info[ch_name] = {
                    "active": ch_active,
                    "cancelled": ch_cancelled,
                    "mode": slot.mode,
                    "active_count": len(slot.active_dirs),
                }
            return {
                "active": any_active,
                "cancelled": any_cancelled,
                "mode": primary_mode,
                "active_count": total_dirs,
                "channels": channels_info,
            }


task_guard = ActiveTaskGuard()


def check_cancelled(cancel_event: threading.Event | None) -> None:
    """Raise PipelineCancelledError immediately if cancel_event has been triggered."""
    if cancel_event is not None and cancel_event.is_set():
        raise PipelineCancelledError("任务已被用户手动终止")
