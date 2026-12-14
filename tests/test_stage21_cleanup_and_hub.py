"""阶段 21 专项单元测试：残留媒体全清、垃圾扫描清理、课程最近识别置顶、DDL 分层配额、课表与独立配置。"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest
from fastapi import HTTPException

ENGINE_SRC = Path(__file__).resolve().parents[1] / "app" / "engine" / "src"
if str(ENGINE_SRC) not in sys.path:
    sys.path.insert(0, str(ENGINE_SRC))

from yanhe_engine.kernel.config import AppConfig  # noqa: E402
from yanhe_engine.kernel.schedule import (  # noqa: E402
    ScheduleItem,
    ScheduleStore,
    collect_ddl_evidence_blocks,
    detect_conflicts,
    extract_ddl_candidates,
)
from yanhe_engine.kernel.session_service import read_session_detail  # noqa: E402
from yanhe_engine.kernel.storage import LocalStore  # noqa: E402
from yanhe_engine.pipeline.runner import _apply_course_config_override, _cleanup_unretained_media  # noqa: E402


def test_cleanup_unretained_media_removes_aac_and_session_meta(tmp_path: Path) -> None:
    store = LocalStore(tmp_path / "dl")
    sess = store.session_paths("2026-2027-1", "高等数学", "第1周 星期一 第1大节")
    (sess.media / "vga.mp4").write_bytes(b"123")
    (sess.media / "audio.aac").write_bytes(b"456")
    (sess.media / "session_meta.json").write_text("{}", encoding="utf-8")
    (sess.cache / "audio_16k.wav").write_bytes(b"789")
    (sess.cache / "slides_ckpt.json").write_text("{}", encoding="utf-8")

    cfg = AppConfig()
    cfg.retention.keep_video = False
    cfg.retention.keep_audio = False
    _cleanup_unretained_media(video_path=sess.media / "vga.mp4", session_paths=sess, cfg=cfg)

    assert not (sess.media / "vga.mp4").exists()
    assert not (sess.media / "audio.aac").exists()
    assert not (sess.media / "session_meta.json").exists()
    assert not (sess.cache / "audio_16k.wav").exists()
    assert not (sess.cache / "slides_ckpt.json").exists()


def test_junk_scan_and_clean_and_exclude_runtime_from_usage(tmp_path: Path) -> None:
    store = LocalStore(tmp_path / "dl")
    rt = store.root / "_runtime"
    (rt / "cuda12").mkdir(parents=True)
    (rt / "cuda12" / "big.dll").write_bytes(b"0" * 4096)
    (rt / "cuda12.trash-123").mkdir(parents=True)
    (rt / "cuda12.trash-123" / "old.dll").write_bytes(b"0" * 1024)
    (rt / "gpu-pack-0.2.4.zip").write_bytes(b"0" * 2048)

    sess = store.session_paths("2026-2027-1", "线性代数", "第2周 星期二 第1大节")
    (sess.media / "audio.aac").write_bytes(b"0" * 512)

    usage = store.disk_usage_bytes(ttl_sec=0)
    assert usage["courses"] == 512  # 不应包含 _runtime 下的 big.dll

    scan = store.scan_junk_files()
    assert scan["count"] == 3
    assert scan["total_bytes"] == 1024 + 2048 + 512

    cleaned = store.clean_junk_files()
    assert cleaned["removed_count"] == 3
    assert store.scan_junk_files()["count"] == 0


def test_list_courses_sorts_by_latest_processed_at(tmp_path: Path) -> None:
    store = LocalStore(tmp_path / "dl")
    s1 = store.session_paths("2026-2027-1", "旧课程", "第1周 星期一 第1大节")
    s1.meta_file.write_text(json.dumps({"processed_at": "2026-12-01T10:00:00+08:00"}), encoding="utf-8")
    s2 = store.session_paths("2026-2027-1", "新跑完课程", "第1周 星期一 第2大节")
    s2.meta_file.write_text(json.dumps({"processed_at": "2026-12-14T16:00:00+08:00"}), encoding="utf-8")

    courses = store.list_courses()
    assert [c["course_name"] for c in courses] == ["新跑完课程", "旧课程"]


def test_ddl_quota_slash_date_conflicts_and_update_fields(tmp_path: Path) -> None:
    store = LocalStore(tmp_path / "dl")
    sess = store.session_paths("2026-2027-1", "编译原理", "第3周 星期三 第1大节")
    slides = [{"slide_id": f"slide_{i:03d}", "ocr_text": f"第{i}次作业要求与评分标准"} for i in range(1, 55)]
    (sess.slides / "slides_index.json").write_text(json.dumps({"slides": slides}, ensure_ascii=False), encoding="utf-8")
    (sess.transcript / "transcript_cleaned.txt").write_text("大家注意 12/20 前在乐学提交实验报告。\n\n下周随堂测验。", encoding="utf-8")

    blocks = collect_ddl_evidence_blocks(sess.root, max_blocks=60)
    assert any(b["source"] == "transcript" for b in blocks), "逐字稿口头 DDL 不能被 PPT 挤掉"

    cands = extract_ddl_candidates(course_name="编译原理", texts=["请在 12/20 前提交大作业。"])
    assert cands and cands[0].date.endswith("-12-20")

    undated1 = ScheduleItem(id="u1", kind="ddl", course_name="A", title="作业1", date="", confirmed=True)
    undated2 = ScheduleItem(id="u2", kind="ddl", course_name="B", title="作业2", date="", confirmed=True)
    assert detect_conflicts([undated1, undated2]) == []

    sched_store = ScheduleStore(tmp_path / "cfg")
    sched_store.add_item(undated1)
    updated = sched_store.update_item("u1", {"done": True, "notes": "已交"})
    assert updated[0].done is True
    assert updated[0].notes == "已交"


def test_course_config_override_and_path_traversal_guard(tmp_path: Path) -> None:
    store = LocalStore(tmp_path / "dl")
    sess = store.session_paths("2026-2027-1", "数据结构", "第1周 星期一 第1大节")
    (sess.root.parent / "config_override.json").write_text(
        json.dumps({"llm": {"note_preset": "exam"}, "asr": {"custom_hotwords": ["红黑树"]}}),
        encoding="utf-8",
    )
    base_cfg = AppConfig()
    merged = _apply_course_config_override(base_cfg, sess.root)
    assert merged.llm.note_preset == "exam"
    assert merged.asr.custom_hotwords == ["红黑树"]
    assert base_cfg.llm.note_preset == "detailed"

    # 前缀相似的兄弟目录（如 dl_evil）必须被 is_relative_to 拦截
    evil_dir = tmp_path / "dl_evil" / "sess"
    evil_dir.mkdir(parents=True)
    with pytest.raises(HTTPException) as exc:
        read_session_detail(str(evil_dir))
    assert exc.value.status_code == 403
