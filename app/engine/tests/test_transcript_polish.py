"""Tests for transcript polishing / AI proofreading (D02/D03 + paragraph-level LLM review)."""

from __future__ import annotations

import json
from pathlib import Path

from yanhe_engine.kernel.config import LlmPolicyConfig
from yanhe_engine.pipeline.model_hub import UnifiedModelHub, course_term_hints
from yanhe_engine.pipeline.transcript_polish import (
    align_proofread_output,
    build_windows,
    clean_disfluency,
    ensure_sentence_end,
    is_plausible_proofread,
    normalize_punctuation,
    polish_segments,
    polish_text,
    render_transcript_text,
    sanitize_model_output,
    sanitize_segment_times,
    split_sentences,
    strip_model_annotations,
    to_simplified_chinese,
    traditional_ratio,
)


def test_punctuation_repair() -> None:
    raw = "那么这是主要的一些科研的情况,，那么因为教学是非常重要的一个工作,，，老师们也都非常的重视,,"
    out = normalize_punctuation(raw)
    assert ",，" not in out and ",," not in out
    assert "情况，那么" in out
    assert out.endswith("重视")

    spaced = "我们 今天 讲 行列式 。 下一节 讲 矩阵"
    cleaned = normalize_punctuation(spaced)
    assert "我们今天讲行列式。" in cleaned
    assert " 。" not in cleaned


def test_clean_disfluency_collapses_tight_whisper_repetition_loop() -> None:
    loop = "不同的这种" * 20 + "的这。"
    out = clean_disfluency(loop)
    assert out == "不同的这种。"


def test_disfluency_cleanup() -> None:
    raw = "就是就是，我们这个这个，呃，一共这个书分，这个。"
    out = clean_disfluency(raw)
    assert "就是就是" not in out
    assert "这个这个" not in out
    assert "呃" not in out
    assert "一共这个书分" in out


def test_traditional_to_simplified() -> None:
    assert to_simplified_chinese("模塊與遺傳指導") == "模块与遗传指导"
    assert to_simplified_chinese("神經網路訓練架構") == "神经网络训练架构"
    assert to_simplified_chinese("資料庫與伺服器") == "数据库与服务器"
    assert traditional_ratio("模块") == 0.0
    assert traditional_ratio("模塊") > 0.4


def test_sentence_split_and_terminators() -> None:
    sentences = split_sentences("第一句。第二句！第三句没有标点")
    assert sentences == ["第一句。", "第二句！", "第三句没有标点"]

    long_text = "今天我们讲解傅里叶级数，" * 12
    parts = split_sentences(long_text)
    assert len(parts) > 1
    assert all(len(p) <= 130 for p in parts)

    assert ensure_sentence_end("这句话有逗号，") == "这句话有逗号。"
    assert ensure_sentence_end("已经结束。") == "已经结束。"


def test_render_transcript_uses_paragraphs() -> None:
    segments = [
        {"start": 0, "end": 5, "text": "第一段第一句", "para": 0},
        {"start": 5, "end": 9, "text": "第一段第二句。", "para": 0},
        {"start": 12, "end": 18, "text": "第二段第一句", "para": 1},
    ]
    text = render_transcript_text(segments)
    paragraphs = text.split("\n\n")
    assert len(paragraphs) == 2
    assert paragraphs[0] == "第一段第一句。第一段第二句。"
    assert paragraphs[1] == "第二段第一句。"
    assert "。 。" not in text


def test_build_windows_respects_budget() -> None:
    segments = [{"start": i * 10.0, "end": i * 10.0 + 9, "text": "字" * 300} for i in range(5)]
    windows = build_windows(segments, target_chars=700, max_segments=14)
    assert len(windows) == 2
    assert sum(len(w) for w in windows) == 5
    assert all(len(w) <= 14 for w in windows)
    # Each window closes as soon as the character budget is reached.
    assert sum(len(str(s["text"])) for s in windows[0]) >= 700


