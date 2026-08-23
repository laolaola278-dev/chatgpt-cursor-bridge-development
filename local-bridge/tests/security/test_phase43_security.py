"""Phase 43 · Security Regression（Task 8 后端）——Phase 42 边界复扫 + 新表面。

运行：cd local-bridge && pytest -q tests/security/test_phase43_security.py
"""
from __future__ import annotations

import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[3]
SECRET = "sk-live-P43SECRET9090"
RID_RE = re.compile(r"^req_[0-9a-f]{16}$")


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


def test_approvals_never_expose_file_content(client: TestClient) -> None:
    up = client.post(
        "/files/context/upload",
        json={"project": "demo-app", "filename": "s.md", "content": SECRET},
    )
    aid = up.json()["approval_id"]
    listing = client.get("/approvals").text
    assert SECRET not in listing, "审批列表只含元数据，绝不含文件内容"
    done = client.post(f"/approvals/{aid}/approve")
    assert SECRET not in done.text, "批准响应也不得回显内容"
    assert SECRET not in client.get("/audit/tail", params={"limit": 200}).text


def test_dashboard_html_no_secrets_or_paths(client: TestClient) -> None:
    html = client.get("/dashboard").text
    for banned in ("sk-", "Authorization", "Traceback", "/home/", "C:\\", "api_key"):
        assert banned not in html, "dashboard 不得含 " + banned


def test_route_surface_unchanged_and_minimal(client: TestClient) -> None:
    from fastapi.routing import APIRoute

    paths = {r.path for r in client.app.routes if isinstance(r, APIRoute)}
    # Phase 1 起冻结的审批门禁写表面（LEVEL_1 · 202 批准制，无自动执行）：
    # 属「API 表面冻结」集合成员，不参与执行类子串封禁扫描，且必须原样保留。
    frozen_write = {"/file/write", "/file/create", "/file/delete", "/patch/apply"}
    assert frozen_write <= paths, "审批门禁写表面必须保留"
    for banned in ("execute", "shell", "failover", "feedback", "usage", "telemetry",
                   "metrics", "analytics", "apply", "switch"):
        assert not any(banned in p for p in paths - frozen_write), "Phase 43 不得引入新表面: " + banned
    for required in ("/health", "/ready", "/dashboard", "/approvals",
                     "/providers/health", "/assistant/chat/stream", "/audit/tail"):
        assert required in paths, "既有受控表面必须保留: " + required


def test_error_surfaces_never_leak(client: TestClient) -> None:
    responses = [
        client.post("/assistant/chat", content="garbage", headers={"Content-Type": "application/json"}),
        client.post("/assistant/chat", json={"project": "demo-app", "provider": "unconfigured", "model": "m", "message": "x"}),
        client.post("/assistant/chat", json={"project": "demo-app", "provider": "openai", "model": "ghost", "message": "x", "api_key": SECRET}),
        client.get("/files/context/nope", params={"project": "demo-app"}),
        client.post("/approvals/apr_does_not_exist/approve"),
    ]
    for r in responses:
        assert "Traceback" not in r.text
        assert SECRET not in r.text
        assert "/home/" not in r.text and "C:\\" not in r.text


def test_request_id_never_sensitive(client: TestClient) -> None:
    body = client.post(
        "/assistant/chat",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat",
              "message": SECRET, "api_key": SECRET},
    ).json()
    rid = body["request_id"]
    assert RID_RE.match(rid)
    assert SECRET not in rid and SECRET not in json_dumps(body).replace(rid, "")


def json_dumps(obj) -> str:
    import json as _json

    return _json.dumps(obj)


def test_provider_health_and_audit_clean_after_ops(client: TestClient) -> None:
    client.post(
        "/assistant/chat/stream",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat",
              "message": "x", "api_key": SECRET, "debug_status": 429},
    )
    for surface in (
        client.get("/providers/health").text,
        client.get("/audit/tail", params={"limit": 200}).text,
        client.get("/ready").text,
        client.get("/health").text,
    ):
        assert SECRET not in surface
        assert "Authorization" not in surface


def test_memory_untouched_by_approval_flow(client: TestClient, tmp_path: Path) -> None:
    mem = tmp_path / "ws" / "memory"
    (mem / "decisions.md").write_text("# keep", encoding="utf-8")
    before = {p.name: p.read_text(encoding="utf-8") for p in mem.iterdir()}

    up = client.post("/files/context/upload", json={"project": "demo-app", "filename": "m.md", "content": "x"})
    client.post(f"/approvals/{up.json()['approval_id']}/approve")
    client.post("/file/write", json={"path": "projects/y.txt", "content": "y"})

    after = {p.name: p.read_text(encoding="utf-8") for p in mem.iterdir()}
    assert before == after, "审批流绝不触碰 memory（无 Memory auto-write）"


def test_release_pipeline_integrity() -> None:
    sh = (ROOT / "release" / "build-release.sh").read_text(encoding="utf-8")
    for guard in ("set -euo pipefail", "sk-", ".env", "*.map", "*test*",
                  "node --test tests/", "approval-state.js", "unzip -l", "MANIFEST"):
        assert guard in sh, "发布门禁缺失: " + guard
    assert "manifest.json|content/content.js|background/service-worker.js" in sh, "ZIP 白名单必须仍是 3 个运行时文件"


def test_no_permission_escalation_in_manifest() -> None:
    import json as _json

    manifest = _json.loads((ROOT / "browser-extension" / "manifest.json").read_text(encoding="utf-8"))
    assert sorted(manifest["permissions"]) == ["scripting", "storage"]
    for p in ("tabs", "history", "cookies", "webRequest", "downloads", "management", "debugger", "nativeMessaging"):
        assert p not in manifest["permissions"]
    assert "<all_urls>" not in _json.dumps(manifest)
