"""Tests for upgraded PPT+transcript DDL/grading extraction and batch pending review."""

from __future__ import annotations

import json
from pathlib import Path

from yanhe_engine.kernel.schedule import (
    ScheduleItem,
    ScheduleStore,
    collect_ddl_evidence_blocks,
    extract_ddl_candidates,
    is_similar_schedule_item,
)


def test_collect_evidence_keeps_whole_ppt_grading_table_and_filters_noise(tmp_path: Path) -> None:
    (tmp_path / "slides").mkdir()
    (tmp_path / "transcript").mkdir()
    (tmp_path / "slides" / "slides_index.json").write_text(
        json.dumps(
            {
                "slides": [
                    {
                        "slide_id": "slide_001",
                        "ocr_text": "课程考核方式\n平时作业 30%\n实验报告 20%\n期末闭卷考试 50%",
                    },
                    {
                        "slide_id": "slide_002",
                        "ocr_text": "矩阵的定义与乘法交换律",
                    },
                ]
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    (tmp_path / "transcript" / "transcript_cleaned.txt").write_text(
        "大家复习一下上节课的矩阵乘法定义。\n\n"
        "下周三12月25日前请在乐学平台提交第一次实验报告。\n\n"
        "今天我们来看这个实验现象背后的数学原理。",
        encoding="utf-8",
    )

    blocks = collect_ddl_evidence_blocks(tmp_path)
    sources = [b["source"] for b in blocks]
    texts = "\n".join(b["text"] for b in blocks)
    assert "ppt" in sources
    assert "transcript" in sources
    assert "平时作业 30%" in texts
    assert "期末闭卷考试 50%" in texts
    assert "乐学平台提交第一次实验报告" in texts
    assert "大家复习一下" not in texts
    assert "今天我们来看这个实验现象" not in texts


def test_extract_ddl_candidates_parses_real_dates_and_grading_notes() -> None:
    items = extract_ddl_candidates(
        course_name="机器学习",
        texts=[
            "课程考核方式\n平时作业 30%\n期末考试 70%",
            "请在2026-12-28前提交大作业报告",
            "大家课后复习一下这个公式",
        ],
    )
    grading = [x for x in items if x.kind == "grading"]
    ddls = [x for x in items if x.kind == "ddl"]
    assert len(grading) == 1
    assert "平时作业 30%" in grading[0].notes
    assert grading[0].date == ""
    assert len(ddls) == 1
    assert ddls[0].date == "2026-12-28"
    assert not any("复习一下" in x.title for x in items)


def test_schedule_store_confirm_all_and_clear_pending_and_dedup(tmp_path: Path) -> None:
    store = ScheduleStore(tmp_path)
    a = ScheduleItem(course_name="机器学习", title="提交第一次实验报告", confirmed=False, source="auto")
    b = ScheduleItem(course_name="机器学习", title="提交第一次实验报告（乐学）", confirmed=False, source="auto")
    assert is_similar_schedule_item(a, b)

    c = ScheduleItem(course_name="机器学习", title="期中考试", confirmed=True, source="manual")
    store.save_items([a, c])

    removed, after_clear = store.clear_pending()
    assert removed == 1
    assert len(after_clear) == 1
    assert after_clear[0].title == "期中考试"

    store.save_items([a, c])
    confirmed_cnt, after_confirm = store.confirm_all_pending()
    assert confirmed_cnt == 1
    assert all(x.confirmed for x in after_confirm)


def test_extract_ddl_from_session_scans_nested_semester_course(tmp_path: Path, monkeypatch) -> None:
    from yanhe_engine.kernel import session_service
    from yanhe_engine.kernel.storage import LocalStore

    sess_dir = tmp_path / "2026-2027-1" / "人工智能与计算科学A" / "第12周 星期五"
    (sess_dir / "slides").mkdir(parents=True)
    (sess_dir / "slides" / "slides_index.json").write_text(
        json.dumps(
            {
                "slides": [
                    {"slide_id": "slide_001", "ocr_text": "考核方式\n平时作业 40%\n期末考试 60%"}
                ]
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    store = LocalStore(tmp_path)
    sched_store = ScheduleStore(tmp_path)
    monkeypatch.setattr(session_service.ctx.store, "root", tmp_path)
    monkeypatch.setattr(session_service.ctx.store, "list_courses", store.list_courses)
    monkeypatch.setattr(type(session_service.ctx), "schedule_store", property(lambda _s: sched_store))
    monkeypatch.setattr(session_service.ctx.secret_store, "get_llm_api_key", lambda: "")

    res = session_service.extract_ddl_from_session(course_name="人工智能与计算科学A")
    assert res["scanned_sessions"] == 1
    assert res["added"] >= 1
    assert any(it["course_name"] == "人工智能与计算科学A" for it in res["items"])


def test_ddl_numbered_items_not_merged_and_image_import(tmp_path: Path, monkeypatch) -> None:
    import cv2
    import numpy as np

    from yanhe_engine.kernel import session_service
    from yanhe_engine.kernel.storage import LocalStore
    from yanhe_engine.pipeline import slide_extractor

    # 1. Different numbered assignments or dates must NOT be treated as duplicates
    hw1 = ScheduleItem(course_name="数学分析I", title="第1次作业（乐学提交）", kind="ddl", date="2026-10-10")
    hw2 = ScheduleItem(course_name="数学分析I", title="第2次作业（乐学提交）", kind="ddl", date="2026-10-17")
    assert not is_similar_schedule_item(hw1, hw2)

    # 2. Image import endpoint via RapidOCR fallback
    img_path = tmp_path / "notice.png"
    canvas = np.full((120, 480, 3), 255, dtype=np.uint8)
    cv2.imwrite(str(img_path), canvas)

    class _FakeOcr:
        def extract_text(self, _bgr):
            return "课程大作业通知：请于2026年12月20日前在乐学提交课程论文"

    store = LocalStore(tmp_path)
    sched_store = ScheduleStore(tmp_path)
    monkeypatch.setattr(session_service.ctx.store, "root", tmp_path)
    monkeypatch.setattr(session_service.ctx.store, "list_courses", store.list_courses)
    monkeypatch.setattr(type(session_service.ctx), "schedule_store", property(lambda _s: sched_store))
    monkeypatch.setattr(session_service.ctx.secret_store, "get_llm_api_key", lambda: "")
    monkeypatch.setattr(slide_extractor, "get_ocr_engine", lambda use_gpu=True: _FakeOcr())

    img_res = session_service.extract_ddl_from_image(str(img_path), course_name="专业导论")
    assert img_res["added"] == 1
    assert img_res["items"][0]["date"] == "2026-12-20"
    assert img_res["items"][0]["course_name"] == "专业导论"
