"""Schedule, exam, and DDL manager with deterministic conflict detection (B04, B05, B06)."""

from __future__ import annotations

import json
import re
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from yanhe_engine.kernel.jsonio import JsonReadError, load_json


class ScheduleItem(BaseModel):
    id: str = Field(default_factory=lambda: uuid.uuid4().hex[:8])
    kind: Literal["class", "exam", "ddl", "study", "grading", "plan"] = "ddl"
    course_name: str
    title: str
    date: str = ""  # YYYY-MM-DD (optional for grading/plan)
    start_time: str = "08:00"  # HH:MM
    end_time: str = "09:40"  # HH:MM
    location: str = ""
    notes: str = ""
    done: bool = False
    confirmed: bool = True  # B06: auto-extracted DDLs start as unconfirmed until user reviews
    source: Literal["manual", "auto"] = "manual"


def _to_minutes(hhmm: str) -> int:
    try:
        h, m = hhmm.split(":")
        return int(h) * 60 + int(m)
    except Exception:
        return 0


def detect_conflicts(items: list[ScheduleItem]) -> list[tuple[str, str]]:
    """Deterministic local overlap detector across items on the same date."""
    conflicts: list[tuple[str, str]] = []
    by_date: dict[str, list[ScheduleItem]] = {}
    for it in items:
        if it.done or not it.confirmed or not str(it.date or "").strip():
            continue
        by_date.setdefault(it.date, []).append(it)

    for day_items in by_date.values():
        sorted_items = sorted(day_items, key=lambda x: _to_minutes(x.start_time))
        for i in range(len(sorted_items)):
            a = sorted_items[i]
            a_end = _to_minutes(a.end_time)
            for j in range(i + 1, len(sorted_items)):
                b = sorted_items[j]
                if _to_minutes(b.start_time) < a_end:
                    conflicts.append((a.id, b.id))
                else:
                    break
    return conflicts


_DDL_HINT_RE = re.compile(
    r"(?:布置作业|课后作业|大作业|实验报告|小测|随堂测|期中考试|期末考试|闭卷|开卷|截止时间|截止日期|DDL|"
    r"占\s*\d+\s*[%分]|考核方式|考核要求|成绩构成|平时分|平时成绩|总评|评分标准|课程论文|结课报告|开题答辩|课程答辩|"
    r"补交|提交至|上交|乐学|延河提交|雨课堂测验|考勤占)",
    re.IGNORECASE,
)

# Phrases that mention "实验/复习/考试/论文" as lecture explanation rather than a real task or grading rule
_DDL_NOISE_RE = re.compile(
    r"(?:今天(?:我们)?来看|如图所示|如下图所示|例题|实验现象|实验原理|实验结果|实验数据|"
    r"论文提出|这篇论文|参考文献|作业调度|大家复习一下|课后复习一下|上节课学过|之前讲过)"
)

_DATE_FULL_RE = re.compile(r"(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})日?")
_DATE_MD_RE = re.compile(r"(?<!\d)(\d{1,2})[月./-](\d{1,2})日?(?!\d)")


def _extract_date_from_text(
    text: str,
    *,
    default_year: int | None = None,
    reference_date: datetime | None = None,
) -> str:
    """Extract YYYY-MM-DD date if explicitly mentioned in text; roll month/day across New Year when needed."""
    m = _DATE_FULL_RE.search(text or "")
    if m:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if 1 <= mo <= 12 and 1 <= d <= 31:
            return f"{y:04d}-{mo:02d}-{d:02d}"
    m2 = _DATE_MD_RE.search(text or "")
    if m2:
        mo, d = int(m2.group(1)), int(m2.group(2))
        if 1 <= mo <= 12 and 1 <= d <= 31:
            ref = reference_date or datetime.now()
            year = default_year if default_year is not None else ref.year
            if default_year is None:
                try:
                    cand = datetime(year, mo, d).date()
                    if (ref.date() - cand).days > 60:
                        year += 1
                except ValueError:
                    pass
            return f"{year:04d}-{mo:02d}-{d:02d}"
    return ""


_INDEX_TOKEN_RE = re.compile(r"(\d+|[一二三四五六七八九十]+)")


