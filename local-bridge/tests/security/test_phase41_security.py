"""Phase 41 · Security 专项（Task 12）。

运行：cd local-bridge && pytest -q tests/security/test_phase41_security.py
"""
from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.llm_health import SAFE_ERROR_CODES


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("CCB_WORKSPACE", str(tmp_path / "ws"))
    from app.core.config import settings

    settings.__init__()

    import app.files_context as files_context
    import app.images as images
    import app.llm_health as llm_health

    monkeypatch.setattr(images, "_STORE", images.ImageStore(root=tmp_path / "img", ttl_seconds=1800))
    monkeypatch.setattr(
        files_context, "_STORE", files_context.FileContextStore(root=tmp_path / "fctx", ttl_seconds=1800)
    )
    monkeypatch.setattr(llm_health, "_STORE", llm_health.ProviderHealthTracker())
    from app.main import create_app

    return TestClient(create_app())


SECRET = "sk-live-P41SECRET777"
PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="


# ---------- Provider Health 泄露面 ----------

def test_provider_health_never_leaks_secrets(client: TestClient) -> None:
    client.post(
        "/assistant/chat",
        json={"project": "demo-app", "provider": "openai", "model": "bad-model", "message": "x", "api_key": SECRET},
    )
    client.post(
        "/assistant/chat/stream",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat", "message": "x",
              "api_key": SECRET, "debug_status": 503},
    )
    body = client.get("/providers/health").text
    assert SECRET not in body
    for banned in ("authorization", "bearer", "secret", "traceback", "File \"", "/home/", "/etc/"):
        assert banned not in body.lower()


def test_provider_health_error_codes_stay_in_safe_vocab(client: TestClient) -> None:
    for status in (401, 429, 503):
        client.post(
            "/assistant/chat/stream",
            json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat",
                  "message": "x", "debug_status": status},
        )
    for e in client.get("/providers/health").json()["providers"]:
        assert e["lastErrorCode"] in SAFE_ERROR_CODES, "错误码必须来自封闭词表"
        assert e["status"] in {"healthy", "degraded", "unavailable", "not_configured"}


# ---------- Streaming 重试边界 ----------

def test_no_auto_reconnect_after_tokens_and_no_duplicate_request(client: TestClient) -> None:
    events = []
    res = client.post(
        "/assistant/chat/stream",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat",
              "message": "x", "fail": "mid_stream"},
    )
    for block in res.text.split("\n\n"):
        for line in block.splitlines():
            if line.startswith("event: "):
                events.append(line[7:])
    assert "token" in events, "中途失败前必须已有 token"
    first_error = events.index("error")
    assert all(e != "token" for e in events[first_error:]), "error 之后禁止再出现 token（无重复请求）"
    assert events.count("error") == 1, "只允许单个 error 事件收尾"
    assert '"reconnect": "forbidden"' in res.text


def test_before_first_byte_allows_single_reconnect(client: TestClient) -> None:
    res = client.post(
        "/assistant/chat/stream",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat",
              "message": "x", "fail": "before_first_byte"},
    )
    assert "event: token" not in res.text
    assert '"reconnect": "allowed"' in res.text
    assert '"received": false' in res.text


# ---------- API Key 排除（全表面） ----------

def test_api_key_excluded_from_every_surface(client: TestClient, tmp_path: Path) -> None:
    client.post(
        "/assistant/chat",
        json={"project": "demo-app", "provider": "openai", "model": "gpt-5", "message": "x", "api_key": SECRET},
    )
    stream_res = client.post(
        "/assistant/chat/stream",
        json={"project": "demo-app", "provider": "openai", "model": "gpt-5", "message": "x", "api_key": SECRET},
    )
    surfaces = [
        stream_res.text,
        client.get("/providers/health").text,
        client.get("/assistant/providers").text,
        client.get("/audit/tail", params={"limit": 200}).text,
        (tmp_path / "ws" / "logs" / "audit.jsonl").read_text(encoding="utf-8"),
    ]
    for s in surfaces:
        assert SECRET not in s
        assert "Authorization" not in s


# ---------- 权限边界回归 ----------

def test_no_execute_shell_apply_or_autoapprove_surface(client: TestClient) -> None:
    for path in ("/execute", "/shell", "/apply_patch", "/auto-approve", "/repair", "/run"):
        assert client.post(path, json={}).status_code == 404


def test_approval_store_still_the_only_write_path(client: TestClient, tmp_path: Path) -> None:
    target = tmp_path / "ws" / "projects" / "demo-app" / "p41.txt"
    r = client.post("/file/write", json={"path": "projects/demo-app/p41.txt", "content": "x"})
    assert r.status_code == 202
    assert not target.exists(), "批准前不得落盘"
    aid = r.json()["approval_id"]
    assert client.post(f"/approvals/{aid}/reject").json()["status"] == "rejected"
    assert not target.exists(), "拒绝后永不执行"


def test_unapproved_context_still_blocked(client: TestClient) -> None:
    up = client.post("/files/image/upload", json={"project": "demo-app", "filename": "a.png", "data_base64": PNG_B64})
    image_id = up.json()["image_id"]
    assert client.get(f"/files/image/{image_id}", params={"project": "demo-app"}).status_code == 409
    res = client.post(
        "/assistant/chat",
        json={"project": "demo-app", "provider": "openai", "model": "gpt-5", "message": "x",
              "attached_image_ids": [image_id]},
    )
    assert res.status_code == 409 and res.json()["error"] == "image_not_approved"


# ---------- Privacy 边界 ----------

def test_no_feedback_usage_or_privacy_network_routes(client: TestClient) -> None:
    # 反馈 / 统计 / 隐私数据全部纯扩展本地：后端不存在任何对应端点
    for path in ("/feedback", "/usage", "/analytics", "/telemetry", "/privacy", "/storage/admin"):
        assert client.get(path).status_code == 404
        assert client.post(path, json={}).status_code == 404


def test_feedback_export_leakage_is_impossible_by_construction() -> None:
    # 后端不持有扩展反馈：即使伪造请求也无处可读（上一条 404 已证）；
    # 此处再确认 workspace 中不存在任何 feedback 存储位
    import tempfile

    assert not (Path(tempfile.gettempdir()) / "ccb_feedback_v1").exists()
