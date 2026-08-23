"""Phase 45 · Security Regression（Task 11 后端）。

运行：cd local-bridge && pytest -q tests/security/test_phase45_security.py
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

PHASE45_MODULES = [
    "assistant/conversation-workspace.js",
    "assistant/advanced-search.js",
    "assistant/composer-undo.js",
    "assistant/prompt-library.js",
    "assistant/model-registry.js",
    "assistant/context-chips.js",
    "assistant/export-formats.js",
    "assistant/a11y-live.js",
    "usage/usage-dashboard.js",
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


def test_secret_rescan_including_phase45_modules() -> None:
    for base in (APP_DIR, EXT_SRC):
        for path in base.rglob("*"):
            if not path.is_file() or path.suffix not in {".py", ".js", ".json"}:
                continue
            text = path.read_text(encoding="utf-8", errors="ignore")
            for pat in SECRET_PATTERNS:
                assert not pat.search(text), f"疑似密钥 {pat.pattern!r} 出现于 {path}"


def test_no_absolute_paths_in_backend() -> None:
    for path in APP_DIR.rglob("*.py"):
        text = path.read_text(encoding="utf-8")
        for banned in ("/home/", "/Users/", "C:\\"):
            assert banned not in text, f"{path} 含 {banned}"


def test_phase45_modules_network_free() -> None:
    for rel in PHASE45_MODULES:
        src = (EXT_SRC / rel).read_text(encoding="utf-8")
        for banned in ("fetch(", "XMLHttpRequest", "sendBeacon", "WebSocket"):
            assert banned not in src, rel + " 含 " + banned


def test_usage_dashboard_is_read_only() -> None:
    src = (EXT_SRC / "usage" / "usage-dashboard.js").read_text(encoding="utf-8")
    assert "setItem" not in src
    assert "removeItem" not in src


def test_search_does_not_persist_queries() -> None:
    src = (EXT_SRC / "assistant" / "advanced-search.js").read_text(encoding="utf-8")
    assert "setItem" not in src, "搜索词不得写入任何存储（零内容分析）"


def test_no_telemetry_routes(client: TestClient) -> None:
    for path in ("/feedback", "/usage", "/analytics", "/telemetry", "/observability", "/metrics", "/search/log"):
        assert client.get(path).status_code == 404
        assert client.post(path, json={}).status_code == 404


def test_approval_surface_still_metadata_only(client: TestClient) -> None:
    secret = "P45_SECRET_CONTENT_DO_NOT_LEAK"
    up = client.post("/files/context/upload", json={"project": "demo-app", "filename": "s.md", "content": secret})
    aid = up.json()["approval_id"]
    for surface in (
        up.text,
        client.get("/approvals").text,
        client.post(f"/approvals/{aid}/approve").text,
        client.get("/audit/tail", params={"limit": 200}).text,
        client.get("/dashboard").text,
    ):
        assert secret not in surface


def test_manifest_permissions_frozen_and_dev_labeled() -> None:
    import json as _json

    manifest = _json.loads((ROOT / "browser-extension" / "manifest.json").read_text(encoding="utf-8"))
    assert sorted(manifest["permissions"]) == ["scripting", "storage"], "Phase 45 零扩权"
    assert manifest["version"] == "1.1.0" and manifest["version_name"] == "1.1.0-dev"
    assert "<all_urls>" not in _json.dumps(manifest)


def test_stream_and_error_surfaces_still_clean(client: TestClient) -> None:
    res = client.post(
        "/assistant/chat/stream",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat",
              "message": "x", "api_key": "sk-zz", "debug_status": 503},
    )
    assert "sk-zz" not in res.text
    assert "Traceback" not in res.text
    bad = client.post("/assistant/chat", content="{bad", headers={"Content-Type": "application/json"})
    assert bad.status_code in {400, 422} and "Traceback" not in bad.text


def test_memory_and_no_auto_write_preserved(client: TestClient, tmp_path: Path) -> None:
    mem = tmp_path / "ws" / "memory"
    before = sorted(p.read_bytes() for p in mem.iterdir())
    client.post("/assistant/chat", json={"project": "demo-app", "provider": "unconfigured", "model": "m", "message": "x"})
    client.get("/providers/health")
    client.get("/ready")
    after = sorted(p.read_bytes() for p in mem.iterdir())
    assert before == after
