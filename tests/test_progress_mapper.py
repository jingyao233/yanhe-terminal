from __future__ import annotations

from yanhe_engine.pipeline.runner import PipelineProgressMapper


def test_full_online_progress_weights_and_monotonic() -> None:
    mapper = PipelineProgressMapper(
        start_percent=12.0,
        extract_slides=True,
        transcribe_asr=True,
        ai_proofread=True,
        generate_notes=True,
    )
    assert mapper.map_percent("init", 2.0) == 12.0
    assert mapper.map_percent("slides", 3.0) == 12.0
    slides_mid = mapper.map_percent("slides", 37.5)
    slides_end = mapper.map_percent("slides", 72.0)
    assert 12.0 < slides_mid < slides_end <= 30.0
    assert mapper.map_percent("hotwords", 76.0) == 30.0

    asr_start = mapper.map_percent("asr", 78.0)
    asr_end = mapper.map_percent("asr", 90.5)
    assert asr_start == 30.0
    assert asr_end == 62.0
    assert (asr_end - asr_start) > (slides_end - 12.0)

    cleanup_end = mapper.map_percent("asr_cleanup", 93.0)
    assert cleanup_end == 78.0

    notes_end = mapper.map_percent("notes", 98.0)
    assert notes_end == 98.0
    assert mapper.map_percent("done", 100.0) == 100.0


def test_partial_steps_no_jump_and_monotonic_guard() -> None:
    mapper = PipelineProgressMapper(
        start_percent=2.0,
        extract_slides=False,
        transcribe_asr=True,
        ai_proofread=True,
        generate_notes=True,
    )
    assert mapper.map_percent("init", 2.0) == 2.0
    asr_start = mapper.map_percent("asr", 78.0)
    assert asr_start == 2.0
    asr_mid = mapper.map_percent("asr", 84.25)
    assert asr_mid > asr_start
    # 即使后续收到更小的原始值，也绝不倒退
    assert mapper.map_percent("asr", 79.0) == asr_mid
    assert mapper.map_percent("notes", 98.0) == 98.0
    assert mapper.map_percent("done", 100.0) == 100.0


def test_synthesize_notes_concurrent_progress_strictly_increasing(monkeypatch) -> None:
    import re
    import time
    from yanhe_engine.kernel.config import LlmPolicyConfig
    from yanhe_engine.pipeline.model_hub import UnifiedModelHub

    hub = UnifiedModelHub(LlmPolicyConfig(base_url="http://localhost", model="test"), "test-key")
    # 故意让靠后的分段先返回，验证界面收到的报数仍严格按 1/N -> 2/N -> 3/N 递增
    def fake_chat(system: str, user: str, max_tokens: int = 2000, retries: int = 1) -> str:
        if "第 1/" in user:
            time.sleep(0.06)
        elif "第 2/" in user:
            time.sleep(0.03)
        return "## 要点\n- 内容 [00:10] [PPT_1]\n- 补充 [00:20] [PPT_1]"

    monkeypatch.setattr(hub, "_chat", fake_chat)
    slides = [{"slide_id": 1, "start_sec": 0.0, "end_sec": 300.0, "ocr_text": "绪论"}]
    segs = [
        {"start": 0.0, "end": 5.0, "text": "第一段" * 200},
        {"start": 100.0, "end": 105.0, "text": "第二段" * 200},
        {"start": 200.0, "end": 205.0, "text": "第三段" * 200},
    ]
    # 制造超过 1 个分段：将每段扩到 > 5000 字以触发多块并发
    segs = [
        {"start": i * 30.0, "end": i * 30.0 + 10.0, "text": f"内容{i} " * 900}
        for i in range(6)
    ]
    seen_msgs: list[str] = []
    hub.synthesize_notes(
        course_name="测试课",
        primary_title="第一讲",
        time_slot="第1周",
        slides=slides,
        cleaned_segments=segs,
        hotwords=["测试"],
        progress=lambda _cur, _total, msg: seen_msgs.append(msg),
    )
    chunk_nums = [
        int(m.group(1))
        for msg in seen_msgs
        if (m := re.search(r"AI 笔记分段提炼 \((\d+)/(\d+)\)", msg))
    ]
    assert len(chunk_nums) >= 2
    assert chunk_nums == list(range(1, len(chunk_nums) + 1))

