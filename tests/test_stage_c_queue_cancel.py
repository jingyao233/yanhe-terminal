"""Tests for Stage C: queue 99.9% fix, 1-ahead prefetch limit, cancel cleanup, and archive filtering."""

from __future__ import annotations

import asyncio
import json
import sys
import threading
import time
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app" / "engine" / "src"))

from yanhe_engine.kernel.cancel import PipelineCancelledError, task_guard
from yanhe_engine.kernel.storage import LocalStore
from yanhe_engine.pipeline.runner import PipelineMetrics
from yanhe_engine.plugins.yanhe_bridge import _is_valid_cached_video
from yanhe_engine.routers import pipeline as pipe_router


def test_incomplete_video_cache_rejected(tmp_path: Path):
    media = tmp_path / "media"
    media.mkdir(parents=True)
    vga = media / "vga.mp4"
    vga.write_bytes(b"\x00" * (2 * 1024 * 1024))
    # 存在 .download_in_progress 残标 -> 即使有其它文件也拒绝复用
    (media / ".download_in_progress").write_text("downloading", encoding="utf-8")
    assert _is_valid_cached_video(vga) is False

    # 无 .download_in_progress，但 meta.json 仍停在 downloading 且无 .media_complete -> 拒绝复用
    (media / ".download_in_progress").unlink()
    (tmp_path / "meta.json").write_text(json.dumps({"status": "downloading"}), encoding="utf-8")
    assert _is_valid_cached_video(vga) is False


def test_storage_hides_downloading_and_marks_interrupted(tmp_path: Path):
    store = LocalStore(tmp_path)
    s_dl = store.session_paths("2026-2027-1", "测试课", "第1周")
    (s_dl.meta_file).write_text(json.dumps({"status": "downloading"}), encoding="utf-8")

    s_int = store.session_paths("2026-2027-1", "测试课", "第2周")
    (s_int.meta_file).write_text(json.dumps({"status": "interrupted", "session_id": "222"}), encoding="utf-8")

    courses = store.list_courses()
    assert len(courses) == 1
    labels = [s["label"] for s in courses[0]["sessions"]]
    assert labels == ["第2周"]
    assert courses[0]["sessions"][0]["interrupted"] is True


def test_batch_single_item_completes_without_99_hang(tmp_path: Path, monkeypatch):
    store = LocalStore(tmp_path)
    monkeypatch.setattr(type(pipe_router.ctx), "store", property(lambda _self: store))
    monkeypatch.setattr(pipe_router.ctx.secret_store, "get_yanhe_token", lambda: "tok")
    monkeypatch.setattr(pipe_router.ctx.secret_store, "set_yanhe_token", lambda _t: None)
    monkeypatch.setattr(pipe_router.ctx.secret_store, "get_llm_api_key", lambda: "")
    monkeypatch.setattr(pipe_router.ctx.secret_store, "get_asr_api_key", lambda: "")

    events: list[dict] = []

    async def fake_broadcast(ev: dict):
        events.append(ev)

    monkeypatch.setattr(pipe_router, "broadcast_progress", fake_broadcast)
    monkeypatch.setattr(
        pipe_router,
        "inspect_yanhe_session",
        lambda sid, tok: {"course_name": "测试课程", "title": f"第1周_{sid}"},
    )

    def fake_fetch(*, session_id, token, output_dir, on_progress=None, cancel_event=None):
        output_dir.mkdir(parents=True, exist_ok=True)
        p = output_dir / "vga.mp4"
        p.write_bytes(b"fake")
        return p

    def fake_run(**kwargs):
        sp = kwargs["session_paths"]
        (sp.notes / "notes.md").write_text("# 笔记", encoding="utf-8")
        (sp.meta_file).write_text(json.dumps({"status": "completed"}), encoding="utf-8")
        return PipelineMetrics(
            total_frames_sampled=1,
            non_ppt_filtered=0,
            revisit_merged=0,
            unique_slides=1,
            hotwords_count=0,
            asr_segments_cleaned=0,
            homophone_fixes=0,
            elapsed_sec=0.1,
            gpu_backend="cpu",
            gpu_device="CPU",
            cache_hit_slides=False,
            skipped_empty=False,
            skip_reason="",
            api_usage={},
        )

    monkeypatch.setattr(pipe_router, "fetch_yanhe_session_media", fake_fetch)

    req = pipe_router.YanheBatchRunRequest(session_ids=["1001"])
    with patch("yanhe_engine.pipeline.runner.run_phase0_pipeline", fake_run):
        res = asyncio.run(
            asyncio.wait_for(pipe_router.yanhe_batch_run(req), timeout=3.0)
        )

    assert res["status"] == "completed"
    assert res["count"] == 1
    assert any(ev.get("stage") == "done" and ev.get("percent") == 100.0 for ev in events)


