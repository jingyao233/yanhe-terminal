"""Pipeline execution routes: Yanhe single/batch fetch, local video run, and resume."""

from __future__ import annotations

import asyncio
import inspect
import json
import shutil
from dataclasses import asdict
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from yanhe_engine.kernel.cancel import PipelineCancelledError, task_guard
from yanhe_engine.kernel.ecosystem import detect_platform_url
from yanhe_engine.kernel.jsonio import load_json_or
from yanhe_engine.kernel.progress import broadcast_progress
from yanhe_engine.kernel.runtime import ctx
from yanhe_engine.kernel.storage import SessionPaths, normalize_session_label
from yanhe_engine.plugins.yanhe_bridge import (
    fetch_yanhe_session_media,
    inspect_yanhe_course,
    inspect_yanhe_session,
)

router = APIRouter()


class RunDemoRequest(BaseModel):
    video_path: str = ""
    transcript_json: str | None = None
    slides_file: str | None = None
    semester: str = "2026-2027-1"
    course_name: str = "未命名课程"
    session_label: str = ""
    extract_slides: bool = True
    transcribe_asr: bool = True
    ai_proofread: bool = True
    generate_notes: bool = True


class YanheInspectRequest(BaseModel):
    session_id: str
    token: str


class YanheFetchRunRequest(BaseModel):
    session_id: str
    token: str = ""
    semester: str = "2026-2027-1"
    course_name: str = "延河课堂"
    session_label: str | None = None
    transcript_path: str | None = None
    slides_file: str | None = None
    extract_slides: bool = True
    transcribe_asr: bool = True
    ai_proofread: bool = True
    generate_notes: bool = True
    force_run: bool = False


class YanheCourseInspectRequest(BaseModel):
    course_id: str
    token: str = ""


class YanheBatchRunRequest(BaseModel):
    session_ids: list[str]
    token: str = ""
    semester: str = "2026-2027-1"
    course_name: str = "延河课堂"
    extract_slides: bool = True
    transcribe_asr: bool = True
    ai_proofread: bool = True
    generate_notes: bool = True
    force_run: bool = False


def _call_fetch_media(
    *,
    session_id: str,
    token: str,
    output_dir: Path,
    on_progress: Any = None,
    cancel_event: Any = None,
) -> Path:
    """Call fetch_yanhe_session_media while preserving 3-arg compatibility for mocked callers."""
    sig = inspect.signature(fetch_yanhe_session_media)
    kwargs: dict[str, Any] = {
        "session_id": session_id,
        "token": token,
        "output_dir": output_dir,
    }
    has_varkw = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values())
    if on_progress is not None and ("on_progress" in sig.parameters or has_varkw):
        kwargs["on_progress"] = on_progress
    if cancel_event is not None and ("cancel_event" in sig.parameters or has_varkw):
        kwargs["cancel_event"] = cancel_event
    return fetch_yanhe_session_media(**kwargs)


def _call_run_pipeline(fn: Any, **kwargs: Any) -> Any:
    """Call run_phase0_pipeline while preserving compatibility if a test mock omits cancel_event."""
    sig = inspect.signature(fn)
    has_varkw = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values())
    if not has_varkw and "cancel_event" not in sig.parameters:
        kwargs.pop("cancel_event", None)
    if not has_varkw and "start_percent" not in sig.parameters:
        kwargs.pop("start_percent", None)
    return fn(**kwargs)


def _write_session_status_meta(
    sess_paths: SessionPaths,
    *,
    status: str,
    course_name: str,
    time_slot: str,
    session_id: str = "",
) -> None:
    """Persist lightweight session status (`downloading` / `processing` / `interrupted`) safely."""
    try:
        sess_paths.root.mkdir(parents=True, exist_ok=True)
        old = load_json_or(sess_paths.meta_file, {})
        payload: dict[str, Any] = dict(old) if isinstance(old, dict) else {}
        payload.setdefault("course_name", course_name)
        payload.setdefault("time_slot", time_slot)
        payload.setdefault("primary_title", time_slot)
        if session_id:
            payload["session_id"] = session_id
        payload["status"] = status
        sess_paths.meta_file.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass


def _is_auth_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    return any(k in msg for k in ("401", "403", "unauthorized", "forbidden", "权限校验未通过", "token"))


