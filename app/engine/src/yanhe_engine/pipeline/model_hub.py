"""Unified Model Hub for AI-assisted hotwords, title summary, transcript proofreading and notes."""

from __future__ import annotations

import json
import re
import threading
import time
from bisect import bisect_right
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import asdict, dataclass, field
from typing import Any, Callable

from yanhe_engine.kernel.cancel import check_cancelled
from yanhe_engine.kernel.config import LlmPolicyConfig
from yanhe_engine.pipeline.llm_exam_prep import ExamPrepLlmMixin
from yanhe_engine.pipeline.llm_qbank import QbankLlmMixin
from yanhe_engine.pipeline.transcript_polish import (
    align_proofread_output,
    build_windows,
    estimate_window_tokens,
    is_plausible_proofread,
    monotonic_fix,
    polish_segments,
    sanitize_model_output,
    sanitize_segment_times,
    to_simplified_chinese,
    window_source_text,
)

_PRESET_PROMPTS = {
    "detailed": "【风格：详尽实录】输出详尽、结构化的课堂学习笔记，完整保留推导逻辑、核心概念、例题思路、课堂案例与口头考点。",
    "exam": "【风格：考前提纲】以考前冲刺复习提纲形式整理，语言高度凝练，删减冗余铺垫，突出必背结论、高频考点、易错辨析与对比表格。",
    "formula": "【风格：公式推导】聚焦数学/物理/工程公式的严密推导、假设条件、变量物理意义与边界限制，所有公式必须使用标准 LaTeX（$...$ 或 $$...$$）。",
    "code": "【风格：实验代码】聚焦算法流程、数据结构、实验步骤、关键代码/伪代码、时间空间复杂度与工程避坑细节。",
}

_SOURCE_FOCUS_PROMPTS = {
    "balanced": "",
    "speech": (
        "【素材侧重：口述为主】本课核心干货主要在老师的口头讲述中，PPT 仅作提纲骨架与原文核对：\n"
        "- 每个知识点小节必须优先完整提炼口述里的三类必留内容：①**老师讲述主线与论证逻辑**；②**课堂案例、判例与推演过程**；③**老师的个人判断、评价与重点强调**（不要把这些当成“口语铺垫”砍掉）；\n"
        "- 课件原文只用来**核对法条/定义/专有名词/年份/人名**，严禁整段搬运未在口述中展开的课件背景文字；\n"
        "- 锚点规则：`[MM:SS]` 必写，`[PPT_X]` 仅在该小节确实引用当页核心信息时选附；纯口述展开或全课极少翻页时，只写 `[MM:SS]`，严禁反复机械贴 `[PPT_1]`。"
    ),
    "slides": (
        "【素材侧重：课件为主】本课核心知识密度集中在 PPT 公式、定义、图表与例题中：\n"
        "- 优先完整覆盖每页 PPT 的正式定义、公式条件、对比表格与作图/推导要点；\n"
        "- 老师口述用于补充理解直觉、易错提醒与解题技巧，并保持 `[MM:SS] [PPT_X]` 锚点准确对应。"
    ),
}

# Provider-specific switches that suppress chain-of-thought tokens.  Reasoning models otherwise
# burn the whole max_tokens budget on `reasoning_content` and return an EMPTY `content`,
# which used to make every proofreading batch silently fall back to the raw ASR text.
_THINKING_MODES = ("reasoning_effort_none", "thinking_disabled", "default")

from yanhe_engine.pipeline.note_chunks import (
    _ANCHOR_TIME_RE,
    _anchor_seconds,
    anchors_monotonic,
    calibrate_slide_anchors,
    clean_note_markdown,
    extract_compact_skeleton,
    filter_noise_skeleton_sections,
    find_missing_skeleton_topics,
    merge_sec2_subsections,
    normalize_note_structure,
    renumber_compact_sections,
    renumber_note_h2_headings,
    reorder_chapters_monotonic,
    repair_all_anchor_inversions,
    repair_minor_anchor_inversions,
    sanitize_compact_quiz,
    sanitize_fallback_chunk,
    split_skeleton_groups,
)

# Consecutive transcript spans that no slide window covers (page switches, Q&A, trailing summary)
# are kept together only while they are close in time; a longer silence starts a new block so the
# real timestamp of each block stays honest.
_AUDIO_ONLY_GROUP_GAP_SEC = 180.0

#: 模型把时间戳写乱时，第二次请求的追加提醒（比“退回逐字稿”便宜得多）。
_ORDER_RETRY_HINT = (
    "\n\n【重要】上一版的时间戳顺序乱了。请严格按 `[MM:SS]` 从小到大重写一遍，"
    "不许把后面的时间点写到前面，也不要重复贴同一时间戳。"
)

# Course-name driven terminology hints: the session folder already tells us the discipline,
# so inject standard terms for that discipline to anchor homophone correction.
_COURSE_TERM_HINTS: tuple[tuple[tuple[str, ...], tuple[str, ...]], ...] = (
    (
        ("生命科学", "生物", "遗传", "细胞", "分子", "医学", "生命"),
        (
            "密码子", "起始密码子", "终止密码子", "氨基酸", "转录", "翻译", "基因表达",
            "启动子", "操纵子", "核糖体", "中心法则", "蛋白质工程", "基因编辑",
        ),
    ),
    (
        ("人工智能", "机器学习", "深度学习", "神经网络", "计算科学", "数据", "智能"),
        (
            "Transformer", "注意力机制", "自回归", "词向量", "词嵌入", "反向传播", "梯度下降",
            "过拟合", "卷积神经网络", "循环神经网络", "大语言模型", "预训练", "微调",
        ),
    ),
    (
        ("线性代数", "高等数学", "数学分析", "概率", "统计", "数学"),
        (
            "行列式", "矩阵", "特征值", "特征向量", "秩", "线性无关", "正交化", "二次型",
            "泰勒展开", "傅里叶变换", "拉普拉斯变换", "极限", "导数", "积分", "分布",
        ),
    ),
    (
        ("管理", "经济", "金融", "会计", "工商"),
        ("博弈论", "运筹学", "供应链", "边际成本", "机会成本", "纳什均衡", "科层制"),
    ),
    (
        ("物理", "力学", "电磁", "光学", "量子"),
        ("麦克斯韦方程组", "薛定谔方程", "动量守恒", "能量守恒", "电场强度", "磁感应强度", "波函数"),
    ),
    (
        ("机械", "工程", "材料", "化工", "化学"),
        ("机械设计", "材料力学", "热处理", "公差配合", "化学反应速率", "催化剂", "相平衡"),
    ),
)


def course_term_hints(course_name: str) -> list[str]:
    """Return discipline terms implied by the course name (empty when nothing matches)."""
    name = (course_name or "").strip()
    if not name:
        return []
    hits: list[str] = []
    for keywords, terms in _COURSE_TERM_HINTS:
        if any(keyword in name for keyword in keywords):
            for term in terms:
                if term not in hits:
                    hits.append(term)
    return hits

_PROOFREAD_SYSTEM = (
    "你是大学课堂录音的书面整理编辑。输入文本来自自动语音识别（ASR），存在同音错字、断句错误、"
    "缺少标点、繁体字、口头禅和重复词。请把它整理成通顺、准确、可直接阅读的书面中文。\n"
    "必须遵守：\n"
    "1. 只做校对与排版：修正明显的同音/近音错字、不成词的字串、人名与学科专有名词、英文术语的"
    "误识，补全标点，把被切断的半句合并成完整句，可小幅调整语序与虚词使句子通顺；\n"
    "2. 遇到明显不成词、生僻怪字或语义不通的同音误识（如把“负责”听成“貟贞”、“系统”听成“系绒”、“老生”听成“老曾”、“新学期”听成“医学期”、“蛋白纸”“中指密码子”等），"
    "必须根据上下文、普通话发音与学科常识果断改为正确词语，绝不要把明显错误的同音字原样保留；"
    "当提供了【本段同时间段课件核心词】或【同时间段印证线索】时，必须将口述中的近音/模糊音（如平翘舌、前后鼻音）与英文术语中文谐音（如音译怪字）和课件原词高度交叉印证并果断校正；"
    "仅在无法判断且原词本身成词时保留原文，绝不编造原文没有的技术名词或结论；\n"
    "3. 绝不改写原意、不总结、不扩写、不编造；不确定的内容保留原文；所有数字、公式、英文缩写"
    "必须原样保留；\n"
    "4. 删除口头禅与无意义重复（如“这个这个”“就是说”“然后然后”），但不得删除任何知识点、"
    "例子、推导步骤或结论；\n"
    "5. 全部使用简体中文，英文术语保留原拼写；\n"
    "6. 按语义分段，段落之间空一行；\n"
    "7. 只输出整理后的正文：不要标题、不要解释、不要前言、不要 Markdown 代码块。"
)


