"""Fast deterministic parser for structured Moodle/Chaoxing/course PDF question banks."""

from __future__ import annotations

import hashlib
import re
from pathlib import Path
from typing import Any

from yanhe_engine.kernel.qbank_models import _past_papers_dir

_PAGE_MARK_RE = re.compile(r"<<<__YH_PAGE_(\d+)__>>>")
_QUESTION_START_RE = re.compile(
    r"(?:^|\n)[ \t]*第\s*(\d+)\s*题(?:\s*试题\s*\d+)?[^\n]*(?=(?:\n[^\n]{0,120}){1,4}(?:ID\s*[:：]|试题正文|选择一项|答案\s*[:：]))",
    re.MULTILINE,
)
_INLINE_QUESTION_START_RE = re.compile(
    r"(?:^|\n)[ \t]*第\s*(\d+)\s*题[ \t]+试题[ \t]+\d+",
    re.MULTILINE,
)
_SECTION_HEADING_RE = re.compile(r"^[ \t]*(单选题/多选题|单选题|多选题|判断题|数值题|匹配题|简答题|填空题|计算题)[ \t]*$", re.MULTILINE)
_CHECKMARK_CHARS = ("✓", "✔", "☑")
_OPT_LINE_RE = re.compile(r"(?<![A-Za-z0-9])([A-Fa-f])\s*[.、．](?=\s|$)")
_NUMBERED_LETTER_OPT_RE = re.compile(r"(?:^|[\s,，;；])(\d)\s*[.、．]\s*([A-Fa-f])(?=\s|$)")
_FEEDBACK_SPLIT_RE = re.compile(
    r"反\s*馈(?=\s*(?:Your\s*answe|你的回答|您的答案|正确\s*答案|回答|答案))|(?:\n|[ \t]|错|对|。|！|!|）|\))反\s*馈"
)
_FEEDBACK_TAIL_NOISE_RE = re.compile(r"(?:反\s*馈\s*(?:Your\s*answe|你的回答|您的答案|正确\s*答案|回答)|Your\s*answe\s*r\s*is\s*\w*\.?|正确\s*答案\s*是\s*(?:[:：]|[“\"'])?.*$)", re.IGNORECASE)


def infer_paper_meta_from_filename(filename: str) -> tuple[str, str]:
    """Extract (year, paper_name) heuristically from a filename."""
    stem = Path(filename or "").stem.strip()
    if not stem:
        return "", ""
    m = re.search(r"(?<!\d)(20[12]\d)(?!\d)", stem)
    year = m.group(1) if m else ""
    paper_name = re.sub(r"\s+", " ", stem).strip(" _-·")
    return year, paper_name


def _repair_vertical_cjk_wraps(text: str) -> str:
    """Collapse PDF artifacts where Chinese/ASCII characters were wrapped one char per line."""
    lines = (text or "").replace("\r\n", "\n").replace("\r", "\n").split("\n")
    out: list[str] = []
    run: list[str] = []

    def flush_run() -> None:
        if not run:
            return
        if len(run) >= 3:
            merged = "".join(run)
            if out and len(out[-1]) <= 40 and not out[-1].endswith(("：", ":", "。", "？", "！", "；")):
                out[-1] = out[-1] + merged
            else:
                out.append(merged)
        else:
            out.extend(run)
        run.clear()

    for raw in lines:
        s = raw.strip()
        if not s:
            flush_run()
            continue
        if len(s) == 1 and re.match(r"[\u4e00-\u9fffA-Za-z0-9()（），,。.；;：:、\"'“”‘’]", s):
            run.append(s)
        else:
            flush_run()
            out.append(s)
    flush_run()
    return "\n".join(out)


def _norm_match_key(s: str) -> str:
    cleaned = s or ""
    for ch in _CHECKMARK_CHARS:
        cleaned = cleaned.replace(ch, "")
    return re.sub(r"[\s\u3000`'\"“”‘’。，,；;：:、()（）\[\]【】]+", "", cleaned).lower()


def _split_glued_options(text: str) -> str:
    """Insert a space before option markers glued to prior text, e.g. '1:2E. 1:1' or '点CD. 点D'."""
    s = re.sub(r"([\u4e00-\u9fff0-9\)）])([A-Fa-f])\s*([.、．])(?=\s|$)", r"\1 \2\3", text)
    s = re.sub(r"(?<=[点线面角边图])([A-Fa-f])([A-Fa-f])\s*([.、．])(?=\s|$)", r"\1 \2\3", s)
    s = re.sub(r"\b([A-Fa-f])\s*\.\s*(?=\S)", r"\1. ", s)
    return s


