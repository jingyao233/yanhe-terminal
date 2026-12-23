"""Multi-format exporter for slides (.pdf / .pptx) and notes/transcript (.md / .docx / .txt / .srt)."""

from __future__ import annotations

import json
import re
import shutil
from pathlib import Path
from typing import Any, Literal

from yanhe_engine.kernel.jsonio import load_json, load_json_or, read_text_flexible

from yanhe_engine.kernel.storage import build_export_stem

ExportFormat = Literal["pdf", "pptx", "docx", "md", "txt", "srt"]


def _sec_to_srt_ts(sec: float) -> str:
    ms_total = max(0, int(round(sec * 1000)))
    h, rem = divmod(ms_total, 3600_000)
    m, rem = divmod(rem, 60_000)
    s, ms = divmod(rem, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def _ordered_slide_export_entries(slides_dir: Path) -> list[dict[str, Any]]:
    """Return ordered slide images interleaved with captured video/animation thumbnails."""
    idx_file = slides_dir / "slides_index.json"
    if not idx_file.exists():
        return [{"path": p, "notes": ""} for p in sorted(slides_dir.glob("slide_*.png"))]
    data = load_json_or(idx_file, {})
    if not isinstance(data, dict) or not data:
        return [{"path": p, "notes": ""} for p in sorted(slides_dir.glob("slide_*.png"))]
    slides_meta = data.get("slides", [])
    video_clips = data.get("video_clips", [])

    entries: list[dict[str, Any]] = []
    clips_by_after: dict[str | None, list[dict[str, Any]]] = {}
    for cl in video_clips:
        thumb_name = str(cl.get("thumb", "")).strip()
        if not thumb_name:
            continue
        thumb_path = slides_dir / thumb_name
        if thumb_path.exists():
            clips_by_after.setdefault(cl.get("after_slide_id"), []).append(
                {
                    "path": thumb_path,
                    "notes": f"课堂演示视频/动画截图 ({cl.get('clip_id', '')})",
                }
            )

    for lead in clips_by_after.get(None, []):
        entries.append(lead)

    for sl in slides_meta:
        img_name = str(sl.get("image", "")).strip()
        if not img_name:
            continue
        img_path = slides_dir / img_name
        if img_path.exists():
            entries.append({"path": img_path, "notes": str(sl.get("ocr_text", ""))})
        for cl_entry in clips_by_after.get(sl.get("slide_id"), []):
            entries.append(cl_entry)

    if not entries:
        return [{"path": p, "notes": ""} for p in sorted(slides_dir.glob("slide_*.png"))]
    return entries


def export_slides_pptx(slides_dir: Path, out_pptx: Path) -> Path:
    """Build a widescreen .pptx from extracted slide PNGs (including video/animation thumbs) with speaker notes."""
    from pptx import Presentation
    from pptx.util import Inches

    entries = _ordered_slide_export_entries(slides_dir)
    if not entries:
        raise RuntimeError("当前课次暂无可导出的 PPT 图片")
    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)
    blank_layout = prs.slide_layouts[6]

    for item in entries:
        slide = prs.slides.add_slide(blank_layout)
        slide.shapes.add_picture(
            str(item["path"]), Inches(0), Inches(0), width=prs.slide_width, height=prs.slide_height
        )
        if item.get("notes"):
            notes_slide = slide.notes_slide
            notes_slide.notes_text_frame.text = str(item["notes"])

    out_pptx.parent.mkdir(parents=True, exist_ok=True)
    prs.save(str(out_pptx))
    return out_pptx


