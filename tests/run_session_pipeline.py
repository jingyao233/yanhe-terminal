"""Run one real Yanhe session through the source-mode pipeline (for manual quality audit).

Usage:
    app\\engine\\.venv\\Scripts\\python.exe tests\\run_session_pipeline.py [session_id]

Writes into the REAL user data root (default `%APPDATA%\\yanhe-terminal`), so back up the target
session first. Progress is printed line by line so a background job can be tailed.
"""

from __future__ import annotations

import os
import sys
import time
from pathlib import Path

SESSION_ID = sys.argv[1] if len(sys.argv) > 1 else "961096"
SEMESTER = "2026-2027-1"
COURSE = "生命科学基础A"
LABEL = "第15周 星期二 第2大节"

DATA_ROOT = Path(os.environ.get("APPDATA", "")) / "yanhe-terminal"
os.environ["YANHE_DATA_DIR"] = str(DATA_ROOT)

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app" / "engine" / "src"))


def main() -> int:
    from yanhe_engine.kernel.runtime import ctx
    from yanhe_engine.kernel.storage import normalize_session_label
    from yanhe_engine.pipeline.runner import run_phase0_pipeline
    from yanhe_engine.plugins.yanhe_bridge import fetch_yanhe_session_media

    t0 = time.perf_counter()

    def stamp() -> str:
        return f"+{time.perf_counter() - t0:6.1f}s"

    def on_progress(event: dict) -> None:
        print(
            f"{stamp()} [{event.get('stage')}] {event.get('percent')}%  {event.get('message')}",
            flush=True,
        )

    label = normalize_session_label(LABEL)
    paths = ctx.store.session_paths(SEMESTER, COURSE, label)
    print(f"{stamp()} 目标课次目录: {paths.root}", flush=True)
    print(f"{stamp()} 数据根目录:   {ctx.store.root}", flush=True)

    token = ctx.secret_store.get_yanhe_token()
    print(f"{stamp()} 延河 Token: {'已读取' if token else '缺失（将无法拉流）'}", flush=True)

    print(f"{stamp()} 开始拉取视频流...", flush=True)
    video = fetch_yanhe_session_media(
        session_id=SESSION_ID,
        token=token,
        output_dir=paths.media,
        on_progress=on_progress,
    )
    size_mb = video.stat().st_size / 1024 / 1024 if video.exists() else 0.0
    print(f"{stamp()} 视频就绪: {video} ({size_mb:.1f} MB)", flush=True)

    cfg = ctx.config_mgr.load_global()
    print(
        f"{stamp()} 配置: 引擎={cfg.asr.engine} 模型={cfg.asr.whisper_model_size} "
        f"LLM={cfg.llm.model} AI笔记={cfg.llm.enable_ai_notes}",
        flush=True,
    )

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
    print(f"{stamp()} 流水线完成: {metrics}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
