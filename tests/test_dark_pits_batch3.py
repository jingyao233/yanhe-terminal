"""Tests for batch 3 dark pit fixes: handout order/ink, mindmap compression, schedule, qbank exam fallback."""

from __future__ import annotations

import base64
import json
from datetime import datetime, timedelta
from io import BytesIO
from pathlib import Path

from PIL import Image

from yanhe_engine.kernel.handout import _darken_pale_annotation, _ordered_slide_files
from yanhe_engine.kernel.question_bank import _days_until_exam
from yanhe_engine.kernel.schedule import ScheduleItem, _extract_date_from_text, detect_conflicts
from yanhe_engine.pipeline.mindmap import _compress_notes_for_mindmap


def test_handout_orders_by_slides_index_and_darkens_pale_ink(tmp_path: Path) -> None:
    slides_dir = tmp_path / "slides"
    slides_dir.mkdir()
    for name in ("slide_001.png", "slide_002.png", "slide_003.png"):
        Image.new("RGB", (20, 20), (0, 0, 0)).save(slides_dir / name)
    idx = {"slides": [{"slide_id": "slide_003"}, {"slide_id": "slide_001"}, {"slide_id": "slide_002"}]}
    (slides_dir / "slides_index.json").write_text(json.dumps(idx), encoding="utf-8")

    ordered = [p.name for p in _ordered_slide_files(slides_dir)]
    assert ordered == ["slide_003.png", "slide_001.png", "slide_002.png"]

    white_stroke = Image.new("RGBA", (4, 4), (255, 255, 255, 255))
    darkened = _darken_pale_annotation(white_stroke)
    r, g, b, a = darkened.getpixel((0, 0))
    assert r < 150 and g < 150 and b < 150 and a == 255


def test_mindmap_compression_preserves_late_sections() -> None:
    parts = [f"## 第{i}节 主题{i}\n\n" + ("详细讲解内容。" * 250) + f"\n- **核心结论{i}**\n" for i in range(1, 20)]
    long_md = "\n\n".join(parts)
    assert len(long_md) > 30000
    compressed = _compress_notes_for_mindmap(long_md, max_chars=8000)
    assert len(compressed) <= 8000
    assert "第1节" in compressed
    assert "第19节" in compressed


def test_question_bank_days_until_exam_falls_back_to_schedule(tmp_path: Path) -> None:
    lib = tmp_path / "download"
    cfg_dir = lib / "_config"
    course_dir = lib / "2026-2027-1" / "线性代数"
    cfg_dir.mkdir(parents=True)
    course_dir.mkdir(parents=True)
    exam_date = (datetime.now().date() + timedelta(days=9)).strftime("%Y-%m-%d")
    (cfg_dir / "schedule.json").write_text(
        json.dumps([{"course_name": "线性代数", "kind": "exam", "date": exam_date, "done": False}], ensure_ascii=False),
        encoding="utf-8",
    )
    assert _days_until_exam(course_dir) == 9


def test_schedule_rolls_over_new_year_and_skips_done_conflicts() -> None:
    ref = datetime(2026, 12, 22)
    assert _extract_date_from_text("期末考试 1月15日", reference_date=ref) == "2027-01-15"
    assert _extract_date_from_text("随堂测 12月28日", reference_date=ref) == "2026-12-28"

    items = [
        ScheduleItem(id="a", kind="ddl", course_name="高数", title="作业1", date="2026-12-25", start_time="08:00", end_time="10:00", done=True),
        ScheduleItem(id="b", kind="exam", course_name="线代", title="测试", date="2026-12-25", start_time="09:00", end_time="11:00", done=False),
    ]
    assert detect_conflicts(items) == []
