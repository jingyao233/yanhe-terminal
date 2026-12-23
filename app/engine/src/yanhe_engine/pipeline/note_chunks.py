"""Pure-Python note timeline alignment, anchor calibration, and markdown cleanup helpers."""

from __future__ import annotations

import re
from bisect import bisect_right
from typing import Any

_ANCHOR_TIME_RE = re.compile(r"\[(\d{1,3}):(\d{2})\]")

_NOTE_META_RE = re.compile(
    r"以下是本时间段[^\n]{0,80}"
    r"|以下是第\s*\d+\s*段[^\n]{0,80}"
    r"|以下按时间顺序[^\n]{0,80}"
    r"|^[ \t]*第\s*\d+\s*/\s*\d+\s*段[^\n]{0,40}$",
    re.MULTILINE,
)

_PAIR_SLIDE_RE = re.compile(
    r"\[(\d{1,3}):(\d{2})\](\s*)\[PPT[_\s]?(\d+)(?:\s*([-–—~至])\s*(\d+))?\]",
    re.IGNORECASE,
)

_TABLE_NOISE_LINE_RE = re.compile(r"^[\s\d.,+\-\u00b1$/()（）%℃°A-Za-z]{1,14}$")
_TABLE_NOTICE = "（本页为表格/图示，自动识别不可靠，请看原图）"


def _anchor_seconds(text: str) -> list[int]:
    """All ``[MM:SS]`` anchors of a note text, in document order, as seconds."""
    return [int(m.group(1)) * 60 + int(m.group(2)) for m in _ANCHOR_TIME_RE.finditer(text or "")]


def anchors_monotonic(text: str) -> bool:
    """True when the ``[MM:SS]`` anchors in a note chunk never go backwards."""
    seconds = _anchor_seconds(text)
    return all(seconds[i] <= seconds[i + 1] for i in range(len(seconds) - 1))


def repair_minor_anchor_inversions(text: str, *, force: bool = False) -> str:
    """Strip backward-referencing ``[MM:SS]`` brackets; when force=True, repair all inversions."""
    if not text or anchors_monotonic(text):
        return text
    matches = list(_ANCHOR_TIME_RE.finditer(text))
    if len(matches) < (2 if force else 3):
        return text
    max_sec = -1
    bad_indices: set[int] = set()
    for idx, m in enumerate(matches):
        sec = int(m.group(1)) * 60 + int(m.group(2))
        if sec < max_sec:
            bad_indices.add(idx)
        else:
            max_sec = sec
    if not bad_indices:
        return text
    if not force and (len(bad_indices) > 2 or (len(bad_indices) / len(matches)) > 0.30):
        return text
    pieces: list[str] = []
    last_pos = 0
    for idx, m in enumerate(matches):
        pieces.append(text[last_pos : m.start()])
        if idx in bad_indices:
            pieces.append(f"{m.group(1)}:{m.group(2)}")
        else:
            pieces.append(m.group(0))
        last_pos = m.end()
    pieces.append(text[last_pos:])
    repaired = "".join(pieces)
    return repaired if anchors_monotonic(repaired) else text


def repair_all_anchor_inversions(text: str) -> str:
    """Guarantee monotonic ``[MM:SS]`` anchors while preserving 100% of AI-written note content."""
    return repair_minor_anchor_inversions(text, force=True)