def _strip_option_feedback_noise(val: str) -> str:
    """Strip any leaked Moodle feedback / answer text from an individual option body."""
    cleaned = val or ""
    # Truncate at inline '反 馈' followed by Moodle boilerplate
    m = re.search(r"反\s*馈\s*(?:Your|你的|您的|正确|回答|答案)", cleaned, re.IGNORECASE)
    if m:
        cleaned = cleaned[: m.start()]
    cleaned = re.sub(r"Your\s*answe\s*r\s*is[\s\w.]*$", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"正确\s*答案\s*是[\s\S]*$", "", cleaned)
    cleaned = re.sub(r"\s是\s*[:：][\s\S]*$", "", cleaned)
    cleaned = re.sub(r"你的回答[\s\S]*$", "", cleaned)
    cleaned = re.sub(r"您的答案[\s\S]*$", "", cleaned)
    return cleaned.strip(" \t,，;；")


def _parse_options_block(opt_text: str) -> tuple[list[str], set[str]]:
    """Parse options like `A. foo B. bar ✓` or `1. A 2. D 3. C 4. B` into normalized `['A. foo', ...]` and checked letter set."""
    flat = _repair_vertical_cjk_wraps(opt_text)
    flat = re.sub(r"[ \t]*\n[ \t]*", " ", flat).strip()
    flat = _split_glued_options(flat)
    matches = list(_OPT_LINE_RE.finditer(flat))
    if not matches:
        num_matches = list(_NUMBERED_LETTER_OPT_RE.finditer(flat))
        if len(num_matches) >= 2:
            letter_set = sorted({m.group(2).upper() for m in num_matches})
            return [f"{lt}. {lt}" for lt in letter_set], set()
        return [], set()
    opts_map: dict[str, str] = {}
    checked: set[str] = set()
    for i, m in enumerate(matches):
        letter = m.group(1).upper()
        val_start = m.end()
        val_end = matches[i + 1].start() if i + 1 < len(matches) else len(flat)
        val = flat[val_start:val_end].strip()
        has_check = any(ch in val for ch in _CHECKMARK_CHARS)
        for ch in _CHECKMARK_CHARS:
            val = val.replace(ch, "")
        val = _strip_option_feedback_noise(val)
        val = re.sub(r"\s+", " ", val).strip(" \t,，;；")
        if has_check:
            checked.add(letter)
        if letter not in opts_map or (len(val) > len(opts_map[letter])):
            opts_map[letter] = val
    letters = sorted(opts_map.keys())
    return [f"{lt}. {opts_map[lt]}" if opts_map[lt] else f"{lt}." for lt in letters], checked


def _map_answer_to_letters(raw_answer: str, options: list[str], checked_letters: set[str]) -> str:
    """Map answer text (e.g. '2:1, 5:1' or '右下角') back to option letters ('BC', 'A')."""
    if not options:
        return raw_answer.strip()
    opt_bodies: list[tuple[str, str]] = []
    for opt in options:
        m = re.match(r"^([A-F])\.\s*(.*)$", opt.strip())
        if m:
            opt_bodies.append((m.group(1), m.group(2).strip()))
    if not opt_bodies:
        return raw_answer.strip()

    # 1) Direct checkmark evidence from Moodle/Chaoxing PDF is usually exact
    if checked_letters and (not raw_answer or len(checked_letters) >= 1):
        valid_letters = {lt for lt, _ in opt_bodies}
        picked = sorted(checked_letters & valid_letters)
        if picked:
            # Cross-check if raw_answer suggests more items
            parts = [p.strip() for p in re.split(r"[,，;；]+", raw_answer or "") if p.strip()]
            if not parts or len(picked) == len(parts):
                return "".join(picked)

    # 2) Direct letter answer (e.g. 'A', 'AC', 'B, D')
    ans_clean = (raw_answer or "").strip()
    if ans_clean and re.fullmatch(r"[A-Fa-f](?:\s*[,，、\s]*[A-Fa-f])*", ans_clean):
        letters = sorted({ch.upper() for ch in ans_clean if ch.upper() in "ABCDEF"})
        if letters and all(lt in {b[0] for b in opt_bodies} for lt in letters):
            return "".join(letters)

    # 3) Match answer text fragments against option body strings
    if ans_clean:
        norm_opt_map = {_norm_match_key(body): lt for lt, body in opt_bodies if _norm_match_key(body)}
        full_key = _norm_match_key(ans_clean)
        if full_key in norm_opt_map:
            return norm_opt_map[full_key]
        parts = [p.strip() for p in re.split(r"[,，;；]+", ans_clean) if p.strip()]
        matched_letters: set[str] = set()
        for part in parts:
            pk = _norm_match_key(part)
            if pk and pk in norm_opt_map:
                matched_letters.add(norm_opt_map[pk])
        if matched_letters and len(matched_letters) == len(parts):
            return "".join(sorted(matched_letters))
        # Fallback: check which option bodies appear inside raw_answer
        if len(parts) > 1:
            for lt, body in opt_bodies:
                bk = _norm_match_key(body)
                if bk and bk in full_key:
                    matched_letters.add(lt)
            if matched_letters:
                return "".join(sorted(matched_letters))

    if checked_letters:
        valid_letters = {lt for lt, _ in opt_bodies}
        picked = sorted(checked_letters & valid_letters)
        if picked:
            return "".join(picked)
    return ans_clean