@router.post("/api/yanhe/inspect")
def yanhe_inspect(req: YanheInspectRequest) -> dict[str, Any]:
    try:
        tok = req.token.strip()
        if tok:
            ctx.secret_store.set_yanhe_token(tok)
        return inspect_yanhe_session(req.session_id.strip(), tok)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"延河课堂校验失败: {exc}") from exc


@router.post("/api/yanhe/fetch-and-run")
async def yanhe_fetch_and_run(req: YanheFetchRunRequest) -> dict[str, Any]:
    cfg = ctx.config_mgr.load_global()
    sid = req.session_id.strip()
    tok = req.token.strip() or ctx.secret_store.get_yanhe_token()
    if tok:
        ctx.secret_store.set_yanhe_token(tok)
    course_name = req.course_name
    label = req.session_label
    try:
        info = await asyncio.to_thread(inspect_yanhe_session, sid, tok)
        if course_name in ("延河课堂", "") and info.get("course_name"):
            course_name = info["course_name"]
        if not label and info.get("title"):
            label = info["title"]
    except Exception as exc:
        if _is_auth_error(exc):
            raise HTTPException(status_code=401, detail="延河课堂登录凭证已过期或无权限，请前往「系统设置」更新 Token") from exc
    label = normalize_session_label(label, fallback=f"课次_{sid}")
    sess_paths = ctx.store.session_paths(req.semester, course_name, label)
    if task_guard.is_channel_active("pipeline"):
        raise HTTPException(status_code=409, detail="当前已有转写任务正在运行，请等待完成或先终止")
    cancel_ev = task_guard.begin("single", sess_paths.root)
    loop = asyncio.get_running_loop()

    def on_progress(event: dict[str, Any]) -> None:
        asyncio.run_coroutine_threadsafe(broadcast_progress(event), loop)

    _write_session_status_meta(sess_paths, status="downloading", course_name=course_name, time_slot=label, session_id=sid)
    await broadcast_progress({"stage": "fetch", "percent": 1.0, "message": f"正在连接延河课堂拉取 session_id={req.session_id}..."})
    try:
        from yanhe_engine.pipeline.runner import run_phase0_pipeline

        if (sess_paths.media / "vga.mp4").exists() or (sess_paths.media / "video.mp4").exists():
            on_progress({"stage": "fetch", "percent": 4.0, "message": "检测到本地已缓存视频，正在校验复用..."})
        video_path = await asyncio.to_thread(
            _call_fetch_media,
            session_id=sid,
            token=tok,
            output_dir=sess_paths.media,
            on_progress=on_progress,
            cancel_event=cancel_ev,
        )
        metrics = await asyncio.to_thread(
            _call_run_pipeline,
            run_phase0_pipeline,
            video_path=video_path,
            session_paths=sess_paths,
            cfg=cfg,
            existing_transcript_json=Path(req.transcript_path) if req.transcript_path else None,
            existing_slides_file=Path(req.slides_file) if req.slides_file else None,
            llm_api_key=ctx.secret_store.get_llm_api_key(),
            asr_api_key=ctx.secret_store.get_asr_api_key(),
            time_slot=label,
            extract_slides=req.extract_slides,
            transcribe_asr=req.transcribe_asr,
            ai_proofread=req.ai_proofread,
            generate_notes=req.generate_notes,
            force_run=req.force_run,
            session_id=sid,
            start_percent=12.0,
            on_progress=on_progress,
            cancel_event=cancel_ev,
        )
        return {
            "status": "completed",
            "session_dir": str(sess_paths.root),
            "metrics": asdict(metrics),
        }
    except PipelineCancelledError:
        _write_session_status_meta(sess_paths, status="interrupted", course_name=course_name, time_slot=label, session_id=sid)
        await broadcast_progress({"stage": "cancelled", "percent": 0.0, "message": f"已终止「{label}」，当前进度已保留，可在档案库继续处理"})
        return {"status": "cancelled", "session_dir": str(sess_paths.root)}
    except Exception as exc:
        if not (sess_paths.notes / "notes.md").exists():
            _write_session_status_meta(sess_paths, status="interrupted", course_name=course_name, time_slot=label, session_id=sid)
        await broadcast_progress({"stage": "error", "percent": 0.0, "message": f"拉流或处理失败: {exc}"})
        raise HTTPException(status_code=400, detail=f"拉流或处理失败: {exc}") from exc
    finally:
        task_guard.finish(sess_paths.root)