def test_batch_prefetch_limit_and_cancel_cleanup(tmp_path: Path, monkeypatch):
    store = LocalStore(tmp_path)
    monkeypatch.setattr(type(pipe_router.ctx), "store", property(lambda _self: store))
    monkeypatch.setattr(pipe_router.ctx.secret_store, "get_yanhe_token", lambda: "tok")
    monkeypatch.setattr(pipe_router.ctx.secret_store, "set_yanhe_token", lambda _t: None)
    monkeypatch.setattr(pipe_router.ctx.secret_store, "get_llm_api_key", lambda: "")
    monkeypatch.setattr(pipe_router.ctx.secret_store, "get_asr_api_key", lambda: "")

    async def fake_broadcast(_ev: dict):
        return None

    monkeypatch.setattr(pipe_router, "broadcast_progress", fake_broadcast)
    monkeypatch.setattr(
        pipe_router,
        "inspect_yanhe_session",
        lambda sid, tok: {"course_name": "测试课程", "title": f"课次_{sid}"},
    )

    fetched_sids: list[str] = []
    second_fetched = threading.Event()

    def fake_fetch(*, session_id, token, output_dir, on_progress=None, cancel_event=None):
        fetched_sids.append(session_id)
        if session_id == "2":
            second_fetched.set()
        output_dir.mkdir(parents=True, exist_ok=True)
        p = output_dir / "vga.mp4"
        p.write_bytes(b"fake")
        return p

    def fake_run(**kwargs):
        sp = kwargs["session_paths"]
        cancel_ev = kwargs["cancel_event"]
        # 等第2节预取完成后，再核实第3、4节绝对没被提前下载，随后触发取消
        assert second_fetched.wait(timeout=2.0)
        time.sleep(0.15)
        assert fetched_sids == ["1", "2"]
        pipe_router._batch_ctrl.cancel()
        task_guard.cancel()
        if cancel_ev.is_set():
            (sp.meta_file).write_text(json.dumps({"status": "interrupted", "session_id": "1"}), encoding="utf-8")
            raise PipelineCancelledError("cancelled")
        return SimpleNamespace()

    monkeypatch.setattr(pipe_router, "fetch_yanhe_session_media", fake_fetch)

    req = pipe_router.YanheBatchRunRequest(session_ids=["1", "2", "3", "4"])
    with patch("yanhe_engine.pipeline.runner.run_phase0_pipeline", fake_run):
        res = asyncio.run(
            asyncio.wait_for(pipe_router.yanhe_batch_run(req), timeout=4.0)
        )

    assert res["status"] == "cancelled"
    assert fetched_sids == ["1", "2"]
    # 正在跑的课次_1保留且标为可续跑，预下载未开始的课次_2已被清理删除
    assert (tmp_path / "2026-2027-1" / "测试课程" / "课次_1" / "meta.json").exists()
    assert not (tmp_path / "2026-2027-1" / "测试课程" / "课次_2").exists()
    courses = store.list_courses()
    assert len(courses) == 1
    assert courses[0]["sessions"][0]["label"] == "课次_1"
    assert courses[0]["sessions"][0]["interrupted"] is True