def is_similar_schedule_item(a: ScheduleItem, b: ScheduleItem) -> bool:
    """Check whether two schedule items represent the same DDL/grading/exam entry."""
    if a.course_name != b.course_name or a.kind != b.kind:
        return False
    if a.date and b.date and a.date != b.date:
        return False
    ta = re.sub(r"\s+", "", a.title).lower()
    tb = re.sub(r"\s+", "", b.title).lower()
    if not ta or not tb:
        return False
    # Never merge numbered tasks like "第1次作业" vs "第2次作业" or "实验一" vs "实验二"
    nums_a = _INDEX_TOKEN_RE.findall(ta)
    nums_b = _INDEX_TOKEN_RE.findall(tb)
    if (nums_a or nums_b) and nums_a != nums_b:
        return False
    if ta == tb or ta in tb or tb in ta:
        return True
    try:
        from rapidfuzz import fuzz  # type: ignore

        return float(fuzz.token_sort_ratio(ta, tb)) >= 78.0
    except Exception:
        return False


def collect_ddl_evidence_blocks(session_dir: Path, *, max_blocks: int = 80) -> list[dict[str, str]]:
    """Collect whole-page PPT blocks, transcript paragraphs, and notes mentioning DDL/grading/exam."""
    blocks: list[dict[str, str]] = []
    seen_snip: set[str] = set()
    ppt_quota = max(20, max_blocks // 2)

    def _push(source_type: str, label: str, text: str) -> None:
        if source_type == "ppt" and sum(1 for b in blocks if b["source"] == "ppt") >= ppt_quota:
            return
        cleaned = text.strip()
        if len(cleaned) < 4 or not _DDL_HINT_RE.search(cleaned):
            return
        sig = re.sub(r"\s+", "", cleaned)[:80]
        if sig in seen_snip:
            return
        seen_snip.add(sig)
        blocks.append({"source": source_type, "label": label, "text": cleaned[:1200]})

    # 1. Prefer whole-page PPT blocks from slides_index.json (keeps grading tables intact)
    slides_idx = session_dir / "slides" / "slides_index.json"
    if slides_idx.exists():
        try:
            slides = load_json(slides_idx).get("slides", [])
            for sl in slides:
                ocr = str(sl.get("ocr_text", "")).strip()
                if ocr:
                    _push("ppt", str(sl.get("slide_id", "PPT")), ocr)
        except Exception:
            pass
    else:
        slides_md = session_dir / "slides" / "slides_ocr.md"
        if slides_md.exists():
            try:
                raw_md = slides_md.read_text(encoding="utf-8")
                for idx, chunk in enumerate(re.split(r"(?m)^##\s+", raw_md), start=1):
                    _push("ppt", f"PPT_{idx}", chunk)
            except Exception:
                pass

    # 2. Transcript paragraphs with context (filter pure lecture-explanation false positives)
    trans_txt = session_dir / "transcript" / "transcript_cleaned.txt"
    if trans_txt.exists():
        try:
            paras = [p.strip() for p in re.split(r"\n\s*\n", trans_txt.read_text(encoding="utf-8")) if p.strip()]
            for p_idx, para in enumerate(paras, start=1):
                if not _DDL_HINT_RE.search(para):
                    continue
                if _DDL_NOISE_RE.search(para) and not re.search(
                    r"(?:截止|提交|上交|占\s*\d+\s*[%分]|DDL|评分|期中|期末|论文|答辩|报告|下周|第\s*\d+\s*周)",
                    para,
                    re.IGNORECASE,
                ):
                    continue
                _push("transcript", f"逐字稿第{p_idx}段", para)
        except Exception:
            pass

    # 3. Synthesized notes (often summarize oral announcements clearly)
    notes_md = session_dir / "notes" / "notes.md"
    if notes_md.exists():
        try:
            note_paras = [p.strip() for p in re.split(r"\n\s*\n", notes_md.read_text(encoding="utf-8")) if p.strip()]
            for n_idx, para in enumerate(note_paras, start=1):
                if not _DDL_HINT_RE.search(para):
                    continue
                if re.search(r"(?:截止|提交|上交|考核|占比|期中|期末|大作业|实验|答辩|论文|DDL|乐学|延河)", para, re.IGNORECASE):
                    _push("notes", f"笔记第{n_idx}段", para)
        except Exception:
            pass

    return blocks[:max_blocks]


def extract_ddl_candidates(
    *,
    course_name: str,
    texts: list[str],
    default_date: str = "",
) -> list[ScheduleItem]:
    """Local fallback: extract unconfirmed DDL/assessment/exam candidates from PPT or transcript text."""
    candidates: list[ScheduleItem] = []
    for txt in texts:
        # Process multi-line blocks (e.g. a whole PPT slide) as a unit if it's an assessment table
        block = txt.strip()
        if not block:
            continue
        if ("考核" in block or "成绩构成" in block or "评分" in block) and "%" in block:
            compact = "；".join(ln.strip() for ln in block.splitlines() if ln.strip())
            item = ScheduleItem(
                kind="grading",
                course_name=course_name,
                title=compact[:42] + ("…" if len(compact) > 42 else ""),
                date=_extract_date_from_text(compact) or default_date,
                start_time="09:00",
                end_time="11:00",
                notes=compact[:240],
                confirmed=False,
                source="auto",
            )
            if not any(is_similar_schedule_item(item, x) for x in candidates):
                candidates.append(item)
                continue

        for line in block.splitlines():
            s = line.strip()
            if len(s) < 4 or not _DDL_HINT_RE.search(s):
                continue
            if _DDL_NOISE_RE.search(s) and not re.search(r"(?:截止|提交|上交|占\s*\d+%|DDL)", s, re.IGNORECASE):
                continue
            snippet = s[:64]
            if "考核" in s or "平时分" in s or "评分" in s or "成绩" in s or ("占" in s and "%" in s):
                kind: Literal["exam", "ddl", "grading"] = "grading"
            elif "考试" in s or "期中" in s or "期末" in s or "小测" in s:
                kind = "exam"
            else:
                kind = "ddl"
            item = ScheduleItem(
                kind=kind,
                course_name=course_name,
                title=snippet,
                date=_extract_date_from_text(s) or default_date,
                start_time="23:59" if kind == "ddl" else "09:00",
                end_time="23:59" if kind == "ddl" else "11:00",
                notes=s[:200] if len(s) > 64 else "",
                confirmed=False,
                source="auto",
            )
            if not any(is_similar_schedule_item(item, x) for x in candidates):
                candidates.append(item)
            if len(candidates) >= 30:
                return candidates
    return candidates


class ScheduleStore:
    def __init__(self, config_dir: Path) -> None:
        self.file = config_dir / "schedule.json"

    def list_items(self) -> list[ScheduleItem]:
        if not self.file.exists():
            return []
        raw = load_json(self.file)
        if not isinstance(raw, list):
            raise JsonReadError(self.file, "内容不是一份日程列表（应当以 [ 开头）")
        return [ScheduleItem.model_validate(x) for x in raw]

    def save_items(self, items: list[ScheduleItem]) -> None:
        self.file.parent.mkdir(parents=True, exist_ok=True)
        self.file.write_text(
            json.dumps([x.model_dump() for x in items], indent=2, ensure_ascii=False),
            encoding="utf-8",
        )

    def add_item(self, item: ScheduleItem) -> list[ScheduleItem]:
        items = self.list_items()
        items.append(item)
        self.save_items(items)
        return items

    def confirm_item(self, item_id: str) -> list[ScheduleItem]:
        items = self.list_items()
        for it in items:
            if it.id == item_id:
                it.confirmed = True
        self.save_items(items)
        return items

    def confirm_all_pending(self) -> tuple[int, list[ScheduleItem]]:
        items = self.list_items()
        count = 0
        for it in items:
            if not it.confirmed:
                it.confirmed = True
                count += 1
        if count:
            self.save_items(items)
        return count, items

    def clear_pending(self) -> tuple[int, list[ScheduleItem]]:
        items = self.list_items()
        kept = [it for it in items if it.confirmed]
        removed = len(items) - len(kept)
        if removed:
            self.save_items(kept)
        return removed, kept

    def update_item(self, item_id: str, patch: dict[str, Any]) -> list[ScheduleItem]:
        items = self.list_items()
        updated: list[ScheduleItem] = []
        for it in items:
            if it.id == item_id:
                data = it.model_dump()
                for k in ("kind", "course_name", "title", "date", "start_time", "end_time", "location", "notes", "confirmed", "done"):
                    if k in patch and patch[k] is not None:
                        data[k] = patch[k]
                updated.append(ScheduleItem.model_validate(data))
            else:
                updated.append(it)
        self.save_items(updated)
        return updated

    def delete_item(self, item_id: str) -> list[ScheduleItem]:
        items = [x for x in self.list_items() if x.id != item_id]
        self.save_items(items)
        return items
