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
