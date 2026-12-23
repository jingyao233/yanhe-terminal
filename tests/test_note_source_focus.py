"""Regression tests for 3-level note_source_focus (balanced / speech / slides)."""

from __future__ import annotations

from yanhe_engine.kernel.config import LlmPolicyConfig
from yanhe_engine.pipeline.model_hub import UnifiedModelHub


def test_speech_mode_puts_transcript_first_and_preserves_full_slide_text() -> None:
    hub = UnifiedModelHub(
        policy=LlmPolicyConfig(note_source_focus="speech", model="gpt-test"),
        api_key="sk-test",
    )
    long_statute = "宪法第五条：中华人民共和国实行依法治国，建设社会主义法治国家。" + "法条全文保障条款" * 40
    slides = [
        {
            "slide_id": "slide_001",
            "ocr_text": long_statute,
            "segments": [{"start_sec": 0.0, "end_sec": 120.0}],
        }
    ]
    cleaned_segments = [
        {"start_sec": 10.0, "end_sec": 30.0, "text": "老师讲去年某地真实判例，重点强调应当和可以的区别。"},
    ]

    chunks = hub._build_lecture_time_chunks(slides, cleaned_segments, source_focus="speech")
    assert len(chunks) == 1
    chunk = chunks[0]
    # Transcript must come before slide text reference
    assert chunk.index("讲解实录：") < chunk.index("【课件原文参考】")
    # Slide statute must NOT be truncated!
    assert long_statute in chunk


def test_balanced_mode_keeps_original_layout() -> None:
    hub = UnifiedModelHub(
        policy=LlmPolicyConfig(note_source_focus="balanced", model="gpt-test"),
        api_key="sk-test",
    )
    slides = [
        {
            "slide_id": "slide_001",
            "ocr_text": "矩阵的定义与性质",
            "segments": [{"start_sec": 0.0, "end_sec": 60.0}],
        }
    ]
    cleaned_segments = [
        {"start_sec": 5.0, "end_sec": 20.0, "text": "下面我们看矩阵的基本定义。"},
    ]
    chunks = hub._build_lecture_time_chunks(slides, cleaned_segments, source_focus="balanced")
    assert len(chunks) == 1
    assert chunks[0].index("课件内容：") < chunks[0].index("讲解实录：")


def test_synthesize_notes_speech_prompt_uses_required_elements_not_blind_ppt_tags() -> None:
    hub = UnifiedModelHub(
        policy=LlmPolicyConfig(note_source_focus="speech", model="gpt-test"),
        api_key="sk-test",
    )
    captured = {"system": ""}

    def fake_chat(sys_prompt: str, user_prompt: str, max_tokens: int = 6000, retries: int = 2) -> str:
        captured["system"] = sys_prompt
        return "## 1. 核心考点与知识框架\n内容 [00:10]"

    hub._chat = fake_chat  # type: ignore[method-assign]
    slides = [{"slide_id": "slide_001", "ocr_text": "宪法序言", "segments": [{"start_sec": 0.0, "end_sec": 120.0}]}]
    segs = [{"start_sec": 10.0, "end_sec": 25.0, "text": "老师剖析历史脉络与现实意义。"}]

    out = hub.synthesize_notes(
        course_name="宪法法律",
        primary_title="宪法基本原则",
        time_slot="第11周",
        slides=slides,
        cleaned_segments=segs,
        hotwords=["宪法"],
    )
    assert out is not None
    assert "素材侧重：口述为主" in captured["system"]
    assert "老师讲述主线与论证逻辑" in captured["system"]
    assert "严禁反复机械贴 `[PPT_1]`" in captured["system"]
