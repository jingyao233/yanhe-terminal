"""Multi-format exporter for slides (.pdf / .pptx) and notes/transcript (.md / .docx / .txt / .srt)."""

from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Any, Literal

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
    try:
        data = json.loads(idx_file.read_text(encoding="utf-8"))
        slides_meta = data.get("slides", [])
        video_clips = data.get("video_clips", [])
    except Exception:
        return [{"path": p, "notes": ""} for p in sorted(slides_dir.glob("slide_*.png"))]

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


def export_notes_docx(notes_md_path: Path, out_docx: Path) -> Path:
    from docx import Document

    if not notes_md_path.exists():
        raise RuntimeError("当前课次暂无 notes.md 可导出")
    doc = Document()
    for line in notes_md_path.read_text(encoding="utf-8").splitlines():
        s = line.strip()
        if s.startswith("# "):
            doc.add_heading(s[2:].strip(), level=1)
        elif s.startswith("## "):
            doc.add_heading(s[3:].strip(), level=2)
        elif s.startswith("### "):
            doc.add_heading(s[4:].strip(), level=3)
        elif s.startswith("- "):
            doc.add_paragraph(s[2:].strip(), style="List Bullet")
        elif s:
            doc.add_paragraph(s)
    out_docx.parent.mkdir(parents=True, exist_ok=True)
    doc.save(str(out_docx))
    return out_docx


def export_transcript_srt(transcript_json: Path, out_srt: Path) -> Path:
    if not transcript_json.exists():
        raise RuntimeError("当前课次暂无逐字稿 JSON 可导出 SRT")
    segs: list[dict[str, Any]] = json.loads(transcript_json.read_text(encoding="utf-8"))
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
