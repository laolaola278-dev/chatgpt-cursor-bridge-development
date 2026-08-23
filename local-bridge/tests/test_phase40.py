"""Phase 40 · Open Beta 后端专项（功能 + 安全 + 本地性能预算）。

运行：cd local-bridge && pytest -q tests/test_phase40.py

性能用例只是**本地预算**（宽松阈值，CI 可复跑），绝不宣称生产 Provider 并发容量。
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]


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


# ---------- 功能：未配置 Provider 的受控 400 ----------

def test_unconfigured_provider_returns_http_400(client: TestClient) -> None:
    res = client.post(
        "/assistant/chat",
        json={"project": "demo-app", "provider": "unconfigured", "model": "m", "message": "hi"},
    )
    assert res.status_code == 400
    body = res.json()
    assert body["error"] == "provider_not_configured"
    assert body["message"] == "LLM provider is not configured."


def test_stream_unconfigured_provider_400_fast_and_not_sse(client: TestClient) -> None:
    t0 = time.perf_counter()
    res = client.post(
        "/assistant/chat/stream",
        json={"project": "demo-app", "provider": "unconfigured", "model": "m", "message": "hi"},
    )
    elapsed_ms = (time.perf_counter() - t0) * 1000
    assert res.status_code == 400
    assert not res.headers["content-type"].startswith("text/event-stream")
    assert elapsed_ms < 500, f"受控拒绝应快速返回，实际 {elapsed_ms:.0f}ms"


def test_no_feedback_or_usage_network_routes(client: TestClient) -> None:
    # 反馈与统计只存在于扩展本地：后端不存在任何收集端点
    for path in ("/feedback", "/usage", "/analytics", "/telemetry"):
        assert client.post(path, json={}).status_code == 404
        assert client.get(path).status_code == 404


# ---------- 安全 ----------

def test_api_key_not_in_error_responses_or_audit(client: TestClient, tmp_path: Path) -> None:
    secret = "sk-live-P40SECRET3131"
    res = client.post(
        "/assistant/chat",
        json={"project": "demo-app", "provider": "openai", "model": "no-such-model", "message": "x", "api_key": secret},
    )
    assert res.status_code == 422
    assert secret not in res.text
    audit = (tmp_path / "ws" / "logs" / "audit.jsonl").read_text(encoding="utf-8")
    assert secret not in audit


def test_provider_status_never_echoes_credentials(client: TestClient) -> None:
    client.post(
        "/assistant/chat",
        json={"project": "demo-app", "provider": "openai", "model": "gpt-5", "message": "x", "api_key": "sk-zz"},
    )
    body = client.get("/assistant/providers").text.lower()
    for banned in ("api_key", "apikey", "sk-", "authorization", "bearer", "secret"):
        assert banned not in body


def test_user_mode_surface_has_no_execution_entrypoints(client: TestClient) -> None:
    # API 表面审计（非全局字符串搜索）：不存在任何自动执行入口
    for path in ("/execute", "/shell", "/run", "/apply", "/auto-fix", "/auto-approve"):
        assert client.post(path, json={}).status_code == 404
    # 既有受控执行路径保持：批准仍是唯一写盘入口
    r = client.post("/file/write", json={"path": "p40.txt", "content": "x"})
    assert r.status_code == 202
    aid = r.json()["approval_id"]
    assert client.post(f"/approvals/{aid}/approve").json()["status"] == "executed"


def test_privacy_modules_are_network_free() -> None:
    # 真实文件内容断言：反馈 / 统计 / 首启模块里不存在任何网络调用原语
    ext = ROOT / "browser-extension" / "src"
    for rel in ("assistant/feedback.js", "usage/local-usage.js", "assistant/first-run.js", "assistant/diagnostics.js"):
        src = (ext / rel).read_text(encoding="utf-8")
        assert "fetch(" not in src, rel + " 不得发起网络请求"
        assert "XMLHttpRequest" not in src, rel
        assert "navigator.sendBeacon" not in src, rel


# ---------- Release 包 ----------

RELEASE_FILES = ["build-release.sh", "INSTALL.md", "CONFIG.md", "CHANGELOG.md", "USER_GUIDE.md"]


def test_release_package_files_exist() -> None:
    for name in RELEASE_FILES:
        p = ROOT / "release" / name
        assert p.exists(), "缺少 release/" + name
        assert p.stat().st_size > 100, name + " 内容异常"


def test_release_script_contains_security_audit() -> None:
    sh = (ROOT / "release" / "build-release.sh").read_text(encoding="utf-8")
    assert "set -euo pipefail" in sh
    for guard in ("sk-", ".env", "sourcemap", "tests", "manifest_version", "unzip -l"):
        assert guard in sh, "构建脚本缺少审计项: " + guard


def test_manifest_is_mv3_minimal_and_release_ready() -> None:
    manifest = json.loads((ROOT / "browser-extension" / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["manifest_version"] == 3
    assert sorted(manifest["permissions"]) == ["scripting", "storage"], "权限必须最小化"
    assert "<all_urls>" not in json.dumps(manifest)
    assert manifest["minimum_chrome_version"] == "114"
    # 版本钉住当前发布训练线（P46 beta.2：1.1.0）；跨训练线升级时随版本策略同步更新
    assert manifest["version"] == "1.1.0"
    hosts = json.dumps(manifest["host_permissions"])
    assert "chatgpt.com" in hosts and "127.0.0.1:8765" in hosts


# ---------- 本地性能预算（仅本地，不代表生产容量） ----------

def test_perf_health_p50_budget(client: TestClient) -> None:
    t0 = time.perf_counter()
    for _ in range(50):
        assert client.get("/health").status_code == 200
    total = time.perf_counter() - t0
    assert total < 5.0, f"50 次 health 应在 5s 内，实际 {total:.2f}s"


def test_perf_repeated_status_queries_budget(client: TestClient) -> None:
    t0 = time.perf_counter()
    for _ in range(100):
        client.get("/files/image/status")
        client.get("/files/context/status")
    total = time.perf_counter() - t0
    assert total < 8.0, f"200 次状态查询应在 8s 内，实际 {total:.2f}s"


def test_perf_100_approval_cycles_budget(client: TestClient) -> None:
    t0 = time.perf_counter()
    for i in range(100):
        r = client.post(
            "/files/context/upload",
            json={"project": "demo-app", "filename": f"perf{i}.md", "content": "x" * 512},
        )
        assert r.status_code == 202
        assert client.post(f"/approvals/{r.json()['approval_id']}/reject").status_code == 200
    total = time.perf_counter() - t0
    # 本地性能预算。实测基线：POSIX <10s；Windows 单测 24.8s / 全套负载峰值 32.1s
    # （TestClient + 逐次审批落盘的 FS 开销），win32 预算留足波动余量。
    budget = 45.0 if sys.platform == "win32" else 10.0
    assert total < budget, f"100 轮 upload+reject 应在 {budget}s 内，实际 {total:.2f}s"
    # 全部被拒：不应残留任何 pending
    assert client.get("/approvals").json()["pending"] == []


# ---------- Phase 31–39 定向回归 ----------

def test_phase31_to_39_regression(client: TestClient) -> None:
    assert client.get("/health").status_code == 200
    assert len(client.get("/assistant/presets").json()["presets"]) == 6
    assert {p["id"] for p in client.get("/assistant/providers").json()["providers"]} == {
        "openai", "anthropic", "deepseek",
    }
    assert client.get("/files/image/status").status_code == 200
    assert client.get("/files/context/status").status_code == 200
    assert client.get("/dashboard").status_code == 200
    assert client.get("/audit/tail", params={"limit": 5}).status_code == 200
    chat = client.post(
        "/assistant/chat",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat", "message": "hi"},
    )
    assert chat.status_code == 200 and chat.json()["tool_proposals"] == []
    stream = client.post(
        "/assistant/chat/stream",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat", "message": "hi"},
    )
    assert "event: finish" in stream.text
