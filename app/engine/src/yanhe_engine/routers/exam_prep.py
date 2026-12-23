"""Exam-prep compact note, cheatsheet, syllabus, and external material routes."""

from __future__ import annotations

import base64
from typing import Any

from fastapi import APIRouter, HTTPException, Query

from yanhe_engine.kernel.runtime import ctx

router = APIRouter()


@router.get("/api/exam-prep/overview")
def api_exam_prep_overview(course_dir: str = Query(...)) -> dict[str, Any]:
    from yanhe_engine.kernel.exam_prep import get_course_exam_overview

    cdir = ctx.assert_in_root(course_dir)
    return get_course_exam_overview(cdir)


@router.post("/api/exam-prep/progress")
def api_exam_prep_progress(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.exam_prep import save_course_exam_progress

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    return save_course_exam_progress(
        cdir,
        exam_date=str(body["exam_date"]) if "exam_date" in body and body["exam_date"] is not None else None,
        session_folder=str(body["session_folder"]) if body.get("session_folder") else None,
        review_status=str(body["review_status"]) if body.get("review_status") else None,
    )


@router.post("/api/notes/compact")
def api_generate_compact_note(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.exam_prep import generate_session_compact_note

    sdir = ctx.assert_in_root(str(body.get("session_dir", "")))
    return generate_session_compact_note(
        sdir,
        density=str(body.get("density") or "standard"),
        custom_focus=str(body.get("custom_focus") or ""),
        subject_style=str(body.get("subject_style") or "auto"),
    )


@router.post("/api/notes/compact/save")
def api_save_compact_note(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.exam_prep import save_session_compact_note

    sdir = ctx.assert_in_root(str(body.get("session_dir", "")))
    return save_session_compact_note(sdir, str(body.get("content") or ""))


@router.post("/api/exam-prep/batch-compact")
def api_batch_compact_course(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.exam_prep import batch_generate_course_compact

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    return batch_generate_course_compact(
        cdir,
        density=str(body.get("density") or "standard"),
        overwrite=bool(body.get("overwrite", False)),
        subject_style=str(body.get("subject_style") or "auto"),
    )


@router.post("/api/exam-prep/cheatsheet")
def api_generate_course_cheatsheet(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.exam_prep import generate_course_cheatsheet

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    return generate_course_cheatsheet(cdir)


@router.post("/api/exam-prep/export-bundle")
def api_export_exam_bundle(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.exam_prep import export_course_compact_bundle

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    fmt = str(body.get("format", "md") or "md")
    return export_course_compact_bundle(cdir, fmt=fmt)


@router.post("/api/exam-prep/export-session")
def api_export_exam_session(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.exam_prep import export_session_compact_note

    sdir = ctx.assert_in_root(str(body.get("session_dir", "")))
    fmt = str(body.get("format", "docx") or "docx")
    return export_session_compact_note(sdir, fmt=fmt)


@router.post("/api/exam-prep/syllabus")
def api_save_exam_syllabus(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.exam_prep import save_course_syllabus

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    return save_course_syllabus(cdir, str(body.get("syllabus_text") or ""))


@router.post("/api/exam-prep/syllabus/upload")
def api_upload_exam_syllabus(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.exam_prep import extract_syllabus_from_upload, save_course_syllabus

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    filename = str(body.get("filename") or "")
    b64 = str(body.get("content_base64") or "")
    try:
        raw = base64.b64decode(b64)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="大纲文件解码失败") from exc
    text = extract_syllabus_from_upload(filename, raw)
    return save_course_syllabus(cdir, text)


@router.post("/api/exam-prep/import-material")
def api_import_exam_material(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.exam_prep import import_external_material_session

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    filename = str(body.get("filename") or "")
    raw_b64 = str(body.get("content_base64") or "")
    raw_text = str(body.get("raw_text") or "")
    title = str(body.get("title") or "")
    raw_bytes = b""
    if raw_b64:
        try:
            raw_bytes = base64.b64decode(raw_b64)
        except Exception as exc:
            raise HTTPException(status_code=400, detail="上传文件编码损坏，请重试") from exc
    return import_external_material_session(
        cdir,
        filename=filename,
        raw_bytes=raw_bytes,
        raw_text=raw_text,
        title=title,
    )


@router.post("/api/exam-prep/session/delete")
def api_delete_exam_session(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.exam_prep import delete_exam_prep_session

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    folder_name = str(body.get("folder_name") or "").strip()
    return delete_exam_prep_session(cdir, folder_name)