def _normalize_tf_answer(raw_answer: str) -> str:
    s = (raw_answer or "").strip().strip("“”\"'。.")
    if s in {"对", "正确", "T", "True", "true", "√"}:
        return "正确"
    if s in {"错", "错误", "F", "False", "false", "×"}:
        return "错误"
    return s


def _parse_single_question_block(
    q_num: int,
    block_text: str,
    section_hint: str,
    page_nums: list[int],
    *,
    paper_name: str,
    year: str,
) -> dict[str, Any] | None:
    cleaned = _PAGE_MARK_RE.sub("", block_text).strip()
    cleaned = _repair_vertical_cjk_wraps(cleaned)
    cleaned = re.sub(
        r"\n[ \t]*(?:单选题/多选题|单选题|多选题|判断题|数值题|匹配题|简答题|填空题|计算题)[ \t]*$",
        "",
        cleaned,
    ).strip()
    if not cleaned:
        return None

    # Extract explanation (after 💡 详解 / 详解) and rescue any trailing checked options (✓) Moodle prints at bottom
    explanation = ""
    rescued_opts = ""
    exp_m = re.search(r"(?:💡\s*)?详解\s*\n?([\s\S]*)$", cleaned)
    if exp_m:
        exp_body = exp_m.group(1).strip()
        exp_lines_kept: list[str] = []
        exp_opt_lines: list[str] = []
        in_tail_opts = False
        for raw_ln in exp_body.splitlines():
            ls = raw_ln.strip()
            if not ls:
                continue
            if re.match(r"^[A-Fa-f]\s*[.、．]\s*", ls) or (in_tail_opts and any(c in ls for c in _CHECKMARK_CHARS)):
                in_tail_opts = True
                exp_opt_lines.append(ls)
            elif in_tail_opts:
                exp_opt_lines.append(ls)
            elif re.match(r"^question_\d+", ls, re.IGNORECASE):
                continue
            else:
                exp_lines_kept.append(ls)
        explanation = re.sub(r"\s+", " ", " ".join(exp_lines_kept)).strip()
        if explanation == "略":
            explanation = ""
        rescued_opts = " ".join(exp_opt_lines).strip()
        cleaned_no_exp = cleaned[: exp_m.start()].strip()
    else:
        cleaned_no_exp = cleaned

    # Extract raw answer (supports both '正确答案是：xxx' and '正确答案是“错”。', tolerating wrapped spaces)
    raw_answer = ""
    ans_m = re.search(
        r"正确\s*答案\s*是[ \t]*(?:[:：][ \t]*([^\n]+)|[“\"']\s*([^”\"'\n]+?)\s*[”\"'])",
        cleaned_no_exp,
    )
    if ans_m:
        raw_answer = (ans_m.group(1) or ans_m.group(2) or "").strip()
        # Strip trailing leaked option fragment such as '(3)d. (3) ✓'
        raw_answer = re.sub(r"[a-fA-F]\s*[.、．]\s*.*$", "", raw_answer).strip()
        for ch in _CHECKMARK_CHARS:
            raw_answer = raw_answer.replace(ch, "")
        raw_answer = re.sub(r"\s*,\s*", ", ", raw_answer).strip(" ,，。")

    # Locate stem start (after 试题正文)
    body_start = 0
    stem_m = re.search(r"试题正文[ \t]*\n?", cleaned_no_exp)
    if stem_m:
        body_start = stem_m.end()
    else:
        id_m = re.search(r"ID\s*[:：]\s*\d+[ \t]*\n?", cleaned_no_exp)
        if id_m:
            body_start = id_m.end()
    body_part = cleaned_no_exp[body_start:].strip()

    # Check if there is a feedback section splitting options/answer (handles '错反馈正确答案' & '反馈Your')
    fb_m = _FEEDBACK_SPLIT_RE.search(body_part)
    # Note: Moodle PDFs sometimes put the checked correct option *after* the feedback block!
    if fb_m:
        cut_at = fb_m.start()
        if body_part[cut_at : cut_at + 1] != "反":
            cut_at += 1
        pre_fb = body_part[:cut_at].strip()
        post_fb = body_part[fb_m.end() :].strip()
    else:
        pre_fb = body_part
        post_fb = ""
    extra_opt_tail = ""
    if post_fb:
        # Remove standard feedback sentence + answer line, keep trailing option lines (often marked ✓)
        tail_lines = []
        for ln in post_fb.splitlines():
            ls = ln.strip()
            if not ls:
                continue
            if re.search(r"(?:你的回答|您的答案|Your\s*answe|正确\s*答案\s*是|^是\s*[:：]|^正确\s*答案\s*$)", ls, re.IGNORECASE):
                # Rescue trailing option after answer on the same line, e.g. '正确答案是：(3)d. (3) ✓'
                rescued_inline = re.search(r"([A-Fa-f]\s*[.、．]\s*.*)$", ls)
                if rescued_inline:
                    tail_lines.append(rescued_inline.group(1).strip())
                continue
            tail_lines.append(ls)
        extra_opt_tail = " ".join(tail_lines)

    # Detect choice mode markers
    is_multi_hint = bool(re.search(r"选择一项或多项", pre_fb))
    is_single_hint = bool(re.search(r"选择一项[：:]", pre_fb)) and not is_multi_hint

    split_m = re.search(r"(?:选择一项或多项|选择一项)[：:]\s*", pre_fb)
    if split_m:
        stem = pre_fb[: split_m.start()].strip()
        opt_raw = pre_fb[split_m.end() :].strip()
    else:
        ans_lbl_m = re.search(r"答案[：:]\s*", pre_fb)
        if ans_lbl_m:
            stem = pre_fb[: ans_lbl_m.start()].strip()
            opt_raw = ""
        else:
            stem = pre_fb.strip()
            opt_raw = ""

    # If stem still contains inline options (e.g. Q1001 vertical wrap missed '选择一项：')
    if not split_m:
        inline_opt_m = re.search(r"(?:^|\n)[ \t]*[a-fA-F]\s*\n?\s*[.、．]", stem)
        if inline_opt_m:
            opt_raw = stem[inline_opt_m.start() :].strip()
            stem = stem[: inline_opt_m.start()].strip()

    stem = re.sub(r"[ \t]*\n[ \t]*", "\n", stem).strip()
    if not stem:
        return None

    # Check true/false
    is_tf = (
        section_hint == "判断题"
        or bool(re.fullmatch(r"\s*对\s*\n?\s*错?\s*", opt_raw))
        or bool(re.fullmatch(r"\s*错\s*\n?\s*对?\s*", opt_raw))
        or (raw_answer.strip("“”\"'。.") in {"对", "错"} and not re.search(r"[A-Da-d]\s*[.、．]", opt_raw))
        or (bool(re.search(r"剖视图是(?:正确|合理)的|视图是(?:正确|合理)的|标记是正确的", stem)) and not _OPT_LINE_RE.search(opt_raw))
    )

    if is_tf:
        answer = _normalize_tf_answer(raw_answer)
        if not answer and extra_opt_tail:
            if "对" in extra_opt_tail and any(c in extra_opt_tail for c in _CHECKMARK_CHARS):
                answer = "正确"
            elif "错" in extra_opt_tail and any(c in extra_opt_tail for c in _CHECKMARK_CHARS):
                answer = "错误"
        return {
            "source": "past_paper",
            "source_ref": f"{paper_name or (year + '真题' if year else '往年真题')} 第{q_num}题",
            "year": year,
            "paper_name": paper_name,
            "order_in_paper": q_num,
            "type": "true_false",
            "difficulty": 3,
            "knowledge_tags": [],
            "stem": stem,
            "options": [],
            "answer": answer,
            "explanation": explanation,
            "rubric": [],
            "_page_nums": page_nums,
        }

    # Parse choice options (combine pre-feedback options + trailing checked option after feedback/explanation)
    tail_merged = " ".join(x for x in (extra_opt_tail, rescued_opts) if x).strip()
    combined_opt_raw = (opt_raw + "\n" + tail_merged).strip() if tail_merged else opt_raw
    options, checked_letters = _parse_options_block(combined_opt_raw) if (split_m or _OPT_LINE_RE.search(opt_raw)) else ([], set())

    if options and len(options) >= 2:
        answer = _map_answer_to_letters(raw_answer, options, checked_letters)
        pure_letters = re.sub(r"[^A-F]", "", answer.upper()) if re.fullmatch(r"[A-Fa-f,\s]+", answer or "") else ""
        if len(pure_letters) >= 2:
            qtype = "multi_choice"
            answer = "".join(sorted(set(pure_letters)))
        elif len(pure_letters) == 1:
            qtype = "single_choice"
            answer = pure_letters
        else:
            qtype = "multi_choice" if is_multi_hint and "," in raw_answer else "single_choice"
        return {
            "source": "past_paper",
            "source_ref": f"{paper_name or (year + '真题' if year else '往年真题')} 第{q_num}题",
            "year": year,
            "paper_name": paper_name,
            "order_in_paper": q_num,
            "type": qtype,
            "difficulty": 3,
            "knowledge_tags": [],
            "stem": stem,
            "options": options,
            "answer": answer,
            "explanation": explanation,
            "rubric": [],
            "_page_nums": page_nums,
        }

    # Non-choice (numerical / matching / short_answer)
    if section_hint in {"数值题", "计算题"}:
        qtype = "fill_blank" if len(raw_answer) <= 20 else "calculation"
    elif section_hint == "简答题":
        qtype = "short_answer"
    elif section_hint == "填空题":
        qtype = "fill_blank"
    else:
        qtype = "fill_blank" if (raw_answer and len(raw_answer) <= 20) else "short_answer"

    return {
        "source": "past_paper",
        "source_ref": f"{paper_name or (year + '真题' if year else '往年真题')} 第{q_num}题",
        "year": year,
        "paper_name": paper_name,
        "order_in_paper": q_num,
        "type": qtype,
        "difficulty": 3,
        "knowledge_tags": [],
        "stem": stem,
        "options": [],
        "answer": raw_answer,
        "explanation": explanation,
        "rubric": [],
        "_page_nums": page_nums,
    }


