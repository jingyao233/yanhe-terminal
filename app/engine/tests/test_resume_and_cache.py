"""Tests for cached video reuse, failure media preservation, and raw ASR checkpoint resume."""

from __future__ import annotations

import json
from pathlib import Path

import cv2
import numpy as np
import pytest

from yanhe_engine.kernel.config import AppConfig
from yanhe_engine.kernel.storage import LocalStore
from yanhe_engine.pipeline import runner
from yanhe_engine.plugins import yanhe_bridge


def _write_valid_mp4(path: Path, frames: int = 4) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), 2.0, (320, 180))
    assert writer.isOpened()
    frame = np.full((180, 320, 3), 128, dtype=np.uint8)
    for _ in range(frames):
        writer.write(frame)
    writer.release()


def test_fetch_yanhe_session_media_skips_download_when_valid_cached_video_exists(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    media_dir = tmp_path / "media"
    cached_vga = media_dir / "vga.mp4"
    _write_valid_mp4(cached_vga)

    def fail_if_called(*_args, **_kwargs):
        raise AssertionError("run_stage0 should not be called when valid vga.mp4 exists")

    import yanhe_engine.plugins.yanhe_stage0.stage0_fetch as stage0_fetch

    monkeypatch.setattr(stage0_fetch, "run_stage0", fail_if_called)

    cached_hits: list[Path] = []
    out = yanhe_bridge.fetch_yanhe_session_media(
        session_id="12345",
        token="dummy",
        output_dir=media_dir,
        on_cached=lambda p: cached_hits.append(p),
    )
    assert out == cached_vga
    assert cached_hits == [cached_vga]

    # Corrupted 0-byte file must NOT be treated as valid cache
    bad_dir = tmp_path / "bad_media"
    bad_dir.mkdir(parents=True, exist_ok=True)
    (bad_dir / "vga.mp4").write_bytes(b"")
    called = {"count": 0}

    class _FakeMeta:
        video_path = str(bad_dir / "vga.mp4")

    def fake_stage0(output_dir: Path, **_kwargs):
        called["count"] += 1
        _write_valid_mp4(output_dir / "vga.mp4")
        return _FakeMeta()

    monkeypatch.setattr(stage0_fetch, "run_stage0", fake_stage0)
    out2 = yanhe_bridge.fetch_yanhe_session_media(session_id="12345", token="dummy", output_dir=bad_dir)
    assert called["count"] == 1
    assert out2.exists() and out2.stat().st_size > 0


def test_pipeline_preserves_video_on_failure_and_resumes_from_asr_raw(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = LocalStore(tmp_path / "dl")
    sess = store.session_paths("2026-2027-1", "高等数学", "第1周 星期一 第1大节")
    video_path = sess.media / "vga.mp4"
    _write_valid_mp4(video_path)

    cfg = AppConfig()
    cfg.retention.keep_video = False
    cfg.retention.keep_slides = False

    def fake_asr(**_kwargs):
        raise AssertionError("transcribe_with_faster_whisper should be skipped when asr_raw.json exists")

    monkeypatch.setattr(runner, "transcribe_with_faster_whisper", fake_asr)

    # First run: simulate failure during note generation with asr_raw.json already written
    (sess.transcript / "asr_raw.json").write_text(
        json.dumps([{"start": 0.0, "end": 5.0, "text": "今天讲线性空间的定义。"}], ensure_ascii=False),
        encoding="utf-8",
    )

    def boom_notes(*_args, **_kwargs):
        raise RuntimeError("模拟笔记阶段网络超时")

    monkeypatch.setattr(runner, "generate_structured_notes", boom_notes)

    with pytest.raises(RuntimeError, match="模拟笔记阶段网络超时"):
        runner.run_phase0_pipeline(
            video_path=video_path,
            session_paths=sess,
            cfg=cfg,
            extract_slides=False,
            transcribe_asr=True,
            ai_proofread=False,
            generate_notes=True,
        )

    # Video must still be preserved after failure so next rerun can resume
    assert video_path.exists()

    # Second run: restore note generator and verify full completion + cleanup
    monkeypatch.undo()
    monkeypatch.setattr(runner, "transcribe_with_faster_whisper", fake_asr)

    events: list[str] = []
    metrics = runner.run_phase0_pipeline(
        video_path=video_path,
        session_paths=sess,
        cfg=cfg,
        extract_slides=False,
        transcribe_asr=True,
        ai_proofread=False,
        generate_notes=True,
        on_progress=lambda ev: events.append(str(ev.get("message", ""))),
    )

    assert metrics.asr_segments_cleaned == 1
    assert any("命中逐字稿断点缓存" in m for m in events)
    assert (sess.transcript / "transcript_cleaned.json").exists()
    assert (sess.notes / "notes.md").exists()
    # Now that run succeeded with keep_video=False, temporary video is cleaned up
    assert not video_path.exists()

    # Third run: if transcript_cleaned.json is missing but asr_raw.json exists, resume from raw ASR
    (sess.transcript / "transcript_cleaned.json").unlink()
    _write_valid_mp4(video_path)
    events2: list[str] = []
    runner.run_phase0_pipeline(
        video_path=video_path,
        session_paths=sess,
        cfg=cfg,
        extract_slides=False,
        transcribe_asr=True,
        ai_proofread=False,
        generate_notes=True,
        on_progress=lambda ev: events2.append(str(ev.get("message", ""))),
    )
    assert any("命中原始听写断点缓存" in m for m in events2)
    assert (sess.transcript / "transcript_cleaned.json").exists()
