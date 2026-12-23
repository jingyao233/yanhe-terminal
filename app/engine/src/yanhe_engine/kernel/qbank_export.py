"""Question bank PDF inspection, paper export, audit, analytics, and JSON bundle helpers."""

from __future__ import annotations

import re
from datetime import datetime
from pathlib import Path
from typing import Any

from yanhe_engine.kernel.qbank_models import _prep_dir, is_near_duplicate_stem


def inspect_pdf_text_density(raw_bytes: bytes) -> tuple[bool, int, str]:
    """Return ``(is_scanned_like, page_count, extracted_text)`` using lightweight pypdfium2."""
    import pypdfium2 as pdfium  # type: ignore[import-untyped]

    doc = pdfium.PdfDocument(raw_bytes)
    pages_text: list[str] = []
    page_count = len(doc)
    total_chars = 0
    try:
        for idx in range(page_count):
            page = doc[idx]
            tp = page.get_textpage()
            try:
                txt = (tp.get_text_range() or "").strip()
                non_ws = re.sub(r"\s+", "", txt)
                total_chars += len(non_ws)
                if txt:
                    pages_text.append(f"## 第 {idx + 1} 页\n\n{txt}")
            finally:
                tp.close()
                page.close()
    finally:
        doc.close()
    avg_chars = total_chars / max(1, page_count)
    is_scanned = page_count > 0 and avg_chars < 40
    return is_scanned, page_count, "\n\n".join(pages_text).strip()


def render_pdf_pages_as_data_urls(raw_bytes: bytes, *, max_pages: int = 12, dpi: int = 180) -> list[str]:
    """Render PDF pages to PNG data URLs for VLM OCR on scanned past papers."""
    import base64
    import io
    import pypdfium2 as pdfium  # type: ignore[import-untyped]

    doc = pdfium.PdfDocument(raw_bytes)
    scale = dpi / 72.0
    urls: list[str] = []
    try:
        limit = min(len(doc), max(1, max_pages))
        for idx in range(limit):
            page = doc[idx]
            bitmap = page.render(scale=scale, rotation=0)
            pil_img = bitmap.to_pil()
            buf = io.BytesIO()
            pil_img.save(buf, format="PNG")
            b64 = base64.b64encode(buf.getvalue()).decode("ascii")
            urls.append(f"data:image/png;base64,{b64}")
            page.close()
    finally:
        doc.close()
    return urls