def parse_structured_question_bank_stream(
    stream_text: str,
    *,
    paper_name: str = "",
    year: str = "",
) -> list[dict[str, Any]]:
    """Parse a page-marked continuous text stream into structured question dicts."""
    if not stream_text:
        return []
    # Find question starts (prefer strict inline pattern first, merge with general pattern)
    starts: dict[int, int] = {}
    for m in _INLINE_QUESTION_START_RE.finditer(stream_text):
        starts[m.start()] = int(m.group(1))
    for m in _QUESTION_START_RE.finditer(stream_text):
        starts.setdefault(m.start(), int(m.group(1)))
    if len(starts) < 3:
        return []

    positions = sorted(starts.items(), key=lambda x: x[0])
    # Collect section headings & page markers by offset
    page_markers = [(m.start(), int(m.group(1))) for m in _PAGE_MARK_RE.finditer(stream_text)]
    sec_markers = [(m.start(), m.group(1).strip()) for m in _SECTION_HEADING_RE.finditer(stream_text)]

    def current_section_at(offset: int) -> str:
        sec = ""
        for pos, name in sec_markers:
            if pos <= offset:
                sec = name
            else:
                break
        return sec

    def pages_in_range(lo: int, hi: int) -> list[int]:
        cur_page = 1
        found: list[int] = []
        for pos, pno in page_markers:
            if pos <= lo:
                cur_page = pno
            elif pos < hi:
                if cur_page not in found:
                    found.append(cur_page)
                cur_page = pno
                if cur_page not in found:
                    found.append(cur_page)
            else:
                break
        if cur_page not in found:
            found.append(cur_page)
        return sorted(set(found))

    items: list[dict[str, Any]] = []
    for idx, (start_pos, q_num) in enumerate(positions):
        end_pos = positions[idx + 1][0] if idx + 1 < len(positions) else len(stream_text)
        # Skip TOC / preface area before page 4 if marker is too tiny
        chunk = stream_text[start_pos:end_pos]
        if len(chunk.strip()) < 15:
            continue
        sec_hint = current_section_at(start_pos)
        page_nums = pages_in_range(start_pos, end_pos)
        parsed = _parse_single_question_block(
            q_num,
            chunk,
            sec_hint,
            page_nums,
            paper_name=paper_name,
            year=year,
        )
        if parsed is not None:
            items.append(parsed)
    return items