def calibrate_slide_anchors(text: str, slides: list[dict[str, Any]]) -> str:
    """Calibrate ``[PPT_X]`` page numbers right next to ``[MM:SS]`` against real slide windows (revisit-safe)."""
    if not text or not slides:
        return text
    total_slides = len(slides)
    windows_flat: list[tuple[float, float, float, int]] = []
    for slide_idx, slide in enumerate(slides):
        for win in slide.get("segments") or []:
            ws = float(win.get("start_sec", 0.0))
            we = float(win.get("end_sec", ws))
            windows_flat.append((ws, ws - 3.0, we + 3.0, slide_idx + 1))
    if not windows_flat:
        return text
    windows_flat.sort(key=lambda w: w[0])
    win_starts = [w[0] for w in windows_flat]

    def _pages_at(sec: float) -> list[int]:
        pos = bisect_right(win_starts, sec + 3.0) - 1
        found: list[int] = []
        while pos >= 0:
            _ws, lo, hi, pnum = windows_flat[pos]
            if lo <= sec <= hi and pnum not in found:
                found.append(pnum)
            pos -= 1
        return found

    def _repl(m: re.Match[str]) -> str:
        mm, ss, gap, head_s, _sep, tail_s = m.groups()
        sec = float(int(mm) * 60 + int(ss))
        visible = _pages_at(sec)
        if not visible:
            return m.group(0)
        head = int(head_s)
        tail = int(tail_s) if tail_s else head
        if tail_s:
            if 1 <= head <= tail <= total_slides and any(head <= p <= tail for p in visible):
                return m.group(0)
        else:
            if 1 <= head <= total_slides and head in visible:
                return m.group(0)
        true_page = visible[0]
        return f"[{mm}:{ss}]{gap}[PPT_{true_page}]"

    return _PAIR_SLIDE_RE.sub(_repl, text)


def clean_note_markdown(text: str) -> str:
    """Remove model-added level-1 headings and meta preambles so the note keeps one clean outline."""
    lines = [ln for ln in (text or "").splitlines() if not ln.lstrip().startswith("# ")]
    return _NOTE_META_RE.sub("", "\n".join(lines)).strip()


def _is_table_noise_line(line: str) -> bool:
    stripped = line.strip()
    return bool(stripped) and bool(_TABLE_NOISE_LINE_RE.fullmatch(stripped))


def _scrub_ocr_block(block: str, *, min_lines: int = 8, noise_ratio: float = 0.6) -> str:
    """Replace an OCR body made of numeric table crumbs with a one-line human-readable notice."""
    if "课件内容：" not in block:
        return block
    head, _, rest = block.partition("课件内容：")
    if "讲解实录：" in rest:
        ocr_part, _, speech = rest.partition("讲解实录：")
        speech = "讲解实录：" + speech
    else:
        ocr_part, speech = rest, ""
    lines = [ln for ln in ocr_part.splitlines() if ln.strip()]
    if len(lines) < min_lines:
        return block
    noise = sum(1 for ln in lines if _is_table_noise_line(ln))
    if noise / len(lines) < noise_ratio:
        return block
    return f"{head}课件内容：{_TABLE_NOTICE}" + (f"\n{speech}" if speech else "")


def sanitize_fallback_chunk(text: str) -> str:
    """Clean a raw chunk that stands in for an unusable model summary (no truncation allowed)."""
    if not text:
        return text
    blocks = [(_scrub_ocr_block(b) if b.startswith("[PPT_") else b) for b in text.split("\n\n")]
    return "\n\n".join(blocks).strip()


def normalize_note_structure(md: str) -> str:
    """Clean repetitive section summary headings ('本段小结') and collapse excess horizontal rules."""
    if not md:
        return md
    lines = md.splitlines()
    out: list[str] = []
    summary_seen = 0
    for ln in lines:
        stripped = ln.strip()
        if re.match(r"^#{2,4}\s*(?:本段小结|段落小结|本节小结)\s*$", stripped):
            summary_seen += 1
            if summary_seen > 1:
                out.append("**小节要点**：")
                continue
        out.append(ln)
    collapsed = re.sub(r"\n{3,}", "\n\n", "\n".join(out))
    collapsed = re.sub(r"(?:\n---\s*){2,}", "\n\n---\n\n", collapsed)
    return collapsed.strip()


_ZH_DIGITS = "零一二三四五六七八九"
_H2_NUM_RE = re.compile(r"^(##\s+)(?:[一二三四五六七八九十百]+|\d+)[、.．]\s*(.+)$")


def _to_zh_numeral(n: int) -> str:
    if n <= 0:
        return str(n)
    if n < 10:
        return _ZH_DIGITS[n]
    if n < 20:
        return "十" + (_ZH_DIGITS[n % 10] if n % 10 else "")
    if n < 100:
        tens, rem = divmod(n, 10)
        return _ZH_DIGITS[tens] + "十" + (_ZH_DIGITS[rem] if rem else "")
    return str(n)