@router.post("/api/yanhe/inspect-course")
def yanhe_inspect_course(req: YanheCourseInspectRequest) -> dict[str, Any]:
    tok = req.token.strip() or ctx.secret_store.get_yanhe_token()
    if not tok:
        raise HTTPException(status_code=400, detail="请先配置延河课堂 auth.token")
    ctx.secret_store.set_yanhe_token(tok)
    try:
        return inspect_yanhe_course(req.course_id.strip(), tok)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"课程码查询失败: {exc}") from exc


def _summarize_error_reason(exc: Exception) -> str:
    """Convert an exception into a concise single-line message without stack traces or file paths."""
    raw = str(exc).strip()
    if not raw:
        return "处理过程中发生未知异常"
    first_line = raw.splitlines()[0].strip()
    if "Traceback" in first_line or "File \"" in first_line:
        return "内部处理异常，已跳过该课次"
    return first_line[:120]


class _BatchController:
    """Thread/async-safe pause, resume, and cancel controller for batch queue runs."""

    def __init__(self) -> None:
        self.active: bool = False
        self.paused: bool = False
        self.cancelled: bool = False
        self.pause_event: asyncio.Event | None = None

    def start(self, loop: asyncio.AbstractEventLoop) -> None:
        self.active = True
        self.paused = False
        self.cancelled = False
        self.pause_event = asyncio.Event()
        self.pause_event.set()

    def pause(self) -> dict[str, Any]:
        self.paused = True
        if self.pause_event is not None:
            self.pause_event.clear()
        return self.snapshot()

    def resume(self) -> dict[str, Any]:
        self.paused = False
        if self.pause_event is not None:
            self.pause_event.set()
        return self.snapshot()

    def cancel(self) -> dict[str, Any]:
        self.cancelled = True
        self.paused = False
        if self.pause_event is not None:
            self.pause_event.set()
        return self.snapshot()

    def finish(self) -> None:
        self.active = False
        self.paused = False

    def snapshot(self) -> dict[str, Any]:
        return {"active": self.active, "paused": self.paused, "cancelled": self.cancelled}


_batch_ctrl = _BatchController()


@router.get("/api/task/status")
def api_task_status() -> dict[str, Any]:
    return {**task_guard.snapshot(), "batch": _batch_ctrl.snapshot()}


@router.post("/api/task/cancel")
async def api_task_cancel(body: dict[str, Any] | None = None) -> dict[str, Any]:
    channel = str((body or {}).get("channel") or "").strip() or None
    snap = task_guard.cancel(channel=channel)
    if (channel is None or channel == "pipeline") and _batch_ctrl.active:
        _batch_ctrl.cancel()
    await broadcast_progress({"stage": "cancelling", "percent": 0.0, "message": "正在终止当前任务..."})
    return snap


@router.get("/api/batch/status")
def api_batch_status() -> dict[str, Any]:
    return _batch_ctrl.snapshot()


@router.post("/api/batch/pause")
async def api_batch_pause() -> dict[str, Any]:
    snap = _batch_ctrl.pause()
    await broadcast_progress({"stage": "batch_paused", "percent": 0.0, "message": "批量队列已暂停（当前节完成后生效）"})
    return snap


@router.post("/api/batch/resume")
async def api_batch_resume() -> dict[str, Any]:
    snap = _batch_ctrl.resume()
    await broadcast_progress({"stage": "batch", "percent": 0.0, "message": "批量队列已恢复运行"})
    return snap


@router.post("/api/batch/cancel")
async def api_batch_cancel() -> dict[str, Any]:
    snap = _batch_ctrl.cancel()
    task_guard.cancel(channel="pipeline")
    await broadcast_progress({"stage": "batch_cancelling", "percent": 0.0, "message": "正在中止批量队列..."})
    return snap


