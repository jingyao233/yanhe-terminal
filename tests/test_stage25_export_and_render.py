"""Stage 25 tests: exam-prep bundle export (md/docx/html), LF normalization, and single-session export."""

from __future__ import annotations

from pathlib import Path

from yanhe_engine.kernel.exam_prep import (
    export_course_compact_bundle,
    export_session_compact_note,
)


def _seed_course(tmp_path: Path) -> tuple[Path, Path]:
    course_dir = tmp_path / "人工智能与计算科学A"
    prep_dir = course_dir / "_exam_prep"
    prep_dir.mkdir(parents=True)
    (prep_dir / "course_cheatsheet.md").write_bytes(
        b"# Cheatsheet\r\n\r\n| col1 | col2 |\r\n|---|---|\r\n| a | ==b== |\r\n"
    )
    sess_dir = course_dir / "第7周 星期五 第2大节"
    (sess_dir / "notes").mkdir(parents=True)
    (sess_dir / "meta.json").write_text('{"primary_title": "第7周 发展史"}', encoding="utf-8")
    (sess_dir / "notes" / "notes_compact.md").write_bytes(
        b"# Course - Session 7\r\n\r\n## 1. Map\r\n\r\n| k | v |\r\n|---|---|\r\n| 1956 | ==Dartmouth== |\r\n"
    )
    return course_dir, sess_dir


def test_export_bundle_md_docx_html_no_doubled_newlines(tmp_path: Path):
    course_dir, _ = _seed_course(tmp_path)

    res_md = export_course_compact_bundle(course_dir, fmt="md")
    md_path = Path(res_md["path"])
    assert md_path.exists()
    raw_bytes = md_path.read_bytes()
    assert b"\r\r\n" not in raw_bytes
    assert b"\r\n" not in raw_bytes
    md_text = raw_bytes.decode("utf-8")
    assert "## 目录导航" in md_text
    assert "| 1956 | ==Dartmouth== |" in md_text

    res_docx = export_course_compact_bundle(course_dir, fmt="docx")
    docx_path = Path(res_docx["path"])
    assert docx_path.exists() and docx_path.suffix == ".docx"
    assert docx_path.stat().st_size > 1000

    res_html = export_course_compact_bundle(course_dir, fmt="html")
    html_path = Path(res_html["path"])
    assert html_path.exists() and html_path.suffix == ".html"
    html_txt = html_path.read_text(encoding="utf-8")
    assert "<table>" in html_txt
    assert '<mark class="cloze"' in html_txt


def test_export_single_session_compact_docx_and_md(tmp_path: Path):
    _, sess_dir = _seed_course(tmp_path)
    res_docx = export_session_compact_note(sess_dir, fmt="docx")
    assert Path(res_docx["path"]).exists()
    assert res_docx["path"].endswith(".docx")

    res_md = export_session_compact_note(sess_dir, fmt="md")
    assert Path(res_md["path"]).exists()
    assert res_md["path"].endswith(".md")


def test_export_docx_renders_latex_and_escaped_bold(tmp_path: Path):
    from docx import Document
    from yanhe_engine.pipeline.exporter import export_notes_docx

    md = tmp_path / "math.md"
    md.write_text(
        "**A\\* 算法**：初始状态 $g=0, h=4 \\Rightarrow f=4$。\n\n$$h(n) \\le h^*(n)$$\n",
        encoding="utf-8",
    )
    out = tmp_path / "math.docx"
    export_notes_docx(md, out)
    doc = Document(str(out))
    full_text = "\n".join(p.text for p in doc.paragraphs)
    assert "$" not in full_text
    assert "\\Rightarrow" not in full_text
    assert "\\le" not in full_text
    assert "**" not in full_text
    assert "A* 算法" in full_text
    assert "⇒" in full_text
    assert "≤" in full_text

