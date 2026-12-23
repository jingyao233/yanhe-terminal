"""Tests for batch 2 dark pit fixes: polish raw_text, ASR cancel_event, hotword regex."""

from __future__ import annotations

import threading
from pathlib import Path

import pytest

from yanhe_engine.kernel.cancel import PipelineCancelledError
from yanhe_engine.pipeline.asr_engines import transcribe_cloud_openai_audio, transcribe_local_sensevoice
from yanhe_engine.pipeline.ppt_filter import extract_slide_terms, filter_clean_hotwords
from yanhe_engine.pipeline.transcript_polish import segment_source_text


def test_segment_source_text_prefers_corrected_text() -> None:
    seg = {"raw_text": "矩阵的秩规问题", "text": "矩阵的秩亏问题"}
    assert segment_source_text(seg) == "矩阵的秩亏问题"
    assert segment_source_text({"raw_text": "兜底原文", "text": ""}) == "兜底原文"


def test_cloud_asr_and_sensevoice_respect_cancel_event(tmp_path: Path) -> None:
    ev = threading.Event()
    ev.set()
    wav = tmp_path / "dummy.wav"
    wav.write_bytes(b"RIFF0000WAVE")

    with pytest.raises(PipelineCancelledError):
        transcribe_cloud_openai_audio(
            wav_path=wav,
            base_url="https://example.com/v1",
            api_key="sk-test",
            model="whisper-1",
            hotwords=[],
            emit=lambda *a, **k: None,
            cancel_event=ev,
        )

    with pytest.raises(PipelineCancelledError):
        transcribe_local_sensevoice(
            wav_path=wav,
            models_dir=tmp_path,
            emit=lambda *a, **k: None,
            cancel_event=ev,
        )


def test_hotword_splitter_keeps_terms_with_zhong_dui_ze() -> None:
    sample = "集中力、对称阵、正则化与守恒则。"
    terms = extract_slide_terms(sample)
    hotwords = filter_clean_hotwords([sample])
    for expected in ("集中力", "对称阵", "正则化", "守恒则"):
        assert expected in terms
        assert expected in hotwords
