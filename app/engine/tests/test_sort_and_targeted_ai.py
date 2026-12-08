"""Tests for chronological session sorting and targeted slide/frame AI questioning."""

from __future__ import annotations

from pathlib import Path

from yanhe_engine.kernel.config import LlmPolicyConfig
from yanhe_engine.kernel.storage import LocalStore
from yanhe_engine.pipeline.model_hub import UnifiedModelHub


def test_list_courses_sorts_sessions_chronologically(tmp_path: Path) -> None:
    store = LocalStore(tmp_path / "dl")
    labels = [
        "第10周 星期三 第2大节",
        "第2周 星期五 第1大节",
        "第2周 星期一 第3大节",
        "第1周 星期二 第1大节",
    ]
    for lb in labels:
        store.session_paths("2026-2027-1", "高等数学", lb)

    courses = store.list_courses()
    assert len(courses) == 1
    got = [s["label"] for s in courses[0]["sessions"]]
    assert got == [
        "第1周 星期二 第1大节",
        "第2周 星期一 第3大节",
        "第2周 星期五 第1大节",
        "第10周 星期三 第2大节",
    ]


def test_ask_question_targets_slide_and_falls_back_from_vision_gracefully(monkeypatch) -> None:
    hub = UnifiedModelHub(LlmPolicyConfig(), api_key="sk-test")
    slides = [
        {"slide_id": "slide_001", "ocr_text": "第一章 导数定义", "segments": [{"start_sec": 30.0, "end_sec": 90.0}]},
        {"slide_id": "slide_002", "ocr_text": "第二章 泰勒公式余项", "segments": [{"start_sec": 3600.0, "end_sec": 3700.0}]},
    ]
    segs = [
        {"start": 40.0, "end": 50.0, "text": "这里是导数定义讲解。"},
        {"start": 3620.0, "end": 3640.0, "text": "泰勒公式佩亚诺余项展开需要高阶可导。"},
    ]
    captured_users: list[str] = []

    def fake_chat(system: str, user: str, max_tokens: int = 1200) -> str:
        captured_users.append(user)
        return "佩亚诺余项要求函数在展开点高阶可导 [60:20]。"

    monkeypatch.setattr(hub, "_chat", fake_chat)

    res = hub.ask_question(
        question="这一页公式有什么条件？",
        transcript_segments=segs,
        slides=slides,
        slide_id="slide_002",
        image_data_url="data:image/png;base64,iVBORw0KGgo=",
    )
    assert "60:20" in res["answer"]
    assert res["citations"] and res["citations"][0]["time_sec"] == 3620
    assert captured_users
    assert "第二章 泰勒公式余项" in captured_users[0]
    assert "泰勒公式佩亚诺余项展开需要高阶可导" in captured_users[0]
