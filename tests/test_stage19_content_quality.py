"""阶段 19 专项单元测试：校对时间单调修复、笔记轻度倒退修补防生肉、片尾下课闲聊过滤与 Mermaid 闭合。"""

from __future__ import annotations

import sys
from pathlib import Path

ENGINE_SRC = Path(__file__).resolve().parents[1] / "app" / "engine" / "src"
if str(ENGINE_SRC) not in sys.path:
    sys.path.insert(0, str(ENGINE_SRC))

from yanhe_engine.kernel.config import LlmPolicyConfig  # noqa: E402
from yanhe_engine.pipeline.asr_runner import sanitize_transcribed_segments  # noqa: E402
from yanhe_engine.pipeline.model_hub import (  # noqa: E402
    UnifiedModelHub,
    anchors_monotonic,
    repair_minor_anchor_inversions,
)


def test_proofread_transcript_guarantees_monotonic_timestamps(monkeypatch) -> None:
    """校对后即使两窗交界处存在轻微时间重叠，也必须由 monotonic_fix 拉直为严格递增。"""
    hub = UnifiedModelHub(LlmPolicyConfig(model="test-model"), api_key="test-key")
    segs = [
        {"start": 0.0, "end": 18.0, "text": "第一段介绍线性代数中的行列式定义与基本性质。"},
        {"start": 16.5, "end": 30.0, "text": "第二段介绍余子式和代数余子式的展开计算方法。"},
    ]

    def fake_proofread_window(self, source, *args, **kwargs):  # noqa: ANN001
        return source, "ok"

    monkeypatch.setattr(UnifiedModelHub, "_proofread_window", fake_proofread_window)
    cleaned, report = hub.proofread_transcript(segs, ["行列式"], course_name="线性代数", workers=1)
    assert report.windows_ok == 1
    assert len(cleaned) >= 2
    for i in range(1, len(cleaned)):
        assert cleaned[i]["start"] >= cleaned[i - 1]["end"]


def test_repair_minor_anchor_inversions_saves_note_from_raw_fallback() -> None:
    """小结中偶发引用前文时间戳时，应修补孤立回头锚点而非退回生肉。"""
    note = (
        "### 一、决策树基本原理\n"
        "- 信息增益衡量划分纯度提升 [05:12] [PPT_3]\n"
        "- 信息增益率修正多值偏好 [12:40] [PPT_5]\n"
        "### 二、本节对比小结\n"
        "- 回顾前文熵定义 [05:12]，剪枝可防止过拟合 [18:20] [PPT_8]"
    )
    assert anchors_monotonic(note) is False
    repaired = repair_minor_anchor_inversions(note)
    assert anchors_monotonic(repaired) is True
    assert "### 二、本节对比小结" in repaired
    assert "05:12" in repaired  # 保留可读时间文本而非暴力删句


def test_sanitize_drops_post_dismissal_chitchat_but_keeps_homework() -> None:
    """片尾宣布下课后隔长静音的闲聊应过滤，但不能误杀作业/考试提醒。"""
    segs = [
        {"start": 4900.0, "end": 4903.0, "text": "好，今天先讲到这里，下课。"},
        {"start": 4915.0, "end": 4917.0, "text": "老师再见"},
        {"start": 4920.0, "end": 4923.0, "text": "大家记得周五前交实验报告作业。"},
        {"start": 4935.0, "end": 4937.0, "text": "走吧走吧"},
    ]
    kept, dropped = sanitize_transcribed_segments(segs, total_duration=4950.0)
    kept_texts = [s["text"] for s in kept]
    assert "好，今天先讲到这里，下课。" in kept_texts
    assert "大家记得周五前交实验报告作业。" in kept_texts
    assert len(dropped) == 2
    assert all(d["reason"] == "片尾下课后闲聊" for d in dropped)


def test_close_unclosed_fences_closes_dangling_mermaid() -> None:
    """未闭合的 mermaid 代码块必须被自动闭合，防止吞掉后续章节。"""
    raw = "## 概览\n```mermaid\nflowchart LR\nA --> B"
    closed = UnifiedModelHub._close_unclosed_fences(raw)
    assert closed.count("```") == 2
