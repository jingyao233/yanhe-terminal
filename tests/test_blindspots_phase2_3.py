"""Phase 2 & 3 blindspot tests: PPT edit chain, empty exam prep, qbank edge cases, no-Key safety, corrupt JSON, cancel isolation."""

from __future__ import annotations

import json
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image

from yanhe_engine.kernel.cancel import task_guard
from yanhe_engine.kernel.exam_prep import get_course_exam_overview
from yanhe_engine.kernel.handout import generate_course_favorites_handout_pdf
from yanhe_engine.kernel.question_bank import (
    add_or_update_question,
    delete_question,
    get_question_bank_overview,
    record_quiz_attempt,
    reset_quiz_progress,
)
from yanhe_engine.kernel.runtime import ctx
from yanhe_engine.kernel.storage import LocalStore
from yanhe_engine.pipeline.proofreader import delete_slide, reorder_slides
from yanhe_engine.server import app


def _make_non169_session(root: Path, course: str, label: str) -> Path:
    sdir = root / "2026-2027-1" / course / label
    sd = sdir / "slides"
    sd.mkdir(parents=True, exist_ok=True)
    (sdir / "meta.json").write_text(
        json.dumps({"course_name": course, "primary_title": label, "status": "completed"}, ensure_ascii=False),
        encoding="utf-8",
    )
    slides = []
    # Mix of 4:3 and portrait slides
    for i, size in enumerate([(640, 480), (480, 640), (640, 480)], start=1):
        img_name = f"slide_{i:03d}.png"
        Image.new("RGB", size, color=(30 + i * 50, 40, 50)).save(sd / img_name)
        slides.append(
            {
                "slide_id": f"slide_{i:03d}",
                "image": img_name,
                "ocr_text": f"非16:9第{i}页标题\n正文内容",
                "segments": [{"start_sec": float(i * 15), "end_sec": float(i * 15 + 10)}],
            }
        )
    (sd / "slides_index.json").write_text(json.dumps({"slides": slides}, ensure_ascii=False), encoding="utf-8")
    return sdir


# --- Phase 2: PPT edit chain & Exam Prep / QBank edges ---

