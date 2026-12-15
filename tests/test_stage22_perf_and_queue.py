"""阶段 22 专项单元测试：硬件探测缓存、二分对齐时间窗一致性、笔记小结去重与批量队列控制。"""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path

ENGINE_SRC = Path(__file__).resolve().parents[1] / "app" / "engine" / "src"
if str(ENGINE_SRC) not in sys.path:
    sys.path.insert(0, str(ENGINE_SRC))

from yanhe_engine.hardware import gpu  # noqa: E402
from yanhe_engine.kernel.config import LlmPolicyConfig  # noqa: E402
from yanhe_engine.pipeline.model_hub import UnifiedModelHub, normalize_note_structure  # noqa: E402
from yanhe_engine.routers.pipeline import _BatchController  # noqa: E402


def test_probe_hardware_uses_cache_and_clears_properly(monkeypatch) -> None:
    calls = 0

    def fake_uncached(**_kwargs):
        nonlocal calls
        calls += 1
        return gpu.GpuStatus(True, "cuda", "RTX Test", 8192, True, ["CUDAExecutionProvider"], "ok")

    gpu.clear_hardware_probe_cache()
    monkeypatch.setattr(gpu, "_probe_hardware_uncached", fake_uncached)

    r1 = gpu.probe_hardware(prefer_gpu=True, policy="auto")
    r2 = gpu.probe_hardware(prefer_gpu=True, policy="auto")
    assert r1 is r2
    assert calls == 1

    gpu.clear_hardware_probe_cache()
    gpu.probe_hardware(prefer_gpu=True, policy="auto")
    assert calls == 2


def test_bisect_lecture_time_chunks_matches_latest_covering_window() -> None:
    hub = UnifiedModelHub(LlmPolicyConfig(model="test"), api_key="")
    slides = [
        {"slide_id": "slide_001", "ocr_text": "第一页 导论", "segments": [{"start_sec": 0.0, "end_sec": 60.0}, {"start_sec": 120.0, "end_sec": 180.0}]},
        {"slide_id": "slide_002", "ocr_text": "第二页 定义", "segments": [{"start_sec": 60.0, "end_sec": 120.0}]},
    ]
    segs = [
        {"start": 10.0, "end": 15.0, "text": "开头讲第一页。"},
        {"start": 80.0, "end": 85.0, "text": "接着讲第二页。"},
        {"start": 140.0, "end": 145.0, "text": "翻回第一页重讲。"},
    ]
    chunks = hub._build_lecture_time_chunks(slides, segs)
    combined = "\n".join(chunks)
    assert "[PPT_1]" in combined
    assert "[PPT_2]" in combined
    assert "（回看）" in combined
    assert combined.index("开头讲第一页") < combined.index("接着讲第二页") < combined.index("翻回第一页重讲")


def test_normalize_note_structure_dedups_repetitive_summaries() -> None:
    md = (
        "## 一、概念\n内容1\n\n### 本段小结\n总结1\n\n---\n\n---\n\n"
        "## 二、推导\n内容2\n\n## 本段小结\n总结2\n\n### 段落小结\n总结3"
    )
    cleaned = normalize_note_structure(md)
    assert cleaned.count("本段小结") == 1
    assert "**小节要点**：" in cleaned
    assert "\n---\n\n---\n" not in cleaned


def test_batch_controller_pause_resume_cancel_lifecycle() -> None:
    ctrl = _BatchController()
    loop = asyncio.new_event_loop()
    try:
        ctrl.start(loop)
        assert ctrl.snapshot() == {"active": True, "paused": False, "cancelled": False}
        ctrl.pause()
        assert ctrl.paused is True
        assert ctrl.pause_event is not None and not ctrl.pause_event.is_set()
        ctrl.resume()
        assert ctrl.paused is False
        assert ctrl.pause_event.is_set()
        ctrl.cancel()
        assert ctrl.cancelled is True
        assert ctrl.pause_event.is_set()
        ctrl.finish()
        assert ctrl.active is False
    finally:
        loop.close()


def test_batch_prefetch_does_not_overwrite_main_progress(monkeypatch, tmp_path) -> None:
    import types
    from pathlib import Path
    from yanhe_engine.routers import pipeline as pl_router

    events: list[dict] = []

    async def _fake_broadcast(ev: dict) -> None:
        events.append(ev)

    monkeypatch.setattr(pl_router, "broadcast_progress", _fake_broadcast)
    monkeypatch.setattr(pl_router, "inspect_yanhe_session", lambda sid, tok: {"course_name": "测试课", "title": f"课次_{sid}"})
    monkeypatch.setattr(pl_router.ctx.secret_store, "get_yanhe_token", lambda: "tok")
    monkeypatch.setattr(pl_router.ctx.secret_store, "set_yanhe_token", lambda t: None)
    monkeypatch.setattr(pl_router.ctx.secret_store, "get_llm_api_key", lambda: "")
    monkeypatch.setattr(pl_router.ctx.secret_store, "get_asr_api_key", lambda: "")
    monkeypatch.setattr(
        pl_router.ctx.store,
        "session_paths",
        lambda sem, course, label, create=True: types.SimpleNamespace(
            root=tmp_path / label,
            media=tmp_path / label / "media",
            meta_file=tmp_path / label / "meta.json",
            notes=tmp_path / label / "notes",
            ensure_dirs=lambda: None,
        ),
    )

    def _fake_fetch(*, session_id: str, token: str, output_dir: Path, on_progress=None, cancel_event=None) -> Path:
        if on_progress:
            on_progress({"stage": "fetch", "percent": 10.0, "message": f"下载_{session_id}"})
        return output_dir / "vga.mp4"

    monkeypatch.setattr(pl_router, "_call_fetch_media", _fake_fetch)

    import yanhe_engine.pipeline.runner as runner_mod

    def _fake_runner(**kwargs):
        cb = kwargs.get("on_progress")
        if cb:
            cb({"stage": "asr", "percent": 82.0, "message": "转写中"})
        return runner_mod.PipelineMetrics(
            total_frames_sampled=1, non_ppt_filtered=0, revisit_merged=0,
            unique_slides=1, hotwords_count=0, asr_segments_cleaned=1,
            homophone_fixes=0, elapsed_sec=0.1, gpu_backend="cpu",
            gpu_device="cpu", cache_hit_slides=False, skipped_empty=False, skip_reason="",
        )

    monkeypatch.setattr(runner_mod, "run_phase0_pipeline", _fake_runner)

    req = pl_router.YanheBatchRunRequest(session_ids=["101", "102"], token="tok")
    res = asyncio.run(pl_router.yanhe_batch_run(req))
    assert res["count"] == 2, f"res={res}"
    main_events = [e for e in events if e.get("stage") != "prefetch"]
    # 主进度条 percent 必须严格非递减（不允许因为预取第 2 节而回退）
    pcts = [float(e["percent"]) for e in main_events if "percent" in e]
    assert all(b >= a for a, b in zip(pcts, pcts[1:])), f"主进度发生倒退: {pcts}"