@router.post("/api/yanhe/batch-run")
async def yanhe_batch_run(req: YanheBatchRunRequest) -> dict[str, Any]:
    from yanhe_engine.pipeline.runner import run_phase0_pipeline

    cfg = ctx.config_mgr.load_global()
    tok = req.token.strip() or ctx.secret_store.get_yanhe_token()
    if not tok:
        raise HTTPException(status_code=400, detail="请先配置延河课堂登录凭证")
    ctx.secret_store.set_yanhe_token(tok)
    if _batch_ctrl.active or task_guard.is_channel_active("pipeline"):
        raise HTTPException(status_code=409, detail="已有转写任务或批量队列正在运行，请先等待完成或取消当前任务")
    loop = asyncio.get_running_loop()
    _batch_ctrl.start(loop)
    cancel_ev = task_guard.begin("batch")

    clean_ids = [s.strip() for s in req.session_ids if s and s.strip()]
    total = len(clean_ids)
    results: list[dict[str, Any]] = []
    failed_items: list[dict[str, str]] = []
    prefetch_q: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue(maxsize=1)
    active_idx_state = {"idx": 1}
    slot_avail = asyncio.Event()
    slot_avail.set()
    last_main_pct = {"v": 0.0}
    prefetch_dirs: dict[int, Path] = {}
    started_indices: set[int] = set()

    def _cleanup_unstarted_dir(sdir: Path) -> None:
        try:
            if not sdir.exists() or (sdir / "notes" / "notes.md").exists():
                return
            meta = load_json_or(sdir / "meta.json", {})
            if isinstance(meta, dict) and meta.get("status") in ("completed", "skipped_empty", "interrupted"):
                return
            shutil.rmtree(sdir, ignore_errors=True)
        except Exception:
            pass

    def make_progress_cb(b_pct: float, s_pct: float, i_idx: int, i_total: int, i_label: str):
        def on_progress(event: dict[str, Any]) -> None:
            inner_pct = float(event.get("percent", 0.0) or 0.0)
            inner_stage = str(event.get("stage", "batch"))
            inner_msg = str(event.get("message", "")).strip()
            if i_idx > active_idx_state["idx"]:
                # 后台预下载下一节时走独立 prefetch 通道，绝不覆盖当前正在计算节次的主进度条
                prefetch_event = {
                    "stage": "prefetch",
                    "prefetch_index": i_idx,
                    "prefetch_total": i_total,
                    "prefetch_label": i_label,
                    "prefetch_percent": round(min(100.0, max(0.0, inner_pct)), 1),
                    "prefetch_message": inner_msg or "后台预取中",
                }
                asyncio.run_coroutine_threadsafe(broadcast_progress(prefetch_event), loop)
                return
            mapped_pct = min(99.9, round(b_pct + (inner_pct / 100.0) * s_pct, 1))
            if mapped_pct < last_main_pct["v"]:
                mapped_pct = last_main_pct["v"]
            else:
                last_main_pct["v"] = mapped_pct
            if inner_stage in ("done", "error"):
                inner_stage = "batch"
            mapped_event = {
                **event,
                "stage": inner_stage,
                "percent": mapped_pct,
                "item_percent": round(inner_pct, 1),
                "item_index": i_idx,
                "item_total": i_total,
                "item_label": i_label,
                "message": f"[{i_idx}/{i_total} {i_label}] {inner_msg}" if inner_msg else f"[{i_idx}/{i_total}] {i_label}",
            }
            asyncio.run_coroutine_threadsafe(broadcast_progress(mapped_event), loop)

        return on_progress

    async def _prefetch_producer() -> None:
        try:
            for idx, sid in enumerate(clean_ids, start=1):
                # 严格限流：最多只提前下载下一堂课（idx <= 当前正在算 + 1）
                while idx > active_idx_state["idx"] + 1 and not _batch_ctrl.cancelled:
                    slot_avail.clear()
                    if idx > active_idx_state["idx"] + 1 and not _batch_ctrl.cancelled:
                        await slot_avail.wait()
                if _batch_ctrl.pause_event is not None:
                    await _batch_ctrl.pause_event.wait()
                if _batch_ctrl.cancelled:
                    break
                course_name = req.course_name
                label = f"课次_{sid}"
                try:
                    info = await asyncio.to_thread(inspect_yanhe_session, sid, tok)
                    if info.get("course_name"):
                        course_name = info["course_name"]
                    if info.get("title"):
                        label = info["title"]
                except Exception as exc:
                    if _is_auth_error(exc):
                        await prefetch_q.put(
                            {
                                "idx": idx,
                                "sid": sid,
                                "course_name": course_name,
                                "label": label,
                                "error": RuntimeError("延河课堂登录凭证已过期或无权限，请更新 Token"),
                            }
                        )
                        _batch_ctrl.cancel()
                        task_guard.cancel(channel="pipeline")
                        break
                label = normalize_session_label(label, fallback=f"课次_{sid}")
                base_pct = ((idx - 1) / max(1, total)) * 100.0
                span_pct = 100.0 / max(1, total)
                batch_progress = make_progress_cb(base_pct, span_pct, idx, total, label)
                sess_paths = ctx.store.session_paths(req.semester, course_name, label, create=False)
                existed_notes = (sess_paths.notes / "notes.md").exists()
                sess_paths.ensure_dirs()
                if not existed_notes:
                    prefetch_dirs[idx] = sess_paths.root
                    _write_session_status_meta(
                        sess_paths,
                        status="downloading",
                        course_name=course_name,
                        time_slot=label,
                        session_id=sid,
                    )
                task_guard.register_dir(sess_paths.root)
                try:
                    if (sess_paths.media / "vga.mp4").exists() or (sess_paths.media / "video.mp4").exists():
                        batch_progress({"stage": "fetch", "percent": 4.0, "message": "检测到本地已缓存视频，正在校验复用..."})
                    video_path = await asyncio.to_thread(
                        _call_fetch_media,
                        session_id=sid,
                        token=tok,
                        output_dir=sess_paths.media,
                        on_progress=batch_progress,
                        cancel_event=cancel_ev,
                    )
                    if _batch_ctrl.cancelled:
                        if not existed_notes and idx not in started_indices:
                            _cleanup_unstarted_dir(sess_paths.root)
                        break
                    await prefetch_q.put(
                        {
                            "idx": idx,
                            "sid": sid,
                            "course_name": course_name,
                            "label": label,
                            "sess_paths": sess_paths,
                            "video_path": video_path,
                            "batch_progress": batch_progress,
                            "base_pct": base_pct,
                            "error": None,
                        }
                    )
                except PipelineCancelledError:
                    if not existed_notes and idx not in started_indices:
                        _cleanup_unstarted_dir(sess_paths.root)
                    break
                except Exception as exc:
                    await prefetch_q.put(
                        {
                            "idx": idx,
                            "sid": sid,
                            "course_name": course_name,
                            "label": label,
                            "error": exc,
                        }
                    )
        except asyncio.CancelledError:
            pass
        finally:
            if _batch_ctrl.cancelled:
                while True:
                    try:
                        prefetch_q.put_nowait(None)
                        break
                    except asyncio.QueueFull:
                        try:
                            leftover = prefetch_q.get_nowait()
                            prefetch_q.task_done()
                            if isinstance(leftover, dict) and leftover.get("sess_paths"):
                                _cleanup_unstarted_dir(leftover["sess_paths"].root)
                        except Exception:
                            break
            else:
                await prefetch_q.put(None)

    producer_task = asyncio.create_task(_prefetch_producer())
    try:
        while True:
            item = await prefetch_q.get()
            if item is None:
                prefetch_q.task_done()
                break
            if _batch_ctrl.pause_event is not None:
                await _batch_ctrl.pause_event.wait()
            if _batch_ctrl.cancelled:
                prefetch_q.task_done()
                break
            idx = item["idx"]
            active_idx_state["idx"] = idx
            started_indices.add(idx)
            slot_avail.set()
            sid = item["sid"]
            course_name = item["course_name"]
            label = item["label"]
            try:
                if item.get("error") is not None:
                    raise item["error"]
                start_pct = max(
                    last_main_pct["v"],
                    min(99.9, round(item["base_pct"] + (5.0 / 100.0) * (100.0 / max(1, total)), 1)),
                )
                last_main_pct["v"] = start_pct
                await broadcast_progress(
                    {
                        "stage": "batch",
                        "percent": start_pct,
                        "item_percent": 5.0,
                        "item_index": idx,
                        "item_total": total,
                        "item_label": label,
                        "message": f"批量队列 ({idx}/{total})：正在处理 {course_name} · {label}",
                    }
                )
                sess_paths = item["sess_paths"]
                metrics = await asyncio.to_thread(
                    _call_run_pipeline,
                    run_phase0_pipeline,
                    video_path=item["video_path"],
                    session_paths=sess_paths,
                    cfg=cfg,
                    llm_api_key=ctx.secret_store.get_llm_api_key(),
                    asr_api_key=ctx.secret_store.get_asr_api_key(),
                    time_slot=label,
                    extract_slides=req.extract_slides,
                    transcribe_asr=req.transcribe_asr,
                    ai_proofread=req.ai_proofread,
                    generate_notes=req.generate_notes,
                    force_run=req.force_run,
                    session_id=sid,
                    start_percent=12.0,
                    on_progress=item["batch_progress"],
                    cancel_event=cancel_ev,
                )
                results.append({"session_id": sid, "session_dir": str(sess_paths.root), "metrics": asdict(metrics)})
                done_msg = (
                    f"[{idx}/{total} {label}] 检测到空课，已标记并跳过"
                    if getattr(metrics, "skipped_empty", False)
                    else f"[{idx}/{total} {label}] 已完成并实时归档"
                )
                await broadcast_progress(
                    {
                        "stage": "batch",
                        "percent": round((idx / max(1, total)) * 99.9, 1),
                        "item_percent": 100.0,
                        "item_index": idx,
                        "item_total": total,
                        "item_label": label,
                        "item_completed": True,
                        "completed_session_id": sid,
                        "message": done_msg,
                    }
                )
            except PipelineCancelledError:
                break
            except Exception as exc:
                reason = _summarize_error_reason(exc)
                failed_items.append({"session_id": sid, "title": label, "reason": reason})
                await broadcast_progress(
                    {
                        "stage": "batch_skip",
                        "percent": round((idx / max(1, total)) * 100.0, 1),
                        "message": f"已跳过第 {idx}/{total} 节（{label}）：{reason}",
                    }
                )
            finally:
                active_idx_state["idx"] = idx + 1
                slot_avail.set()
                prefetch_q.task_done()
    finally:
        slot_avail.set()
        if not producer_task.done():
            producer_task.cancel()
            try:
                await producer_task
            except asyncio.CancelledError:
                pass
        was_cancelled = _batch_ctrl.cancelled
        if was_cancelled:
            for p_idx, p_dir in list(prefetch_dirs.items()):
                if p_idx not in started_indices:
                    _cleanup_unstarted_dir(p_dir)
        _batch_ctrl.finish()
        task_guard.finish()

    total_usage: dict[str, Any] = {
        "calls": 0,
        "input_tokens": 0,
        "output_tokens": 0,
        "total_tokens": 0,
        "estimated_cost_rmb": 0.0,
        "model": "",
    }
    for item_res in results:
        u = (item_res.get("metrics") or {}).get("api_usage") or {}
        if u:
            total_usage["calls"] += int(u.get("calls", 0) or 0)
            total_usage["input_tokens"] += int(u.get("input_tokens", 0) or 0)
            total_usage["output_tokens"] += int(u.get("output_tokens", 0) or 0)
            total_usage["total_tokens"] += int(u.get("total_tokens", 0) or 0)
            total_usage["estimated_cost_rmb"] = round(
                float(total_usage["estimated_cost_rmb"]) + float(u.get("estimated_cost_rmb", 0.0) or 0.0), 5
            )
            if not total_usage["model"] and u.get("model"):
                total_usage["model"] = str(u["model"])

    cost_suffix = (
        f"（AI 消耗 {total_usage['total_tokens']} Token · 约 ¥{total_usage['estimated_cost_rmb']:.3f}）"
        if total_usage["calls"] > 0
        else ""
    )
    if was_cancelled:
        summary_msg = f"批量队列已取消：已完成 {len(results)}/{total} 节{cost_suffix}"
    elif failed_items:
        summary_msg = f"批量队列结束：成功 {len(results)} 节，跳过 {len(failed_items)} 节{cost_suffix}"
    else:
        summary_msg = f"批量队列全部完成：共 {len(results)} 节{cost_suffix}"
    await broadcast_progress({"stage": "done", "percent": 100.0, "message": summary_msg, "api_usage": total_usage})

    return {
        "status": "cancelled" if was_cancelled else "completed",
        "count": len(results),
        "results": results,
        "total": total,
        "failed_count": len(failed_items),
        "failed": failed_items,
        "api_usage": total_usage,
    }


