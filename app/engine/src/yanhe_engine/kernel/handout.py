"""Multi-grid and ink-saving inverted handout PDF generator (C10)."""

from __future__ import annotations

import base64
from io import BytesIO
from pathlib import Path
from typing import Literal

from PIL import Image, ImageOps, ImageStat

from yanhe_engine.kernel.jsonio import load_json_or
from yanhe_engine.kernel.storage import build_export_stem


def _overlay_slide_annotation(base_img: Image.Image, data_url: str) -> Image.Image:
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
            composited = Image.alpha_composite(base_img.convert("RGBA"), ann)
            return composited.convert("RGB")
    except Exception:
        return base_img


def generate_handout_pdf(
    session_dir: Path,
    grid: Literal["1x1", "2x2", "3x2"] = "2x2",
    invert_ink: bool = True,
) -> Path:
    """Arrange slide PNGs onto A4 landscape/portrait grid pages and export a PDF handout."""
    slides_dir = session_dir / "slides"
    slide_files = sorted(
        [p for p in slides_dir.glob("slide_*.png") if p.is_file()],
        key=lambda p: p.name,
    )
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
                if invert_ink:
                    # Invert only dark-background slides (mean luma < 110) or always invert when requested
                    gray = im.convert("L")
                    mean_luma = ImageStat.Stat(gray).mean[0]
                    if mean_luma < 135:
                        im = ImageOps.invert(im)
                ann_url = annotations.get(img_path.stem)
                if isinstance(ann_url, str) and ann_url:
                    im = _overlay_slide_annotation(im, ann_url)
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