def encode_images_to_compact_pdf(
    items: list[Any],
    *,
    max_width: int = 1920,
    quality: int = 85,
) -> bytes:
    """Encode PIL images or image file paths into a compact PDF via in-memory 4:2:2 JPEG + img2pdf."""
    import io
    import img2pdf  # type: ignore
    from PIL import Image

    jpeg_streams: list[bytes] = []
    for item in items:
        opened_here = not isinstance(item, Image.Image)
        im = Image.open(item) if opened_here else item
        try:
            rgb = im.convert("RGB") if im.mode != "RGB" else im
            if max_width > 0 and rgb.width > max_width:
                new_h = max(1, int(round(rgb.height * (max_width / rgb.width))))
                rgb = rgb.resize((max_width, new_h), Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            rgb.save(buf, format="JPEG", quality=quality, subsampling=1, optimize=True)
            jpeg_streams.append(buf.getvalue())
        finally:
            if opened_here:
                im.close()
    return img2pdf.convert(jpeg_streams)


def export_slides_pdf(slides_dir: Path, out_pdf: Path) -> Path:
    entries = _ordered_slide_export_entries(slides_dir)
    images = [item["path"] for item in entries]
    if not images:
        raise RuntimeError("当前课次暂无可导出的 PPT 图片")
    out_pdf.parent.mkdir(parents=True, exist_ok=True)
    out_pdf.write_bytes(encode_images_to_compact_pdf(images))
    return out_pdf


def _apply_docx_fonts(style_or_run: Any, *, font_name: str = "Microsoft YaHei", size_pt: float | None = None, bold: bool | None = None) -> None:
    """Lock both Western and EastAsia fonts on a Word style or Run so Microsoft Word never mixes fonts."""
    from docx.oxml.ns import qn
    from docx.shared import Pt

    font = style_or_run.font
    font.name = font_name
    if size_pt is not None:
        font.size = Pt(size_pt)
    if bold is not None:
        font.bold = bold
    rpr = style_or_run._element.get_or_add_rPr()
    rfonts = rpr.find(qn("w:rFonts"))
    if rfonts is None:
        from docx.oxml import OxmlElement

        rfonts = OxmlElement("w:rFonts")
        rpr.insert(0, rfonts)
    rfonts.set(qn("w:ascii"), font_name)
    rfonts.set(qn("w:hAnsi"), font_name)
    rfonts.set(qn("w:eastAsia"), font_name)
    rfonts.set(qn("w:cs"), font_name)


_LATEX_SYMBOLS: dict[str, str] = {
    r"\Rightarrow": "⇒",
    r"\Leftarrow": "⇐",
    r"\Leftrightarrow": "⇔",
    r"\rightarrow": "→",
    r"\leftarrow": "←",
    r"\leftrightarrow": "↔",
    r"\to": "→",
    r"\mapsto": "↦",
    r"\leq": "≤",
    r"\le": "≤",
    r"\geq": "≥",
    r"\ge": "≥",
    r"\neq": "≠",
    r"\ne": "≠",
    r"\approx": "≈",
    r"\equiv": "≡",
    r"\sim": "∼",
    r"\propto": "∝",
    r"\times": "×",
    r"\cdot": "·",
    r"\div": "÷",
    r"\pm": "±",
    r"\mp": "∓",
    r"\infty": "∞",
    r"\partial": "∂",
    r"\nabla": "∇",
    r"\sum": "∑",
    r"\prod": "∏",
    r"\int": "∫",
    r"\oint": "∮",
    r"\notin": "∉",
    r"\in": "∈",
    r"\subseteq": "⊆",
    r"\subset": "⊂",
    r"\supseteq": "⊇",
    r"\supset": "⊃",
    r"\cup": "∪",
    r"\cap": "∩",
    r"\emptyset": "∅",
    r"\forall": "∀",
    r"\exists": "∃",
    r"\neg": "¬",
    r"\land": "∧",
    r"\lor": "∨",
    r"\mid": "|",
    r"\dots": "…",
    r"\cdots": "⋯",
    r"\ldots": "…",
    r"\alpha": "α",
    r"\beta": "β",
    r"\gamma": "γ",
    r"\delta": "δ",
    r"\epsilon": "ε",
    r"\varepsilon": "ε",
    r"\zeta": "ζ",
    r"\eta": "η",
    r"\theta": "θ",
    r"\iota": "ι",
    r"\kappa": "κ",
    r"\lambda": "λ",
    r"\mu": "μ",
    r"\nu": "ν",
    r"\xi": "ξ",
    r"\pi": "π",
    r"\rho": "ρ",
    r"\sigma": "σ",
    r"\tau": "τ",
    r"\phi": "φ",
    r"\varphi": "φ",
    r"\chi": "χ",
    r"\psi": "ψ",
    r"\omega": "ω",
    r"\Gamma": "Γ",
    r"\Delta": "Δ",
    r"\Theta": "Θ",
    r"\Lambda": "Λ",
    r"\Sigma": "Σ",
    r"\Phi": "Φ",
    r"\Omega": "Ω",
}


def _latex_to_readable_tokens(expr: str) -> list[tuple[str, str]]:
    """Convert a LaTeX math string into (text, style) tokens where style is 'normal' | 'sup' | 'sub'."""
    s = (expr or "").strip()
    if not s:
        return []
    # Expand common structural commands
    for _ in range(3):
        s = re.sub(
            r"\\(?:d|t)?frac\{([^{}]+)\}\{([^{}]+)\}",
            lambda m: f"{m.group(1).strip()}/{m.group(2).strip()}"
            if len(m.group(1).strip()) <= 4 and len(m.group(2).strip()) <= 4
            else f"({m.group(1).strip()})/({m.group(2).strip()})",
            s,
        )
        s = re.sub(r"\\sqrt\{([^{}]+)\}", r"√(\1)", s)
        s = re.sub(r"\\(?:text|mathrm|mathbf|mathit|mathbb|mathcal|boldsymbol|hat|bar|tilde|vec)\{([^{}]+)\}", r"\1", s)
    s = re.sub(r"\\(?:left|right|big|Big|quad|qquad|,|;|!)\b", "", s)
    s = s.replace(r"\{", "{").replace(r"\}", "}")
    # Longest command names first so \leq matches before \le
    for cmd in sorted(_LATEX_SYMBOLS, key=len, reverse=True):
        s = re.sub(re.escape(cmd) + r"(?![A-Za-z])", _LATEX_SYMBOLS[cmd], s)
    s = re.sub(r"\s{2,}", " ", s).strip()

    tokens: list[tuple[str, str]] = []
    i = 0
    buf: list[str] = []
    while i < len(s):
        ch = s[i]
        if ch in ("^", "_") and i + 1 < len(s):
            if buf:
                tokens.append(("".join(buf), "normal"))
                buf = []
            style = "sup" if ch == "^" else "sub"
            if s[i + 1] == "{":
                end = s.find("}", i + 2)
                if end != -1:
                    tokens.append((s[i + 2 : end], style))
                    i = end + 1
                    continue
            tokens.append((s[i + 1], style))
            i += 2
            continue
        buf.append(ch)
        i += 1
    if buf:
        tokens.append(("".join(buf), "normal"))
    return tokens


def _append_math_runs(para: Any, latex_expr: str, *, base_size: float = 10.5, font_name: str = "Microsoft YaHei") -> None:
    for txt, style in _latex_to_readable_tokens(latex_expr):
        if not txt:
            continue
        run = para.add_run(txt)
        _apply_docx_fonts(run, font_name=font_name, size_pt=base_size, bold=False)
        run.font.italic = True
        if style == "sup":
            run.font.superscript = True
        elif style == "sub":
            run.font.subscript = True


def _add_formatted_runs(
    para: Any,
    text: str,
    *,
    base_size: float = 10.5,
    font_name: str = "Microsoft YaHei",
    force_bold: bool = False,
    color_rgb: Any = None,
) -> None:
    """Render **bold**, ==highlight==, `code`, and inline/display LaTeX cleanly with locked Word fonts."""
    from docx.shared import RGBColor

    # Protect escaped \* inside prose/bold like **A\* 算法**
    safe_text = (text or "").replace("\\*", "\x00AST\x00")
    parts = re.split(
        r"(\$\$[\s\S]+?\$\$|\$[^$\n]+\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\*\*[^*\n]+\*\*|==[^=\n]+==|`[^`\n]+`)",
        safe_text,
    )
    for part in parts:
        if not part:
            continue
        if (part.startswith("$$") and part.endswith("$$") and len(part) > 4) or (
            part.startswith("\\[") and part.endswith("\\]") and len(part) > 4
        ):
            _append_math_runs(para, part[2:-2].replace("\x00AST\x00", "*"), base_size=base_size, font_name=font_name)
        elif (part.startswith("$") and part.endswith("$") and len(part) > 2) or (
            part.startswith("\\(") and part.endswith("\\)") and len(part) > 4
        ):
            inner = part[1:-1] if part.startswith("$") else part[2:-2]
            _append_math_runs(para, inner.replace("\x00AST\x00", "*"), base_size=base_size, font_name=font_name)
        elif part.startswith("**") and part.endswith("**") and len(part) > 4:
            inner = part[2:-2].replace("\x00AST\x00", "*")
            if "$" in inner or "\\(" in inner:
                _add_formatted_runs(para, inner, base_size=base_size, font_name=font_name, force_bold=True, color_rgb=color_rgb)
            else:
                run = para.add_run(inner)
                _apply_docx_fonts(run, font_name=font_name, size_pt=base_size, bold=True)
                if color_rgb is not None:
                    run.font.color.rgb = color_rgb
        elif part.startswith("==") and part.endswith("==") and len(part) > 4:
            inner = part[2:-2].replace("\x00AST\x00", "*")
            hl_color = RGBColor(0x0F, 0x4C, 0x81)
            if "$" in inner or "\\(" in inner:
                _add_formatted_runs(para, inner, base_size=base_size, font_name=font_name, force_bold=True, color_rgb=hl_color)
            else:
                run = para.add_run(inner)
                _apply_docx_fonts(run, font_name=font_name, size_pt=base_size, bold=True)
                run.font.color.rgb = hl_color
        elif part.startswith("`") and part.endswith("`") and len(part) > 2:
            run = para.add_run(part[1:-1].replace("\x00AST\x00", "*"))
            _apply_docx_fonts(run, font_name=font_name, size_pt=max(9.0, base_size - 0.5), bold=force_bold)
        else:
            run = para.add_run(part.replace("\x00AST\x00", "*"))
            _apply_docx_fonts(run, font_name=font_name, size_pt=base_size, bold=force_bold)
            if color_rgb is not None:
                run.font.color.rgb = color_rgb


def export_notes_docx(notes_md_path: Path, out_docx: Path) -> Path:
    from docx import Document
    from docx.shared import Pt, RGBColor

    if not notes_md_path.exists():
        raise RuntimeError(f"待导出的 Markdown 文件不存在: {notes_md_path.name}")
    doc = Document()

    normal_style = doc.styles["Normal"]
    _apply_docx_fonts(normal_style, font_name="Microsoft YaHei", size_pt=10.5, bold=False)
    normal_style.paragraph_format.line_spacing = 1.35
    normal_style.paragraph_format.space_after = Pt(4)

    for lvl, sz in ((1, 16.0), (2, 13.0), (3, 11.5)):
        st = doc.styles[f"Heading {lvl}"]
        _apply_docx_fonts(st, font_name="Microsoft YaHei", size_pt=sz, bold=True)
        st.font.color.rgb = RGBColor(0x1E, 0x29, 0x3B)
        st.paragraph_format.space_before = Pt(10 if lvl == 1 else 7)
        st.paragraph_format.space_after = Pt(4)

    if "List Bullet" in doc.styles:
        _apply_docx_fonts(doc.styles["List Bullet"], font_name="Microsoft YaHei", size_pt=10.5, bold=False)

    lines = read_text_flexible(notes_md_path).splitlines()
    in_fence = False
    fence_lang = ""
    table_buf: list[list[str]] = []

    def _flush_table() -> None:
        nonlocal table_buf
        if not table_buf:
            return
        cols = max(len(r) for r in table_buf)
        tbl = doc.add_table(rows=len(table_buf), cols=cols)
        tbl.style = "Table Grid"
        for r_idx, row in enumerate(table_buf):
            for c_idx in range(cols):
                cell_text = row[c_idx] if c_idx < len(row) else ""
                p = tbl.cell(r_idx, c_idx).paragraphs[0]
                p.text = ""
                _add_formatted_runs(p, cell_text, base_size=9.5)
                if r_idx == 0:
                    for r in p.runs:
                        r.font.bold = True
        table_buf = []

    for raw_line in lines:
        s = raw_line.strip()
        if s.startswith("```"):
            _flush_table()
            if not in_fence:
                in_fence = True
                fence_lang = s[3:].strip().lower()
            else:
                if fence_lang in {"mermaid", "echarts", "interactive", "3d", "threejs", "h5"}:
                    p = doc.add_paragraph()
                    run = p.add_run(f"[可视化图表 ({fence_lang}) 请在软件内交互查看]")
                    _apply_docx_fonts(run, font_name="Microsoft YaHei", size_pt=9.5, bold=False)
                in_fence = False
                fence_lang = ""
            continue
        if in_fence:
            if fence_lang not in {"mermaid", "echarts", "interactive", "3d", "threejs", "h5"}:
                p = doc.add_paragraph()
                run = p.add_run(raw_line)
                _apply_docx_fonts(run, font_name="Microsoft YaHei", size_pt=9.5, bold=False)
            continue

        if s.startswith("|") and s.endswith("|"):
            cells = [c.strip() for c in s.strip("|").split("|")]
            if all(re.fullmatch(r":?-{2,}:?", c or "---") for c in cells):
                continue
            table_buf.append(cells)
            continue
        _flush_table()

        if not s or s == "---" or s.startswith("<!--"):
            continue
        if s.startswith("# "):
            h = doc.add_heading("", level=1)
            r = h.add_run(s[2:].strip())
            _apply_docx_fonts(r, font_name="Microsoft YaHei", size_pt=16.0, bold=True)
        elif s.startswith("## "):
            h = doc.add_heading("", level=2)
            r = h.add_run(s[3:].strip())
            _apply_docx_fonts(r, font_name="Microsoft YaHei", size_pt=13.0, bold=True)
        elif s.startswith("### "):
            h = doc.add_heading("", level=3)
            r = h.add_run(s[4:].strip())
            _apply_docx_fonts(r, font_name="Microsoft YaHei", size_pt=11.5, bold=True)
        elif re.match(r"^#{4,6}\s+", s):
            heading_txt = re.sub(r"^#{4,6}\s+", "", s).strip()
            p = doc.add_paragraph()
            p.paragraph_format.space_before = Pt(5)
            _add_formatted_runs(p, f"**{heading_txt}**", base_size=11.0)
        elif s.startswith(("- ", "* ")):
            p = doc.add_paragraph(style="List Bullet")
            _add_formatted_runs(p, s[2:].strip(), base_size=10.5)
        elif re.match(r"^\d+\.\s+", s):
            p = doc.add_paragraph()
            _add_formatted_runs(p, s, base_size=10.5)
        elif s.startswith("> "):
            p = doc.add_paragraph()
            clean_q = re.sub(r"^>\s*(?:\[![A-Z]+\]\s*)?", "", s)
            _add_formatted_runs(p, clean_q, base_size=10.0)
        elif (s.startswith("$$") and s.endswith("$$") and len(s) > 4) or (
            s.startswith("\\[") and s.endswith("\\]") and len(s) > 4
        ):
            from docx.enum.text import WD_ALIGN_PARAGRAPH

            p = doc.add_paragraph()
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            _append_math_runs(p, s[2:-2], base_size=10.5)
        else:
            p = doc.add_paragraph()
            _add_formatted_runs(p, s, base_size=10.5)

    _flush_table()
    out_docx.parent.mkdir(parents=True, exist_ok=True)
    doc.save(str(out_docx))
    return out_docx


def export_transcript_srt(transcript_json: Path, out_srt: Path) -> Path:
    if not transcript_json.exists():
        raise RuntimeError("当前课次暂无逐字稿 JSON 可导出 SRT")
    segs: list[dict[str, Any]] = load_json(transcript_json)
    lines: list[str] = []
    for idx, seg in enumerate(segs, start=1):
        start_s = float(seg.get("start", seg.get("start_sec", 0.0)))
        end_s = float(seg.get("end", seg.get("end_sec", start_s + 2.0)))
        txt = str(seg.get("text", "")).strip()
        if not txt:
            continue
        lines.extend([str(idx), f"{_sec_to_srt_ts(start_s)} --> {_sec_to_srt_ts(end_s)}", txt, ""])
    out_srt.parent.mkdir(parents=True, exist_ok=True)
    out_srt.write_text("\n".join(lines), encoding="utf-8")
    return out_srt


def export_session_artifact(session_dir: Path, fmt: ExportFormat) -> Path:
    slides_dir = session_dir / "slides"
    notes_dir = session_dir / "notes"
    transcript_dir = session_dir / "transcript"
    exports_dir = session_dir / "exports"
    exports_dir.mkdir(parents=True, exist_ok=True)
    stem = build_export_stem(session_dir)

    if fmt == "pdf":
        return export_slides_pdf(slides_dir, exports_dir / f"{stem}_课件.pdf")
    if fmt == "pptx":
        return export_slides_pptx(slides_dir, exports_dir / f"{stem}_课件.pptx")
    if fmt == "docx":
        return export_notes_docx(notes_dir / "notes.md", exports_dir / f"{stem}_笔记.docx")
    if fmt == "md":
        md = notes_dir / "notes.md"
        if not md.exists():
            raise RuntimeError("当前课次暂无 notes.md")
        out_md = exports_dir / f"{stem}_笔记.md"
        shutil.copy2(md, out_md)
        return out_md
    if fmt == "txt":
        txt = transcript_dir / "transcript_cleaned.txt"
        if not txt.exists():
            raise RuntimeError("当前课次暂无 transcript_cleaned.txt")
        out_txt = exports_dir / f"{stem}_逐字稿.txt"
        shutil.copy2(txt, out_txt)
        return out_txt
    if fmt == "srt":
        return export_transcript_srt(
            transcript_dir / "transcript_cleaned.json",
            exports_dir / f"{stem}_字幕.srt",
        )
    raise ValueError(f"Unsupported export format: {fmt}")
