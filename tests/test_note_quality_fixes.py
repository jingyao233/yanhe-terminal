from __future__ import annotations

from yanhe_engine.kernel.config import LlmPolicyConfig
from yanhe_engine.pipeline.model_hub import UnifiedModelHub
from yanhe_engine.pipeline.note_chunks import (
    anchors_monotonic,
    renumber_note_h2_headings,
    reorder_chapters_monotonic,
    repair_all_anchor_inversions,
)


def test_repair_all_anchor_inversions_handles_more_than_two_inversions() -> None:
    md = (
        "## 一、核心概念\n"
        "- 要点 A [30:10] [PPT_16]\n"
        "- 要点 B [28:16] [PPT_16]\n"
        "- 要点 C [29:05] [PPT_16]\n"
        "- 要点 D [29:50] [PPT_16]\n"
        "- 要点 E [35:00] [PPT_17]\n"
    )
    assert not anchors_monotonic(md)
    repaired = repair_all_anchor_inversions(md)
    assert anchors_monotonic(repaired)
    assert "要点 B 28:16" in repaired
    assert "要点 C 29:05" in repaired
    assert "要点 D 29:50" in repaired
    assert "[30:10]" in repaired and "[35:00]" in repaired


def test_synthesize_notes_never_falls_back_to_raw_when_ai_returns_out_of_order(monkeypatch) -> None:
    hub = UnifiedModelHub(LlmPolicyConfig(base_url="http://localhost", model="test"), "test-key")

    def fake_chat(system: str, user: str, max_tokens: int = 2000, retries: int = 1) -> str:
        # 故意返回带 4 处时间戳倒退的 AI 笔记，验证不再退回生肉原文
        return (
            "## 一、Transformer 结构\n"
            "- 编码器 [30:10] [PPT_1]\n"
            "- 位置编码 [28:16] [PPT_1]\n"
            "- 残差连接 [29:05] [PPT_1]\n"
            "- 前馈网络 [29:50] [PPT_1]\n"
            "- 总结 [35:00] [PPT_1]\n"
        )

    monkeypatch.setattr(hub, "_chat", fake_chat)
    slides = [{"slide_id": 1, "start_sec": 0.0, "end_sec": 2400.0, "ocr_text": "Transformer"}]
    # 超过 5000 字触发多块并发 + 章节精修路径
    segs = [
        {"start": 1696.0 + i * 30.0, "end": 1705.0 + i * 30.0, "text": f"这边是encoder第{i}部分，" * 300}
        for i in range(6)
    ]
    md = hub.synthesize_notes(
        course_name="人工智能",
        primary_title="Transformer",
        time_slot="第12周",
        slides=slides,
        cleaned_segments=segs,
        hotwords=["Transformer"],
    )
    assert md is not None
    assert "课件内容：" not in md
    assert "讲解实录：" not in md
    assert "Transformer 结构" in md
    assert anchors_monotonic(md)


def test_reorder_chapters_monotonic_allows_minor_overlap() -> None:
    ch1 = "## 一、前面章节\n- 内容 [00:10] [PPT_1]\n- 结尾 [90:00] [PPT_64]"
    ch2 = "## 五、传统开发范式\n- 开头 [89:19] [PPT_65]\n- 结尾 [118:40] [PPT_77]"
    ch3 = "## 十、智能体\n- 开头 [119:00] [PPT_78]\n- 结尾 [145:20] [PPT_112]"
    ordered, moved = reorder_chapters_monotonic([ch1, ch2, ch3])
    assert moved == 0
    assert ordered == [ch1, ch2, ch3]


def test_renumber_note_h2_headings_continuous_and_skips_code_blocks() -> None:
    md = (
        "# 课程总览\n\n"
        "## 核心考点与知识框架\n\n"
        "## 一、生成式 AI\n\n"
        "## 二、GAN\n\n"
        "```markdown\n"
        "## 一、代码块里的标题不能改\n"
        "```\n\n"
        "## 一、传统开发范式\n\n"
        "## 五、智能体\n"
    )
    res = renumber_note_h2_headings(md)
    assert "## 核心考点与知识框架" in res
    assert "## 一、生成式 AI" in res
    assert "## 二、GAN" in res
    assert "## 三、传统开发范式" in res
    assert "## 四、智能体" in res
    assert "## 一、代码块里的标题不能改" in res
