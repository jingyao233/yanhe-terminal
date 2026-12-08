from __future__ import annotations

import asyncio
from pathlib import Path

from fastapi.testclient import TestClient

from yanhe_engine import server
from yanhe_engine.pipeline.runner import PipelineMetrics
from yanhe_engine.routers import pipeline as pipeline_router


def test_slides_reorder_accepts_ordered_ids_and_order(tmp_path: Path, monkeypatch) -> None:
    from yanhe_engine.kernel.storage import LocalStore

    store = LocalStore(tmp_path)
    sess = store.session_paths("2026-2027-1", "测试课程", "第01讲")
    (sess.slides / "slides_index.json").write_text(
        '{"slides": [{"slide_id": "s1", "image": "s1.png"}, {"slide_id": "s2", "image": "s2.png"}]}',
        encoding="utf-8",
    )
    monkeypatch.setattr(server, "store", store)
    client = TestClient(server.app)

    r1 = client.post(
        "/api/slides/reorder",
        json={"session_dir": str(sess.root), "ordered_ids": ["s2", "s1"]},
    )
    assert r1.status_code == 200
    assert [s["slide_id"] for s in r1.json()["slides"]] == ["s2", "s1"]

    r2 = client.post(
        "/api/slides/reorder",
        json={"session_dir": str(sess.root), "order": ["s1", "s2"]},
    )
    assert r2.status_code == 200
    assert [s["slide_id"] for s in r2.json()["slides"]] == ["s1", "s2"]

    r3 = client.post(
        "/api/slides/reorder",
        json={"session_dir": str(sess.root)},
    )
    assert r3.status_code == 400
    assert "缺少有效的幻灯片排序列表" in r3.json()["detail"]


def test_batch_run_skips_failed_session_and_continues(tmp_path: Path, monkeypatch) -> None:
    from yanhe_engine.kernel.secrets import SecretStore
    from yanhe_engine.kernel.storage import LocalStore

    store = LocalStore(tmp_path / "dl")
    secrets = SecretStore(tmp_path / "secrets.json")
    secrets.set_yanhe_token("tok_test")
    monkeypatch.setattr(server, "store", store)
    monkeypatch.setattr(server, "secret_store", secrets)

    events: list[dict] = []

    async def fake_broadcast(ev: dict) -> None:
        events.append(ev)

    monkeypatch.setattr(pipeline_router, "broadcast_progress", fake_broadcast)
    monkeypatch.setattr(
        pipeline_router,
        "inspect_yanhe_session",
        lambda sid, tok: {"course_name": "线性代数", "title": f"第{sid}讲"},
    )

    def fake_fetch(session_id: str, token: str, output_dir: Path) -> Path:
        if session_id == "bad_2":
            raise RuntimeError("视频流地址失效")
        output_dir.mkdir(parents=True, exist_ok=True)
        p = output_dir / f"{session_id}.mp4"
        p.write_bytes(b"fake")
        return p

    monkeypatch.setattr(pipeline_router, "fetch_yanhe_session_media", fake_fetch)

    def fake_pipeline(**kwargs) -> PipelineMetrics:
        cb = kwargs.get("on_progress")
        if cb:
            cb({"stage": "asr", "percent": 50.0, "message": "转写中"})
            cb({"stage": "done", "percent": 100.0, "message": "单节完成"})
        return PipelineMetrics(
            total_frames_sampled=10,
            non_ppt_filtered=1,
            revisit_merged=0,
            unique_slides=3,
            hotwords_count=4,
            asr_segments_cleaned=5,
            homophone_fixes=1,
            elapsed_sec=0.1,
            gpu_backend="cpu",
            gpu_device="cpu",
        )

    import yanhe_engine.pipeline.runner as runner_mod

    monkeypatch.setattr(runner_mod, "run_phase0_pipeline", fake_pipeline)

    client = TestClient(server.app)
    res = client.post(
        "/api/yanhe/batch-run",
        json={"session_ids": ["good_1", "bad_2", "good_3"], "token": "tok_test"},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "completed"
    assert data["failed_count"] == 1, f"failed={data['failed']}"
    assert data["count"] == 2
    assert data["total"] == 3
    assert data["failed_count"] == 1
    assert data["failed"][0]["session_id"] == "bad_2"
    assert "视频流地址失效" in data["failed"][0]["reason"]
    assert [r["session_id"] for r in data["results"]] == ["good_1", "good_3"]

    skip_events = [e for e in events if e.get("stage") == "batch_skip"]
    assert len(skip_events) == 1
    assert "已跳过" in skip_events[0]["message"]
    assert events[-1]["stage"] == "done"
    assert events[-1]["percent"] == 100.0
