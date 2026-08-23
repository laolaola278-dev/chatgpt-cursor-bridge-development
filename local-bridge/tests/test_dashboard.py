"""Web Preview（GET /dashboard + /audit/tail）回归测试。

运行：cd local-bridge && pytest -q tests/test_dashboard.py
"""
from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient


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


def test_dashboard_is_served_by_bridge(client: TestClient) -> None:
    res = client.get("/dashboard")
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("text/html")
    # 面板结构：审批队列 + 只读区块；写入口只有 approve/reject 两个 POST
    assert "APPROVAL QUEUE" in res.text
    assert "/approvals/" in res.text
    assert "data-approve" in res.text and "data-reject" in res.text
    # 不存在任何自动执行类控件
    for banned in ("auto-execute", "shell", "apply-patch", "/execute"):
        assert banned not in res.text


def test_root_redirects_to_dashboard(client: TestClient) -> None:
    res = client.get("/")
    assert res.status_code == 200
    assert "/dashboard" in res.text


def test_audit_tail_reflects_operations(client: TestClient) -> None:
    client.get("/health")
    client.post("/file/write", json={"path": "probe.txt", "content": "x"})
    res = client.get("/audit/tail", params={"limit": 50})
    assert res.status_code == 200
    actions = [(e["action"], e["status"]) for e in res.json()["entries"]]
    assert ("health", "ok") in actions
    assert ("file.write", "pending") in actions


def test_audit_tail_respects_limit_and_bounds(client: TestClient) -> None:
    for i in range(5):
        client.get("/health")
    assert client.get("/audit/tail", params={"limit": 2}).json()["count"] == 2
    assert client.get("/audit/tail", params={"limit": 0}).status_code == 422
    assert client.get("/audit/tail", params={"limit": 9999}).status_code == 422


def test_audit_tail_never_leaks_secrets(client: TestClient) -> None:
    secret = "sk-live-DASHSECRET4242"
    client.post(
        "/assistant/chat",
        json={
            "project": "demo-app", "provider": "openai", "model": "gpt-5",
            "message": "hi", "api_key": secret,
        },
    )
    body = client.get("/audit/tail", params={"limit": 200}).text
    assert secret not in body
    assert "Authorization" not in body


def test_dashboard_approval_flow_closes_loop(client: TestClient) -> None:
    """面板上「批准」按钮调用的端点必须能真正闭合审批链路。"""
    up = client.post(
        "/files/context/upload",
        json={"project": "demo-app", "filename": "notes.md", "content": "# hi"},
    )
    file_id = up.json()["file_id"]
    pending = client.get("/approvals").json()["pending"]
    approval_id = next(i["id"] for i in pending if i["action"] == "filectx.upload")

    ok = client.post(f"/approvals/{approval_id}/approve")  # 面板「批准」
    assert ok.status_code == 200 and ok.json()["status"] == "executed"
    preview = client.get(f"/files/context/{file_id}", params={"project": "demo-app"})
    assert preview.status_code == 200
    assert preview.json()["read_only"] is True

    # 面板「拒绝」同样有效
    up2 = client.post(
        "/files/context/upload",
        json={"project": "demo-app", "filename": "drop.md", "content": "x"},
    )
    fid2 = up2.json()["file_id"]
    aid2 = next(
        i["id"]
        for i in client.get("/approvals").json()["pending"]
        if i["payload"].get("file_id") == fid2
    )
    assert client.post(f"/approvals/{aid2}/reject").json()["status"] == "rejected"
    gone = client.get(f"/files/context/{fid2}", params={"project": "demo-app"})
    assert gone.status_code == 409 and gone.json()["error"] == "file_rejected"