def test_blindspot_ppt_edit_chain_with_non169_aspect_ratios(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr(ctx.store, "root", tmp_path)
    sdir = _make_non169_session(tmp_path, "工程制图", "第5周")
    course_dir = tmp_path / "2026-2027-1" / "工程制图"
    client = TestClient(app)

    # Favorite slide_001 and slide_003 with notes
    assert client.post("/api/slides/favorites", json={"session_dir": str(sdir), "slide_id": "slide_001", "starred": True, "note": "4:3重点"}).status_code == 200
    assert client.post("/api/slides/favorites", json={"session_dir": str(sdir), "slide_id": "slide_003", "starred": True, "note": "末页"}).status_code == 200

    # Reorder: slide_003 first, then slide_002, then slide_001
    reorder_slides(sdir, ["slide_003", "slide_002", "slide_001"])
    fav_resp = client.get("/api/course/slides/favorites", params={"course_dir": str(course_dir)})
    assert fav_resp.status_code == 200
    # After reorder, slide_003 must come first at slide_index=1, slide_001 at slide_index=3
    assert [(it["slide_id"], it["slide_index"]) for it in fav_resp.json()["items"]] == [
        ("slide_003", 1),
        ("slide_001", 3),
    ]

    # Delete slide_003 -> favorite entry cleaned automatically
    delete_slide(sdir, "slide_003")
    fav_resp2 = client.get("/api/course/slides/favorites", params={"course_dir": str(course_dir)})
    assert [(it["slide_id"], it["slide_index"]) for it in fav_resp2.json()["items"]] == [("slide_001", 2)]

    # Export favorites PDF containing mixed aspect ratio slides without crash
    out_pdf = generate_course_favorites_handout_pdf(course_dir, grid="2x2", invert_ink=True)
    assert out_pdf.exists() and out_pdf.stat().st_size > 500


def test_blindspot_empty_exam_prep_and_qbank_edge_cases(tmp_path: Path) -> None:
    course_dir = tmp_path / "2026-2027-1" / "全新空课"
    course_dir.mkdir(parents=True, exist_ok=True)
    ov = get_course_exam_overview(course_dir)
    assert ov["sessions"] == []

    # Create edge-case questions: empty answer, true_false with √, multi_choice unsorted
    q_no_ans = add_or_update_question(course_dir, {"stem": "没有标准答案的开放题", "type": "short_answer", "answer": ""})
    q_tf = add_or_update_question(course_dir, {"stem": "地球是圆的吗", "type": "true_false", "answer": "√"})
    q_mc = add_or_update_question(
        course_dir,
        {"stem": "选出全部正确答案", "type": "multi_choice", "options": ["A. 1", "B. 2", "C. 3"], "answer": "CA"},
    )
    record_quiz_attempt(course_dir, qid=q_no_ans["id"], outcome="fuzzy")
    record_quiz_attempt(course_dir, qid=q_tf["id"], outcome="mastered")
    record_quiz_attempt(course_dir, qid=q_mc["id"], outcome="wrong")

    # Reset only subset
    reset_quiz_progress(course_dir, [q_tf["id"]])
    qov = get_question_bank_overview(course_dir)
    by_id = {q["id"]: q for q in qov["questions"]}
    assert by_id[q_tf["id"]]["progress"] == {}
    assert by_id[q_mc["id"]]["progress"]["mastery"] == "weak"

    # Delete currently active question
    delete_question(course_dir, q_mc["id"])
    qov2 = get_question_bank_overview(course_dir)
    assert qov2["stats"]["total"] == 2


# --- Phase 3: No-Key safety, corrupt JSON resilience, cancel channel isolation ---

def test_blindspot_no_key_returns_readable_chinese_errors(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr(ctx.store, "root", tmp_path)
    monkeypatch.setattr(ctx.secret_store, "get_llm_api_key", lambda: "")
    sdir = _make_non169_session(tmp_path, "无密钥测试", "第1周")
    course_dir = tmp_path / "2026-2027-1" / "无密钥测试"
    q = add_or_update_question(course_dir, {"stem": "测试题干", "type": "short_answer", "answer": "参考答案"})
    client = TestClient(app)

    r_gen = client.post("/api/exam-prep/qbank/generate", json={"course_dir": str(course_dir), "count": 2})
    assert r_gen.status_code == 400 and "API Key" in r_gen.json().get("detail", "")

    r_grade = client.post("/api/exam-prep/qbank/grade", json={"course_dir": str(course_dir), "qid": q["id"], "user_answer": "我的回答"})
    assert r_grade.status_code == 400 and "API Key" in r_grade.json().get("detail", "")

    r_verify = client.post("/api/exam-prep/qbank/verify-answer", json={"course_dir": str(course_dir), "qid": q["id"]})
    assert r_verify.status_code == 400 and "API Key" in r_verify.json().get("detail", "")

    r_paper = client.post("/api/exam-prep/qbank/import-past-paper", json={"course_dir": str(course_dir), "raw_text": "1. 测试题"})
    assert r_paper.status_code == 400 and "API Key" in r_paper.json().get("detail", "")

    # Session mindmap without key should gracefully fall back to local parsed tree (200)
    (sdir / "notes").mkdir(exist_ok=True)
    (sdir / "notes" / "notes.md").write_text("# 第一章\n## 1.1 小节\n- 要点", encoding="utf-8")
    r_mm = client.post("/api/notes/mindmap", json={"session_dir": str(sdir)})
    assert r_mm.status_code == 200 and r_mm.json().get("tree")


def test_blindspot_corrupt_json_sidecars_and_cancel_channel_isolation(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr(ctx.store, "root", tmp_path)
    sdir = _make_non169_session(tmp_path, "坏文件容错", "第1周")
    course_dir = tmp_path / "2026-2027-1" / "坏文件容错"

    # Inject truncated/corrupt JSON into favorites & annotations & meta
    (sdir / "slides" / "favorites.json").write_text("{broken json!!!", encoding="utf-8")
    (sdir / "slides" / "annotations.json").write_text("[not-a-dict", encoding="utf-8")
    (sdir / "meta.json").write_text("{corrupt", encoding="utf-8")

    client = TestClient(app)
    r_fav = client.get("/api/slides/favorites", params={"session_dir": str(sdir)})
    assert r_fav.status_code == 200 and r_fav.json()["favorites"] == {}
    r_ann = client.get("/api/slides/annotations", params={"session_dir": str(sdir)})
    assert r_ann.status_code == 200 and r_ann.json()["annotations"] == {}
    r_cfav = client.get("/api/course/slides/favorites", params={"course_dir": str(course_dir)})
    assert r_cfav.status_code == 200 and r_cfav.json()["count"] == 0

    # Store must still list the course without crashing on broken meta.json
    store = LocalStore(tmp_path)
    courses = store.list_courses()
    assert len(courses) == 1
    assert courses[0]["sessions"][0]["meta_error"]

    # Cancel channel isolation: cancelling exam_compact must NOT affect pipeline
    ev_pipe = task_guard.begin("single", channel="pipeline")
    ev_exam = task_guard.begin("batch_compact", channel="exam_compact")
    try:
        task_guard.cancel(channel="exam_compact")
        assert ev_exam.is_set() is True
        assert ev_pipe.is_set() is False
    finally:
        task_guard.finish(channel="pipeline")
        task_guard.finish(channel="exam_compact")
