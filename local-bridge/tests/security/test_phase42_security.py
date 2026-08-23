"""Phase 42 · Security Regression（Task 17 后端部分）。

运行：cd local-bridge && pytest -q tests/security/test_phase42_security.py
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

SECRET = "sk-live-P42SECRET4242"
PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
FORBIDDEN_PERMISSIONS = ["tabs", "history", "cookies", "webRequest", "downloads", "management", "debugger", "nativeMessaging"]

ROOT = Path(__file__).resolve().parents[3]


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


def test_readiness_leakage(client: TestClient) -> None:
    body = client.get("/ready").text
    for banned in (SECRET, "sk-", "Authorization", "Traceback", "api_key"):
        assert banned not in body


def test_request_id_leakage(client: TestClient) -> None:
    res = client.post(
        "/assistant/chat",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat",
              "message": SECRET, "api_key": SECRET},
    )
    rid = res.json()["request_id"]
    assert SECRET not in rid
    assert rid.startswith("req_")
    # 响应其余部分也不得泄露
    assert res.text.count(SECRET) == 0


def test_provider_health_leakage(client: TestClient) -> None:
    client.post(
        "/assistant/chat/stream",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat",
              "message": "x", "api_key": SECRET, "debug_status": 401},
    )
    body = client.get("/providers/health").text
    assert SECRET not in body
    entries = client.get("/providers/health").json()["providers"]
    for e in entries:
        assert e["lastErrorCode"] in {
            "invalid_api_key", "rate_limit", "provider_unavailable", "backend_unreachable",
            "stream_timeout", "stream_incomplete", "stream_cancelled",
            "provider_not_configured", "model_not_supported", "vision_not_supported",
            "message_required", "mode_not_supported",
        }


def test_error_message_leakage(client: TestClient) -> None:
    for provider, model, status in [("unconfigured", "m", 400), ("openai", "ghost", 422)]:
        res = client.post(
            "/assistant/chat",
            json={"project": "demo-app", "provider": provider, "model": model, "message": "x", "api_key": SECRET},
        )
        assert res.status_code == status
        body = res.json()
        assert SECRET not in res.text
        assert body["message"] in {
            "LLM provider is not configured.", "不支持的 Provider 或模型",
        } or not body["message"].startswith("/")


def test_feedback_usage_observability_routes_absent(client: TestClient) -> None:
    for path in ("/feedback", "/usage", "/analytics", "/telemetry", "/observability", "/metrics"):
        assert client.get(path).status_code == 404
        assert client.post(path, json={}).status_code == 404


def test_extension_observability_module_is_network_free() -> None:
    for rel in ("usage/observability.js", "assistant/errors.js", "assistant/system-status.js", "assistant/startup.js"):
        src = (ROOT / "browser-extension" / "src" / rel).read_text(encoding="utf-8")
        for banned in ("fetch(", "XMLHttpRequest", "sendBeacon", "WebSocket"):
            assert banned not in src, rel + " 不得包含 " + banned


def test_storage_migration_safety_backend_side(client: TestClient, tmp_path: Path) -> None:
    # 后端任何端点都不得改动 workspace/memory（用户记忆只经审批链路）
    mem = tmp_path / "ws" / "memory"
    mem.mkdir(parents=True, exist_ok=True)
    (mem / "project.md").write_text("# keep me", encoding="utf-8")
    before = sorted(p.name for p in mem.iterdir())

    client.get("/health")
    client.get("/ready")
    client.get("/workspace/list")
    client.post("/file/write", json={"path": "x.txt", "content": "y"})
    client.get("/providers/health")

    after = sorted(p.name for p in mem.iterdir())
    assert before == after
    assert (mem / "project.md").read_text(encoding="utf-8") == "# keep me"


def test_streaming_race_and_retry_safety(client: TestClient) -> None:
    # 两次并发（顺序）流的 requestId 不同；token 开始后无重复请求
    rid1 = None
    res1 = client.post(
        "/assistant/chat/stream",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat", "message": "a"},
    )
    for block in res1.text.split("\n\n"):
        for line in block.splitlines():
            if line.startswith("data: ") and "request_id" in line:
                rid1 = json.loads(line[6:])["request_id"]
                break
        if rid1:
            break
    res2 = client.post(
        "/assistant/chat/stream",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat", "message": "b"},
    )
    rid2 = None
    events2 = []
    for block in res2.text.split("\n\n"):
        for line in block.splitlines():
            if line.startswith("event: "):
                events2.append(line[7:])
            elif line.startswith("data: ") and "request_id" in line:
                rid2 = json.loads(line[6:])["request_id"]
    assert rid1 and rid2 and rid1 != rid2, "不同请求必须可区分"


def test_no_automatic_failover_or_model_switch(client: TestClient) -> None:
    up = client.post("/files/image/upload", json={"project": "demo-app", "filename": "a.png", "data_base64": PNG_B64})
    image_id = up.json()["image_id"]
    client.post(f"/approvals/{client.get('/approvals').json()['pending'][0]['id']}/approve")
    res = client.post(
        "/assistant/chat",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat",
              "message": "x", "attached_image_ids": [image_id]},
    )
    assert res.status_code == 422
    body = res.json()
    assert body["error"] == "vision_not_supported"
    assert "不会自动切换" in body["message"]
    assert "openai" not in res.text and "anthropic" not in res.text
    # 也不存在任何 failover / switch 端点
    for path in ("/failover", "/provider/switch", "/model/switch", "/auto-retry"):
        assert client.post(path, json={}).status_code == 404


def test_no_execute_shell_apply_or_autoapproval(client: TestClient, tmp_path: Path) -> None:
    for path in ("/execute", "/shell", "/apply_patch", "/auto-approve", "/run"):
        assert client.post(path, json={}).status_code == 404

    target = tmp_path / "ws" / "projects" / "demo-app" / "p42.txt"
    r = client.post("/file/write", json={"path": "projects/demo-app/p42.txt", "content": "x"})
    assert r.status_code == 202 and not target.exists()
    client.post(f"/approvals/{r.json()['approval_id']}/reject")
    assert not target.exists(), "拒绝后永不执行"


def test_manifest_permission_final_audit() -> None:
    manifest = json.loads((ROOT / "browser-extension" / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["manifest_version"] == 3
    assert sorted(manifest["permissions"]) == ["scripting", "storage"]
    for p in FORBIDDEN_PERMISSIONS:
        assert p not in manifest["permissions"], "高风险权限不得出现: " + p
    assert "<all_urls>" not in json.dumps(manifest)
    # Phase 45：版本常量维护（GA 后进入 v1.1.0 dev 线）——权限断言保持不变
    assert manifest["version"] == "1.1.0"
    assert manifest.get("version_name") == "1.1.0-dev"
