"""Course-level exam preparation service: compact notes, batch distillation, cheat sheets, and mastery progress."""

from __future__ import annotations

import io
import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any

from fastapi import HTTPException

from yanhe_engine.kernel.cancel import PipelineCancelledError, check_cancelled, task_guard
from yanhe_engine.kernel.jsonio import load_json_or, read_text_flexible
from yanhe_engine.kernel.runtime import ctx
from yanhe_engine.kernel.storage import _session_chronological_key
from yanhe_engine.pipeline.model_hub import UnifiedModelHub

_VALID_STATUS = {"unread", "reviewing", "mastered"}
_VALID_DENSITY = {"concise", "standard", "derivation"}


def _prep_dir(course_dir: Path) -> Path:
    d = course_dir / "_exam_prep"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _progress_file(course_dir: Path) -> Path:
    return _prep_dir(course_dir) / "progress.json"


def _cheatsheet_file(course_dir: Path) -> Path:
    return _prep_dir(course_dir) / "course_cheatsheet.md"


def _syllabus_file(course_dir: Path) -> Path:
    return _prep_dir(course_dir) / "syllabus.txt"


def _read_syllabus(course_dir: Path) -> str:
    sfile = course_dir / "_exam_prep" / "syllabus.txt"
    return read_text_flexible(sfile).strip() if sfile.exists() else ""


def _load_progress(course_dir: Path) -> dict[str, Any]:
    pfile = course_dir / "_exam_prep" / "progress.json"
    raw = load_json_or(pfile, {}) if pfile.exists() else {}
    if not isinstance(raw, dict):
        raw = {}
    status_map = raw.get("session_status")
    if not isinstance(status_map, dict):
        status_map = {}
    return {
        "exam_date": str(raw.get("exam_date") or "").strip(),
        "session_status": {
            str(k): (str(v) if str(v) in _VALID_STATUS else "unread")
            for k, v in status_map.items()
        },
    }


def _find_schedule_exam_date(course_name: str) -> str:
    """Look up the earliest upcoming/recorded exam date for a course from schedule.json."""
    try:
        items = ctx.schedule_store.list_items()
    except Exception:
        return ""
    candidates: list[str] = []
    norm_course = re.sub(r"\s+", "", course_name).lower()
    for it in items:
        if str(getattr(it, "kind", "")) != "exam":
            continue
        it_course = re.sub(r"\s+", "", str(getattr(it, "course_name", ""))).lower()
        if not it_course:
            continue
        if it_course == norm_course or it_course in norm_course or norm_course in it_course:
            d = str(getattr(it, "date", "") or "").strip()
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", d):
                candidates.append(d)
    return min(candidates) if candidates else ""


def _iter_sorted_sessions(course_dir: Path) -> list[tuple[Path, dict[str, Any]]]:
    if not course_dir.exists() or not course_dir.is_dir():
        return []
    entries: list[tuple[Path, dict[str, Any]]] = []
    for child in course_dir.iterdir():
        if not child.is_dir() or child.name.startswith("_") or child.name.startswith("."):
            continue
        meta = load_json_or(child / "meta.json", {})
        if not isinstance(meta, dict):
            meta = {}
        entries.append((child, meta))
    entries.sort(key=lambda item: _session_chronological_key(item[0].name, item[1]))
    return entries


