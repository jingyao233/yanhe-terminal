"""Batch 3 unit tests: structured PDF question bank parser, metadata inference, folder scan, source_images."""

from __future__ import annotations

from pathlib import Path

from yanhe_engine.kernel.qbank_models import _build_question_dict
from yanhe_engine.kernel.qbank_structured_parser import (
    infer_paper_meta_from_filename,
    parse_structured_question_bank_stream,
)
from yanhe_engine.routers.qbank import api_scan_qbank_folder


def test_infer_paper_meta_from_filename() -> None:
    y, name = infer_paper_meta_from_filename("2024年机械工程基础期末真题.pdf")
    assert y == "2024"
    assert "机械工程基础" in name

    y2, name2 = infer_paper_meta_from_filename("无年份练习题.docx")
    assert y2 == ""
    assert name2 == "无年份练习题"


def test_structured_stream_cross_page_multi_q_and_answer_mapping() -> None:
    stream = """
<<<__YH_PAGE_1__>>>
单选题/多选题
第 24 题 试题 24
正确ID:1753790
试题正文 哪个绘图比例是放大的比例？
选择一项或多项：
A. 1:2.5 D. 1:2 E. 1:1 反馈你的回答正确 正确答案是：2:1, 5:1
💡 详解
绘图比例为 图上：实际
B. 2:1 ✓
C. 5:1 ✓

<<<__YH_PAGE_2__>>>
第 96 题
试题 96
未作答
ID:1753900
试题正文
请选择正确的左视图。
选择一项：
a.
b.
c.
d.

<<<__YH_PAGE_3__>>>
反馈
Your answer is incorrect.
正确答案是：

判断题
第 525 题
试题 525
正确
ID:1754689
试题正文
一平面上的两直线对应平行于另一平面上的二直线，则二平面一定平行。
选择一项：
对
反馈
正确答案是“错”。
错 ✓
第 526 题
试题 526
未作答
ID:1754691
试题正文
平面ABC与平面DEFG平行。
选择一项：
对
错
反馈
正确答案是“错”。

数值题
第 654 题
试题 654
正确
ID:1754942
试题正文
视图中应补画多少条粗实线线段？
答案：
反馈
正确答案是：2
2
"""
    items = parse_structured_question_bank_stream(stream, paper_name="测试题库", year="2025")
    assert len(items) == 5

    q24 = items[0]
    assert q24["order_in_paper"] == 24
    assert q24["type"] == "multi_choice"
    assert q24["answer"] == "BC"
    assert q24["explanation"] == "绘图比例为 图上：实际"

    q96 = items[1]
    assert q96["order_in_paper"] == 96
    assert q96["options"] == ["A.", "B.", "C.", "D."]
    assert q96["_page_nums"] == [2, 3]

    q525, q526 = items[2], items[3]
    assert q525["type"] == "true_false" and q525["answer"] == "错误"
    assert q526["type"] == "true_false" and q526["answer"] == "错误"

    q654 = items[4]
    assert q654["type"] == "fill_blank" and q654["answer"] == "2"


def test_question_item_source_images_backward_compatible() -> None:
    legacy = _build_question_dict({"stem": "旧题目", "answer": "A"})
    assert legacy is not None
    assert legacy.source_images == []

    with_img = _build_question_dict({"stem": "带图题", "source_images": ["assets/a.jpg"]})
    assert with_img is not None
    assert with_img.source_images == ["assets/a.jpg"]
    assert with_img.has_figure_ref is True


def test_scan_folder_whitelists_extensions(tmp_path: Path) -> None:
    (tmp_path / "2023真题.pdf").write_bytes(b"%PDF")
    (tmp_path / "补充.png").write_bytes(b"PNG")
    (tmp_path / "压缩包.zip").write_bytes(b"ZIP")
    (tmp_path / "subdir").mkdir()

    res = api_scan_qbank_folder({"folder_path": str(tmp_path)})
    names = [f["filename"] for f in res["files"]]
    assert names == ["2023真题.pdf", "补充.png"]
    assert res["files"][0]["year"] == "2023"
    assert res["files"][1]["is_image"] is True


def test_merge_questions_preserves_distinct_image_and_numbered_questions(tmp_path: Path) -> None:
    from yanhe_engine.kernel.question_bank import merge_questions

    batch = [
        {
            "source": "past_paper",
            "paper_name": "机械题库",
            "order_in_paper": 96,
            "stem": "请选择正确的左视图。",
            "source_images": ["assets/p0096.jpg"],
            "answer": "A",
        },
        {
            "source": "past_paper",
            "paper_name": "机械题库",
            "order_in_paper": 97,
            "stem": "请选择正确的左视图。",
            "source_images": ["assets/p0097.jpg"],
            "answer": "C",
        },
        {
            "source": "past_paper",
            "paper_name": "机械题库",
            "order_in_paper": 1,
            "stem": "A1图纸面积 / A2图纸面积 =",
            "answer": "E",
        },
        {
            "source": "past_paper",
            "paper_name": "机械题库",
            "order_in_paper": 2,
            "stem": "A3图纸面积 / A4图纸面积 =",
            "answer": "C",
        },
    ]
    all_q, added, skipped = merge_questions(tmp_path, batch, default_source="past_paper")
    assert added == 4 and skipped == 0 and len(all_q) == 4

    # Re-importing the exact same paper must dedup 100%
    all_q2, added2, skipped2 = merge_questions(tmp_path, batch, default_source="past_paper")
    assert added2 == 0 and skipped2 == 4 and len(all_q2) == 4
