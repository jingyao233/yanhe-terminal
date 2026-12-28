"""Question bank past-paper parsing, VLM OCR, generation, and grading mixin."""

from __future__ import annotations

import json
import re
from concurrent.futures import ThreadPoolExecutor
from typing import Any


class QbankLlmMixin:
    """Past-paper extraction, scanned PDF transcription, question generation, and grading."""

    _chat: Any
    _get_client: Any
    _record_usage: Any
    _mode_order: Any
    _variant_kwargs: Any
    is_ready: bool
    policy: Any

    @staticmethod
    def _parse_json_array_loose(raw: str) -> list[dict[str, Any]]:
        """Extract a JSON array of objects tolerantly from an LLM response."""
        text = (raw or "").strip()
        if not text:
            return []
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.IGNORECASE | re.DOTALL).strip()
        for candidate in (text,):
            try:
                parsed = json.loads(candidate)
                if isinstance(parsed, list):
                    return [x for x in parsed if isinstance(x, dict)]
                if isinstance(parsed, dict) and isinstance(parsed.get("questions"), list):
                    return [x for x in parsed["questions"] if isinstance(x, dict)]
            except json.JSONDecodeError:
                pass
        start = text.find("[")
        end = text.rfind("]")
        if start >= 0 and end > start:
            try:
                parsed = json.loads(text[start : end + 1])
                if isinstance(parsed, list):
                    return [x for x in parsed if isinstance(x, dict)]
            except json.JSONDecodeError:
                pass
        return []

    def extract_questions_from_past_paper(
        self,
        *,
        course_name: str,
        paper_text: str,
        paper_name: str = "",
        year: str = "",
    ) -> list[dict[str, Any]]:
        """Parse raw past-exam text into structured question dicts (chunked to avoid truncation)."""
        if not self.is_ready:
            raise RuntimeError("请先在系统设置中配置大模型 API Key")
        cleaned = (paper_text or "").strip()
        if not cleaned:
            raise ValueError("往年真题内容为空")

        # Chunk long papers (~3000 chars each) so LLM JSON outputs never get truncated at max_tokens=4096
        chunks: list[str] = []
        step = 3000
        if len(cleaned) <= step:
            chunks = [cleaned]
        else:
            pos = 0
            while pos < len(cleaned):
                end = min(len(cleaned), pos + step)
                if end < len(cleaned):
                    nl = cleaned.rfind("\n", pos + step // 2, end)
                    if nl > pos:
                        end = nl
                chunks.append(cleaned[pos:end].strip())
                pos = end

        system = (
            "你是大学课程真题结构化解析专家。请将输入的往年试卷文本拆解为严格合法的 JSON 数组。\n"
            "每个元素字段固定如下：\n"
            "- order_in_paper: 整数，题号顺序（从 1 开始）\n"
            "- type: 仅限 single_choice | multi_choice | true_false | fill_blank | short_answer | calculation\n"
            "- difficulty: 1~5 整数\n"
            "- knowledge_tags: 字符串数组（1~3 个核心考点）\n"
            "- stem: 题干正文（数学公式用标准 LaTeX `$...$` 或 `$$...$$`，保留原有表格/代码）\n"
            "- options: 选择题选项数组（如 `[\"A. ...\",\"B. ...\"]`），非选择题填空数组 `[]`\n"
            "- answer: 若原文含答案请准确提取；否则留空字符串 `\"\"`（严禁瞎编答案）\n"
            "- rubric: 主观题踩分点数组（无则 `[]`）\n"
            "- explanation: 若原文含解析则提取；否则留空 `\"\"`\n"
            "只输出纯 JSON 数组本身，不要 Markdown 解释文字。"
        )
        def _run_chunk(idx_and_chunk: tuple[int, str]) -> list[dict[str, Any]]:
            idx, chunk = idx_and_chunk
            user = (
                f"课程：{course_name}\n"
                f"试卷名称：{paper_name or '往年真题'}\n"
                f"年份：{year or '未知'}\n"
                f"片段：{idx}/{len(chunks)}\n\n"
                f"【试卷原文】：\n{chunk}"
            )
            raw = self._chat(system, user, max_tokens=4096, retries=2)
            return self._parse_json_array_loose(raw or "")

        if len(chunks) > 1:
            with ThreadPoolExecutor(max_workers=min(3, len(chunks))) as pool:
                chunk_results = list(pool.map(_run_chunk, enumerate(chunks, 1)))
        else:
            chunk_results = [_run_chunk((1, chunks[0]))]

        all_items: list[dict[str, Any]] = []
        for parsed in chunk_results:
            for offset, obj in enumerate(parsed, 1):
                obj["source"] = "past_paper"
                if year:
                    obj["year"] = year
                if paper_name:
                    obj["paper_name"] = paper_name
                if not obj.get("source_ref"):
                    num = obj.get("order_in_paper") or (len(all_items) + offset)
                    obj["source_ref"] = f"{paper_name or (year + '真题' if year else '往年真题')} 第{num}题"
                all_items.append(obj)
        if not all_items:
            raise RuntimeError("未能从该文档中识别出有效题目，请确认文本清晰且包含题干")
        return all_items

    def transcribe_scanned_paper_pages(self, image_data_urls: list[str], *, course_name: str = "") -> str:
        """Use configured OpenAI-compatible vision model to OCR scanned exam pages into LaTeX Markdown."""
        if not self.is_ready:
            raise RuntimeError("请先在系统设置中配置支持视觉识图的大模型 API Key")
        if not image_data_urls:
            raise ValueError("未提供待识别的试卷图片")
        client = self._get_client()

        def _ocr_page(idx_and_url: tuple[int, str]) -> str:
            idx, url = idx_and_url
            resp = client.chat.completions.create(
                model=self.policy.model,
                messages=[
                    {
                        "role": "system",
                        "content": (
                            "你是高校试卷高精度 OCR 助手。请逐题忠实转录图片中的文字、题号、选项与表格。"
                            "所有数学公式、分数、上下标、希腊字母必须转为标准 LaTeX（`$...$` 或 `$$...$$`）。"
                            "若题干包含示意图或曲线，在对应位置标注 `[原题含图]`。只输出正文，不要额外解释。"
                        ),
                    },
                    {
                        "role": "user",
                        "content": [
                            {"type": "text", "text": f"课程：{course_name or '通用'}，第 {idx} 页，请完整转录："},
                            {"type": "image_url", "image_url": {"url": url}},
                        ],
                    },
                ],
                max_tokens=3000,
                temperature=0.0,
            )
            txt = (resp.choices[0].message.content or "").strip() if resp.choices else ""
            self._record_usage(resp, 800, len(txt))
            return f"## 第 {idx} 页\n\n{txt}" if txt else ""

        if len(image_data_urls) > 1:
            with ThreadPoolExecutor(max_workers=min(3, len(image_data_urls))) as pool:
                page_texts = [t for t in pool.map(_ocr_page, enumerate(image_data_urls, 1)) if t]
        else:
            t0 = _ocr_page((1, image_data_urls[0]))
            page_texts = [t0] if t0 else []
        merged = "\n\n".join(page_texts).strip()
        if not merged:
            raise RuntimeError("视觉模型未识别出有效文字，请确认当前模型支持图片输入（如 qwen3-vl-plus / gemini-2.5-flash / gpt-4o）")
        return merged

    def generate_exam_questions(
        self,
        *,
        course_name: str,
        context_text: str,
        blueprint: dict[str, Any] | None = None,
        gen_mode: str = "high_freq",
        count: int = 5,
        question_types: list[str] | None = None,
        type_quota: dict[str, int] | None = None,
        difficulty: int = 3,
        custom_focus: str = "",
        teacher_cues: str = "",
        seed_question: dict[str, Any] | None = None,
        existing_stems_hint: list[str] | None = None,
        session_folder: str = "",
    ) -> list[dict[str, Any]]:
        """Generate targeted exam practice questions (micro-batch + anti-duplication + custom focus)."""
        if not self.is_ready:
            raise RuntimeError("请先在系统设置中配置大模型 API Key")
        target_n = max(1, min(10, int(count or 5)))
        mode_desc = {
            "high_freq": "严格参考真题画像的题型比例、设问风格与难度，命制高频核心考点模拟题",
            "gap_fill": "重点瞄准考试大纲/笔记中有覆盖、但现有真题画像尚未高频出现的盲区考点，补齐复习漏洞",
            "variant": "针对给出的母题/错题，保留核心考点与求解方法，替换数字、条件或应用场景，命制举一反三变式题",
        }.get(gen_mode, "命制贴合期末考核要求的高质量练习题")

        if type_quota:
            types_hint = "精确配比：" + "、".join(f"{k}×{v}题" for k, v in type_quota.items() if v > 0)
        elif question_types:
            types_hint = "、".join(question_types)
        else:
            types_hint = "单选 / 判断 / 填空 / 简答 / 计算 合理搭配"
        focus_block = f"\n【用户自定义关键方向要求（最高优先级）】：{custom_focus.strip()}" if custom_focus.strip() else ""
        cues_block = f"\n【老师录音原话考情强调】：{teacher_cues.strip()}" if teacher_cues.strip() else ""
        bp_block = ""
        if blueprint and blueprint.get("has_past_papers"):
            bp_block = (
                f"\n【往年真题画像】：共 {blueprint.get('past_paper_count', 0)} 题，"
                f"题型分布 {json.dumps(blueprint.get('type_counts', {}), ensure_ascii=False)}，"
                f"高频考点 {json.dumps(blueprint.get('top_tags', [])[:8], ensure_ascii=False)}"
            )
        seed_block = ""
        if seed_question:
            seed_block = (
                f"\n【母题/错题】：\n题干：{seed_question.get('stem', '')}\n"
                f"答案：{seed_question.get('answer', '')}\n"
                f"考点：{', '.join(seed_question.get('knowledge_tags') or [])}"
            )
        avoid_block = ""
        if existing_stems_hint:
            avoid_lines = "\n".join(f"- {s[:60]}" for s in existing_stems_hint[:25])
            avoid_block = f"\n【严禁重复或换皮重出以下已覆盖题目/考点】：\n{avoid_lines}"

        system = (
            "你是大学期末考试命题专家。请严格输出一个合法 JSON 数组，不要任何额外说明。\n"
            "每个元素字段固定如下：\n"
            "- type: 仅限 single_choice | multi_choice | true_false | fill_blank | short_answer | calculation\n"
            "- difficulty: 1~5 整数\n"
            "- knowledge_tags: 1~3 个核心考点标签数组\n"
            "- stem: 题干（公式用标准 LaTeX `$...$` / `$$...$$`）\n"
            "- options: 选择题提供 4 个选项（如 `[\"A. ...\",\"B. ...\",\"C. ...\",\"D. ...\"]`），干扰项必须来自学生常见误解/符号错误，严禁凑数废话；非选择题传 `[]`\n"
            "- answer: 准确答案（单选写单个字母如 A；多选写连续大写字母如 ACD；判断仅写 正确 或 错误；填空/简答/计算写完整标准答案）\n"
            "- rubric: 2~4 条简洁踩分点字符串数组\n"
            "- explanation: 2 句以内的核心思路与易错陷阱说明\n"
            "要求题目严谨、无自相矛盾、答案经过独立验算。"
        )
        user = (
            f"课程：{course_name}\n"
            f"命题模式：{gen_mode}（{mode_desc}）\n"
            f"目标题数：{target_n} 题\n"
            f"题型要求：{types_hint}\n"
            f"目标难度：{difficulty}/5"
            f"{focus_block}{cues_block}{bp_block}{seed_block}{avoid_block}\n\n"
            f"【参考学习资料】：\n{context_text[:10000]}"
        )
        raw = self._chat(system, user, max_tokens=4096, retries=2)
        items = self._parse_json_array_loose(raw or "")
        if not items:
            raise RuntimeError("AI 出题返回格式异常，请稍后重试")
        label_map = {"high_freq": "高频模拟", "gap_fill": "盲区补漏", "variant": "错题变式"}
        tag_label = label_map.get(gen_mode, "AI 练习")
        for idx, obj in enumerate(items, 1):
            obj["source"] = "ai_generated"
            obj["source_ref"] = f"{tag_label} #{idx}"
            if session_folder and not obj.get("session_folder"):
                obj["session_folder"] = session_folder
            if seed_question:
                obj["parent_qid"] = str(seed_question.get("id") or "")
                obj["parent_ref"] = str(seed_question.get("source_ref") or seed_question.get("stem", "")[:20])
                if seed_question.get("session_folder") and not obj.get("session_folder"):
                    obj["session_folder"] = seed_question["session_folder"]
        return items

    def verify_question_answer(
        self,
        *,
        stem: str,
        options: list[str],
        current_answer: str,
        explanation: str = "",
    ) -> dict[str, Any]:
        """On-demand independent verification of a single question's answer."""
        if not self.is_ready:
            raise RuntimeError("请先在系统设置中配置大模型 API Key")
        system = (
            "你是大学课程审题专家。请独立重新求解该题并核对现有答案是否正确，只输出合法 JSON 对象：\n"
            '{"is_correct": true/false, "suggested_answer": "独立求得的答案", "reason": "简短核验说明（1~2句）"}'
        )
        opts_text = "\n".join(options) if options else "（无选项）"
        user = (
            f"【题干】：{stem}\n【选项】：\n{opts_text}\n"
            f"【当前标注答案】：{current_answer or '空'}\n【当前解析】：{explanation or '无'}"
        )
        raw = self._chat(system, user, max_tokens=1024, retries=1)
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", (raw or "").strip(), flags=re.IGNORECASE | re.DOTALL).strip()
        try:
            start, end = cleaned.find("{"), cleaned.rfind("}")
            parsed = json.loads(cleaned[start : end + 1] if start >= 0 and end > start else cleaned)
        except Exception as exc:
            raise RuntimeError(f"AI 复核返回格式异常：{exc}") from exc
        return {
            "is_correct": bool(parsed.get("is_correct", True)),
            "suggested_answer": str(parsed.get("suggested_answer") or current_answer).strip(),
            "reason": str(parsed.get("reason") or "").strip(),
        }

    def grade_subjective_answer(
        self,
        *,
        stem: str,
        reference_answer: str,
        rubric: list[str],
        user_answer: str,
    ) -> dict[str, Any]:
        """Grade a student's subjective answer against reference answer & rubric."""
        if not self.is_ready:
            raise RuntimeError("请先在系统设置中配置大模型 API Key")
        if not (user_answer or "").strip():
            raise ValueError("请先输入你的作答草稿再发起 AI 批改")
        system = (
            "你是严谨的大学阅卷老师。请对照标准答案与踩分点批改学生作答，只输出合法 JSON 对象：\n"
            "{\n"
            '  "score": 0到100的整数,\n'
            '  "verdict": "wrong" | "fuzzy" | "mastered",\n'
            '  "hit_points": ["答对的关键点"],\n'
            '  "missing_points": ["漏答或错误点"],\n'
            '  "feedback": "2~3句简洁改进建议"\n'
            "}\n"
            "评分规则：>=85 为 mastered，55~84 为 fuzzy，<55 为 wrong。"
        )
        user = (
            f"【题干】：{stem}\n\n"
            f"【参考答案】：{reference_answer or '无'}\n\n"
            f"【踩分点】：{json.dumps(rubric or [], ensure_ascii=False)}\n\n"
            f"【学生作答】：{user_answer}"
        )
        raw = self._chat(system, user, max_tokens=1024, retries=1)
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", (raw or "").strip(), flags=re.IGNORECASE | re.DOTALL).strip()
        try:
            start, end = cleaned.find("{"), cleaned.rfind("}")
            parsed = json.loads(cleaned[start : end + 1] if start >= 0 and end > start else cleaned)
        except Exception as exc:
            raise RuntimeError(f"AI 批改返回格式异常：{exc}") from exc
        score = max(0, min(100, int(parsed.get("score") or 0)))
        verdict = str(parsed.get("verdict") or "").strip()
        if verdict not in {"wrong", "fuzzy", "mastered"}:
            verdict = "mastered" if score >= 85 else ("fuzzy" if score >= 55 else "wrong")
        return {
            "score": score,
            "verdict": verdict,
            "hit_points": [str(x) for x in (parsed.get("hit_points") or []) if str(x).strip()],
            "missing_points": [str(x) for x in (parsed.get("missing_points") or []) if str(x).strip()],
            "feedback": str(parsed.get("feedback") or "").strip(),
        }