@dataclass
class ProofreadReport:
    """Observable statistics for the transcript proofreading stage (never fail silently)."""

    enabled: bool = False
    model: str = ""
    thinking_mode: str = ""
    windows_total: int = 0
    windows_ok: int = 0
    windows_failed: int = 0
    chars_in: int = 0
    chars_out: int = 0
    segments_before: int = 0
    segments_after: int = 0
    glossary_fixes: int = 0
    course_name: str = ""
    error: str = ""
    failures: list[dict[str, Any]] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @property
    def did_apply(self) -> bool:
        return self.windows_ok > 0


def _is_param_rejection(exc: Exception) -> bool:
    """True when the provider rejected a request field (so the next variant may work)."""
    msg = str(exc).lower()
    if "max_tokens" in msg or "context length" in msg:
        return False
    if type(exc).__name__ in {"BadRequestError", "UnprocessableEntityError", "InvalidRequestError"}:
        return True
    return any(
        key in msg
        for key in ("unknown parameter", "unsupported", "not support", "unrecognized", "unexpected keyword")
    )


class UnifiedModelHub(ExamPrepLlmMixin, QbankLlmMixin):
    """Centralized OpenAI-compatible client with token-saving minimal context & local fallbacks."""

    def __init__(
        self,
        policy: LlmPolicyConfig,
        api_key: str,
        *,
        cancel_event: threading.Event | None = None,
    ) -> None:
        self.policy = policy
        self.api_key = api_key.strip()
        self.cancel_event = cancel_event
        self._client: Any = None
        self._thinking_mode: str | None = None
        self._mode_lock = threading.Lock()
        self._usage_lock = threading.Lock()
        self._usage_calls = 0
        self._usage_prompt_tokens = 0
        self._usage_completion_tokens = 0
        self._usage_cache_hit_tokens = 0
        self._usage_estimated = False

    def _record_usage(self, resp: Any, fallback_in_chars: int, fallback_out_chars: int) -> None:
        usage = getattr(resp, "usage", None)
        p_tok = getattr(usage, "prompt_tokens", None) if usage is not None else None
        c_tok = getattr(usage, "completion_tokens", None) if usage is not None else None
        hit_tok = getattr(usage, "prompt_cache_hit_tokens", None) if usage is not None else None
        est = p_tok is None or c_tok is None
        in_tok = int(p_tok) if p_tok is not None else max(1, int(fallback_in_chars / 1.4))
        out_tok = int(c_tok) if c_tok is not None else max(0, int(fallback_out_chars / 1.4))
        cache_tok = int(hit_tok) if hit_tok is not None else 0
        with self._usage_lock:
            self._usage_calls += 1
            self._usage_prompt_tokens += in_tok
            self._usage_completion_tokens += out_tok
            self._usage_cache_hit_tokens += cache_tok
            if est:
                self._usage_estimated = True

    def get_usage_summary(self) -> dict[str, Any]:
        """Return accumulated LLM token usage and estimated RMB cost for this hub instance."""
        from yanhe_engine.kernel.study_tools import calculate_llm_cost_rmb

        with self._usage_lock:
            calls = self._usage_calls
            p_tok = self._usage_prompt_tokens
            c_tok = self._usage_completion_tokens
            hit_tok = self._usage_cache_hit_tokens
            est = self._usage_estimated
        summary = calculate_llm_cost_rmb(self.policy.model, p_tok, c_tok, hit_tok)
        summary["calls"] = calls
        summary["is_estimated"] = est
        return summary

    @property
    def is_ready(self) -> bool:
        return bool(self.api_key)

    # ------------------------------------------------------------------ LLM plumbing
    def _get_client(self) -> Any:
        if self._client is None:
            from openai import OpenAI

            self._client = OpenAI(
                api_key=self.api_key,
                base_url=self.policy.base_url.rstrip("/"),
                timeout=240.0,
                max_retries=0,
            )
        return self._client

    def _mode_order(self) -> list[str]:
        with self._mode_lock:
            known = self._thinking_mode
        if known and known in _THINKING_MODES:
            return [known] + [m for m in _THINKING_MODES if m != known]
        return list(_THINKING_MODES)

    @staticmethod
    def _variant_kwargs(mode: str) -> dict[str, Any]:
        if mode == "reasoning_effort_none":
            return {"reasoning_effort": "none"}
        if mode == "thinking_disabled":
            return {"extra_body": {"thinking": {"type": "disabled"}}}
        return {}

    def _chat_once(
        self,
        system: str,
        user: str,
        *,
        max_tokens: int = 1800,
        retries: int = 2,
        temperature: float = 0.2,
        disable_thinking: bool = True,
    ) -> tuple[str, str]:
        """Single completion call returning `(text, finish_reason)`."""
        if not self.api_key:
            raise RuntimeError("未配置大模型 API Key")
        client = self._get_client()
        modes = self._mode_order() if disable_thinking else ["default"]
        errors: list[str] = []

        for mode in modes:
            kwargs = self._variant_kwargs(mode)
            for attempt in range(retries + 1):
                check_cancelled(self.cancel_event)
                try:
                    resp = client.chat.completions.create(
                        model=self.policy.model,
                        messages=[
                            {"role": "system", "content": system},
                            {"role": "user", "content": user},
                        ],
                        temperature=temperature,
                        max_tokens=max_tokens,
                        **kwargs,
                    )
                except Exception as exc:  # noqa: BLE001 - provider errors are heterogeneous
                    errors.append(f"{mode}: {type(exc).__name__}: {str(exc)[:180]}")
                    if _is_param_rejection(exc):
                        break  # this field is unsupported -> next variant
                    if attempt < retries:
                        check_cancelled(self.cancel_event)
                        time.sleep(1.5 * (attempt + 1))
                        continue
                    break

                choice = resp.choices[0]
                text = (choice.message.content or "").strip()
                finish_reason = str(getattr(choice, "finish_reason", "") or "")
                self._record_usage(resp, len(system) + len(user), len(text))
                if text:
                    with self._mode_lock:
                        self._thinking_mode = mode
                    return text, finish_reason
                usage = getattr(resp, "usage", None)
                errors.append(
                    f"{mode}: 空响应 (finish={finish_reason}, "
                    f"completion_tokens={getattr(usage, 'completion_tokens', None)})"
                )
                break  # no content with this variant -> try next

        raise RuntimeError("大模型调用失败：" + " | ".join(errors[-3:]))

    def _chat(
        self,
        system: str,
        user: str,
        *,
        max_tokens: int = 1800,
        retries: int = 2,
        temperature: float = 0.2,
        disable_thinking: bool = True,
        auto_continue: bool = True,
        max_continuations: int = 2,
    ) -> str:
        """Completion call with automatic continuation when truncated by `finish_reason == 'length'`."""
        text, finish_reason = self._chat_once(
            system,
            user,
            max_tokens=max_tokens,
            retries=retries,
            temperature=temperature,
            disable_thinking=disable_thinking,
        )
        if not auto_continue or max_tokens < 1200:
            return text

        assembled = text
        cont_count = 0
        while finish_reason == "length" and cont_count < max_continuations:
            cont_count += 1
            tail = assembled[-900:]
            cont_user = (
                "你刚才的 Markdown 输出因长度限制被截断。请**紧接着下方末尾片段的最后一个字符继续往下写**，"
                "补完剩余章节并正确闭合所有代码块（如 ```）。\n"
                "【绝对禁令】：严禁从头重写、严禁重复输出前面已经写过的 `## 1`、`## 2`、`## 3` 等章节或小节！\n\n"
                f"【已生成末尾片段（从此处紧接着续写）】：\n{tail}"
            )
            try:
                more, finish_reason = self._chat_once(
                    system,
                    cont_user,
                    max_tokens=max_tokens,
                    retries=retries,
                    temperature=temperature,
                    disable_thinking=disable_thinking,
                )
            except Exception:
                break
            if not more or more in assembled[-800:]:
                break
            # If the model ignored continuation and restarted from an already-emitted H2/H3 heading, abort continuation
            first_heading_m = re.search(r"(?m)^(#{2,3}\s+.+)$", more[:400])
            if first_heading_m:
                h_norm = re.sub(r"\s+", "", first_heading_m.group(1)).lower()
                existing_headings = {
                    re.sub(r"\s+", "", h).lower()
                    for h in re.findall(r"(?m)^#{2,3}\s+.+$", assembled)
                }
                if h_norm in existing_headings:
                    break
            assembled = assembled.rstrip() + "\n" + more.lstrip()
        return assembled

    # ------------------------------------------------------------------ transcript proofreading
    def proofread_transcript(
        self,
        segments: list[dict[str, Any]],
        hotwords: list[str],
        *,
        course_name: str = "",
        context_blocks: list[dict[str, Any]] | None = None,
        glossary: Any | None = None,
        workers: int = 3,
        progress: Callable[[int, int], None] | None = None,
    ) -> tuple[list[dict[str, Any]], ProofreadReport]:
        """Paragraph-level LLM proofreading with per-window quality gates and timestamp re-alignment.

        ASR segments are grouped into ~1100-character windows so the model sees enough context to
        repair homophones and split sentences properly.  Each window receives the matching slide
        OCR text plus the previous window's tail, and every window is validated; rejected windows
        fall back to the deterministic polish instead of leaking garbage or dropping text.
        """
        report = ProofreadReport(
            enabled=self.is_ready,
            model=self.policy.model,
            course_name=course_name,
            segments_before=len(segments),
        )
        if not (self.is_ready and segments):
            report.error = "未配置大模型 API Key" if not self.is_ready else "无逐字稿片段"
            return list(segments), report

        safe_segments = sanitize_segment_times(segments)
        windows = build_windows(safe_segments)
        report.windows_total = len(windows)
        if not windows:
            return list(segments), report

        hotword_text = "、".join([w for w in hotwords if w][:30]) or "无"
        discipline_terms = course_term_hints(course_name)
        results: dict[int, tuple[str | None, str]] = {}
        lock = threading.Lock()
        done = 0

        def _run(idx: int) -> None:
            nonlocal done
            source = window_source_text(windows[idx])
            prev_tail = window_source_text(windows[idx - 1])[-160:] if idx > 0 else ""
            slide_ctx = self._slide_context(context_blocks, windows[idx])
            align_hints = self._window_alignment_hints(windows[idx])
            text, reason = self._proofread_window(
                source,
                hotword_text,
                course_name,
                prev_tail,
                slide_ctx,
                discipline_terms,
                align_hints=align_hints,
            )
            with lock:
                results[idx] = (text, reason)
                done += 1
                if progress:
                    try:
                        progress(done, len(windows))
                    except Exception:
                        pass

        worker_count = max(1, min(int(workers), len(windows)))
        with ThreadPoolExecutor(max_workers=worker_count) as pool:
            futures = [pool.submit(_run, i) for i in range(len(windows))]
            for fut in as_completed(futures):
                fut.result()

        assembled: list[dict[str, Any]] = []
        para_cursor = 0
        for idx, window in enumerate(windows):
            source = window_source_text(window)
            report.chars_in += len(source)
            text, reason = results.get(idx, (None, "missing_result"))
            aligned: list[dict[str, Any]] = []
            if text:
                aligned = align_proofread_output(window, text, para_start=para_cursor)
            emitted: list[dict[str, Any]] = []
            if aligned:
                report.windows_ok += 1
                emitted = aligned
            else:
                fallback = polish_segments(window)
                for seg in fallback:
                    seg["para"] = int(seg.get("para", 0)) + para_cursor
                emitted = fallback
                report.windows_failed += 1
                if len(report.failures) < 8:
                    report.failures.append({"window": idx, "reason": reason, "chars": len(source)})
            assembled.extend(emitted)
            if emitted:
                para_cursor = max(int(s.get("para", 0)) for s in emitted) + 1

        if glossary is not None and assembled:
            fixes = 0
            for seg in assembled:
                original = str(seg.get("text", ""))
                fixed, pairs = glossary.apply(original)
                if fixed != original:
                    seg["text"] = fixed
                    fixes += len(pairs)
            report.glossary_fixes = fixes

        if assembled:
            assembled = monotonic_fix(assembled)
        report.segments_after = len(assembled)
        report.chars_out = sum(len(str(s.get("text", ""))) for s in assembled)
        with self._mode_lock:
            report.thinking_mode = self._thinking_mode or "default"
        if report.windows_ok == 0 and report.windows_total:
            report.error = "全部窗口校对失败：" + "; ".join(
                f"#{f['window']} {f['reason']}" for f in report.failures[:3]
            )
        return assembled, report

    @staticmethod
    def _window_alignment_hints(window: list[dict[str, Any]]) -> str:
        """Summarize local time-aligned PPT corrections found in this window."""
        seen: set[str] = set()
        hints: list[str] = []
        for seg in window:
            for fix in seg.get("ppt_aligned_fixes") or []:
                orig = str(fix.get("orig", "")).strip()
                fixed = str(fix.get("fixed", "")).strip()
                sids = ",".join(str(s) for s in (fix.get("slide_ids") or [])[:2])
                if not fixed or fixed in seen:
                    continue
                seen.add(fixed)
                tag = f"({sids})" if sids else ""
                hints.append(f"{orig}->{fixed}{tag}" if orig else f"{fixed}{tag}")
                if len(hints) >= 12:
                    return "、".join(hints)
        return "、".join(hints)

    @staticmethod
    def _slide_context(
        context_blocks: list[dict[str, Any]] | None,
        window: list[dict[str, Any]],
    ) -> str:
        """OCR text & per-slide terms of slides shown during this window."""
        if not context_blocks or not window:
            return ""
        win_start = float(window[0].get("start", 0.0))
        win_end = float(window[-1].get("end", win_start))
        lo = win_start - 25.0
        hi = max(win_start, win_end) + 25.0
        picked: list[str] = []
        term_pool: list[str] = []
        seen_terms: set[str] = set()
        for block in context_blocks:
            windows = block.get("windows")
            if isinstance(windows, list) and windows:
                in_win = any(float(w[1]) >= lo and float(w[0]) <= hi for w in windows)
            else:
                b_start = float(block.get("start", 0.0))
                b_end = float(block.get("end", b_start))
                in_win = not (b_end < lo or b_start > hi)
            if not in_win:
                continue
            for t in block.get("terms") or []:
                ts = str(t).strip()
                if ts and ts not in seen_terms:
                    seen_terms.add(ts)
                    term_pool.append(ts)
            text = str(block.get("text", "")).strip()
            if text and len(picked) < 3:
                sid = str(block.get("slide_id", "")).strip()
                prefix = f"[{sid}] " if sid else ""
                picked.append(f"{prefix}{text[:240]}")
        parts: list[str] = []
        if term_pool:
            parts.append("本段同时间段课件核心词（含2字词与英文术语）：" + "、".join(term_pool[:24]))
        if picked:
            parts.append("\n".join(picked))
        return "\n".join(parts)[:750]

    def _proofread_window(
        self,
        source: str,
        hotword_text: str,
        course_name: str,
        prev_tail: str = "",
        slide_context: str = "",
        discipline_terms: list[str] | None = None,
        align_hints: str = "",
    ) -> tuple[str | None, str]:
        """Proofread one window; returns (text, reason) where reason == "ok" on success."""
        if not source.strip():
            return None, "empty_source"
        if len(source) < 24:
            return source, "ok"

        header = ""
        if course_name:
            header += f"课程：{course_name}\n"
        if discipline_terms:
            header += (
                "该课程的学科标准术语（同音误识请优先按此校正）："
                + "、".join(discipline_terms[:20])
                + "\n"
            )
        header += f"课程术语（用于校正同音词，不必全部出现）：{hotword_text}\n"
        if align_hints:
            header += f"本地同时间段PPT印证线索（请结合语境二次核实并串联周边近音错词）：{align_hints}\n"
        if slide_context:
            header += f"本段对应的同一时间段课件内容（请与口述发音和语义高度交叉印证纠错，不要照抄）：\n{slide_context}\n"
        if prev_tail:
            header += f"上一段末尾（仅用于衔接，不要重复输出）：…{prev_tail}\n"
        user = header + f"\n待整理文本：\n{source}"
        budget = min(4096, max(600, estimate_window_tokens(source)))
        last_reason = "unknown"
        for attempt in range(2):
            try:
                raw = self._chat(_PROOFREAD_SYSTEM, user, max_tokens=budget, retries=1)
            except Exception as exc:  # noqa: BLE001
                last_reason = f"llm_error: {str(exc)[:160]}"
                continue
            candidate = to_simplified_chinese(sanitize_model_output(raw))
            ok, reason = is_plausible_proofread(source, candidate)
            if ok:
                return candidate, "ok"
            last_reason = reason
            user = (
                user.split("\n\n注意：")[0]
                + f"\n\n注意：上一次输出不合格（{reason}）。请完整输出整理后的全部正文，"
                "不要解释、不要省略、不要输出代码块。"
            )
        return None, last_reason

    def correct_transcript_segments(
        self, segments: list[dict[str, Any]], hotwords: list[str]
    ) -> list[dict[str, Any]]:
        """Backward-compatible wrapper around :meth:`proofread_transcript`."""
        corrected, _report = self.proofread_transcript(segments, hotwords, workers=1)
        return corrected


    def summarize_hotwords(self, ocr_texts: list[str], fallback: list[str]) -> list[str]:
        if not (self.is_ready and self.policy.enable_ai_hotwords):
            return fallback
        joined = "\n---\n".join(t[:400] for t in ocr_texts[:20] if t.strip())
        if not joined:
            return fallback
        try:
            raw = self._chat(
                "你是学术课件术语提取器。只输出 JSON 字符串数组，提取 10~18 个核心专业术语（不要人名、页码、学院名、日常虚词）。",
                f"从以下课件 OCR 文本提取核心专业术语：\n{joined[:5000]}",
                max_tokens=300,
            )
            match = re.search(r"\[.*\]", raw, re.DOTALL)
            if match:
                arr = json.loads(match.group(0))
                cleaned = [str(x).strip() for x in arr if str(x).strip()]
                if cleaned:
                    return cleaned[:20]
        except Exception:
            pass
        return fallback

    def summarize_lecture_title(
        self,
        ocr_texts: list[str],
        transcript_snippets: list[str],
        fallback_title: str,
    ) -> str:
        """Generate a concise content-first primary title (without mixing week/period)."""
        if not (self.is_ready and self.policy.enable_ai_title):
            return fallback_title
        non_empty_ocr = [t.strip() for t in ocr_texts if t and t.strip()]
        non_empty_speech = [s.strip() for s in transcript_snippets if s and s.strip()]

        def _sample_even(items: list[str], limit: int) -> list[str]:
            if len(items) <= limit:
                return items
            step = (len(items) - 1) / max(1, limit - 1)
            picked: list[str] = []
            seen: set[int] = set()
            for i in range(limit):
                idx = min(len(items) - 1, int(round(i * step)))
                if idx not in seen:
                    seen.add(idx)
                    picked.append(items[idx])
            return picked

        sampled_ocr = _sample_even(non_empty_ocr, 10)
        sampled_speech = _sample_even(non_empty_speech, 24)
        ocr_sample = "\n".join(t[:180] for t in sampled_ocr)
        speech_sample = " ".join(sampled_speech)[:1800]
        if not ocr_sample and not speech_sample:
            return fallback_title
        try:
            raw = self._chat(
                "你是课程标题归纳助手。以下是从全课开头、中段、结尾均匀抽样的课件与讲解内容，请综合全课主线提炼一个 6~16 个字的纯课程内容标题（如“组合体读图与几何体”或“行列式性质与初等变换”）。严禁只看开头片面概括，严禁包含周次、星期、节次或书名号。",
                f"课件片段（全课均匀抽样）：\n{ocr_sample}\n\n讲解片段（全课均匀抽样）：\n{speech_sample}",
                max_tokens=60,
            )
            cleaned = re.sub(r'[《》"“”\n\r]+', "", raw).strip("。；; ")
            if 3 <= len(cleaned) <= 28:
                return cleaned
        except Exception:
            pass
        return fallback_title

    @staticmethod
    def _fmt_mmss(sec: float) -> str:
        s = max(0, int(sec))
        mm, ss = divmod(s, 60)
        return f"{mm:02d}:{ss:02d}"

    def _build_lecture_time_chunks(
        self,
        slides: list[dict[str, Any]],
        cleaned_segments: list[dict[str, Any]],
        max_chars_per_chunk: int = 5000,
        *,
        source_focus: str = "balanced",
    ) -> list[str]:
        """Pack the lecture along ONE timeline: the transcript is the spine, PPT pages are labels.

        Each spoken segment belongs to the page that started most recently before it, so a teacher
        flipping back to an old slide simply opens a new run on that page instead of dragging later
        speech up to the page's first appearance.  A block is cut when the page label changes, when
        the speaker pauses longer than ``_AUDIO_ONLY_GROUP_GAP_SEC``, or when the block reaches
        ``max_chars_per_chunk``.  Blocks are therefore strictly chronological by construction and
        every sentence appears exactly once.
        """
        if not cleaned_segments:
            if not slides:
                return []
            # 无语音逐字稿时，退化为「纯课件按页顺序」分块，交由 AI 整理结构化课件笔记而非掉回碎片模板
            slide_blocks: list[str] = []
            cur_parts: list[str] = []
            cur_len = 0
            for idx, sl in enumerate(slides, start=1):
                raw_ocr = str(sl.get("ocr_text") or "").strip()
                if not raw_ocr:
                    continue
                segs = sl.get("segments") or []
                ts = float(segs[0].get("start_sec", 0.0)) if segs else 0.0
                block = f"【课件第 {idx} 页 | {self._fmt_mmss(ts)}】[PPT_{idx}]\n{raw_ocr}"
                if cur_parts and cur_len + len(block) + 2 > max_chars_per_chunk:
                    slide_blocks.append("\n\n".join(cur_parts))
                    cur_parts = [block]
                    cur_len = len(block)
                else:
                    cur_parts.append(block)
                    cur_len += len(block) + 2
            if cur_parts:
                slide_blocks.append("\n\n".join(cur_parts))
            return slide_blocks

        # 1) 每句归属“那一刻屏幕上是哪一页”：用 bisect_right 按开始时间降序匹配，
        #    老师翻回旧页时新窗口开始得更晚，倒序遇到的第一个覆盖窗口即为最晚窗口。
        owners: list[int | None] = [None] * len(cleaned_segments)
        windows_flat: list[tuple[float, float, float, int]] = []
        for slide_idx, slide in enumerate(slides):
            for win in slide.get("segments") or []:
                ws = float(win.get("start_sec", 0.0))
                lo = ws - 2.0
                hi = float(win.get("end_sec", 0.0)) + 2.0
                windows_flat.append((ws, lo, hi, slide_idx))
        windows_flat.sort(key=lambda w: w[0])
        win_starts = [w[0] for w in windows_flat]

        for seg_idx, seg in enumerate(cleaned_segments):
            seg_t = float(seg.get("start", seg.get("start_sec", 0.0)))
            pos = bisect_right(win_starts, seg_t + 2.0) - 1
            while pos >= 0:
                _ws, lo, hi, s_idx = windows_flat[pos]
                if lo <= seg_t <= hi:
                    owners[seg_idx] = s_idx
                    break
                pos -= 1

        # 2) 沿时间轴走一遍：页变了 / 讲话中断 / 字数到顶，就切块。
        blocks: list[dict[str, Any]] = []
        current: dict[str, Any] | None = None
        prev_t: float | None = None
        for seg_idx, seg in enumerate(cleaned_segments):
            text = str(seg.get("text", "")).strip()
            if not text:
                continue
            seg_t = float(seg.get("start", seg.get("start_sec", 0.0)))
            owner = owners[seg_idx]
            key: tuple[str, int | None] = ("slide", owner) if owner is not None else ("audio", None)
            gap_split = prev_t is not None and (seg_t - prev_t) > _AUDIO_ONLY_GROUP_GAP_SEC
            size_split = current is not None and current["chars"] + len(text) + 2 > max_chars_per_chunk
            if current is None or current["key"] != key or gap_split or size_split:
                current = {"key": key, "start": seg_t, "items": [(seg_t, text)], "chars": len(text)}
                blocks.append(current)
            else:
                current["items"].append((seg_t, text))
                current["chars"] += len(text) + 2
            prev_t = seg_t

        # 3) 全程没人讲话的课件页也留个位置（只放课件文字），但不能插进别的段落中间。
        spoken_pages = {b["key"][1] for b in blocks if b["key"][0] == "slide"}
        for slide_idx, slide in enumerate(slides):
            if slide_idx in spoken_pages:
                continue
            ocr = str(slide.get("ocr_text", "")).strip()
            windows = slide.get("segments") or []
            if not ocr or not windows:
                continue
            blocks.append(
                {
                    "key": ("slide", slide_idx),
                    "start": float(windows[0].get("start_sec", 0.0)),
                    "items": [],
                    "chars": 0,
                }
            )
        blocks.sort(key=lambda b: b["start"])

        ordered_blocks: list[dict[str, Any]] = []
        prev_end = float("-inf")
        for block in blocks:
            block_start = float(block["start"])
            if not block["items"] and block_start < prev_end:
                continue
            ordered_blocks.append(block)
            prev_end = max(prev_end, max((t for t, _ in block["items"]), default=block_start))

        # 4) 排版：块头时间 = 这一块自己第一句话的真实时刻。
        page_seen: dict[int, int] = {}
        page_part: dict[int, int] = {}
        prev_key: tuple[str, int | None] | None = None
        chunks: list[str] = []
        cur_chunk: list[str] = []
        cur_chars = 0
        for block in ordered_blocks:
            kind, slide_idx = block["key"]
            own_ts = self._fmt_mmss(block["start"])
            if kind == "slide" and slide_idx is not None:
                ocr = str(slides[slide_idx].get("ocr_text", "")).strip()
                page_seen[slide_idx] = page_seen.get(slide_idx, 0) + 1
                if block["key"] == prev_key:
                    page_part[slide_idx] = page_part.get(slide_idx, 1) + 1
                else:
                    page_part[slide_idx] = 1
                suffix = "" if page_part[slide_idx] == 1 else f"（续{page_part[slide_idx]}）"
                revisit = "（回看）" if page_seen[slide_idx] > 1 and page_part[slide_idx] == 1 else ""
                head = f"[PPT_{slide_idx + 1}] [{own_ts}]{revisit}{suffix}"
                body = "\n".join(f"[{self._fmt_mmss(t)}] {x}" for t, x in block["items"])
                if source_focus == "speech":
                    # 口述为主模式：讲解实录置前作为正文主料；完整保留 PPT 原文放后作核对（绝不截断法条/定义）。
                    if body and ocr:
                        block_text = (
                            f"[{own_ts}]{revisit}{suffix} [PPT_{slide_idx + 1}]\n"
                            f"讲解实录：\n{body}\n"
                            f"【课件原文参考】（仅用于核对法条/定义/专有名词/年份，勿整段照抄）：{ocr}"
                        )
                    elif body:
                        block_text = f"[{own_ts}]{revisit}{suffix} [PPT_{slide_idx + 1}]\n讲解实录：\n{body}"
                    else:
                        block_text = f"{head}\n【课件原文参考】：{ocr}" if ocr else head
                else:
                    if ocr:
                        head += f"\n课件内容：{ocr}"
                    block_text = f"{head}\n讲解实录：\n{body}" if body else head
            else:
                head = f"[纯语音讲解] [{own_ts}]"
                body = "\n".join(f"[{self._fmt_mmss(t)}] {x}" for t, x in block["items"])
                block_text = f"{head}\n讲解实录：\n{body}" if body else head
            if cur_chunk and cur_chars + len(block_text) + 2 > max_chars_per_chunk:
                chunks.append("\n\n".join(cur_chunk))
                cur_chunk = [block_text]
                cur_chars = len(block_text)
            else:
                cur_chunk.append(block_text)
                cur_chars += len(block_text) + 2
            prev_key = block["key"]
        if cur_chunk:
            chunks.append("\n\n".join(cur_chunk))
        return chunks

    def synthesize_notes(
        self,
        *,
        course_name: str,
        primary_title: str,
        time_slot: str,
        slides: list[dict[str, Any]],
        cleaned_segments: list[dict[str, Any]],
        hotwords: list[str],
        progress: Callable[[int, int, str], None] | None = None,
    ) -> str | None:
        """Synthesize Markdown notes without long-lecture truncation via concurrent Map + chapter-wise Reduce."""
        if not self.is_ready:
            return None

        preset_guide = _PRESET_PROMPTS.get(self.policy.note_preset, _PRESET_PROMPTS["detailed"])
        source_focus = str(getattr(self.policy, "note_source_focus", "balanced") or "balanced")
        focus_guide = _SOURCE_FOCUS_PROMPTS.get(source_focus, "")
        focus_block = f"\n{focus_guide}" if focus_guide else ""
        chunks = self._build_lecture_time_chunks(
            slides,
            cleaned_segments,
            max_chars_per_chunk=5000,
            source_focus=source_focus,
        )
        if not chunks:
            return None

        anchor_rule_line = (
            "6. 真实锚点克制排版（防刷屏与防幻觉）：只在每个**知识点小节（`###` 小节或完整段落）最末尾**附带至多 1 组锚点，`[MM:SS]` 必写，`[PPT_X]` 仅在该小节确实引用/对应当页 PPT 核心信息时选附（纯口述展开只写 `[MM:SS]`，不要加反引号）；**严禁凭空捏造或猜测不存在的时间戳与页码**；\n"
            if source_focus == "speech"
            else "6. 真实双锚点克制排版（防刷屏与防幻觉）：只在每个**知识点小节（`###` 小节或完整段落）最末尾**附带至多 1 组锚点（严禁每条细碎列表都重复贴戳，也不要插在句子中间），严格按 `[MM:SS] [PPT_X]` 顺序排列（不要加反引号，纯语音段只写 `[MM:SS]`）；**严禁凭空捏造或猜测不存在的时间戳与页码**；\n"
        )

        wechat_style_rules = (
            "排版、可视化与重点分层硬性规范：\n"
            "1. 结构清晰与重点分级：一级标题 `#` 为课程主题，二级标题 `##` 分章节，三级标题 `###` 分知识点；"
            "开头必须先给出 `## 核心考点与知识框架`（提炼 3~5 条核心结论 + 1 张 `mermaid` 流程图梳理全课脉络）；\n"
            "2. 去废话与层次排版：过滤纯生活闲聊（如点名、发邮件琐事、口音寒暄）；"
            "核心概念与结论用 `**加粗**` + 无序列表（`- `），推导步骤用有序列表（`1. 2. 3.`），易混概念对比必须用标准 Markdown 表格（`| 维度 | A | B |`）；\n"
            "3. 重点提醒卡片：高频考点、易错点、定理前提条件使用 `> [!IMPORTANT] ...` 或 `> [!TIP] ...` 单独标出；\n"
            "4. 公式规范：所有数学/物理/化学公式必须使用标准 LaTeX（行内 `$...$`，独立公式 `$$...$$`）；\n"
            "5. 按需精准配图与交互动画（不滥用、有需要才加）：\n"
            "   - 逻辑/流程/因果关系用 ```mermaid 代码块（如 `flowchart LR` 或 `flowchart TD`）；\n"
            "   - 数据对比或函数趋势用 ```echarts 代码块（合法 JSON 配置）；\n"
            "   - 若课程涉及傅里叶叠加(`fourier`)、阻尼振动(`damped`)或正态分布(`normal`)，可配 ```interactive 代码块（如 `{\"type\":\"fourier\",\"title\":\"...\"}`）；\n"
            "   - 若课程涉及三维曲面(`surface`)、空间向量(`vectors`)、轨道(`orbit`)或齿轮机构(`gear`)，可配 ```3d 代码块（如 `{\"type\":\"vectors\",\"title\":\"...\"}`）；\n"
            + anchor_rule_line +
            "7. 同时间段 PPT 与口述交叉印证联想：主动将同一时间段 PPT 出现的核心术语/英文缩写/公式名，与老师口头讲述的原理、直觉比喻或简略提及的内容做交叉印证与知识点联想串联（例如补全中英文术语对照、把口头直觉对应到 PPT 正式概念），同时纠正残余近音口误。"
        )
        system = f"你是大学课程结构化与可视化笔记专家。{preset_guide}{focus_block}\n{wechat_style_rules}"

        if len(chunks) == 1:
            if progress:
                progress(1, 1, "正在生成 AI 结构化笔记...")
            user = (
                f"课程：{course_name}\n主题：{primary_title}\n时间：{time_slot}\n"
                f"核心术语：{' / '.join(hotwords[:15])}\n\n"
                + chunks[0]
            )
            try:
                raw_md = self._chat(system, user, max_tokens=6000)
                closed = self._close_unclosed_fences(raw_md)
                if not anchors_monotonic(closed):
                    closed = repair_all_anchor_inversions(closed)
                return calibrate_slide_anchors(closed, slides)
            except Exception:
                return None

        is_exam_preset = self.policy.note_preset == "exam"
        completeness_rule_map = (
            "- 优先提炼高频考点、必背结论、对比表格与核心公式，**主动砍掉课堂举例与口语铺垫**；\n"
            if is_exam_preset
            else "- 逻辑复杂的概念或过程可配 1 个简明 ```mermaid 流程图，**不得遗漏任何知识点或末尾总结**；\n"
        )
        anchor_rule_map = (
            "- 只在每个**知识点段落或小节末尾**附上 1 组真实锚点：`[MM:SS]` 必写，`[PPT_X]` 仅在该段确实引用当页核心信息时选附（严禁每条列表或纯口述段反复贴 `[PPT_1]`）。"
            if source_focus == "speech"
            else "- 只在每个**知识点段落或小节末尾**附上 1 组真实锚点（不要每条列表都重复贴戳），固定格式 `[MM:SS] [PPT_X]`，严禁编造时间戳。"
        )
        map_system = (
            f"你是大学课堂笔记分块提炼助手。请严格遵循以下输出风格：{preset_guide}{focus_block}\n"
            "请将本时间段的 PPT 与讲解实录提炼为重点清晰、层次分明的 Markdown 要点：\n"
            "- 过滤纯生活琐事与口头禅，突出核心定义、推导步骤、对比关系与课堂案例点睛；\n"
            "- **同时间段交叉印证与联想**：将同一时间段 PPT 上的关键术语/公式与老师口述的直觉解释、案例或略讲点串联起来，顺带修正口述中可能残留的近音误识；\n"
            "- 核心概念用 `**加粗**`，推导步骤用 `1. 2. 3.`，易混概念用 Markdown 表格，考点提醒用 `> [!IMPORTANT]`，公式用标准 LaTeX；\n"
            + completeness_rule_map +
            "- **严格按时间先后顺序组织**：本段内容一律按 `[MM:SS]` 由小到大排列，严禁把靠后的时间点提到前面；\n"
            "- 段首标注 `（回看）` 的，表示老师翻回旧页重讲：照常整理，但在该小节标题后也加 `（回看）`，方便区分同一页讲了两次；\n"
            + anchor_rule_map
        )
        total_chunks = len(chunks)
        chapter_groups = [list(range(i, min(i + 2, total_chunks))) for i in range(0, total_chunks, 2)]
        total_steps = total_chunks + len(chapter_groups) + 1
        step_lock = threading.Lock()
        done_steps = 0
        done_chunks = 0
        done_chapters = 0

        def _tick(kind: str, total_kind: int = 0, label_prefix: str = "") -> None:
            nonlocal done_steps, done_chunks, done_chapters
            with step_lock:
                done_steps += 1
                cur = done_steps
                if total_kind > 0:
                    if kind == "chunk":
                        done_chunks += 1
                        kind_cur = done_chunks
                    else:
                        done_chapters += 1
                        kind_cur = done_chapters
                    msg = f"{label_prefix} ({kind_cur}/{total_kind})..."
                else:
                    msg = kind
            if progress:
                try:
                    progress(cur, total_steps, msg)
                except Exception:
                    pass

        partials_map: dict[int, str] = {}
        fallback_chunks: list[int] = []

        def _extract_chunk(idx: int) -> None:
            part_user = (
                f"课程：{course_name}（第 {idx + 1}/{total_chunks} 段，请完整提炼本段全部内容）\n"
                f"核心术语：{' / '.join(hotwords[:12])}\n\n"
                + chunks[idx]
            )
            candidate = ""
            try:
                part_md = self._chat(map_system, part_user, max_tokens=2800, retries=2)
                candidate = self._close_unclosed_fences(clean_note_markdown(part_md or ""))
                candidate = repair_minor_anchor_inversions(candidate)
            except Exception:
                candidate = ""
            if not candidate or not anchors_monotonic(candidate):
                # 优先让 AI 按时间顺序再输出一次；即使仍有个别时间戳倒退，也只矫正时间戳、绝不扔掉 AI 笔记退回生肉原文。
                try:
                    retry_md = self._chat(
                        map_system,
                        part_user + _ORDER_RETRY_HINT,
                        max_tokens=2800,
                        retries=1,
                    )
                    retry_candidate = self._close_unclosed_fences(clean_note_markdown(retry_md or ""))
                    retry_candidate = repair_minor_anchor_inversions(retry_candidate)
                    if retry_candidate:
                        candidate = retry_candidate if (not candidate or anchors_monotonic(retry_candidate)) else candidate
                except Exception:
                    pass
            if candidate:
                if not anchors_monotonic(candidate):
                    candidate = repair_all_anchor_inversions(candidate)
            else:
                # 仅当接口彻底报错/返回空时才作最后兜底
                candidate = sanitize_fallback_chunk(chunks[idx])
                fallback_chunks.append(idx)
            partials_map[idx] = candidate
            _tick("chunk", total_chunks, "AI 笔记分段提炼")

        map_workers = min(3, total_chunks)
        with ThreadPoolExecutor(max_workers=map_workers) as pool:
            futs = [pool.submit(_extract_chunk, i) for i in range(total_chunks)]
            for fut in futs:
                fut.result()

        partials = [partials_map[i] for i in range(total_chunks)]
        if not partials:
            return None

        # Refine each 2-chunk section independently so long lectures (60~150 min) never hit one single max_tokens wall
        completeness_rule_ch = (
            "- 高度凝练，仅保留核心结论、对比表、公式前提与高频考点，只在每个**小节末尾**附带 1 组真实锚点；\n"
            if is_exam_preset
            else (
                "- 完整保留本段全部知识点、老师口述的案例与论证链条，只在每个**知识点小节或完整段落最末尾**附带 1 组真实锚点（`[MM:SS]` 必写，`[PPT_X]` 仅在确实对应当页核心信息时选附，严禁纯口述段机械贴 `[PPT_X]`）；\n"
                if source_focus == "speech"
                else "- 完整保留本段全部知识点、推导过程，只在每个**知识点小节或完整段落最末尾**附带 1 组真实锚点（固定格式 `[MM:SS] [PPT_X]`，不要每行重复贴戳、不要加反引号），严禁删减后半段或捏造时间戳；\n"
            )
        )
        chapter_system = (
            f"你是大学课程章节笔记整理专家。{preset_guide}{focus_block}\n"
            "请将本时间段的提炼要点整理成排版精美、层次分明的 Markdown 章节（使用 `##` 二级标题和 `###` 三级标题）：\n"
            "- 重点分级：核心结论用 `**加粗**`，推导步骤用 `1. 2. 3.`，易混概念整理成 Markdown 对比表格，重要考点用 `> [!IMPORTANT]`，公式用标准 LaTeX；\n"
            "- 若本节有清晰流程、结构对比或符合数理模型（`fourier`/`damped`/`normal`、`surface`/`vectors`/`orbit`/`gear`），可精准配 1 个 ```mermaid / ```echarts / ```interactive / ```3d 可视化块（切忌滥用）；\n"
            + completeness_rule_ch +
            "- **时间轴严格递增**：各小节必须按 `[MM:SS]` 从小到大排列，靠后的时间点绝不能出现在前面；同一时间戳不要重复贴，也不要把前面时间段的语音补到本章末尾；\n"
            "- **不许重复与空泛标题**：同一个知识点（如“压力角”“机构拆分”）在本章只保留一处，内容合并进同一小节，不要换个标题再写一遍；严禁使用「核心思想」「课堂讲解要点」「核心定义」等空泛小标题，必须带上具体知识点名称；\n"
            "- 原文里带 `（回看）` 标记的小节，整理后继续保留该标记；\n"
            "- **编号全篇连续**：小节编号按整篇顺序一路往下（不要每章都从“一、”重新开始）；\n"
            "- 不要输出 `#` 一级总标题（总标题由外层统一生成）。"
        )
        chapters_map: dict[int, str] = {}
        fallback_chapters: list[int] = []

        def _refine_chapter(g_idx: int, idxs: list[int]) -> None:
            combined = "\n\n---\n\n".join(partials[i] for i in idxs)
            ch_user = (
                f"课程：{course_name} · {primary_title}（第 {g_idx + 1}/{len(chapter_groups)} 章）\n"
                f"核心术语：{' / '.join(hotwords[:12])}\n\n"
                "请整理本章节的完整结构化笔记（保留全部知识点与真实 `[MM:SS]`/`[PPT_X]` 锚点）：\n\n"
                + combined
            )
            candidate = ""
            try:
                ch_md = self._chat(chapter_system, ch_user, max_tokens=4096, retries=2)
                candidate = self._close_unclosed_fences(clean_note_markdown(ch_md or ""))
                candidate = repair_minor_anchor_inversions(candidate)
            except Exception:
                candidate = ""
            if not candidate or not anchors_monotonic(candidate):
                try:
                    retry_md = self._chat(
                        chapter_system,
                        ch_user + _ORDER_RETRY_HINT,
                        max_tokens=4096,
                        retries=1,
                    )
                    retry_candidate = self._close_unclosed_fences(clean_note_markdown(retry_md or ""))
                    retry_candidate = repair_minor_anchor_inversions(retry_candidate)
                    if retry_candidate:
                        candidate = retry_candidate if (not candidate or anchors_monotonic(retry_candidate)) else candidate
                except Exception:
                    pass
            if candidate:
                if not anchors_monotonic(candidate):
                    candidate = repair_all_anchor_inversions(candidate)
            else:
                # 仅当接口彻底报错/返回空时才退回分段提炼结果
                candidate = sanitize_fallback_chunk(combined)
                fallback_chapters.append(g_idx)
            chapters_map[g_idx] = candidate
            _tick("chapter", len(chapter_groups), "AI 笔记章节精修")

        ch_workers = min(3, len(chapter_groups))
        with ThreadPoolExecutor(max_workers=ch_workers) as pool:
            futs = [pool.submit(_refine_chapter, gi, grp) for gi, grp in enumerate(chapter_groups)]
            for fut in futs:
                fut.result()

        refined_chapters = [chapters_map[gi] for gi in range(len(chapter_groups))]

        # Compact overview header covering the entire lecture from start to finish
        overview_snippets = "\n".join(
            f"- 第{i + 1}段要点：{p.splitlines()[0][:120] if p.splitlines() else ''}"
            for i, p in enumerate(partials)
        )
        overview_user = (
            f"课程：{course_name}\n主题：{primary_title}\n时间：{time_slot}\n"
            f"核心术语：{' / '.join(hotwords[:15])}\n\n"
            f"请为整堂课撰写简明的【课程导览与核心考点总览】：\n"
            f"1. 一级标题 `# {course_name} — {primary_title}`；\n"
            "2. `## 核心考点与知识框架`：用 3~5 条加粗结论点明本课核心主线与考前必背重点；\n"
            "3. 附 1 张 ```mermaid `flowchart LR` 知识脉络图，串联本课核心概念（不超过 8 个节点）；\n"
            "不要重复展开各章节细节，总字数不超过 700 字：\n\n"
            + overview_snippets[:6000]
        )
        overview_md = f"# {course_name} — {primary_title}\n\n**时间**：{time_slot}　|　**核心术语**：{' / '.join(hotwords[:15])}"
        try:
            ov = self._chat(system, overview_user, max_tokens=1400, retries=1)
            if ov and ov.strip():
                overview_md = self._close_unclosed_fences(ov.strip())
        except Exception:
            pass
        # 最后一道保险：整篇按首句时间重排章节（只动顺序，不改文字），保证从头读到尾不倒流。
        refined_chapters, moved_chapters = reorder_chapters_monotonic(refined_chapters)
        _tick(
            "AI 笔记总览生成完成"
            + (f"（{len(fallback_chunks)} 段、{len(fallback_chapters)} 章为保证时间顺序回退原文）"
               if (fallback_chunks or fallback_chapters) else "")
            + (f"（{moved_chapters} 章顺序已校正）" if moved_chapters else "")
        )

        final_md = overview_md.rstrip() + "\n\n---\n\n" + "\n\n---\n\n".join(refined_chapters)
        cleaned_final = renumber_note_h2_headings(
            normalize_note_structure(self._close_unclosed_fences(final_md))
        )
        if not anchors_monotonic(cleaned_final):
            cleaned_final = repair_all_anchor_inversions(cleaned_final)
        return calibrate_slide_anchors(cleaned_final, slides)

    @staticmethod
    def _close_unclosed_fences(md: str) -> str:
        """Ensure any truncated ``` code block is cleanly closed so Markdown rendering never breaks."""
        if md.count("```") % 2 == 1:
            return md.rstrip() + "\n```\n"
        return md

    def _chat_with_optional_image(
        self,
        system: str,
        user: str,
        *,
        image_data_url: str = "",
        max_tokens: int = 1200,
    ) -> str:
        """Try multimodal completion with image; seamlessly fall back to text-only if model rejects images."""
        if image_data_url and image_data_url.startswith("data:image/"):
            try:
                client = self._get_client()
                resp = client.chat.completions.create(
                    model=self.policy.model,
                    messages=[
                        {"role": "system", "content": system},
                        {
                            "role": "user",
                            "content": [
                                {"type": "text", "text": user},
                                {"type": "image_url", "image_url": {"url": image_data_url}},
                            ],
                        },
                    ],
                    temperature=0.2,
                    max_tokens=max_tokens,
                )
                txt = (resp.choices[0].message.content or "").strip()
                if txt:
                    return txt
            except Exception:
                pass
        return self._chat(system, user, max_tokens=max_tokens)

    def ask_question(
        self,
        *,
        question: str,
        selected_text: str = "",
        transcript_segments: list[dict[str, Any]],
        slides: list[dict[str, Any]],
        slide_id: str = "",
        image_data_url: str = "",
        time_sec: float | None = None,
    ) -> dict[str, Any]:
        """Answer a question grounded in lecture transcript, selected text, slide, or video frame."""
        target_slide = next((sl for sl in slides if slide_id and str(sl.get("slide_id", "")) == slide_id), None)
        focus_sec = time_sec
        if focus_sec is None and target_slide and target_slide.get("segments"):
            focus_sec = float(target_slide["segments"][0].get("start_sec", 0.0))

        if not self.is_ready:
            # Deterministic local keyword / time-window search fallback when no API key is configured
            q_terms = [t for t in re.split(r"\s+", question.strip()) if len(t) >= 2]
            hits: list[dict[str, Any]] = []
            for seg in transcript_segments:
                start_s = float(seg.get("start", seg.get("start_sec", 0.0)))
                txt = str(seg.get("text", ""))
                near_focus = focus_sec is not None and abs(start_s - focus_sec) <= 45.0
                if near_focus or any(t in txt for t in q_terms):
                    hits.append({"time_sec": round(start_s, 1), "snippet": txt})
                    if len(hits) >= 4:
                        break
            if not hits and not target_slide:
                return {
                    "answer": "当前未配置统一大模型 API Key，且本地逐字稿未检索到直接匹配句。请在“系统设置”配置 API Key 后使用语义问答。",
                    "citations": [],
                }
            lines = ["本地检索到以下相关讲解与课件内容（配置大模型 API Key 后可获完整 AI 解析）："]
            if target_slide:
                lines.append(f"- 选中课件 `{target_slide.get('slide_id')}`：{str(target_slide.get('ocr_text', ''))[:240]}")
            for h in hits:
                mm, ss = divmod(int(h["time_sec"]), 60)
                lines.append(f"- `[{mm:02d}:{ss:02d}]` {h['snippet']}")
            return {"answer": "\n".join(lines), "citations": hits}

        # Prioritize transcript segments near focus_sec (±180s) when a specific slide/frame is targeted
        if focus_sec is not None and transcript_segments:
            focused = [
                seg for seg in transcript_segments
                if abs(float(seg.get("start", seg.get("start_sec", 0.0))) - focus_sec) <= 180.0
            ]
            chosen_segs = (focused or transcript_segments)[:120]
        else:
            chosen_segs = transcript_segments[:120]

        context_lines: list[str] = []
        for seg in chosen_segs:
            start_s = int(float(seg.get("start", seg.get("start_sec", 0.0))))
            mm, ss = divmod(start_s, 60)
            context_lines.append(f"[{mm:02d}:{ss:02d}] {seg.get('text', '')}")

        slide_lines = [
            f"[{sl.get('slide_id')}] {str(sl.get('ocr_text', ''))[:160]}" for sl in slides[:20]
        ]
        target_desc = ""
        if target_slide:
            target_desc += f"重点针对课件 [{target_slide.get('slide_id')}]：\n{str(target_slide.get('ocr_text', ''))[:600]}\n\n"
        if focus_sec is not None:
            fmm, fss = divmod(max(0, int(focus_sec)), 60)
            target_desc += f"定位时间点：[{fmm:02d}:{fss:02d}]\n\n"

        system = (
            "你是课程助教。请结合提供的课程逐字稿（带时间戳）、PPT 文本以及用户附带的课件/视频截图画面回答学生提问。\n"
            "必须尽可能在回答中引用对应讲解时间点，格式为 `[MM:SS]`。"
        )
        user = (
            target_desc
            + (f"选中片段：{selected_text}\n\n" if selected_text else "")
            + f"学生提问：{question}\n\nPPT要点：\n"
            + "\n".join(slide_lines)[:3000]
            + "\n\n课堂讲解：\n"
            + "\n".join(context_lines)[:10000]
        )
        ans = self._chat_with_optional_image(system, user, image_data_url=image_data_url, max_tokens=1200)
        citations = []
        for m in re.finditer(r"\[(\d{1,2}):(\d{2})\]", ans):
            sec = int(m.group(1)) * 60 + int(m.group(2))
            citations.append({"time_sec": sec, "label": m.group(0)})
        return {"answer": ans, "citations": citations}

    def extract_ddl_items(
        self,
        *,
        course_name: str,
        session_label: str,
        evidence_blocks: list[dict[str, str]],
    ) -> list[dict[str, Any]]:
        """Extract clean, structured DDL / grading / exam entries from PPT, transcript, and images without truncation."""
        if not self.is_ready or not evidence_blocks:
            return []

        from datetime import datetime

        cur_year = datetime.now().year
        system = (
            "你是大学课程教务与学习规划助手。请从提供的课件 PPT、课堂录音或通知截图文字中，精准提炼真实的"
            "【作业/实验/论文/大作业 DDL】、【课程考核方式与成绩占比】、【期中/期末/小测/答辩安排】。\n"
            "必须遵守：\n"
            "1. 严格剔除纯课堂知识点讲解或学术概念中的干扰词（例如“实验原理/实验现象/该论文提出/某作业调度算法/第X周学过的内容”绝不是 DDL 或考核任务！只提取老师**明确布置给学生的待办任务、成绩构成比例或真实考试安排**）；\n"
            "2. 只输出 JSON 数组，不要输出任何额外文字或代码块标记；\n"
            "3. 每项字段格式：\n"
            '   {"kind": "ddl|grading|exam", "title": "精炼标题(4~24字)", '
            '"date": "YYYY-MM-DD或空字符串", "location": "提交平台或考试地点(没有则空)", '
            '"notes": "具体占比细则/要求/范围(没有则空)"}\n'
            f"4. 年份基准为 {cur_year} 年。若原文只写了月日（如 12月20日）或相对时间（如“下周五交”），"
            "请结合年份与课次时间参照尽力推算为 YYYY-MM-DD；无法确定具体日期（尤其是考核占比）时，`date` 必须留空 `\"\"`，严禁编造假日期；\n"
            "5. 将同一页 PPT 里的多项成绩占比（如平时30%+实验20%+期末50%）合并成 1 条清晰的 `grading` 记录，写入 `notes`；但不同次数的作业/实验请分别列出。"
        )

        # Pack into <=12,000-char batches so long sessions never lose tail blocks
        batches: list[list[str]] = []
        cur_batch: list[str] = []
        cur_chars = 0
        for b in evidence_blocks:
            entry = f"[{b.get('source', 'text')} · {b.get('label', '')}]\n{str(b.get('text', ''))[:1200]}"
            if cur_batch and cur_chars + len(entry) > 12000:
                batches.append(cur_batch)
                cur_batch = []
                cur_chars = 0
            cur_batch.append(entry)
            cur_chars += len(entry) + 2
        if cur_batch:
            batches.append(cur_batch)

        cleaned: list[dict[str, Any]] = []
        seen_keys: set[tuple[str, str, str]] = set()
        for batch in batches:
            joined = "\n\n".join(batch)
            user = (
                f"课程名称：{course_name}\n"
                f"课次时间参照：{session_label}\n\n"
                f"高疑片段：\n{joined}"
            )
            try:
                raw = self._chat(system, user, max_tokens=1800, retries=1)
                match = re.search(r"\[.*\]", raw, re.DOTALL)
                if not match:
                    continue
                arr = json.loads(match.group(0))
                if not isinstance(arr, list):
                    continue
                for item in arr[:20]:
                    if not isinstance(item, dict):
                        continue
                    kind = str(item.get("kind", "ddl")).strip().lower()
                    if kind not in {"ddl", "grading", "exam"}:
                        kind = "ddl"
                    title = str(item.get("title", "")).strip()
                    if not title:
                        continue
                    date_val = str(item.get("date", "")).strip()
                    if date_val and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date_val):
                        date_val = ""
                    dedup_key = (kind, re.sub(r"\s+", "", title).lower(), date_val)
                    if dedup_key in seen_keys:
                        continue
                    seen_keys.add(dedup_key)
                    cleaned.append(
                        {
                            "kind": kind,
                            "title": title[:60],
                            "date": date_val,
                            "location": str(item.get("location", "")).strip()[:60],
                            "notes": str(item.get("notes", "")).strip()[:300],
                        }
                    )
            except Exception:
                continue
        return cleaned