def renumber_note_h2_headings(md: str) -> str:
    """Renumber numbered ``## 一、...`` headings sequentially across the full note."""
    if not md:
        return md
    out: list[str] = []
    in_fence = False
    seq = 0
    for ln in md.splitlines():
        if ln.lstrip().startswith("```"):
            in_fence = not in_fence
            out.append(ln)
            continue
        if not in_fence:
            m = _H2_NUM_RE.match(ln)
            if m:
                seq += 1
                out.append(f"{m.group(1)}{_to_zh_numeral(seq)}、{m.group(2)}")
                continue
        out.append(ln)
    return "\n".join(out)


def reorder_chapters_monotonic(chapters: list[str]) -> tuple[list[str], int]:
    """Sort chapters stably by their first anchor (allows minor overlap between adjacent chapters)."""
    if len(chapters) <= 1:
        return list(chapters), 0
    entries = []
    for idx, text in enumerate(chapters):
        anchors = _anchor_seconds(text)
        entries.append(
            {
                "idx": idx,
                "text": text,
                "first": anchors[0] if anchors else None,
            }
        )
    ordered = sorted(
        entries,
        key=lambda e: (e["first"] is None, e["first"] if e["first"] is not None else 0, e["idx"]),
    )
    moved = sum(1 for pos, entry in enumerate(ordered) if entry["idx"] != pos)
    return [entry["text"] for entry in ordered], moved


_STOP_TITLE_WORDS = frozenset(
    {
        "引言", "导言", "概述", "简介", "小结", "总结", "回顾", "复习",
        "讨论", "思考", "练习", "作业", "课堂", "本节", "本章", "部分",
        "问题", "内容", "基本", "概念", "定义", "原理", "方法", "应用",
        "例子", "案例", "分析", "对比", "区别", "关系", "特点", "特征",
    }
)


def _extract_topic_terms(title: str, body: str) -> list[str]:
    """Extract high-signal keywords from a section heading and its opening lines."""
    clean_title = re.sub(r"\[[^\]]+\]", "", title or "")
    clean_title = re.sub(r"^(?:[一二三四五六七八九十]+、|\d+(?:\.\d+)*[.、]?|第[一二三四五六七八九十\d]+[章节讲]\s*)", "", clean_title).strip()
    terms: list[str] = []
    seen: set[str] = set()

    def _add(tok: str) -> None:
        t = tok.strip()
        if len(t) < 2 or t in _STOP_TITLE_WORDS or t.lower() in seen:
            return
        seen.add(t.lower())
        terms.append(t)

    # English/alphanumeric acronyms and identifiers (e.g. AGI, CNN, IEEE, GPT-4)
    for m in re.findall(r"[A-Za-z][A-Za-z0-9_-]{1,20}", clean_title):
        _add(m)
    # Chinese segments split by punctuation/connectors
    for seg in re.split(r"[与及和或的、，,：:；;（）()《》“”\"'/\s·\-—]+", clean_title):
        if 2 <= len(seg) <= 10:
            _add(seg)
        elif len(seg) > 10:
            for sub in re.findall(r"[\u4e00-\u9fff]{2,6}", seg):
                _add(sub)

    if not terms and body:
        for m in re.findall(r"\*\*([^*\n]{2,16})\*\*", body[:600]):
            _add(m)
            if len(terms) >= 4:
                break
    return terms[:8]


