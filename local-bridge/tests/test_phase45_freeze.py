"""Phase 45 · v1.0.0 GA Freeze Regression（后端）。

v1.0.0 是不可破坏的稳定基线：本文件验证 Phase 45 之后 API 表面、审批语义、
协议形状与 GA 完全一致。后端代码在 Phase 45 **零改动**，此套件即冻结证明。
运行：cd local-bridge && pytest -q tests/test_phase45_freeze.py
"""
from __future__ import annotations

import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]

EXPECTED_PATHS = {
    "/", "/dashboard", "/health", "/ready",
    "/workspace/list", "/project/tree", "/file/read",
    "/file/write", "/file/create", "/file/delete", "/patch/apply",
    "/approvals", "/approvals/{approval_id}/approve", "/approvals/{approval_id}/reject",
    "/audit/tail",
    "/files/image/status", "/files/image/upload", "/files/image/{image_id}",
    "/files/context/status", "/files/context/upload", "/files/context/{file_id}",
    "/assistant/providers", "/assistant/presets", "/assistant/chat", "/assistant/chat/stream",
    "/providers/health",
}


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


def test_api_surface_frozen_at_ga(client: TestClient) -> None:
    from fastapi.routing import APIRoute

    paths = {r.path for r in client.app.routes if isinstance(r, APIRoute)}
    assert paths == EXPECTED_PATHS, "Phase 45 不得新增/移除任何后端端点"


def test_approval_semantics_unchanged(client: TestClient, tmp_path: Path) -> None:
    r = client.post("/file/write", json={"path": "projects/demo-app/ga.txt", "content": "frozen"})
    assert r.status_code == 202
    aid = r.json()["approval_id"]
    target = tmp_path / "ws" / "projects" / "demo-app" / "ga.txt"
    assert not target.exists(), "批准前零写盘"
    assert client.post(f"/approvals/{aid}/approve").json()["status"] == "executed"
    assert target.read_text(encoding="utf-8") == "frozen"
    assert client.post(f"/approvals/{aid}/approve").status_code == 409, "恰好一次"


def test_reject_is_permanent_and_safe(client: TestClient, tmp_path: Path) -> None:
    r = client.post("/file/write", json={"path": "projects/demo-app/no.txt", "content": "x"})
    aid = r.json()["approval_id"]
    assert client.post(f"/approvals/{aid}/reject").json()["status"] == "rejected"
    assert not (tmp_path / "ws" / "projects" / "demo-app" / "no.txt").exists()
    assert client.post(f"/approvals/{aid}/approve").status_code == 409


def test_protocol_shapes_frozen(client: TestClient) -> None:
    body = client.post(
        "/assistant/chat",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat", "message": "x"},
    ).json()
    assert re.fullmatch(r"req_[0-9a-f]{16}", body["request_id"])
    assert body["tool_proposals"] == []
    ready = client.get("/ready").json()
    assert set(ready["checks"].keys()) == {"configuration", "directories", "persistence", "providers"}
    health = client.get("/providers/health").json()
    assert set(health.keys()) == {"providers"}


def test_error_taxonomy_frozen_at_15_codes(client: TestClient) -> None:
    from app.errors import TAXONOMY, taxonomy_for

    values = {v[0] for v in TAXONOMY.values()} | {"UNKNOWN_ERROR"}
    assert len(values) == 15, "错误词表冻结在 15 码"
    assert taxonomy_for("provider_not_configured") == "PROVIDER_NOT_CONFIGURED"
    r = client.post(
        "/assistant/chat",
        json={"project": "demo-app", "provider": "unconfigured", "model": "m", "message": "x"},
    )
    assert r.status_code == 400 and r.json()["taxonomy"] == "PROVIDER_NOT_CONFIGURED"


def test_memory_untouched(client: TestClient, tmp_path: Path) -> None:
    mem = tmp_path / "ws" / "memory"
    before = sorted(p.read_bytes() for p in mem.iterdir())
    client.post("/file/write", json={"path": "projects/y.txt", "content": "y"})
    client.get("/dashboard")
    client.get("/audit/tail", params={"limit": 5})
    after = sorted(p.read_bytes() for p in mem.iterdir())
    assert before == after


def test_ga_freeze_and_dev_line_in_release_pipeline() -> None:
    sh = (ROOT / "release" / "build-release.sh").read_text(encoding="utf-8")
    assert "GA FREEZE" in sh, "发布脚本必须声明 GA 冻结"
    assert 'DEV_VERSION="1.1.0-beta.2"' in sh, "dev 线产物版本（Phase 46 推进至 beta.2）"
    assert "AI-Assistant-v1.0.0.zip" not in sh, "脚本不得引用/覆盖 v1.0.0 GA 产物"
    assert "AI-Assistant-extension.zip" not in sh, "dev 线不得覆盖 GA 时代的兼容命名产物"
    for guard in ("set -euo pipefail", "node --test tests/", "sk-", "unzip -l", "sha256"):
        assert guard in sh, "发布门禁缺失: " + guard


def test_dev_line_version_consistency() -> None:
    import json as _json

    manifest = _json.loads((ROOT / "browser-extension" / "manifest.json").read_text(encoding="utf-8"))
    pkg = _json.loads((ROOT / "browser-extension" / "package.json").read_text(encoding="utf-8"))
    assert manifest["version"] == "1.1.0"
    assert manifest["version_name"] == "1.1.0-dev", "GA 前 dev 线不得转正"
    assert pkg["version"] == "1.1.0-dev"
