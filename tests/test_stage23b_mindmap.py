"""阶段 23B 专项单元测试：单课笔记思维导图解析（含时间戳与页码挂载）及全课程汇总缓存。"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ENGINE_SRC = Path(__file__).resolve().parents[1] / "app" / "engine" / "src"
if str(ENGINE_SRC) not in sys.path:
    sys.path.insert(0, str(ENGINE_SRC))

from yanhe_engine.kernel.storage import LocalStore  # noqa: E402
from yanhe_engine.pipeline.mindmap import build_course_mindmap, build_session_mindmap  # noqa: E402


def test_build_session_mindmap_extracts_hierarchy_and_anchors(tmp_path: Path) -> None:
    store = LocalStore(tmp_path / "dl")
    sess = store.session_paths("2026-2027-1", "机器学习", "第1周 星期一 第1大节")
    sess.meta_file.write_text(json.dumps({"primary_title": "监督学习与线性回归"}), encoding="utf-8")
    md = (
        "# 机器学习 — 监督学习与线性回归\n\n"
        "## 一、监督学习基本框架\n"
        "- **损失函数**：衡量预测与真实值偏差 [08:30] [PPT_4]\n"
        "- **梯度下降**：沿负梯度方向迭代更新 [15:10] [PPT_7]\n\n"
        "## 二、过拟合与正则化\n"
        "### 2.1 L1 与 L2 正则\n"
        "- **岭回归**：加入平方惩罚项 [32:00] [PPT_12]\n"
    )
    (sess.notes / "notes.md").write_text(md, encoding="utf-8")

    tree = build_session_mindmap(sess.root)
    assert "监督学习与线性回归" in tree["name"]
    assert len(tree["children"]) == 2
    first_leaf = tree["children"][0]["children"][0]
    assert first_leaf["name"] == "损失函数"
    assert first_leaf["time_sec"] == 8 * 60 + 30
    assert first_leaf["slide_num"] == 4


def test_build_course_mindmap_aggregates_and_caches(tmp_path: Path) -> None:
    store = LocalStore(tmp_path / "dl")
    s1 = store.session_paths("2026-2027-1", "操作系统", "第1周 星期一 第1大节")
    s1.meta_file.write_text(json.dumps({"primary_title": "进程与线程"}), encoding="utf-8")
    (s1.notes / "notes.md").write_text("## 进程状态转换\n- 就绪、运行、阻塞 [05:00]", encoding="utf-8")

    s2 = store.session_paths("2026-2027-1", "操作系统", "第2周 星期一 第1大节")
    s2.meta_file.write_text(json.dumps({"primary_title": "内存分页管理"}), encoding="utf-8")
    (s2.notes / "notes.md").write_text("## 页表与快表\n- TLB 命中加速 [12:00]", encoding="utf-8")

    course_dir = s1.root.parent
    tree = build_course_mindmap(course_dir, hub=None, refresh=True)
    assert tree["name"] == "操作系统"
    assert len(tree["children"]) == 2
    assert (course_dir / "course_mindmap.json").exists()