def extract_compact_skeleton(notes_markdown: str) -> list[dict[str, Any]]:
    """Split raw lecture notes by H2 headings (outside code fences) into structured topic units."""
    text = (notes_markdown or "").strip()
    if not text:
        return []

    raw_sections: list[tuple[str, list[str]]] = []
    cur_title = ""
    cur_lines: list[str] = []
    in_fence = False

    for ln in text.splitlines():
        stripped = ln.strip()
        if stripped.startswith("```"):
            in_fence = not in_fence
        if not in_fence:
            h2 = re.match(r"^##\s+(.+)$", stripped)
            if h2:
                if cur_lines or cur_title:
                    raw_sections.append((cur_title or "导论与核心脉络", cur_lines))
                cur_title = re.sub(r"\[[^\]]+\]", "", h2.group(1)).strip()
                cur_lines = [ln]
                continue
        cur_lines.append(ln)

    if cur_lines or cur_title:
        raw_sections.append((cur_title or "导论与核心脉络", cur_lines))

    # Fallback chunking when raw notes lack H2 structure
    if len(raw_sections) <= 1 and len(text) > 5000:
        chunks: list[dict[str, Any]] = []
        pos = 0
        idx = 0
        while pos < len(text):
            end = min(len(text), pos + 4500)
            if end < len(text):
                nl = text.rfind("\n\n", pos + 2500, end)
                if nl > pos:
                    end = nl
            idx += 1
            body = text[pos:end].strip()
            chunks.append(
                {
                    "index": idx,
                    "title": f"课堂片段 {idx}",
                    "body": body,
                    "chars": len(body),
                    "terms": _extract_topic_terms("", body),
                }
            )
            pos = end
        return chunks

    sections: list[dict[str, Any]] = []
    for idx, (title, lines) in enumerate(raw_sections, 1):
        body = "\n".join(lines).strip()
        if not body:
            continue
        sections.append(
            {
                "index": idx,
                "title": title,
                "body": body,
                "chars": len(body),
                "terms": _extract_topic_terms(title, body),
            }
        )
    return sections


