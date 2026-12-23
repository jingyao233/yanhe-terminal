"""Tests for updater mirror payload verification and dead-mirror fallback."""

from __future__ import annotations

from unittest.mock import patch

from yanhe_engine.kernel import updater


def test_race_mirror_json_rejects_html_hijack_and_falls_back():
    class FakeResp:
        def __init__(self, text: str, json_data: dict | None = None):
            self.text = text
            self._json = json_data

        def raise_for_status(self) -> None:
            return None

        def json(self):
            return self._json

    class FakeClient:
        def __init__(self, **_kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def get(self, url: str):
            if "ghproxy.net" in url:
                # Simulate a dead mirror returning 200 OK HTML hijack page
                return FakeResp("<html><body>Blocked</body></html>")
            return FakeResp('{"version": "0.3.5"}', {"version": "0.3.5"})

    with patch("httpx.Client", FakeClient):
        prefix, data = updater._race_mirror_json(
            "https://raw.githubusercontent.com/jingyao233/yanhe-terminal/main/app/package.json",
            "https://ghproxy.net/",
            {"User-Agent": "test"},
            timeout_sec=2.0,
        )

    assert prefix != "https://ghproxy.net/"
    assert data == {"version": "0.3.5"}