def test_align_output_maps_timestamps_and_paragraphs() -> None:
    window = [
        {"start": 0.0, "end": 10.0, "text": "第一段的第一句话，内容比较长一些。"},
        {"start": 10.0, "end": 20.0, "text": "第一段的第二句话，内容同样比较长。"},
        {"start": 20.0, "end": 30.0, "text": "第二段的第一句话，内容也比较长。"},
    ]
    output = "第一段的第一句话内容比较长一些。第一段的第二句话内容同样比较长。\n\n第二段的第一句话内容也比较长。"
    aligned = align_proofread_output(window, output, para_start=0)
    assert len(aligned) == 3
    assert [s["start"] for s in aligned] == sorted(s["start"] for s in aligned)
    for seg in aligned:
        assert 0.0 <= seg["start"] <= 31.0
        assert seg["end"] > seg["start"]
    assert aligned[-1]["para"] >= aligned[0]["para"]
    assert "第二段" in aligned[-1]["text"]


def test_quality_gate() -> None:
    source = "这个就叫密码子扩展，比如说我们现有的三种，就是终止密码子，另外两种给它空出来。" * 2
    ok, reason = is_plausible_proofread(source, source)
    assert ok and reason == "ok"

    truncated, reason = is_plausible_proofread(source, "这个就叫密码子扩展。")
    assert not truncated and reason.startswith("content_lost")

    meta, reason = is_plausible_proofread(source, "```\n" + source + "\n```")
    assert not meta and reason == "meta_or_fence"

    self_talk, reason = is_plausible_proofread(source, source + "Crick 和沃森？不，克拉纳和伊隆德。")
    assert not self_talk and reason == "self_talk"

    # Correcting garbled ASR pseudo-English must NOT be treated as dropping terms.
    garbled = "重要的科学家叫Sunger，和Volk合作的Cree也提出了中心法则。" * 3
    corrected = "重要的科学家叫Sanger，和Volk合作的Crick也提出了中心法则。" * 3
    assert is_plausible_proofread(garbled, corrected)[0] is True

    expanded, reason = is_plausible_proofread(
        "这是一段比较长的课堂讲解内容，用来测试内容膨胀检测是否生效，"
        "长度必须超过四十个汉字，否则比例检测会被跳过，这里再多写一些内容做保证。",
        "这是一段比较长的课堂讲解内容，用来测试内容膨胀检测是否生效，"
        "长度必须超过四十个汉字，否则比例检测会被跳过，这里再多写一些内容做保证。" * 3,
    )
    assert not expanded and reason.startswith("content_expanded")


def test_sanitize_model_output() -> None:
    assert sanitize_model_output("```text\n第一段。\n\n第二段。\n```") == "第一段。\n\n第二段。"
    assert sanitize_model_output("整理后：第一段。") == "第一段。"
    assert sanitize_model_output("“第一段。”") == "第一段。"


def test_sanitize_segment_times_shrinks_outlier() -> None:
    segments = [
        {"start": 0.0, "end": 447.0, "text": "字" * 70},
        {"start": 447.24, "end": 464.62, "text": "字" * 78},
    ]
    fixed = sanitize_segment_times(segments)
    assert fixed[0]["end"] < 60
    assert fixed[1]["end"] == 464.62


def test_polish_segments_splits_sentences_and_keeps_order() -> None:
    segments = [
        {"start": 0.0, "end": 12.0, "text": "第一句。第二句没有标点"},
        {"start": 12.5, "end": 20.0, "text": "第三句。"},
    ]
    out = polish_segments(segments)
    assert [s["text"] for s in out] == ["第一句。", "第二句没有标点。", "第三句。"]
    assert out[0]["start"] == 0.0
    assert out[1]["start"] >= out[0]["end"]
    assert out[-1]["end"] <= 20.0


class _FakeHub(UnifiedModelHub):
    """Test double: bypasses network but keeps the real guard/alignment pipeline."""

    def __init__(self, replies: list[str]) -> None:
        super().__init__(LlmPolicyConfig(), "test-key")
        self.replies = list(replies)
        self.calls = 0

    def _chat(self, system: str, user: str, **kwargs: object) -> str:  # type: ignore[override]
        self.calls += 1
        if self.replies:
            return self.replies.pop(0)
        return ""

    @property
    def is_ready(self) -> bool:
        return True


def _demo_segments() -> list[dict[str, object]]:
    return [
        {"start": 0.0, "end": 10.0, "text": "这个就叫密码脂扩展，比如说我们打现有的三种，就是中指密砂脂。"},
        {"start": 10.0, "end": 20.0, "text": "另外两种我给它空出来，让它编乱，我所能够让它插入到一些蛋白纸中。"},
    ]


