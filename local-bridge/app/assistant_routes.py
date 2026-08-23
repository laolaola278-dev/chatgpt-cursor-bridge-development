"""Phase 36/37 · AI Assistant 路由。

Phase 36：Temporary Image Context / 带 Vision 能力的 mock LLM Gateway / Prompt Presets。
Phase 37：Temporary File Context（多文件 · 独立审批）/ Continue generation / Chat v2。
所有写入仍经 ApprovalStore：没有自动执行、没有自动批准、没有自动附加。
"""
from __future__ import annotations

import base64
import re
import secrets
import time
from typing import Any

from fastapi import APIRouter, Query
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

from app.core.audit import AuditLogger
from app.core.config import settings
from app.core.permissions import LEVEL_0, LEVEL_1, ApprovalStore
from app.files_context import FileContextError, get_file_store
from app.images import ImageError, get_image_store
from app.errors import taxonomy_for
from app.llm_gateway import GatewayError, MockGateway
from app.llm_health import get_health_tracker
from app.streaming import IDLE_TIMEOUT_MS, MAX_STREAM_MS, stream_chat

router = APIRouter()

# Task 3（Phase 36）· Prompt Presets —— 只读；点击只填充 Composer，从不自动发送
PRESETS = [
    {"id": "explain", "label": "Explain", "template": "Explain the following code step by step:\n\n"},
    {"id": "summarize", "label": "Summarize", "template": "Summarize the following content in 5 bullet points:\n\n"},
    {"id": "rewrite", "label": "Rewrite", "template": "Rewrite the following text to be clearer and more concise. Keep the meaning unchanged:\n\n"},
    {"id": "translate", "label": "Translate", "template": "Translate the following content to English. Preserve code blocks as-is:\n\n"},
    {"id": "review-code", "label": "Review code", "template": "Review the following code for bugs, security issues and readability. Do not modify anything:\n\n"},
    {"id": "suggest-tests", "label": "Suggest tests", "template": "Suggest a test plan and test cases for the following code. Do not modify anything:\n\n"},
]

IMAGE_META_FIELDS = (
    "id", "project", "filename", "kind", "media_type",
    "size", "sha256", "status", "created_at", "expires_at",
)
FILE_META_FIELDS = ("id", "project", "filename", "ext", "size", "status", "created_at", "expires_at")


def get_approvals() -> ApprovalStore:
    return ApprovalStore(settings.permissions_dir / "approvals.json")


def get_audit() -> AuditLogger:
    return AuditLogger(settings.logs_dir)


def get_gateway() -> MockGateway:
    return MockGateway(get_image_store(), get_file_store())


def _err(code: str, message: str, status_code: int) -> JSONResponse:
    # Phase 42：稳定 error code + 用户友好分类码（taxonomy），文案仍为封闭安全词表
    return JSONResponse(
        status_code=status_code,
        content={"error": code, "message": message, "taxonomy": taxonomy_for(code)},
    )


def _pick(meta: dict[str, Any], fields: tuple[str, ...]) -> dict[str, Any]:
    """只回传必要字段：不含存储路径、不含内部异常。"""
    return {k: meta[k] for k in fields if k in meta}


# ---------------- Phase 36 · Image Context ----------------

class ImageUploadRequest(BaseModel):
    project: str = Field(..., min_length=1)
    filename: str = ""
    data_base64: str = Field(..., min_length=1)


@router.get("/files/image/status")
def image_status() -> dict[str, Any]:
    get_audit().record("image.status", LEVEL_0, "ok")
    return get_image_store().status()


@router.post("/files/image/upload")
def image_upload(req: ImageUploadRequest) -> Any:
    try:
        data = base64.b64decode(req.data_base64, validate=True)
    except (ValueError, TypeError):
        return _err("invalid_payload", "data_base64 不是合法 base64", 422)

    try:
        meta = get_image_store().register(req.project, req.filename, data)
    except ImageError as exc:
        get_audit().record("image.upload", LEVEL_1, "rejected", project=req.project, code=exc.code)
        return _err(exc.code, exc.message, exc.status_code)

    item = get_approvals().create("image.upload", {"image_id": meta["id"], "project": req.project})
    get_audit().record(
        "image.upload", LEVEL_1, "pending",
        approval_id=item["id"], image_id=meta["id"], project=req.project,
    )
    return JSONResponse(
        status_code=202,
        content={
            "status": "pending",
            "approval_id": item["id"],
            "image_id": meta["id"],
            "risk": item["risk"],
            "message": "图片已登记，等待人工批准；批准前不可读取、不可附加。",
        },
    )


@router.get("/files/image/{image_id}")
def image_get(image_id: str, project: str = Query(..., min_length=1)) -> Any:
    store = get_image_store()
    meta = store.get(image_id, project=project)
    if meta is None:
        return _err("image_not_found", "图片不存在、已过期或不属于该项目", 404)
    if meta["status"] != "active":
        get_audit().record("image.read", LEVEL_0, "blocked", image_id=image_id)
        return _err("image_not_approved", "图片尚未获得人工批准", 409)
    try:
        url = store.data_url(image_id, project=project)
    except ImageError as exc:
        return _err(exc.code, exc.message, exc.status_code)
    get_audit().record("image.read", LEVEL_0, "ok", image_id=image_id, project=project)
    return {**_pick(meta, IMAGE_META_FIELDS), "data_url": url}


