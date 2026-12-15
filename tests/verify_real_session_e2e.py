"""真实课次端到端实跑验收脚本（隔离临时目录运行，绝不改动原课次文件）。"""

from __future__ import annotations

import json
import shutil
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ENGINE_SRC = ROOT / "app" / "engine" / "src"
if str(ENGINE_SRC) not in sys.path:
    sys.path.insert(0, str(ENGINE_SRC))

from yanhe_engine.kernel.handout import generate_handout_pdf
from yanhe_engine.kernel.jsonio import load_json_or, read_text_flexible
from yanhe_engine.kernel.runtime import ctx
from yanhe_engine.kernel.storage import LocalStore
from yanhe_engine.pipeline.mindmap import build_session_mindmap
from yanhe_engine.pipeline.model_hub import UnifiedModelHub
from yanhe_engine.pipeline.note_chunks import anchors_monotonic, calibrate_slide_anchors
from yanhe_engine.pipeline.runner import run_phase0_pipeline

REAL_SESS = ROOT / "app" / "download" / "2026-2027-1" / "机械工程基础I" / "第15周 星期三 第4大节"


def main() -> None:
    cfg = ctx.config_mgr.load_global()
    llm_key = ctx.secret_store.get_llm_api_key()
    asr_key = ctx.secret_store.get_asr_api_key()
    assert llm_key, "未检测到大模型 API Key"

    tmp_dir = Path(tempfile.mkdtemp(prefix="yanhe_e2e_"))
    print(f"[INFO] 隔离验证目录: {tmp_dir}")
    try:
        # 2) 整节真实课次（7.8万字实录 + 100+页PPT）实跑 4 种笔记风格
        slides_idx = load_json_or(REAL_SESS / "slides" / "slides_index.json", {})
        slides = slides_idx.get("slides", [])
        segs = load_json_or(REAL_SESS / "transcript" / "transcript_cleaned.json", [])
        hotwords = read_text_flexible(REAL_SESS / "transcript" / "hotwords.txt").splitlines()
        meta = load_json_or(REAL_SESS / "meta.json", {})
        primary_title = str(meta.get("primary_title") or "尺寸公差与孔轴配合")

        style_outputs: dict[str, dict] = {}
        for preset in ("detailed", "exam", "formula", "code"):
            cfg_copy = cfg.model_copy(deep=True)
            cfg_copy.llm.note_preset = preset
            hub = UnifiedModelHub(cfg_copy.llm, llm_key)
            t1 = time.monotonic()
            md = hub.synthesize_notes(
                course_name="机械工程基础I",
                time_slot="第15周 星期三 第4大节",
                primary_title=primary_title,
                hotwords=hotwords,
                slides=slides,
                cleaned_segments=segs,
            ) or ""
            cost_sec = time.monotonic() - t1
            calibrated_md = calibrate_slide_anchors(md, slides)
            out_file = tmp_dir / f"notes_{preset}.md"
            out_file.write_text(calibrated_md, encoding="utf-8")
            usage = hub.get_usage_summary()
            style_outputs[preset] = {
                "elapsed_sec": round(cost_sec, 2),
                "chars": len(calibrated_md),
                "monotonic": anchors_monotonic(calibrated_md),
                "calibrated_diff": (calibrated_md != md),
                "cost_rmb": usage.get("estimated_cost_rmb", 0.0),
                "preview": calibrated_md[:900],
            }
            print(
                f"[STYLE:{preset}] elapsed={cost_sec:.2f}s chars={len(calibrated_md)} "
                f"monotonic={anchors_monotonic(calibrated_md)} cost_rmb={usage.get('estimated_cost_rmb', 0.0)}"
            )

        # 3) 用新版 AI 思维导图提炼真实课程笔记（使用 detailed 笔记在隔离目录生成）
        iso_sess = tmp_dir / "iso_sess"
        shutil.copytree(REAL_SESS, iso_sess)
        (iso_sess / "notes" / "notes.md").write_text(
            (tmp_dir / "notes_detailed.md").read_text(encoding="utf-8"),
            encoding="utf-8",
        )
        hub_mm = UnifiedModelHub(cfg.llm, llm_key)
        t2 = time.monotonic()
        mm_tree = build_session_mindmap(iso_sess, hub=hub_mm, refresh=True)
        print(
            f"[MINDMAP] elapsed={time.monotonic() - t2:.2f}s "
            f"branches={len(mm_tree.get('children') or [])} "
            f"arrows={len(mm_tree.get('arrows') or [])}"
        )

        # 4) 验证省墨讲义 PDF 导出合成真实批注
        t3 = time.monotonic()
        handout_pdf = generate_handout_pdf(iso_sess, grid="2x2", invert_ink=True)
        print(
            f"[HANDOUT] elapsed={time.monotonic() - t3:.2f}s "
            f"exists={handout_pdf.exists()} size_mb={handout_pdf.stat().st_size / 1024 / 1024:.2f}"
        )

        # 写出汇总 JSON 供汇报读取
        report_path = ROOT / "tests" / "_last_e2e_report.json"
        report_path.write_text(
            json.dumps(
                {
                    "styles": style_outputs,
                    "mindmap": mm_tree,
                    "handout_size_mb": round(handout_pdf.stat().st_size / 1024 / 1024, 2),
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )
        print(f"[DONE] 完整对比报告已写入: {report_path}")
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