def _find_anchor_ys(page: Any, textpage: Any, page_h: float, queries: list[tuple[str, str]]) -> list[tuple[float, str, str]]:
    """Return sorted (y_top, kind, matched_text) events on a PDF page using pypdfium2 text search."""
    events: list[tuple[float, str, str]] = []
    for query, kind in queries:
        try:
            searcher = textpage.search(query, match_case=False, match_whole_word=False)
            while True:
                hit = searcher.get_next()
                if not hit:
                    break
                start_idx, count = hit
                try:
                    left, bottom, right, top = textpage.get_charbox(start_idx)
                    y_top = page_h - top
                except Exception:
                    continue
                matched = ""
                try:
                    matched = (textpage.get_text_range(start_idx, count) or "").strip()
                except Exception:
                    matched = query
                events.append((y_top, kind, matched))
        except Exception:
            continue
    return events


def _thumb_vec(pil_img: Any) -> list[int]:
    """Tiny 16x16 grayscale vector for fuzzy-matching re-encoded answer diagrams against option diagrams."""
    try:
        small = pil_img.convert("L").resize((16, 16))
        return list(small.getdata())
    except Exception:
        return []


def _thumb_l1(a: list[int], b: list[int]) -> float:
    if not a or len(a) != len(b):
        return 999.0
    return sum(abs(x - y) for x, y in zip(a, b)) / len(a)