def test_proofread_transcript_applies_good_output() -> None:
    good = (
        "这个就叫密码子扩展，比如说我们现有的三种，就是终止密码子。"
        "另外两种我给它空出来，让它编码，我所能够让它插入到一些蛋白质中。"
    )
    hub = _FakeHub([good])
    segments, report = hub.proofread_transcript(_demo_segments(), ["密码子", "蛋白质"], workers=1)
    assert report.windows_total == 1
    assert report.windows_ok == 1 and report.windows_failed == 0
    assert report.did_apply
    joined = "".join(str(s["text"]) for s in segments)
    assert "密码子扩展" in joined and "终止密码子" in joined and "蛋白质" in joined
    assert "密码脂" not in joined
    assert [s["start"] for s in segments] == sorted(s["start"] for s in segments)


def test_proofread_transcript_falls_back_without_losing_content() -> None:
    hub = _FakeHub(["抱歉，我无法完成这个请求。"])
    segments, report = hub.proofread_transcript(_demo_segments(), [], workers=1)
    assert report.windows_failed == 1
    assert report.windows_ok == 0
    assert report.error
    joined = "".join(str(s["text"]) for s in segments)
    # Deterministic fallback keeps every character of the original ASR text.
    assert "密码脂扩展" in joined and "蛋白纸" in joined


def test_proofread_transcript_truncated_output_is_rejected() -> None:
    hub = _FakeHub(["这个就叫密码子扩展。"])
    segments, report = hub.proofread_transcript(_demo_segments(), [], workers=1)
    assert report.windows_ok == 0
    assert report.windows_failed == 1
    reason = report.failures[0]["reason"] if report.failures else ""
    assert reason.startswith(("content_lost", "empty_output"))


def test_proofread_without_key_returns_input() -> None:
    hub = UnifiedModelHub(LlmPolicyConfig(), "")
    segments, report = hub.proofread_transcript(_demo_segments(), [], workers=1)
    assert not report.enabled
    assert [s["text"] for s in segments] == [s["text"] for s in _demo_segments()]


def test_polish_text_never_returns_placeholder_chars() -> None:
    out = polish_text("这段有一个坏字符：\ufffd，还有\u0007控制符。")
    assert "\ufffd" not in out and "\u0007" not in out
    assert "坏字符" in out


def test_model_annotations_are_stripped() -> None:
    raw = "这里说到了应抗态论语（此处术语识别不确定，保留原字串），然后继续讲注意力机制。"
    out = strip_model_annotations(raw)
    assert "保留原字串" not in out and "不确定" not in out
    assert "然后继续讲注意力机制" in out
    # Punctuation left dangling by the removal is repaired rather than doubled.
    assert "，。" not in out
    cleaned = polish_text(raw)
    assert "（此处" not in cleaned


def test_term_glossary_and_course_hints(tmp_path: Path) -> None:
    from yanhe_engine.pipeline.asr_cleanup import TermGlossary

    glossary = TermGlossary.load_with_builtin()
    fixed, pairs = glossary.apply("这里讲中止密码子，还有蛋白纸和氨基栓。")
    assert "终止密码子" in fixed and "中止密码子" not in fixed
    assert "蛋白质" in fixed and "氨基酸" in fixed
    assert len(pairs) >= 3

    custom = tmp_path / "glossary.json"
    custom.write_text(json.dumps({"求导树": "求导树", "雅克比": "雅可比"}, ensure_ascii=False), encoding="utf-8")
    merged = TermGlossary.load_with_builtin(custom)
    assert merged.apply("雅克比矩阵")[0] == "雅可比矩阵"

    assert "终止密码子" in course_term_hints("生命科学基础A")
    assert "Transformer" in course_term_hints("人工智能与计算科学A")
    assert course_term_hints("") == []
    assert course_term_hints("体育") == []


def test_proofread_applies_glossary() -> None:
    from yanhe_engine.pipeline.asr_cleanup import TermGlossary

    segments = [{"start": 0.0, "end": 12.0, "text": "这里讲中止密码子，还有蛋白纸。"}]
    hub = _FakeHub(["这里讲中止密码子，还有蛋白纸。"])
    glossary = TermGlossary.load_with_builtin()
    out, report = hub.proofread_transcript(segments, [], workers=1, glossary=glossary)
    joined = "".join(str(s["text"]) for s in out)
    assert "终止密码子" in joined and "中止密码子" not in joined
    assert "蛋白质" in joined
    assert report.glossary_fixes >= 2
    assert report.course_name == ""


