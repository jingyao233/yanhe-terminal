"""Question bank Pydantic models, normalization, deduplication, and SM-2 helpers."""

from __future__ import annotations

import hashlib
import json
import re
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

QuestionSource = Literal["past_paper", "compact_quiz", "ai_generated", "manual"]
QuestionType = Literal[
    "single_choice",
    "multi_choice",
    "true_false",
    "fill_blank",
    "short_answer",
    "calculation",
]
MasteryLevel = Literal["new", "weak", "fuzzy", "mastered"]
AttemptOutcome = Literal["wrong", "fuzzy", "mastered"]

_VALID_SOURCES = {"past_paper", "compact_quiz", "ai_generated", "manual"}
_VALID_TYPES = {
    "single_choice",
    "multi_choice",
    "true_false",
    "fill_blank",
    "short_answer",
    "calculation",
}
_VALID_ROOT_CAUSES = {"概念不清", "审题失误", "计算粗心", "公式记错"}


class QuestionItem(BaseModel):
    id: str
    source: QuestionSource = "manual"
    source_ref: str = ""
    year: str = ""
    paper_name: str = ""
    order_in_paper: int = 0
    type: QuestionType = "short_answer"
    difficulty: int = Field(default=3, ge=1, le=5)
    knowledge_tags: list[str] = Field(default_factory=list)
    session_folder: str = ""
    slide_num: int | None = None
    has_figure_ref: bool = False
    source_images: list[str] = Field(default_factory=list)
    option_images: dict[str, str] = Field(default_factory=dict)
    explanation_images: list[str] = Field(default_factory=list)
    parent_qid: str = ""
    parent_ref: str = ""
    stem: str
    options: list[str] = Field(default_factory=list)
    answer: str = ""
    rubric: list[str] = Field(default_factory=list)
    explanation: str = ""
    fingerprint: str = ""
    created_at: str = ""


def _prep_dir(course_dir: Path) -> Path:
    d = course_dir / "_exam_prep"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _qbank_file(course_dir: Path) -> Path:
    return _prep_dir(course_dir) / "question_bank.json"


def _progress_file(course_dir: Path) -> Path:
    return _prep_dir(course_dir) / "quiz_progress.json"


def _blueprint_file(course_dir: Path) -> Path:
    return _prep_dir(course_dir) / "exam_blueprint.json"


def _past_papers_dir(course_dir: Path) -> Path:
    d = _prep_dir(course_dir) / "past_papers"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _cursor_file(course_dir: Path) -> Path:
    return _prep_dir(course_dir) / "quiz_cursors.json"


def _write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8", newline="\n")


def compute_stem_fingerprint(stem: str) -> str:
    """Normalized stem SHA-1 prefix for cross-import deduplication."""
    norm = re.sub(r"[\s，,。.!！？?；;：:、（）()\[\]【】\"'`]+", "", (stem or "").lower())
    return hashlib.sha1(norm.encode("utf-8")).hexdigest()[:12]


def _detect_figure_ref(stem: str) -> bool:
    return bool(re.search(r"(?:如图|见图|下图|附图|如图所示|图\s*\d+|见表\s*\d+)", stem or ""))


def _infer_type_from_stem_and_options(stem: str, options: list[str], answer: str) -> QuestionType:
    if options and len(options) >= 2:
        ans_clean = re.sub(r"[^A-Fa-f]", "", (answer or "").upper())
        if len(ans_clean) >= 2 and len(ans_clean) <= len(options):
            return "multi_choice"
        return "single_choice"
    if re.search(r"判断|对错|正确与否|下列说法.*(?:对|错)", stem or "") or re.fullmatch(
        r"\s*(?:对|错|正确|错误|T|F|√|×|True|False)\s*", answer or "", re.IGNORECASE
    ):
        return "true_false"
    if re.search(r"_{2,}|（\s*）|\(\s*\)|填空", stem or "") and len((answer or "").strip()) <= 40:
        return "fill_blank"
    if re.search(r"计算|求解|求值|证明|推导|化简|积分|微分|矩阵|方程", stem or ""):
        return "calculation"
    return "short_answer"