def _extract_embedded_images_by_question(
    doc: Any,
    items: list[dict[str, Any]],
    *,
    course_dir: Path,
    filename: str,
    resolved_name: str,
    progress_cb: Any = None,
) -> int:
    """Extract clean embedded PDF images per question, split into stem/options/explanation, and recover image-option answers."""
    if not items:
        return 0
    assets_dir = _past_papers_dir(course_dir) / "assets"
    assets_dir.mkdir(parents=True, exist_ok=True)
    slug = hashlib.sha1((filename or resolved_name).encode("utf-8")).hexdigest()[:8]

    # Build page -> list of questions touching that page
    pages_needed: set[int] = set()
    for it in items:
        for pno in (it.get("_page_nums") or []):
            pages_needed.add(pno)
    sorted_pages = sorted(pages_needed)

    # Cache extracted page images & text anchors so shared pages are read only once
    page_cache: dict[int, dict[str, Any]] = {}
    saved_sha1: dict[str, str] = {}
    exported_count = 0

    def save_pil_once(pil_img: Any, sha1_hex: str) -> str:
        nonlocal exported_count
        if sha1_hex in saved_sha1:
            return saved_sha1[sha1_hex]
        rel = f"assets/{slug}_i_{sha1_hex[:12]}.png"
        out_path = _past_papers_dir(course_dir) / rel
        if not out_path.exists():
            try:
                pil_img.save(out_path, format="PNG", optimize=True)
                exported_count += 1
            except Exception:
                return ""
        saved_sha1[sha1_hex] = rel
        return rel

    total_p = len(sorted_pages)
    for pi, pno in enumerate(sorted_pages, 1):
        try:
            page = doc[pno - 1]
            page_h = float(page.get_height() or 842.0)
            imgs: list[dict[str, Any]] = []
            broken_icon_count = 0
            for obj in page.get_objects():
                if getattr(obj, "type", 0) != 3:  # FPDF_PAGEOBJ_IMAGE
                    continue
                try:
                    w, h = obj.get_px_size()
                except Exception:
                    w, h = (0, 0)
                if w < 30 and h < 30:
                    # Skip tiny broken-image placeholder icons (e.g. 14x16 from crawled Moodle PDF)
                    broken_icon_count += 1
                    continue
                try:
                    _left, _bottom, _right, top = obj.get_bounds()
                    y_top = page_h - float(top)
                except Exception:
                    continue
                try:
                    raw_pil = obj.get_bitmap(render=True).to_pil()
                    if raw_pil.mode in ("RGBA", "LA") or (raw_pil.mode == "P" and "transparency" in raw_pil.info):
                        from PIL import Image as _PILImage

                        rgba = raw_pil.convert("RGBA")
                        white_bg = _PILImage.new("RGBA", rgba.size, (255, 255, 255, 255))
                        pil = _PILImage.alpha_composite(white_bg, rgba).convert("RGB")
                    else:
                        pil = raw_pil.convert("RGB")
                except Exception:
                    continue
                raw_bytes = pil.tobytes()
                sha = hashlib.sha1(raw_bytes).hexdigest()
                imgs.append({
                    "y": y_top,
                    "w": w,
                    "h": h,
                    "sha": sha,
                    "thumb": _thumb_vec(pil),
                    "pil": pil,
                })
            imgs.sort(key=lambda x: x["y"])
            textpage = page.get_textpage()
            anchors = _find_anchor_ys(
                page,
                textpage,
                page_h,
                [
                    ("选择一项", "opts"),
                    ("反馈", "fb"),
                    ("正确答案是", "ans"),
                    ("详解", "exp"),
                ],
            )
            page_cache[pno] = {
                "page_h": page_h,
                "imgs": imgs,
                "anchors": anchors,
                "broken_icons": broken_icon_count,
                "textpage": textpage,
            }
        except Exception:
            continue
        if progress_cb and (pi == 1 or pi == total_p or pi % 40 == 0):
            pct = 50 + int((pi / max(1, total_p)) * 42)
            progress_cb(pct, f"提取纯净配图 {pi} / {total_p} 页...")

    # Precompute each question's vertical start/end bounds on its first/last page (handles 2 questions on 1 page)
    def find_q_header_y(pno: int, q_num: int) -> float | None:
        info = page_cache.get(pno)
        if not info:
            return None
        tp = info["textpage"]
        page_h = info["page_h"]
        for pat in (f"第 {q_num} 题", f"第{q_num}题"):
            try:
                searcher = tp.search(pat, match_case=False, match_whole_word=False)
                hit = searcher.get_next()
                if hit:
                    _l, _b, _r, top = tp.get_charbox(hit[0])
                    return page_h - float(top)
            except Exception:
                continue
        return None

    q_bounds: list[tuple[int, float | None]] = [
        (it.get("_page_nums", [1])[0], find_q_header_y(it.get("_page_nums", [1])[0], int(it.get("order_in_paper") or 0)))
        for it in items
    ]

    for idx, it in enumerate(items):
        pnums = it.get("_page_nums") or []
        if not pnums:
            continue
        start_page, start_y = q_bounds[idx]
        next_start_page, next_start_y = q_bounds[idx + 1] if idx + 1 < len(q_bounds) else (10**9, None)

        events: list[tuple[int, float, str, Any]] = []
        has_broken_icon = False
        for pno in pnums:
            info = page_cache.get(pno)
            if not info:
                continue
            y_lo = -1e9
            y_hi = 1e9
            if pno == start_page and start_y is not None:
                y_lo = start_y - 4.0
            if pno == next_start_page and next_start_y is not None:
                y_hi = next_start_y - 4.0
            if info["broken_icons"] > 0 and pno == start_page:
                has_broken_icon = True
            for y, kind, _txt in info["anchors"]:
                if y_lo <= y <= y_hi:
                    events.append((pno, y, kind, None))
            for img in info["imgs"]:
                if y_lo <= img["y"] <= y_hi:
                    events.append((pno, img["y"], "img", img))

        # Order by (page, y_top); at identical y, process anchor before image
        kind_order = {"opts": 0, "fb": 1, "ans": 2, "exp": 3, "img": 4}
        events.sort(key=lambda e: (e[0], e[1], kind_order.get(e[2], 9)))

        zone = "stem"
        stem_imgs: list[dict[str, Any]] = []
        opt_imgs: list[dict[str, Any]] = []
        ans_imgs: list[dict[str, Any]] = []
        exp_imgs: list[dict[str, Any]] = []
        is_choice_item = it.get("type") in {"single_choice", "multi_choice"} or bool(it.get("options"))

        for _pno, _y, kind, payload in events:
            if kind == "opts":
                zone = "options" if is_choice_item else "stem"
            elif kind == "fb":
                zone = "answer"
            elif kind == "ans":
                zone = "answer"
            elif kind == "exp":
                zone = "explanation"
            elif kind == "img" and payload is not None:
                if zone == "stem":
                    stem_imgs.append(payload)
                elif zone == "options":
                    opt_imgs.append(payload)
                elif zone == "answer":
                    ans_imgs.append(payload)
                elif zone == "explanation":
                    exp_imgs.append(payload)

        # Save stem images (dedup within item by SHA-1)
        seen_stem: set[str] = set()
        saved_stem: list[str] = []
        for im in stem_imgs:
            if im["sha"] in seen_stem:
                continue
            seen_stem.add(im["sha"])
            rel = save_pil_once(im["pil"], im["sha"])
            if rel:
                saved_stem.append(rel)

        # Map option images to A, B, C, D, E, F
        letters_pool = "ABCDEF"
        saved_opts: dict[str, str] = {}
        opt_records: list[tuple[str, dict[str, Any]]] = []
        for oi, im in enumerate(opt_imgs[:6]):
            lt = letters_pool[oi]
            rel = save_pil_once(im["pil"], im["sha"])
            if rel:
                saved_opts[lt] = rel
                opt_records.append((lt, im))

        # Recover answer letters from answer-zone images when text answer is missing!
        if not str(it.get("answer") or "").strip() and ans_imgs and opt_records:
            matched_letters: set[str] = set()
            for a_im in ans_imgs:
                # 1) Exact SHA-1 match
                exact = [lt for lt, o_im in opt_records if o_im["sha"] == a_im["sha"]]
                if exact:
                    matched_letters.add(exact[0])
                    continue
                # 2) Same pixel size + closest 16x16 grayscale thumbnail
                best_lt = ""
                best_dist = 999.0
                for lt, o_im in opt_records:
                    if abs(o_im["w"] - a_im["w"]) <= 6 and abs(o_im["h"] - a_im["h"]) <= 6:
                        d = _thumb_l1(o_im["thumb"], a_im["thumb"])
                        if d < best_dist:
                            best_dist = d
                            best_lt = lt
                if best_lt and best_dist < 10.0:
                    matched_letters.add(best_lt)
            if matched_letters:
                ans_str = "".join(sorted(matched_letters))
                it["answer"] = ans_str
                if it.get("type") in {"single_choice", "multi_choice"}:
                    it["type"] = "multi_choice" if len(matched_letters) >= 2 else "single_choice"

        # Save explanation images (shown only after answer reveal)
        seen_exp: set[str] = set()
        saved_exp: list[str] = []
        for im in exp_imgs:
            if im["sha"] in seen_exp:
                continue
            seen_exp.add(im["sha"])
            rel = save_pil_once(im["pil"], im["sha"])
            if rel:
                saved_exp.append(rel)

        if saved_stem:
            it["source_images"] = saved_stem[:6]
        if saved_opts:
            it["option_images"] = saved_opts
        if saved_exp:
            it["explanation_images"] = saved_exp[:6]
        if saved_stem or saved_opts or has_broken_icon:
            it["has_figure_ref"] = True

    # Release cached textpage handles cleanly
    page_cache.clear()
    return exported_count


