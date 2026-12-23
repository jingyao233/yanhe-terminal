"""Tests for batch 1 dark pit fixes: task channels, secrets backup, junk cleanup."""

from __future__ import annotations

from pathlib import Path

from yanhe_engine.kernel.cancel import ActiveTaskGuard
from yanhe_engine.kernel.secrets import SecretStore
from yanhe_engine.kernel.storage import LocalStore


def test_task_guard_channels_isolated() -> None:
    guard = ActiveTaskGuard()
    pipe_ev = guard.begin("batch", channel="pipeline")
    exam_ev = guard.begin("exam_compact", channel="exam_compact")

    assert guard.is_channel_active("pipeline") is True
    assert guard.is_channel_active("exam_compact") is True
    assert pipe_ev is not exam_ev

    # Cancelling exam_compact must NOT cancel pipeline
    guard.cancel(channel="exam_compact")
    assert exam_ev.is_set() is True
    assert pipe_ev.is_set() is False

    guard.finish(channel="exam_compact")
    assert guard.is_channel_active("exam_compact") is False
    assert guard.is_channel_active("pipeline") is True

    # Global cancel cancels remaining active channels
    guard.cancel()
    assert pipe_ev.is_set() is True
    guard.finish(channel="pipeline")
    assert guard.is_channel_active("pipeline") is False


def test_secrets_store_backs_up_unreadable_file_before_overwrite(tmp_path: Path) -> None:
    store = SecretStore(tmp_path / "_config")
    store.set_yanhe_token("tok_old")
    store.set_llm_api_key("sk-old")

    # Corrupt secrets.enc to simulate unreadable DPAPI / old cipher
    store.secrets_file.write_bytes(b"corrupted-cipher-bytes")
    assert store.load_all() == {}
    assert store.last_load_error is not None

    # Updating one credential must back up the old encrypted file first
    store.set_asr_api_key("asr-new")
    backups = list(store.config_dir.glob("secrets.enc.bak-*"))
    assert len(backups) == 1
    assert backups[0].read_bytes() == b"corrupted-cipher-bytes"
    assert store.get_asr_api_key() == "asr-new"


def test_junk_cleanup_preserves_fallback_meta_and_slides_ckpt(tmp_path: Path) -> None:
    store = LocalStore(tmp_path / "download")
    sess = store.session_paths("2026-2027-1", "高等数学", "第1周")
    (sess.media / "session_meta.json").write_text('{"session_id": "123"}', encoding="utf-8")
    (sess.media / "audio.aac").write_bytes(b"aac")
    (sess.cache / "slides_ckpt.json").write_text('{"last_sec": 120}', encoding="utf-8")
    (sess.cache / "audio_16k.wav").write_bytes(b"wav")

    res = store.clean_junk_files()
    assert res["removed_count"] == 2
    assert (sess.media / "audio.aac").exists() is False
    assert (sess.cache / "audio_16k.wav").exists() is False
    assert (sess.media / "session_meta.json").exists() is True
    assert (sess.cache / "slides_ckpt.json").exists() is True
