"""Multi-grid and ink-saving inverted handout PDF generator (C10)."""

from __future__ import annotations

import base64
from io import BytesIO
from pathlib import Path
from typing import Literal

from PIL import Image, ImageOps, ImageStat

from yanhe_engine.kernel.jsonio import load_json_or
from yanhe_engine.kernel.storage import build_export_stem


def _darken_pale_annotation(ann: Image.Image) -> Image.Image:
    """Darken very bright opaque strokes (white/pale yellow) so they stay readable on white paper."""
    px = ann.load()
    w, h = ann.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a < 24:
                continue
            luma = 0.299 * r + 0.587 * g + 0.114 * b
            if luma >= 210:
                px[x, y] = (int(r * 0.45), int(g * 0.45), int(b * 0.45), a)
    return ann


def _overlay_slide_annotation(
    base_img: Image.Image,
    data_url: str,
    *,
    was_inverted: bool = False,
) -> Image.Image:
    """将 base64 PNG 批注图层等比叠合到幻灯片上（单条容错）。"""
    if not data_url or "," not in data_url:
        return base_img
    try:
        _, b64_part = data_url.split(",", 1)
        raw_bytes = base64.b64decode(b64_part)
        with Image.open(BytesIO(raw_bytes)) as ann_raw:
            ann = ann_raw.convert("RGBA")
            if ann.size != base_img.size:
                ann = ann.resize(base_img.size, Image.Resampling.LANCZOS)
            if was_inverted:
                ann = _darken_pale_annotation(ann)
            composited = Image.alpha_composite(base_img.convert("RGBA"), ann)
            return composited.convert("RGB")
    except Exception:
        return base_img


def _ordered_slide_files(slides_dir: Path) -> list[Path]:
    """Order slides by slides_index.json when available; fall back to filename sort."""
    by_name = {p.name: p for p in slides_dir.glob("slide_*.png") if p.is_file()}
    ordered: list[Path] = []
    seen: set[str] = set()
    idx_file = slides_dir / "slides_index.json"
    if idx_file.exists():
        data = load_json_or(idx_file, {})
        items = data.get("slides", []) if isinstance(data, dict) else []
        if isinstance(items, list):
            for entry in items:
                if not isinstance(entry, dict):
                    continue
                img_name = str(entry.get("image") or entry.get("filename") or "").strip()
                if not img_name:
                    sid = str(entry.get("slide_id") or "").strip()
                    if sid:
                        img_name = f"{sid}.png"
                if img_name and img_name in by_name and img_name not in seen:
                    ordered.append(by_name[img_name])
                    seen.add(img_name)
    for name in sorted(by_name.keys()):
        if name not in seen:
            ordered.append(by_name[name])
    return ordered


def generate_handout_pdf(
    session_dir: Path,
    grid: Literal["1x1", "2x2", "3x2"] = "2x2",
    invert_ink: bool = True,
) -> Path:
    """Arrange slide PNGs onto A4 landscape/portrait grid pages and export a PDF handout."""
    slides_dir = session_dir / "slides"
    slide_files = _ordered_slide_files(slides_dir)
    if not slide_files:
        raise FileNotFoundError("当前课次暂无可用于排版导出的幻灯片图片")

    ann_file = slides_dir / "annotations.json"
    annotations = load_json_or(ann_file, {}) if ann_file.exists() else {}
    if not isinstance(annotations, dict):
        annotations = {}

    cols, rows = (1, 1) if grid == "1x1" else (2, 2) if grid == "2x2" else (2, 3)
    per_page = cols * rows
    # A4 @ 150 DPI
    page_w, page_h = (1754, 1240) if grid == "1x1" else (1240, 1754)
    margin = 44
    gap = 24
    cell_w = (page_w - margin * 2 - gap * (cols - 1)) // cols
    cell_h = (page_h - margin * 2 - gap * (rows - 1)) // rows

    pages: list[Image.Image] = []
    for start in range(0, len(slide_files), per_page):
        canvas = Image.new("RGB", (page_w, page_h), (255, 255, 255))
        batch = slide_files[start : start + per_page]
        for idx, img_path in enumerate(batch):
            with Image.open(img_path) as raw:
                im = raw.convert("RGB")
                was_inverted = False
                if invert_ink:
                    # Invert only dark-background slides (mean luma < 135)
                    gray = im.convert("L")
                    mean_luma = ImageStat.Stat(gray).mean[0]
                    if mean_luma < 135:
                        im = ImageOps.invert(im)
                        was_inverted = True
                ann_url = annotations.get(img_path.stem)
                if isinstance(ann_url, str) and ann_url:
                    im = _overlay_slide_annotation(im, ann_url, was_inverted=was_inverted)
                im.thumbnail((cell_w, cell_h), Image.Resampling.LANCZOS)
                r_idx = idx // cols
                c_idx = idx % cols
                x = margin + c_idx * (cell_w + gap) + (cell_w - im.width) // 2
                y = margin + r_idx * (cell_h + gap) + (cell_h - im.height) // 2
                canvas.paste(im, (x, y))
        pages.append(canvas)

    out_dir = session_dir / "exports"
    out_dir.mkdir(parents=True, exist_ok=True)
    stem = build_export_stem(session_dir)
    suffix = f"{grid}{'_省墨' if invert_ink else ''}"
    out_path = out_dir / f"{stem}_讲义_{suffix}.pdf"
    from yanhe_engine.pipeline.exporter import encode_images_to_compact_pdf

    out_path.write_bytes(encode_images_to_compact_pdf(pages, max_width=0, quality=85))
    return out_path


