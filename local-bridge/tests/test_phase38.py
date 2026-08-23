"""Phase 38 · AI Assistant v1.3 专项安全测试。运行：cd local-bridge && pytest -q

覆盖：SSE 重连策略信号 / 超时保护 / token 丢失 / 取消 / Provider 错误安全映射 /
      密钥零泄露 / ApprovalStore 未被绕过 / Phase 31–37 定向回归。
全部 mock：未使用真实 API Key，未调用真实外部 LLM Provider。
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

STREAM_URL = "/assistant/chat/stream"
BASE_BODY = {"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat", "message": "hello"}


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("CCB_WORKSPACE", str(tmp_path / "ws"))
    from app.core.config import settings

    settings.__init__()

    import app.files_context as files_context
    import app.images as images

    monkeypatch.setattr(images, "_STORE", images.ImageStore(root=tmp_path / "img", ttl_seconds=1800))
    monkeypatch.setattr(
        files_context, "_STORE", files_context.FileContextStore(root=tmp_path / "fctx", ttl_seconds=1800)
    )
    from app.main import create_app

    return TestClient(create_app())


def parse_sse(text: str):
    events = []
    for block in text.split("\n\n"):
        block = block.strip()
        if not block:
            continue
        ev = None
        data = None
        for line in block.splitlines():
            if line.startswith("event: "):
                ev = line[7:]
            elif line.startswith("data: "):
                data = json.loads(line[6:])
        if ev is not None:
            events.append((ev, data))
    return events


def stream(client: TestClient, **over):
    body = dict(BASE_BODY)
    body.update(over)
    return client.post(STREAM_URL, json=body)


# ---------- 常量与协议 ----------

def test_timeout_and_reconnect_constants() -> None:
    from app.streaming import (
        IDLE_TIMEOUT_MS,
        MAX_AUTO_RECONNECTS,
        MAX_STREAM_MS,
        RECONNECT_BACKOFF_MS,
    )

    assert IDLE_TIMEOUT_MS == 30_000
    assert MAX_STREAM_MS == 120_000
    assert RECONNECT_BACKOFF_MS == (400, 800)
    assert MAX_AUTO_RECONNECTS == 1  # 首字节前失败：至多一次自动重连


def test_happy_path_tokens_then_finish(client: TestClient) -> None:
    res = stream(client)
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("text/event-stream")
    events = parse_sse(res.text)
    tokens = [d for e, d in events if e == "token"]
    assert tokens and all(t["type"] == "TOKEN" for t in tokens)
    assert events[-1][0] == "finish"
    finish = events[-1][1]
    assert finish["type"] == "FINISH"
    assert finish["tool_proposals"] == []  # 流式也不产生任何执行入口
    joined = "".join(t["text"] for t in tokens)
    assert finish["reply_chars"] == len(joined)
    assert "mock reply" in joined


# ---------- 重连策略 ----------

def test_failure_before_first_byte_allows_reconnect(client: TestClient) -> None:
    res = stream(client, fail="before_first_byte")
    events = parse_sse(res.text)
    assert all(e != "token" for e, _ in events), "首字节之前不得有任何 TOKEN"
    err = [d for e, d in events if e == "error"][0]
    assert err["code"] == "backend_unreachable"
    assert err["reconnect"] == "allowed"
    assert err["received"] is False


def test_failure_after_tokens_forbids_reconnect(client: TestClient) -> None:
    res = stream(client, fail="mid_stream")
    events = parse_sse(res.text)
    tokens = [d for e, d in events if e == "token"]
    assert tokens, "中途失败前必须已有 TOKEN"
    err = [d for e, d in events if e == "error"][0]
    assert err["reconnect"] == "forbidden", "token 已开始后禁止自动重发整个请求"
    assert err["received"] is True
    assert err["keep_chars"] == sum(len(t["text"]) for t in tokens), "已收到内容必须保留"


def test_silent_stream_yields_nothing_client_detects_loss(client: TestClient) -> None:
    res = stream(client, fail="silent")
    assert res.status_code == 200
    assert parse_sse(res.text) == []  # 无 TOKEN/TOOL_CALL/FINISH → 客户端映射 stream_incomplete


# ---------- 超时保护 ----------

def test_idle_timeout_keeps_content(client: TestClient) -> None:
    res = stream(client, fail="idle", debug_idle_ms=1, debug_sleep_ms=10)
    events = parse_sse(res.text)
    tokens = [d for e, d in events if e == "token"]
    assert tokens, "超时前应已发出 TOKEN"
    err = [d for e, d in events if e == "error"][0]
    assert err["code"] == "stream_timeout"
    assert err["message"] == "Streaming timed out."
    assert err["keep_chars"] == sum(len(t["text"]) for t in tokens)


def test_total_timeout(client: TestClient) -> None:
    res = stream(client, debug_max_ms=1, debug_sleep_ms=10)
    err = [d for e, d in parse_sse(res.text) if e == "error"][0]
    assert err["code"] == "stream_timeout"


# ---------- Provider 错误安全映射 ----------

@pytest.mark.parametrize(
    "status, code, message",
    [
        (401, "invalid_api_key", "Invalid API key."),
        (429, "rate_limit", "Rate limit reached."),
        (503, "provider_unavailable", "Provider unavailable."),
    ],
)
def test_provider_error_mapping(client: TestClient, status: int, code: str, message: str) -> None:
    res = stream(client, debug_status=status)
    err = [d for e, d in parse_sse(res.text) if e == "error"][0]
    assert err["code"] == code
    assert err["message"] == message
    # 错误事件字段是封闭集合：没有 stack trace / 路径 / 原始响应的容身之处
    assert set(err.keys()) <= {"code", "message", "reconnect", "received", "keep_chars", "request_id"}


# ---------- 密钥与审批边界 ----------

def test_api_key_not_in_stream_or_audit(client: TestClient, tmp_path: Path) -> None:
    secret = "sk-live-P38SECRET777"
    res = stream(client, api_key=secret)
    assert res.status_code == 200
    assert secret not in res.text
    assert "Authorization" not in res.text
    audit = (tmp_path / "ws" / "logs" / "audit.jsonl").read_text(encoding="utf-8")
    assert secret not in audit


def test_stream_does_not_bypass_approval_or_add_surface(client: TestClient) -> None:
    before = client.get("/approvals").json()
    res = stream(client)
    assert res.status_code == 200
    assert client.get("/approvals").json() == before  # 流式不产生审批、更不执行
    assert client.post("/shell", json={}).status_code == 404
    assert client.post("/execute", json={}).status_code == 404


def test_unapproved_attachment_rejected_before_streaming(client: TestClient) -> None:
    up = client.post(
        "/files/image/upload",
        json={
            "project": "demo-app",
            "filename": "a.png",
            "data_base64": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        },
    )
    image_id = up.json()["image_id"]
    res = client.post(STREAM_URL, json=dict(BASE_BODY, attached_image_ids=[image_id]))
    # 验证在流开始之前完成：普通 JSON 受控错误，而不是 SSE
    assert res.status_code == 409
    assert res.json()["error"] == "image_not_approved"
    assert not res.headers["content-type"].startswith("text/event-stream")


# ---------- 取消与回归 ----------

def test_client_abort_is_audited_as_cancelled(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Stop / 刷新 / 断网 → 服务端取消分支审计 stream_cancelled（不重发、不回收）。

    TestClient 无法把「客户端提前断开」传播进 StreamingResponse（会等迭代完毕，
    永远落入 ok 分支）。这里直接驱动端点返回的 SSE 异步生成器并 aclose()——
    与真实断开走同一 finally 取消路径，完全确定性、跨平台一致。
    """
    monkeypatch.setenv("CCB_WORKSPACE", str(tmp_path / "ws"))
    from app.core.config import settings

    settings.__init__()
    import anyio
    import app.files_context as files_context
    import app.llm_health as llm_health
    from app.assistant_routes import StreamChatRequest, assistant_chat_stream

    monkeypatch.setattr(
        files_context, "_STORE", files_context.FileContextStore(root=tmp_path / "fctx", ttl_seconds=1800)
    )
    monkeypatch.setattr(llm_health, "_STORE", llm_health.ProviderHealthTracker())

    req = StreamChatRequest(**dict(BASE_BODY, debug_sleep_ms=50))
    agen = assistant_chat_stream(req).body_iterator

    async def consume_then_abort() -> None:
        first = await agen.__anext__()
        assert str(first).startswith("event:"), "首个 chunk 应为 SSE 事件"
        await agen.aclose()  # 客户端断开 → GeneratorExit → finally 取消分支

    anyio.run(consume_then_abort)
    audit = (tmp_path / "ws" / "logs" / "audit.jsonl").read_text(encoding="utf-8")
    assert "stream_cancelled" in audit


def test_continue_mode_streams_without_user_message(client: TestClient) -> None:
    res = stream(client, provider="anthropic", model="claude-sonnet-4-5", message="", mode="continue")
    joined = "".join(d["text"] for e, d in parse_sse(res.text) if e == "token")
    assert "continuation" in joined


def test_phase31_to_37_regression(client: TestClient) -> None:
    assert client.get("/health").status_code == 200
    assert client.get("/assistant/presets").status_code == 200
    assert client.get("/assistant/providers").status_code == 200
    assert client.get("/files/image/status").status_code == 200
    assert client.get("/files/context/status").status_code == 200
    res = client.post("/assistant/chat", json=BASE_BODY)  # 非流式契约不变
    assert res.status_code == 200
    assert res.json()["tool_proposals"] == []