def export_question_bank_paper(
    course_dir: Path,
    *,
    fmt: str = "docx",
    variant: str = "blank",
    question_ids: list[str] | None = None,
    title: str = "",
) -> dict[str, Any]:
    """Export blank practice paper or answer/explanation paper as .docx or .md."""
    from yanhe_engine.kernel.question_bank import load_questions

    items = load_questions(course_dir)
    if question_ids:
        id_set = set(question_ids)
        order_map = {qid: i for i, qid in enumerate(question_ids)}
        items = [q for q in items if str(q.get("id") or "") in id_set]
        items.sort(key=lambda q: order_map.get(str(q.get("id") or ""), 10**6))
    if not items:
        raise ValueError("当前没有可导出的题目")

    is_answer = variant == "answer"
    doc_title = (title or f"{course_dir.name} · {'答案与解析卷' if is_answer else '空白练习卷'}").strip()
    export_dir = _prep_dir(course_dir) / "exports"
    export_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d_%H%M")
    suffix = "answers" if is_answer else "blank"
    safe_course = re.sub(r'[\\/:*?"<>|]+', "_", course_dir.name).strip(" .") or "course"

    type_cn = {
        "single_choice": "单选题",
        "multi_choice": "多选题",
        "true_false": "判断题",
        "fill_blank": "填空题",
        "short_answer": "简答题",
        "calculation": "计算/证明题",
    }

    lines: list[str] = [f"# {doc_title}", "", f"> 共 {len(items)} 题 · 导出时间 {datetime.now().strftime('%Y-%m-%d %H:%M')}", ""]
    for idx, q in enumerate(items, 1):
        t_label = type_cn.get(str(q.get("type") or ""), "题目")
        ref = str(q.get("source_ref") or "").strip()
        meta_tag = f"（{t_label}{(' · ' + ref) if ref else ''}）"
        lines.append(f"### 第 {idx} 题 {meta_tag}")
        lines.append("")
        lines.append(str(q.get("stem") or "").strip())
        opts = q.get("options") or []
        if opts:
            lines.append("")
            for opt in opts:
                lines.append(f"- {opt}")
        if is_answer:
            lines.append("")
            lines.append(f"**参考答案：** {str(q.get('answer') or '（原卷未附答案）').strip()}")
            rubric = q.get("rubric") or []
            if rubric:
                lines.append(f"**踩分点：** {'；'.join(str(r) for r in rubric)}")
            expl = str(q.get("explanation") or "").strip()
            if expl:
                lines.append(f"**解析：** {expl}")
        else:
            lines.append("")
            lines.append("作答区：")
            lines.append("")
            lines.append("")
        lines.append("---")
        lines.append("")

    md_text = "\n".join(lines)
    if fmt.lower() == "md":
        out_path = export_dir / f"{safe_course}_题库_{suffix}_{stamp}.md"
        out_path.write_text(md_text, encoding="utf-8", newline="\n")
        return {"status": "ok", "format": "md", "path": str(out_path), "count": len(items)}

    from docx import Document  # type: ignore[import-untyped]
    from docx.oxml.ns import qn  # type: ignore[import-untyped]
    from docx.shared import Pt  # type: ignore[import-untyped]

    doc = Document()
    normal = doc.styles["Normal"]
    normal.font.name = "Microsoft YaHei"
    normal.font.size = Pt(10.5)
    normal._element.rPr.rFonts.set(qn("w:eastAsia"), "Microsoft YaHei")

    doc.add_heading(doc_title, level=1)
    doc.add_paragraph(f"共 {len(items)} 题 · 导出时间 {datetime.now().strftime('%Y-%m-%d %H:%M')}")

    for idx, q in enumerate(items, 1):
        t_label = type_cn.get(str(q.get("type") or ""), "题目")
        ref = str(q.get("source_ref") or "").strip()
        p_head = doc.add_paragraph()
        run = p_head.add_run(f"第 {idx} 题（{t_label}{(' · ' + ref) if ref else ''}）")
        run.bold = True
        doc.add_paragraph(str(q.get("stem") or "").strip())
        for opt in q.get("options") or []:
            doc.add_paragraph(str(opt))
        if is_answer:
            p_ans = doc.add_paragraph()
            r_a = p_ans.add_run("参考答案：")
            r_a.bold = True
            p_ans.add_run(str(q.get("answer") or "（原卷未附答案）").strip())
            rubric = q.get("rubric") or []
            if rubric:
                doc.add_paragraph("踩分点：" + "；".join(str(r) for r in rubric))
            expl = str(q.get("explanation") or "").strip()
            if expl:
                doc.add_paragraph("解析：" + expl)
        else:
            blank_lines = 4 if str(q.get("type") or "") in {"short_answer", "calculation"} else 1
            for _ in range(blank_lines):
                doc.add_paragraph("")

    out_path = export_dir / f"{safe_course}_题库_{suffix}_{stamp}.docx"
    doc.save(str(out_path))
    return {"status": "ok", "format": "docx", "path": str(out_path), "count": len(items)}


