"""Phase 37 · AI Assistant v1.2 专项安全测试。运行：cd local-bridge && pytest -q

覆盖：多文件独立审批 / 删除门控 / 只读预览 / Continue 不新增 User 消息 /
      文件不自动进入 Chat / 客户端搜索无后端端点 / 密钥零泄露。
全部 mock：未使用真实 API Key，未调用真实外部 LLM Provider。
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


def upload_file(client: TestClient, name: str = "notes.md", content: str = "# hello", project: str = "demo-app"):
    return client.post(
        "/files/context/upload", json={"project": project, "filename": name, "content": content}
    )


def approve_all(client: TestClient) -> None:
    for item in client.get("/approvals").json()["pending"]:
        client.post(f"/approvals/{item['id']}/approve")


def reject_all(client: TestClient) -> None:
    for item in client.get("/approvals").json()["pending"]:
        client.post(f"/approvals/{item['id']}/reject")


# ---------- 多文件上传 · 独立审批 ----------

def test_status_endpoint_reports_limits(client: TestClient) -> None:
    res = client.get("/files/context/status")
    assert res.status_code == 200
    body = res.json()
    assert "py" in body["allowed_extensions"] and "exe" not in body["allowed_extensions"]
    assert body["counts"] == {"pending": 0, "active": 0, "rejected": 0, "deleted": 0}


def test_each_file_has_its_own_approval(client: TestClient) -> None:
    r1 = upload_file(client, "a.md", "AAA_SECRET_TEXT")
    r2 = upload_file(client, "b.py", "print('b')")
    assert r1.status_code == 202 and r2.status_code == 202
    fid1, fid2 = r1.json()["file_id"], r2.json()["file_id"]
    pendings = client.get("/approvals").json()["pending"]
    ids = {i["payload"]["file_id"]: i["id"] for i in pendings if i["action"] == "filectx.upload"}
    assert set(ids) == {fid1, fid2}

    # 只批准 a：b 不受影响
    client.post(f"/approvals/{ids[fid1]}/approve")
    assert client.get(f"/files/context/{fid1}", params={"project": "demo-app"}).status_code == 200
    assert client.get(f"/files/context/{fid2}", params={"project": "demo-app"}).status_code == 409


def test_rejecting_one_file_does_not_disturb_others(client: TestClient) -> None:
    fid1 = upload_file(client, "keep.md", "keep me").json()["file_id"]
    fid2 = upload_file(client, "drop.md", "drop me").json()["file_id"]
    pendings = {
        i["payload"]["file_id"]: i["id"]
        for i in client.get("/approvals").json()["pending"]
        if i["action"] == "filectx.upload"
    }
    client.post(f"/approvals/{pendings[fid2]}/reject")
    # drop → rejected；keep 仍是 pending，随后批准可用
    r = client.get(f"/files/context/{fid2}", params={"project": "demo-app"})
    assert r.status_code == 409 and r.json()["error"] == "file_rejected"
    client.post(f"/approvals/{pendings[fid1]}/approve")
    assert client.get(f"/files/context/{fid1}", params={"project": "demo-app"}).status_code == 200


def test_disallowed_extension_rejected(client: TestClient) -> None:
    res = upload_file(client, "evil.exe", "MZ...")
    assert res.status_code == 422
    assert res.json()["error"] == "unsupported_file"


def test_oversize_file_rejected(client: TestClient) -> None:
    res = upload_file(client, "big.md", "x" * (1_000_001))
    assert res.status_code == 413
    assert res.json()["error"] == "too_large"


# ---------- 预览 · 项目隔离 · 删除门控 ----------

def test_unapproved_preview_blocked(client: TestClient) -> None:
    fid = upload_file(client).json()["file_id"]
    res = client.get(f"/files/context/{fid}", params={"project": "demo-app"})
    assert res.status_code == 409
    assert res.json()["error"] == "file_not_approved"


def test_approved_preview_is_readonly_and_contains_no_path(client: TestClient) -> None:
    fid = upload_file(client, "notes.md", "# hello world").json()["file_id"]
    approve_all(client)
    res = client.get(f"/files/context/{fid}", params={"project": "demo-app"})
    assert res.status_code == 200
    body = res.json()
    assert body["content"] == "# hello world"
    assert body["read_only"] is True
    assert "fctx" not in res.text.replace(fid, "")  # 除 id 本身外不泄露存储路径


def test_cross_project_preview_is_404(client: TestClient) -> None:
    fid = upload_file(client, project="demo-app").json()["file_id"]
    approve_all(client)
    assert client.get(f"/files/context/{fid}", params={"project": "other-app"}).status_code == 404


def test_delete_requires_approval_then_immediately_unreadable(client: TestClient) -> None:
    fid = upload_file(client).json()["file_id"]
    approve_all(client)
    ok = client.get(f"/files/context/{fid}", params={"project": "demo-app"})
    assert ok.status_code == 200

    res = client.delete(f"/files/context/{fid}")
    assert res.status_code == 202  # 删除本身也要审批
    assert client.get(f"/files/context/{fid}", params={"project": "demo-app"}).status_code == 200  # 批准前仍可读

    approve_all(client)  # 批准删除
    gone = client.get(f"/files/context/{fid}", params={"project": "demo-app"})
    assert gone.status_code == 404
    assert gone.json()["error"] == "file_deleted"


# ---------- Chat 接线 · Continue ----------

def test_unapproved_file_cannot_enter_chat(client: TestClient) -> None:
    fid = upload_file(client).json()["file_id"]
    res = client.post(
        "/assistant/chat",
        json={
            "project": "demo-app", "provider": "deepseek", "model": "deepseek-chat",
            "message": "explain", "attached_file_ids": [fid],
        },
    )
    assert res.status_code == 409
    assert res.json()["error"] == "file_not_approved"


def test_attached_file_content_never_echoed(client: TestClient) -> None:
    secret = "TOP_SECRET_CONSTANT = 42"
    fid = upload_file(client, "secrets.py", secret).json()["file_id"]
    approve_all(client)
    res = client.post(
        "/assistant/chat",
        json={
            "project": "demo-app", "provider": "openai", "model": "gpt-5",
            "message": "review", "attached_file_ids": [fid],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["files"] == [{"id": fid, "filename": "secrets.py", "size": len(secret.encode())}]
    parts = body["request_shape"]["content"]
    assert any(p["type"] == "file" and p["content"] == "<file content omitted>" for p in parts)
    assert secret not in res.text


def test_unattached_files_do_not_enter_request(client: TestClient) -> None:
    fid = upload_file(client).json()["file_id"]
    approve_all(client)
    res = client.post(
        "/assistant/chat",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat", "message": "hi"},
    )
    body = res.json()
    assert body["files"] == []
    assert all(p["type"] != "file" for p in body["request_shape"]["content"])
    assert fid not in res.text


def test_continue_creates_no_user_message_and_keeps_provider(client: TestClient) -> None:
    res = client.post(
        "/assistant/chat",
        json={
            "project": "demo-app", "provider": "anthropic", "model": "claude-sonnet-4-5",
            "message": "", "mode": "continue", "continue_of_chars": 1234,
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["mode"] == "continue"
    assert body["provider"] == "anthropic" and body["model"] == "claude-sonnet-4-5"  # 沿用，不切换
    parts = body["request_shape"]["content"]
    assert all(p["type"] != "text" for p in parts)  # 没有新的 User 文本 part
    assert parts[0] == {"type": "continuation", "of_chars": 1234}
    assert "continuation" in body["reply"]
    assert "without repeating" in body["reply"]


def test_new_mode_requires_message(client: TestClient) -> None:
    res = client.post(
        "/assistant/chat",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat", "message": "  "},
    )
    assert res.status_code == 422
    assert res.json()["error"] == "message_required"


def test_file_search_is_clientside_only(client: TestClient) -> None:
    # 后端不存在任何搜索端点：关键词永远不离开浏览器
    res = client.get("/files/context/search", params={"q": "secret", "project": "demo-app"})
    assert res.status_code == 404
    assert "secret" not in res.text
    assert client.post("/files/context/search", json={"q": "secret"}).status_code in {404, 405}


def test_api_key_stays_out_of_response_and_audit_with_files(client: TestClient, tmp_path: Path) -> None:
    secret = "sk-live-P37SECRET999"
    fid = upload_file(client).json()["file_id"]
    approve_all(client)
    res = client.post(
        "/assistant/chat",
        json={
            "project": "demo-app", "provider": "openai", "model": "gpt-5",
            "message": "hi", "attached_file_ids": [fid], "api_key": secret,
        },
    )
    assert res.status_code == 200
    assert secret not in res.text
    audit = (tmp_path / "ws" / "logs" / "audit.jsonl").read_text(encoding="utf-8")
    assert secret not in audit and "Authorization" not in audit


def test_no_new_execute_or_shell_surface(client: TestClient) -> None:
    assert client.post("/shell", json={}).status_code == 404
    assert client.post("/execute", json={}).status_code == 404
    # 文件端点没有任何写/执行语义：预览响应显式 read_only
    fid = upload_file(client).json()["file_id"]
    approve_all(client)
    body = client.get(f"/files/context/{fid}", params={"project": "demo-app"}).json()
    assert body["read_only"] is True
    assert client.post(f"/files/context/{fid}", json={}).status_code == 405


def test_phase36_surface_regression(client: TestClient) -> None:
    # Phase 31/34/36 定向回归：presets / providers / image status 原样可用
    assert client.get("/assistant/presets").status_code == 200
    assert len(client.get("/assistant/presets").json()["presets"]) == 6
    providers = client.get("/assistant/providers").json()["providers"]
    assert {p["id"] for p in providers} == {"openai", "anthropic", "deepseek"}
    assert client.get("/files/image/status").status_code == 200
    assert client.get("/health").status_code == 200
