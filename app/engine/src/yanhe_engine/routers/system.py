"""System, health, config, auth, plugin, diagnostics, backup, and global search routes."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from yanhe_engine.hardware.gpu import clear_hardware_probe_cache, probe_hardware
from yanhe_engine.kernel import gpu_pack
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


class GpuInstallRequest(BaseModel):
    zip_path: str = ""


class AsrTestRequest(BaseModel):
    base_url: str = ""
    api_key: str = ""
    model: str = ""


@router.get("/api/progress")
def get_progress() -> dict[str, Any]:
    return get_progress_snapshot()


@router.get("/api/health")
def health() -> dict[str, Any]:
    cfg = ctx.config_mgr.load_global()
    hw = probe_hardware(
        prefer_gpu=cfg.hardware.prefer_gpu,
        policy=cfg.hardware.device_policy,
        cuda_pack_dir=gpu_pack.pack_dir(ctx.store.root),
    )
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


@router.get("/api/storage/junk-scan")
def api_scan_junk_files() -> dict[str, Any]:
    return ctx.store.scan_junk_files()


@router.post("/api/storage/junk-clean")
def api_clean_junk_files() -> dict[str, Any]:
    return ctx.store.clean_junk_files()


@router.get("/api/config")
def get_config() -> dict[str, Any]:
    cfg = ctx.config_mgr.load_global()
    payload = cfg.model_dump()
    # One-shot Chinese notice when a corrupted/BOM config file was auto-recovered.
    notice = ctx.config_mgr.pop_recovery_notice()
    if notice:
        payload["_warning"] = notice
    return payload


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


@router.get("/api/gpu/status")
def get_gpu_status() -> dict[str, Any]:
    """加速包状态：装没装、多大、当前语音识别会走显卡还是 CPU。"""
    state = gpu_pack.status(ctx.store.root)
    state["asr_device"] = "cuda" if state["installed"] else "cpu"
    return state


@router.post("/api/gpu/install")
def install_gpu_pack(req: GpuInstallRequest) -> dict[str, Any]:
    """安装加速包（zip 由桌面端下载好后把本地路径交给引擎，引擎只负责解压与校验）。"""
    from yanhe_engine.pipeline.asr_runner import clear_whisper_cache

    zip_path = Path(req.zip_path).expanduser()
    if not zip_path.is_file():
        raise HTTPException(status_code=400, detail=f"加速包文件不存在：{zip_path}")
    try:
        result = gpu_pack.install_from_zip(zip_path, ctx.store.root)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"安装加速包失败：{exc}") from exc
    clear_whisper_cache()
    clear_hardware_probe_cache()
    if zip_path.name == "yanhe-gpu-pack.zip":
        try:
            zip_path.unlink(missing_ok=True)
        except Exception:
            pass
    result["asr_device"] = "cuda" if result.get("status") == "installed" else "cpu"
    return result


@router.post("/api/gpu/uninstall")
def remove_gpu_pack() -> dict[str, Any]:
    """卸载加速包，语音识别立即回退到 CPU（缓存模型同步清空）。"""
    from yanhe_engine.pipeline.asr_runner import clear_whisper_cache

    result = gpu_pack.uninstall(ctx.store.root)
    clear_whisper_cache()
    clear_hardware_probe_cache()
    result["asr_device"] = "cpu"
    return result


@router.post("/api/asr/test")
def test_asr_connection(req: AsrTestRequest) -> dict[str, Any]:
    """用供应商的 /models 接口做一次最省钱的连通性体检（不消耗识别额度）。"""
    import time

    import httpx

    cfg = ctx.config_mgr.load_global()
    base = (req.base_url or cfg.asr.base_url or "").strip().rstrip("/")
    key = (req.api_key or ctx.secret_store.get_asr_api_key() or "").strip()
    if not base:
        raise HTTPException(status_code=400, detail="请先填写语音识别接口地址")
    if not key:
        raise HTTPException(status_code=400, detail="请先填写语音识别 API Key")

    started = time.perf_counter()
    try:
        resp = httpx.get(f"{base}/models", headers={"Authorization": f"Bearer {key}"}, timeout=15.0)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"连不上识别服务：{exc}") from exc
    latency_ms = round((time.perf_counter() - started) * 1000, 1)

    if resp.status_code == 401:
        raise HTTPException(status_code=400, detail="密钥无效（401）：请检查 API Key 是否填错或已失效")
    if resp.status_code == 403:
        raise HTTPException(status_code=400, detail="密钥无权限（403）：请确认账号已开通该模型")
    if resp.status_code >= 400:
        raise HTTPException(status_code=400, detail=f"识别服务返回异常（HTTP {resp.status_code}）")

    models: list[str] = []
    try:
        payload = resp.json()
        models = [str(item.get("id")) for item in payload.get("data", []) if isinstance(item, dict)]
    except Exception:
        pass
    return {
        "ok": True,
        "latency_ms": latency_ms,
        "base_url": base,
        "models": models[:20],
        "message": f"连接正常（{latency_ms:.0f} 毫秒）",
    }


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
