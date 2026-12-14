"""Yanhe Classroom Stage 0 fetcher integrated directly into yanhe_engine."""

from __future__ import annotations

from pathlib import Path
import threading
from typing import Any, Callable


def inspect_yanhe_session(session_id: str, token: str) -> dict[str, Any]:
    """Query Yanhe API metadata for a single session without downloading media."""
    import httpx
    from yanhe_engine.plugins.yanhe_stage0.stage0_fetch import build_yanhe_web_headers

    base_url = "https://cbiz.yanhekt.cn"
    headers = build_yanhe_web_headers(token)
    with httpx.Client(base_url=base_url, headers=headers, timeout=15.0) as client:
        perm = client.get(f"/v1/auth/permission?type=1&relevant_id={session_id}")
        perm.raise_for_status()
        sess = client.get(f"/v1/course/session?session_id={session_id}&with_video=true")
        sess.raise_for_status()
        payload = sess.json()
    data = payload.get("data") or payload
    return {
        "session_id": session_id,
        "title": data.get("name_zh") or data.get("title") or f"Session_{session_id}",
        "course_name": data.get("course_name") or data.get("course", {}).get("name_zh") or "延河课程",
        "video_ids": data.get("video_ids") or [],
        "raw": data,
    }


def inspect_yanhe_course(course_id: str, token: str) -> dict[str, Any]:
    """Query all sessions under a Yanhe course_id for batch queue selection."""
    import httpx
    from yanhe_engine.plugins.yanhe_stage0.stage0_fetch import build_yanhe_web_headers

    base_url = "https://cbiz.yanhekt.cn"
    headers = build_yanhe_web_headers(token)
    with httpx.Client(base_url=base_url, headers=headers, timeout=15.0) as client:
        resp = client.get(f"/v1/course/session/list?course_id={course_id}")
        if resp.status_code == 404:
            resp = client.get(f"/v1/course?id={course_id}")
        resp.raise_for_status()
        payload = resp.json()

    data = payload.get("data") or payload
    raw_sessions = data if isinstance(data, list) else (data.get("sessions") or data.get("list") or [])
    course_name = (
        data.get("name_zh") or data.get("course_name") or f"课程_{course_id}"
        if isinstance(data, dict)
        else f"课程_{course_id}"
    )
    sessions: list[dict[str, Any]] = []
    for item in raw_sessions:
        if not isinstance(item, dict):
            continue
        sid = str(item.get("id") or item.get("session_id") or "")
        if not sid:
            continue
        if course_name.startswith("课程_"):
            nested_course = item.get("course")
            nested_name = nested_course.get("name_zh") if isinstance(nested_course, dict) else None
            resolved_cname = item.get("course_name") or nested_name
            if resolved_cname:
                course_name = str(resolved_cname)
        sessions.append(
            {
                "session_id": sid,
                "title": str(item.get("name_zh") or item.get("title") or f"课次_{sid}"),
            }
        )
    return {
        "course_id": course_id,
        "course_name": course_name,
        "sessions": sessions,
    }


def fetch_yanhe_my_schedule(token: str, course_ids: list[str] | None = None) -> list[dict[str, Any]]:
    """Fetch Yanhe session times for given course_ids using auth.token (Yanhe has no personal timetable API)."""
    import httpx
    from yanhe_engine.plugins.yanhe_stage0.stage0_fetch import build_yanhe_web_headers

    if not course_ids:
        return []

    base_url = "https://cbiz.yanhekt.cn"
    headers = build_yanhe_web_headers(token)
    results: list[dict[str, Any]] = []
    with httpx.Client(base_url=base_url, headers=headers, timeout=15.0) as client:
        for cid in course_ids[:12]:
            try:
                sresp = client.get(f"/v1/course/session/list?course_id={cid}")
                if sresp.status_code != 200:
                    continue
                spayload = sresp.json()
                sdata = spayload.get("data") or spayload
                slist = (
                    sdata
                    if isinstance(sdata, list)
                    else (sdata.get("sessions") or sdata.get("list") or sdata.get("data") or [])
                )
                for s in slist:
                    if not isinstance(s, dict):
                        continue
                    cname = str(s.get("course_name") or f"课程_{cid}")
                    start_raw = str(s.get("start_at") or s.get("begin_time") or s.get("start_time") or "")
                    end_raw = str(s.get("end_at") or s.get("end_time") or "")
                    date_str = start_raw[:10] if len(start_raw) >= 10 and "-" in start_raw[:10] else ""
                    if not date_str:
                        continue
                    st_hhmm = start_raw[11:16] if len(start_raw) >= 16 else "08:00"
                    en_hhmm = end_raw[11:16] if len(end_raw) >= 16 else "09:35"
                    results.append(
                        {
                            "course_name": cname,
                            "title": str(s.get("name_zh") or s.get("title") or cname),
                            "date": date_str,
                            "start_time": st_hhmm,
                            "end_time": en_hhmm,
                            "location": str(s.get("classroom") or s.get("location") or ""),
                        }
                    )
            except Exception:
                continue
    return results


