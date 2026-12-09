"""宣传动画「导演脚本」：按分镜真实操作界面并逐帧收录。

前置（必须按顺序）：
  1) 演示库已生成（tests/promo_build_demo_library.py）
  2) 假答话机已启动（tests/promo_fake_llm.py --port 18799）
  3) 客户端已用演示目录启动：
       延河终端.exe --user-data-dir=C:\\YanheDemo --remote-debugging-port=9333 --force-device-scale-factor=1.5

用法：
  python tests/promo_director.py --scenes s1,s2,s4
  python tests/promo_director.py --scenes all --out C:\\YanheDemo\\_work\\caps
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
sys.path.insert(0, str(Path(__file__).resolve().parent))

from promo_cdp import CDP  # noqa: E402

ROOT = Path(r"C:\YanheDemo")
DEFAULT_OUT = ROOT / "_work" / "caps"

SESSION = r"C:\YanheDemo\download\2025-2026-1\高等数学（演示用）\第 12 周 星期三 第 3 大节"

LAYOUT_SYNC = {
    "order": ["slides", "editor", "transcript", "video", "ai", "toolbox"],
    "visible": {"slides": True, "editor": True, "transcript": True, "video": False, "ai": False, "toolbox": False},
    "sizes": {"slides": "M", "editor": "M", "transcript": "L", "video": "S", "ai": "S", "toolbox": "L"},
}
LAYOUT_VIDEO = {
    "order": ["slides", "editor", "transcript", "video", "ai", "toolbox"],
    "visible": {"slides": True, "editor": True, "transcript": False, "video": True, "ai": False, "toolbox": False},
    "sizes": {"slides": "M", "editor": "M", "transcript": "L", "video": "S", "ai": "S", "toolbox": "L"},
}
LAYOUT_AI = {
    "order": ["slides", "editor", "ai", "transcript", "video", "toolbox"],
    "visible": {"slides": True, "editor": False, "ai": True, "transcript": False, "video": False, "toolbox": False},
    "sizes": {"slides": "M", "editor": "M", "ai": "M", "transcript": "L", "video": "S", "toolbox": "L"},
}

# 录屏期间把不该出现在画面里的真实硬件型号、示例课次号遮掉（只改 DOM，不动程序代码）
MASK_JS = r"""
(() => {
  if (window.__demoMaskTimer) clearInterval(window.__demoMaskTimer);
  const patch = () => {
    document.querySelectorAll('span,div,p').forEach((el) => {
      if (el.children.length === 0) {
        const t = (el.textContent || '').trim();
        if (t.includes('NVIDIA') || t.startsWith('DIRECTML ·') || t.startsWith('CUDA ·')) {
          if (t !== 'DIRECTML · GPU ACCELERATED') el.textContent = 'DIRECTML · GPU ACCELERATED';
        }
      }
    });
    document.querySelectorAll('input[placeholder]').forEach((el) => {
      if (el.placeholder && el.placeholder.includes('957387')) el.placeholder = '输入课次编号（演示）';
    });
  };
  patch();
  window.__demoMaskTimer = setInterval(patch, 500);
  return 'masked';
})()
"""

TYPE_JS = r"""
(async (text) => {
  const set = (el, v) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  for (let i = 1; i <= text.length; i++) {
    set(window.__demoTypeTarget, text.slice(0, i));
    await new Promise((r) => setTimeout(r, 90));
  }
  return window.__demoTypeTarget.value;
})
"""


class Director:
    def __init__(self, cdp: CDP, out: Path) -> None:
        self.cdp = cdp
        self.out = out

    # ------------------------------------------------------------------ 基础
    async def prepare(self, layout: dict | None = None, *, theme: str | None = "dark-blue", settle: float = 1.4) -> None:
        """设置演示布局与主题，重载页面并注入遮罩。"""
        parts = [f"localStorage.setItem('yanhe.lastSessionDir', {json.dumps(SESSION, ensure_ascii=False)})"]
        if layout is not None:
            parts.append(
                "localStorage.setItem('yanhe_workbench_layout_v2', %s)" % json.dumps(json.dumps(layout))
            )
        if theme is not None:
            parts.append("localStorage.setItem('yanhe_theme', %s)" % json.dumps(theme))
        await self.cdp.eval("; ".join(parts) + "; 'ok'")
        await self.cdp.send("Page.reload")
        await asyncio.sleep(2.6)
        await self.cdp.eval(MASK_JS)
        await asyncio.sleep(settle)

    async def nav(self, label: str, *, wait: float = 1.2) -> bool:
        ok = await self.cdp.eval(
            "(label => { const b = Array.from(document.querySelectorAll('.wb-nav-item')).find(x => x.textContent.includes(label));"
            " if (!b) return false; b.click(); return true; })(" + json.dumps(label, ensure_ascii=False) + ")"
        )
        await asyncio.sleep(wait)
        return bool(ok)

    async def click_text(self, text: str, *, exact: bool = False, wait: float = 0.6) -> bool:
        js = (
            "(() => { const t = %s; const els = Array.from(document.querySelectorAll('button'));"
            " const hit = els.filter(e => %s);"
            " if (!hit.length) return false; hit[0].click(); return true; })()"
            % (
                json.dumps(text, ensure_ascii=False),
                "e.textContent.trim() === t" if exact else "e.textContent.includes(t)",
            )
        )
        ok = await self.cdp.eval(js)
        await asyncio.sleep(wait)
        return bool(ok)

    async def shot(self, name: str) -> None:
        info = await self.cdp.screenshot(self.out.parent / "shots" / f"{name}.png")
        print(f"   [SHOT] {name} {info['bytes'] // 1024} KB", flush=True)

    # ------------------------------------------------------------------ 分镜
    async def s1_boot(self) -> None:
        """开屏三段式授权（真动画原速）。"""
        await self.cdp.eval("localStorage.setItem('yanhe_boot_intro_mode', 'always'); 'ok'")
        await self.cdp.send("Page.reload")
        await asyncio.sleep(0.7)
        await self.cdp.eval(MASK_JS)
        await asyncio.sleep(2.9)
        await self.cdp.eval("localStorage.setItem('yanhe_boot_intro_mode', 'off'); 'ok'")
        await self.shot("s1_boot")

    async def s2_overview(self) -> None:
        """总览控制台：光标滑到最近课程，点「进入」进工作台。"""
        await self.prepare(settle=1.2)
        box = await self.cdp.eval(
            """(() => { const all = Array.from(document.querySelectorAll('button')).filter(b => b.textContent.includes('进入'));
                const hit = all.filter(b => { let p = b; for (let i = 0; i < 4; i++) { p = p.parentElement; if (!p) break; if (p.textContent.includes('导数的定义')) return true; } return false; });
                const btn = hit[0] || all[all.length - 1];
                if (!btn) return null;
                btn.scrollIntoView({ block: 'center' });
                const r = btn.getBoundingClientRect();
                return JSON.stringify({x: r.x + r.width / 2, y: r.y + r.height / 2}); })()"""
        )
        if box:
            b = json.loads(box)
            await self.cdp.move_to(b["x"], b["y"], steps=18, duration=1.1)
            await asyncio.sleep(0.7)
            await self.cdp.click_at(b["x"], b["y"])
        await asyncio.sleep(2.8)
        await self.shot("s2_overview")

    async def s3_cabinet(self) -> None:
        """课程档案库 3D 唱片展柜：滚轮切课 + 悬停抬起。"""
        await self.prepare(settle=1.0)
        await self.nav("课程档案", wait=1.4)
        if not await self.click_text("3D 唱片展柜", wait=2.2):
            print("   [WARN] 未找到 3D 展柜按钮，可能模块被关闭", flush=True)
        # 底部轴条滚轮切课
        ok = await self.cdp.eval(
            """(() => { const hint = Array.from(document.querySelectorAll('div')).find(d => d.children.length === 0 && d.textContent.trim() === '轴上滚轮切课程 · 卡匣滚轮切节次');
                 if (!hint) return null; const r = hint.parentElement.getBoundingClientRect();
                 return JSON.stringify({x: r.x + r.width/2, y: r.y + r.height/2}); })()"""
        )
        if ok:
            b = json.loads(ok)
            await self.cdp.move_to(b["x"], b["y"], steps=12, duration=0.6)
            for _ in range(4):
                await self.cdp.wheel_at(b["x"], b["y"], 120)
                await asyncio.sleep(0.42)
            await self.cdp.move_to(b["x"] - 180, b["y"] - 260, steps=14, duration=0.9)
            await asyncio.sleep(1.4)
        await self.shot("s3_cabinet")

    async def s4_sync(self) -> None:
        """笔记点时间戳 → PPT 翻页 + 逐字稿高亮滚动。"""
        await self.prepare(LAYOUT_SYNC, settle=1.0)
        await self.nav("学习工作台", wait=2.4)
        info = await self.cdp.eval(
            """(() => { const note = Array.from(document.querySelectorAll('.rl-panel')).find(p => p.textContent.includes('笔记工作区'));
                if (!note) return null;
                const badges = Array.from(note.querySelectorAll('button[data-seek-sec]'));
                if (badges.length < 3) return null;
                badges[2].scrollIntoView({ block: 'center' });
                const r = badges[2].getBoundingClientRect();
                return JSON.stringify({x: r.x + r.width/2, y: r.y + r.height/2, sec: badges[2].dataset.seekSec, n: badges.length}); })()"""
        )
        if not info:
            print("   [WARN] 笔记时间戳徽章不足", flush=True)
            return
        b = json.loads(info)
        await asyncio.sleep(0.8)
        await self.cdp.move_to(b["x"], b["y"], steps=16, duration=0.9)
        await asyncio.sleep(0.5)
        await self.cdp.click_at(b["x"], b["y"])
        await asyncio.sleep(1.2)
        # 把逐字稿面板带进画面（平滑滚动）
        await self.cdp.eval(
            """(() => { const tr = Array.from(document.querySelectorAll('.rl-panel')).find(p => p.textContent.includes('互动逐字稿'));
                if (tr) tr.scrollIntoView({ behavior: 'smooth', block: 'center' }); return 1; })()"""
        )
        await asyncio.sleep(2.4)
        await self.shot("s4_sync")

    async def s4b_video(self) -> None:
        """视频面板：跳到同一时间点（证明视频也跟着跳了）。"""
        await self.prepare(LAYOUT_VIDEO, settle=1.2)
        await self.nav("学习工作台", wait=2.2)
        await self.cdp.eval("(() => { const v = document.querySelector('video'); if (v) { v.currentTime = 630; v.play().catch(()=>{}); } return 1; })()")
        await asyncio.sleep(0.8)
        await self.cdp.eval("(() => { const p = document.querySelector('video'); p && p.scrollIntoView({ behavior: 'smooth', block: 'center' }); return 1; })()")
        await asyncio.sleep(2.2)
        await self.shot("s4b_video")

    async def s5_ask(self) -> None:
        """问 AI（演示库指向本地假答话机）。"""
        await self.prepare(LAYOUT_AI, settle=1.0)
        await self.nav("学习工作台", wait=2.4)
        ok = await self.cdp.eval(
            """(() => { const ai = Array.from(document.querySelectorAll('.rl-panel')).find(p => p.textContent.includes('问 AI（带时间溯源）'));
                if (!ai) return null;
                const inp = ai.querySelector('input[placeholder^="输入问题"]');
                if (!inp) return null;
                const r = inp.getBoundingClientRect();
                window.__demoAskInput = inp;
                return JSON.stringify({x: r.x + 40, y: r.y + r.height/2}); })()"""
        )
        if not ok:
            print("   [WARN] 未找到问 AI 输入框", flush=True)
            return
        b = json.loads(ok)
        await self.cdp.move_to(b["x"], b["y"], steps=14, duration=0.8)
        await self.cdp.click_at(b["x"], b["y"])
        await asyncio.sleep(0.4)
        await self.cdp.eval("window.__demoTypeTarget = window.__demoAskInput; 'ok'")
        await self.cdp.eval(
            "(" + TYPE_JS.strip() + ")(%s)" % json.dumps("这一步为什么可以直接约分？", ensure_ascii=False),
            await_promise=True,
        )
        await asyncio.sleep(0.5)
        await self.cdp.eval(
            """(() => { const inp = window.__demoAskInput;
                inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
                return 1; })()"""
        )
        await asyncio.sleep(3.0)
        await self.shot("s5_ask")

    async def s6_search(self) -> None:
        """Ctrl+K 全库检索。"""
        await self.prepare(settle=1.0)
        await self.cdp.send(
            "Input.dispatchKeyEvent",
            {"type": "rawKeyDown", "modifiers": 2, "key": "k", "code": "KeyK", "windowsVirtualKeyCode": 75},
        )
        await asyncio.sleep(0.5)
        ok = await self.cdp.eval(
            """(() => { const inp = document.querySelector('input[placeholder*="输入命令"]');
                if (!inp) return null; const r = inp.getBoundingClientRect();
                window.__demoCmd = inp; return JSON.stringify({x: r.x + 60, y: r.y + r.height/2}); })()"""
        )
        if not ok:
            print("   [WARN] 命令面板未打开", flush=True)
            return
        b = json.loads(ok)
        await self.cdp.move_to(b["x"], b["y"], steps=10, duration=0.5)
        await self.cdp.eval("window.__demoTypeTarget = window.__demoCmd; 'ok'")
        await self.cdp.eval("(" + TYPE_JS.strip() + ")(%s)" % json.dumps("高等数学", ensure_ascii=False), await_promise=True)
        await asyncio.sleep(0.9)
        await self.shot("s6_search")
        await self.cdp.eval(
            """(() => { const inp = window.__demoCmd;
                inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
                return 1; })()"""
        )
        await asyncio.sleep(2.4)
        await self.shot("s6_after")

    async def s7_theme(self) -> None:
        """皮肤切换：连切三套（补 30 秒片放不下的“9 套皮肤”）。"""
        await self.prepare(theme="dark-blue", settle=0.8)
        await self.nav("系统设置", wait=1.6)
        for label in ("白匣", "原典灰", "黑曜橙", "深空青"):
            js = (
                "(() => { const p = Array.from(document.querySelectorAll('.rl-panel')).find(x => x.textContent.includes('界面风格与机能动效'));"
                " if (!p) return 'no-panel'; const b = Array.from(p.querySelectorAll('button')).find(x => x.textContent.includes(%s));"
                " if (!b) return 'no-btn'; b.click(); return document.documentElement.dataset.theme; })()"
                % json.dumps(label, ensure_ascii=False)
            )
            res = await self.cdp.eval(js)
            print(f"   [THEME] {label} -> {res}", flush=True)
            await asyncio.sleep(0.95)
        await self.shot("s7_theme")
        await self.cdp.eval("localStorage.setItem('yanhe_theme','dark-blue'); 'ok'")

    SCENES = {
        "s1": s1_boot,
        "s2": s2_overview,
        "s3": s3_cabinet,
        "s4": s4_sync,
        "s4b": s4b_video,
        "s5": s5_ask,
        "s6": s6_search,
        "s7": s7_theme,
    }

    # ------------------------------------------------------------------ 录制外壳
    async def run(self, names: list[str]) -> None:
        for name in names:
            fn = self.SCENES.get(name)
            if fn is None:
                print(f"[SKIP] 未知场景 {name}", flush=True)
                continue
            frame_dir = self.out / name / "frames"
            if frame_dir.exists():
                for old in frame_dir.glob("*.png"):
                    old.unlink()
            print(f"[SCENE] {name} ...", flush=True)
            await self.cdp.start_screencast(frame_dir)
            t0 = time.time()
            try:
                await fn(self)
            except Exception as exc:  # noqa: BLE001
                print(f"   [ERROR] {name}: {exc}", flush=True)
            frames = list(self.cdp.frames)
            await self.cdp.stop_screencast()
            await asyncio.sleep(0.3)
            meta = {
                "scene": name,
                "started": t0,
                "duration": round(time.time() - t0, 2),
                "frame_count": len(frames),
                "frames": [{"t": ts, "p": str(p)} for ts, p in frames],
            }
            (self.out / name / "meta.json").write_text(
                json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8"
            )
            print(f"   [OK] {name}: {len(frames)} frames / {meta['duration']}s", flush=True)


async def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--scenes", default="all")
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    args = ap.parse_args()

    names = list(Director.SCENES) if args.scenes == "all" else [s.strip() for s in args.scenes.split(",") if s.strip()]
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    async with CDP() as cdp:
        await cdp.send("Page.enable")
        await Director(cdp, out).run(names)


if __name__ == "__main__":
    asyncio.run(main())