@router.post("/api/pipeline/run-local")
async def run_local_pipeline(req: RunDemoRequest) -> dict[str, Any]:
    from yanhe_engine.pipeline.runner import run_phase0_pipeline

    cfg = ctx.config_mgr.load_global()
    raw_video = Path(req.video_path)
    normalized_label = normalize_session_label(req.session_label, fallback=raw_video.stem or "本地课次")
    sess_paths = ctx.store.session_paths(req.semester, req.course_name, normalized_label)
    if task_guard.is_channel_active("pipeline"):
        raise HTTPException(status_code=409, detail="当前已有转写任务正在运行，请等待完成或先终止")
    cancel_ev = task_guard.begin("local", sess_paths.root)
    loop = asyncio.get_running_loop()

    def on_progress(event: dict[str, Any]) -> None:
        asyncio.run_coroutine_threadsafe(broadcast_progress(event), loop)

    _write_session_status_meta(sess_paths, status="processing", course_name=req.course_name, time_slot=normalized_label)
    try:
        metrics = await asyncio.to_thread(
            _call_run_pipeline,
            run_phase0_pipeline,
            video_path=raw_video,
            session_paths=sess_paths,
            cfg=cfg,
            existing_transcript_json=Path(req.transcript_json) if req.transcript_json else None,
            existing_slides_file=Path(req.slides_file) if req.slides_file else None,
            llm_api_key=ctx.secret_store.get_llm_api_key(),
            asr_api_key=ctx.secret_store.get_asr_api_key(),
            time_slot=normalized_label,
            extract_slides=req.extract_slides,
            transcribe_asr=req.transcribe_asr,
            ai_proofread=req.ai_proofread,
            generate_notes=req.generate_notes,
            on_progress=on_progress,
            cancel_event=cancel_ev,
        )
        return {
            "status": "completed",
            "session_dir": str(sess_paths.root),
            "metrics": asdict(metrics),
        }
    except PipelineCancelledError:
        _write_session_status_meta(sess_paths, status="interrupted", course_name=req.course_name, time_slot=normalized_label)
        await broadcast_progress({"stage": "cancelled", "percent": 0.0, "message": f"已终止「{normalized_label}」，当前进度已保留，可在档案库继续处理"})
        return {"status": "cancelled", "session_dir": str(sess_paths.root)}
    except Exception as exc:
        _write_session_status_meta(sess_paths, status="interrupted", course_name=req.course_name, time_slot=normalized_label)
        await broadcast_progress({"stage": "error", "percent": 0.0, "message": f"本地视频处理失败：{exc}"})
        raise HTTPException(status_code=500, detail=f"本地视频处理失败：{exc}") from exc
    finally:
        task_guard.finish(sess_paths.root)


