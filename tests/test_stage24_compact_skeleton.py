"""Stage 24 tests: skeleton-guided compact note synthesis & coverage verification."""

from __future__ import annotations

from yanhe_engine.pipeline.model_hub import UnifiedModelHub
from yanhe_engine.pipeline.note_chunks import (
    extract_compact_skeleton,
    filter_noise_skeleton_sections,
    find_missing_skeleton_topics,
    merge_sec2_subsections,
    renumber_compact_sections,
    sanitize_compact_quiz,
    split_skeleton_groups,
)


def test_extract_skeleton_and_split_groups():
    raw = (
        "## 一、AI 发展历史 [01:10]\n"
        + ("达特茅斯会议开启了符号主义与连接主义两条路线。" * 30)
        + "\n\n```python\n## not a heading\n```\n\n"
        "## 二、二进制与进制转换 [25:00]\n"
        + ("十进制转二进制整数除二取余，小数乘二取整。" * 30)
        + "\n\n## 三、机器数原码反码补码 [42:15]\n"
        + ("正数三码相同，负数补码等于反码末位加一，可将减法转为加法。" * 30)
    )
    sections = extract_compact_skeleton(raw)
    assert len(sections) == 3
    assert sections[0]["title"] == "一、AI 发展历史"
    assert sections[2]["title"] == "三、机器数原码反码补码"
    assert any("补码" in t or "原码" in t for t in sections[2]["terms"])

    groups = split_skeleton_groups(sections, max_chars_per_group=1200)
    assert len(groups) >= 2
    assert sum(len(g) for g in groups) == 3


def test_find_missing_topics_and_merge():
    sections = [
        {"index": 1, "title": "一、AI 三起两落", "body": "x" * 260, "chars": 260, "terms": ["三起两落", "达特茅斯"]},
        {"index": 2, "title": "二、原码反码补码", "body": "y" * 260, "chars": 260, "terms": ["原码", "反码", "补码"]},
    ]
    sec2 = "## 2. 核心考点精讲与对比矩阵\n\n### 2.1 AI 三起两落\n达特茅斯会议于1956年召开。"
    missing = find_missing_skeleton_topics(sections, sec2)
    assert [m["index"] for m in missing] == [2]

    merged = merge_sec2_subsections(
        sec2,
        "### 2.99 原码、反码与补码\n正数三码一致，负数补码按位取反加一。",
    )
    assert "### 2.1 AI 三起两落" in merged
    assert "### 2.2 原码、反码与补码" in merged
    assert find_missing_skeleton_topics(sections, merged) == []


def test_synthesize_compact_notes_triggers_coverage_topup(monkeypatch):
    hub = UnifiedModelHub.__new__(UnifiedModelHub)
    hub._usage = {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0, "calls": 0}
    hub._lock = None

    monkeypatch.setattr(UnifiedModelHub, "is_ready", property(lambda self: True))
    monkeypatch.setattr(hub, "get_usage_summary", lambda: {"total_tokens": 100, "calls": 4})

    # Build a 5-section long lecture note where sections 3 & 4 are omitted, and section 5 is noise
    raw_notes = (
        "## 一、AI发展史\n" + ("1956年达特茅斯会议确立人工智能学科。" * 40) + "\n\n"
        "## 二、大模型与Transformer\n" + ("自注意力机制支持并行训练与智能涌现。" * 40) + "\n\n"
        "## 三、计算机系统基础\n" + ("冯诺依曼体系结构包含运算器控制器存储器。" * 40) + "\n\n"
        "## 四、原码反码补码运算\n" + ("补码将减法转化为加法，溢出判断采用双符号位。" * 40) + "\n\n"
        "## 五、教师基本情况与配套教材\n" + ("本课程选用新版教材，主讲教师研究方向为工程。" * 40)
    )

    calls: list[str] = []

    def fake_chat(self, system: str, user: str, **kwargs):
        calls.append(system[:40])
        if "专门撰写 `## 2." in system:
            return (
                "### 2.1 AI发展史 [概念辨析]\n1956年达特茅斯会议。\n\n"
                "### 2.2 大模型与Transformer [大纲重点]\n自注意力机制与智能涌现。"
            )
        if "质检发现上轮精编可能遗漏" in system:
            assert "原码反码补码运算" in user
            assert "教师基本情况" not in user
            return (
                "### 2.3 计算机系统基础\n冯诺依曼体系结构。\n\n"
                "### 2.4 原码反码补码运算 [计算必考]\n==负数补码=反码+1==，双符号位判溢出。"
            )
        if "生成**`## 1` 与极简 `## 3`" in system:
            return "## 1. 考情主线与知识地图\n主线清晰。\n\n```mermaid\nflowchart LR\nA-->B\n```\n\n## 3. 核心机制推演与重点解析\n双符号位判溢出机制。"
        if "生成**`## 4`、`## 5`、`## 6`" in system:
            assert "原码反码补码运算" in user  # Stage D must receive topped-up sec2_md
            return (
                "## 4. 必背公式、成立前提与典型例题\n$[x]_{补}$公式。\n\n"
                "## 5. 命题陷阱红榜\n1. 忽略符号位。\n\n"
                "## 6. 闭卷实战自测\n"
                "1. **Q1：** Q1?\n   > **解题思路与踩分点：** A\n   > **参考答案：** B\n"
                "2. **Q2：** Q2?\n   > **解题思路与踩分点：** A\n   > **参考答案：** B\n"
                "3. **Q3：** Q3?\n   > **解题思路与踩分点：** A\n   > **参考答案：** B\n"
                "4. **Q4：** Q4?\n   > **解题思路与踩分点：** A\n   > **参考答案：** B\n"
            )
        return ""

    monkeypatch.setattr(UnifiedModelHub, "_chat", fake_chat)

    res = hub.synthesize_compact_notes(
        course_name="人工智能与计算科学A",
        session_label="第7周",
        notes_markdown=raw_notes,
        density="standard",
    )
    md = res["markdown"]
    assert "## 1. 考情主线与知识地图" in md
    assert "## 2. 核心考点精讲与对比矩阵" in md
    assert "原码反码补码运算" in md
    assert "## 4. 必背公式、成立前提与典型例题" in md
    assert "## 6. 闭卷实战自测" in md
    assert len(calls) == 4


