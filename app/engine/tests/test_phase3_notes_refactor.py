from __future__ import annotations

import json
from pathlib import Path

from yanhe_engine.kernel.config import LlmPolicyConfig
from yanhe_engine.kernel.storage import LocalStore
from yanhe_engine.pipeline.model_hub import UnifiedModelHub
from yanhe_engine.pipeline.note_synthesizer import generate_structured_notes


def test_long_25000_char_lecture_lossless_chunking_and_wechat_prompt(monkeypatch) -> None:
    slides = []
    segments = []
    for i in range(1, 46):
        st = (i - 1) * 120.0
        en = st + 110.0
        ocr = f"第{i}页核心定理：矩阵特征分解第{i}步" if i < 45 else "第45页核心定理：奇异值分解压缩率边界"
        slides.append(
            {
                "slide_id": f"slide_{i:03d}",
                "ocr_text": ocr,
                "segments": [{"start_sec": st, "end_sec": en}],
            }
        )
        # ~560 chars per slide => 45 * 560 = 25,200+ chars
        body = (f"这一段重点讲解第{i}页的矩阵推导步骤与条件验证，" * 26)
        if i == 45:
            body += "特别提醒：奇异值分解压缩率边界是期末压轴大题。"
        segments.append({"start": st + 5.0, "end": en - 5.0, "text": body})

    # Trailing audio-only summary outside all slide windows
    segments.append(
        {
            "start": 5450.0,
            "end": 5490.0,
            "text": "最后五分钟纯语音总结：期末考试必考拉格朗日乘数法，大家务必复习。",
        }
    )
    total_chars = sum(len(s["text"]) for s in segments)
    assert total_chars > 25000

    hub = UnifiedModelHub(LlmPolicyConfig(enable_ai_notes=True), api_key="sk-test")
    captured_prompts: list[tuple[str, str]] = []

    def fake_chat(system: str, user: str, max_tokens: int = 2000, retries: int = 1) -> str:
        captured_prompts.append((system, user))
        if "分块提炼助手" in system:
            # Echo key markers from this chunk so we can verify 100% end-to-end retention
            kept = []
            for marker in ("奇异值分解压缩率边界", "期末考试必考拉格朗日乘数法", "[PPT_1]", "[PPT_45]", "[88:00]", "[90:50]"):
                if marker in user:
                    kept.append(f"- **{marker}**")
            return "\n".join(kept) if kept else "- **本段核心推导要点**"
        return "# 线性代数 — 特征值与奇异值\n\n## 核心总结\n\n" + user.split("：\n\n", 1)[-1]

    monkeypatch.setattr(hub, "_chat", fake_chat)

    md = hub.synthesize_notes(
        course_name="线性代数A",
        primary_title="特征值与奇异值",
        time_slot="第14周",
        slides=slides,
        cleaned_segments=segments,
        hotwords=["特征值", "奇异值分解", "拉格朗日乘数法"],
    )
    assert md is not None
    # 1. Verify prompts encourage structured hierarchy & visual diagrams (mermaid/tables)
    assert any("mermaid" in sys_p for sys_p, _ in captured_prompts)

    # 2. Verify lossless retention of Slide 45 and trailing audio-only summary
    assert "奇异值分解压缩率边界" in md
    assert "期末考试必考拉格朗日乘数法" in md
    assert "[PPT_45]" in md
    assert "[90:50]" in md
    print(
        f"\n[长课笔记对比] 输入总字数={total_chars} 字 (45页PPT+末尾纯语音) | "
        f"大模型分块调用={len(captured_prompts)} 次 | 第45页与末尾纯语音总结 100% 保留无截断"
    )


def test_local_fallback_notes_wechat_bullet_and_dual_anchors(tmp_path: Path) -> None:
    store = LocalStore(tmp_path)
    sess = store.session_paths("2026-2027-1", "高等数学", "第01讲")
    idx_path = sess.slides / "slides_index.json"
    idx_path.write_text(
        json.dumps(
            {
                "slides": [
                    {
                        "slide_id": "slide_001",
                        "ocr_text": "极限的定义\n无穷小量比较",
                        "segments": [{"start_sec": 65.0, "end_sec": 120.0}],
                    }
                ]
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    segs = [
        {"start": 70.0, "end": 80.0, "text": "这里注意无穷小阶数比较。"},
        {"start": 300.0, "end": 315.0, "text": "课后补充：下周交第一次作业。"},
    ]
    generate_structured_notes(
        session_paths=sess,
        slides_index_path=idx_path,
        cleaned_segments=segs,
        hotwords=["极限", "无穷小量"],
    )
    out = (sess.notes / "notes.md").read_text(encoding="utf-8")
    assert "- **极限的定义**" in out
    assert "`[01:10]` `[PPT_1]`" in out
    assert "下周交第一次作业" in out
    assert "`[05:00]`" in out


def test_chat_auto_continues_on_length_truncation(monkeypatch) -> None:
    hub = UnifiedModelHub(LlmPolicyConfig(enable_ai_notes=True), api_key="sk-test")
    calls: list[str] = []

    def fake_chat_once(system: str, user: str, **_kwargs):
        calls.append(user)
        if len(calls) == 1:
            return "## 第一部分\n- 前半部分内容写到60分钟处", "length"
        return "- 后半部分60到95分钟内容完整续写结束。", "stop"

    monkeypatch.setattr(hub, "_chat_once", fake_chat_once)
    out = hub._chat("sys", "请输出完整笔记", max_tokens=4096)
    assert len(calls) == 2
    assert "写到60分钟处" in out
    assert "60到95分钟内容完整续写结束" in out


def test_95min_lecture_chapter_wise_notes_and_progress(monkeypatch) -> None:
    slides = [
        {
            "slide_id": f"slide_{i:03d}",
            "ocr_text": f"第{i}页核心知识点",
            "segments": [{"start_sec": (i - 1) * 190.0, "end_sec": i * 190.0 - 5.0}],
        }
        for i in range(1, 31)
    ]
    segments = [
        {
            "start": (i - 1) * 190.0 + 10.0,
            "end": i * 190.0 - 10.0,
            "text": (f"第{i}段课堂讲解推导细节与例题演练，" * 22)
            + ("【95分钟压轴考点：非线性规划KKT条件】" if i == 30 else ""),
        }
        for i in range(1, 31)
    ]

    hub = UnifiedModelHub(LlmPolicyConfig(enable_ai_notes=True), api_key="sk-test")
    chapter_calls = 0

    def fake_chat(system: str, user: str, max_tokens: int = 2000, retries: int = 1) -> str:
        nonlocal chapter_calls
        if "分块提炼助手" in system:
            return "- 要点：[95分钟压轴考点：非线性规划KKT条件] `[91:50]` `[PPT_30]`" if "KKT条件" in user else "- 本段要点"
        if "章节笔记整理专家" in system:
            chapter_calls += 1
            return f"## 第{chapter_calls}章\n" + user.split("：\n\n", 1)[-1]
        return "# 最优化方法 — 完整课程导览"

    monkeypatch.setattr(hub, "_chat", fake_chat)
    progress_events: list[tuple[int, int, str]] = []
    md = hub.synthesize_notes(
        course_name="最优化方法",
        primary_title="无约束与约束优化",
        time_slot="第10周",
        slides=slides,
        cleaned_segments=segments,
        hotwords=["KKT条件", "梯度下降"],
        progress=lambda d, t, m: progress_events.append((d, t, m)),
    )
    assert md is not None
    assert chapter_calls >= 2
    assert "95分钟压轴考点：非线性规划KKT条件" in md
    assert "[PPT_30]" in md
    assert len(progress_events) >= 3
