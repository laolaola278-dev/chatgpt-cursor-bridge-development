"""Phase 36 · AI Assistant v1.1 专项安全测试。运行：cd local-bridge && pytest -q

全部测试使用本地 mock：未使用真实 API Key，未调用真实外部 LLM Provider。
"""
from __future__ import annotations

import base64
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

# 1x1 真实 PNG；其余按魔数手工构造
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)
PNG_B64 = base64.b64encode(PNG).decode()
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 32
WEBP = b"RIFF" + (20).to_bytes(4, "little") + b"WEBP" + b"\x00" * 8
GIF = b"GIF89a" + b"\x00" * 16


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("CCB_WORKSPACE", str(tmp_path / "ws"))
    from app.core.config import settings

    settings.__init__()

    import app.images as images

    monkeypatch.setattr(
        images, "_STORE", images.ImageStore(root=tmp_path / "imgtmp", ttl_seconds=1800)
    )
    from app.main import create_app

    return TestClient(create_app())


def upload(client: TestClient, project: str = "demo-app", data_b64: str = PNG_B64, filename: str = "a.png"):
    return client.post(
        "/files/image/upload",
        json={"project": project, "filename": filename, "data_base64": data_b64},
    )


def approve_all(client: TestClient) -> None:
    for item in client.get("/approvals").json()["pending"]:
        client.post(f"/approvals/{item['id']}/approve")


# ---------- Task 1 · Image Context ----------

def test_image_status_whitelist(client: TestClient) -> None:
    res = client.get("/files/image/status")
    assert res.status_code == 200
    body = res.json()
    assert body["supported"] == ["png", "jpeg", "webp"]
    assert body["pending"] == 0 and body["active"] == 0


def test_upload_valid_png_is_pending(client: TestClient) -> None:
    res = upload(client)
    assert res.status_code == 202
    assert res.json()["status"] == "pending"
    actions = [i["action"] for i in client.get("/approvals").json()["pending"]]
    assert "image.upload" in actions  # 走 ApprovalStore，没有旁路


def test_upload_gif_rejected(client: TestClient) -> None:
    res = upload(client, data_b64=base64.b64encode(GIF).decode(), filename="a.gif")
    assert res.status_code == 422
    assert res.json()["error"] == "unsupported_type"


def test_upload_text_renamed_to_png_rejected(client: TestClient) -> None:
    # 类型按内容魔数判定：文本即便改名 .png 也被拒绝
    res = upload(client, data_b64=base64.b64encode(b"hello").decode(), filename="x.png")
    assert res.status_code == 422
    assert res.json()["error"] == "unsupported_type"


def test_upload_jpeg_and_webp_accepted(client: TestClient) -> None:
    assert upload(client, data_b64=base64.b64encode(JPEG).decode()).status_code == 202
    assert upload(client, data_b64=base64.b64encode(WEBP).decode()).status_code == 202


def test_upload_oversize_rejected(client: TestClient) -> None:
    big = b"\xff\xd8\xff\xe0" + b"x" * (5 * 1024 * 1024 + 1)
    res = upload(client, data_b64=base64.b64encode(big).decode())
    assert res.status_code == 413
    assert res.json()["error"] == "too_large"


def test_unapproved_image_not_readable(client: TestClient) -> None:
    image_id = upload(client).json()["image_id"]
    res = client.get(f"/files/image/{image_id}", params={"project": "demo-app"})
    assert res.status_code == 409
    assert res.json()["error"] == "image_not_approved"


def test_approved_image_readable_as_data_url(client: TestClient) -> None:
    image_id = upload(client).json()["image_id"]
    approve_all(client)
    res = client.get(f"/files/image/{image_id}", params={"project": "demo-app"})
    assert res.status_code == 200
    body = res.json()
    assert body["data_url"].startswith("data:image/png;base64,")
    assert "imgtmp" not in res.text and "workspace" not in res.text  # 不泄露路径


def test_project_isolation(client: TestClient) -> None:
    image_id = upload(client, project="demo-app").json()["image_id"]
    approve_all(client)
    res = client.get(f"/files/image/{image_id}", params={"project": "other-app"})
    assert res.status_code == 404  # 按不存在处理，不泄露存在性


def test_delete_makes_image_immediately_unreadable(client: TestClient) -> None:
    image_id = upload(client).json()["image_id"]
    approve_all(client)
    assert client.get(f"/files/image/{image_id}", params={"project": "demo-app"}).status_code == 200
    assert client.delete(f"/files/image/{image_id}").status_code == 200
    assert client.get(f"/files/image/{image_id}", params={"project": "demo-app"}).status_code == 404
    client.delete(f"/files/image/{image_id}")  # 重复删除安全


