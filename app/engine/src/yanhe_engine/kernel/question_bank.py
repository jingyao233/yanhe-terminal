"""Course-level exam question bank: past paper parsing, compact quiz import, SM-2 exam-aware scheduling."""

from __future__ import annotations

import re
from datetime import datetime
from pathlib import Path
from typing import Any

from yanhe_engine.kernel.exam_prep import _iter_sorted_sessions, _load_progress
from yanhe_engine.kernel.jsonio import load_json_or, read_text_flexible
from yanhe_engine.kernel.qbank_export import (
    audit_question_bank,
    export_json_bundle,
    export_question_bank_paper,
    get_concise_analytics,
    import_json_bundle,
    inspect_pdf_text_density,
    render_pdf_pages_as_data_urls,
)
from yanhe_engine.kernel.qbank_models import (
    AttemptOutcome,
    MasteryLevel,
    QuestionItem,
    QuestionSource,
    QuestionType,
    _VALID_ROOT_CAUSES,
    _VALID_SOURCES,
    _VALID_TYPES,
    _blueprint_file,
    _build_question_dict,
    _cursor_file,
    _detect_figure_ref,
    _infer_type_from_stem_and_options,
    _past_papers_dir,
    _prep_dir,
    _progress_file,
    _qbank_file,
    _stem_bigrams,
    _write_json,
    compute_sm2_exam_schedule,
    compute_stem_fingerprint,
    is_near_duplicate_stem,
)

__all__ = [
    "AttemptOutcome",
    "MasteryLevel",
    "QuestionItem",
    "QuestionSource",
    "QuestionType",
    "add_or_update_question",
    "audit_question_bank",
    "batch_delete_questions",
    "build_mock_exam",
    "collect_generation_batches",
    "collect_generation_context",
    "compute_sm2_exam_schedule",
    "compute_stem_fingerprint",
    "delete_question",
    "export_json_bundle",
    "export_question_bank_paper",
    "extract_teacher_exam_cues",
    "get_concise_analytics",
    "get_question_bank_overview",
    "import_compact_quizzes",
    "import_json_bundle",
    "inspect_pdf_text_density",
    "is_near_duplicate_stem",
    "load_last_cursors",
    "load_questions",
    "load_quiz_progress",
    "merge_questions",
    "rebuild_exam_blueprint",
    "record_quiz_attempt",
    "render_pdf_pages_as_data_urls",
    "reset_quiz_progress",
    "save_last_cursor",
    "save_past_paper_archive",
    "save_questions",
    "save_quiz_progress",
]


def load_questions(course_dir: Path) -> list[dict[str, Any]]:
    raw = load_json_or(_qbank_file(course_dir), [])
    if not isinstance(raw, list):
        return []
    return [x for x in raw if isinstance(x, dict) and str(x.get("stem") or "").strip()]


def save_questions(course_dir: Path, items: list[dict[str, Any]]) -> None:
    _write_json(_qbank_file(course_dir), items)


def load_quiz_progress(course_dir: Path) -> dict[str, dict[str, Any]]:
    raw = load_json_or(_progress_file(course_dir), {})
    return raw if isinstance(raw, dict) else {}


def save_quiz_progress(course_dir: Path, data: dict[str, dict[str, Any]]) -> None:
    _write_json(_progress_file(course_dir), data)


