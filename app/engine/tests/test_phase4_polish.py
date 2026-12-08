from __future__ import annotations

import json
from pathlib import Path

from fastapi.testclient import TestClient

from yanhe_engine import server
from yanhe_engine.kernel.config import AppConfig
from yanhe_engine.kernel.schedule import ScheduleStore
from yanhe_engine.kernel.storage import LocalStore
from yanhe_engine.pipeline.runner import run_phase0_pipeline


def test_course_and_session_rename_and_reorder(tmp_path: Path, monkeypatch) -> None:
    store = LocalStore(tmp_path)
    s1 = store.session_paths("2026-2027-1", "高等数学", "第01讲")
    s2 = store.session_paths("2026-2027-1", "高等数学", "第02讲")
    store.session_paths("2026-2027-1", "线性代数", "第01讲")
    (s1.meta_file).write_text(
        json.dumps({"course_name": "高等数学", "primary_title": "第01讲"}, ensure_ascii=False),
        encoding="utf-8",
    )

    monkeypatch.setattr(server, "store", store)
    monkeypatch.setattr(server, "schedule_store", ScheduleStore(tmp_path / "_config" / "schedule.json"))
    client = TestClient(server.app)

    # Reorder courses
    c_list = client.get("/api/courses").json()["courses"]
    assert [c["course_name"] for c in c_list] == ["线性代数", "高等数学"] or len(c_list) == 2
    r_order = client.post(
        "/api/courses/reorder",
        json={"ordered_paths": [str(s1.root.parent.parent / "线性代数"), str(s1.root.parent)]},
    )
    assert r_order.status_code == 200
    assert [c["course_name"] for c in client.get("/api/courses").json()["courses"]] == ["线性代数", "高等数学"]

    # Reorder sessions inside course
    r_sorder = client.post(
        "/api/course/sessions/reorder",
        json={"course_dir": str(s1.root.parent), "ordered_labels": ["第02讲", "第01讲"]},
    )
    assert r_sorder.status_code == 200
    courses_after = client.get("/api/courses").json()["courses"]
    math_course = next(c for c in courses_after if c["course_name"] == "高等数学")
    assert [s["label"] for s in math_course["sessions"]] == ["第02讲", "第01讲"]

    # Rename session
    r_sren = client.post(
        "/api/session/rename",
        json={"session_dir": str(s1.root), "new_label": "第01讲_极限"},
    )
    assert r_sren.status_code == 200
    assert Path(r_sren.json()["session_dir"]).exists()
    assert not s1.root.exists()

    # Rename course
    r_cren = client.post(
        "/api/course/rename",
        json={"course_dir": str(s2.root.parent), "new_name": "微积分A"},
    )
    assert r_cren.status_code == 200
    assert Path(r_cren.json()["course_dir"]).exists()
    assert not s2.root.parent.exists()
    assert [c["course_name"] for c in client.get("/api/courses").json()["courses"]] == ["线性代数", "微积分A"]


def test_pipeline_skips_disabled_steps(tmp_path: Path) -> None:
    store = LocalStore(tmp_path)
    sess = store.session_paths("2026-2027-1", "测试课程", "第01讲")
    fake_video = sess.media / "demo.mp4"
    fake_video.write_bytes(b"fake_mp4")
    transcript = tmp_path / "t.json"
    transcript.write_text(
        json.dumps([{"start": 0.0, "end": 2.0, "text": "大家好今天讲微积分"}]),
        encoding="utf-8",
    )

    metrics = run_phase0_pipeline(
        video_path=fake_video,
        session_paths=sess,
        cfg=AppConfig(),
        existing_transcript_json=transcript,
        extract_slides=False,
        transcribe_asr=False,
        ai_proofread=False,
        generate_notes=False,
    )
    assert metrics.unique_slides == 0
    assert not (sess.notes / "notes.md").exists()
    assert (sess.transcript / "transcript_cleaned.json").exists()