def split_skeleton_groups(
    sections: list[dict[str, Any]],
    max_chars_per_group: int = 18000,
) -> list[list[dict[str, Any]]]:
    """Group ordered skeleton sections into balanced batches without splitting any section."""
    if not sections:
        return []
    total_chars = sum(int(s.get("chars") or len(s.get("body", ""))) for s in sections)
    if total_chars <= max_chars_per_group:
        return [list(sections)]

    target_groups = max(2, (total_chars + max_chars_per_group - 1) // max_chars_per_group)
    target_size = max(6000, (total_chars + target_groups - 1) // target_groups)

    groups: list[list[dict[str, Any]]] = []
    cur_group: list[dict[str, Any]] = []
    cur_chars = 0

    for sec in sections:
        sec_len = int(sec.get("chars") or len(sec.get("body", "")))
        if cur_group and cur_chars + sec_len > max_chars_per_group and len(groups) + 1 < target_groups + 1:
            groups.append(cur_group)
            cur_group = [sec]
            cur_chars = sec_len
        elif cur_group and cur_chars >= target_size and len(groups) + 1 < target_groups:
            groups.append(cur_group)
            cur_group = [sec]
            cur_chars = sec_len
        else:
            cur_group.append(sec)
            cur_chars += sec_len

    if cur_group:
        groups.append(cur_group)
    return groups


_NOISE_TITLE_RE = re.compile(
    r"(?:本段小结|本段总结|本章小结|本章总结|本节小结|本节总结|回看|课堂插叙|段末收束|知识梳理|课后总结|"
    r"课程回顾|内容预告|课件总览|下课|答疑|作业布置|知识脉络总览|"
    r"教师.*情况|授课教师|个人简介|科研方向|配套教材|参考书目|课程.*架构|教学安排|"
    r"成绩评定|考核方式|竞赛指导|课程导入|图片展示|自我介绍|就业冲击|前言|引言|致谢)"
)


def filter_noise_skeleton_sections(sections: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Drop explicit review/recap/intro noise sections before compact synthesis; fallback to all if empty."""
    kept = [s for s in sections if not _NOISE_TITLE_RE.search(str(s.get("title") or ""))]
    return kept if kept else list(sections)


def _char_bigrams(text: str) -> set[str]:
    clean = re.sub(r"[^\u4e00-\u9fffA-Za-z0-9]+", "", (text or "").lower())
    if len(clean) < 2:
        return {clean} if clean else set()
    return {clean[i : i + 2] for i in range(len(clean) - 1)}


def _term_covered_in_text(term: str, target_lower: str, target_bigrams: set[str]) -> bool:
    t = (term or "").strip().lower()
    if not t:
        return False
    if t in target_lower:
        return True
    if len(t) >= 4:
        grams = _char_bigrams(t)
        if grams and (len(grams & target_bigrams) / len(grams)) >= 0.60:
            return True
    return False


def find_missing_skeleton_topics(
    sections: list[dict[str, Any]],
    generated_sec2_md: str,
    *,
    min_body_chars: int = 200,
) -> list[dict[str, Any]]:
    """Identify substantive source topics genuinely absent from generated Section 2 (synonym/bigram tolerant)."""
    target_lower = (generated_sec2_md or "").lower()
    target_bigrams = _char_bigrams(target_lower)
    missing: list[dict[str, Any]] = []
    for sec in sections:
        if int(sec.get("chars") or 0) < min_body_chars:
            continue
        if _NOISE_TITLE_RE.search(str(sec.get("title") or "")):
            continue
        terms = [t for t in (sec.get("terms") or []) if t]
        if not terms:
            continue
        if any(_term_covered_in_text(t, target_lower, target_bigrams) for t in terms):
            continue
        # Fallback: check overall title bigram coverage so paraphrased headings don't trigger duplicate top-ups
        title_clean = re.sub(r"^(?:[一二三四五六七八九十]+、|\d+(?:\.\d+)*[.、]?|第[一二三四五六七八九十\d]+[章节讲]\s*)", "", str(sec.get("title") or ""))
        title_grams = _char_bigrams(title_clean)
        if len(title_grams) >= 3 and (len(title_grams & target_bigrams) / len(title_grams)) >= 0.60:
            continue
        missing.append(sec)
    return missing


def _normalize_h3_title_core(raw_title: str) -> str:
    t = re.sub(r"\[[^\]]+\]", "", raw_title or "")
    t = re.sub(r"[（(]\s*(?:补充|回看|汇总|小结|续\d*)\s*[）)]", "", t)
    t = re.sub(r"^\d+\.\d+\s*", "", t)
    return re.sub(r"[^\u4e00-\u9fffA-Za-z0-9]+", "", t).lower()


def _is_duplicate_h3_title(candidate: str, seen_cores: list[str]) -> bool:
    core = _normalize_h3_title_core(candidate)
    if not core:
        return False
    cand_grams = _char_bigrams(core)
    for prev in seen_cores:
        if core == prev:
            return True
        if len(core) >= 4 and len(prev) >= 4:
            if core in prev or prev in core:
                return True
            prev_grams = _char_bigrams(prev)
            if cand_grams and prev_grams:
                overlap = len(cand_grams & prev_grams) / min(len(cand_grams), len(prev_grams))
                if overlap >= 0.72:
                    return True
    return False


def merge_sec2_subsections(*parts: str) -> str:
    """Merge multiple Section 2 fragments into one clean H2 block with deduped sequential ### 2.x numbering."""
    body_lines: list[str] = []
    seen_cores: list[str] = []
    in_fence = False
    skip_dup_block = False
    sub_idx = 0

    for raw in parts:
        skip_dup_block = False
        for ln in (raw or "").splitlines():
            stripped = ln.strip()
            if stripped.startswith("```"):
                in_fence = not in_fence
            if not in_fence:
                if re.match(r"^##\s+2\.", stripped):
                    skip_dup_block = False
                    continue
                if re.match(r"^##\s+[13456]\.", stripped):
                    # Stop absorbing if a batch accidentally drifted into another H2 section
                    break
                h3_m = re.match(r"^###\s+(?:2\.\d+\s*)?(.+)$", stripped)
                if h3_m:
                    title_raw = h3_m.group(1).strip()
                    if _is_duplicate_h3_title(title_raw, seen_cores):
                        skip_dup_block = True
                        continue
                    skip_dup_block = False
                    seen_cores.append(_normalize_h3_title_core(title_raw))
                    sub_idx += 1
                    body_lines.append(f"### 2.{sub_idx} {title_raw}")
                    continue
            if not skip_dup_block:
                body_lines.append(ln)
        body_lines.append("")

    merged_body = "\n".join(body_lines).strip()
    if not merged_body:
        return ""
    return f"## 2. 核心考点精讲与对比矩阵\n\n{merged_body}"


def renumber_compact_sections(md: str) -> str:
    """Renumber numbered H2 sections sequentially (1, 2, 3...) and align nested H3 x.y prefixes."""
    if not md:
        return md
    out: list[str] = []
    in_fence = False
    old_sec_num: int | None = None
    new_sec_num = 0
    for ln in md.splitlines():
        stripped = ln.strip()
        if stripped.startswith("```"):
            in_fence = not in_fence
            out.append(ln)
            continue
        if not in_fence:
            h2_m = re.match(r"^(##\s+)(\d+)([.、]\s*.+)$", ln)
            if h2_m:
                old_sec_num = int(h2_m.group(2))
                new_sec_num += 1
                out.append(f"{h2_m.group(1)}{new_sec_num}{h2_m.group(3)}")
                continue
            if old_sec_num is not None and old_sec_num != new_sec_num:
                h3_m = re.match(rf"^(###\s+){old_sec_num}(\.\d+.*)$", ln)
                if h3_m:
                    out.append(f"{h3_m.group(1)}{new_sec_num}{h3_m.group(2)}")
                    continue
        out.append(ln)
    return "\n".join(out)


_QUIZ_TAIL_ADVICE_RE = re.compile(
    r"^(?:\*\*)?(?:自测|使用|复习|备考|答题)?(?:使用)?(?:建议|提示|说明|备注)[：:]?|^(?:###\s+)",
    re.IGNORECASE,
)


def sanitize_compact_quiz(md: str, *, max_questions: int = 6) -> str:
    """Cap quiz section at max_questions, drop trailing non-quiz advice, and close broken bold markers."""
    if not md:
        return md
    m = re.search(r"(?m)^##\s*(?:\d+[.、]\s*)?闭卷(?:实战)?自测.*$", md)
    if not m:
        return md
    head = md[: m.start()].rstrip()
    quiz_header = m.group(0).strip()
    quiz_body = md[m.end() :]

    lines = quiz_body.splitlines()
    # Fix unclosed '**参考答案：' / '**解题思路与踩分点：'
    fixed_lines: list[str] = []
    for ln in lines:
        ln = re.sub(r"\*\*参考答案[：:]\s*(?!\*\*)", "**参考答案：** ", ln)
        ln = re.sub(r"\*\*解题思路(?:与踩分点)?[：:]\s*(?!\*\*)", lambda mm: f"{mm.group(0).rstrip()}** ", ln)
        fixed_lines.append(ln)

    preamble: list[str] = []
    questions: list[list[str]] = []
    cur_q: list[str] | None = None
    in_ans_or_hint = False

    for ln in fixed_lines:
        st = ln.strip()
        if re.match(r"^\d+[.、]\s*(?:\*\*)?Q\d+[：:]?", st, re.IGNORECASE):
            if cur_q is not None:
                questions.append(cur_q)
            cur_q = [ln]
            in_ans_or_hint = False
            continue
        if cur_q is None:
            preamble.append(ln)
            continue
        if st.startswith(">"):
            body_after_gt = st.lstrip(">").strip()
            if in_ans_or_hint and _QUIZ_TAIL_ADVICE_RE.match(body_after_gt):
                break
            if re.search(r"(?:参考答案|解题思路)", body_after_gt):
                in_ans_or_hint = True
            cur_q.append(ln)
        elif in_ans_or_hint and _QUIZ_TAIL_ADVICE_RE.match(st):
            # Stop absorbing trailing advice/remarks once a question's answer ended
            break
        elif st == "---" and in_ans_or_hint:
            cur_q.append(ln)
        else:
            cur_q.append(ln)

    if cur_q is not None:
        questions.append(cur_q)

    kept_questions = questions[:max_questions]
    body_parts: list[str] = []
    pre_text = "\n".join(preamble).strip()
    if pre_text:
        body_parts.append(pre_text)
    for q_lines in kept_questions:
        while q_lines and q_lines[-1].strip() in ("", "---"):
            q_lines.pop()
        if q_lines:
            body_parts.append("\n".join(q_lines))

    quiz_final = quiz_header + ("\n\n" + "\n\n".join(body_parts) if body_parts else "")
    return f"{head}\n\n{quiz_final}".strip() if head else quiz_final.strip()

