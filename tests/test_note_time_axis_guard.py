"""Tests for the AI-note time-axis guard.

Real case: the chapter-refine model sometimes moved a later passage above an earlier one, so the
finished note had anchors jumping backwards (87:42 -> 78:27). The guard falls back to the
already-chronological map output for that chapter.
"""

from __future__ import annotations

import sys
from pathlib import Path

ENGINE_SRC = Path(__file__).resolve().parents[1] / "app" / "engine" / "src"
if str(ENGINE_SRC) not in sys.path:
    sys.path.insert(0, str(ENGINE_SRC))

from yanhe_engine.pipeline.model_hub import anchors_monotonic, clean_note_markdown  # noqa: E402


def test_empty_text_is_monotonic() -> None:
    assert anchors_monotonic("") is True
    assert anchors_monotonic("## 没有时间戳的段落") is True


def test_increasing_anchors_pass() -> None:
    text = "### 一\n- 要点 A [03:39] [PPT_5]\n- 要点 B [15:50] [PPT_12]\n- 要点 C [15:50]"
    assert anchors_monotonic(text) is True


def test_equal_anchors_pass() -> None:
    """同一时间点的多个锚点（同一页 PPT 的多条要点）不算倒退。"""
    assert anchors_monotonic("[78:01] [PPT_50] … [78:01] [PPT_50]") is True


def test_backwards_anchor_is_detected() -> None:
    """真实案例：87:42 之后出现 78:27。"""
    text = "## 六、课堂延伸\n- 使乙肝病毒核酸被抑制 [87:42] [PPT_49]\n### 二、第二步\n- siRNA 解旋 [78:27] [PPT_51]"
    assert anchors_monotonic(text) is False


def test_three_digit_minutes_are_supported() -> None:
    """长课（>99 分钟）的时间戳是三位分钟数，也必须正确解析。"""
    assert anchors_monotonic("[97:14] … [146:22]") is True
    assert anchors_monotonic("[146:22] … [97:14]") is False


def test_model_level1_heading_is_removed() -> None:
    """模型会在章节里再写一级标题（真实案例：“# 生命科学基础A · 第13段笔记（…）”）."""
    raw = "## 一、三代测序\n内容 A\n# 生命科学基础A · 第13段笔记（DNA测序）\n## 二、人类基因组\n内容 B"
    cleaned = clean_note_markdown(raw)
    assert "# 生命科学基础A · 第13段笔记" not in cleaned
    assert "## 一、三代测序" in cleaned and "## 二、人类基因组" in cleaned


def test_meta_preamble_is_removed() -> None:
    """真实案例：正文里漏出“以下是本时间段（[133:07]–…）”。"""
    raw = "## 二、泛基因组\n以下是本时间段（[133:07]–[138:00]）的主要内容梳理：\n- 要点"
    cleaned = clean_note_markdown(raw)
    assert "以下是本时间段" not in cleaned
    assert "要点" in cleaned
