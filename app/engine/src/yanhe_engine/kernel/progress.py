"""Centralized WebSocket progress broadcaster and snapshot history."""

from __future__ import annotations

import json
import time
from typing import Any

from fastapi import WebSocket

_ws_clients: set[WebSocket] = set()
_latest_progress: dict[str, Any] | None = None
_progress_history: list[dict[str, Any]] = []


async def broadcast_progress(payload: dict[str, Any]) -> None:
    global _latest_progress
    stamped = {**payload, "server_ts": time.time()}
    _latest_progress = stamped
    if (
        _progress_history
        and _progress_history[-1].get("stage") == stamped.get("stage")
        and _progress_history[-1].get("message") == stamped.get("message")
    ):
        _progress_history[-1] = stamped
    else:
        _progress_history.append(stamped)
        if len(_progress_history) > 12:
            del _progress_history[:-12]

    dead: list[WebSocket] = []
    text = json.dumps(stamped, ensure_ascii=False)
    for ws in list(_ws_clients):
        try:
            await ws.send_text(text)
        except Exception:
            dead.append(ws)
    for ws in dead:
        _ws_clients.discard(ws)


def get_progress_snapshot() -> dict[str, Any]:
    return {"latest": _latest_progress, "history": _progress_history}


def register_ws_client(ws: WebSocket) -> dict[str, Any] | None:
    _ws_clients.add(ws)
    return _latest_progress


def unregister_ws_client(ws: WebSocket) -> None:
    _ws_clients.discard(ws)
