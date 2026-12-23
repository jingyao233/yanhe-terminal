"""FastAPI + WebSocket sidecar server entry point for Yanhe Study Studio."""

from __future__ import annotations

import json

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from yanhe_engine.kernel.jsonio import JsonReadError
from yanhe_engine.kernel.progress import register_ws_client, unregister_ws_client
from yanhe_engine.kernel.runtime import ctx
from yanhe_engine.routers.courses import router as courses_router
from yanhe_engine.routers.exam_prep import router as exam_prep_router
from yanhe_engine.routers.pipeline import router as pipeline_router
from yanhe_engine.routers.qbank import router as qbank_router
from yanhe_engine.routers.schedule import router as schedule_router
from yanhe_engine.routers.system import router as system_router

store = ctx.store
config_mgr = ctx.config_mgr
secret_store = ctx.secret_store
schedule_store = ctx.schedule_store
study_store = ctx.study_store
plugin_registry = ctx.plugin_registry

app = FastAPI(title="Yanhe Study Studio Engine", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(system_router)
app.include_router(courses_router)
app.include_router(exam_prep_router)
app.include_router(qbank_router)
app.include_router(pipeline_router)
app.include_router(schedule_router)


@app.exception_handler(JsonReadError)
async def _json_read_error_handler(_request: Request, exc: JsonReadError) -> JSONResponse:
    """Surface unreadable JSON files as a readable Chinese message instead of a bare 500."""
    return JSONResponse(status_code=500, content={"detail": exc.message})


@app.websocket("/ws/progress")
async def ws_progress(websocket: WebSocket) -> None:
    await websocket.accept()
    latest = register_ws_client(websocket)
    if latest is not None:
        try:
            await websocket.send_text(json.dumps(latest, ensure_ascii=False))
        except Exception:
            pass
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        unregister_ws_client(websocket)
