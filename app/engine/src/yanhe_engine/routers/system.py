"""System, health, config, auth, plugin, diagnostics, backup, and global search routes."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from yanhe_engine.hardware.gpu import probe_hardware
from yanhe_engine.kernel.config import AppConfig
from yanhe_engine.kernel.diagnostics import (
    check_token_status,
    create_library_backup,
    run_network_diagnostics,
)
from yanhe_engine.kernel.media_tools import (
    build_knowledge_graph,
    get_search_presets,
    global_transcript_search,
)
from yanhe_engine.kernel.progress import get_progress_snapshot
from yanhe_engine.kernel.runtime import ctx
from yanhe_engine.kernel.updater import check_source_update, run_source_update_pipeline

router = APIRouter()


class PluginToggleRequest(BaseModel):
    enabled: bool


@router.get("/api/progress")
def get_progress() -> dict[str, Any]:
    return get_progress_snapshot()


@router.get("/api/health")
def health() -> dict[str, Any]:
    cfg = ctx.config_mgr.load_global()
    hw = probe_hardware(prefer_gpu=cfg.hardware.prefer_gpu, policy=cfg.hardware.device_policy)
    return {
        "status": "ok",
        "download_root": str(ctx.store.root),
        "hardware": hw.to_dict(),
        "disk_usage": ctx.store.disk_usage_bytes(),
    }


@router.post("/api/storage/root")
def update_storage_root(body: dict[str, str]) -> dict[str, Any]:
    root = ctx.switch_storage_root(body.get("storage_root", ""))
    return {"status": "updated", "download_root": str(root)}


@router.get("/api/config")
def get_config() -> dict[str, Any]:
    return ctx.config_mgr.load_global().model_dump()


@router.put("/api/config")
def update_config(cfg: AppConfig) -> dict[str, Any]:
    ctx.config_mgr.save_global(cfg)
    return {"status": "saved", "config": cfg.model_dump()}


@router.get("/api/plugins")
def list_plugins() -> list[dict[str, Any]]:
    return [p.model_dump() for p in ctx.plugin_registry.list_plugins()]


@router.post("/api/plugins/{plugin_id}/toggle")
def toggle_plugin(plugin_id: str, body: PluginToggleRequest) -> dict[str, Any]:
    plugins = {p.id: p for p in ctx.plugin_registry.list_plugins()}
    if plugin_id not in plugins:
        raise HTTPException(status_code=404, detail=f"未找到模块：{plugin_id}")
    if not plugins[plugin_id].optional and not body.enabled:
        raise HTTPException(status_code=400, detail=f"核心基础模块「{plugins[plugin_id].name}」不可停用")
    updated = ctx.plugin_registry.set_enabled(plugin_id, body.enabled)
    return updated.model_dump()


@router.get("/api/auth/yanhe")
def get_saved_yanhe_token() -> dict[str, Any]:
    tok = ctx.secret_store.get_yanhe_token()
    return {"has_token": bool(tok), "token": tok}


@router.post("/api/auth/yanhe")
def save_yanhe_token(body: dict[str, str]) -> dict[str, Any]:
    tok = str(body.get("token", "")).strip()
    ctx.secret_store.set_yanhe_token(tok)
    return {"status": "saved", "has_token": bool(tok)}


@router.get("/api/auth/model")
def get_saved_model_auth() -> dict[str, Any]:
    key = ctx.secret_store.get_llm_api_key()
    return {"has_api_key": bool(key), "masked": f"{key[:6]}...{key[-4:]}" if len(key) > 10 else ("已配置" if key else "")}


@router.post("/api/auth/model")
def save_model_auth(body: dict[str, str]) -> dict[str, Any]:
    key = str(body.get("api_key", "")).strip()
    ctx.secret_store.set_llm_api_key(key)
    return {"status": "saved", "has_api_key": bool(key)}


@router.get("/api/auth/asr")
def get_saved_asr_auth() -> dict[str, Any]:
    key = ctx.secret_store.get_asr_api_key()
    return {"has_api_key": bool(key), "masked": f"{key[:6]}...{key[-4:]}" if len(key) > 10 else ("已配置" if key else "")}


@router.post("/api/auth/asr")
def save_asr_auth(body: dict[str, str]) -> dict[str, Any]:
    key = str(body.get("api_key", "")).strip()
    ctx.secret_store.set_asr_api_key(key)
    return {"status": "saved", "has_api_key": bool(key)}


@router.get("/api/auth/yanhe/status")
def get_yanhe_token_status() -> dict[str, Any]:
    return check_token_status(ctx.secret_store.get_yanhe_token())


@router.get("/api/system/diagnostics")
def api_network_diagnostics() -> dict[str, Any]:
    return run_network_diagnostics()


@router.post("/api/storage/backup")
def api_storage_backup(body: dict[str, Any] | None = None) -> dict[str, Any]:
    include_media = bool((body or {}).get("include_media", False))
    return create_library_backup(ctx.store.root, include_media=include_media)


@router.get("/api/search/global")
def api_global_search(q: str = Query("")) -> dict[str, Any]:
    return {"hits": global_transcript_search(ctx.store.root, q)}


@router.get("/api/search/presets")
def api_search_presets() -> dict[str, Any]:
    return get_search_presets(ctx.store.root)


@router.get("/api/knowledge-graph")
def api_knowledge_graph() -> dict[str, Any]:
    return build_knowledge_graph(ctx.store.root)


@router.get("/api/system/update/check")
def api_check_source_update(
    repo: str = Query(""),
    branch: str = Query(""),
    mirror_prefix: str = Query(""),
) -> dict[str, Any]:
    cfg = ctx.config_mgr.load_global()
    return check_source_update(
        repo=repo or cfg.update.repo,
        branch=branch or cfg.update.branch or "main",
        mirror_prefix=mirror_prefix or cfg.update.mirror_prefix,
    )


@router.post("/api/system/update/apply")
async def api_apply_source_update(body: dict[str, Any] | None = None) -> dict[str, Any]:
    cfg = ctx.config_mgr.load_global()
    payload = body or {}
    try:
        return await run_source_update_pipeline(
            download_url=str(payload.get("download_url") or ""),
            repo=str(payload.get("repo") or cfg.update.repo),
            branch=str(payload.get("branch") or cfg.update.branch or "main"),
            mirror_prefix=str(payload.get("mirror_prefix") or cfg.update.mirror_prefix),
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
