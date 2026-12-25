"""Regression tests for _exam_prep filtering, GIF-loop slide dedup, and no-ASR slide notes."""

from __future__ import annotations

import json
from pathlib import Path

from yanhe_engine.kernel.config import LlmPolicyConfig
from yanhe_engine.kernel.storage import LocalStore
from yanhe_engine.pipeline.model_hub import UnifiedModelHub
from yanhe_engine.pipeline.note_synthesizer import _is_noisy_ocr_line
from yanhe_engine.pipeline.ppt_filter import GlobalSlideDeduplicator


def test_list_courses_hides_underscore_system_dirs(tmp_path: Path) -> None:
    course = tmp_path / "2026-2027-1" / "机械工程基础I"
    real_sess = course / "第15周 星期五 第4大节"
    (real_sess / "notes").mkdir(parents=True)
    (real_sess / "notes" / "notes.md").write_text("# 正常笔记", encoding="utf-8")
    exam_prep = course / "_exam_prep"
    (exam_prep / "exports").mkdir(parents=True)
    (exam_prep / "progress.json").write_text(json.dumps({}), encoding="utf-8")

    # Also ensure an underscore course folder is ignored
    sys_course = tmp_path / "2026-2027-1" / "_hidden"
    (sys_course / "第1周").mkdir(parents=True)

    store = LocalStore(tmp_path)
    courses = store.list_courses()
    assert len(courses) == 1
    labels = [s["label"] for s in courses[0]["sessions"]]
    assert labels == ["第15周 星期五 第4大节"]
    assert "_exam_prep" not in labels


def test_dedup_merges_gif_noise_short_title_slides_and_keeps_handwritten_formula() -> None:
    dedup = GlobalSlideDeduplicator()
    dedup.register_observation(
        phash_str="8d07931517d57cf0",
        ocr_text="思考题",
        image_path=Path("slide_004.png"),
        start_sec=10.0,
        end_sec=20.0,
    )
    # 1~2 noisy OCR tokens added by looping GIF (crosses the old <4 / >=4 blind spot)
    assert dedup.match_existing("8d07931517d56df0", "思考题 罪 （（）") is not None
    assert dedup.match_existing("8d07930517dcfcf0", "思考题 (D）") is not None
    assert dedup.match_existing("8d07931517dd6cf0", "思考题") is not None
    # Real handwritten formula calculation on same slide (dist=12) must NOT be discarded
    assert dedup.match_existing("8d07935517a461f1", "思考题 F=3xn-2PL-PH 3x7-2x9-2") is None


def test_no_transcript_builds_slide_chunks_and_filters_noise_lines() -> None:
    hub = UnifiedModelHub(LlmPolicyConfig(model="qwen3.5-flash"), api_key="sk-test")
    slides = [
        {"slide_id": "slide_001", "ocr_text": "平面机构自由度\nF = 3n - 2PL - PH", "segments": [{"start_sec": 84.0, "end_sec": 120.0}]},
        {"slide_id": "slide_002", "ocr_text": "空间机构自由度", "segments": [{"start_sec": 224.0, "end_sec": 260.0}]},
    ]
    chunks = hub._build_lecture_time_chunks(slides, [])
    assert len(chunks) == 1
    assert "平面机构自由度" in chunks[0]
    assert "[PPT_1]" in chunks[0]
    assert "[PPT_2]" in chunks[0]

    assert _is_noisy_ocr_line("抖音号")
    assert _is_noisy_ocr_line("非")
    assert not _is_noisy_ocr_line("平面机构自由度计算公式")
