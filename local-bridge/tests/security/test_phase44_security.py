"""Phase 44 · Final Security Regression（Task 8 后端）。

对全仓库做最终安全复扫：源码树 Secret / 绝对路径 / 网络原语 / 内容零采集 / 审批链路。
运行：cd local-bridge && pytest -q tests/security/test_phase44_security.py
"""
from __future__ import annotations

import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[3]
EXT_SRC = ROOT / "browser-extension" / "src"
APP_DIR = ROOT / "local-bridge" / "app"

SECRET_PATTERNS = [
    re.compile(r"sk-[A-Za-z0-9_-]{16,}"),
    re.compile(r"sk-ant-[A-Za-z0-9_-]{16,}"),
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    re.compile(r"""api[_-]?key\s*[:=]\s*["'][A-Za-z0-9_-]{16,}"""),
]

# 允许持有网络原语的唯一模块：background.js（Bridge 中继，架构既定）
NETWORK_ALLOWED = {"background.js"}

LOCAL_ONLY_MODULES = [
    "assistant/feedback.js", "assistant/recovery.js", "assistant/privacy.js",
    "assistant/migrate.js", "assistant/errors.js", "assistant/system-status.js",
    "assistant/startup.js", "assistant/approval-state.js", "assistant/first-run.js",
    "assistant/theme.js", "assistant/storage-admin.js", "assistant/organize.js",
    "assistant/search.js", "assistant/exporter.js", "assistant/codeblock.js",
    "assistant/palette.js", "assistant/a11y.js", "assistant/images.js",
    "usage/local-usage.js", "usage/observability.js",
]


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


def test_no_secrets_in_source_trees() -> None:
    """源码树（app/ 与扩展 src/）不得含任何真实形态的密钥/私钥（测试夹具除外）。"""
    for base in (APP_DIR, EXT_SRC):
        for path in base.rglob("*"):
            if not path.is_file() or path.suffix not in {".py", ".js", ".json", ".sh", ".md"}:
                continue
            text = path.read_text(encoding="utf-8", errors="ignore")
            for pat in SECRET_PATTERNS:
                assert not pat.search(text), f"疑似密钥 {pat.pattern!r} 出现于 {path}"


def test_no_absolute_user_paths_in_backend() -> None:
    for path in APP_DIR.rglob("*.py"):
        text = path.read_text(encoding="utf-8")
        assert "/home/" not in text, str(path)
        assert "C:\\" not in text, str(path)
        assert "/Users/" not in text, str(path)


def test_local_only_modules_have_zero_network_primitives() -> None:
    for rel in LOCAL_ONLY_MODULES:
        src = (EXT_SRC / rel).read_text(encoding="utf-8")
        for banned in ("fetch(", "XMLHttpRequest", "sendBeacon", "WebSocket", "navigator.sendBeacon"):
            assert banned not in src, rel + " 不得包含 " + banned


def test_network_primitives_only_in_background_relay() -> None:
    hits = []
    for path in EXT_SRC.rglob("*.js"):
        src = path.read_text(encoding="utf-8")
        if "fetch(" in src and path.name not in NETWORK_ALLOWED:
            hits.append(str(path))
    assert hits == [], "fetch 只允许存在于 background.js（Bridge 中继）: " + str(hits)


def test_no_telemetry_or_upload_routes(client: TestClient) -> None:
    for path in ("/feedback", "/usage", "/analytics", "/telemetry", "/observability",
                 "/metrics", "/report", "/upload-feedback", "/collect"):
        assert client.get(path).status_code == 404
        assert client.post(path, json={}).status_code == 404


def test_content_never_recorded_in_local_analytics_modules() -> None:
    for rel in ("usage/local-usage.js", "usage/observability.js", "assistant/feedback.js"):
        src = (EXT_SRC / rel).read_text(encoding="utf-8")
        for banned in ("recordContent", "recordPrompt", "recordResponse", "storeMessage", "capturePage"):
            assert banned not in src, rel + " 不得存在内容采集函数: " + banned


def test_approval_surface_metadata_only(client: TestClient) -> None:
    secret_content = "TOP_SECRET_P44_CONTENT_DO_NOT_LEAK"
    up = client.post(
        "/files/context/upload",
        json={"project": "demo-app", "filename": "s.md", "content": secret_content},
    )
    assert up.status_code == 202
    assert secret_content not in up.text
    assert secret_content not in client.get("/approvals").text
    aid = up.json()["approval_id"]
    assert secret_content not in client.post(f"/approvals/{aid}/approve").text
    assert secret_content not in client.get("/audit/tail", params={"limit": 200}).text
    assert secret_content not in client.get("/dashboard").text


def test_error_surfaces_across_all_post_endpoints(client: TestClient) -> None:
    endpoints = [
        "/file/write", "/file/create", "/file/delete", "/patch/apply",
        "/files/image/upload", "/files/context/upload",
        "/assistant/chat", "/assistant/chat/stream",
    ]
    for ep in endpoints:
        r = client.post(ep, content="not-json{{{", headers={"Content-Type": "application/json"})
        assert r.status_code in {400, 422}, ep
        assert "Traceback" not in r.text, ep
        assert "app/" not in r.text or "Traceback" not in r.text


def test_memory_and_workspace_integrity(client: TestClient, tmp_path: Path) -> None:
    mem = tmp_path / "ws" / "memory"
    before = sorted(p.read_bytes() for p in mem.iterdir())
    client.post("/file/write", json={"path": "projects/x.txt", "content": "x"})
    client.post("/assistant/chat", json={"project": "demo-app", "provider": "unconfigured", "model": "m", "message": "x"})
    client.get("/ready")
    after = sorted(p.read_bytes() for p in mem.iterdir())
    assert before == after, "memory 目录必须保持字节级不变（无 Memory auto-write）"


def test_provider_health_field_set_frozen(client: TestClient) -> None:
    client.post(
        "/assistant/chat/stream",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat",
              "message": "x", "debug_status": 503},
    )
    entries = client.get("/providers/health").json()["providers"]
    assert entries
    for e in entries:
        assert set(e.keys()) == {
            "provider", "model", "status", "lastSuccessAt", "lastFailureAt",
            "consecutiveFailures", "latencyMs", "lastErrorCode", "checkedAt",
        }, "健康字段集必须冻结，防止新增泄露面"
