"""Phase 44 · v1.0.0 Launch Audit（后端）。

全部为**发布前一致性审计**：不改动任何既有行为，只验证已稳定的 Phase 1–43 表面。
运行：cd local-bridge && pytest -q tests/test_phase44_launch.py
"""
from __future__ import annotations

import importlib
import json
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]
EXT = ROOT / "browser-extension"

APP_MODULES = [
    "app.main", "app.routes", "app.assistant_routes", "app.streaming",
    "app.llm_gateway", "app.llm_health", "app.errors", "app.images",
    "app.files_context", "app.services", "app.models", "app.dashboard",
    "app.core.config", "app.core.sandbox", "app.core.permissions", "app.core.audit",
]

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


# ---------- Task 1 · 版本与发布一致性 ----------

def test_version_consistency_across_manifest_package_and_build_script() -> None:
    # Phase 45 版本常量维护：GA（v1.0.0）已完成，进入 v1.1.0 dev 线。
    # 一致性不变量保持不变（三处版本一致 + GA 产物不受触碰），仅更新版本期望值。
    manifest = json.loads((EXT / "manifest.json").read_text(encoding="utf-8"))
    pkg = json.loads((EXT / "package.json").read_text(encoding="utf-8"))
    sh = (ROOT / "release" / "build-release.sh").read_text(encoding="utf-8")
    assert manifest["manifest_version"] == 3
    assert manifest["version"] == "1.1.0"
    assert manifest["version_name"] == "1.1.0-dev", "v1.1.0 GA 前 version_name 不得转正"
    assert pkg["version"] == "1.1.0-dev"
    assert 'DEV_VERSION="1.1.0-beta.3"' in sh  # Phase 46：dev 线推进至 beta.2（一致性不变量不变）
    assert 'ZIP_DEV="$DIST/AI-Assistant-v${DEV_VERSION}.zip"' in sh
    assert "AI-Assistant-v1.0.0.zip" not in sh, "dev 线脚本不得触碰 v1.0.0 GA 产物"


def test_release_bundle_covers_every_manifest_module() -> None:
    manifest = json.loads((EXT / "manifest.json").read_text(encoding="utf-8"))
    sh = (ROOT / "release" / "build-release.sh").read_text(encoding="utf-8")
    js_files = manifest["content_scripts"][0]["js"]
    sw = manifest["background"]["service_worker"]

    for rel in js_files + [sw]:
        assert (EXT / rel).exists(), "manifest 引用的文件必须存在: " + rel

    missing = [f for f in js_files if f not in sh]
    assert not missing, "发布打包列表遗漏模块（会导致 ZIP 静默缺文件）: " + str(missing)
    assert sw in sh, "service worker 必须被打包"


def test_release_script_guards_intact() -> None:
    sh = (ROOT / "release" / "build-release.sh").read_text(encoding="utf-8")
    for guard in (
        "set -euo pipefail",
        "node --check",                      # typecheck
        "node --test tests/",                # 测试门禁
        "sk-",                               # secret 扫描
        ".env*",                             # .env 排除
        "*.map",                             # sourcemap 排除
        "*test*",                            # 测试文件排除
        "manifest_version === 3",            # MV3 审计
        "forbidden",                         # 高风险权限审计
        "unzip -l",                          # ZIP 审计
        "sha256",                            # MANIFEST 校验和
        "DEV READY",                         # Phase 45：dev 线完成标记（RC 时代为 "RC READY"）
    ):
        assert guard in sh, "发布门禁缺失: " + guard


def test_release_docs_versions_aligned() -> None:
    install = (ROOT / "release" / "INSTALL.md").read_text(encoding="utf-8")
    guide = (ROOT / "release" / "USER_GUIDE.md").read_text(encoding="utf-8")
    changelog = (ROOT / "release" / "CHANGELOG.md").read_text(encoding="utf-8")
    assert "1.0.0" in install and "1.1.0" in install, "INSTALL 必须同时标注 GA 基线与 dev 线"
    assert "1.0.0" in guide
    assert changelog.lstrip().startswith("# Changelog")
    assert "Phase 45" in changelog, "CHANGELOG 必须含 Phase 45 条目"
    assert "v1.0.0" in changelog, "GA 历史不得被覆盖"


# ---------- 稳定表面冻结 ----------

def test_api_surface_frozen(client: TestClient) -> None:
    """Phase 44 不得新增/移除任何端点：API 表面必须与 Phase 43 完全一致。"""
    from fastapi.routing import APIRoute

    paths = {r.path for r in client.app.routes if isinstance(r, APIRoute)}
    assert paths == EXPECTED_PATHS


def test_all_app_modules_import_cleanly() -> None:
    for name in APP_MODULES:
        importlib.import_module(name)


def test_core_endpoints_stable(client: TestClient) -> None:
    assert client.get("/health").json()["status"] == "ok"
    ready = client.get("/ready")
    assert ready.status_code == 200 and ready.json()["status"] == "ready"
    assert set(ready.json()["checks"].keys()) == {"configuration", "directories", "persistence", "providers"}
    health = client.get("/providers/health")
    assert health.status_code == 200 and health.json() == {"providers": []}


# ---------- 错误词表两端一致性 ----------

def test_error_taxonomy_parity_between_backend_and_extension() -> None:
    py = (ROOT / "local-bridge" / "app" / "errors.py").read_text(encoding="utf-8")
    js = (EXT / "src" / "assistant" / "errors.js").read_text(encoding="utf-8")
    py_map = {m[0]: (m[1], m[2]) for m in re.findall(r'"([a-z_]+)": \("([A-Z_]+)", "([^"]+)"\)', py)}
    js_map = {m[0]: (m[1], m[2]) for m in re.findall(r"([a-z_]+): \[\"([A-Z_]+)\", \"([^\"]+)\"\]", js)}
    assert len(py_map) >= 14, "后端词表解析异常"
    assert len(js_map) >= 14, "扩展词表解析异常"
    for code, (tax, msg) in py_map.items():
        assert code in js_map, "扩展缺少错误码: " + code
        assert js_map[code] == (tax, msg), "词表不一致: " + code


# ---------- 审批链路不回归 ----------

def test_approval_chain_exactly_once_semantics_preserved(client: TestClient, tmp_path: Path) -> None:
    r = client.post("/file/write", json={"path": "projects/demo-app/p44.txt", "content": "launch"})
    assert r.status_code == 202
    aid = r.json()["approval_id"]
    target = tmp_path / "ws" / "projects" / "demo-app" / "p44.txt"
    assert not target.exists()
    assert client.post(f"/approvals/{aid}/approve").json()["status"] == "executed"
    assert target.read_text(encoding="utf-8") == "launch"
    assert client.post(f"/approvals/{aid}/approve").status_code == 409


def test_request_id_contract_preserved(client: TestClient) -> None:
    body = client.post(
        "/assistant/chat",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat", "message": "x"},
    ).json()
    assert re.fullmatch(r"req_[0-9a-f]{16}", body["request_id"])
    assert body["tool_proposals"] == []
