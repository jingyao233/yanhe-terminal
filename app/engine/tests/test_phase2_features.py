"""Phase 2 tests: Schedule conflict detection, auto-DDL review, slide proofreader, note locks, and AI QA."""

import json
from pathlib import Path

from PIL import Image

from yanhe_engine.kernel.config import LlmPolicyConfig
from yanhe_engine.kernel.schedule import (
    ScheduleItem,
    ScheduleStore,
    detect_conflicts,
    extract_ddl_candidates,
)
from yanhe_engine.pipeline.model_hub import UnifiedModelHub
from yanhe_engine.pipeline.proofreader import (
    delete_slide,
    merge_notes_preserving_locks,
    reorder_slides,
)


def test_schedule_conflicts_and_auto_ddl(tmp_path: Path) -> None:
    store = ScheduleStore(tmp_path)
    a = ScheduleItem(course_name="线代", title="作业1", date="2026-12-20", start_time="14:00", end_time="16:00")
    b = ScheduleItem(course_name="物理", title="期中考试", date="2026-12-20", start_time="15:00", end_time="17:00")
    c = ScheduleItem(course_name="英语", title="待确认作业", date="2026-12-20", start_time="15:30", end_time="16:30", confirmed=False)
    store.save_items([a, b, c])

    conflicts = detect_conflicts(store.list_items())
    assert len(conflicts) == 1
    assert set(conflicts[0]) == {a.id, b.id}

    candidates = extract_ddl_candidates(
        course_name="机械工程基础I",
        texts=["本周五提交第一次实验报告，期末考试占70%"],
    )
    assert len(candidates) >= 1
    assert all(not item.confirmed for item in candidates)


def test_slide_proofreader_delete_and_reorder(tmp_path: Path) -> None:
    slides_dir = tmp_path / "slides"
    slides_dir.mkdir(parents=True)
    for name in ("slide_001.png", "slide_002.png"):
        Image.new("RGB", (160, 90), color=(200, 200, 200)).save(slides_dir / name)
    (slides_dir / "slides_index.json").write_text(
        json.dumps(
            {
                "slides": [
                    {"slide_id": "slide_001", "image": "slide_001.png", "ocr_text": "1"},
                    {"slide_id": "slide_002", "image": "slide_002.png", "ocr_text": "2"},
                ]
            }
        ),
        encoding="utf-8",
    )

    reordered = reorder_slides(tmp_path, ["slide_002", "slide_001"])
    assert [s["slide_id"] for s in reordered["slides"]] == ["slide_002", "slide_001"]

    after_del = delete_slide(tmp_path, "slide_001")
    assert [s["slide_id"] for s in after_del["slides"]] == ["slide_002"]
    assert not (slides_dir / "slide_001.png").exists()


def test_merge_notes_preserving_locks() -> None:
    existing = "# 旧笔记\n\n<!-- USER_LOCK_START -->\n我的手写公式\n<!-- USER_LOCK_END -->\n"
    merged = merge_notes_preserving_locks(existing, "# 新生成笔记")
    assert "我的手写公式" in merged
    assert "新生成笔记" in merged


def test_ask_question_local_fallback() -> None:
    hub = UnifiedModelHub(LlmPolicyConfig(), api_key="")
    res = hub.ask_question(
        question="组合体",
        transcript_segments=[{"start": 125.0, "text": "今天我们学习组合体读图的方法"}],
        slides=[],
    )
    assert "02:05" in res["answer"]
    assert len(res["citations"]) == 1