def parse_structured_question_bank_pdf(
    pdf_bytes: bytes,
    *,
    course_dir: Path,
    filename: str = "",
    paper_name: str = "",
    year: str = "",
    export_images: bool = True,
    render_scale: float = 1.2,
    jpeg_quality: int = 75,
    progress_cb: Any = None,
) -> tuple[list[dict[str, Any]], int, str]:
    """Parse a structured PDF question bank locally (0 tokens), extracting clean embedded diagrams per zone.

    Returns (question_dicts, exported_image_count, merged_raw_text).
    """
    import pypdfium2 as pdfium  # type: ignore

    doc = pdfium.PdfDocument(pdf_bytes)
    try:
        n_pages = len(doc)
        if n_pages == 0:
            return [], 0, ""
        parts: list[str] = []
        for i in range(n_pages):
            page = doc[i]
            pno = i + 1
            txt = (page.get_textpage().get_text_range() or "").strip()
            parts.append(f"\n<<<__YH_PAGE_{pno}__>>>\n{txt}")
            if progress_cb and (pno == 1 or pno == n_pages or pno % 25 == 0):
                pct = 5 + int((pno / max(1, n_pages)) * 40)
                progress_cb(pct, f"读取 PDF 第 {pno} / {n_pages} 页...")
        stream_text = "\n".join(parts)
        if progress_cb:
            progress_cb(47, "正在切分题目并映射选项字母...")
        resolved_name = paper_name or infer_paper_meta_from_filename(filename)[1] or "往年真题"
        resolved_year = year or infer_paper_meta_from_filename(filename)[0]
        items = parse_structured_question_bank_stream(
            stream_text,
            paper_name=resolved_name,
            year=resolved_year,
        )
        if len(items) < 3:
            return [], 0, _PAGE_MARK_RE.sub("", stream_text).strip()

        exported_count = 0
        if export_images:
            exported_count = _extract_embedded_images_by_question(
                doc,
                items,
                course_dir=course_dir,
                filename=filename,
                resolved_name=resolved_name,
                progress_cb=progress_cb,
            )

        if progress_cb:
            progress_cb(94, f"正在去重并写入 {len(items)} 道题...")
        for it in items:
            it.pop("_page_nums", None)
        return items, exported_count, _PAGE_MARK_RE.sub("", stream_text).strip()
    finally:
        doc.close()