@router.delete("/files/image/{image_id}")
def image_delete(image_id: str) -> dict[str, Any]:
    get_image_store().delete(image_id)
    get_audit().record("image.delete", LEVEL_1, "deleted", image_id=image_id)
    return {"status": "deleted", "image_id": image_id}


# ---------------- Phase 37 · File Context（多文件 · 独立审批） ----------------

class FileContextUploadRequest(BaseModel):
    project: str = Field(..., min_length=1)
    filename: str = Field(..., min_length=1)
    content: str = ""


@router.get("/files/context/status")
def file_context_status() -> dict[str, Any]:
    get_audit().record("filectx.status", LEVEL_0, "ok")
    return get_file_store().status()


@router.post("/files/context/upload")
def file_context_upload(req: FileContextUploadRequest) -> Any:
    try:
        meta = get_file_store().register(req.project, req.filename, req.content)
    except FileContextError as exc:
        get_audit().record("filectx.upload", LEVEL_1, "rejected", project=req.project, code=exc.code)
        return _err(exc.code, exc.message, exc.status_code)

    item = get_approvals().create("filectx.upload", {"file_id": meta["id"], "project": req.project})
    get_audit().record(
        "filectx.upload", LEVEL_1, "pending",
        approval_id=item["id"], file_id=meta["id"], project=req.project,
    )
    return JSONResponse(
        status_code=202,
        content={
            "status": "pending",
            "approval_id": item["id"],
            "file_id": meta["id"],
            "risk": item["risk"],
            "message": "文件已登记，等待人工批准；每个文件独立审批，互不影响。",
        },
    )


@router.get("/files/context/{file_id}")
def file_context_get(file_id: str, project: str = Query(..., min_length=1)) -> Any:
    """只读预览：仅已批准文件；关闭预览后前端自行释放状态。"""
    if file_id == "search":
        # 文件搜索是纯客户端行为：后端不存在搜索端点，关键词永不离开浏览器
        return _err("file_not_found", "搜索仅在客户端进行，后端无此端点", 404)
    store = get_file_store()
    meta = store.get(file_id, project=project)
    if meta is None:
        return _err("file_not_found", "文件不存在、已过期或不属于该项目", 404)
    try:
        content = store.read(file_id, project=project)
    except FileContextError as exc:
        get_audit().record("filectx.read", LEVEL_0, "blocked", file_id=file_id, code=exc.code)
        return _err(exc.code, exc.message, exc.status_code)
    get_audit().record("filectx.read", LEVEL_0, "ok", file_id=file_id, project=project)
    return {**_pick(meta, FILE_META_FIELDS), "content": content, "read_only": True}


@router.delete("/files/context/{file_id}")
def file_context_delete(file_id: str) -> Any:
    """删除仍走 ApprovalStore → Human Approval → Delete；批准后立即不可读。"""
    store = get_file_store()
    # 删除入口只需存在性校验（项目绑定在 payload 里随审批走），不参与项目匹配
    meta = store._read_meta(file_id)  # noqa: SLF001
    if meta is None or meta.get("status") == "deleted":
        return _err("file_not_found", "文件不存在或已删除", 404)
    item = get_approvals().create(
        "filectx.delete", {"file_id": file_id, "project": meta.get("project", "")}
    )
    get_audit().record("filectx.delete", LEVEL_1, "pending", approval_id=item["id"], file_id=file_id)
    return JSONResponse(
        status_code=202,
        content={
            "status": "pending",
            "approval_id": item["id"],
            "file_id": file_id,
            "message": "删除请求已登记，等待人工批准；批准前文件保持原状态。",
        },
    )


# ---------------- Chat v2 / Providers / Presets ----------------

class ChatRequest(BaseModel):
    project: str = Field(..., min_length=1)
    provider: str = Field(..., min_length=1)
    model: str = Field(..., min_length=1)
    message: str = ""
    attached_image_ids: list[str] = Field(default_factory=list)
    attached_file_ids: list[str] = Field(default_factory=list)
    mode: str = "new"                    # new | continue
    continue_of_chars: int | None = None
    api_key: str | None = None           # 瞬时值：只进网关，不进响应/日志/审计


@router.get("/assistant/providers")
def assistant_providers() -> dict[str, Any]:
    return get_gateway().describe()


@router.get("/assistant/presets")
def assistant_presets() -> dict[str, Any]:
    return {
        "presets": PRESETS,
        "behavior": "fill-composer-only：只填充输入框，从不自动发送、从不自动请求 LLM、从不触发 Tool",
    }