def get_course_exam_overview(course_dir: Path) -> dict[str, Any]:
    """Return compact coverage, per-session review status, exam date, and course cheat sheet."""
    prog = _load_progress(course_dir)
    manual_date = prog["exam_date"]
    schedule_date = _find_schedule_exam_date(course_dir.name)
    effective_date = manual_date or schedule_date
    cs_file = course_dir / "_exam_prep" / "course_cheatsheet.md"
    cheatsheet_md = read_text_flexible(cs_file) if cs_file.exists() else ""
    syllabus_text = _read_syllabus(course_dir)

    sessions_out: list[dict[str, Any]] = []
    valid_folder_names: set[str] = set()
    for sess_dir, meta in _iter_sorted_sessions(course_dir):
        notes_file = sess_dir / "notes" / "notes.md"
        compact_file = sess_dir / "notes" / "notes_compact.md"
        has_notes = notes_file.exists() and notes_file.stat().st_size > 0
        compact_md = read_text_flexible(compact_file) if compact_file.exists() else ""
        has_compact = bool(compact_md.strip())
        has_slides = any((sess_dir / "slides").glob("slide_*.png")) if (sess_dir / "slides").exists() else False
        is_external = str(meta.get("source") or "") == "external_material"
        has_meta = (sess_dir / "meta.json").exists()
        # Skip truly empty ghost directories that have no meta.json, no notes, no compact notes, and no slides.
        if not (has_meta or has_notes or has_compact or has_slides or is_external):
            continue
        valid_folder_names.add(sess_dir.name)
        review_status = prog["session_status"].get(sess_dir.name, "unread")
        sessions_out.append(
            {
                "session_dir": str(sess_dir),
                "folder_name": sess_dir.name,
                "label": str(meta.get("primary_title") or sess_dir.name),
                "time_slot": str(meta.get("time_slot") or sess_dir.name),
                "has_notes": has_notes,
                "has_compact": has_compact,
                "compact_chars": UnifiedModelHub.count_effective_chars(compact_md) if has_compact else 0,
                "compact_markdown": compact_md,
                "review_status": review_status,
                "is_external": is_external,
            }
        )

    # Auto-heal stale orphan keys in progress.json so deleted sessions never linger as ghost entries.
    stale_keys = [k for k in prog["session_status"] if k not in valid_folder_names]
    if stale_keys:
        for k in stale_keys:
            prog["session_status"].pop(k, None)
        try:
            _progress_file(course_dir).write_text(json.dumps(prog, ensure_ascii=False, indent=2), encoding="utf-8")
        except Exception:
            pass

    return {
        "course_dir": str(course_dir),
        "course_name": course_dir.name,
        "exam_date": effective_date,
        "exam_date_source": "manual" if manual_date else ("schedule" if schedule_date else ""),
        "has_syllabus": bool(syllabus_text),
        "syllabus_text": syllabus_text,
        "cheatsheet_markdown": cheatsheet_md,
        "sessions": sessions_out,
    }


def delete_exam_prep_session(course_dir: Path, folder_name: str) -> dict[str, Any]:
    """Safely remove an external material / ghost session folder and clear its progress key."""
    import shutil

    name = (folder_name or "").strip()
    if not name or "/" in name or "\\" in name or ".." in name or name.startswith("_"):
        raise HTTPException(status_code=400, detail="非法的单元名称")
    target = (course_dir / name).resolve()
    if not target.is_relative_to(course_dir.resolve()):
        raise HTTPException(status_code=403, detail="禁止越权删除课程外目录")

    removed_dir = False
    if target.exists() and target.is_dir():
        shutil.rmtree(target, ignore_errors=False)
        removed_dir = True

    prog = _load_progress(course_dir)
    if name in prog["session_status"]:
        prog["session_status"].pop(name, None)
        try:
            _progress_file(course_dir).write_text(json.dumps(prog, ensure_ascii=False, indent=2), encoding="utf-8")
        except Exception:
            pass
    return {"status": "deleted", "folder_name": name, "removed_dir": removed_dir}


def save_course_syllabus(course_dir: Path, syllabus_text: str) -> dict[str, Any]:
    """Persist or clear course exam syllabus under <course>/_exam_prep/syllabus.txt."""
    cleaned = (syllabus_text or "").strip()
    sfile = _syllabus_file(course_dir)
    if not cleaned:
        if sfile.exists():
            sfile.unlink()
        return {"status": "cleared", "has_syllabus": False, "chars": 0, "syllabus_text": ""}
    sfile.write_text(cleaned, encoding="utf-8")
    return {"status": "saved", "has_syllabus": True, "chars": len(cleaned), "syllabus_text": cleaned}