def _build_question_dict(raw: dict[str, Any], *, default_source: QuestionSource = "manual") -> QuestionItem | None:
    stem = str(raw.get("stem") or "").strip()
    if not stem:
        return None
    src = str(raw.get("source") or default_source).strip()
    if src not in _VALID_SOURCES:
        src = default_source
    options = [str(o).strip() for o in (raw.get("options") or []) if str(o).strip()]
    answer = str(raw.get("answer") or "").strip()
    qtype = str(raw.get("type") or "").strip()
    if qtype not in _VALID_TYPES:
        qtype = _infer_type_from_stem_and_options(stem, options, answer)
    try:
        diff = max(1, min(5, int(raw.get("difficulty") or 3)))
    except (TypeError, ValueError):
        diff = 3
    tags = [str(t).strip() for t in (raw.get("knowledge_tags") or []) if str(t).strip()][:6]
    rubric = [str(r).strip() for r in (raw.get("rubric") or []) if str(r).strip()][:8]
    slide_raw = raw.get("slide_num")
    slide_num: int | None = None
    if slide_raw is not None and str(slide_raw).strip() != "":
        try:
            n = int(slide_raw)
            slide_num = n if n > 0 else None
        except (TypeError, ValueError):
            slide_num = None
    try:
        order_no = max(0, int(raw.get("order_in_paper") or 0))
    except (TypeError, ValueError):
        order_no = 0
    raw_opt_imgs = raw.get("option_images") or {}
    option_images: dict[str, str] = {}
    if isinstance(raw_opt_imgs, dict):
        for k, v in raw_opt_imgs.items():
            ks = str(k).strip().upper()
            vs = str(v).strip()
            if ks in {"A", "B", "C", "D", "E", "F"} and vs:
                option_images[ks] = vs
    exp_images = [str(x).strip() for x in (raw.get("explanation_images") or []) if str(x).strip()][:6]
    src_images = [str(x).strip() for x in (raw.get("source_images") or []) if str(x).strip()][:6]
    return QuestionItem(
        id=str(raw.get("id") or f"q_{uuid.uuid4().hex[:8]}"),
        source=src,  # type: ignore[arg-type]
        source_ref=str(raw.get("source_ref") or "").strip(),
        year=str(raw.get("year") or "").strip(),
        paper_name=str(raw.get("paper_name") or "").strip(),
        order_in_paper=order_no,
        type=qtype,  # type: ignore[arg-type]
        difficulty=diff,
        knowledge_tags=tags,
        session_folder=str(raw.get("session_folder") or "").strip(),
        slide_num=slide_num,
        has_figure_ref=bool(raw.get("has_figure_ref")) or bool(src_images) or bool(option_images) or _detect_figure_ref(stem),
        source_images=src_images,
        option_images=option_images,
        explanation_images=exp_images,
        parent_qid=str(raw.get("parent_qid") or "").strip(),
        parent_ref=str(raw.get("parent_ref") or "").strip(),
        stem=stem,
        options=options,
        answer=answer,
        rubric=rubric,
        explanation=str(raw.get("explanation") or "").strip(),
        fingerprint=str(raw.get("fingerprint") or compute_stem_fingerprint(stem)),
        created_at=str(raw.get("created_at") or datetime.now().isoformat(timespec="seconds")),
    )


def _stem_bigrams(text: str) -> set[str]:
    norm = re.sub(r"[\s，,。.!！？?；;：:、（）()\[\]【】\"'`]+", "", (text or "").lower())
    if len(norm) < 2:
        return {norm} if norm else set()
    return {norm[i : i + 2] for i in range(len(norm) - 1)}


def is_near_duplicate_stem(new_stem: str, existing_stems: list[str], *, threshold: float = 0.80) -> bool:
    """Detect semantically near-duplicate stems using character 2-gram Jaccard overlap."""
    a = _stem_bigrams(new_stem)
    if len(a) < 6:
        return False
    for old in existing_stems:
        b = _stem_bigrams(old)
        if not b:
            continue
        inter = len(a & b)
        union = len(a | b)
        if union > 0 and (inter / union) >= threshold:
            return True
    return False


def compute_sm2_exam_schedule(
    prev: dict[str, Any] | None,
    outcome: AttemptOutcome,
    *,
    days_until_exam: int | None = None,
) -> dict[str, Any]:
    """Exam-aware lightweight SM-2 state transition (caps intervals near exam date)."""
    now = datetime.now()
    attempts = int((prev or {}).get("attempts") or 0) + 1
    wrong_count = int((prev or {}).get("wrong_count") or 0)
    streak = int((prev or {}).get("streak") or 0)

    if outcome == "wrong":
        wrong_count += 1
        streak = 0
        mastery: MasteryLevel = "weak"
        interval_days = 0
        requeue_now = True
    elif outcome == "fuzzy":
        streak = 0
        mastery = "fuzzy"
        interval_days = 0 if (days_until_exam is not None and days_until_exam <= 2) else 1
        requeue_now = False
    else:
        streak += 1
        mastery = "mastered"
        base_days = 2 if streak == 1 else min(7, 2 * streak)
        if days_until_exam is not None:
            cap = max(1, days_until_exam // 2) if days_until_exam >= 2 else 1
            interval_days = min(base_days, cap)
        else:
            interval_days = base_days
        requeue_now = False

    next_dt = now + timedelta(days=interval_days)
    return {
        "attempts": attempts,
        "wrong_count": wrong_count,
        "streak": streak,
        "mastery": mastery,
        "interval_days": interval_days,
        "requeue_now": requeue_now,
        "last_outcome": outcome,
        "last_reviewed_at": now.isoformat(timespec="seconds"),
        "next_review_at": next_dt.isoformat(timespec="seconds"),
    }