def test_noise_filter_and_bigram_synonym_coverage():
    sections = [
        {"index": 1, "title": "一、零件图绘制要点", "body": "a" * 320, "chars": 320, "terms": ["零件图绘制要点"]},
        {"index": 2, "title": "二、本段总结与回看", "body": "b" * 320, "chars": 320, "terms": ["本段总结", "回看"]},
        {"index": 3, "title": "三、本章小结", "body": "c" * 320, "chars": 320, "terms": ["本章小结"]},
        {"index": 4, "title": "四、齿轮啮合强度", "body": "d" * 320, "chars": 320, "terms": ["齿轮啮合强度"]},
    ]
    kept = filter_noise_skeleton_sections(sections)
    assert [s["index"] for s in kept] == [1, 4]

    sec2 = "## 2. 核心考点精讲与对比矩阵\n\n### 2.1 零件图绘制与读图 [概念辨析]\n掌握视图选择与尺寸标注。"
    missing = find_missing_skeleton_topics(sections, sec2, min_body_chars=200)
    assert [s["index"] for s in missing] == [4]


def test_merge_sec2_dedups_similar_subsections():
    sec2 = "## 2. 核心考点精讲与对比矩阵\n\n### 2.1 待定系数法确定参数 [计算必考]\n原始精讲内容。"
    extra = (
        "### 2.9 待定系数法确定参数（补充）\n重复补写内容。\n\n"
        "### 2.10 含参数的凸凹性讨论 [原理推导]\n新增有效考点。"
    )
    merged = merge_sec2_subsections(sec2, extra)
    assert merged.count("待定系数法确定参数") == 1
    assert "### 2.2 含参数的凸凹性讨论 [原理推导]" in merged


def test_renumber_compact_sections_aligns_h2_and_h3():
    md = (
        "## 1. 考情主线与知识地图\n主线\n\n"
        "## 2. 核心考点精讲与对比矩阵\n\n### 2.1 概念\n正文\n\n"
        "## 4. 关键定律与典型分析题\n\n### 4.1 典型例题\n题干\n\n### 4.2 解题模板\n步骤\n\n"
        "## 5. 命题陷阱红榜\n1. 陷阱\n\n"
        "## 6. 闭卷实战自测\n1. **Q1：** 题？\n"
    )
    out = renumber_compact_sections(md)
    assert "## 3. 关键定律与典型分析题" in out
    assert "### 3.1 典型例题" in out
    assert "### 3.2 解题模板" in out
    assert "## 4. 命题陷阱红榜" in out
    assert "## 5. 闭卷实战自测" in out
    assert "## 6." not in out
    cheatsheet_src = UnifiedModelHub._extract_cheatsheet_source(out)
    assert "闭卷实战自测" not in cheatsheet_src


def test_sanitize_compact_quiz_caps_count_and_strips_tail_advice():
    items = "\n".join(
        f"{i}. **Q{i}：** 题目{i}？\n"
        f"   > **解题思路与踩分点：** 思路{i}\n"
        f"   > **参考答案： 答案{i}"
        for i in range(1, 8)
    )
    md = f"## 1. 概览\n内容\n\n## 6. 闭卷实战自测\n{items}\n自测使用建议：建议闭卷 20 分钟完成。\n"
    out = sanitize_compact_quiz(md, max_questions=6)
    assert "Q6" in out
    assert "Q7" not in out
    assert "自测使用建议" not in out
    assert "**参考答案：**" in out


def test_detect_subject_style_does_not_force_generic_intro_to_humanities():
    assert UnifiedModelHub._detect_subject_style("工程技术导论", "包含机构、电路与编程介绍") == "general"
    assert UnifiedModelHub._detect_subject_style("宪法法律", "宪法是国家的根本法") == "humanities"