@router.post("/api/session/resume")
async def resume_session_pipeline(body: dict[str, Any]) -> dict[str, Any]:
    from yanhe_engine.kernel.jsonio import load_json_or
    from yanhe_engine.pipeline.runner import run_phase0_pipeline

    target = Path(str(body.get("session_dir", ""))).resolve()
    root = ctx.store.root.resolve()
    if not target.is_relative_to(root) or not target.exists():
        raise HTTPException(status_code=403, detail="Access denied or session not found")

    force_run = bool(body.get("force_run", False))
    mode = str(body.get("mode", "full") or "full").strip().lower()
    if mode not in ("full", "notes_only"):
        mode = "full"

    sess_paths = SessionPaths(
        root=target,
        media=target / "media",
        slides=target / "slides",
        transcript=target / "transcript",
        notes=target / "notes",
        cache=target / "cache",
        meta_file=target / "meta.json",
    )
    meta_dict = load_json_or(sess_paths.meta_file, {})
    smeta_dict = load_json_or(sess_paths.media / "session_meta.json", {})
    saved_sid = str(
        (meta_dict.get("session_id") if isinstance(meta_dict, dict) else "")
        or (smeta_dict.get("session_id") if isinstance(smeta_dict, dict) else "")
        or ""
    ).strip()

    cfg = ctx.config_mgr.load_global()
    if task_guard.is_channel_active("pipeline"):
        raise HTTPException(status_code=409, detail="当前已有转写任务正在运行，请等待完成或先终止")
    cancel_ev = task_guard.begin("resume", target)
    loop = asyncio.get_running_loop()

    def on_progress(event: dict[str, Any]) -> None:
        asyncio.run_coroutine_threadsafe(broadcast_progress(event), loop)

    from yanhe_engine.plugins.yanhe_bridge import _is_valid_cached_video

    cand_video = next((p for p in sess_paths.media.glob("*.mp4")), None) if sess_paths.media.exists() else None
    video_file = cand_video if (cand_video is not None and _is_valid_cached_video(cand_video)) else None
    try:
        if mode == "notes_only":
            if not (sess_paths.slides / "slides_index.json").exists() or not (sess_paths.transcript / "transcript_cleaned.json").exists():
                raise HTTPException(status_code=400, detail="缺少幻灯片或逐字稿产物，无法仅重做笔记，请选择「重跑完整流程」")
            video_file = cand_video or (sess_paths.media / "vga.mp4")
            extract_slides = False
            transcribe_asr = False
            ai_proofread = False
            generate_notes = True
        else:
            extract_slides = True
            transcribe_asr = True
            ai_proofread = True
            generate_notes = True
            removed_cache: list[str] = []
            if force_run:
                # 强制识别时清理旧的断点缓存，确保完整重抽重听
                for old_f in (
                    sess_paths.cache / "stage_cache.json",
                    sess_paths.cache / "slides_ckpt.json",
                    sess_paths.transcript / "asr_raw.json",
                    sess_paths.transcript / "transcript_cleaned.json",
                    sess_paths.transcript / "asr_dropped.json",
                ):
                    try:
                        if old_f.exists():
                            old_f.unlink(missing_ok=True)
                            removed_cache.append(old_f.name)
                    except Exception as exc:
                        print(f"[resume] failed to remove {old_f}: {exc}", flush=True)
            print(
                f"[resume] target={target.name} mode={mode} force_run={force_run} removed_cache={removed_cache}",
                flush=True,
            )
            if not video_file:
                if not saved_sid:
                    raise HTTPException(status_code=400, detail="该课次未保留原视频且无延河课次编号，请从总览页重新导入视频")
                tok = ctx.secret_store.get_yanhe_token()
                if not tok:
                    raise HTTPException(status_code=400, detail="该课次需重新拉流，请先配置延河课堂登录凭证")
                await broadcast_progress({"stage": "fetch", "percent": 1.0, "message": f"正在重新拉取延河课次 ({saved_sid})..."})
                video_file = await asyncio.to_thread(
                    _call_fetch_media,
                    session_id=saved_sid,
                    token=tok,
                    output_dir=sess_paths.media,
                    on_progress=on_progress,
                    cancel_event=cancel_ev,
                )

        metrics = await asyncio.to_thread(
            _call_run_pipeline,
            run_phase0_pipeline,
            video_path=video_file,
            session_paths=sess_paths,
            cfg=cfg,
            existing_transcript_json=None,
            llm_api_key=ctx.secret_store.get_llm_api_key(),
            asr_api_key=ctx.secret_store.get_asr_api_key(),
            time_slot=target.name,
            extract_slides=extract_slides,
            transcribe_asr=transcribe_asr,
            ai_proofread=ai_proofread,
            generate_notes=generate_notes,
            force_run=force_run,
            session_id=saved_sid,
            on_progress=on_progress,
            cancel_event=cancel_ev,
        )
        return {
            "status": "completed",
            "session_dir": str(target),
            "metrics": asdict(metrics),
        }
    except PipelineCancelledError:
        _write_session_status_meta(
            sess_paths,
            status="interrupted",
            course_name=target.parent.name,
            time_slot=target.name,
            session_id=saved_sid,
        )
        await broadcast_progress({"stage": "cancelled", "percent": 0.0, "message": f"已终止「{target.name}」，当前进度已保留，可在档案库继续处理"})
        return {"status": "cancelled", "session_dir": str(target)}
    finally:
        task_guard.finish(target)


@router.post("/api/platform/detect")
def api_detect_platform(body: dict[str, Any]) -> dict[str, Any]:
    return detect_platform_url(str(body.get("input", "")))