def extract_text_from_document(filename: str, raw_bytes: bytes) -> str:
    """Extract plain text / structured markdown from .txt/.md/.docx/.pdf/.pptx documents."""
    ext = Path(filename or "").suffix.lower()
    if ext in {".txt", ".md", ".markdown", ".csv"}:
        for enc in ("utf-8-sig", "utf-8", "gb18030", "gbk"):
            try:
                return raw_bytes.decode(enc).strip()
            except UnicodeDecodeError:
                continue
        raise HTTPException(status_code=400, detail="文本文件编码无法识别，请转为 UTF-8 后重试")
    if ext == ".docx":
        try:
            import docx  # type: ignore[import-untyped]
            doc = docx.Document(io.BytesIO(raw_bytes))
            parts = [p.text.strip() for p in doc.paragraphs if p.text.strip()]
            for tbl in doc.tables:
                for row in tbl.rows:
                    cells = [c.text.strip() for c in row.cells if c.text.strip()]
                    if cells:
                        parts.append(" | ".join(cells))
            text = "\n".join(parts).strip()
            if not text:
                raise HTTPException(status_code=400, detail="上传的 Word 文档中未检测到有效文字")
            return text
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"解析 Word 文档失败：{exc}") from exc
    if ext == ".pptx":
        try:
            from pptx import Presentation  # type: ignore[import-untyped]

            prs = Presentation(io.BytesIO(raw_bytes))
            slide_blocks: list[str] = []
            for idx, slide in enumerate(prs.slides, 1):
                lines: list[str] = []
                for shape in slide.shapes:
                    if getattr(shape, "has_text_frame", False) and shape.text_frame:
                        txt = (shape.text_frame.text or "").strip()
                        if txt:
                            lines.append(txt)
                    if getattr(shape, "has_table", False) and shape.table:
                        for row in shape.table.rows:
                            cells = [c.text.strip() for c in row.cells if c.text.strip()]
                            if cells:
                                lines.append(" | ".join(cells))
                if lines:
                    slide_blocks.append(f"## 第 {idx} 页\n\n" + "\n".join(lines))
            text = "\n\n".join(slide_blocks).strip()
            if not text:
                raise HTTPException(status_code=400, detail="上传的 PPTX 中未检测到可提取文字（可能为纯图片）")
            return text
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"解析 PPTX 失败：{exc}") from exc
    if ext == ".pdf":
        try:
            import pypdfium2 as pdfium  # type: ignore[import-untyped]

            doc = pdfium.PdfDocument(raw_bytes)
            pages_text: list[str] = []
            try:
                for idx in range(len(doc)):
                    page = doc[idx]
                    tp = page.get_textpage()
                    try:
                        txt = (tp.get_text_range() or "").strip()
                        if txt:
                            pages_text.append(f"## 第 {idx + 1} 页\n\n{txt}")
                    finally:
                        tp.close()
                        page.close()
            finally:
                doc.close()
            text = "\n\n".join(pages_text).strip()
            if not text:
                raise HTTPException(
                    status_code=400,
                    detail="该 PDF 为纯图片扫描版（未包含可提取文字），请先 OCR 或手动复制文字粘贴导入",
                )
            return text
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"解析 PDF 失败：{exc}") from exc
    raise HTTPException(status_code=400, detail=f"暂不支持的文件格式：{ext or '未知'}（支持 PPTX / PDF / Word / TXT / MD）")


def extract_syllabus_from_upload(filename: str, raw_bytes: bytes) -> str:
    """Extract plain text from uploaded syllabus documents."""
    return extract_text_from_document(filename, raw_bytes)


def import_external_material_session(
    course_dir: Path,
    *,
    filename: str = "",
    raw_bytes: bytes = b"",
    raw_text: str = "",
    title: str = "",
) -> dict[str, Any]:
    """Create a standalone study session from uploaded PPTX/PDF/Word/text so it enters compact review."""
    text = (raw_text or "").strip()
    if not text and raw_bytes:
        text = extract_text_from_document(filename, raw_bytes)
    text = _normalize_lf(text)
    if not text:
        raise HTTPException(status_code=400, detail="导入的资料内容为空，无法创建复习单元")

    stem = Path(filename).stem if filename else "外部复习资料"
    label = (title or stem or "外部复习资料").strip()
    safe_folder = re.sub(r'[\\/:*?"<>|]+', "_", label).strip(" .") or "外部复习资料"
    folder_name = f"资料_{safe_folder[:36]}"
    sess_dir = course_dir / folder_name
    seq = 2
    while sess_dir.exists():
        sess_dir = course_dir / f"{folder_name}_{seq}"
        seq += 1

    notes_dir = sess_dir / "notes"
    notes_dir.mkdir(parents=True, exist_ok=True)
    _write_lf_text(notes_dir / "notes.md", f"# {label}\n\n{text}")

    meta = {
        "course_name": course_dir.name,
        "primary_title": label,
        "time_slot": "外部导入资料",
        "source_type": "external_material",
        "source_filename": filename,
        "created_at": datetime.now().isoformat(timespec="seconds"),
    }
    _write_lf_text(sess_dir / "meta.json", json.dumps(meta, ensure_ascii=False, indent=2))
    return {
        "status": "imported",
        "session_dir": str(sess_dir),
        "folder_name": sess_dir.name,
        "label": label,
        "chars": len(text),
    }