def test_expired_image_unreadable(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CCB_WORKSPACE", str(tmp_path / "ws"))
    from app.core.config import settings

    settings.__init__()
    import app.images as images

    monkeypatch.setattr(images, "_STORE", images.ImageStore(root=tmp_path / "img0", ttl_seconds=0))
    from app.main import create_app

    c = TestClient(create_app())
    image_id = upload(c).json()["image_id"]
    approve_all(c)
    assert c.get(f"/files/image/{image_id}", params={"project": "demo-app"}).status_code == 404


def test_images_never_auto_uploaded(client: TestClient) -> None:
    # 没有任何后台注册：未显式 POST 之前，计数永远为 0
    assert client.get("/files/image/status").json()["pending"] == 0
    assert client.get("/files/image/status").json()["active"] == 0


def test_approve_after_delete_is_safe_noop(client: TestClient) -> None:
    image_id = upload(client).json()["image_id"]
    client.delete(f"/files/image/{image_id}")
    approve_all(client)  # 批准一个已删除的图片：no-op，不报错、不复活
    assert client.get(f"/files/image/{image_id}", params={"project": "demo-app"}).status_code == 404


# ---------- Task 2 · Vision Gateway ----------

def test_chat_without_attachment_carries_no_images(client: TestClient) -> None:
    res = client.post(
        "/assistant/chat",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat", "message": "hi"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["images"] == []
    assert all(p["type"] == "text" for p in body["request_shape"]["content"])


def test_unapproved_image_cannot_be_attached(client: TestClient) -> None:
    image_id = upload(client).json()["image_id"]
    res = client.post(
        "/assistant/chat",
        json={
            "project": "demo-app", "provider": "openai", "model": "gpt-5",
            "message": "describe", "attached_image_ids": [image_id],
        },
    )
    assert res.status_code == 409
    assert res.json()["error"] == "image_not_approved"


def test_attached_image_cross_project_rejected(client: TestClient) -> None:
    image_id = upload(client, project="demo-app").json()["image_id"]
    approve_all(client)
    res = client.post(
        "/assistant/chat",
        json={
            "project": "other-app", "provider": "openai", "model": "gpt-5",
            "message": "describe", "attached_image_ids": [image_id],
        },
    )
    assert res.status_code == 422
    assert res.json()["error"] == "image_unavailable"


def test_openai_uses_image_url_and_omits_bytes(client: TestClient) -> None:
    image_id = upload(client).json()["image_id"]
    approve_all(client)
    res = client.post(
        "/assistant/chat",
        json={
            "project": "demo-app", "provider": "openai", "model": "gpt-5",
            "message": "describe", "attached_image_ids": [image_id],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["transport"] == "openai.image_url"
    parts = body["request_shape"]["content"]
    assert any(p["type"] == "image_url" and p["payload"] == "<image bytes omitted>" for p in parts)
    assert PNG_B64 not in res.text  # 完整图片内容不回传


def test_anthropic_uses_base64_image_block(client: TestClient) -> None:
    image_id = upload(client).json()["image_id"]
    approve_all(client)
    res = client.post(
        "/assistant/chat",
        json={
            "project": "demo-app", "provider": "anthropic", "model": "claude-sonnet-4-5",
            "message": "describe", "attached_image_ids": [image_id],
        },
    )
    body = res.json()
    assert body["transport"] == "anthropic.image_block"
    assert any(
        p["type"] == "image" and p["source"]["data"] == "<image bytes omitted>"
        for p in body["request_shape"]["content"]
    )


def test_deepseek_rejects_images_without_auto_switch(client: TestClient) -> None:
    image_id = upload(client).json()["image_id"]
    approve_all(client)
    res = client.post(
        "/assistant/chat",
        json={
            "project": "demo-app", "provider": "deepseek", "model": "deepseek-chat",
            "message": "describe", "attached_image_ids": [image_id],
        },
    )
    assert res.status_code == 422
    body = res.json()
    assert body["error"] == "vision_not_supported"
    assert "不会自动切换" in body["message"]
    assert "openai" not in res.text and "anthropic" not in res.text  # 没有悄悄换 Provider


def test_api_key_not_in_response_or_audit(client: TestClient, tmp_path: Path) -> None:
    secret = "sk-live-SUPERSECRET123"
    res = client.post(
        "/assistant/chat",
        json={
            "project": "demo-app", "provider": "openai", "model": "gpt-5",
            "message": "hi", "api_key": secret,
        },
    )
    assert res.status_code == 200
    assert secret not in res.text
    audit = tmp_path / "ws" / "logs" / "audit.jsonl"
    assert secret not in audit.read_text(encoding="utf-8")
    assert "Authorization" not in audit.read_text(encoding="utf-8")


def test_unknown_provider_returns_controlled_error(client: TestClient) -> None:
    res = client.post(
        "/assistant/chat",
        json={"project": "demo-app", "provider": "acme", "model": "m1", "message": "hi"},
    )
    assert res.status_code == 422
    assert res.json()["error"] == "model_not_supported"
    assert "Traceback" not in res.text and "Exception" not in res.text


# ---------- Task 3 · Prompt Presets ----------

def test_presets_are_readonly_and_side_effect_free(client: TestClient) -> None:
    before = client.get("/approvals").json()
    res = client.get("/assistant/presets")
    assert res.status_code == 200
    ids = [p["id"] for p in res.json()["presets"]]
    assert ids == ["explain", "summarize", "rewrite", "translate", "review-code", "suggest-tests"]
    assert client.get("/approvals").json() == before  # GET 不产生任何副作用
    assert client.post("/assistant/presets", json={}).status_code == 405  # 只读端点


# ---------- 安全边界回归 ----------

def test_approval_store_not_bypassed_for_images(client: TestClient) -> None:
    image_id = upload(client).json()["image_id"]
    assert client.get(f"/files/image/{image_id}", params={"project": "demo-app"}).status_code == 409
    approve_all(client)  # 唯一激活路径：人工批准
    assert client.get(f"/files/image/{image_id}", params={"project": "demo-app"}).status_code == 200


def test_no_execute_or_shell_surface_added(client: TestClient) -> None:
    assert client.post("/shell", json={}).status_code == 404
    assert client.post("/execute", json={}).status_code == 404
    assert client.post("/run", json={}).status_code == 404
    # /assistant/chat 不执行任何 Tool：tool_proposals 恒为空数组
    res = client.post(
        "/assistant/chat",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat", "message": "hi"},
    )
    assert res.json()["tool_proposals"] == []
