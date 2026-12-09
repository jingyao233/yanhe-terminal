"""宣传录屏用的 CDP 小工具（连接、点击、逐帧抓取）。

不依赖第三方截图软件：直连 Electron 自带的调试端口，只抓网页画面，
绝不会把桌面其他窗口录进去。

用法（探针，先验证帧率和尺寸）：
    python tests/promo_cdp.py --probe
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import json
import time
from pathlib import Path
from typing import Any

import requests
import websockets

CDP_HTTP = "http://127.0.0.1:9333"


def page_ws_url(timeout: float = 10.0) -> str:
    deadline = time.time() + timeout
    last = ""
    while time.time() < deadline:
        try:
            targets = requests.get(f"{CDP_HTTP}/json", timeout=3).json()
            for t in targets:
                if t.get("type") == "page" and "延河终端" in str(t.get("title", "")):
                    return str(t["webSocketDebuggerUrl"])
            for t in targets:
                if t.get("type") == "page":
                    return str(t["webSocketDebuggerUrl"])
        except Exception as exc:  # noqa: BLE001
            last = str(exc)
        time.sleep(0.4)
    raise RuntimeError(f"找不到可用的页面调试地址：{last}")


class CDP:
    def __init__(self, ws_url: str | None = None, *, verbose: bool = False) -> None:
        self.ws_url = ws_url or page_ws_url()
        self.verbose = verbose
        self._ws: Any = None
        self._id = 0
        self._pending: dict[int, asyncio.Future] = {}
        self._reader: asyncio.Task | None = None
        self.frames: list[tuple[float, str]] = []
        self._capturing = False
        self._frame_dir: Path | None = None
        self._frame_no = 0

    async def __aenter__(self) -> "CDP":
        self._ws = await websockets.connect(self.ws_url, max_size=128 * 1024 * 1024)
        self._reader = asyncio.create_task(self._read_loop())
        return self

    async def __aexit__(self, *exc: Any) -> None:
        await self.stop_screencast()
        if self._reader:
            self._reader.cancel()
        if self._ws:
            await self._ws.close()

    async def _read_loop(self) -> None:
        async for raw in self._ws:
            msg = json.loads(raw)
            if "id" in msg:
                fut = self._pending.pop(int(msg["id"]), None)
                if fut and not fut.done():
                    fut.set_result(msg)
                continue
            method = msg.get("method", "")
            if method == "Page.screencastFrame":
                params = msg.get("params", {})
                data = params.get("data", "")
                sid = params.get("sessionId")
                if self._capturing and self._frame_dir is not None:
                    self._frame_no += 1
                    path = self._frame_dir / f"f{self._frame_no:05d}.png"
                    path.write_bytes(base64.b64decode(data))
                    self.frames.append((float(params.get("metadata", {}).get("timestamp", time.time())), str(path)))
                if sid is not None:
                    asyncio.create_task(self._ack(sid))

    async def _ack(self, session_id: int) -> None:
        try:
            await self.send("Page.screencastFrameAck", {"sessionId": session_id})
        except Exception:  # noqa: BLE001
            pass

    async def send(self, method: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        assert self._ws is not None
        self._id += 1
        mid = self._id
        fut: asyncio.Future = asyncio.get_event_loop().create_future()
        self._pending[mid] = fut
        await self._ws.send(json.dumps({"id": mid, "method": method, "params": params or {}}))
        msg = await asyncio.wait_for(fut, timeout=60)
        if "error" in msg and self.verbose:
            print("[CDP-ERR]", method, msg["error"])
        return msg

    # ---------------------------------------------------------------- 基础动作
    async def eval(self, expression: str, *, await_promise: bool = False) -> Any:
        res = await self.send(
            "Runtime.evaluate",
            {"expression": expression, "returnByValue": True, "awaitPromise": await_promise},
        )
        return res.get("result", {}).get("result", {}).get("value")

    async def wait(self, seconds: float) -> None:
        await asyncio.sleep(seconds)

    async def rect(self, selector: str) -> dict[str, float] | None:
        js = (
            "(() => { const el = document.querySelector(%s); if (!el) return null;"
            " const r = el.getBoundingClientRect();"
            " return {x: r.x + r.width/2, y: r.y + r.height/2, w: r.width, h: r.height,"
            " left: r.x, top: r.y}; })()" % json.dumps(selector)
        )
        return await self.eval(js)

    async def click_selector(self, selector: str, *, settle: float = 0.35) -> bool:
        box = await self.rect(selector)
        if not box:
            return False
        await self.click_at(box["x"], box["y"])
        await asyncio.sleep(settle)
        return True

    async def click_at(self, x: float, y: float) -> None:
        await self.send("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": x, "y": y, "button": "none"})
        await asyncio.sleep(0.08)
        await self.send("Input.dispatchMouseEvent", {"type": "mousePressed", "x": x, "y": y, "button": "left", "clickCount": 1})
        await asyncio.sleep(0.07)
        await self.send("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": x, "y": y, "button": "left", "clickCount": 1})

    async def move_to(self, x: float, y: float, *, steps: int = 12, duration: float = 0.5) -> None:
        cur = await self.eval("(() => ({x: window.__curX ?? 0, y: window.__curY ?? 0}))()")
        sx, sy = float((cur or {}).get("x", 0)), float((cur or {}).get("y", 0))
        for i in range(1, steps + 1):
            t = i / steps
            # ease-out，看起来像人手滑过去
            e = 1 - (1 - t) ** 2
            x_i = sx + (x - sx) * e
            y_i = sy + (y - sy) * e
            await self.send("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": x_i, "y": y_i, "button": "none"})
            await asyncio.sleep(duration / steps)
        await self.eval(f"window.__curX = {x}; window.__curY = {y};")

    async def wheel_at(self, x: float, y: float, delta_y: float) -> None:
        await self.send("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": x, "y": y, "button": "none"})
        await self.send(
            "Input.dispatchMouseEvent",
            {"type": "mouseWheel", "x": x, "y": y, "deltaX": 0, "deltaY": delta_y},
        )

    async def screenshot(self, path: Path) -> dict[str, Any]:
        res = await self.send("Page.captureScreenshot", {"format": "png", "captureBeyondViewport": False})
        data = res.get("result", {}).get("data", "")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(base64.b64decode(data))
        return {"path": str(path), "bytes": path.stat().st_size}

    # ---------------------------------------------------------------- 逐帧抓取
    async def start_screencast(self, frame_dir: Path) -> None:
        frame_dir.mkdir(parents=True, exist_ok=True)
        self._frame_dir = frame_dir
        self._frame_no = 0
        self.frames = []
        self._capturing = True
        await self.send("Page.enable")
        await self.send(
            "Page.startScreencast",
            {"format": "png", "quality": 100, "maxWidth": 3000, "maxHeight": 2000, "everyNthFrame": 1},
        )

    async def stop_screencast(self) -> None:
        if self._capturing:
            self._capturing = False
            try:
                await self.send("Page.stopScreencast")
            except Exception:  # noqa: BLE001
                pass


async def _probe() -> None:
    out = Path(r"C:\YanheDemo\_work\probe")
    out.mkdir(parents=True, exist_ok=True)
    async with CDP(verbose=True) as cdp:
        await cdp.send("Page.enable")
        t0 = time.perf_counter()
        info = await cdp.screenshot(out / "single.png")
        print(f"[SHOT] {info['bytes']} bytes in {time.perf_counter() - t0:.2f}s")
        from PIL import Image

        print("[SIZE]", Image.open(out / "single.png").size)

        # 3 秒逐帧抓取，同时滚动页面制造连续变化
        await cdp.start_screencast(out / "frames")
        await cdp.eval("window.scrollTo(0, 0)")
        t0 = time.perf_counter()
        for i in range(30):
            await cdp.wheel_at(720, 450, 120)
            await asyncio.sleep(0.1)
        elapsed = time.perf_counter() - t0
        await cdp.stop_screencast()
        await asyncio.sleep(0.4)
        print(f"[CAST] {len(cdp.frames)} frames in {elapsed:.2f}s -> {len(cdp.frames) / max(elapsed, 1e-6):.1f} fps")
        if cdp.frames:
            bigger = max(p.stat().st_size for _, p in cdp.frames)
            print(f"[CAST] max frame bytes = {bigger}")
        print("[TITLE]", await cdp.eval("document.title"))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--probe", action="store_true")
    args = ap.parse_args()
    asyncio.run(_probe())
