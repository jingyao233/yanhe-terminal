"""退回原文时的防垃圾处理。

背景（真实事故）：AI 改写稿的时间戳被判不合格时，引擎原来会把这一段原文整段贴上，
既把表格页认出来的一堆数字碎片原样搬进笔记（196 行），又按 4500 字硬切把句子拦腰砍断
（`ES=T+EI=0+0.025=0.0`）。这里守住三件事：不贴乱码、不截断、元话术要清干净。
"""

from __future__ import annotations

import sys
from pathlib import Path

ENGINE_SRC = Path(__file__).resolve().parents[1] / "app" / "engine" / "src"
if str(ENGINE_SRC) not in sys.path:
    sys.path.insert(0, str(ENGINE_SRC))

from yanhe_engine.pipeline.model_hub import (  # noqa: E402
    clean_note_markdown,
    reorder_chapters_monotonic,
    sanitize_fallback_chunk,
)

_TABLE_OCR = "\n".join(
    ["第四章工程图", "口公差-极限制", "标准公差数值表", "基本尺寸mm", "IT01"]
    + [f"{i}0.{i:02d}" for i in range(1, 16)]
)


def test_table_ocr_is_replaced_by_readable_notice() -> None:
    """表格页的数字碎片必须换成一句人话，讲的话要保留。"""
    block = f"[PPT_5] [06:22]\n课件内容：{_TABLE_OCR}\n讲解实录：\n[06:22] 我们看这张标准公差表。"

    out = sanitize_fallback_chunk(block)

    assert "（本页为表格/图示" in out
    assert "0.01" not in out, "表格碎片不该出现在正文"
    assert "我们看这张标准公差表" in out, "老师的讲解不能被误删"


def test_normal_page_ocr_is_kept() -> None:
    """普通文字页不能被当成表格页误杀。"""
    block = (
        "[PPT_1] [00:01]\n课件内容：第四章工程图\n公差数值的大小与两个因素相关：加工精度和基本尺寸\n"
        "讲解实录：\n[00:01] 上几课最后我们学习了公差。"
    )

    out = sanitize_fallback_chunk(block)

    assert "公差数值的大小与两个因素相关" in out
    assert "（本页为表格/图示" not in out


def test_fallback_is_never_truncated() -> None:
    """退回原文绝不截断：最后一句必须还在（曾被 4500 字硬切砍掉）。"""
    speech = "\n".join(f"[{i // 60:02d}:{i % 60:02d}] " + "长内容" * 30 for i in range(60))
    block = "[PPT_1] [00:00]\n课件内容：标题\n讲解实录：\n" + speech + "\n[00:59] 最后一句必须保留"

    out = sanitize_fallback_chunk(block)

    assert len(out) > 4500
    assert "最后一句必须保留" in out


def test_meta_lines_are_stripped() -> None:
    """模型写进正文的元话术要清掉，正文不能少。"""
    md = (
        "## 一、配合制\n\n"
        "以下按时间顺序完整提炼本段（第 3/12 段）全部内容。\n\n"
        "以下是本时间段（[10:23]–[21:45]）的笔记。\n\n"
        "正文内容 [12:00] [PPT_3]\n"
    )

    out = clean_note_markdown(md)

    assert "以下按时间顺序" not in out
    assert "以下是本时间段" not in out
    assert "正文内容" in out


def test_chapters_are_reordered_by_first_anchor() -> None:
    """成稿最后一道保险：第 2 章比第 1 章还早，就把章节顺序掰回来。"""
    first = "## 第1章\n\n[62:00] [PPT_12]\n\n[62:40] [PPT_12]"
    second = "## 第2章\n\n[19:50] [PPT_17]\n\n[25:00] [PPT_18]"

    ordered, moved = reorder_chapters_monotonic([first, second])

    assert ordered == [second, first]
    assert moved == 2


def test_ordered_chapters_stay_put() -> None:
    """本来就顺的章节不许乱动。"""
    first = "## 第1章\n\n[10:00] [PPT_1]"
    second = "## 第2章\n\n[20:00] [PPT_2]"

    ordered, moved = reorder_chapters_monotonic([first, second])

    assert ordered == [first, second]
    assert moved == 0
