"""验证省墨讲义 PDF 导出自动合成 PPT 批注图层与异常容错。"""

from __future__ import annotations

import base64
import json
import sys
from io import BytesIO
from pathlib import Path

from PIL import Image

ENGINE_SRC = Path(__file__).resolve().parents[1] / "app" / "engine" / "src"
if str(ENGINE_SRC) not in sys.path:
    sys.path.insert(0, str(ENGINE_SRC))

from yanhe_engine.kernel.handout import _overlay_slide_annotation, generate_handout_pdf


def test_overlay_annotation_preserves_color_and_tolerates_corrupt_data() -> None:
    base = Image.new("RGB", (120, 80), (255, 255, 255))
    ann = Image.new("RGBA", (60, 40), (0, 0, 0, 0))
    for x in range(10, 50):
        for y in range(10, 30):
            ann.putpixel((x, y), (239, 68, 68, 255))
    buf = BytesIO()
    ann.save(buf, format="PNG")
    data_url = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")

    merged = _overlay_slide_annotation(base, data_url)
    r, g, b = merged.getpixel((60, 40))
    assert r > 200 and g < 100 and b < 100

    # 损坏 base64 必须安全回退原图不崩
    fallback = _overlay_slide_annotation(base, "data:image/png;base64,!!!not-valid-base64!!!")
    assert fallback.getpixel((60, 40)) == (255, 255, 255)


def test_generate_handout_pdf_with_annotations(tmp_path: Path) -> None:
    sdir = tmp_path / "demo_session"
    slides = sdir / "slides"
    slides.mkdir(parents=True)
    Image.new("RGB", (320, 180), (20, 20, 30)).save(slides / "slide_001.png")

    ann = Image.new("RGBA", (320, 180), (0, 0, 0, 0))
    ann.putpixel((100, 90), (14, 165, 233, 255))
    buf = BytesIO()
    ann.save(buf, format="PNG")
    (slides / "annotations.json").write_text(
        json.dumps({"slide_001": "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")}),
        encoding="utf-8",
    )

    out_pdf = generate_handout_pdf(sdir, grid="2x2", invert_ink=True)
    assert out_pdf.exists()
    assert out_pdf.stat().st_size > 100