def _is_valid_cached_video(video_path: Path) -> bool:
    """Return True if a cached mp4 exists, is not an incomplete download, and has readable frames."""
    if not video_path.exists() or not video_path.is_file() or video_path.stat().st_size <= 0:
        return False
    media_dir = video_path.parent
    if (media_dir / ".download_in_progress").exists():
        return False
    meta_file = media_dir.parent / "meta.json"
    if meta_file.exists() and not (media_dir / ".media_complete").exists():
        try:
            import json
            m = json.loads(meta_file.read_text(encoding="utf-8-sig"))
            if isinstance(m, dict) and m.get("status") == "downloading":
                return False
        except Exception:
            pass
    try:
        import cv2  # type: ignore

        cap = cv2.VideoCapture(str(video_path))
        try:
            if not cap.isOpened():
                return False
            frame_count = cap.get(cv2.CAP_PROP_FRAME_COUNT)
            return bool(frame_count and frame_count > 0)
        finally:
            cap.release()
    except Exception:
        return video_path.stat().st_size > 1024 * 1024


def fetch_yanhe_session_media(
    *,
    session_id: str,
    token: str,
    output_dir: Path,
    on_cached: Callable[[Path], None] | None = None,
    on_progress: Callable[[dict[str, Any]], None] | None = None,
    cancel_event: threading.Event | None = None,
) -> Path:
    """Download Yanhe session VGA stream into `output_dir`, reusing valid cached media if present."""
    from yanhe_engine.kernel.cancel import check_cancelled
    from yanhe_engine.plugins.yanhe_stage0.models import MediaConfig, PipelineConfig
    from yanhe_engine.plugins.yanhe_stage0.stage0_fetch import run_stage0

    check_cancelled(cancel_event)
    output_dir.mkdir(parents=True, exist_ok=True)
    for cname in ("vga.mp4", "video.mp4"):
        cached = output_dir / cname
        if _is_valid_cached_video(cached):
            if on_cached is not None:
                on_cached(cached)
            return cached

    marker_in_prog = output_dir / ".download_in_progress"
    marker_complete = output_dir / ".media_complete"
    marker_complete.unlink(missing_ok=True)
    marker_in_prog.write_text("downloading\n", encoding="utf-8")
    try:
        cfg = PipelineConfig(media=MediaConfig(prefer_vga=True))
        meta = run_stage0(
            output_dir,
            session_id=session_id,
            token=token,
            config=cfg,
            on_progress=on_progress,
            cancel_event=cancel_event,
        )
        marker_in_prog.unlink(missing_ok=True)
        marker_complete.write_text("ok\n", encoding="utf-8")
    except Exception:
        # 下载中断或失败时保留 .download_in_progress（并删除不完整标记），防下次误复用残片
        marker_complete.unlink(missing_ok=True)
        raise
    if meta.video_path:
        cand = Path(meta.video_path)
        if not cand.is_absolute():
            cand = output_dir / cand
        if cand.exists():
            return cand
    for cname in ("vga.mp4", "video.mp4"):
        fallback = output_dir / cname
        if fallback.exists():
            return fallback
    raise RuntimeError("延河课堂拉流完成但未找到有效的视频文件")
