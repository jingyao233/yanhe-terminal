"""Run a PUBLIC Yanhe session into a throwaway demo library (for promo screenshots).

Only public content is used; the demo root keeps no personal data.

Usage:
    app\\engine\\.venv\\Scripts\\python.exe tests\\run_demo_session.py <session_id> <demo_root>
"""

from __future__ import annotations

import os
import sys
import time
from pathlib import Path

SESSION_ID = sys.argv[1] if len(sys.argv) > 1 else "224316"
DEMO_ROOT = Path(sys.argv[2] if len(sys.argv) > 2 else r"C:\YanheDemo")
SEMESTER = "2025-2026-1"

os.environ["YANHE_DATA_DIR"] = str(DEMO_ROOT)

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app" / "engine" / "src"))


def main() -> int:
    from yanhe_engine.kernel.runtime import ctx
    from yanhe_engine.kernel.storage import normalize_session_label
    from yanhe_engine.pipeline.runner import run_phase0_pipeline
    from yanhe_engine.plugins.yanhe_bridge import fetch_yanhe_session_media, inspect_yanhe_session

    t0 = time.perf_counter()

    def stamp() -> str:
        return f"+{time.perf_counter() - t0:6.1f}s"

    def on_progress(event: dict) -> None:
        msg = str(event.get("message", ""))
        if "分片" in msg:  # 下载进度刷屏，跳过
            return
        print(f"{stamp()} [{event.get('stage')}] {event.get('percent')}%  {msg}", flush=True)

    token = ctx.secret_store.get_yanhe_token()
    if not token:
        print("缺少延河 token，无法拉流", flush=True)
        return 2

    info = inspect_yanhe_session(SESSION_ID, token)
    course = str(info.get("course_name") or "公开示范课").strip()
    title = str(info.get("title") or "").strip()
    label = normalize_session_label(title or f"课次_{SESSION_ID}", fallback=f"课次_{SESSION_ID}")
    print(f"{stamp()} 课程={course}  课次={label}", flush=True)

    paths = ctx.store.session_paths(SEMESTER, course, label)
    print(f"{stamp()} 写入: {paths.root}", flush=True)

    video = fetch_yanhe_session_media(
        session_id=SESSION_ID, token=token, output_dir=paths.media, on_progress=on_progress
    )
    print(f"{stamp()} 视频就绪 {video.stat().st_size / 1024 / 1024:.1f} MB", flush=True)

    cfg = ctx.config_mgr.load_global()
    metrics = run_phase0_pipeline(
        video_path=video,
        session_paths=paths,
        cfg=cfg,
        llm_api_key=ctx.secret_store.get_llm_api_key(),
        asr_api_key=ctx.secret_store.get_asr_api_key(),
        time_slot=label,
        extract_slides=True,
        transcribe_asr=True,
        ai_proofread=True,
        generate_notes=True,
        on_progress=on_progress,
    )
    print(f"{stamp()} 完成: {metrics}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