def audit_question_bank(course_dir: Path) -> dict[str, Any]:
    from yanhe_engine.kernel.question_bank import load_questions

    items = load_questions(course_dir)
    missing_answer = [
        {"id": q["id"], "source_ref": q.get("source_ref", ""), "stem": str(q.get("stem", ""))[:60]}
        for q in items
        if not str(q.get("answer") or "").strip()
    ]
    figure_refs = [
        {"id": q["id"], "source_ref": q.get("source_ref", ""), "stem": str(q.get("stem", ""))[:60]}
        for q in items
        if q.get("has_figure_ref")
    ]
    dup_pairs: list[dict[str, Any]] = []
    for i in range(len(items)):
        for j in range(i + 1, min(len(items), i + 80)):
            if is_near_duplicate_stem(str(items[i].get("stem") or ""), [str(items[j].get("stem") or "")], threshold=0.80):
                dup_pairs.append(
                    {
                        "id_a": items[i]["id"],
                        "id_b": items[j]["id"],
                        "stem_a": str(items[i].get("stem", ""))[:45],
                        "stem_b": str(items[j].get("stem", ""))[:45],
                    }
                )
    return {
        "total": len(items),
        "missing_answer": missing_answer,
        "figure_refs": figure_refs,
        "duplicate_pairs": dup_pairs[:20],
    }


def get_concise_analytics(course_dir: Path) -> dict[str, Any]:
    from yanhe_engine.kernel.question_bank import get_question_bank_overview

    ov = get_question_bank_overview(course_dir)
    items = ov["questions"]
    bp = ov["blueprint"]
    past_tag_counts = {x["tag"]: int(x["count"]) for x in (bp.get("top_tags") or [])}

    root_cause_counts: dict[str, int] = {}
    session_stats: dict[str, dict[str, int]] = {}
    tag_weak_counts: dict[str, int] = {}
    for q in items:
        st = q.get("progress") or {}
        rc = str(st.get("root_cause") or "").strip()
        if rc:
            root_cause_counts[rc] = root_cause_counts.get(rc, 0) + 1
        sf = str(q.get("session_folder") or "未归属章节").strip()
        bucket = session_stats.setdefault(sf, {"total": 0, "mastered": 0, "weak": 0, "fuzzy": 0, "new": 0})
        bucket["total"] += 1
        m = str(st.get("mastery") or "new")
        if m in bucket:
            bucket[m] += 1
        if m in {"weak", "fuzzy"}:
            for t in q.get("knowledge_tags") or []:
                tag_weak_counts[str(t)] = tag_weak_counts.get(str(t), 0) + 1

    high_freq_weak = sorted(
        [
            {"tag": tag, "past_freq": past_tag_counts.get(tag, 0), "weak_count": wc}
            for tag, wc in tag_weak_counts.items()
        ],
        key=lambda x: (-x["past_freq"], -x["weak_count"]),
    )[:8]

    return {
        "stats": ov["stats"],
        "high_freq_weak": high_freq_weak,
        "root_causes": [
            {"label": k, "count": v}
            for k, v in sorted(root_cause_counts.items(), key=lambda kv: (-kv[1], kv[0]))
        ],
        "session_progress": [
            {"session_folder": k, **v}
            for k, v in sorted(session_stats.items(), key=lambda kv: kv[0])
        ],
    }


def export_json_bundle(course_dir: Path) -> dict[str, Any]:
    from yanhe_engine.kernel.question_bank import load_questions

    return {
        "schema": "yanhe_qbank_v1",
        "course_name": course_dir.name,
        "exported_at": datetime.now().isoformat(timespec="seconds"),
        "questions": load_questions(course_dir),
    }


def import_json_bundle(course_dir: Path, bundle: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.question_bank import get_question_bank_overview, merge_questions

    raw_items = bundle.get("questions") if isinstance(bundle, dict) else bundle
    if not isinstance(raw_items, list):
        raise ValueError("共享题库 JSON 格式无效，应包含 questions 数组")
    questions, added, skipped = merge_questions(course_dir, raw_items, default_source="manual")
    return {
        "status": "ok",
        "added": added,
        "skipped": skipped,
        "total": len(questions),
        "overview": get_question_bank_overview(course_dir),
    }
