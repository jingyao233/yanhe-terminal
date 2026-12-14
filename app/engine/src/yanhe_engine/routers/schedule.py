"""Schedule, exam import, DDL extraction, ICS export, mistakes, and pomodoro routes."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response

from yanhe_engine.kernel.diagnostics import export_schedule_ics
from yanhe_engine.kernel.runtime import ctx
from yanhe_engine.kernel.schedule import ScheduleItem, detect_conflicts
from yanhe_engine.kernel.session_service import (
    extract_ddl_from_image,
    extract_ddl_from_session,
    import_bit_schedule_items,
)
from yanhe_engine.plugins.yanhe_bridge import fetch_yanhe_my_schedule

router = APIRouter()


@router.get("/api/schedule")
def api_get_schedule() -> dict[str, Any]:
    items = ctx.schedule_store.list_items()
    conflicts = detect_conflicts(items)
    return {"items": [x.model_dump() for x in items], "conflicts": conflicts}


@router.post("/api/schedule")
def api_add_schedule(item: ScheduleItem) -> dict[str, Any]:
    items = ctx.schedule_store.add_item(item)
    return {"items": [x.model_dump() for x in items], "conflicts": detect_conflicts(items)}


@router.put("/api/schedule/{item_id}")
def api_update_schedule(item_id: str, body: dict[str, Any]) -> dict[str, Any]:
    items = ctx.schedule_store.update_item(item_id, body)
    return {"items": [x.model_dump() for x in items], "conflicts": detect_conflicts(items)}


@router.post("/api/schedule/{item_id}/confirm")
def api_confirm_schedule(item_id: str) -> dict[str, Any]:
    items = ctx.schedule_store.confirm_item(item_id)
    return {"items": [x.model_dump() for x in items], "conflicts": detect_conflicts(items)}


@router.delete("/api/schedule/{item_id}")
def api_delete_schedule(item_id: str) -> dict[str, Any]:
    items = ctx.schedule_store.delete_item(item_id)
    return {"items": [x.model_dump() for x in items], "conflicts": detect_conflicts(items)}


@router.post("/api/schedule/reset")
def api_reset_schedule() -> dict[str, Any]:
    ctx.schedule_store.save_items([])
    return {"items": [], "conflicts": []}


@router.post("/api/schedule/import-bit")
def api_import_bit_schedule(body: dict[str, Any]) -> dict[str, Any]:
    """Import BIT jw.bit.edu.cn / jwms.bit.edu.cn schedule or exam JSON array into ScheduleStore."""
    return import_bit_schedule_items(body.get("items") or [])


@router.post("/api/schedule/sync-yanhe")
def api_sync_yanhe_schedule(body: dict[str, Any] | None = None) -> dict[str, Any]:
    """Auto-fetch enrolled Yanhe course sessions using saved auth.token into ScheduleStore."""
    tok = ((body or {}).get("token") or "").strip() or ctx.secret_store.get_yanhe_token()
    if not tok:
        raise HTTPException(status_code=400, detail="尚未配置延河课堂 auth.token，请先在「系统设置」保存")
    raw_cids = (body or {}).get("course_ids")
    course_ids: list[str] = [str(c).strip() for c in raw_cids if str(c).strip()] if isinstance(raw_cids, list) else []
    if not course_ids:
        seen_cids: set[str] = set()
        for course in ctx.store.list_courses():
            cmeta = course.get("meta") or {}
            cid = str(cmeta.get("course_id") or cmeta.get("yanhe_course_id") or "").strip()
            if cid and cid not in seen_cids:
                seen_cids.add(cid)
                course_ids.append(cid)
            for sess in course.get("sessions") or []:
                smeta = sess.get("meta") or {}
                scid = str(smeta.get("course_id") or "").strip()
                if scid and scid not in seen_cids:
                    seen_cids.add(scid)
                    course_ids.append(scid)
    try:
        entries = fetch_yanhe_my_schedule(tok, course_ids=course_ids)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"延河课堂课表同步失败: {exc}") from exc

    existing = ctx.schedule_store.list_items()
    seen = {(x.course_name, x.date, x.start_time) for x in existing}
    added = 0
    for entry in entries:
        key = (entry["course_name"], entry["date"], entry["start_time"])
        if key in seen:
            continue
        seen.add(key)
        existing.append(
            ScheduleItem(
                kind="class",
                course_name=entry["course_name"],
                title=entry["title"],
                date=entry["date"],
                start_time=entry["start_time"],
                end_time=entry["end_time"],
                location=entry.get("location", ""),
                confirmed=True,
                source="auto",
            )
        )
        added += 1
    ctx.schedule_store.save_items(existing)
    return {
        "added": added,
        "total_fetched": len(entries),
        "items": [x.model_dump() for x in existing],
        "conflicts": detect_conflicts(existing),
    }


@router.post("/api/schedule/extract-ddl")
def api_extract_ddl(body: dict[str, Any]) -> dict[str, Any]:
    return extract_ddl_from_session(
        session_dir=str(body.get("session_dir") or ""),
        course_name=str(body.get("course_name") or ""),
    )


@router.post("/api/schedule/import-image")
def api_import_ddl_image(body: dict[str, Any]) -> dict[str, Any]:
    return extract_ddl_from_image(
        image_path=str(body.get("image_path") or ""),
        course_name=str(body.get("course_name") or ""),
    )


@router.post("/api/schedule/confirm-all")
def api_confirm_all_schedule() -> dict[str, Any]:
    count, items = ctx.schedule_store.confirm_all_pending()
    return {"confirmed": count, "items": [x.model_dump() for x in items], "conflicts": detect_conflicts(items)}


@router.post("/api/schedule/clear-pending")
def api_clear_pending_schedule() -> dict[str, Any]:
    removed, items = ctx.schedule_store.clear_pending()
    return {"removed": removed, "items": [x.model_dump() for x in items], "conflicts": detect_conflicts(items)}


@router.get("/api/schedule/export-ics")
def api_export_schedule_ics() -> Response:
    ics_text = export_schedule_ics(ctx.schedule_store.list_items())
    return Response(
        content=ics_text,
        media_type="text/calendar; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="yanhe_schedule.ics"'},
    )


@router.get("/api/study/mistakes")
def api_list_mistakes() -> dict[str, Any]:
    return {"items": ctx.study_store.list_mistakes()}


@router.post("/api/study/mistakes")
def api_add_mistake(body: dict[str, Any]) -> dict[str, Any]:
    items = ctx.study_store.add_mistake(
        course_name=str(body.get("course_name", "未分类课程")),
        question=str(body.get("question", "")),
        analysis=str(body.get("analysis", "")),
        tag=str(body.get("tag", "薄弱点")),
    )
    return {"items": items}


@router.delete("/api/study/mistakes/{item_id}")
def api_delete_mistake(item_id: str) -> dict[str, Any]:
    return {"items": ctx.study_store.delete_mistake(item_id)}


@router.get("/api/study/pomodoro")
def api_get_pomodoro() -> dict[str, Any]:
    return ctx.study_store.get_pomodoro_stats()


@router.post("/api/study/pomodoro")
def api_log_pomodoro(body: dict[str, Any]) -> dict[str, Any]:
    return ctx.study_store.log_pomodoro(
        minutes=int(body.get("minutes", 25)),
        course_name=str(body.get("course_name", "专注学习")),
    )
