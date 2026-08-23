"""ChatGPT Cursor Bridge — Local Bridge Service.

Phase 1 MVP（8 条桥接 API + 沙箱 + 审计 + ApprovalStore）
+ Phase 36/37/38 Assistant 能力（Image / File Context · mock Gateway · SSE）
+ Web Preview（GET /dashboard，桥接自带，同源无 CORS）。

启动：uvicorn app.main:app --host 127.0.0.1 --port 8765
面板：http://127.0.0.1:8765/dashboard
"""
from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse

from app.assistant_routes import router as assistant_router
from app.core.config import settings
from app.dashboard import DASHBOARD_HTML
from app.routes import router

SERVICE_NAME = "chatgpt-cursor-bridge-local"
SERVICE_VERSION = "0.1.0"


def create_app() -> FastAPI:
    settings.ensure_layout()
    app = FastAPI(title=SERVICE_NAME, version=SERVICE_VERSION)

    # CORS 只放行本地来源与扩展来源，绝不开放 *
    app.add_middleware(
        CORSMiddleware,
        allow_origin_regex=r"(https?://(127\.0\.0\.1|localhost)(:\d+)?|chrome-extension://.+)",
        allow_methods=["GET", "POST", "DELETE"],
        allow_headers=["*"],
    )
    app.include_router(router)
    app.include_router(assistant_router)  # Phase 36/37/38

    @app.get("/", response_class=HTMLResponse)
    def index() -> str:
        return (
            '<!doctype html><meta charset="utf-8">'
            '<meta http-equiv="refresh" content="0; url=/dashboard">'
            "<title>ChatGPT Cursor Bridge</title>"
            '<p style="font-family:monospace">→ <a href="/dashboard">/dashboard</a></p>'
        )

    @app.get("/dashboard", response_class=HTMLResponse)
    def dashboard() -> str:
        """Web Preview：只读数据 + 唯一写入口（人工批准 / 拒绝）。"""
        return DASHBOARD_HTML

    return app


app = create_app()
