"""Exam-prep compact note & cheatsheet LLM mixin for UnifiedModelHub."""

from __future__ import annotations

import re
import time
from typing import Any

from yanhe_engine.kernel.cancel import check_cancelled
from yanhe_engine.pipeline.note_chunks import (
    clean_note_markdown,
    extract_compact_skeleton,
    filter_noise_skeleton_sections,
    find_missing_skeleton_topics,
    merge_sec2_subsections,
    renumber_compact_sections,
    sanitize_compact_quiz,
    split_skeleton_groups,
)


class ExamPrepLlmMixin:
    """Compact review notes, subject style detection, and course cheatsheet synthesis."""

    _chat: Any
    is_ready: bool
    policy: Any

    @staticmethod
    def _strip_note_anchors(md: str) -> str:
        """Remove [MM:SS] and [PPT_X] anchors from compact review notes for clean reading."""
        out = re.sub(r"\s*`?\[\d{1,3}:\d{2}\]`?", "", md)
        out = re.sub(r"\s*`?\[PPT_?\d+(?:[–\-~]\d+)?\]`?", "", out, flags=re.IGNORECASE)
        out = re.sub(r"[ \t]+\n", "\n", out)
        return out.strip()

    @staticmethod
    def count_effective_chars(md: str) -> int:
        """Count Word-style readable words: 1 per CJK character and 1 per alphanumeric word, excluding visual fences and LaTeX/Markdown syntax."""
        if not md:
            return 0
        # Exclude visual/diagram code fences (keep regular code blocks if any)
        text = re.sub(
            r"```(?:mermaid|h5|echarts|interactive|3d|threejs)\b[\s\S]*?```",
            " ",
            md,
            flags=re.IGNORECASE,
        )
        # Strip [PPT_X], [MM:SS] anchors, HTML tags, and LaTeX control commands (e.g. \frac, \mathbf)
        text = re.sub(r"\[(?:PPT_\d+(?:[–-]\d+)?|\d{1,3}:\d{2}(?::\d{2})?)\]", " ", text)
        text = re.sub(r"<[^>]+>", " ", text)
        text = re.sub(r"\\[A-Za-z]+", " ", text)
        cjk_count = len(re.findall(r"[\u4e00-\u9fff]", text))
        word_count = len(re.findall(r"[A-Za-z0-9]+(?:[._'-][A-Za-z0-9]+)*", text))
        return cjk_count + word_count

    _VALID_SUBJECT_STYLES = {"auto", "math", "engineering", "humanities", "science", "logic", "general"}

    @staticmethod
    def _detect_subject_style(course_name: str, notes_sample: str = "") -> str:
        """Infer course discipline style from course title and note content."""
        name = (course_name or "").strip()
        if any(k in name for k in ("宪法", "法律", "法学", "思政", "习概", "毛概", "马原", "历史", "近代史", "政治", "哲学", "伦理", "经济", "管理", "金融", "会计", "社会", "外语", "英语")):
            return "humanities"
        if any(k in name for k in ("数学", "微积分", "高数", "线代", "线性代数", "概率", "数理统计", "复变", "离散", "数值", "运筹")):
            return "math"
        if any(k in name for k in ("机械", "制图", "力学", "电工", "电路", "模电", "数电", "热力", "流体", "制造", "工程基础", "信号", "自控")):
            return "engineering"
        if any(k in name for k in ("生命科学", "生物", "化学", "物理", "医学", "生理", "药理", "生态", "遗传", "细胞", "分子")):
            return "science"
        if any(k in name for k in ("人工智能", "计算科学", "数据结构", "算法", "操作系统", "计算机", "编译", "数据库", "机器学习", "深度学习", "软件", "网络")):
            return "logic"

        head = (notes_sample or "")[:4000]
        if sum(head.count(k) for k in ("宪法", "立宪", "法条", "条文", "主义", "人民代表", "政体")) >= 4:
            return "humanities"
        if sum(head.count(k) for k in ("公差", "零件", "机构", "互换性", "制图", "齿轮", "自由度")) >= 4:
            return "engineering"
        if sum(head.count(k) for k in ("细胞", "蛋白", "基因", "代谢", "反应", "酶", "实验", "分子")) >= 4:
            return "science"
        if head.count("$$") >= 4 or head.count("\\frac") >= 4:
            return "math"
        if sum(head.count(k) for k in ("算法", "复杂度", "数据结构", "代码", "函数", "模型", "训练")) >= 4:
            return "logic"
        return "general"

    def synthesize_compact_notes(
        self,
        *,
        course_name: str,
        session_label: str,
        notes_markdown: str,
        density: str = "standard",
        custom_focus: str = "",
        subject_style: str = "auto",
        syllabus_text: str = "",
    ) -> dict[str, Any]:
        """Distill a long lecture note into an exam-oriented, discipline-adaptive review guide."""
        if not self.is_ready:
            raise RuntimeError("请先在系统设置中配置大模型 API Key")
        source = (notes_markdown or "").strip()
        if not source:
            raise ValueError("当前课次暂无详尽笔记，无法浓缩")

        t0 = time.perf_counter()
        density_map = {
            "concise": (
                "考前速览",
                "极简冲刺版：只留必考核心结论、对比表与高频陷阱，彻底略过背景故事与非考点零碎，适合考前一小时快速过一遍。",
                2600,
            ),
            "standard": (
                "标准精编",
                "高浓缩干货优先（全课核心考点 100% 覆盖、一个不漏，但彻底去注水）：直接略过背景故事、软件琐碎操作与非考点冷门细节；优先用「1 张对比表 + 2 句得分点」代替长段落，每个 `###` 小节精炼至 150～250 字干货；同一知识点只在一处讲透，严禁在 ## 2 / ## 3 / ## 4 反复复述。",
                4800,
            ),
            "derivation": (
                "硬核深挖",
                "面向硬核深度备考：完整保留核心推理/推导步骤、关键边界、反例与典型大题全过程，略过无关闲聊与背景琐碎。",
                7200,
            ),
        }
        d_label, d_rule, max_tok = density_map.get(density, density_map["standard"])

        resolved_style = subject_style if subject_style in self._VALID_SUBJECT_STYLES else "auto"
        if resolved_style == "auto":
            resolved_style = self._detect_subject_style(course_name, source)

        # Keep [PPT_X] page cues for engineering/diagram-heavy courses so students can jump to real slides
        clean_src = (
            re.sub(r"\[\d{1,3}:\d{2}(?::\d{2})?\]", "", source)
            if resolved_style == "engineering"
            else self._strip_note_anchors(source)
        )
        clean_src = re.sub(r"[ \t]+\n", "\n", clean_src).strip()
        src_effective = self.count_effective_chars(clean_src)
        sections = filter_noise_skeleton_sections(extract_compact_skeleton(clean_src))
        skeleton_outline = "\n".join(
            f"{s['index']}. {s['title']}" for s in sections[:120]
        ) or "（无显式章节标题）"

        custom_line = f"\n7. 用户特别指定侧重：{custom_focus.strip()}" if custom_focus.strip() else ""
        syllabus_clean = re.sub(r"\n{2,}", "\n", (syllabus_text or "").strip())
        syllabus_rule = (
            "\n8. **考试大纲参考（温和偏向，勿偏废基础）**：若本课知识点命中下方考试大纲范围，**仅在对应 `###` 小标题末尾**加注 `[大纲重点]`，"
            "并结合大纲题型分布适当充实相关例题与自测题；**严禁在正文或题干中出现“对应大纲”“考纲要求”等元提示文字**。"
            if syllabus_clean
            else ""
        )
        h5_spec = (
            "     若确实包含一个靠静态文字难以看懂的动态规律（如误差收敛、参数震荡、状态转移），可**按需附带 0～1 个**极简 ```h5 演示（必须有真实参数滑块或分步推演，**严禁写“点两下变色”的简陋玩具图**；若无必要请直接省略 ```h5，用文字或 Mermaid 即可！）。\n"
            "     若写 ```h5：严禁 `<!DOCTYPE>`/`<html>`/`<head>`/`<style>` 壳子，仅写 `<div class=\"h5-ctrl\">...</div><svg viewBox=\"0 0 560 220\">...</svg><script>...</script>`，控制在 45 行内且必须用 `var(--rl-accent)`/`var(--rl-ink)`/`var(--rl-line)`，结尾必须闭合 ```` ``` ````。"
        )

        if resolved_style == "humanities":
            sec3_rule = (
                "   - `## 3. 高频易混提法辨析与答题模板`：严禁生成任何 ```h5 代码块！重点列出「易混概念/提法一对一辨析表」以及「主观材料分析/论述题总-分-总踩分答题模板」。\n"
            )
            sec4_rule = (
                "   - `## 4. 记忆口诀、核心论断与典型案例`：提炼易背口诀、必背核心论断/法条，并提炼 **1～2 道典型案例/材料分析题**（**【题型】**题干 → **破题切入点** → **踩分答题要点**）\n"
            )
            sec5_rule = "   - `## 5. 命题陷阱红榜`：列出 3～5 条最易张冠李戴、偷换概念的考场陷阱（有序列表或单个 `> [!IMPORTANT]` 块）\n"
            style_label = "法学/思政背诵型"
            anchor_rule = "严禁输出任何 `[MM:SS]`、`[PPT_X]` 锚点"
        elif resolved_style == "math":
            sec3_rule = (
                "   - `## 3. 题型识别决策树与核心结论`：按「看到什么题目特征 → 优先选用哪种公式/代换/判别法」梳理实战决策表；"
                + (h5_spec if density != "concise" else "用 3～5 条因果链梳理核心推导主线。\n")
            )
            sec4_rule = (
                "   - `## 4. 必背公式、成立前提与典型计算/证明例题`：列出核心公式+余项/变量+成立前提；并结合本课提炼 **2 道典型计算/证明例题**（**【题型】**题干 → **破题思路** → **完整分步推导与结论**）\n"
            )
            sec5_rule = "   - `## 5. 命题陷阱红榜`：列出 3～5 条放缩方向错、忽略变号/收敛前提等丢分坑（有序列表或单个 `> [!IMPORTANT]` 块）\n"
            style_label = "数学推导型"
            anchor_rule = "严禁输出任何 `[MM:SS]`、`[PPT_X]` 锚点"
        elif resolved_style == "engineering":
            sec3_rule = (
                "   - `## 3. 关键结构看图指引与工程规范`：不要用粗糙 SVG 盲画复杂机械零件/机构图！请直接用文字点明考场上要看哪类结构图/公差图（**可保留原笔记中的 `[PPT_X]` 页码提示**方便学生一键回看原图，如“对照 `[PPT_12]` 机构简图重点看……”），并列出关键工程规范与参数对比。\n"
            )
            sec4_rule = (
                "   - `## 4. 核心公式、公差标准与典型工程例题`：列出核心工程公式+单位量纲+适用工况；结合本课提炼 **1～2 道典型工程计算/概念应用题**（**【题型】**题干 → **破题思路** → **标准步骤与结论**）\n"
            )
            sec5_rule = "   - `## 5. 命题陷阱红榜`：列出 3～5 条单位换算、标准代号、作图规范最易扣分坑（有序列表或单个 `> [!IMPORTANT]` 块）\n"
            style_label = "机械/工程图像型"
            anchor_rule = "严禁输出 `[MM:SS]` 时间戳（仅在 `## 3` 指引看图时允许保留 `[PPT_X]` 原页码）"
        elif resolved_style == "science":
            sec3_rule = (
                "   - `## 3. 核心机理链路与实验/现象对照`：严禁强凑玩具 ```h5！用清晰的因果链（A → B → 结果）与横向对照表梳理生理/生化/物理机理及实验现象差异。\n"
            )
            sec4_rule = (
                "   - `## 4. 关键定律、核心机制与典型分析题`：列出核心定律/反应/通路与成立条件；结合本课提炼 **1～2 道典型机理分析或实验推断题**（**【题型】**题干 → **破题思路** → **标准步骤与结论**）\n"
            )
            sec5_rule = "   - `## 5. 命题陷阱红榜`：列出 3～5 条因果倒置、条件遗漏或相似概念混淆坑（有序列表或单个 `> [!IMPORTANT]` 块）\n"
            style_label = "自然科学/生化医型"
            anchor_rule = "严禁输出任何 `[MM:SS]`、`[PPT_X]` 锚点"
        elif resolved_style == "general":
            sec3_rule = (
                "   - `## 3. 核心框架与重难点辨析`：按考试题型梳理核心框架与高频辨析要点，无需强加代码或图形演示。\n"
            )
            sec4_rule = (
                "   - `## 4. 核心要点、公式/模板与典型例题`：提炼必背核心要点或公式，并附 **1～2 道典型例题**（**【题型】**题干 → **破题思路** → **标准步骤与结论**）\n"
            )
            sec5_rule = "   - `## 5. 命题陷阱红榜`：列出 3～5 条最易丢分的考场误区（有序列表或单个 `> [!IMPORTANT]` 块）\n"
            style_label = "通用考前精编型"
            anchor_rule = "严禁输出任何 `[MM:SS]`、`[PPT_X]` 锚点"
        else:
            sec3_rule = (
                "   - `## 3. 核心机制推演与重点解析`：用清晰的步骤/对比梳理本课最抽象的核心机制；"
                + (h5_spec if density != "concise" else "用 3～5 条因果链梳理核心工作流程。\n")
            )
            sec4_rule = (
                "   - `## 4. 必背公式、成立前提与典型例题`：列出核心公式+变量意义+成立前提；并结合本课内容提炼 **1～2 道典型例题**（严格按：**【题型】**题干 → **破题思路** → **标准步骤与结论**）\n"
            )
            sec5_rule = "   - `## 5. 命题陷阱红榜`：用有序列表（`1. 2. 3.`）精炼列出 3～5 条命题人最爱挖的坑与易混边界（或仅使用 **1 个**连续的 `> [!IMPORTANT]` 块统一包裹，严禁每条都重复写 `> [!IMPORTANT]`）\n"
            style_label = "逻辑/算法型"
            anchor_rule = "严禁输出任何 `[MM:SS]`、`[PPT_X]` 锚点"

        syllabus_block = (
            f"\n\n【本课程考试大纲参考】：\n{syllabus_clean[:7000]}"
            if syllabus_clean
            else ""
        )

        if density == "concise":
            concise_src = clean_src
            if len(clean_src) > 28000 and sections:
                groups = split_skeleton_groups(sections, max_chars_per_group=18000)
                map_sys = (
                    "你是大学课程考点提炼助手。请从当前课堂片段中无遗漏地提取所有核心概念、公式推导要点、"
                    "对比矩阵及计算步骤（保留必要的 [PPT_X] 页码），删掉寒暄废话，紧凑输出。"
                )
                mapped_parts: list[str] = []
                for idx, grp in enumerate(groups, 1):
                    grp_text = "\n\n".join(s["body"] for s in grp)
                    part = self._chat(
                        map_sys,
                        f"课程：{course_name} · {session_label}（第 {idx}/{len(groups)} 组）\n\n{grp_text}",
                        max_tokens=3000,
                        retries=2,
                    )
                    if (part or "").strip():
                        mapped_parts.append(f"【第 {idx} 组提炼】\n{part.strip()}")
                if mapped_parts:
                    concise_src = "\n\n".join(mapped_parts)
            system = (
                f"你是大学期末高分辅导专家（当前学科配方：{style_label}）。你的唯一目标是：**让学生看完这份讲义后真正理解原理、避开考场陷阱、能独立做对考题**！\n"
                "必须严格遵守：\n"
                f"1. **效果优先（{d_label}）**：{d_rule} 禁止为了凑字数硬砍关键步骤，也禁止做无意义的炫技填充！\n"
                f"2. **打破时间序**：按“知识逻辑与考题题型”重新聚类；{anchor_rule}，严禁写课堂寒暄与空洞套话（如“综上所述/值得注意的是”）。\n"
                "3. **语义级重点标记（用于背诵挖空）**：普通小标题或结构前缀用 `**加粗**`；**真正值得考前闭卷背诵的核心结论、成立前提、易混关键词、关键公式条件，请务必用 `==...==` 双等号包裹**（每节标记 12～25 处最精准的得分关键词，不要把整段话全包进去！）。\n"
                "4. **考情标签与对比矩阵**：同类概念/方法必须合并为清晰的 Markdown 横向对比表；每个大知识点可标注 `[概念辨析]` / `[计算必考]` / `[原理推导]` / `[案例分析]`。\n"
                "5. **严格输出以下 6 个固定板块（每个二级标题只出现一次，公式用标准 LaTeX `$...$` / `$$...$$`，注意 `*` 号不要写成 `\\*`）**：\n"
                "   - `## 1. 考情主线与知识地图`：1～2 句点透本课核心主线 + 1 张简明 ```mermaid `flowchart LR` 知识脉络图（节点文字含括号/冒号时用双引号包裹）\n"
                "   - `## 2. 核心考点精讲与对比矩阵`：按主题清晰展开（核心机理/制度要点 + 横向对比表 + `==核心得分点==`）\n"
                + sec3_rule
                + sec4_rule
                + sec5_rule +
                "   - `## 6. 闭卷实战自测`：按本课核心考点数量**动态出题（一般 5～8 道，确保每个核心考点与高频陷阱至少对应 1 道题，覆盖概念辨析、计算/推导与综合应用）**，**严格按以下格式输出以便前端做分步揭晓互动**：\n"
                "     1. **Q1：** 题目内容？\n"
                "        > **解题思路与踩分点：** 关键切入点与得分要点\n"
                "        > **参考答案：** 准确简练的标准答案\n"
                "6. 确保全课前半段与后半段考点覆盖均衡，不能虎头蛇尾。"
                + custom_line
                + syllabus_rule
            )
            user = (
                f"课程：{course_name} · {session_label}\n"
                f"复习模式：{d_label}（{style_label}）\n"
                f"本课骨架清单：\n{skeleton_outline}"
                f"{syllabus_block}\n\n"
                f"以下是原版课堂笔记，请重构为高水准、可直接用于备考提分的精编讲义：\n\n{concise_src}"
            )
            raw = self._chat(system, user, max_tokens=3200, retries=2) or ""
        else:
            # Skeleton-guided multi-stage generation:
            # Stage A: Dedicate full token budget to `## 2` across balanced topic groups
            #          so detailed explanations/calculations are never squeezed out by formulas or Section 1/3.
            groups = split_skeleton_groups(sections, max_chars_per_group=24000) or [
                [{"index": 1, "title": "全课内容", "body": clean_src, "chars": len(clean_src), "terms": []}]
            ]
            sec2_sys = (
                f"你是大学期末高分辅导专家（当前学科配方：{style_label}）。现在**专门撰写 `## 2. 核心考点精讲与对比矩阵` 的对应分块**。\n"
                "必须严格遵守：\n"
                f"1. **考前精简复习优先（{d_label}）**：只保留**真正会考的核心概念辨析、重要机理/推导、计算公式与步骤**，尽量合并同类项用「对比表 + 精炼短句」呈现；**单组输出总字数必须控制在原稿的 25%～45% 以内（绝不允许比原稿长）**！\n"
                "2. **略过了解性废话**：老师背景、教材/竞赛介绍、纯科普/拓展/导入性了解内容，**直接跳过或 1 句话带过，绝不展开**！\n"
                f"3. **专注 `## 2` 本身**：只输出 `### 2.x 主题名 [考情标签]` 小节（`[概念辨析]`/`[计算必考]`/`[原理推导]`/`[案例分析]`）；**严禁输出 `## 1`、`## 3`、`## 4`、`## 5`、`## 6`**。\n"
                f"4. **格式与锚点**：{anchor_rule}；公式用标准 LaTeX `$...$` / `$$...$$`（`*` 不要写成 `\\*`）；核心得分点/成立前提用 `==...==` 双等号包裹（每组 5～10 处）。"
                + custom_line
                + syllabus_rule
            )
            sec2_parts: list[str] = []
            for idx, grp in enumerate(groups, 1):
                grp_titles = "\n".join(f"- {s['index']}. {s['title']}" for s in grp)
                grp_body = "\n\n".join(s["body"] for s in grp)
                grp_eff = max(800, self.count_effective_chars(grp_body))
                grp_tok = (
                    min(3200, max(1500, int(grp_eff * 0.55)))
                    if density == "standard"
                    else min(4400, max(2000, int(grp_eff * 0.75)))
                )
                sec2_user = (
                    f"课程：{course_name} · {session_label}（第 {idx}/{len(groups)} 组，原稿约 {grp_eff} 字，请浓缩至 {max(400, int(grp_eff * 0.35))} 字左右）\n"
                    f"复习模式：{d_label}（{style_label}）\n"
                    f"本组参考主题清单（请自行略过纯介绍/了解性内容，只精编核心考点）：\n{grp_titles}"
                    f"{syllabus_block}\n\n"
                    f"请将以下原版课堂笔记高度浓缩为若干 `### 2.x` 小节：\n\n{grp_body}"
                )
                part_md = self._chat(sec2_sys, sec2_user, max_tokens=grp_tok, retries=2) or ""
                if part_md.strip():
                    sec2_parts.append(part_md.strip())

            sec2_md = merge_sec2_subsections(*sec2_parts)

            # Stage B: Coverage verification & automatic top-up for omitted hard-core exam topics only
            if len(sections) >= 4 and sec2_md:
                missing_secs = find_missing_skeleton_topics(sections, sec2_md, min_body_chars=300)
                if len(missing_secs) >= 2:
                    top_missing = sorted(missing_secs, key=lambda s: int(s.get("chars") or 0), reverse=True)[:5]
                    top_missing.sort(key=lambda s: int(s.get("index") or 0))
                    miss_titles = "\n".join(f"- {s['index']}. {s['title']}" for s in top_missing)
                    miss_body = "\n\n".join(s["body"] for s in top_missing)[:10000]
                    existing_h3 = "\n".join(
                        ln.strip() for ln in sec2_md.splitlines() if re.match(r"^###\s+", ln.strip())
                    )[:2000]
                    topup_sec2_sys = (
                        f"你是大学期末高分辅导专家（{style_label}）。质检发现上轮精编可能遗漏了以下主题，请**仅补充确属专业考试核心考点且尚未被覆盖**的内容。\n"
                        "必须严格遵守：\n"
                        "1. 先对照下方「现有小节清单」：**凡是已经覆盖（即使换了说法）的主题一律跳过，绝不重复写！**\n"
                        "2. 课程导入、教师/教材介绍、回看/总结段或纯了解性背景直接跳过。\n"
                        "3. 确需补写时，每个标题严格写成 `### 2.x 主题名 [考情标签]`（`[概念辨析]`/`[计算必考]`/`[原理推导]`/`[案例分析]`）；"
                        f"{anchor_rule}，每小节不超过 200 字，核心结论用 `==...==` 标记。"
                    )
                    extra_sec2 = self._chat(
                        topup_sec2_sys,
                        f"课程：{course_name} · {session_label}\n现有小节清单（已覆盖的严禁重写）：\n{existing_h3}\n\n待核查主题：\n{miss_titles}\n\n对应原笔记内容：\n{miss_body}",
                        max_tokens=1600,
                        retries=1,
                    ) or ""
                    if extra_sec2.strip():
                        sec2_md = merge_sec2_subsections(sec2_md, extra_sec2)

            # Stage C: Generate `## 1` (knowledge map + Mermaid) and concise `## 3` (only for math/engineering/logic)
            sec13_input = sec2_md if sec2_md else clean_src[:24000]
            need_sec3 = resolved_style in ("math", "engineering", "logic")
            if need_sec3:
                system_p13 = (
                    f"你是大学期末高分辅导专家（当前学科配方：{style_label}）。现在基于已整理的考点精讲，生成**`## 1` 与极简 `## 3`**。\n"
                    "必须严格遵守：\n"
                    "1. **严格只输出以下 2 个二级板块（严禁输出 `## 2`、`## 4`、`## 5`、`## 6`）**：\n"
                    "   - `## 1. 考情主线与知识地图`：1～2 句点透本课核心主线 + 1 张简明 ```mermaid `flowchart LR` 知识脉络图（节点文字简洁，含括号/冒号时用双引号包裹）\n"
                    + sec3_rule +
                    f"2. **极简去重**：`## 3` 控制在 500 字以内，绝不把 `## 2` 的小节重新抄一遍；{anchor_rule}。"
                    + custom_line
                )
                p13_tok = 1800
            else:
                system_p13 = (
                    f"你是大学期末高分辅导专家（当前学科配方：{style_label}）。现在基于已整理的考点精讲，仅生成**`## 1. 考情主线与知识地图`**。\n"
                    "必须严格遵守：\n"
                    "1. **严格只输出 `## 1. 考情主线与知识地图`（严禁输出 `## 2`～`## 6`）**：1～2 句点透本课核心主线 + 1 张简明 ```mermaid `flowchart LR` 知识脉络图（节点文字简洁，含括号/冒号时用双引号包裹）。\n"
                    f"2. {anchor_rule}。"
                    + custom_line
                )
                p13_tok = 1100
            raw_p13 = self._chat(
                system_p13,
                f"课程：{course_name} · {session_label}\n全课骨架清单：\n{skeleton_outline}\n\n已整理的核心考点精讲：\n{sec13_input}",
                max_tokens=p13_tok,
                retries=2,
            ) or ""

            # Stage D: Generate `## 4` (formula cheatsheet + worked examples), `## 5` (pitfalls), `## 6` (quiz)
            # Feed the complete merged `sec2_md` instead of truncating raw notes at [:32000].
            system_p456 = (
                f"你是大学期末高分辅导专家（当前学科配方：{style_label}）。现在基于全课完整考点精讲，专门生成**`## 4`、`## 5`、`## 6` 三个实战板块**。\n"
                "必须严格遵守：\n"
                f"1. **语义重点与格式**：公式用标准 LaTeX `$...$` / `$$...$$`；核心结论用 `==...==` 标记；{anchor_rule}。\n"
                "2. **严格只输出以下 3 个二级板块（严禁输出 `## 1`、`## 2`、`## 3`）**：\n"
                + sec4_rule
                + sec5_rule +
                "   - `## 6. 闭卷实战自测`：对照全课核心考点，**精选 4～6 道高含金量自测题**（短平快，解析限 1～2 句直击破题点，答案限 1 句精准结论，严禁写长篇小作文），**严格按以下格式输出以便前端分步揭晓**：\n"
                "     1. **Q1：** 题目内容？\n"
                "        > **解题思路与踩分点：** 1～2 句关键得分点\n"
                "        > **参考答案：** 1 句精准结论"
                + custom_line
                + syllabus_rule
            )
            p456_max_tok = 3200 if density == "standard" else 4200
            raw_p456 = self._chat(
                system_p456,
                f"课程：{course_name} · {session_label}\n全课骨架清单：\n{skeleton_outline}{syllabus_block}\n\n完整核心考点精讲（已覆盖全课头尾）：\n{sec13_input}",
                max_tokens=p456_max_tok,
                retries=2,
            ) or ""

            # Split `## 1` and `## 3` so `## 2` sits cleanly in between
            p13_clean = clean_note_markdown(raw_p13)
            sec1_part = p13_clean
            sec3_part = ""
            m_sec3 = re.search(r"(?m)^##\s+3\.", p13_clean)
            if m_sec3:
                sec1_part = p13_clean[: m_sec3.start()].strip()
                sec3_part = p13_clean[m_sec3.start() :].strip()

            assembled = [p for p in (sec1_part, sec2_md, sec3_part, raw_p456.strip()) if p]
            raw = "\n\n---\n\n".join(assembled)

        cleaned = self._dedup_h2_sections(
            self._sanitize_h5_fences(self._close_unclosed_fences(clean_note_markdown(raw or "")))
        )
        # Completeness guard: if ## 6 is missing or has fewer than 4 quiz questions, top it up once
        q_count = len(re.findall(r"(?m)^\s*\d+[.、]\s*\*\*Q\d+", cleaned))
        if "## 6." not in cleaned or q_count < 4:
            topics_hint = "\n".join(
                ln.strip() for ln in cleaned.splitlines() if re.match(r"^#{2,3}\s+", ln.strip())
            )[:2500]
            topup_sys = (
                "你是大学期末考前自测命题专家。请根据给定讲义目录，直接补全 `## 6. 闭卷实战自测`（4～6 道覆盖全课重点的选择/计算/简答题，不要输出使用建议或多余尾注）。\n"
                "严格按以下格式输出：\n"
                "## 6. 闭卷实战自测\n"
                "1. **Q1：** 题目内容？\n"
                "   > **解题思路与踩分点：** 要点\n"
                "   > **参考答案：** 标准答案"
            )
            topup_raw = self._chat(
                topup_sys,
                f"课程：{course_name} · {session_label}\n已有板块目录：\n{topics_hint}",
                max_tokens=3000,
                retries=1,
            )
            if (topup_raw or "").strip() and "## 6." in topup_raw:
                cleaned = re.split(r"(?m)^##\s*6\.", cleaned, maxsplit=1)[0].rstrip()
                cleaned = f"{cleaned}\n\n---\n\n{topup_raw.strip()}"
                cleaned = self._dedup_h2_sections(self._close_unclosed_fences(clean_note_markdown(cleaned)))
        if resolved_style == "engineering":
            cleaned = re.sub(r"\[\d{1,3}:\d{2}(?::\d{2})?\]", "", cleaned).strip()
        else:
            cleaned = self._strip_note_anchors(cleaned)
        cleaned = self._unescape_prose_asterisks(cleaned)
        cleaned = sanitize_compact_quiz(cleaned, max_questions=6)
        cleaned = renumber_compact_sections(cleaned)
        if not cleaned:
            raise RuntimeError("AI 未返回有效的复习讲义内容，请重试")

        final_md = f"# {course_name} · {session_label}（{d_label}）\n\n{cleaned}"
        elapsed = round(time.perf_counter() - t0, 2)
        return {
            "markdown": final_md,
            "subject_style": resolved_style,
            "effective_chars": self.count_effective_chars(final_md),
            "source_effective_chars": src_effective,
            "elapsed_sec": elapsed,
            "api_usage": self.get_usage_summary(),
        }

    @staticmethod
    def _sanitize_h5_fences(md: str) -> str:
        """Line-based state machine for ```h5 blocks so unclosed fences never swallow next blocks."""
        lines = (md or "").splitlines()
        out: list[str] = []
        in_h5 = False
        buf: list[str] = []
        note_line = "> [!NOTE] 交互图解生成未完整闭合，可点击右上角「重新生成」重试。"

        def _flush_h5(closed_cleanly: bool) -> None:
            nonlocal in_h5, buf
            body = "\n".join(buf)
            lower = body.lower()
            has_open_script = "<script" in lower
            has_close_script = "</script>" in lower
            broken = (
                not closed_cleanly
                or not body.strip()
                or (has_open_script and not has_close_script)
                or ("<html" in lower and "</html>" not in lower)
            )
            if broken:
                out.append(note_line)
            else:
                out.append("```h5")
                out.extend(buf)
                out.append("```")
            in_h5 = False
            buf = []

        for ln in lines:
            stripped = ln.strip()
            if in_h5:
                if stripped == "```":
                    _flush_h5(closed_cleanly=True)
                    continue
                if stripped.startswith("```") or re.match(r"^##\s+", stripped):
                    # Previous h5 block forgot its closing fence; drop it cleanly and re-process this line
                    _flush_h5(closed_cleanly=False)
                else:
                    buf.append(ln)
                    continue

            if re.match(r"^```h5\b", stripped, re.IGNORECASE):
                in_h5 = True
                buf = []
            else:
                out.append(ln)

        if in_h5:
            _flush_h5(closed_cleanly=False)

        return "\n".join(out).strip()

    @staticmethod
    def _unescape_prose_asterisks(md: str) -> str:
        """Convert escaped '\\*' outside code fences, inline code, and math spans into plain '*'."""
        parts = re.split(r"(```[\s\S]*?```|`[^`\n]+`|\$\$[\s\S]*?\$\$|\$[^$\n]+\$)", md or "")
        for i in range(0, len(parts), 2):
            parts[i] = parts[i].replace("\\*", "*")
        return "".join(parts)

    @staticmethod
    def _dedup_h2_sections(md: str) -> str:
        """Normalize misplaced H2 sub-numbers, deduplicate whole H2 blocks by section slot, and keep richest H3."""
        # Pass 1: fix decimal subsection headings accidentally emitted as H2 (e.g. '## 2.17' -> '### 2.17')
        # and split into whole H2 blocks so duplicate H2 sections drop their entire body, not just the heading line.
        h2_blocks: list[tuple[str, list[str]]] = []
        cur_key = "__root__"
        cur_lines: list[str] = []
        in_code = False

        def _h2_slot_key(heading_line: str) -> str:
            num_m = re.match(r"^##\s*(\d+)\b", heading_line.strip())
            if num_m:
                return f"sec:{num_m.group(1)}"
            return "txt:" + re.sub(r"\s+", "", heading_line).lower()

        for ln in (md or "").splitlines():
            stripped = ln.strip()
            if stripped.startswith("```"):
                in_code = not in_code
            if not in_code:
                sub_m = re.match(r"^##\s+(\d+\.\d+\b.*)$", stripped)
                if sub_m:
                    ln = f"### {sub_m.group(1)}"
                    stripped = ln
                elif re.match(r"^##\s+.+$", stripped):
                    h2_blocks.append((cur_key, cur_lines))
                    cur_key = _h2_slot_key(stripped)
                    cur_lines = [ln]
                    continue
            cur_lines.append(ln)
        h2_blocks.append((cur_key, cur_lines))

        # Keep the richest whole H2 block per slot (ignore truncated stubs when a fuller block exists)
        best_h2_idx: dict[str, tuple[int, int]] = {}
        for idx, (k, lines) in enumerate(h2_blocks):
            if k == "__root__":
                continue
            body_len = sum(len(re.sub(r"\s+", "", x)) for x in lines[1:])
            prev = best_h2_idx.get(k)
            if prev is None or (body_len, idx) >= prev:
                best_h2_idx[k] = (body_len, idx)

        pass1_lines: list[str] = []
        for idx, (k, lines) in enumerate(h2_blocks):
            if k != "__root__" and best_h2_idx.get(k, (0, -1))[1] != idx:
                continue
            pass1_lines.extend(lines)

        # Pass 2: within each H2 section, if an H3 heading appears twice (by sub-number or normalized title),
        # keep the richest occurrence (most non-whitespace content, tie-break by later index).
        h3_blocks: list[tuple[str, str, list[str]]] = []  # (h2_key, h3_key, lines)
        cur_h2 = "__root__"
        cur_h3 = ""
        cur_lines = []
        in_code = False

        def _h3_slot_key(h2_key: str, heading_line: str) -> tuple[str, str]:
            sub_m = re.match(r"^###\s*(\d+\.\d+)\b", heading_line.strip())
            if sub_m:
                # Numbered subsections (e.g. 2.1, 3.2) are globally unique within one lecture note
                return ("__numbered__", f"sub:{sub_m.group(1)}")
            return (h2_key, "txt:" + re.sub(r"\s+", "", heading_line).lower())

        for ln in pass1_lines:
            stripped = ln.strip()
            if stripped.startswith("```"):
                in_code = not in_code
            if not in_code and re.match(r"^##\s+.+$", stripped):
                h3_blocks.append((cur_h2, cur_h3, cur_lines))
                cur_h2 = _h2_slot_key(stripped)
                cur_h3 = ""
                cur_lines = [ln]
                continue
            if not in_code and re.match(r"^###\s+.+$", stripped):
                h3_blocks.append((cur_h2, cur_h3, cur_lines))
                cur_h2_slot, cur_h3 = _h3_slot_key(cur_h2, stripped)
                h3_blocks_key_h2 = cur_h2_slot
                cur_lines = [ln]
                # Store effective h2 scope on the tuple when appending next
                cur_h2 = cur_h2 if h3_blocks_key_h2 != "__numbered__" else cur_h2
                continue
            cur_lines.append(ln)
        h3_blocks.append((cur_h2, cur_h3, cur_lines))

        best_idx: dict[tuple[str, str], tuple[int, int]] = {}  # key -> (body_chars, idx)
        for idx, (h2_k, h3_k, lines) in enumerate(h3_blocks):
            if h3_k:
                scope_k = "__numbered__" if h3_k.startswith("sub:") else h2_k
                body_len = sum(len(re.sub(r"\s+", "", x)) for x in lines[1:])
                prev = best_idx.get((scope_k, h3_k))
                if prev is None or (body_len, idx) >= prev:
                    best_idx[(scope_k, h3_k)] = (body_len, idx)

        out_lines: list[str] = []
        for idx, (h2_k, h3_k, lines) in enumerate(h3_blocks):
            if h3_k:
                scope_k = "__numbered__" if h3_k.startswith("sub:") else h2_k
                if best_idx.get((scope_k, h3_k), (0, -1))[1] != idx:
                    continue
            out_lines.extend(lines)
        return "\n".join(out_lines).strip()

    @staticmethod
    def _extract_cheatsheet_source(md: str, max_chars: int = 5500) -> str:
        """Keep high-value sections (maps, matrices, formulas, traps) and strip H5 code & quizzes."""
        # Drop quiz section (supports both '## 6. 闭卷实战自测' and legacy '## 5. 闭卷自测提问')
        body = re.split(
            r"(?m)^##\s*(?:[56]\.\s*闭卷(?:实战)?自测|5\.\s*闭卷自测提问)",
            md,
            maxsplit=1,
        )[0].strip()
        # Drop H5 interactive visual section & raw ```h5 blocks so SVG/JS never eats token budget
        body = re.sub(
            r"(?ms)^##\s*3\.\s*交互式原理图解\b.*?(?=^##\s|\Z)",
            "",
            body,
        )
        body = re.sub(r"```h5\r?\n[\s\S]*?```", "", body).strip()
        if len(body) <= max_chars:
            return body
        # Preserve formulas & traps at the tail when trimming long sessions
        head_len = int(max_chars * 0.62)
        tail_len = max_chars - head_len - 12
        return f"{body[:head_len].rstrip()}\n\n...\n\n{body[-tail_len:].lstrip()}"

    def synthesize_course_cheatsheet(
        self,
        *,
        course_name: str,
        compact_sections: list[tuple[str, str]],
        syllabus_text: str = "",
    ) -> str:
        """Aggregate multiple session compact notes into one unified course-wide exam cheat sheet."""
        if not self.is_ready:
            raise RuntimeError("请先在系统设置中配置大模型 API Key")
        if not compact_sections:
            raise ValueError("当前课程尚未生成任何课次的浓缩笔记")

        per_session_budget = min(5500, max(1800, 46000 // max(1, len(compact_sections))))
        merged_blocks: list[str] = []
        for label, md in compact_sections:
            extracted = self._extract_cheatsheet_source(md, max_chars=per_session_budget)
            merged_blocks.append(f"### 【{label}】\n{extracted}")
        joined = "\n\n---\n\n".join(merged_blocks)
        if len(joined) > 48000:
            joined = joined[:48000]

        syllabus_clean = re.sub(r"\n{2,}", "\n", (syllabus_text or "").strip())
        syllabus_hint = (
            "\n4. 参考下方考试大纲，对大纲重点章节的公式与易错点可标注 `[大纲重点]`，同时保留全课核心基础。"
            if syllabus_clean
            else ""
        )
        system = (
            "你是大学期末考前总复习总编。请将这门课多节课的浓缩讲义，去重整合成一份【考前 10 分钟一页速查总表】。\n"
            "必须遵守：\n"
            "1. **篇幅严格精炼**：全表总字数控制在 **2,500～3,800 字以内**，只留表格、公式、口诀和陷阱清单，**严禁写大段背景或长篇文字解释**；\n"
            "2. 按知识主题归类，重点输出三大板块：\n"
            "   - `## 1. 全课核心公式与定理速查表`（公式 + 成立前提 + 变量说明，标准 LaTeX）\n"
            "   - `## 2. 全课核心算法 / 概念总对比表`（合并跨章节同类概念的对比表格）\n"
            "   - `## 3. 全课高频易错坑 Top 清单`（`> [!IMPORTANT]` 醒目卡片汇总 6～10 条最易丢分点）\n"
            "3. 语言极度凝练，不要任何时间戳、PPT 戳或废话套话，核心词用 `**加粗**`。"
            + syllabus_hint
        )
        syllabus_block = f"\n\n【本课程考试大纲】：\n{syllabus_clean[:6000]}" if syllabus_clean else ""
        user = f"课程名称：{course_name}\n共收录 {len(compact_sections)} 节浓缩讲义：{syllabus_block}\n\n{joined}"
        raw = self._chat(system, user, max_tokens=3200, retries=2)
        cleaned = self._close_unclosed_fences(clean_note_markdown(raw or ""))
        if cleaned and "## 3." not in cleaned:
            trap_raw = self._chat(
                "请补充 `## 3. 全课高频易错坑 Top 清单`（用 `> [!IMPORTANT]` 卡片汇总最易丢分点）。",
                f"课程：{course_name}\n已有内容摘要：\n{cleaned[:4000]}",
                max_tokens=2000,
                retries=1,
            )
            if (trap_raw or "").strip():
                cleaned = f"{cleaned.rstrip()}\n\n---\n\n{trap_raw.strip()}"
                cleaned = self._close_unclosed_fences(clean_note_markdown(cleaned))
        cleaned = self._strip_note_anchors(cleaned)
        if not cleaned:
            raise RuntimeError("全课总速查表生成失败，请重试")
        return f"# {course_name} · 全课考前总公式与速查表\n\n{cleaned}"

