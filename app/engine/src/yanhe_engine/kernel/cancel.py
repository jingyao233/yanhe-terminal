"""Unified cancellation signal and active-task registry for single, local, and batch runs."""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Any


class PipelineCancelledError(BaseException):
    """Raised when the user requests cancellation of an active download or pipeline run.

    Inherits from BaseException (like asyncio.CancelledError) so internal `except Exception:`
    fallbacks inside ASR/LLM/HTTP stages never swallow a user-initiated cancellation.
    """


class ActiveTaskGuard:
    """Tracks the currently running task(s) and provides a thread-safe cancel Event."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._active_dirs: set[str] = set()
        self._cancel_event: threading.Event | None = None
        self._mode: str = ""

    def begin(self, mode: str, session_dir: Path | None = None) -> threading.Event:
        with self._lock:
            ev = threading.Event()
            self._cancel_event = ev
            self._mode = mode
            if session_dir is not None:
                self._active_dirs.add(str(session_dir.resolve()))
            return ev

    def register_dir(self, session_dir: Path) -> None:
        with self._lock:
            self._active_dirs.add(str(session_dir.resolve()))

    def unregister_dir(self, session_dir: Path) -> None:
        with self._lock:
            self._active_dirs.discard(str(session_dir.resolve()))

    def finish(self, session_dir: Path | None = None) -> None:
        with self._lock:
            if session_dir is not None:
                self._active_dirs.discard(str(session_dir.resolve()))
            else:
                self._active_dirs.clear()
            if not self._active_dirs:
                self._cancel_event = None
                self._mode = ""

    def cancel(self) -> dict[str, Any]:
        with self._lock:
            if self._cancel_event is not None:
                self._cancel_event.set()
            return self.snapshot()

    def is_dir_active(self, session_dir: Path) -> bool:
        key = str(session_dir.resolve())
        with self._lock:
            return key in self._active_dirs

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            active = bool(self._active_dirs) or (self._cancel_event is not None)
            cancelled = bool(self._cancel_event is not None and self._cancel_event.is_set())
            return {
                "active": active,
                "cancelled": cancelled,
                "mode": self._mode,
                "active_count": len(self._active_dirs),
            }


task_guard = ActiveTaskGuard()


def check_cancelled(cancel_event: threading.Event | None) -> None:
    """Raise PipelineCancelledError immediately if cancel_event has been triggered."""
    if cancel_event is not None and cancel_event.is_set():
        raise PipelineCancelledError("任务已被用户手动终止")
