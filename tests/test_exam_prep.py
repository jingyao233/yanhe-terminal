"""Tests for Exam Prep Center: compact note distillation, batching, progress, cheatsheet, and export."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi import HTTPException

ENGINE_SRC = Path(__file__).resolve().parents[1] / "app" / "engine" / "src"
if str(ENGINE_SRC) not in sys.path:
    sys.path.insert(0, str(ENGINE_SRC))

from yanhe_engine.kernel import exam_prep
from yanhe_engine.kernel.config import LlmPolicyConfig
from yanhe_engine.kernel.runtime import ctx
from yanhe_engine.kernel.session_service import read_session_detail
from yanhe_engine.pipeline.model_hub import UnifiedModelHub


def _make_session(course_dir: Path, name: str, notes_text: str | None = None) -> Path:
    sdir = course_dir / name
    (sdir / "notes").mkdir(parents=True, exist_ok=True)
    (sdir / "slides").mkdir(parents=True, exist_ok=True)
    (sdir / "transcript").mkdir(parents=True, exist_ok=True)
    (sdir / "media").mkdir(parents=True, exist_ok=True)
    (sdir / "meta.json").write_text(
        json.dumps({"course_name": course_dir.name, "primary_title": name}, ensure_ascii=False),
        encoding="utf-8",
    )
    if notes_text is not None:
        (sdir / "notes" / "notes.md").write_text(notes_text, encoding="utf-8")
    return sdir


def test_synthesize_compact_notes_strips_anchors_and_respects_custom_focus():
    hub = UnifiedModelHub(LlmPolicyConfig(model="qwen3.5-flash"), api_key="sk-test-key")
    captured: list[tuple[str, str]] = []

    def fake_chat(system: str, user: str, max_tokens: int = 4096, retries: int = 2) -> str:
        captured.append((system, user))
        return (
            "## 1. 一句话主线与知识脉络\n"
            "**A* 搜索**结合真实代价与启发估计。[12:34] [PPT_5]\n\n"
            "## 5. 闭卷自测提问\n"
            "1. **Q1：** A* 何时保证最优？\n"
            "   > **参考答案：** 启发函数 **可采纳**（不高估）。[45:10] [PPT_18–20]"
        )

    hub._chat = fake_chat  # type: ignore[method-assign]
    res = hub.synthesize_compact_notes(
        course_name="人工智能与计算科学",
        session_label="第3周 启发式搜索",
        notes_markdown="# 原稿\n这是长笔记 [01:20] [PPT_1]\n详细内容...",
        density="derivation",
        custom_focus="重点保留 A* 可采纳性证明",
    )
    out = res["markdown"]
    assert "[12:34]" not in out
    assert "[PPT_5]" not in out
    assert "[45:10]" not in out
    assert "[PPT_18" not in out
    assert "**A* 搜索**" in out
    assert "重点保留 A* 可采纳性证明" in captured[0][0]
    assert "硬核深挖" in captured[0][1]
    assert res["effective_chars"] > 0
    assert "elapsed_sec" in res and "api_usage" in res


def test_count_effective_chars_ignores_code_fences_and_md_syntax():
    md = (
        "# 标题\n\n"
        "```h5\n<div>lots of html code here</div>\n```\n\n"
        "**核心**：==状态空间== 搜索与 Transformer 模型 $\\frac{1}{2}$ [PPT_12]。"
    )
    # 13 CJK chars ("标题核心状态空间搜索与模型") + 3 alphanumeric tokens ("Transformer", "1", "2") = 16
    assert UnifiedModelHub.count_effective_chars(md) == 16


def test_dedup_h2_and_sanitize_truncated_h5():
    raw = (
        "## 3. 交互式原理图解\n"
        "```h5\n<svg></svg><script>const x=1;\n```\n"
        "## 4. 必背公式\n内容A\n"
        "## 4. 必背公式与例题\n内容B更完整"
    )
    sanitized = UnifiedModelHub._dedup_h2_sections(UnifiedModelHub._sanitize_h5_fences(raw))
    assert sanitized.count("## 4.") == 1
    assert "内容A" not in sanitized and "内容B更完整" in sanitized
    assert "<script>const x=1;" not in sanitized
    assert "交互图解生成未完整闭合" in sanitized


def test_unescape_prose_asterisks_keeps_math_and_code():
    raw = "学习 **A\\* 算法**，公式 $h(n) \\le h^*(n)$，代码 `a\\*b`。"
    cleaned = UnifiedModelHub._unescape_prose_asterisks(raw)
    assert "**A* 算法**" in cleaned
    assert "$h(n) \\le h^*(n)$" in cleaned
    assert "`a\\*b`" in cleaned


def test_extract_syllabus_from_pdf():
    import img2pdf
    from PIL import Image
    import io

    # 1. Scanned image-only PDF raises clear Chinese guidance
    buf = io.BytesIO()
    Image.new("RGB", (60, 60), (255, 255, 255)).save(buf, format="PNG")
    blank_pdf = img2pdf.convert(buf.getvalue())
    with pytest.raises(HTTPException) as exc_info:
        exam_prep.extract_syllabus_from_upload("scan.pdf", blank_pdf)
    assert "扫描版" in exc_info.value.detail

    # 2. Text PDF extracts text cleanly
    fake_tp = type("TP", (), {"get_text_range": lambda self: "第一章 绪论\n第二章 搜索", "close": lambda self: None})()
    fake_page = type("Page", (), {"get_textpage": lambda self: fake_tp, "close": lambda self: None})()

    class FakePdfDoc:
        def __init__(self, _raw): pass
        def __len__(self): return 1
        def __getitem__(self, _idx): return fake_page
        def close(self): pass

    with patch("pypdfium2.PdfDocument", FakePdfDoc):
        extracted = exam_prep.extract_syllabus_from_upload("syllabus.pdf", b"%PDF-1.4")
    assert "第一章 绪论" in extracted


def test_compact_generation_keeps_original_notes_untouched(tmp_path: Path):
    course_dir = tmp_path / "2026-2027-1" / "人工智能与计算科学"
    original = "# 原版详尽笔记\n\n## 第一章\n这里有很多详细推导 [10:00] [PPT_2]。"
    sdir = _make_session(course_dir, "第1周", original)

    hub = UnifiedModelHub(LlmPolicyConfig(model="qwen3.5-flash"), api_key="sk-test-key")
    hub._chat = lambda system, user, max_tokens=4096, retries=2: "## 1. 一句话主线与知识脉络\n核心结论。"  # type: ignore[method-assign]

    res = exam_prep.generate_session_compact_note(sdir, density="concise", hub=hub)
    assert res["status"] == "generated"
    assert (sdir / "notes" / "notes.md").read_text(encoding="utf-8") == original
    assert (sdir / "notes" / "notes_compact.md").exists()

    with patch.object(type(ctx), "store", property(lambda _self: type("S", (), {"root": tmp_path})())):
        detail = read_session_detail(str(sdir))
    assert detail["notes_markdown"].replace("\r\n", "\n") == original
    assert "核心结论" in detail["notes_compact_markdown"]


def test_overview_progress_batch_and_export(tmp_path: Path):
    course_dir = tmp_path / "2026-2027-1" / "人工智能与计算科学"
    s1 = _make_session(course_dir, "第1周", "第一周笔记内容")
    s2 = _make_session(course_dir, "第2周", "第二周笔记内容")
    _make_session(course_dir, "第3周", None)  # No notes yet

    # Pre-create compact for s1 so batch skips it
    (s1 / "notes" / "notes_compact.md").write_text("# 第1周浓缩\n内容1", encoding="utf-8")

    hub = UnifiedModelHub(LlmPolicyConfig(model="qwen3.5-flash"), api_key="sk-test-key")
    hub._chat = lambda system, user, max_tokens=4096, retries=2: "## 1. 一句话主线与知识脉络\n批量汇总结果"  # type: ignore[method-assign]

    batch_res = exam_prep.batch_generate_course_compact(course_dir, overwrite=False, hub=hub)
    assert batch_res["total"] == 1
    assert batch_res["succeeded"] == 1
    assert (s2 / "notes" / "notes_compact.md").exists()

    # Save progress & invalid date check
    with pytest.raises(HTTPException):
        exam_prep.save_course_exam_progress(course_dir, exam_date="2026/12/30")

    exam_prep.save_course_exam_progress(
        course_dir,
        exam_date="2026-12-30",
        session_folder="第1周",
        review_status="mastered",
    )
    ov = exam_prep.get_course_exam_overview(course_dir)
    assert ov["exam_date"] == "2026-12-30"
    assert ov["exam_date_source"] == "manual"
    assert len(ov["sessions"]) == 3
    assert ov["sessions"][0]["review_status"] == "mastered"
    assert ov["sessions"][1]["has_compact"] is True
    assert ov["sessions"][2]["has_notes"] is False

    # Cheatsheet & bundle export
    cs = exam_prep.generate_course_cheatsheet(course_dir, hub=hub)
    assert cs["source_count"] == 2
    assert "全课考前总公式与速查表" in cs["cheatsheet_markdown"]

    bundle = exam_prep.export_course_compact_bundle(course_dir)
    assert bundle["count"] == 3
    assert Path(bundle["path"]).exists()


def test_dedup_h3_drops_earlier_truncated_block():
    raw = (
        "## 4. 必背公式、成立前提与典型例题\n\n"
        "### 4.1 核心公式与成立前提\n\n"
        "| 公式 | 含义 |\n|---|---|\n| $P$ | 半截 |\n\n"
        "### 4.1 核心公式与成立前提\n\n"
        "| 公式 | 含义 |\n|---|---|\n| $P\\rightarrow Q$ | 完整公式 |\n\n"
        "### 4.2 典型例题\n例题正文"
    )
    cleaned = UnifiedModelHub._dedup_h2_sections(raw)
    assert cleaned.count("### 4.1 核心公式与成立前提") == 1
    assert "半截" not in cleaned
    assert "完整公式" in cleaned
    assert "### 4.2 典型例题" in cleaned


def test_extract_cheatsheet_source_strips_h5_and_quiz_keeps_formulas_and_traps():
    sample = (
        "## 1. 考情主线与知识地图\n主线内容\n\n"
        "## 2. 核心考点精讲与对比矩阵\n" + ("考点" * 1800) + "\n\n"
        "## 3. 交互式原理图解\n```h5\n<div><svg></svg><script>alert(1)</script></div>\n```\n\n"
        "## 4. 必背公式、成立前提与典型例题\n核心公式：$E=mc^2$\n\n"
        "## 5. 命题陷阱红榜\n1. 易错点：不要漏掉前提\n\n"
        "## 6. 闭卷实战自测\n1. **Q1：** 这道题不该出现在总速查表里？"
    )
    extracted = UnifiedModelHub._extract_cheatsheet_source(sample, max_chars=5500)
    assert "<div><svg>" not in extracted
    assert "交互式原理图解" not in extracted
    assert "闭卷实战自测" not in extracted
    assert "核心公式：$E=mc^2$" in extracted
    assert "命题陷阱红榜" in extracted


def test_sanitize_h5_fences_never_leaks_next_block():
    raw = (
        "### 3.3 残差结构\n"
        "```h5\n"
        "<div>broken</div>\n"
        "<script>const a = 1;\n"
        "```h5\n"
        "<div class=\"h5-ctrl\">ok</div><svg></svg><script>const b = 2;</script>\n"
        "```"
    )
    cleaned = UnifiedModelHub._sanitize_h5_fences(raw)
    assert cleaned.count("```h5") == 1
    assert "<div>broken</div>" not in cleaned
    assert "交互图解生成未完整闭合" in cleaned
    assert '<div class="h5-ctrl">ok</div><svg></svg><script>const b = 2;</script>' in cleaned


def test_subject_style_detection_and_prompt_routing():
    assert UnifiedModelHub._detect_subject_style("数学分析I") == "math"
    assert UnifiedModelHub._detect_subject_style("宪法法律") == "humanities"
    assert UnifiedModelHub._detect_subject_style("机械工程基础I") == "engineering"
    assert UnifiedModelHub._detect_subject_style("生命科学基础A") == "science"
    assert UnifiedModelHub._detect_subject_style("人工智能与计算科学A") == "logic"
    assert UnifiedModelHub._detect_subject_style("大学体育与健康") == "general"

    hub = UnifiedModelHub(LlmPolicyConfig(model="qwen3.5-flash"), api_key="sk-test-key")
    prompts: list[str] = []

    def fake_chat(system: str, user: str, max_tokens: int = 4096, retries: int = 2) -> str:
        prompts.append(system)
        return "## 1. 考情主线与知识地图\n对照 [PPT_12] 查看机构简图 [05:10]。"

    hub._chat = fake_chat  # type: ignore[method-assign]

    res_law = hub.synthesize_compact_notes(
        course_name="宪法法律",
        session_label="第10周",
        notes_markdown="宪法概念 [01:00] [PPT_2]",
    )
    assert res_law["subject_style"] == "humanities"
    assert any("法学/思政背诵型" in p for p in prompts)
    assert "[PPT_12]" not in res_law["markdown"]

    res_mech = hub.synthesize_compact_notes(
        course_name="机械工程基础I",
        session_label="第10周",
        notes_markdown="机构简图 [01:00] [PPT_12]",
    )
    assert res_mech["subject_style"] == "engineering"
    assert "[PPT_12]" in res_mech["markdown"]
    assert "[05:10]" not in res_mech["markdown"]


def test_dedup_h2_normalizes_decimal_subheadings_and_keeps_richest_h3():
    raw = (
        "## 2. 核心考点精讲\n\n"
        "### 2.1 考点一\n内容一\n\n"
        "## 2.17 原动机分类\n详细内容应该留在第二节里\n\n"
        "## 4. 核心公式\n\n"
        "### 4.1 公式表\n完整内容很多字这里保留下来\n\n"
        "### 4.1 公式表\n"
    )
    cleaned = UnifiedModelHub._dedup_h2_sections(raw)
    assert not any(ln.startswith("## 2.17") for ln in cleaned.splitlines())
    assert "### 2.17 原动机分类" in cleaned
    assert cleaned.count("### 4.1 公式表") == 1
    assert "完整内容很多字这里保留下来" in cleaned


def test_synthesize_compact_notes_map_reduces_long_lectures():
    hub = UnifiedModelHub(LlmPolicyConfig(model="qwen3.5-flash"), api_key="sk-test-key")
    calls: list[str] = []

    def fake_chat(system: str, user: str, max_tokens: int = 4096, retries: int = 2) -> str:
        calls.append(user)
        if "片段" in system or "第 " in user[:80]:
            return "片段提炼核心：中段必考公式 Y=KX。"
        return "## 1. 考情主线与知识地图\n已整合中段必考公式 Y=KX。"

    hub._chat = fake_chat  # type: ignore[method-assign]
    long_note = ("开头内容\n\n" * 3500) + "中段核心考点\n\n" + ("结尾内容\n\n" * 3500)
    assert len(long_note) > 38000
    res = hub.synthesize_compact_notes(
        course_name="专业导论",
        session_label="第8周",
        notes_markdown=long_note,
    )
    assert len(calls) >= 3  # >=2 map chunks + 1 final reduce
    assert "中段必考公式" in res["markdown"]


def test_syllabus_persistence_and_gentle_bias_prompt(tmp_path: Path):
    course_dir = tmp_path / "2026-2027-1" / "人工智能与计算科学A"
    sdir = _make_session(course_dir, "第10周", "# 知识表示\n谓词逻辑与语义网络。")

    saved = exam_prep.save_course_syllabus(course_dir, "第四章 符号智能：一阶谓词逻辑与知识推理")
    assert saved["has_syllabus"] is True
    ov = exam_prep.get_course_exam_overview(course_dir)
    assert ov["has_syllabus"] is True
    assert "一阶谓词逻辑" in ov["syllabus_text"]

    hub = UnifiedModelHub(LlmPolicyConfig(model="qwen3.5-flash"), api_key="sk-test-key")
    seen_prompts: list[tuple[str, str]] = []

    def fake_chat(system: str, user: str, max_tokens: int = 4096, retries: int = 2) -> str:
        seen_prompts.append((system, user))
        return "## 1. 考情主线与知识地图\n一阶谓词逻辑 `[大纲重点]`"

    hub._chat = fake_chat  # type: ignore[method-assign]
    res = exam_prep.generate_session_compact_note(sdir, hub=hub)
    assert "[大纲重点]" in res["compact_markdown"]
    assert "温和偏向" in seen_prompts[0][0]
    assert "一阶谓词逻辑与知识推理" in seen_prompts[0][1]

    cleared = exam_prep.save_course_syllabus(course_dir, "")
    assert cleared["has_syllabus"] is False


def test_two_stage_generation_and_quiz_topup_prevents_truncation():
    hub = UnifiedModelHub(LlmPolicyConfig(model="qwen3.5-flash"), api_key="sk-test-key")
    stage_calls: list[str] = []

    def fake_chat(system: str, user: str, max_tokens: int = 4096, retries: int = 2) -> str:
        stage_calls.append(system)
        if "专门撰写 `## 2." in system:
            return "### 2.1 注意力机制\n核心内容"
        if "生成**`## 1` 与极简 `## 3`" in system:
            return "## 1. 考情主线与知识地图\n主线\n\n## 3. 核心机制推演与重点解析\n机制"
        if "生成**`## 4`、`## 5`、`## 6`" in system:
            # Simulate truncated part2 with only 1 quiz question
            return "## 4. 必背公式、成立前提与典型例题\n公式\n\n## 5. 命题陷阱红榜\n1. 陷阱\n\n## 6. 闭卷实战自测\n1. **Q1：** 题1？\n   > **参考答案：** 答1"
        return (
            "## 6. 闭卷实战自测\n"
            "1. **Q1：** 题1？\n   > **参考答案：** 答1\n"
            "2. **Q2：** 题2？\n   > **参考答案：** 答2\n"
            "3. **Q3：** 题3？\n   > **参考答案：** 答3\n"
            "4. **Q4：** 题4？\n   > **参考答案：** 答4\n"
            "5. **Q5：** 题5？\n   > **参考答案：** 答5"
        )

    hub._chat = fake_chat  # type: ignore[method-assign]
    res = hub.synthesize_compact_notes(
        course_name="人工智能与计算科学A",
        session_label="第12周",
        notes_markdown="Transformer 与注意力机制长笔记内容",
        density="standard",
    )
    assert len(stage_calls) == 4  # sec2 + sec13 + sec456 + quiz topup
    assert "## 1." in res["markdown"]
    assert "## 2." in res["markdown"]
    assert "## 4." in res["markdown"]
    assert "## 5." in res["markdown"]
    assert "## 6. 闭卷实战自测" in res["markdown"]
    assert "**Q5：**" in res["markdown"]
