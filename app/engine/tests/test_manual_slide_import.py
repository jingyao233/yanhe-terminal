"""Tests for manual PPT/PDF/image import (slide_importer + /api/slides/import)."""

from __future__ import annotations

import json
from pathlib import Path

import img2pdf
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from yanhe_engine.kernel.storage import LocalStore
from yanhe_engine.pipeline.slide_importer import import_slides_from_file


def _make_sample_pdf(path: Path, page_count: int = 2) -> None:
    imgs: list[Path] = []
    for i in range(page_count):
        p = path.parent / f"_src_{i}.png"
        im = Image.new("RGB", (800, 450), (245, 245, 248))
        draw = ImageDraw.Draw(im)
        draw.text((40, 60), f"Lecture Slide {i + 1}", fill=(20, 20, 20))
        im.save(p)
        imgs.append(p)
    path.write_bytes(img2pdf.convert([str(p) for p in imgs]))


def test_import_pdf_and_append_image_and_api(tmp_path: Path, monkeypatch) -> None:
    import yanhe_engine.server as server

    store = LocalStore(tmp_path / "dl")
    sess = store.session_paths("2026-2027-1", "高等数学", "第1周 星期一 第1大节")

    pdf_path = tmp_path / "slides_src.pdf"
    _make_sample_pdf(pdf_path, page_count=2)

    res = import_slides_from_file(
        pdf_path,
        sess,
        mode="replace",
        ocr_fn=lambda _im: "矩阵特征值与特征向量",
    )
    assert res["imported_count"] == 2
    assert res["total_slides"] == 2
    assert (sess.slides / "slide_001.png").exists()
    assert (sess.slides / "slide_002.png").exists()
    assert (sess.slides / "slides.pdf").exists()

    # Append a single image via API endpoint
    extra_img = tmp_path / "extra.png"
    Image.new("RGB", (640, 360), (230, 235, 240)).save(extra_img)

    monkeypatch.setattr(server, "store", store)
    from yanhe_engine.kernel.runtime import ctx
    monkeypatch.setattr(ctx.store, "root", store.root)
    monkeypatch.setattr("yanhe_engine.pipeline.slide_importer._default_ocr_fn", lambda _gpu: (lambda _im: "补充定理推导"))

    client = TestClient(server.app)
    api_res = client.post(
        "/api/slides/import",
        json={"session_dir": str(sess.root), "file_path": str(extra_img), "mode": "append"},
    )
    assert api_res.status_code == 200
    payload = api_res.json()
    assert payload["imported_count"] == 1
    assert payload["total_slides"] == 3
    idx_data = json.loads((sess.slides / "slides_index.json").read_text(encoding="utf-8"))
    assert len(idx_data["slides"]) == 3
    assert idx_data["slides"][2]["slide_id"] == "slide_003"