def generate_course_favorites_handout_pdf(
    course_dir: Path,
    grid: Literal["1x1", "2x2", "3x2"] = "2x2",
    invert_ink: bool = True,
) -> Path:
    """Export all favorited slides across a course into a single ink-saving PDF handout."""
    import re
    from datetime import datetime
    from yanhe_engine.kernel.exam_prep import _iter_sorted_sessions

    entries: list[tuple[Path, str, str]] = []  # (image_path, slide_id, ann_url)
    for sess_dir, _meta in _iter_sorted_sessions(course_dir):
        slides_dir = sess_dir / "slides"
        fav_file = slides_dir / "favorites.json"
        if not fav_file.exists():
            continue
        favs = load_json_or(fav_file, {})
        if not isinstance(favs, dict) or not favs:
            continue
        idx_file = slides_dir / "slides_index.json"
        idx_data = load_json_or(idx_file, {}) if idx_file.exists() else {}
        slides = idx_data.get("slides", []) if isinstance(idx_data, dict) else []
        if not isinstance(slides, list):
            continue
        ann_file = slides_dir / "annotations.json"
        anns = load_json_or(ann_file, {}) if ann_file.exists() else {}
        if not isinstance(anns, dict):
            anns = {}
        for sl in slides:
            if not isinstance(sl, dict):
                continue
            sid = str(sl.get("slide_id") or "").strip()
            if not sid or sid not in favs:
                continue
            img_name = str(sl.get("image") or f"{sid}.png").strip()
            img_path = slides_dir / img_name
            if img_path.is_file():
                ann_url = str(anns.get(sid) or "")
                entries.append((img_path, sid, ann_url))

    if not entries:
        raise FileNotFoundError("当前课程暂无已收藏的 PPT 页面")

    cols, rows = (1, 1) if grid == "1x1" else (2, 2) if grid == "2x2" else (2, 3)
    per_page = cols * rows
    page_w, page_h = (1754, 1240) if grid == "1x1" else (1240, 1754)
    margin = 44
    gap = 24
    cell_w = (page_w - margin * 2 - gap * (cols - 1)) // cols
    cell_h = (page_h - margin * 2 - gap * (rows - 1)) // rows

    pages: list[Image.Image] = []
    for start in range(0, len(entries), per_page):
        canvas = Image.new("RGB", (page_w, page_h), (255, 255, 255))
        batch = entries[start : start + per_page]
        for idx, (img_path, _sid, ann_url) in enumerate(batch):
            with Image.open(img_path) as raw:
                im = raw.convert("RGB")
                was_inverted = False
                if invert_ink:
                    mean_luma = ImageStat.Stat(im.convert("L")).mean[0]
                    if mean_luma < 135:
                        im = ImageOps.invert(im)
                        was_inverted = True
                if ann_url:
                    im = _overlay_slide_annotation(im, ann_url, was_inverted=was_inverted)
                im.thumbnail((cell_w, cell_h), Image.Resampling.LANCZOS)
                r_idx = idx // cols
                c_idx = idx % cols
                x = margin + c_idx * (cell_w + gap) + (cell_w - im.width) // 2
                y = margin + r_idx * (cell_h + gap) + (cell_h - im.height) // 2
                canvas.paste(im, (x, y))
        pages.append(canvas)

    out_dir = course_dir / "_exam_prep" / "exports"
    out_dir.mkdir(parents=True, exist_ok=True)
    safe_course = re.sub(r'[\\/:*?"<>|]+', "_", course_dir.name).strip(" .") or "course"
    stamp = datetime.now().strftime("%Y%m%d_%H%M")
    suffix = f"{grid}{'_省墨' if invert_ink else ''}"
    out_path = out_dir / f"{safe_course}_精选收藏PPT_{suffix}_{stamp}.pdf"
    from yanhe_engine.pipeline.exporter import encode_images_to_compact_pdf

    out_path.write_bytes(encode_images_to_compact_pdf(pages, max_width=0, quality=85))
    return out_path
