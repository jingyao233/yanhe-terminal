"""Unit tests for Stage B concurrent mirror racing in updater.py."""

from __future__ import annotations

import sys
import time
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app" / "engine" / "src"))

from yanhe_engine.kernel import updater


def test_race_mirror_json_picks_fastest_without_waiting_slow_mirrors():
    class FakeResp:
        def __init__(self, payload: dict):
            self._payload = payload

        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return self._payload

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, url: str):
            if "gh-proxy.com" in url:
                return FakeResp({"version": "0.3.1"})
            time.sleep(0.35)
            raise TimeoutError("slow mirror")

    t0 = time.perf_counter()
    with patch("httpx.Client", FakeClient):
        prefix, data = updater._race_mirror_json(
            "https://raw.githubusercontent.com/jingyao233/yanhe-terminal/main/app/package.json",
            "auto",
            {},
            timeout_sec=1.0,
        )
    elapsed = time.perf_counter() - t0
    assert prefix == "https://gh-proxy.com/"
    assert data == {"version": "0.3.1"}
    assert elapsed < 0.3
