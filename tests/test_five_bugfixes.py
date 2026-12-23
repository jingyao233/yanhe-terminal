"""Regression tests for the 5 bugfixes: single instance lock, exam prep ghost cleanup/delete, global title sampling, queue order, drag auto-scroll."""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import MagicMock

import pytest
from fastapi import HTTPException

from yanhe_engine.kernel.exam_prep import delete_exam_prep_session, get_course_exam_overview
from yanhe_engine.pipeline.model_hub import LlmPolicyConfig, UnifiedModelHub


def test_summarize_lecture_title_samples_entire_lecture() -> None:
    hub = UnifiedModelHub(
        policy=LlmPolicyConfig(enable_ai_title=True, model="gpt-test"),
        api_key="sk-test",
    )
    captured_prompt = {"user": "", "system": ""}

    def fake_chat(sys_prompt: str, user_prompt: str, max_tokens: int = 60) -> str:
        captured_prompt["system"] = sys_prompt
        captured_prompt["user"] = user_prompt
        return "全课综合标题示例"

    hub._chat = fake_chat  # type: ignore[method-assign]
    ocr_texts = [f"第{i}页内容_标记{i}" for i in range(1, 41)]
    speech = [f"讲解句{i}_尾端内容{i}" for i in range(1, 81)]

    title = hub.summarize_lecture_title(ocr_texts, speech, "回退标题")
    assert title == "全课综合标题示例"
    # Must include beginning, middle, and END of the lecture (not just ocr[:8] / speech[:15]).
    assert "标记1" in captured_prompt["user"]
    assert "标记40" in captured_prompt["user"]
    assert "尾端内容1" in captured_prompt["user"]
    assert "尾端内容80" in captured_prompt["user"]
    assert "全课" in captured_prompt["system"]


def test_exam_prep_overview_filters_ghost_dirs_and_heals_progress(tmp_path: Path) -> None:
    course_dir = tmp_path / "测试课程"
    course_dir.mkdir()
    # Valid session with notes
    good_sess = course_dir / "第1周 星期一 第1大节"
    (good_sess / "notes").mkdir(parents=True)
    (good_sess / "notes" / "notes.md").write_text("# 标题\n有效内容", encoding="utf-8")
    # Empty ghost directory (no notes, no compact, no slides, not external)
    ghost_sess = course_dir / "灵魂残留空目录"
    ghost_sess.mkdir()
    # Progress json contains both valid key and stale deleted key
    prep = course_dir / "_exam_prep"
    prep.mkdir()
    (prep / "progress.json").write_text(
        json.dumps(
            {
                "exam_date": "",
                "session_status": {
                    "第1周 星期一 第1大节": "mastered",
                    "已删除的幽灵节次": "reviewing",
                    "灵魂残留空目录": "unread",
                },
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    overview = get_course_exam_overview(course_dir)
    folders = [s["folder_name"] for s in overview["sessions"]]
    assert folders == ["第1周 星期一 第1大节"]

    healed = json.loads((prep / "progress.json").read_text(encoding="utf-8"))
    assert list(healed["session_status"].keys()) == ["第1周 星期一 第1大节"]


def test_delete_exam_prep_session_removes_folder_and_rejects_traversal(tmp_path: Path) -> None:
    course_dir = tmp_path / "机械工程"
    course_dir.mkdir()
    ext_dir = course_dir / "外部讲义1"
    ext_dir.mkdir()
    (ext_dir / "meta.json").write_text(json.dumps({"source": "external_material"}), encoding="utf-8")

    with pytest.raises(HTTPException) as exc_info:
        delete_exam_prep_session(course_dir, "../escape")
    assert exc_info.value.status_code == 400

    res = delete_exam_prep_session(course_dir, "外部讲义1")
    assert res["status"] == "deleted"
    assert res["removed_dir"] is True
    assert not ext_dir.exists()


def test_electron_main_has_single_instance_lock() -> None:
    main_ts = Path(__file__).resolve().parents[1] / "app" / "electron" / "main.ts"
    text = main_ts.read_text(encoding="utf-8")
    assert "app.requestSingleInstanceLock()" in text
    assert 'app.on("second-instance"' in text
