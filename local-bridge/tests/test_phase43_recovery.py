"""Phase 43 · Bridge Restart / Recovery Validation（后端）。

运行：cd local-bridge && pytest -q tests/test_phase43_recovery.py
模拟「Bridge 重启 = 新进程实例 + 同一 workspace 目录」；真实进程停启为 NOT EXECUTED。
"""
from __future__ import annotations

from pathlib import Path
import sys

import pytest
from fastapi.testclient import TestClient


def make_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    """构造一个「新进程」：全新 app 实例 + 全新内存态，workspace 目录保持。"""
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


def test_bridge_restart_state_persists(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    c1 = make_client(tmp_path, monkeypatch)
    up = c1.post("/files/context/upload", json={"project": "demo-app", "filename": "persist.md", "content": "# survives"})
    assert up.status_code == 202
    fid = up.json()["file_id"]
    assert c1.post(f"/approvals/{up.json()['approval_id']}/approve").json()["status"] == "executed"

    # 再留一个 pending，验证审批存储跨重启持久
    up2 = c1.post("/files/context/upload", json={"project": "demo-app", "filename": "pending.md", "content": "p"})
    aid2 = up2.json()["approval_id"]

    # —— Bridge「重启」：新实例，同一 workspace ——
    c2 = make_client(tmp_path, monkeypatch)
    assert c2.get("/health").json()["status"] == "ok"
    kept = c2.get(f"/files/context/{fid}", params={"project": "demo-app"})
    assert kept.status_code == 200, "重启后已批准文件必须仍可读"
    assert kept.json()["content"] == "# survives"

    pending = c2.get("/approvals").json()["pending"]
    assert any(i["id"] == aid2 for i in pending), "pending 审批必须跨重启保留"
    assert c2.post(f"/approvals/{aid2}/approve").json()["status"] == "executed", "重启后批准链路照常工作"


def test_health_alive_even_when_provider_unconfigured(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    c = make_client(tmp_path, monkeypatch)
    assert c.get("/health").status_code == 200, "Provider 未配置不得判进程死亡"
    r = c.post(
        "/assistant/chat",
        json={"project": "demo-app", "provider": "unconfigured", "model": "m", "message": "x"},
    )
    assert r.status_code == 400 and r.json()["taxonomy"] == "PROVIDER_NOT_CONFIGURED"
    ready = c.get("/ready")
    assert ready.status_code == 200 and ready.json()["status"] == "ready"


def test_workspace_vanished_detected_by_ready(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    c = make_client(tmp_path, monkeypatch)
    assert c.get("/ready").status_code == 200
    from app.core.config import settings

    # 跨平台的「确定不可写/已消失」路径（同 test_phase42 的平台分支）
    gone = Path("C:/System Volume Information/ccb-nowrite") if sys.platform == "win32" else Path("/proc/ccb-gone")
    monkeypatch.setattr(settings, "workspace", gone)
    res = c.get("/ready")
    assert res.status_code == 503 and res.json()["status"] == "not_ready"
    assert c.get("/health").status_code == 200, "Liveness 与 Readiness 解耦"
    assert "Traceback" not in res.text and "/proc" not in res.text


def test_malformed_requests_never_crash(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    c = make_client(tmp_path, monkeypatch)
    r1 = c.post("/assistant/chat", content="this is not json", headers={"Content-Type": "application/json"})
    assert r1.status_code == 422 and "Traceback" not in r1.text
    r2 = c.post("/assistant/chat", json={"project": 12345, "provider": None, "model": None})
    assert r2.status_code == 422 and "Traceback" not in r2.text
    r3 = c.get("/definitely/not/a/route")
    assert r3.status_code == 404 and "Traceback" not in r3.text
    assert c.get("/health").status_code == 200, "坏请求之后服务必须继续可用"


def test_stream_param_abuse_is_controlled(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    c = make_client(tmp_path, monkeypatch)
    res = c.post(
        "/assistant/chat/stream",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat",
              "message": "x", "debug_idle_ms": -5},
    )
    assert res.status_code == 200
    assert "stream_timeout" in res.text, "负数超时参数 → 受控超时事件，而不是崩溃"
    assert "Traceback" not in res.text


def test_provider_auth_failure_safe_and_tracked(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    c = make_client(tmp_path, monkeypatch)
    res = c.post(
        "/assistant/chat/stream",
        json={"project": "demo-app", "provider": "openai", "model": "gpt-5",
              "message": "x", "debug_status": 401, "api_key": "sk-zz-not-real"},
    )
    assert "invalid_api_key" in res.text and "Invalid API key." in res.text
    assert "sk-zz-not-real" not in res.text
    health = c.get("/providers/health").json()["providers"]
    entry = next(e for e in health if e["provider"] == "openai")
    assert entry["lastErrorCode"] == "invalid_api_key"
    assert entry["status"] == "degraded"


def test_no_auto_config_modification(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    c = make_client(tmp_path, monkeypatch)
    c.post("/file/write", json={"path": "projects/x.txt", "content": "x"})
    c.get("/ready")
    c.get("/providers/health")
    ws = tmp_path / "ws"
    expected_dirs = {"projects", "memory", "permissions", "logs", "workflow", "rollback"}
    actual_dirs = {p.name for p in ws.iterdir() if p.is_dir()}
    assert actual_dirs == expected_dirs, "不得有意料之外的目录/配置产物"
    config_like = [p for p in ws.rglob("*.ini")] + [p for p in ws.rglob("*.cfg")] + [p for p in ws.rglob("config*")]
    assert config_like == [], "Bridge 不得自动写任何配置文件"