def test_slide_context_matching() -> None:
    window = [{"start": 100.0, "end": 220.0, "text": "x"}]
    blocks = [
        {"start": 0.0, "end": 50.0, "text": "上一张幻灯片"},
        {"start": 90.0, "end": 210.0, "text": "终止密码子 氨基酸"},
    ]
    ctx = UnifiedModelHub._slide_context(blocks, window)
    assert "终止密码子" in ctx and "上一张" not in ctx


def test_reproof_endpoint_writes_back(tmp_path: Path, monkeypatch) -> None:
    from fastapi.testclient import TestClient

    import yanhe_engine.server as server
    from yanhe_engine.kernel.storage import LocalStore
    from yanhe_engine.pipeline.model_hub import ProofreadReport

    session = tmp_path / "2026-2027-1" / "测试课程" / "第1讲"
    (session / "transcript").mkdir(parents=True)
    segments = [
        {"start": 0.0, "end": 9.0, "text": "这个就叫密码脂扩展。", "raw_text": "这个就叫密码脂扩展。"},
        {"start": 9.0, "end": 18.0, "text": "另外两种给它空出来。", "raw_text": "另外两种给它空出来。"},
    ]
    cleaned_json = session / "transcript" / "transcript_cleaned.json"
    cleaned_json.write_text(json.dumps(segments, ensure_ascii=False), encoding="utf-8")

    monkeypatch.setattr(server, "store", LocalStore(tmp_path))
    monkeypatch.setattr(server.secret_store, "get_llm_api_key", lambda: "test-key")

    def fake_proofread(self, segs, hotwords, **kwargs):
        out = [
            {"start": s["start"], "end": s["end"], "text": "这个就叫密码子扩展。", "para": 0}
            for s in segs
        ]
        return out, ProofreadReport(enabled=True, windows_total=1, windows_ok=1, segments_after=len(out))

    monkeypatch.setattr(UnifiedModelHub, "proofread_transcript", fake_proofread)

    client = TestClient(server.app)
    res = client.post("/api/transcript/reproof", json={"session_dir": str(session)})
    assert res.status_code == 200
    payload = res.json()
    assert payload["report"]["windows_ok"] == 1

    saved = json.loads(cleaned_json.read_text(encoding="utf-8"))
    assert saved[0]["text"] == "这个就叫密码子扩展。"
    txt = (session / "transcript" / "transcript_cleaned.txt").read_text(encoding="utf-8")
    assert "密码子扩展" in txt
    assert (session / "transcript" / "proofread_report.json").exists()

    # Sessions outside the storage root must be rejected.
    outside = tmp_path.parent / "outside-session"
    outside.mkdir(exist_ok=True)
    denied = client.post("/api/transcript/reproof", json={"session_dir": str(outside)})
    assert denied.status_code == 403


def test_clean_disfluency_prompt_variants_and_single_token_spam() -> None:
    from yanhe_engine.pipeline.asr_engines import dedup_and_merge_segments
    from yanhe_engine.pipeline.transcript_polish import clean_disfluency

    assert clean_disfluency("请使用标准体中文字, 请使") == ""
    assert "北大清华" in clean_disfluency("请使用标准体中文，我们也在积极地去吸引北大清华的同学")
    assert clean_disfluency("0, 0, 0, 0, 0, 0, 0, 0") == ""
    assert "S7" in clean_disfluency("当S7-S7-S7-S7-S7-S7")
    assert clean_disfluency("S7-S7-S7-S7-S7-S7").count("S7") == 1
    # Normal numbers and sequences must remain untouched.
    assert "2024" in clean_disfluency("到2024年我们有1, 2, 3三项")

    segs = dedup_and_merge_segments(
        [
            {"start": 0.0, "end": 5.0, "text": "请使用标准体中文章，请使用标点"},
            {"start": 5.0, "end": 10.0, "text": "0, 0, 0, 0, 0, 0"},
            {"start": 10.0, "end": 15.0, "text": "这个就叫凸函数的切线判别法。"},
        ]
    )
    assert len(segs) == 1
    assert segs[0]["text"] == "这个就叫凸函数的切线判别法。"
