"""Course, session, slide, media, transcript, and note routes."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel

from yanhe_engine.kernel.ecosystem import export_note_ecosystem
from yanhe_engine.kernel.handout import generate_handout_pdf
from yanhe_engine.kernel.media_tools import enhance_slide_image, merge_two_slides
from yanhe_engine.kernel.runtime import ctx
from yanhe_engine.kernel.session_service import (
    ask_session_ai,
    delete_directory_under_root,
    move_session_to_course,
    read_session_detail,
    rename_course_directory,
    rename_session_directory,
    reorder_course_sessions,
    reorder_courses_order,
    reproof_session_transcript,
)
from yanhe_engine.kernel.study_tools import (
    estimate_llm_cost,
    generate_study_pack_local,
    refine_note_selection,
)

router = APIRouter()


class SessionExportRequest(BaseModel):
    session_dir: str
    format: str


@router.get("/api/courses")
def list_courses() -> dict[str, Any]:
    return {
        "download_root": str(ctx.store.root),
        "courses": ctx.store.list_courses(),
    }


@router.delete("/api/course")
def delete_course(course_dir: str = Query(...)) -> dict[str, Any]:
    target = delete_directory_under_root(course_dir)
    return {"status": "deleted", "course_dir": str(target)}


@router.delete("/api/session")
def delete_session(session_dir: str = Query(...)) -> dict[str, Any]:
    target = delete_directory_under_root(session_dir)
    return {"status": "deleted", "session_dir": str(target)}


@router.get("/api/session/detail")
def get_session_detail(session_dir: str = Query(...)) -> dict[str, Any]:
    return read_session_detail(session_dir)


@router.get("/api/slides/image")
def get_slide_image(path: str = Query(...)) -> FileResponse:
    target = Path(path).resolve()
    if not target.is_relative_to(ctx.store.root.resolve()) or not target.exists():
        raise HTTPException(status_code=404, detail="Slide image not found")
    return FileResponse(target)


@router.post("/api/session/export")
def export_session(req: SessionExportRequest) -> dict[str, Any]:
    from yanhe_engine.pipeline.exporter import export_session_artifact

    target = Path(req.session_dir).resolve()
    if not target.is_relative_to(ctx.store.root.resolve()):
        raise HTTPException(status_code=403, detail="Access outside download root denied")
    try:
        out_path = export_session_artifact(target, req.format)  # type: ignore[arg-type]
        return {"status": "exported", "path": str(out_path), "format": req.format}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"导出失败: {exc}") from exc


@router.get("/api/media/video")
def stream_video(path: str = Query(...)) -> FileResponse:
    target = Path(path).resolve()
    if not target.is_relative_to(ctx.store.root.resolve()) or not target.exists():
        raise HTTPException(status_code=404, detail="Video not found")
    return FileResponse(target, media_type="video/mp4")


@router.post("/api/slides/delete")
def api_delete_slide(body: dict[str, str]) -> dict[str, Any]:
    from yanhe_engine.pipeline.proofreader import delete_slide

    target = Path(body["session_dir"]).resolve()
    if not target.is_relative_to(ctx.store.root.resolve()):
        raise HTTPException(status_code=403, detail="Access denied")
    return delete_slide(target, body["slide_id"])


@router.post("/api/slides/reorder")
def api_reorder_slides(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.pipeline.proofreader import reorder_slides

    target = Path(body["session_dir"]).resolve()
    if not target.is_relative_to(ctx.store.root.resolve()):
        raise HTTPException(status_code=403, detail="Access denied")
    ordered = body.get("ordered_ids") if body.get("ordered_ids") is not None else body.get("order")
    if not isinstance(ordered, list):
        raise HTTPException(status_code=400, detail="缺少有效的幻灯片排序列表")
    return reorder_slides(target, list(ordered))


@router.post("/api/slides/capture")
def api_capture_slide(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.pipeline.proofreader import capture_manual_slide

    target = Path(body["session_dir"]).resolve()
    if not target.is_relative_to(ctx.store.root.resolve()):
        raise HTTPException(status_code=403, detail="Access denied")
    try:
        return capture_manual_slide(target, float(body["timestamp_sec"]))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"补截失败: {exc}") from exc


@router.post("/api/transcript/reproof")
def api_reproof_transcript(body: dict[str, str]) -> dict[str, Any]:
    """Re-run AI proofreading on an existing transcript without re-downloading or re-transcribing."""
    return reproof_session_transcript(str(body.get("session_dir", "")))


@router.post("/api/notes/save")
def api_save_notes(body: dict[str, str]) -> dict[str, Any]:
    target = Path(body["session_dir"]).resolve()
    if not target.is_relative_to(ctx.store.root.resolve()):
        raise HTTPException(status_code=403, detail="Access denied")
    notes_file = target / "notes" / "notes.md"
    notes_file.parent.mkdir(parents=True, exist_ok=True)
    notes_file.write_text(body.get("content", ""), encoding="utf-8")
    return {"status": "saved"}


@router.post("/api/notes/ask-ai")
def api_ask_ai(body: dict[str, Any]) -> dict[str, Any]:
    raw_time = body.get("time_sec")
    time_sec = float(raw_time) if raw_time is not None and str(raw_time).strip() != "" else None
    return ask_session_ai(
        session_dir=str(body["session_dir"]),
        question=str(body.get("question", "")),
        selected_text=str(body.get("selected_text", "")),
        slide_id=str(body.get("slide_id", "")),
        image_data_url=str(body.get("image_data_url", "")),
        time_sec=time_sec,
    )


@router.post("/api/session/move")
def api_move_session_to_course(body: dict[str, str]) -> dict[str, Any]:
    return move_session_to_course(
        session_dir=body.get("session_dir", ""),
        target_course=str(body.get("target_course", "")),
    )


@router.post("/api/course/rename")
def api_rename_course(body: dict[str, str]) -> dict[str, Any]:
    return rename_course_directory(
        course_dir=str(body.get("course_dir", "")),
        new_name=str(body.get("new_name", "")),
    )


@router.post("/api/session/rename")
def api_rename_session(body: dict[str, str]) -> dict[str, str] | dict[str, Any]:
    return rename_session_directory(
        session_dir=str(body.get("session_dir", "")),
        new_label=str(body.get("new_label", "")),
    )


@router.post("/api/courses/reorder")
def api_reorder_courses(body: dict[str, Any]) -> dict[str, Any]:
    ordered = body.get("ordered_paths")
    if not isinstance(ordered, list):
        raise HTTPException(status_code=400, detail="缺少课程排序列表")
    return reorder_courses_order([str(x) for x in ordered])


@router.post("/api/course/sessions/reorder")
def api_reorder_course_sessions(body: dict[str, Any]) -> dict[str, Any]:
    ordered = body.get("ordered_labels")
    if not isinstance(ordered, list):
        raise HTTPException(status_code=400, detail="缺少课次排序列表")
    return reorder_course_sessions(
        course_dir=str(body.get("course_dir", "")),
        ordered_labels=[str(x) for x in ordered],
    )


@router.post("/api/session/export-handout")
def api_export_handout(body: dict[str, Any]) -> dict[str, Any]:
    target = ctx.assert_in_root(str(body.get("session_dir", "")))
    grid = str(body.get("grid", "2x2"))
    if grid not in {"1x1", "2x2", "3x2"}:
        grid = "2x2"
    invert_ink = bool(body.get("invert_ink", True))
    try:
        out_path = generate_handout_pdf(target, grid=grid, invert_ink=invert_ink)  # type: ignore[arg-type]
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"status": "exported", "path": str(out_path)}


@router.post("/api/notes/estimate-cost")
def api_estimate_cost(body: dict[str, Any]) -> dict[str, Any]:
    cfg = ctx.config_mgr.load_global()
    return estimate_llm_cost(str(body.get("text", "")), model=str(body.get("model") or cfg.llm.model))


@router.post("/api/notes/study-pack")
def api_generate_study_pack(body: dict[str, Any]) -> dict[str, Any]:
    target = ctx.assert_in_root(str(body.get("session_dir", "")))
    return generate_study_pack_local(target, str(body.get("notes_markdown", "")))


@router.post("/api/notes/refine-selection")
def api_refine_selection(body: dict[str, Any]) -> dict[str, Any]:
    refined = refine_note_selection(
        str(body.get("selected_text", "")),
        str(body.get("instruction", "精炼并补充考点标注")),
    )
    return {"refined_text": refined}


@router.post("/api/session/export-ecosystem")
def api_export_ecosystem(body: dict[str, Any]) -> dict[str, Any]:
    target = ctx.assert_in_root(str(body.get("session_dir", "")))
    fmt = str(body.get("target", "obsidian"))
    if fmt not in {"obsidian", "notion", "yuque"}:
        fmt = "obsidian"
    out_path = export_note_ecosystem(target, fmt, str(body.get("notes_markdown", "")))  # type: ignore[arg-type]
    return {"status": "exported", "path": str(out_path)}


@router.post("/api/slides/enhance")
def api_enhance_slide(body: dict[str, Any]) -> dict[str, Any]:
    target = ctx.assert_in_root(str(body.get("session_dir", "")))
    try:
        return enhance_slide_image(target, str(body.get("slide_id", "")))
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/api/slides/merge")
def api_merge_slides(body: dict[str, Any]) -> dict[str, Any]:
    target = ctx.assert_in_root(str(body.get("session_dir", "")))
    try:
        return merge_two_slides(target, str(body.get("slide_id_a", "")), str(body.get("slide_id_b", "")))
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/api/slides/import")
def api_import_slides(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.storage import SessionPaths
    from yanhe_engine.pipeline.slide_importer import import_slides_from_file

    target = ctx.assert_in_root(str(body.get("session_dir", "")))
    file_path = str(body.get("file_path", "")).strip()
    mode = "append" if str(body.get("mode", "replace")).strip() == "append" else "replace"
    if not file_path:
        raise HTTPException(status_code=400, detail="请选择要导入的课件文件")
    cfg = ctx.config_mgr.load_global()
    sess_paths = SessionPaths(
        root=target,
        media=target / "media",
        slides=target / "slides",
        transcript=target / "transcript",
        notes=target / "notes",
        cache=target / "cache",
        meta_file=target / "meta.json",
    )
    try:
        res = import_slides_from_file(
            Path(file_path),
            sess_paths,
            mode=mode,
            prefer_gpu=cfg.hardware.prefer_gpu,
        )
        return {"status": "imported", **res}
    except (FileNotFoundError, ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/api/course/config")
def api_save_course_config(body: dict[str, Any]) -> dict[str, Any]:
    course_dir = ctx.assert_in_root(str(body.get("course_dir", "")))
    override = body.get("override") or {}
    cfg_file = course_dir / "config_override.json"
    cfg_file.write_text(json.dumps(override, indent=2, ensure_ascii=False), encoding="utf-8")
    return {"status": "saved", "path": str(cfg_file)}


@router.get("/api/course/glossary")
def api_get_course_glossary(course_dir: str = Query(...)) -> dict[str, Any]:
    from yanhe_engine.pipeline.asr_cleanup import TermGlossary

    cdir = ctx.assert_in_root(course_dir)
    gfile = cdir / "glossary.json"
    terms = TermGlossary.load_course_glossary(gfile)
    return {"course_dir": str(cdir), "terms": terms}


@router.post("/api/course/glossary")
def api_save_course_glossary(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.pipeline.asr_cleanup import TermGlossary

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    gfile = cdir / "glossary.json"
    raw_terms = body.get("terms")
    if not isinstance(raw_terms, dict):
        raise HTTPException(status_code=400, detail="terms 必须为标准词到误词列表的映射对象")
    saved = TermGlossary.save_course_glossary(gfile, raw_terms)
    return {"status": "saved", "course_dir": str(cdir), "terms": saved}


@router.post("/api/notes/mindmap")
def api_session_mindmap(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.pipeline.mindmap import build_session_mindmap
    from yanhe_engine.pipeline.model_hub import UnifiedModelHub

    sdir = ctx.assert_in_root(str(body.get("session_dir", "")))
    notes_md = body.get("notes_markdown")
    refresh = bool(body.get("refresh", False))
    cfg = ctx.config_mgr.load_global()
    hub = UnifiedModelHub(cfg.llm, ctx.secret_store.get_llm_api_key())
    tree = build_session_mindmap(
        sdir,
        notes_markdown=str(notes_md) if isinstance(notes_md, str) else None,
        hub=hub,
        refresh=refresh,
    )
    return {"session_dir": str(sdir), "tree": tree}


@router.post("/api/course/mindmap")
def api_course_mindmap(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.pipeline.mindmap import build_course_mindmap
    from yanhe_engine.pipeline.model_hub import UnifiedModelHub

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    refresh = bool(body.get("refresh", False))
    cfg = ctx.config_mgr.load_global()
    hub = UnifiedModelHub(cfg.llm, ctx.secret_store.get_llm_api_key())
    tree = build_course_mindmap(cdir, hub=hub, refresh=refresh)
    return {"course_dir": str(cdir), "tree": tree}


@router.get("/api/slides/annotations")
def api_get_slide_annotations(session_dir: str) -> dict[str, Any]:
    from yanhe_engine.kernel.jsonio import load_json_or

    sdir = ctx.assert_in_root(session_dir)
    ann_file = sdir / "slides" / "annotations.json"
    data = load_json_or(ann_file, {}) if ann_file.exists() else {}
    return {"session_dir": str(sdir), "annotations": data if isinstance(data, dict) else {}}


@router.post("/api/slides/annotations")
def api_save_slide_annotation(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.jsonio import load_json_or

    sdir = ctx.assert_in_root(str(body.get("session_dir", "")))
    slide_id = str(body.get("slide_id", "")).strip()
    if not slide_id:
        raise HTTPException(status_code=400, detail="缺少 slide_id")
    data_url = str(body.get("data_url") or "").strip()
    ann_file = sdir / "slides" / "annotations.json"
    ann_file.parent.mkdir(parents=True, exist_ok=True)
    current = load_json_or(ann_file, {}) if ann_file.exists() else {}
    if not isinstance(current, dict):
        current = {}
    if data_url:
        current[slide_id] = data_url
    else:
        current.pop(slide_id, None)
    ann_file.write_text(json.dumps(current, ensure_ascii=False), encoding="utf-8")
    return {"status": "saved", "slide_id": slide_id, "count": len(current)}


def _extract_fav_title(ocr_text: str) -> str:
    for line in (ocr_text or "").splitlines():
        clean = line.strip()
        if len(clean) >= 2 and not all(c.isdigit() or c in " -./\\|" for c in clean):
            return clean[:80]
    return ""


@router.get("/api/slides/favorites")
def api_get_slide_favorites(session_dir: str = Query(...)) -> dict[str, Any]:
    from yanhe_engine.kernel.jsonio import load_json_or

    sdir = ctx.assert_in_root(session_dir)
    fav_file = sdir / "slides" / "favorites.json"
    data = load_json_or(fav_file, {}) if fav_file.exists() else {}
    return {"session_dir": str(sdir), "favorites": data if isinstance(data, dict) else {}}


@router.post("/api/slides/favorites")
def api_save_slide_favorite(body: dict[str, Any]) -> dict[str, Any]:
    from datetime import datetime
    from yanhe_engine.kernel.jsonio import load_json_or

    sdir = ctx.assert_in_root(str(body.get("session_dir", "")))
    slide_id = str(body.get("slide_id", "")).strip()
    if not slide_id:
        raise HTTPException(status_code=400, detail="缺少 slide_id")
    starred = bool(body.get("starred", True))
    note_provided = "note" in body and body["note"] is not None
    note_val = str(body.get("note") or "").strip()[:300]

    fav_file = sdir / "slides" / "favorites.json"
    fav_file.parent.mkdir(parents=True, exist_ok=True)
    current = load_json_or(fav_file, {}) if fav_file.exists() else {}
    if not isinstance(current, dict):
        current = {}
    if starred:
        prev = current.get(slide_id) if isinstance(current.get(slide_id), dict) else {}
        current[slide_id] = {
            "note": note_val if note_provided else str(prev.get("note") or ""),
            "created_at": str(prev.get("created_at") or datetime.now().isoformat(timespec="seconds")),
        }
    else:
        current.pop(slide_id, None)
    fav_file.write_text(json.dumps(current, ensure_ascii=False, indent=2), encoding="utf-8", newline="\n")
    return {"status": "saved", "slide_id": slide_id, "favorites": current, "count": len(current)}


@router.get("/api/course/slides/favorites")
def api_get_course_slide_favorites(course_dir: str = Query(...)) -> dict[str, Any]:
    from yanhe_engine.kernel.exam_prep import _iter_sorted_sessions
    from yanhe_engine.kernel.jsonio import load_json_or

    cdir = ctx.assert_in_root(course_dir)
    items: list[dict[str, Any]] = []
    for sess_dir, meta in _iter_sorted_sessions(cdir):
        slides_dir = sess_dir / "slides"
        fav_file = slides_dir / "favorites.json"
        if not fav_file.exists():
            continue
        favs = load_json_or(fav_file, {})
        if not isinstance(favs, dict) or not favs:
            continue
        idx_file = slides_dir / "slides_index.json"
        idx_data = load_json_or(idx_file, {}) if idx_file.exists() else {}
        slides = idx_data.get("slides", []) if isinstance(idx_data, dict) else []
        if not isinstance(slides, list):
            continue
        session_label = str(meta.get("primary_title") or meta.get("label") or sess_dir.name).strip()
        for idx, sl in enumerate(slides):
            if not isinstance(sl, dict):
                continue
            sid = str(sl.get("slide_id") or "").strip()
            if not sid or sid not in favs:
                continue
            img_name = str(sl.get("image") or f"{sid}.png").strip()
            if not (slides_dir / img_name).is_file():
                continue
            fav_meta = favs.get(sid) if isinstance(favs.get(sid), dict) else {}
            segs = sl.get("segments") if isinstance(sl.get("segments"), list) else []
            start_sec = float(segs[0].get("start_sec") or 0.0) if segs and isinstance(segs[0], dict) else 0.0
            items.append(
                {
                    "session_dir": str(sess_dir),
                    "session_folder": sess_dir.name,
                    "session_label": session_label,
                    "slide_id": sid,
                    "slide_index": idx + 1,
                    "image": img_name,
                    "title": _extract_fav_title(str(sl.get("ocr_text") or "")),
                    "start_sec": start_sec,
                    "note": str(fav_meta.get("note") or ""),
                    "created_at": str(fav_meta.get("created_at") or ""),
                }
            )
    return {"course_dir": str(cdir), "count": len(items), "items": items}


@router.post("/api/course/slides/export-favorites-handout")
def api_export_course_favorites_handout(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.handout import generate_course_favorites_handout_pdf

    cdir = ctx.assert_in_root(str(body.get("course_dir", "")))
    grid = str(body.get("grid", "2x2"))
    if grid not in {"1x1", "2x2", "3x2"}:
        grid = "2x2"
    invert_ink = bool(body.get("invert_ink", True))
    try:
        out_path = generate_course_favorites_handout_pdf(cdir, grid=grid, invert_ink=invert_ink)  # type: ignore[arg-type]
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"status": "exported", "path": str(out_path)}

