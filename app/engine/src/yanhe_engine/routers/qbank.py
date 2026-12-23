"""Question bank, past paper import, AI generation, grading, and export routes."""

from __future__ import annotations

import base64
from typing import Any

from fastapi import APIRouter, HTTPException

from yanhe_engine.kernel.runtime import ctx

router = APIRouter()


@router.get("/api/exam-prep/qbank")
def api_get_qbank_overview(course_dir: str) -> dict[str, Any]:
    from yanhe_engine.kernel.question_bank import get_question_bank_overview

    cdir = ctx.assert_in_root(course_dir)
    return get_question_bank_overview(cdir)


@router.post("/api/exam-prep/qbank/import-compact")
def api_import_qbank_compact(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.question_bank import import_compact_quizzes

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    return import_compact_quizzes(cdir)


@router.post("/api/exam-prep/qbank/import-past-paper")
def api_import_qbank_past_paper(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.exam_prep import extract_text_from_document
    from yanhe_engine.kernel.question_bank import (
        get_question_bank_overview,
        inspect_pdf_text_density,
        merge_questions,
        render_pdf_pages_as_data_urls,
        save_past_paper_archive,
    )
    from yanhe_engine.pipeline.model_hub import UnifiedModelHub

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    filename = str(body.get("filename") or "").strip()
    paper_name = str(body.get("paper_name") or "").strip()
    year = str(body.get("year") or "").strip()
    raw_text = str(body.get("raw_text") or "").strip()
    raw_b64 = str(body.get("content_base64") or "").strip()
    force_vlm = bool(body.get("force_vlm", False))

    cfg = ctx.config_mgr.load_global()
    api_key = ctx.secret_store.get_llm_api_key()
    hub = UnifiedModelHub(cfg.llm, api_key)
    if not hub.is_ready:
        raise HTTPException(status_code=400, detail="请先在系统设置中配置大模型 API Key")

    used_vlm = False
    if not raw_text and raw_b64:
        try:
            raw_bytes = base64.b64decode(raw_b64)
        except Exception as exc:
            raise HTTPException(status_code=400, detail="上传文件编码损坏，请重试") from exc
        ext = filename.lower().rsplit(".", 1)[-1] if "." in filename else ""
        if ext == "pdf":
            is_scanned, page_cnt, pdf_text = inspect_pdf_text_density(raw_bytes)
            if is_scanned or force_vlm or not pdf_text:
                if page_cnt > 12:
                    raise HTTPException(
                        status_code=400,
                        detail=f"该扫描版 PDF 共 {page_cnt} 页，单次视觉识图建议不超过 12 页，请拆分后导入",
                    )
                try:
                    page_urls = render_pdf_pages_as_data_urls(raw_bytes, max_pages=12, dpi=180)
                    raw_text = hub.transcribe_scanned_paper_pages(page_urls, course_name=cdir.name)
                    used_vlm = True
                except Exception as exc:
                    raise HTTPException(
                        status_code=400,
                        detail=f"该 PDF 为扫描/拍照版，自动视觉识图失败（请确认已选用支持图片的模型，如 qwen3-vl-plus / gemini-2.5-flash / gpt-4o）：{exc}",
                    ) from exc
            else:
                raw_text = pdf_text
        else:
            raw_text = extract_text_from_document(filename, raw_bytes)
    if not raw_text:
        raise HTTPException(status_code=400, detail="往年真题内容为空，请上传文档或粘贴文本")

    resolved_name = paper_name or (filename.rsplit(".", 1)[0] if filename else f"{year or '往年'}真题")
    save_past_paper_archive(cdir, filename or f"{resolved_name}.txt", raw_text, year=year)

    try:
        parsed_items = hub.extract_questions_from_past_paper(
            course_name=cdir.name,
            paper_text=raw_text,
            paper_name=resolved_name,
            year=year,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"解析往年真题失败：{exc}") from exc

    questions, added, skipped = merge_questions(cdir, parsed_items, default_source="past_paper")
    return {
        "status": "ok",
        "paper_name": resolved_name,
        "year": year,
        "used_vlm": used_vlm,
        "added": added,
        "skipped": skipped,
        "total": len(questions),
        "api_usage": hub.get_usage_summary(),
        "overview": get_question_bank_overview(cdir),
    }


@router.post("/api/exam-prep/qbank/generate")
def api_generate_qbank_questions(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.question_bank import (
        collect_generation_batches,
        get_question_bank_overview,
        load_questions,
        merge_questions,
        rebuild_exam_blueprint,
    )
    from yanhe_engine.pipeline.model_hub import UnifiedModelHub

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    gen_mode = str(body.get("gen_mode") or "high_freq").strip()
    if gen_mode not in {"high_freq", "gap_fill", "variant"}:
        gen_mode = "high_freq"
    total_count = max(1, min(60, int(body.get("total_count") or body.get("count") or 10)))
    difficulty = max(1, min(5, int(body.get("difficulty") or 3)))
    material_mode = str(body.get("material_mode") or "hybrid").strip()
    if material_mode not in {"hybrid", "notes_full", "compact"}:
        material_mode = "hybrid"
    include_cues = bool(body.get("include_teacher_cues", True))
    custom_focus = str(body.get("custom_focus") or "").strip()
    session_folders = [str(x).strip() for x in (body.get("session_folders") or []) if str(x).strip()]
    single_folder = str(body.get("session_folder") or "").strip()
    if single_folder and single_folder not in session_folders:
        session_folders.append(single_folder)
    seed_qid = str(body.get("seed_qid") or "").strip()
    qtypes = [str(x) for x in (body.get("question_types") or []) if str(x).strip()]
    type_quota = body.get("type_quota") if isinstance(body.get("type_quota"), dict) else None

    existing = load_questions(cdir)
    seed_q = next((q for q in existing if q.get("id") == seed_qid), None) if seed_qid else None
    if gen_mode == "variant" and seed_q is None:
        raise HTTPException(status_code=400, detail="未找到用于生成变式的母题")

    cfg = ctx.config_mgr.load_global()
    hub = UnifiedModelHub(cfg.llm, ctx.secret_store.get_llm_api_key())
    if not hub.is_ready:
        raise HTTPException(status_code=400, detail="请先在系统设置中配置大模型 API Key")

    blueprint = rebuild_exam_blueprint(cdir, existing)
    if gen_mode == "variant" and seed_q is not None:
        batches = [
            {
                "batch_index": 1,
                "count": min(5, total_count),
                "session_folder": str(seed_q.get("session_folder") or ""),
                "context_text": str(seed_q.get("stem") or ""),
                "teacher_cues": "",
                "type_quota": None,
            }
        ]
    else:
        batches = collect_generation_batches(
            cdir,
            material_mode=material_mode,
            session_folders=session_folders or None,
            include_teacher_cues=include_cues,
            total_count=total_count,
            batch_size=5,
            type_quota=type_quota,
        )
    if not batches:
        raise HTTPException(status_code=400, detail="当前所选范围暂无笔记或考纲，请先生成精编或导入资料")

    total_added = 0
    total_skipped = 0
    batches_ok = 0
    last_error = ""
    stems_hint = [str(q.get("stem") or "") for q in existing[-25:]]
    for batch in batches:
        try:
            generated = hub.generate_exam_questions(
                course_name=cdir.name,
                context_text=batch["context_text"],
                blueprint=blueprint,
                gen_mode=gen_mode,
                count=int(batch["count"]),
                question_types=qtypes or None,
                type_quota=batch.get("type_quota"),
                difficulty=difficulty,
                custom_focus=custom_focus,
                teacher_cues=batch.get("teacher_cues") or "",
                seed_question=seed_q,
                existing_stems_hint=stems_hint,
                session_folder=batch.get("session_folder") or "",
            )
            _all, added, skipped = merge_questions(cdir, generated, default_source="ai_generated")
            total_added += added
            total_skipped += skipped
            batches_ok += 1
            for g in generated:
                s = str(g.get("stem") or "").strip()
                if s:
                    stems_hint.insert(0, s)
            stems_hint = stems_hint[:30]
        except Exception as exc:
            last_error = str(exc)

    if batches_ok == 0:
        raise HTTPException(status_code=500, detail=f"AI 出题失败：{last_error or '请稍后重试'}")

    return {
        "status": "ok",
        "gen_mode": gen_mode,
        "batches_total": len(batches),
        "batches_ok": batches_ok,
        "added": total_added,
        "skipped": total_skipped,
        "partial_error": last_error if batches_ok < len(batches) else "",
        "total": len(load_questions(cdir)),
        "api_usage": hub.get_usage_summary(),
        "overview": get_question_bank_overview(cdir),
    }


@router.post("/api/exam-prep/qbank/grade")
def api_grade_qbank_answer(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.question_bank import load_questions
    from yanhe_engine.pipeline.model_hub import UnifiedModelHub

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    qid = str(body.get("qid") or "").strip()
    user_answer = str(body.get("user_answer") or "").strip()
    if not user_answer:
        raise HTTPException(status_code=400, detail="请先输入你的作答草稿再发起 AI 批改")
    q_obj = next((q for q in load_questions(cdir) if q.get("id") == qid), None)
    if q_obj is None:
        raise HTTPException(status_code=404, detail=f"未找到题目：{qid}")

    cfg = ctx.config_mgr.load_global()
    hub = UnifiedModelHub(cfg.llm, ctx.secret_store.get_llm_api_key())
    if not hub.is_ready:
        raise HTTPException(status_code=400, detail="请先在系统设置中配置大模型 API Key")

    try:
        grade = hub.grade_subjective_answer(
            stem=str(q_obj.get("stem") or ""),
            reference_answer=str(q_obj.get("answer") or ""),
            rubric=list(q_obj.get("rubric") or []),
            user_answer=user_answer,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"AI 批改失败：{exc}") from exc

    return {"status": "ok", "grade": grade, "api_usage": hub.get_usage_summary()}


@router.post("/api/exam-prep/qbank/attempt")
def api_record_qbank_attempt(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.question_bank import record_quiz_attempt

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    qid = str(body.get("qid") or "").strip()
    outcome = str(body.get("outcome") or "fuzzy").strip()
    if outcome not in {"wrong", "fuzzy", "mastered"}:
        raise HTTPException(status_code=400, detail="无效的作答状态")
    sync_mistakes = bool(body.get("sync_mistake", True))
    practice_only = bool(body.get("practice_only", False))
    flagged_raw = body.get("flagged")
    flagged = None if flagged_raw is None else bool(flagged_raw)
    starred_raw = body.get("starred")
    starred = None if starred_raw is None else bool(starred_raw)
    try:
        return record_quiz_attempt(
            cdir,
            qid=qid,
            outcome=outcome,  # type: ignore[arg-type]
            user_answer=str(body.get("user_answer") or ""),
            root_cause=str(body.get("root_cause") or ""),
            flagged=flagged,
            starred=starred,
            practice_only=practice_only,
            sync_mistake_store=ctx.study_store if (sync_mistakes and not practice_only) else None,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/api/exam-prep/qbank/item")
def api_create_qbank_item(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.question_bank import add_or_update_question, get_question_bank_overview

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    try:
        item = add_or_update_question(cdir, dict(body.get("item") or {}))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return {"status": "ok", "item": item, "overview": get_question_bank_overview(cdir)}


@router.put("/api/exam-prep/qbank/item/{qid}")
def api_update_qbank_item(qid: str, body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.question_bank import add_or_update_question, get_question_bank_overview

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    try:
        item = add_or_update_question(cdir, dict(body.get("item") or {}), qid=qid)
    except (KeyError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"status": "ok", "item": item, "overview": get_question_bank_overview(cdir)}


@router.delete("/api/exam-prep/qbank/item/{qid}")
def api_delete_qbank_item(qid: str, course_dir: str) -> dict[str, Any]:
    from yanhe_engine.kernel.question_bank import delete_question, get_question_bank_overview

    cdir = ctx.assert_in_root(course_dir)
    res = delete_question(cdir, qid)
    return {**res, "overview": get_question_bank_overview(cdir)}


@router.post("/api/exam-prep/qbank/mock-exam")
def api_build_qbank_mock_exam(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.question_bank import build_mock_exam

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    try:
        return build_mock_exam(
            cdir,
            count=int(body.get("count") or 10),
            source_mode=str(body.get("source_mode") or "mixed"),
            year=str(body.get("year") or ""),
            minutes=int(body.get("minutes") or 60),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/api/exam-prep/qbank/export")
def api_export_qbank_paper(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.question_bank import export_question_bank_paper

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    qids = [str(x) for x in (body.get("question_ids") or []) if str(x).strip()]
    try:
        return export_question_bank_paper(
            cdir,
            fmt=str(body.get("format") or "docx"),
            variant=str(body.get("variant") or "blank"),
            question_ids=qids or None,
            title=str(body.get("title") or ""),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/api/exam-prep/qbank/cursor")
def api_save_qbank_cursor(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.question_bank import save_last_cursor

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    cursors = save_last_cursor(cdir, str(body.get("mode_key") or "all"), str(body.get("qid") or ""))
    return {"status": "ok", "last_cursors": cursors}


@router.post("/api/exam-prep/qbank/reset-progress")
def api_reset_qbank_progress(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.question_bank import get_question_bank_overview, reset_quiz_progress

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    qids = body.get("question_ids")
    res = reset_quiz_progress(cdir, [str(x) for x in qids] if isinstance(qids, list) else None)
    return {**res, "overview": get_question_bank_overview(cdir)}


@router.post("/api/exam-prep/qbank/batch-delete")
def api_batch_delete_qbank(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.question_bank import batch_delete_questions, get_question_bank_overview

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    qids = [str(x) for x in (body.get("question_ids") or []) if str(x).strip()]
    if not qids:
        raise HTTPException(status_code=400, detail="请先勾选要删除的题目")
    res = batch_delete_questions(cdir, qids)
    return {**res, "overview": get_question_bank_overview(cdir)}


@router.post("/api/exam-prep/qbank/verify-answer")
def api_verify_qbank_answer(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.question_bank import load_questions
    from yanhe_engine.pipeline.model_hub import UnifiedModelHub

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    qid = str(body.get("qid") or "").strip()
    q_obj = next((q for q in load_questions(cdir) if q.get("id") == qid), None)
    if q_obj is None:
        raise HTTPException(status_code=404, detail=f"未找到题目：{qid}")
    cfg = ctx.config_mgr.load_global()
    hub = UnifiedModelHub(cfg.llm, ctx.secret_store.get_llm_api_key())
    if not hub.is_ready:
        raise HTTPException(status_code=400, detail="请先在系统设置中配置大模型 API Key")
    try:
        res = hub.verify_question_answer(
            stem=str(q_obj.get("stem") or ""),
            options=list(q_obj.get("options") or []),
            current_answer=str(q_obj.get("answer") or ""),
            explanation=str(q_obj.get("explanation") or ""),
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"AI 复核失败：{exc}") from exc
    return {"status": "ok", "verification": res, "api_usage": hub.get_usage_summary()}


@router.get("/api/exam-prep/qbank/audit")
def api_audit_qbank(course_dir: str) -> dict[str, Any]:
    from yanhe_engine.kernel.question_bank import audit_question_bank

    cdir = ctx.assert_in_root(course_dir)
    return audit_question_bank(cdir)


@router.get("/api/exam-prep/qbank/analytics")
def api_qbank_analytics(course_dir: str) -> dict[str, Any]:
    from yanhe_engine.kernel.question_bank import get_concise_analytics

    cdir = ctx.assert_in_root(course_dir)
    return get_concise_analytics(cdir)


@router.get("/api/exam-prep/qbank/bundle/export")
def api_export_qbank_bundle(course_dir: str) -> dict[str, Any]:
    from yanhe_engine.kernel.question_bank import export_json_bundle

    cdir = ctx.assert_in_root(course_dir)
    return export_json_bundle(cdir)


@router.post("/api/exam-prep/qbank/bundle/import")
def api_import_qbank_bundle(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.question_bank import import_json_bundle

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    bundle = body.get("bundle")
    try:
        return import_json_bundle(cdir, bundle)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
