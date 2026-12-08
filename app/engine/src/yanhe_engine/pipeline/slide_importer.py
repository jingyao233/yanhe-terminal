"""Manual PPT/PDF/image slide importer for Workbench & Local pipeline pass-through."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any, Callable, Literal

import cv2
import imagehash
import numpy as np
from PIL import Image

from yanhe_engine.kernel.storage import SessionPaths
from yanhe_engine.pipeline.exporter import export_slides_pdf
from yanhe_engine.pipeline.ppt_filter import filter_clean_hotwords


def _default_ocr_fn(prefer_gpu: bool) -> Callable[[Image.Image], str]:
    from yanhe_engine.pipeline.slide_extractor import get_ocr_engine

    engine = get_ocr_engine(use_gpu=prefer_gpu)

    def _run(pil_img: Image.Image) -> str:
        bgr = cv2.cvtColor(np.array(pil_img.convert("RGB")), cv2.COLOR_RGB2BGR)
        return engine.extract_text(bgr).strip()

    return _run


def _fit_slide_image(pil_img: Image.Image, max_width: int = 1600) -> Image.Image:
    rgb = pil_img.convert("RGB") if pil_img.mode != "RGB" else pil_img
    if rgb.width > max_width:
        new_h = max(2, int(round(rgb.height * (max_width / rgb.width))))
        rgb = rgb.resize((max_width, new_h), Image.Resampling.LANCZOS)
    return rgb


def _extract_pdf_pages(
    pdf_path: Path,
    ocr_fn: Callable[[Image.Image], str],
) -> list[tuple[Image.Image, str]]:
    import pypdfium2 as pdfium  # type: ignore

    pages_out: list[tuple[Image.Image, str]] = []
    pdf = pdfium.PdfDocument(str(pdf_path))
    try:
        for page in pdf:
            bitmap = page.render(scale=2.0)
            pil_img = _fit_slide_image(bitmap.to_pil())
            native_text = ""
            try:
                tp = page.get_textpage()
                try:
                    native_text = (tp.get_text_bounded() or "").strip()
                finally:
                    tp.close()
            except Exception:
                native_text = ""

            if len(re.sub(r"\s+", "", native_text)) < 6:
                try:
                    ocr_text = ocr_fn(pil_img)
                    if ocr_text:
                        native_text = ocr_text
                except Exception:
                    pass
            pages_out.append((pil_img, native_text))
    finally:
        pdf.close()
    return pages_out


def _read_pptx_texts(pptx_path: Path) -> list[str]:
    try:
        from pptx import Presentation

        prs = Presentation(str(pptx_path))
        texts: list[str] = []
        for slide in prs.slides:
            parts: list[str] = []
            for shape in slide.shapes:
                if getattr(shape, "has_text_frame", False) and shape.text_frame:
                    t = shape.text_frame.text.strip()
                    if t:
                        parts.append(t)
                if getattr(shape, "has_table", False) and shape.table:
                    for row in shape.table.rows:
                        row_txt = " | ".join(c.text.strip() for c in row.cells if c.text.strip())
                        if row_txt:
                            parts.append(row_txt)
            if getattr(slide, "has_notes_slide", False) and slide.notes_slide and slide.notes_slide.notes_text_frame:
                note = slide.notes_slide.notes_text_frame.text.strip()
                if note:
                    parts.append(note)
            texts.append("\n".join(parts))
        return texts
    except Exception:
        return []


def _export_pptx_via_powerpoint_com(pptx_path: Path, out_dir: Path) -> list[Path]:
    """Use locally installed Microsoft PowerPoint on Windows to export slides cleanly to PNG."""
    ps_script = (
        "$ErrorActionPreference = 'Stop';"
        f"$src = '{str(pptx_path.resolve()).replace(chr(39), chr(39)*2)}';"
        f"$dst = '{str(out_dir.resolve()).replace(chr(39), chr(39)*2)}';"
        "$app = New-Object -ComObject PowerPoint.Application;"
        "try {"
        "$pres = $app.Presentations.Open($src, $true, $false, $false);"
        "try { $pres.Export($dst, 'PNG', 1440, 810) } finally { $pres.Close() }"
        "} finally { $app.Quit() }"
    )
    proc = subprocess.run(
        ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_script],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        timeout=120,
    )
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or "PowerPoint 导出失败")
    pngs = list(out_dir.glob("*.png")) + list(out_dir.glob("*.PNG"))
    pngs.sort(key=lambda p: [int(x) if x.isdigit() else x for x in re.split(r"(\d+)", p.stem)])
    return pngs


def _extract_pptx_pages(
    pptx_path: Path,
    ocr_fn: Callable[[Image.Image], str],
) -> list[tuple[Image.Image, str]]:
    slide_texts = _read_pptx_texts(pptx_path) if pptx_path.suffix.lower() == ".pptx" else []
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        pngs: list[Path] = []
        try:
            pngs = _export_pptx_via_powerpoint_com(pptx_path, tmp_dir)
        except Exception:
            soffice = shutil.which("soffice")
            if soffice:
                res = subprocess.run(
                    [soffice, "--headless", "--convert-to", "pdf", "--outdir", str(tmp_dir), str(pptx_path)],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    timeout=120,
                )
                gen_pdf = tmp_dir / f"{pptx_path.stem}.pdf"
                if res.returncode == 0 and gen_pdf.exists():
                    return _extract_pdf_pages(gen_pdf, ocr_fn)
            raise RuntimeError("本机未检测到可用的 PowerPoint 或 LibreOffice，请先将 PPT 另存为 PDF 后导入")

        if not pngs:
            raise RuntimeError("PPT 文件未导出任何有效页面")

        pages_out: list[tuple[Image.Image, str]] = []
        for idx, p in enumerate(pngs):
            with Image.open(p) as im:
                pil_img = _fit_slide_image(im.copy())
            txt = slide_texts[idx] if idx < len(slide_texts) else ""
            if len(re.sub(r"\s+", "", txt)) < 4:
                try:
                    ocr_txt = ocr_fn(pil_img)
                    if ocr_txt:
                        txt = ocr_txt
                except Exception:
                    pass
            pages_out.append((pil_img, txt))
        return pages_out


def import_slides_from_file(
    source_path: Path,
    session_paths: SessionPaths,
    *,
    mode: Literal["replace", "append"] = "replace",
    prefer_gpu: bool = True,
    ocr_fn: Callable[[Image.Image], str] | None = None,
) -> dict[str, Any]:
    """Import PDF, PPTX/PPT, or image slides into a session's `slides/` directory cleanly."""
    src = Path(source_path).expanduser().resolve()
    if not src.exists() or not src.is_file():
        raise FileNotFoundError(f"找不到指定的课件文件: {src}")

    session_paths.ensure_dirs()
    ext = src.suffix.lower()
    active_ocr = ocr_fn or _default_ocr_fn(prefer_gpu)

    if ext == ".pdf":
        rendered = _extract_pdf_pages(src, active_ocr)
    elif ext in {".pptx", ".ppt"}:
        rendered = _extract_pptx_pages(src, active_ocr)
    elif ext in {".png", ".jpg", ".jpeg", ".webp", ".bmp"}:
        with Image.open(src) as im:
            pil_img = _fit_slide_image(im.copy())
        txt = ""
        try:
            txt = active_ocr(pil_img)
        except Exception:
            txt = ""
        rendered = [(pil_img, txt)]
    else:
        raise ValueError(f"暂不支持的课件格式: {ext}（支持 PDF / PPTX / PPT / PNG / JPG）")

    if not rendered:
        raise RuntimeError("未能从导入文件中解析出任何幻灯片页面")

    slides_idx_path = session_paths.slides / "slides_index.json"
    existing_slides: list[dict[str, Any]] = []
    existing_clips: list[dict[str, Any]] = []
    duration_sec = 0.0
    if mode == "append" and slides_idx_path.exists():
        try:
            prev_data = json.loads(slides_idx_path.read_text(encoding="utf-8"))
            existing_slides = list(prev_data.get("slides", []))
            existing_clips = list(prev_data.get("video_clips", []))
            duration_sec = float(prev_data.get("duration_sec", 0.0) or 0.0)
        except Exception:
            existing_slides = []
    elif mode == "replace":
        for old in session_paths.slides.glob("slide_*.png"):
            old.unlink(missing_ok=True)
        for old_clip in session_paths.slides.glob("clip_*"):
            old_clip.unlink(missing_ok=True)
        (session_paths.cache / "slides_ckpt.json").unlink(missing_ok=True)

    start_num = len(existing_slides) + 1
    new_records: list[dict[str, Any]] = list(existing_slides)
    cursor_sec = max((seg.get("end_sec", 0.0) for sl in existing_slides for seg in sl.get("segments", [])), default=0.0)

    for offset, (pil_img, text) in enumerate(rendered):
        num = start_num + offset
        slide_id = f"slide_{num:03d}"
        img_name = f"{slide_id}.png"
        img_path = session_paths.slides / img_name
        pil_img.save(img_path, format="PNG")
        phash_str = str(imagehash.phash(pil_img))
        st = round(cursor_sec, 2)
        en = round(cursor_sec + 30.0, 2)
        cursor_sec = en
        new_records.append(
            {
                "slide_id": slide_id,
                "image": img_name,
                "phash": phash_str,
                "ocr_text": text,
                "segments": [{"start_sec": st, "end_sec": en}],
            }
        )

    payload = {
        "video_path": str(src),
        "duration_sec": max(duration_sec, cursor_sec),
        "non_ppt_filtered": 0,
        "revisit_merged": 0,
        "transitions_pruned": 0,
        "video_clips": existing_clips,
        "slides": new_records,
    }
    slides_idx_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")

    ocr_lines = [
        f"## {sl['slide_id']} ({(sl.get('segments') or [{}])[0].get('start_sec', 0.0):.1f}s)\n\n{sl.get('ocr_text', '')}\n"
        for sl in new_records
    ]
    (session_paths.slides / "slides_ocr.md").write_text("\n".join(ocr_lines), encoding="utf-8")

    try:
        export_slides_pdf(session_paths.slides, session_paths.slides / "slides.pdf")
    except Exception:
        pass

    all_texts = [str(sl.get("ocr_text", "")) for sl in new_records if sl.get("ocr_text")]
    hotwords = filter_clean_hotwords(all_texts, max_terms=20)
    (session_paths.transcript / "hotwords.txt").write_text("\n".join(hotwords), encoding="utf-8")

    return {
        "imported_count": len(rendered),
        "total_slides": len(new_records),
        "hotwords_count": len(hotwords),
        "all_ocr_texts": all_texts,
    }
