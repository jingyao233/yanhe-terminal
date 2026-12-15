"""阶段三验收测试：思维导图去废话与AI结构清理、笔记[PPT_X]回切校准。"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ENGINE_SRC = Path(__file__).resolve().parents[1] / "app" / "engine" / "src"
if str(ENGINE_SRC) not in sys.path:
    sys.path.insert(0, str(ENGINE_SRC))

from yanhe_engine.pipeline.mindmap import build_session_mindmap
from yanhe_engine.pipeline.model_hub import calibrate_slide_anchors


class _FakeMindmapHub:
    is_ready = True

    def _chat(self, system: str, user: str, max_tokens: int = 2000, retries: int = 1) -> str:
        return json.dumps(
            {
                "name": "凸轮机构设计",
                "children": [
                    {
                        "name": "本段小结",
                        "children": [{"name": "废话节点"}],
                    },
                    {
                        "name": "从动件类型与选型",
                        "badge": "考点",
                        "children": [
                            {"name": "尖底从动件（易磨损·仪表）"},
                            {"name": "滚子从动件（耐磨·最常用）"},
                        ],
                    },
                    {
                        "name": "高副锁合方式",
                        "badge": "易错",
                        "children": [
                            {"name": "力锁合（弹簧/重力维持）"},
                            {"name": "形锁合（几何槽道约束）"},
                        ],
                    },
                ],
                "arrows": [
                    {
                        "from_name": "从动件类型与选型",
                        "to_name": "高副锁合方式",
                        "label": "决定",
                    }
                ],
            },
            ensure_ascii=False,
        )


def test_mindmap_filters_noise_caches_and_preserves_arrows(tmp_path: Path) -> None:
    sdir = tmp_path / "sess_cam"
    (sdir / "notes").mkdir(parents=True)
    (sdir / "meta.json").write_text(json.dumps({"primary_title": "凸轮机构设计"}), encoding="utf-8")
    (sdir / "notes" / "notes.md").write_text(
        "# 凸轮机构设计\n\n"
        "## 本段小结\n- 记得复习\n\n"
        "## 从动件类型与选型\n- **滚子从动件**耐磨最常用 [12:10] [PPT_5]\n\n"
        "## 高副锁合方式\n- **力锁合**靠弹簧维持接触 [20:30] [PPT_9]\n"
        + ("补充推导说明。\n" * 10),
        encoding="utf-8",
    )

    tree = build_session_mindmap(sdir, hub=_FakeMindmapHub())
    child_names = [c["name"] for c in tree["children"]]
    assert "本段小结" not in child_names
    assert "从动件类型与选型" in child_names
    assert tree["children"][0]["badge"] == "考点"
    assert tree["children"][0]["time_sec"] == 730
    assert tree["children"][0]["slide_num"] == 5
    assert len(tree.get("arrows") or []) == 1
    assert (sdir / "notes" / "mindmap.json").exists()


def test_calibrate_slide_anchors_handles_revisit_and_bounds() -> None:
    slides = [
        {"slide_id": "slide_001", "segments": [{"start_sec": 0, "end_sec": 120}, {"start_sec": 600, "end_sec": 660}]},
        {"slide_id": "slide_002", "segments": [{"start_sec": 120, "end_sec": 300}]},
        {"slide_id": "slide_003", "segments": [{"start_sec": 300, "end_sec": 600}]},
    ]
    md = (
        "### 第一节 [02:30] [PPT_1]\n"       # 150s 实际在第2页，错写成PPT_1 -> 应校准为PPT_2
        "### 回切讲解 [10:20] [PPT_1]\n"     # 620s 老师回切第1页，合法 -> 必须保留PPT_1
        "### 越界页码 [06:00] [PPT_99]\n"    # 360s 越界 -> 应校准为PPT_3
        "### 范围锚点 [02:30] [PPT_1–2]\n"   # 范围包含第2页 -> 必须保留范围
    )
    fixed = calibrate_slide_anchors(md, slides)
    assert "### 第一节 [02:30] [PPT_2]" in fixed
    assert "### 回切讲解 [10:20] [PPT_1]" in fixed
    assert "### 越界页码 [06:00] [PPT_3]" in fixed
    assert "### 范围锚点 [02:30] [PPT_1–2]" in fixed
