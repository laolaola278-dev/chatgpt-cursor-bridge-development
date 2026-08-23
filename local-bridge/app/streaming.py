"""SSE Streaming 运行时（Phase 38 · Task 5–9）。

确定性本地模拟：把 mock gateway 的回复按 TOKEN 事件分块吐出，绝不发起真实调用。

重连策略（与扩展约定，两侧同参数）：
- 首字节之前失败      → error 事件携带 reconnect="allowed"；客户端**至多自动重连一次**
                        （退避表 400ms → 800ms，上限 1 次，因此实际只发生 400ms 那次）
- TOKEN/TOOL_CALL/FINISH 已开始后失败 → reconnect="forbidden"；保留已收到内容，
  等待用户手动 Retry / Continue —— 避免重复调用 Provider / 重复计费 / 重复回复 / 重复 Tool Proposal

超时保护：idle 30s · total 120s（常量；测试可注入更小值）。
Token 丢失检测：流结束时未发出任何 TOKEN/TOOL_CALL/FINISH → stream_incomplete。
所有错误只使用固定安全词表：不含 stack trace / 路径 / Provider 原始响应 / 密钥。
"""
from __future__ import annotations

import asyncio
import json
import time
from typing import Any, AsyncIterator, Callable

IDLE_TIMEOUT_MS = 30_000
MAX_STREAM_MS = 120_000
RECONNECT_BACKOFF_MS = (400, 800)
MAX_AUTO_RECONNECTS = 1
CHUNK_SIZE = 16

SAFE_ERRORS = {
    "stream_timeout": "Streaming timed out.",
    "stream_incomplete": "Streaming ended unexpectedly. Please retry.",
    "stream_cancelled": "Streaming stopped.",
    "invalid_api_key": "Invalid API key.",
    "rate_limit": "Rate limit reached.",
    "provider_unavailable": "Provider unavailable.",
    "backend_unreachable": "Backend unreachable.",
}


def sse(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def error_event(code: str, *, received: bool, keep_chars: int = 0, request_id: str | None = None) -> str:
    data: dict[str, Any] = {
        "code": code,
        "message": SAFE_ERRORS.get(code, SAFE_ERRORS["backend_unreachable"]),
        "reconnect": "forbidden" if received else "allowed",
        "received": received,
        "keep_chars": keep_chars,
    }
    if request_id:
        data["request_id"] = request_id  # Phase 42：事件与请求关联
    return sse("error", data)


def _map_status(status: int | None) -> str:
    if status in (401, 403):
        return "invalid_api_key"
    if status == 429:
        return "rate_limit"
    if status is not None and 500 <= status <= 599:
        return "provider_unavailable"
    return "backend_unreachable"


async def stream_chat(
    reply: str,
    *,
    fail: str | None = None,          # 模拟故障注入：before_first_byte | mid_stream | silent | idle
    debug_status: int | None = None,  # 模拟 Provider 状态码：401 / 429 / 5xx
    idle_ms: int = IDLE_TIMEOUT_MS,
    max_ms: int = MAX_STREAM_MS,
    sleep_s: float = 0.0,
    now: Callable[[], float] = time.monotonic,
    cancelled: Callable[[], bool] = lambda: False,
    request_id: str | None = None,
) -> AsyncIterator[str]:
    started = now()
    last = started
    emitted = False  # 是否已发出 TOKEN/TOOL_CALL/FINISH
    keep = 0

    def _rid() -> dict[str, Any]:
        return {"request_id": request_id} if request_id else {}

    # 首字节之前失败：客户端可自动重连（至多一次）
    if fail == "before_first_byte" or debug_status:
        code = _map_status(debug_status) if debug_status else "backend_unreachable"
        yield error_event(code, received=False, request_id=request_id)
        return

    if fail == "silent":
        # 模拟连接悄然断开：一个事件都没有 → 客户端 token 丢失检测映射为 stream_incomplete
        return

    chunks = [reply[i : i + CHUNK_SIZE] for i in range(0, len(reply), CHUNK_SIZE)] or [""]
    half = max(1, len(chunks) // 2)

    for idx, chunk in enumerate(chunks):
        if cancelled():
            yield error_event("stream_cancelled", received=emitted, keep_chars=keep, request_id=request_id)
            return
        if fail == "idle" and idx == 1:
            last = now() - idle_ms / 1000.0 - 1  # 模拟时钟越过 idle 阈值
        if now() - last > idle_ms / 1000.0 or now() - started > max_ms / 1000.0:
            yield error_event("stream_timeout", received=emitted, keep_chars=keep, request_id=request_id)
            return
        if fail == "mid_stream" and idx == half:
            # token 已开始后失败：禁止自动重发整个请求
            yield error_event("provider_unavailable", received=True, keep_chars=keep, request_id=request_id)
            return
        yield sse("token", {"type": "TOKEN", "index": idx, "text": chunk, **_rid()})
        emitted = True
        keep += len(chunk)
        last = now()
        if sleep_s:
            await asyncio.sleep(sleep_s)

    yield sse("finish", {"type": "FINISH", "reply_chars": keep, "tool_proposals": [], **_rid()})