@router.post("/assistant/chat")
def assistant_chat(req: ChatRequest) -> Any:
    gateway = get_gateway()
    t0 = time.perf_counter()
    try:
        result = gateway.chat(
            project=req.project,
            provider=req.provider,
            model=req.model,
            message=req.message,
            attached_image_ids=req.attached_image_ids,
            attached_file_ids=req.attached_file_ids,
            mode=req.mode,
            continue_of_chars=req.continue_of_chars,
            api_key=req.api_key,
        )
    except GatewayError as exc:
        get_audit().record(
            "assistant.chat", LEVEL_0, "error",
            provider=req.provider, model=req.model, code=exc.code,
        )
        get_health_tracker().record(req.provider, req.model, ok=False, error_code=exc.code)
        return _err(exc.code, exc.message, exc.status_code)
    get_audit().record(
        "assistant.chat", LEVEL_0, "ok",
        provider=req.provider, model=req.model, mode=req.mode,
        images=len(req.attached_image_ids), files=len(req.attached_file_ids),
    )
    get_health_tracker().record(
        req.provider, req.model, ok=True, latency_ms=int((time.perf_counter() - t0) * 1000)
    )
    return result


# ---------------- Phase 38 · SSE Streaming ----------------

class StreamChatRequest(ChatRequest):
    # 确定性故障模拟开关：仅供测试演练重连/超时/丢失策略，生产客户端不发送
    fail: str | None = None            # before_first_byte | mid_stream | silent | idle
    debug_status: int | None = None    # 401 / 429 / 5xx
    debug_idle_ms: int | None = None
    debug_max_ms: int | None = None
    debug_sleep_ms: int | None = None


@router.post("/assistant/chat/stream")
def assistant_chat_stream(req: StreamChatRequest) -> Any:
    """SSE 流式端点。验证与普通 /assistant/chat 完全同路（不绕过 Gateway / 审批校验）。

    事件：token（TOKEN 分块）→ finish（FINISH）；异常时以单个 error 事件收尾。
    客户端中途断开 → 审计记 stream_cancelled，已发出内容不回收。
    """
    gateway = get_gateway()
    try:
        result = gateway.chat(
            project=req.project,
            provider=req.provider,
            model=req.model,
            message=req.message,
            attached_image_ids=req.attached_image_ids,
            attached_file_ids=req.attached_file_ids,
            mode=req.mode,
            continue_of_chars=req.continue_of_chars,
            api_key=req.api_key,
        )
    except GatewayError as exc:
        get_audit().record(
            "assistant.chat.stream", LEVEL_0, "error",
            provider=req.provider, model=req.model, code=exc.code,
        )
        get_health_tracker().record(req.provider, req.model, ok=False, error_code=exc.code)
        return _err(exc.code, exc.message, exc.status_code)

    audit = get_audit()
    meta = {"provider": req.provider, "model": req.model, "mode": req.mode}

    t0 = time.perf_counter()
    # Phase 42 · requestId：随机 hex，不含任何内容；UI 只接受当前 active requestId 的事件
    rid = "req_" + secrets.token_hex(8)

    async def event_source():
        completed = False
        recorded_start = False
        try:
            async for chunk in stream_chat(
                result["reply"],
                fail=req.fail,
                debug_status=req.debug_status,
                idle_ms=req.debug_idle_ms or IDLE_TIMEOUT_MS,
                max_ms=req.debug_max_ms or MAX_STREAM_MS,
                sleep_s=(req.debug_sleep_ms or 0) / 1000.0,
                request_id=rid,
            ):
                if not recorded_start:
                    # 首个事件是 token 才算建立成功；error 事件走失败路径
                    if chunk.startswith("event: token"):
                        get_health_tracker().record(
                            req.provider, req.model, ok=True,
                            latency_ms=int((time.perf_counter() - t0) * 1000),
                        )
                        recorded_start = True
                    elif chunk.startswith("event: error"):
                        # Phase 43：错误码从事件 data 的封闭词表解析，不再硬编码兜底
                        m = re.search(r'"code": "([a-z_]+)"', chunk)
                        get_health_tracker().record(
                            req.provider, req.model, ok=False,
                            error_code=m.group(1) if m else "backend_unreachable",
                        )
                        recorded_start = True
                elif '"code": "stream_timeout"' in chunk:
                    get_health_tracker().record(req.provider, req.model, ok=False, error_code="stream_timeout")
                yield chunk
            completed = True
        finally:
            if completed:
                audit.record("assistant.chat.stream", LEVEL_0, "ok", **meta)
            else:
                # 客户端中止（Stop / 刷新 / 断网）：只记录，不重发、不重试
                audit.record("assistant.chat.stream", LEVEL_0, "stream_cancelled", **meta)

    return StreamingResponse(
        event_source(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )


# ---------------- Phase 41 · Provider Health ----------------

@router.get("/providers/health")
def providers_health() -> dict[str, Any]:
    """Provider 健康元数据（只读）。

    字段封闭：status / 时间戳 / 连续失败数 / 延迟 / 安全错误码。
    不含 API Key / Authorization / 原始 Provider 响应 / 内部路径 / 任何内容。
    """
    get_audit().record("providers.health", LEVEL_0, "ok")
    return {"providers": get_health_tracker().snapshot()}