def rebuild_exam_blueprint(course_dir: Path, questions: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """Summarize past-paper distribution (years, types, top knowledge tags, difficulty)."""
    items = questions if questions is not None else load_questions(course_dir)
    past_items = [q for q in items if q.get("source") == "past_paper"]
    target = past_items if past_items else items

    years = sorted({str(q.get("year") or "").strip() for q in past_items if str(q.get("year") or "").strip()}, reverse=True)
    papers = sorted({str(q.get("paper_name") or "").strip() for q in past_items if str(q.get("paper_name") or "").strip()})

    type_counts: dict[str, int] = {}
    tag_counts: dict[str, int] = {}
    diff_sum = 0
    for q in target:
        qt = str(q.get("type") or "short_answer")
        type_counts[qt] = type_counts.get(qt, 0) + 1
        diff_sum += int(q.get("difficulty") or 3)
        for tag in q.get("knowledge_tags") or []:
            t = str(tag).strip()
            if t:
                tag_counts[t] = tag_counts.get(t, 0) + 1

    top_tags = [
        {"tag": k, "count": v}
        for k, v in sorted(tag_counts.items(), key=lambda kv: (-kv[1], kv[0]))[:12]
    ]
    total = len(target)
    blueprint = {
        "has_past_papers": len(past_items) > 0,
        "past_paper_count": len(past_items),
        "total_questions": len(items),
        "years": years,
        "papers": papers,
        "type_counts": type_counts,
        "avg_difficulty": round(diff_sum / total, 2) if total else 0.0,
        "top_tags": top_tags,
        "updated_at": datetime.now().isoformat(timespec="seconds"),
    }
    _write_json(_blueprint_file(course_dir), blueprint)
    return blueprint


def _question_dedup_key(q: dict[str, Any] | QuestionItem) -> str:
    """Unique dedup key preserving distinct numbered/image questions that share similar/identical stems."""
    if isinstance(q, QuestionItem):
        paper = (q.paper_name or "").strip()
        order = int(q.order_in_paper or 0)
        imgs = sorted(str(x).strip() for x in (q.source_images or []) if str(x).strip())
        fp = str(q.fingerprint or compute_stem_fingerprint(q.stem))
    else:
        paper = str(q.get("paper_name") or "").strip()
        order = int(q.get("order_in_paper") or 0)
        imgs = sorted(str(x).strip() for x in (q.get("source_images") or []) if str(x).strip())
        fp = str(q.get("fingerprint") or compute_stem_fingerprint(str(q.get("stem") or "")))
    if paper and order > 0:
        return f"paper::{paper}::{order}"
    if imgs:
        return f"img::{fp}::{'|'.join(imgs)}"
    return f"stem::{fp}"


def merge_questions(
    course_dir: Path,
    new_items: list[dict[str, Any]],
    *,
    default_source: QuestionSource = "manual",
    near_dup_threshold: float = 0.80,
) -> tuple[list[dict[str, Any]], int, int]:
    """Validate and append new questions while deduplicating without killing distinct image/numbered questions."""
    existing = load_questions(course_dir)
    seen_keys = {_question_dedup_key(q) for q in existing}
    # 仅对无原图且无同试卷题号的普通纯文字题做 2-gram 近似去重，防止几十道「请选择正确的左视图」或同类数值题被误杀
    seen_plain_stems = [
        str(q.get("stem") or "")
        for q in existing
        if not (q.get("source_images")) and not (str(q.get("paper_name") or "").strip() and int(q.get("order_in_paper") or 0) > 0)
    ]
    added = 0
    skipped = 0
    for raw in new_items:
        if not isinstance(raw, dict):
            skipped += 1
            continue
        item = _build_question_dict(raw, default_source=default_source)
        if item is None:
            skipped += 1
            continue
        dkey = _question_dedup_key(item)
        has_distinct_identity = bool(item.source_images) or (bool(item.paper_name.strip()) and item.order_in_paper > 0)
        if dkey in seen_keys:
            skipped += 1
            continue
        if (
            not has_distinct_identity
            and near_dup_threshold > 0
            and is_near_duplicate_stem(item.stem, seen_plain_stems, threshold=near_dup_threshold)
        ):
            skipped += 1
            continue
        seen_keys.add(dkey)
        if not has_distinct_identity:
            seen_plain_stems.append(item.stem)
        existing.append(item.model_dump())
        added += 1
    save_questions(course_dir, existing)
    rebuild_exam_blueprint(course_dir, existing)
    return existing, added, skipped


def _parse_quiz_section_from_compact(md: str) -> list[dict[str, str]]:
    """Mirror examPrepParser.ts logic to extract quiz cards from notes_compact.md."""
    lines = (md or "").splitlines()
    in_fence = False
    in_quiz = False
    quiz_lines: list[str] = []
    for ln in lines:
        t = ln.strip()
        if t.startswith("```"):
            in_fence = not in_fence
        if not in_fence and re.match(r"^##\s+", t):
            heading = re.sub(r"^##\s+", "", t).strip()
            if re.search(r"闭卷(?:实战)?自测", heading):
                in_quiz = True
                continue
            if in_quiz:
                in_quiz = False
        elif in_quiz:
            quiz_lines.append(ln)

    if not quiz_lines:
        return []

    out: list[dict[str, str]] = []
    cur_q: list[str] = []
    cur_hint: list[str] = []
    cur_ans: list[str] = []
    mode = "stem"

    def flush() -> None:
        nonlocal cur_q, cur_hint, cur_ans, mode
        stem = "\n".join(cur_q).strip()
        if stem:
            out.append(
                {
                    "stem": stem,
                    "hint": "\n".join(cur_hint).strip(),
                    "answer": "\n".join(cur_ans).strip(),
                }
            )
        cur_q, cur_hint, cur_ans, mode = [], [], [], "stem"

    q_re = re.compile(r"^(?:\d+[.、]|[-*])\s*(?:\*\*)?(?:Q\d+[：:]?)?(?:\*\*)?\s*(.+)$", re.IGNORECASE)
    tail_re = re.compile(r"^(?:\*\*)?(?:自测|使用|复习|备考|答题)?(?:使用)?(?:建议|提示|说明|备注)[：:]?")

    for ln in quiz_lines:
        t = ln.strip()
        if not t or t == "---":
            continue
        m = q_re.match(t)
        if m and not t.startswith(">"):
            flush()
            cur_q.append(m.group(1).strip())
            mode = "stem"
            continue
        if t.startswith(">"):
            body = re.sub(r"^>\s*", "", t)
            if mode in ("ans", "hint") and tail_re.match(body):
                break
            if re.match(r"^(?:\*\*)?解题思路(?:与踩分点)?[：:]?(?:\*\*)?", body, re.IGNORECASE):
                mode = "hint"
                clean = re.sub(r"^(?:\*\*)?解题思路(?:与踩分点)?[：:]?(?:\*\*)?\s*", "", body, flags=re.IGNORECASE)
                if clean:
                    cur_hint.append(clean)
            elif re.match(r"^(?:\*\*)?参考答案[：:]?(?:\*\*)?", body, re.IGNORECASE):
                mode = "ans"
                clean = re.sub(r"^(?:\*\*)?参考答案[：:]?(?:\*\*)?\s*", "", body, flags=re.IGNORECASE)
                if clean:
                    cur_ans.append(clean)
            elif mode == "hint":
                cur_hint.append(body)
            elif mode == "ans":
                cur_ans.append(body)
            else:
                cur_q.append(body)
        elif cur_q:
            if mode in ("ans", "hint") and (tail_re.match(t) or re.match(r"^#{2,4}\s+", t)):
                break
            if mode == "stem":
                cur_q.append(t)
            elif mode == "hint":
                cur_hint.append(t)
            else:
                cur_ans.append(t)
    flush()
    return out


def _split_stem_and_options(raw_stem: str) -> tuple[str, list[str]]:
    lines = raw_stem.splitlines()
    stem_lines: list[str] = []
    options: list[str] = []
    opt_re = re.compile(r"^[A-Fa-f][.、)）:：]\s*.+$")
    for ln in lines:
        if opt_re.match(ln.strip()):
            options.append(ln.strip())
        else:
            stem_lines.append(ln)
    return "\n".join(stem_lines).strip(), options


def import_compact_quizzes(course_dir: Path) -> dict[str, Any]:
    """Zero-cost import of all `notes_compact.md` quiz items into the course question bank."""
    candidates: list[dict[str, Any]] = []
    for sess_dir, meta in _iter_sorted_sessions(course_dir):
        cfile = sess_dir / "notes" / "notes_compact.md"
        if not cfile.exists():
            continue
        md = read_text_flexible(cfile)
        cards = _parse_quiz_section_from_compact(md)
        title = str(meta.get("primary_title") or sess_dir.name).strip()
        for idx, card in enumerate(cards, 1):
            stem, opts = _split_stem_and_options(card["stem"])
            ans = card["answer"]
            hint = card["hint"]
            candidates.append(
                {
                    "source": "compact_quiz",
                    "source_ref": f"{title} 自测第{idx}题",
                    "session_folder": sess_dir.name,
                    "order_in_paper": idx,
                    "stem": stem or card["stem"],
                    "options": opts,
                    "answer": ans,
                    "rubric": [hint] if hint else [],
                    "explanation": hint,
                    "knowledge_tags": [title[:14]] if title else [],
                }
            )
    questions, added, skipped = merge_questions(course_dir, candidates, default_source="compact_quiz")
    return {
        "status": "ok",
        "added": added,
        "skipped": skipped,
        "total": len(questions),
        "overview": get_question_bank_overview(course_dir),
    }


def _days_until_exam(course_dir: Path) -> int | None:
    prog = _load_progress(course_dir)
    date_str = str(prog.get("exam_date") or "").strip()
    today = datetime.now().date()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", date_str):
        try:
            target = datetime.strptime(date_str, "%Y-%m-%d").date()
            return max(0, (target - today).days)
        except ValueError:
            pass
    try:
        lib_root = course_dir.parent.parent
        sched_file = lib_root / "_config" / "schedule.json"
        if not sched_file.exists():
            return None
        items = load_json_or(sched_file, [])
        if not isinstance(items, list):
            return None
        course_name = course_dir.name.strip()
        best: int | None = None
        for it in items:
            if not isinstance(it, dict):
                continue
            if it.get("done") or str(it.get("kind") or "") != "exam":
                continue
            if str(it.get("course_name") or "").strip() != course_name:
                continue
            d_str = str(it.get("date") or "").strip()
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", d_str):
                continue
            try:
                d_val = datetime.strptime(d_str, "%Y-%m-%d").date()
            except ValueError:
                continue
            diff = (d_val - today).days
            if diff >= 0 and (best is None or diff < best):
                best = diff
        return best
    except Exception:
        return None


def record_quiz_attempt(
    course_dir: Path,
    *,
    qid: str,
    outcome: AttemptOutcome,
    user_answer: str = "",
    root_cause: str = "",
    flagged: bool | None = None,
    starred: bool | None = None,
    practice_only: bool = False,
    sync_mistake_store: Any = None,
) -> dict[str, Any]:
    questions = load_questions(course_dir)
    q_obj = next((q for q in questions if q.get("id") == qid), None)
    if q_obj is None:
        raise KeyError(f"未找到题目：{qid}")

    progress = load_quiz_progress(course_dir)
    prev = dict(progress.get(qid) or {})
    if practice_only:
        prev["last_answer"] = user_answer
        if flagged is not None:
            prev["flagged"] = bool(flagged)
        if starred is not None:
            prev["starred"] = bool(starred)
        progress[qid] = prev
        save_quiz_progress(course_dir, progress)
        return {"qid": qid, "progress": prev, "overview": get_question_bank_overview(course_dir)}

    days_left = _days_until_exam(course_dir)
    next_state = compute_sm2_exam_schedule(prev, outcome, days_until_exam=days_left)
    next_state["last_answer"] = user_answer
    rc = root_cause.strip()
    if rc in _VALID_ROOT_CAUSES:
        next_state["root_cause"] = rc
    elif prev.get("root_cause"):
        next_state["root_cause"] = prev["root_cause"]
    next_state["flagged"] = bool(prev.get("flagged", False)) if flagged is None else bool(flagged)
    next_state["starred"] = bool(prev.get("starred", False)) if starred is None else bool(starred)

    progress[qid] = next_state
    save_quiz_progress(course_dir, progress)

    if outcome == "wrong" and sync_mistake_store is not None:
        analysis_parts = []
        if rc in _VALID_ROOT_CAUSES:
            analysis_parts.append(f"【错因】{rc}")
        if q_obj.get("answer"):
            analysis_parts.append(f"【参考答案】{q_obj['answer']}")
        if q_obj.get("explanation"):
            analysis_parts.append(f"【解析】{q_obj['explanation']}")
        try:
            sync_mistake_store.add_mistake(
                course_dir.name,
                str(q_obj.get("stem") or ""),
                "\n".join(analysis_parts) or "请结合对应章节讲义复习",
                tag=(q_obj.get("knowledge_tags") or ["真题错题" if q_obj.get("source") == "past_paper" else "薄弱点"])[0],
                source_qid=qid,
                root_cause=rc if rc in _VALID_ROOT_CAUSES else "",
            )
        except Exception:
            pass

    return {"qid": qid, "progress": next_state, "overview": get_question_bank_overview(course_dir)}


def add_or_update_question(
    course_dir: Path,
    payload: dict[str, Any],
    *,
    qid: str | None = None,
) -> dict[str, Any]:
    items = load_questions(course_dir)
    if qid:
        idx = next((i for i, q in enumerate(items) if q.get("id") == qid), -1)
        if idx < 0:
            raise KeyError(f"未找到题目：{qid}")
        merged = {**items[idx], **payload, "id": qid}
        built = _build_question_dict(merged, default_source=str(items[idx].get("source") or "manual"))  # type: ignore[arg-type]
        if built is None:
            raise ValueError("题干不能为空")
        items[idx] = built.model_dump()
        save_questions(course_dir, items)
        rebuild_exam_blueprint(course_dir, items)
        return items[idx]
    built = _build_question_dict(payload, default_source="manual")
    if built is None:
        raise ValueError("题干不能为空")
    items.append(built.model_dump())
    save_questions(course_dir, items)
    rebuild_exam_blueprint(course_dir, items)
    return built.model_dump()


def delete_question(course_dir: Path, qid: str) -> dict[str, Any]:
    items = [q for q in load_questions(course_dir) if q.get("id") != qid]
    save_questions(course_dir, items)
    progress = load_quiz_progress(course_dir)
    if qid in progress:
        del progress[qid]
        save_quiz_progress(course_dir, progress)
    rebuild_exam_blueprint(course_dir, items)
    return {"status": "deleted", "total": len(items)}


def load_last_cursors(course_dir: Path) -> dict[str, str]:
    raw = load_json_or(_cursor_file(course_dir), {})
    return raw if isinstance(raw, dict) else {}


def save_last_cursor(course_dir: Path, mode_key: str, qid: str) -> dict[str, str]:
    cursors = load_last_cursors(course_dir)
    if qid:
        cursors[mode_key or "all"] = qid
    elif (mode_key or "all") in cursors:
        del cursors[mode_key or "all"]
    _write_json(_cursor_file(course_dir), cursors)
    return cursors


def get_question_bank_overview(course_dir: Path) -> dict[str, Any]:
    questions = load_questions(course_dir)
    progress = load_quiz_progress(course_dir)
    blueprint = load_json_or(_blueprint_file(course_dir), None)
    if not isinstance(blueprint, dict) or blueprint.get("total_questions") != len(questions):
        blueprint = rebuild_exam_blueprint(course_dir, questions)

    weak_count = fuzzy_count = mastered_count = new_count = past_count = starred_count = 0
    weak_tags: dict[str, int] = {}
    enriched: list[dict[str, Any]] = []
    for q in questions:
        qid = str(q.get("id") or "")
        st = progress.get(qid, {})
        mastery = str(st.get("mastery") or "new")
        if q.get("source") == "past_paper":
            past_count += 1
        if st.get("starred"):
            starred_count += 1
        if mastery == "weak":
            weak_count += 1
            for t in q.get("knowledge_tags") or []:
                weak_tags[str(t)] = weak_tags.get(str(t), 0) + 1
        elif mastery == "fuzzy":
            fuzzy_count += 1
        elif mastery == "mastered":
            mastered_count += 1
        else:
            new_count += 1
        enriched.append({**q, "progress": st})

    weak_top = [
        {"tag": k, "count": v}
        for k, v in sorted(weak_tags.items(), key=lambda kv: (-kv[1], kv[0]))[:6]
    ]
    return {
        "course_dir": str(course_dir),
        "course_name": course_dir.name,
        "stats": {
            "total": len(questions),
            "past_paper": past_count,
            "new": new_count,
            "weak": weak_count,
            "fuzzy": fuzzy_count,
            "mastered": mastered_count,
            "starred": starred_count,
            "days_until_exam": _days_until_exam(course_dir),
        },
        "blueprint": blueprint,
        "weak_tags": weak_top,
        "last_cursors": load_last_cursors(course_dir),
        "questions": enriched,
    }


def save_past_paper_archive(course_dir: Path, filename: str, raw_text: str, year: str = "") -> Path:
    safe = re.sub(r'[\\/:*?"<>|]+', "_", Path(filename or "past_paper.txt").stem).strip(" .") or "past_paper"
    prefix = f"{year}_" if year.strip() else ""
    dest = _past_papers_dir(course_dir) / f"{prefix}{safe}.txt"
    dest.write_text(raw_text, encoding="utf-8", newline="\n")
    return dest


def collect_generation_context(course_dir: Path, *, session_folder: str = "") -> str:
    """Gather syllabus + compact notes context (capped cleanly) for targeted question generation."""
    parts: list[str] = []
    syl_file = course_dir / "_exam_prep" / "syllabus.txt"
    if syl_file.exists():
        syl = read_text_flexible(syl_file).strip()
        if syl:
            parts.append(f"【考试大纲】\n{syl[:3500]}")

    compact_blocks: list[str] = []
    for sess_dir, meta in _iter_sorted_sessions(course_dir):
        if session_folder and sess_dir.name != session_folder:
            continue
        cfile = sess_dir / "notes" / "notes_compact.md"
        if not cfile.exists():
            cfile = sess_dir / "notes" / "notes.md"
        if not cfile.exists():
            continue
        txt = read_text_flexible(cfile).strip()
        if not txt:
            continue
        title = str(meta.get("primary_title") or sess_dir.name)
        compact_blocks.append(f"### {title}\n{txt[:4500]}")

    if compact_blocks:
        budget = 14000
        merged = "\n\n".join(compact_blocks)
        parts.append(f"【课程精编笔记要点】\n{merged[:budget]}")
    return "\n\n".join(parts).strip()


def build_mock_exam(
    course_dir: Path,
    *,
    count: int = 10,
    source_mode: str = "mixed",
    year: str = "",
    minutes: int = 60,
) -> dict[str, Any]:
    """Sample a non-duplicate mock exam paper from the course question bank."""
    import random

    items = load_questions(course_dir)
    if source_mode == "past_only":
        pool = [q for q in items if q.get("source") == "past_paper"]
    elif source_mode == "weak_only":
        prog = load_quiz_progress(course_dir)
        pool = [
            q for q in items if str((prog.get(str(q.get("id") or "")) or {}).get("mastery") or "") in {"weak", "fuzzy"}
        ]
    else:
        pool = list(items)
    if year:
        pool = [q for q in pool if str(q.get("year") or "") == year]
    if not pool:
        raise ValueError("当前筛选条件下没有可用于组卷的题目")

    target_n = max(1, min(len(pool), int(count or 10)))
    if source_mode == "past_only" and year:
        selected = sorted(pool, key=lambda q: int(q.get("order_in_paper") or 0))[:target_n]
    else:
        rnd = random.Random()
        selected = rnd.sample(pool, target_n)
        type_rank = {
            "single_choice": 1,
            "multi_choice": 2,
            "true_false": 3,
            "fill_blank": 4,
            "short_answer": 5,
            "calculation": 6,
        }
        selected.sort(key=lambda q: (type_rank.get(str(q.get("type") or ""), 9), int(q.get("order_in_paper") or 0)))

    return {
        "title": f"{course_dir.name} · 模拟测试卷",
        "source_mode": source_mode,
        "year": year,
        "minutes": max(5, min(240, int(minutes or 60))),
        "count": len(selected),
        "question_ids": [str(q.get("id") or "") for q in selected],
        "questions": selected,
    }


_TEACHER_CUE_RE = re.compile(r"(?:必考|重点|常考|考试|期末|易错|不要忘|扣分|大题|简答|填空|计算题|证明题|考点|提醒)")


def extract_teacher_exam_cues(session_dir: Path, *, max_chars: int = 800) -> str:
    """Extract only exam-relevant teacher emphasis lines from transcript_cleaned.txt."""
    tfile = session_dir / "transcript" / "transcript_cleaned.txt"
    if not tfile.exists():
        return ""
    raw = read_text_flexible(tfile)
    if not raw.strip():
        return ""
    sentences = [s.strip() for s in re.split(r"[。！？\n]+", raw) if s.strip()]
    picked: list[str] = []
    used: set[int] = set()
    for i, sent in enumerate(sentences):
        if len(sent) < 4 or not _TEACHER_CUE_RE.search(sent):
            continue
        if i not in used:
            used.add(i)
            picked.append(sent)
        if sum(len(x) for x in picked) >= max_chars:
            break
    return "；".join(picked)[:max_chars]


def collect_generation_batches(
    course_dir: Path,
    *,
    material_mode: str = "hybrid",
    session_folders: list[str] | None = None,
    include_teacher_cues: bool = True,
    total_count: int = 20,
    batch_size: int = 5,
    type_quota: dict[str, int] | None = None,
) -> list[dict[str, Any]]:
    """Split large generation targets into high-quality micro-batches covering selected chapters."""
    target_total = max(1, min(60, int(total_count or 20)))
    bsize = max(1, min(10, int(batch_size or 5)))
    selected_set = {s.strip() for s in (session_folders or []) if s and s.strip()}

    syl_file = course_dir / "_exam_prep" / "syllabus.txt"
    syllabus = read_text_flexible(syl_file).strip()[:2500] if syl_file.exists() else ""

    sess_entries: list[dict[str, Any]] = []
    for sess_dir, meta in _iter_sorted_sessions(course_dir):
        if selected_set and sess_dir.name not in selected_set:
            continue
        notes_file = sess_dir / "notes" / "notes.md"
        compact_file = sess_dir / "notes" / "notes_compact.md"
        full_md = read_text_flexible(notes_file).strip() if notes_file.exists() else ""
        comp_md = read_text_flexible(compact_file).strip() if compact_file.exists() else ""
        if not full_md and not comp_md:
            continue
        if material_mode == "compact":
            body = comp_md or full_md
        elif material_mode == "notes_full":
            body = full_md or comp_md
        else:
            if full_md and comp_md:
                body = f"【精简考点骨架】\n{comp_md[:1800]}\n\n【原版完整笔记】\n{full_md[:6000]}"
            else:
                body = full_md or comp_md
        cues = extract_teacher_exam_cues(sess_dir) if include_teacher_cues else ""
        sess_entries.append(
            {
                "folder": sess_dir.name,
                "title": str(meta.get("primary_title") or sess_dir.name),
                "body": body[:7800],
                "teacher_cues": cues,
            }
        )

    if not sess_entries and not syllabus:
        return []

    quota_queue: list[str] = []
    if type_quota:
        for k, v in type_quota.items():
            if k in _VALID_TYPES and int(v or 0) > 0:
                quota_queue.extend([k] * int(v))

    batches: list[dict[str, Any]] = []
    remaining = target_total
    b_idx = 0
    while remaining > 0:
        cur_n = min(bsize, remaining)
        remaining -= cur_n
        if sess_entries:
            s1 = sess_entries[b_idx % len(sess_entries)]
            context_parts = []
            if syllabus:
                context_parts.append(f"【考试大纲】\n{syllabus}")
            context_parts.append(f"### {s1['title']} ({s1['folder']})\n{s1['body']}")
            cues_text = s1["teacher_cues"]
            primary_folder = s1["folder"]
        else:
            context_parts = [f"【考试大纲】\n{syllabus}"]
            cues_text = ""
            primary_folder = ""

        batch_quota: dict[str, int] | None = None
        if quota_queue:
            slice_q = quota_queue[:cur_n]
            quota_queue = quota_queue[cur_n:]
            if slice_q:
                batch_quota = {}
                for qt in slice_q:
                    batch_quota[qt] = batch_quota.get(qt, 0) + 1

        batches.append(
            {
                "batch_index": b_idx + 1,
                "count": cur_n,
                "session_folder": primary_folder,
                "context_text": "\n\n".join(context_parts),
                "teacher_cues": cues_text,
                "type_quota": batch_quota,
            }
        )
        b_idx += 1
    return batches


def batch_delete_questions(course_dir: Path, qids: list[str]) -> dict[str, Any]:
    id_set = {str(x).strip() for x in qids if str(x).strip()}
    items = [q for q in load_questions(course_dir) if str(q.get("id") or "") not in id_set]
    save_questions(course_dir, items)
    progress = load_quiz_progress(course_dir)
    changed_prog = False
    for qid in list(id_set):
        if qid in progress:
            del progress[qid]
            changed_prog = True
    if changed_prog:
        save_quiz_progress(course_dir, progress)
    rebuild_exam_blueprint(course_dir, items)
    return {"status": "deleted", "removed": len(id_set), "total": len(items)}


def reset_quiz_progress(course_dir: Path, question_ids: list[str] | None = None) -> dict[str, Any]:
    progress = load_quiz_progress(course_dir)
    if question_ids is None:
        save_quiz_progress(course_dir, {})
        _write_json(_cursor_file(course_dir), {})
        return {"status": "reset_all", "cleared": len(progress)}
    id_set = {str(x).strip() for x in question_ids if str(x).strip()}
    cleared = 0
    for qid in list(id_set):
        if qid in progress:
            del progress[qid]
            cleared += 1
    save_quiz_progress(course_dir, progress)
    return {"status": "reset_subset", "cleared": cleared}
