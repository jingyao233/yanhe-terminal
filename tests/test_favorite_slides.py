"""Unit tests for slide favorites persistence, deletion cleanup, course aggregation, and PDF export."""

from __future__ import annotations

import json
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image

from yanhe_engine.kernel.handout import generate_course_favorites_handout_pdf
from yanhe_engine.kernel.runtime import ctx
from yanhe_engine.pipeline.proofreader import delete_slide
from yanhe_engine.server import app


def _make_session_with_slides(root: Path, course: str, session_name: str, count: int = 2) -> Path:
    sdir = root / "2026-2027-1" / course / session_name
    slides_dir = sdir / "slides"
    slides_dir.mkdir(parents=True, exist_ok=True)
    meta = {"course_name": course, "primary_title": session_name, "session_id": f"id_{session_name}"}
    (sdir / "meta.json").write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    slides = []
    for i in range(1, count + 1):
        img_name = f"slide_{i:03d}.png"
        color = (20, 24, 32) if i % 2 == 1 else (245, 245, 245)
        Image.new("RGB", (320, 180), color=color).save(slides_dir / img_name)
        slides.append(
            {
                "slide_id": f"slide_{i:03d}",
                "image": img_name,
                "ocr_text": f"第 {i} 页重点内容",
                "segments": [{"start_sec": float(i * 30), "end_sec": float(i * 30 + 20)}],
            }
        )
    (slides_dir / "slides_index.json").write_text(
        json.dumps({"slides": slides}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return sdir


def test_favorites_crud_and_course_aggregation(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr(ctx.store, "root", tmp_path)
    s1 = _make_session_with_slides(tmp_path, "高等数学", "第1周", count=2)
    s2 = _make_session_with_slides(tmp_path, "高等数学", "第2周", count=2)
    course_dir = tmp_path / "2026-2027-1" / "高等数学"
    client = TestClient(app)

    # Empty initially
    r0 = client.get("/api/slides/favorites", params={"session_dir": str(s1)})
    assert r0.status_code == 200
    assert r0.json()["favorites"] == {}

    # Star slide_002 in s1 with note & slide_001 in s2
    r1 = client.post(
        "/api/slides/favorites",
        json={"session_dir": str(s1), "slide_id": "slide_002", "starred": True, "note": "必考泰勒公式"},
    )
    assert r1.status_code == 200
    assert r1.json()["count"] == 1
    assert r1.json()["favorites"]["slide_002"]["note"] == "必考泰勒公式"

    r2 = client.post(
        "/api/slides/favorites",
        json={"session_dir": str(s2), "slide_id": "slide_001", "starred": True},
    )
    assert r2.status_code == 200

    # Course-wide aggregation skips deleted/missing slides
    (s1 / "slides" / "favorites.json").write_text(
        json.dumps({"slide_002": {"note": "必考泰勒公式"}, "slide_999": {"note": "dead"}}, ensure_ascii=False),
        encoding="utf-8-sig",  # BOM tolerance
    )
    rc = client.get("/api/course/slides/favorites", params={"course_dir": str(course_dir)})
    assert rc.status_code == 200
    data = rc.json()
    assert data["count"] == 2
    assert [it["slide_id"] for it in data["items"]] == ["slide_002", "slide_001"]
    assert data["items"][0]["note"] == "必考泰勒公式"
    assert data["items"][0]["slide_index"] == 2

    # Unstar
    ru = client.post(
        "/api/slides/favorites",
        json={"session_dir": str(s1), "slide_id": "slide_002", "starred": False},
    )
    assert ru.status_code == 200
    assert "slide_002" not in ru.json()["favorites"]
    assert ru.json()["count"] == 1  # slide_999 remains in raw file, ignored in course view


def test_delete_slide_cleans_favorite_and_export_pdf(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr(ctx.store, "root", tmp_path)
    s1 = _make_session_with_slides(tmp_path, "机械设计", "第3周", count=3)
    course_dir = tmp_path / "2026-2027-1" / "机械设计"
    fav_file = s1 / "slides" / "favorites.json"
    fav_file.write_text(
        json.dumps({"slide_001": {"note": "保留"}, "slide_002": {"note": "将被删"}}, ensure_ascii=False),
        encoding="utf-8",
    )

    delete_slide(s1, "slide_002")
    favs_after = json.loads(fav_file.read_text(encoding="utf-8"))
    assert "slide_002" not in favs_after
    assert "slide_001" in favs_after

    pdf_path = generate_course_favorites_handout_pdf(course_dir, grid="2x2", invert_ink=True)
    assert pdf_path.exists()
    assert pdf_path.stat().st_size > 1000
