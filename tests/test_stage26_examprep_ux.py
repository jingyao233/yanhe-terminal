"""Stage 26 tests: external PPTX/PDF/text material import into exam prep workflow."""

from __future__ import annotations

import io
from pathlib import Path

from pptx import Presentation

from yanhe_engine.kernel.exam_prep import (
    extract_text_from_document,
    get_course_exam_overview,
    import_external_material_session,
)


def _make_sample_pptx_bytes() -> bytes:
    prs = Presentation()
    slide = prs.slides.add_slide(prs.slide_layouts[1])
    slide.shapes.title.text = "第一章 补码与进制转换"
    slide.placeholders[1].text = "正数三码一致，负数补码等于反码加一。"
    buf = io.BytesIO()
    prs.save(buf)
    return buf.getvalue()


def test_import_external_pptx_and_text_into_overview(tmp_path: Path):
    course_dir = tmp_path / "人工智能与计算科学A"
    course_dir.mkdir(parents=True)

    pptx_bytes = _make_sample_pptx_bytes()
    extracted = extract_text_from_document("chapter1.pptx", pptx_bytes)
    assert "补码与进制转换" in extracted
    assert "反码加一" in extracted

    res_pptx = import_external_material_session(
        course_dir,
        filename="chapter1.pptx",
        raw_bytes=pptx_bytes,
        title="学长整理_补码专题",
    )
    assert res_pptx["status"] == "imported"
    assert (Path(res_pptx["session_dir"]) / "notes" / "notes.md").exists()

    res_txt = import_external_material_session(
        course_dir,
        raw_text="## 图灵机\n停机问题不可计算。",
        title="手写提纲",
    )
    assert res_txt["status"] == "imported"

    ov = get_course_exam_overview(course_dir)
    labels = [s["label"] for s in ov["sessions"]]
    assert "学长整理_补码专题" in labels
    assert "手写提纲" in labels
    assert all(s["has_notes"] is True for s in ov["sessions"])
