from __future__ import annotations

import time
import wave
from pathlib import Path

from yanhe_engine.pipeline.asr_engines import (
    _parse_funasr_result,
    get_wav_duration_sec,
    merge_overlapped_chunk_segments,
    split_audio_for_cloud,
)


def _create_sine_wav(path: Path, duration_sec: float, rate: int = 16000) -> None:
    import math
    import struct

    n_frames = int(duration_sec * rate)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(rate)
        # Write 440Hz tone in 1s blocks so it's fast
        one_sec = b"".join(
            struct.pack("<h", int(8000 * math.sin(2.0 * math.pi * 440.0 * i / rate)))
            for i in range(rate)
        )
        full_secs = n_frames // rate
        rem = n_frames % rate
        wf.writeframes(one_sec * full_secs + one_sec[: rem * 2])


def test_overlap_chunking_real_wav_and_before_after_log(tmp_path: Path) -> None:
    wav_path = tmp_path / "golden_30s.wav"
    _create_sine_wav(wav_path, 30.0)
    assert abs(get_wav_duration_sec(wav_path) - 30.0) < 0.1

    t0 = time.perf_counter()
    chunks = split_audio_for_cloud(wav_path, chunk_sec=14, overlap_sec=4)
    elapsed = time.perf_counter() - t0

    offsets = [c[1] for c in chunks]
    durations = [c[2] for c in chunks]
    print(f"\n[ASR 切片对比] 30s 音频切分耗时={elapsed:.2f}s | 新版重叠切片 offsets={offsets}, durations={durations}")
    assert len(chunks) == 3
    assert offsets == [0.0, 10.0, 20.0]
    for p, _, _ in chunks:
        assert p.exists() and p.stat().st_size > 0


def test_overlap_seam_merge_dedup() -> None:
    chunk_1 = [
        {"start": 700.0, "end": 706.0, "text": "前面我们讲完了矩阵的秩，"},
        {"start": 706.2, "end": 714.0, "text": "请大家翻到教材第三章第二节。"},
    ]
    chunk_2 = [
        {"start": 706.5, "end": 714.2, "text": "请大家翻到教材第三章第二节"},
        {"start": 715.0, "end": 721.5, "text": "这里介绍特征值与特征向量。"},
    ]
    merged = merge_overlapped_chunk_segments(
        [(0.0, 720.0, chunk_1), (705.0, 720.0, chunk_2)],
        overlap_sec=15.0,
    )
    texts = [m["text"] for m in merged]
    print(f"[ASR 接缝合并] 合并后共 {len(merged)} 句: {texts}")
    assert len(merged) == 3
    assert texts[0] == "前面我们讲完了矩阵的秩，"
    assert "第三章第二节" in texts[1]
    assert texts[2] == "这里介绍特征值与特征向量。"


def test_funasr_real_timestamp_parsing(tmp_path: Path) -> None:
    wav_path = tmp_path / "short.wav"
    _create_sine_wav(wav_path, 12.0)

    res_with_info = [
        {
            "text": "大家好今天讲微积分",
            "sentence_info": [
                {"start": 120, "end": 1850, "text": "<|zh|><|NEUTRAL|>大家好。"},
                {"start": 2100, "end": 5400, "text": "<|zh|>今天讲微积分。"},
            ],
        }
    ]
    parsed = _parse_funasr_result(res_with_info, wav_path)
    assert parsed == [
        {"start": 0.12, "end": 1.85, "text": "大家好。"},
        {"start": 2.1, "end": 5.4, "text": "今天讲微积分。"},
    ]

    res_text_only = [{"text": "<|zh|>第一句很短。第二句稍微长一点点用来测试比例分配。"}]
    est = _parse_funasr_result(res_text_only, wav_path)
    assert len(est) == 2
    assert est[0]["start"] == 0.0
    assert est[1]["end"] == 12.0
    assert (est[1]["end"] - est[1]["start"]) > (est[0]["end"] - est[0]["start"])


def test_faster_whisper_vad_params_source_check() -> None:
    runner_src = (
        Path(__file__).resolve().parents[1] / "src" / "yanhe_engine" / "pipeline" / "asr_runner.py"
    ).read_text(encoding="utf-8")
    assert '"speech_pad_ms": 300' in runner_src
    assert '"threshold": 0.25' in runner_src
    assert '"min_speech_duration_ms": 100' in runner_src
    assert '"max_speech_duration_s": 15.0' in runner_src


def test_hotword_homophone_corrector_replaces_same_pinyin_terms() -> None:
    from yanhe_engine.pipeline.asr_cleanup import HotwordHomophoneCorrector

    corr = HotwordHomophoneCorrector(["屈服极限", "莫尔圆", "特征向量", "AI"])
    fixed, pairs = corr.apply("材料到达区服极限时可以用摩尔圆来分析特征向亮")
    assert fixed == "材料到达屈服极限时可以用莫尔圆来分析特征向量"
    assert len(pairs) == 3

    same, pairs2 = corr.apply("今天天气不错，屈服极限已经写对了。")
    assert same == "今天天气不错，屈服极限已经写对了。"
    assert pairs2 == []