def save_course_exam_progress(
    course_dir: Path,
    *,
    exam_date: str | None = None,
    session_folder: str | None = None,
    review_status: str | None = None,
) -> dict[str, Any]:
    """Persist manual exam date or per-session mastery state under <course>/_exam_prep/progress.json."""
    prog = _load_progress(course_dir)
    if exam_date is not None:
        cleaned_date = exam_date.strip()
        if cleaned_date and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", cleaned_date):
            raise HTTPException(status_code=400, detail="考试日期格式必须为 YYYY-MM-DD")
        prog["exam_date"] = cleaned_date
    if session_folder is not None and review_status is not None:
        if review_status not in _VALID_STATUS:
            raise HTTPException(status_code=400, detail=f"无效的复习状态：{review_status}")
        prog["session_status"][session_folder] = review_status

    _progress_file(course_dir).write_text(
        json.dumps(prog, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return {"status": "saved", **prog}


def _build_hub() -> UnifiedModelHub:
    cfg = ctx.config_mgr.load_global()
    return UnifiedModelHub(cfg.llm, ctx.secret_store.get_llm_api_key())


def generate_session_compact_note(
    session_dir: Path,
    *,
    density: str = "standard",
    custom_focus: str = "",
    subject_style: str = "auto",
    hub: UnifiedModelHub | None = None,
) -> dict[str, Any]:
    """Generate/regenerate notes/notes_compact.md from existing notes/notes.md without touching the original."""
    if density not in _VALID_DENSITY:
        density = "standard"
    notes_file = session_dir / "notes" / "notes.md"
    if not notes_file.exists():
        raise HTTPException(status_code=400, detail="当前课次尚未生成详尽笔记，请先在工作台或总览生成笔记")
    source_md = read_text_flexible(notes_file)
    if not source_md.strip():
        raise HTTPException(status_code=400, detail="当前课次原版笔记为空，无法浓缩")

    meta = load_json_or(session_dir / "meta.json", {})
    course_name = str(meta.get("course_name") or session_dir.parent.name)
    session_label = str(meta.get("primary_title") or session_dir.name)
    active_hub = hub or _build_hub()
    syllabus_text = _read_syllabus(session_dir.parent)
    try:
        result = active_hub.synthesize_compact_notes(
            course_name=course_name,
            session_label=session_label,
            notes_markdown=source_md,
            density=density,
            custom_focus=custom_focus,
            subject_style=subject_style,
            syllabus_text=syllabus_text,
        )
    except (RuntimeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    compact_md = _normalize_lf(result["markdown"])
    out_file = session_dir / "notes" / "notes_compact.md"
    _write_lf_text(out_file, compact_md)
    return {
        "status": "generated",
        "session_dir": str(session_dir),
        "compact_markdown": compact_md,
        "subject_style": result.get("subject_style", "auto"),
        "chars": result["effective_chars"],
        "source_chars": result["source_effective_chars"],
        "elapsed_sec": result["elapsed_sec"],
        "api_usage": result["api_usage"],
    }


def save_session_compact_note(session_dir: Path, content: str) -> dict[str, Any]:
    """Save user-edited compact notes to notes/notes_compact.md."""
    out_file = session_dir / "notes" / "notes_compact.md"
    clean = _normalize_lf(content or "")
    _write_lf_text(out_file, clean)
    return {"status": "saved", "chars": len(clean)}


def batch_generate_course_compact(
    course_dir: Path,
    *,
    density: str = "standard",
    overwrite: bool = False,
    subject_style: str = "auto",
    hub: UnifiedModelHub | None = None,
) -> dict[str, Any]:
    """Batch-distill all eligible sessions in a course with per-session error isolation."""
    if density not in _VALID_DENSITY:
        density = "standard"
    active_hub = hub or _build_hub()
    if not active_hub.is_ready:
        raise HTTPException(status_code=400, detail="请先在系统设置中配置大模型 API Key")

    targets: list[tuple[Path, str]] = []
    for sess_dir, meta in _iter_sorted_sessions(course_dir):
        notes_file = sess_dir / "notes" / "notes.md"
        compact_file = sess_dir / "notes" / "notes_compact.md"
        if not notes_file.exists() or notes_file.stat().st_size == 0:
            continue
        if not overwrite and compact_file.exists() and read_text_flexible(compact_file).strip():
            continue
        targets.append((sess_dir, str(meta.get("primary_title") or sess_dir.name)))

    if not targets:
        return {"status": "done", "total": 0, "succeeded": 0, "failed": [], "cancelled": False}

    succeeded = 0
    failed: list[dict[str, str]] = []
    cancelled = False
    cancel_ev = task_guard.begin("exam_compact", channel="exam_compact")

    try:
        for sess_dir, label in targets:
            try:
                check_cancelled(cancel_ev)
            except PipelineCancelledError:
                cancelled = True
                break
            try:
                generate_session_compact_note(
                    sess_dir,
                    density=density,
                    subject_style=subject_style,
                    hub=active_hub,
                )
                succeeded += 1
            except Exception as exc:
                failed.append({"session": label, "error": str(getattr(exc, "detail", exc))})
    finally:
        task_guard.finish(channel="exam_compact")

    return {
        "status": "cancelled" if cancelled else "done",
        "total": len(targets),
        "succeeded": succeeded,
        "failed": failed,
        "cancelled": cancelled,
    }


def generate_course_cheatsheet(
    course_dir: Path,
    *,
    hub: UnifiedModelHub | None = None,
) -> dict[str, Any]:
    """Synthesize a unified course-wide formula & comparison cheat sheet from all compact notes."""
    compact_sections: list[tuple[str, str]] = []
    for sess_dir, meta in _iter_sorted_sessions(course_dir):
        cfile = sess_dir / "notes" / "notes_compact.md"
        if cfile.exists():
            txt = read_text_flexible(cfile).strip()
            if txt:
                label = str(meta.get("primary_title") or sess_dir.name)
                compact_sections.append((label, txt))

    if not compact_sections:
        raise HTTPException(status_code=400, detail="请先至少生成 1 节浓缩笔记，再汇总全课速查表")

    active_hub = hub or _build_hub()
    syllabus_text = _read_syllabus(course_dir)
    import time as _time
    t0 = _time.perf_counter()
    try:
        cs_md = active_hub.synthesize_course_cheatsheet(
            course_name=course_dir.name,
            compact_sections=compact_sections,
            syllabus_text=syllabus_text,
        )
    except (RuntimeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    out = _cheatsheet_file(course_dir)
    _write_lf_text(out, _normalize_lf(cs_md))
    return {
        "status": "generated",
        "course_dir": str(course_dir),
        "cheatsheet_markdown": cs_md,
        "effective_chars": UnifiedModelHub.count_effective_chars(cs_md),
        "source_count": len(compact_sections),
        "elapsed_sec": round(_time.perf_counter() - t0, 2),
        "api_usage": active_hub.get_usage_summary(),
    }


def _normalize_lf(text: str) -> str:
    """Normalize line endings to LF so Windows write never emits doubled \\r\\r\\n blank lines."""
    norm = (text or "").replace("\r\n", "\n").replace("\r", "\n")
    return re.sub(r"\n{3,}", "\n\n", norm).strip()


def _write_lf_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="\n") as fh:
        fh.write(text)


def _prepare_bundle_chapters(course_dir: Path) -> list[tuple[str, str]]:
    """Collect cheatsheet and compact session notes with normalized headings and LF line endings."""
    chapters: list[tuple[str, str]] = []
    cs_file = course_dir / "_exam_prep" / "course_cheatsheet.md"
    if cs_file.exists():
        cs_txt = _normalize_lf(read_text_flexible(cs_file))
        if cs_txt:
            cs_body = re.sub(r"^#\s+[^\n]+\n+", "", cs_txt, count=1).strip()
            chapters.append(("全课公式与对比总表", cs_body or cs_txt))

    for sess_dir, meta in _iter_sorted_sessions(course_dir):
        cfile = sess_dir / "notes" / "notes_compact.md"
        if not cfile.exists():
            continue
        txt = _normalize_lf(read_text_flexible(cfile))
        if not txt:
            continue
        fallback = str(meta.get("primary_title") or sess_dir.name)
        m_h1 = re.match(r"^#\s+([^\n]+)", txt)
        title = m_h1.group(1).strip() if m_h1 else fallback
        body = re.sub(r"^#\s+[^\n]+\n+", "", txt, count=1).strip() if m_h1 else txt
        chapters.append((title, body or txt))
    return chapters


def _md_to_simple_html(md_text: str) -> str:
    """Convert normalized Markdown (tables, headings, lists, blockquotes, ==cloze==) to clean HTML."""
    import html as _html

    def _inline(s: str) -> str:
        esc = _html.escape(s)
        esc = re.sub(r"`([^`]+)`", r"<code>\1</code>", esc)
        esc = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", esc)
        esc = re.sub(r"==([^=]+)==", r'<mark class="cloze" onclick="this.classList.toggle(\'open\')">\1</mark>', esc)
        return esc

    lines = _normalize_lf(md_text).splitlines()
    out: list[str] = []
    i = 0
    in_fence = False
    fence_lang = ""
    fence_buf: list[str] = []

    while i < len(lines):
        raw = lines[i]
        s = raw.strip()
        if s.startswith("```"):
            if not in_fence:
                in_fence = True
                fence_lang = s[3:].strip().lower()
                fence_buf = []
            else:
                if fence_lang in {"mermaid", "echarts", "interactive", "3d", "threejs", "h5"}:
                    out.append(f'<div class="vis-note">[交互图表 ({_html.escape(fence_lang)}) 请在延河终端内查看]</div>')
                else:
                    code_esc = _html.escape("\n".join(fence_buf))
                    out.append(f"<pre><code>{code_esc}</code></pre>")
                in_fence = False
                fence_lang = ""
                fence_buf = []
            i += 1
            continue
        if in_fence:
            fence_buf.append(raw)
            i += 1
            continue

        if s.startswith("|") and s.count("|") >= 2:
            tbl_rows: list[list[str]] = []
            while i < len(lines) and lines[i].strip().startswith("|"):
                row_s = lines[i].strip()
                cells = [c.strip() for c in row_s.strip("|").split("|")]
                if not all(re.fullmatch(r":?-{2,}:?", c or "---") for c in cells):
                    tbl_rows.append(cells)
                i += 1
            if tbl_rows:
                cols = max(len(r) for r in tbl_rows)
                out.append('<div class="tbl-wrap"><table><thead><tr>')
                for ci in range(cols):
                    val = tbl_rows[0][ci] if ci < len(tbl_rows[0]) else ""
                    out.append(f"<th>{_inline(val)}</th>")
                out.append("</tr></thead><tbody>")
                for r in tbl_rows[1:]:
                    out.append("<tr>")
                    for ci in range(cols):
                        val = r[ci] if ci < len(r) else ""
                        out.append(f"<td>{_inline(val)}</td>")
                    out.append("</tr>")
                out.append("</tbody></table></div>")
            continue

        if not s:
            i += 1
            continue
        if s == "---":
            out.append("<hr/>")
        elif s.startswith("### "):
            out.append(f"<h4>{_inline(s[4:].strip())}</h4>")
        elif s.startswith("## "):
            out.append(f"<h3>{_inline(s[3:].strip())}</h3>")
        elif s.startswith("> "):
            body_q = re.sub(r"^>\s*(?:\[![A-Z]+\]\s*)?", "", s)
            out.append(f"<blockquote>{_inline(body_q)}</blockquote>")
        elif s.startswith(("- ", "* ")):
            items: list[str] = []
            while i < len(lines) and lines[i].strip().startswith(("- ", "* ")):
                items.append(f"<li>{_inline(lines[i].strip()[2:].strip())}</li>")
                i += 1
            out.append("<ul>" + "".join(items) + "</ul>")
            continue
        elif re.match(r"^\d+\.\s+", s):
            items = []
            while i < len(lines) and re.match(r"^\d+\.\s+", lines[i].strip()):
                ol_txt = re.sub(r"^\d+\.\s+", "", lines[i].strip())
                items.append(f"<li>{_inline(ol_txt)}</li>")
                i += 1
            out.append("<ol>" + "".join(items) + "</ol>")
            continue
        else:
            out.append(f"<p>{_inline(s)}</p>")
        i += 1

    return "\n".join(out)


def _render_bundle_html(course_name: str, chapters: list[tuple[str, str]]) -> str:
    import html as _html

    nav_items: list[str] = []
    sec_blocks: list[str] = []
    for idx, (title, body) in enumerate(chapters, 1):
        cid = f"chap_{idx}"
        esc_title = _html.escape(title)
        nav_items.append(f'<a href="#{cid}" class="nav-item">{idx}. {esc_title}</a>')
        sec_blocks.append(
            f'<section id="{cid}" class="chapter">'
            f'<h2 class="chap-title">{idx}. {esc_title}</h2>'
            f'{_md_to_simple_html(body)}'
            f"</section>"
        )

    esc_course = _html.escape(course_name)
    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>{esc_course} · 期末冲刺总讲义</title>
<style>
:root {{ --bg:#f8fafc; --fg:#0f172a; --card:#ffffff; --line:#cbd5e1; --accent:#0284c7; --muted:#475569; }}
body.dark {{ --bg:#0b1120; --fg:#e2e8f0; --card:#111827; --line:#334155; --accent:#38bdf8; --muted:#94a3b8; }}
* {{ box-sizing:border-box; }}
body {{ margin:0; font-family:"Microsoft YaHei","PingFang SC",sans-serif; background:var(--bg); color:var(--fg); line-height:1.7; }}
.layout {{ display:flex; min-height:100vh; }}
aside {{ width:270px; flex-shrink:0; border-right:1px solid var(--line); background:var(--card); padding:18px 14px; position:sticky; top:0; height:100vh; overflow-y:auto; }}
aside h1 {{ font-size:15px; margin:0 0 12px; color:var(--accent); }}
.toolbar {{ display:flex; gap:6px; margin-bottom:12px; flex-wrap:wrap; }}
.toolbar button {{ border:1px solid var(--line); background:var(--bg); color:var(--fg); padding:4px 8px; font-size:12px; cursor:pointer; }}
.nav-item {{ display:block; padding:6px 8px; font-size:13px; color:var(--fg); text-decoration:none; border-left:2px solid transparent; }}
.nav-item:hover {{ border-left-color:var(--accent); color:var(--accent); }}
main {{ flex:1; max-width:960px; margin:0 auto; padding:28px 36px; }}
.chapter {{ background:var(--card); border:1px solid var(--line); padding:24px 28px; margin-bottom:24px; }}
.chap-title {{ margin:0 0 14px; padding-bottom:8px; border-bottom:2px solid var(--accent); font-size:20px; }}
h3 {{ margin:18px 0 8px; font-size:16px; color:var(--accent); }}
h4 {{ margin:14px 0 6px; font-size:14.5px; }}
.tbl-wrap {{ overflow-x:auto; margin:12px 0; }}
table {{ width:100%; border-collapse:collapse; font-size:13.5px; }}
th, td {{ border:1px solid var(--line); padding:7px 10px; text-align:left; vertical-align:top; }}
th {{ background:rgba(2,132,199,0.08); }}
blockquote {{ margin:10px 0; padding:8px 12px; border-left:3px solid var(--accent); background:rgba(2,132,199,0.06); }}
pre {{ padding:10px 12px; background:rgba(15,23,42,0.06); overflow-x:auto; font-size:12.5px; }}
code {{ font-family:Consolas,monospace; font-size:0.92em; padding:1px 4px; background:rgba(148,163,184,0.18); }}
mark.cloze {{ background:rgba(2,132,199,0.16); color:inherit; padding:0 4px; cursor:pointer; border-bottom:1px dashed var(--accent); }}
body.cloze-hide mark.cloze:not(.open) {{ color:transparent; background:var(--accent); opacity:0.28; }}
.vis-note {{ font-size:12px; color:var(--muted); border:1px dashed var(--line); padding:8px 10px; margin:8px 0; }}
@media print {{ aside {{ display:none; }} main {{ max-width:none; padding:0; }} .chapter {{ border:none; padding:0; break-after:page; }} }}
</style>
</head>
<body>
<div class="layout">
  <aside>
    <h1>{esc_course} · 总讲义</h1>
    <div class="toolbar">
      <button onclick="document.body.classList.toggle('dark')">切换日夜</button>
      <button onclick="document.body.classList.toggle('cloze-hide')">背诵挖空</button>
      <button onclick="window.print()">打印 PDF</button>
    </div>
    {"".join(nav_items)}
  </aside>
  <main>
    {"".join(sec_blocks)}
  </main>
</div>
</body>
</html>"""


def export_course_compact_bundle(course_dir: Path, fmt: str = "md") -> dict[str, Any]:
    """Bundle all compact session notes (and cheatsheet if available) into md, docx, or html."""
    chapters = _prepare_bundle_chapters(course_dir)
    if not chapters:
        raise HTTPException(status_code=400, detail="当前课程暂无可导出的浓缩笔记")

    fmt_clean = (fmt or "md").strip().lower()
    if fmt_clean not in {"md", "docx", "html"}:
        fmt_clean = "md"

    toc_lines = ["## 目录导航"] + [f"- {idx}. {title}" for idx, (title, _) in enumerate(chapters, 1)]
    parts: list[str] = [
        f"# {course_dir.name} · 期末冲刺总讲义",
        "\n".join(toc_lines),
        "---",
    ]
    for idx, (title, body) in enumerate(chapters, 1):
        parts.append(f"## 第 {idx} 章 · {title}\n\n{body}")
        parts.append("---")

    merged_md = _normalize_lf("\n\n".join(parts))
    md_path = _prep_dir(course_dir) / f"{course_dir.name}_期末冲刺总讲义.md"
    _write_lf_text(md_path, merged_md)

    out_path = md_path
    if fmt_clean == "docx":
        from yanhe_engine.pipeline.exporter import export_notes_docx

        docx_path = _prep_dir(course_dir) / f"{course_dir.name}_期末冲刺总讲义.docx"
        out_path = export_notes_docx(md_path, docx_path)
    elif fmt_clean == "html":
        html_path = _prep_dir(course_dir) / f"{course_dir.name}_期末冲刺总讲义.html"
        _write_lf_text(html_path, _render_bundle_html(course_dir.name, chapters))
        out_path = html_path

    return {
        "status": "exported",
        "format": fmt_clean,
        "path": str(out_path),
        "count": len(chapters),
        "markdown": merged_md,
    }


def export_session_compact_note(session_dir: Path, fmt: str = "docx") -> dict[str, Any]:
    """Export a single session's compact note to DOCX or normalized Markdown."""
    cfile = session_dir / "notes" / "notes_compact.md"
    if not cfile.exists():
        raise HTTPException(status_code=400, detail="当前课次尚未生成精编笔记")
    clean_md = _normalize_lf(read_text_flexible(cfile))
    if not clean_md:
        raise HTTPException(status_code=400, detail="当前课次精编笔记内容为空")

    fmt_clean = (fmt or "docx").strip().lower()
    export_dir = session_dir / "exports"
    export_dir.mkdir(parents=True, exist_ok=True)
    safe_name = re.sub(r'[\\/:*?"<>|]+', "_", session_dir.name).strip() or "session"

    if fmt_clean == "md":
        out_md = export_dir / f"{safe_name}_考前精编.md"
        _write_lf_text(out_md, clean_md)
        return {"status": "exported", "format": "md", "path": str(out_md)}

    from yanhe_engine.pipeline.exporter import export_notes_docx

    tmp_md = export_dir / f"._{safe_name}_compact_tmp.md"
    _write_lf_text(tmp_md, clean_md)
    try:
        out_docx = export_dir / f"{safe_name}_考前精编.docx"
        export_notes_docx(tmp_md, out_docx)
    finally:
        tmp_md.unlink(missing_ok=True)
    return {"status": "exported", "format": "docx", "path": str(out_docx)}
