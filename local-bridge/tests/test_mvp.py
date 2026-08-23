"""Phase 1 MVP 回归测试。运行：cd local-bridge && pytest -q"""
from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("CCB_WORKSPACE", str(tmp_path))
    from app.core.config import settings

    settings.__init__()  # 重新从环境变量读取，指到临时 workspace
    from app.main import create_app

    return TestClient(create_app())


@pytest.fixture()
def seeded(client: TestClient, tmp_path: Path) -> TestClient:
    demo = tmp_path / "projects" / "demo-app" / "src"
    demo.mkdir(parents=True, exist_ok=True)
    (demo / "app.py").write_text("def add(a, b):\n    return a + b\n", encoding="utf-8")
    return client


def _enqueue(client: TestClient, endpoint: str, body: dict) -> str:
    res = client.post(endpoint, json=body)
    assert res.status_code == 202
    data = res.json()
    assert data["status"] == "pending"
    assert data["approval_id"].startswith("apr_")
    return data["approval_id"]


# ---------- 读 ----------

def test_health(client: TestClient) -> None:
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


def test_workspace_list(seeded: TestClient) -> None:
    res = seeded.get("/workspace/list")
    assert res.status_code == 200
    assert res.json()["projects"] == ["demo-app"]


def test_project_tree(seeded: TestClient) -> None:
    res = seeded.get("/project/tree", params={"project": "demo-app"})
    assert res.status_code == 200
    paths = [n["path"] for n in res.json()["nodes"]]
    assert "/src/app.py" in paths


def test_file_read(seeded: TestClient) -> None:
    res = seeded.get("/file/read", params={"path": "projects/demo-app/src/app.py"})
    assert res.status_code == 200
    assert "return a + b" in res.json()["content"]


def test_file_read_missing_returns_404(seeded: TestClient) -> None:
    res = seeded.get("/file/read", params={"path": "projects/demo-app/nope.py"})
    assert res.status_code == 404


def test_sandbox_escape_rejected(seeded: TestClient) -> None:
    res = seeded.get("/file/read", params={"path": "../../secrets.txt"})
    assert res.status_code == 422
    assert "escapes" in res.json()["error"]


# ---------- 写：挂起 → 批准 → 执行 ----------

def test_write_requires_approval_then_executes(client: TestClient, tmp_path: Path) -> None:
    target = tmp_path / "projects" / "demo-app" / "notes.txt"
    approval_id = _enqueue(
        client, "/file/write", {"path": "projects/demo-app/notes.txt", "content": "hello bridge"}
    )
    assert not target.exists(), "批准之前不允许落盘"

    res = client.post(f"/approvals/{approval_id}/approve")
    assert res.status_code == 200
    assert res.json()["status"] == "executed"
    assert target.read_text(encoding="utf-8") == "hello bridge"


def test_reject_never_touches_disk(client: TestClient, tmp_path: Path) -> None:
    target = tmp_path / "projects" / "evil.txt"
    approval_id = _enqueue(client, "/file/create", {"path": "projects/evil.txt", "content": "x"})
    res = client.post(f"/approvals/{approval_id}/reject")
    assert res.status_code == 200
    assert res.json()["status"] == "rejected"
    assert not target.exists()


def test_double_decision_conflicts(client: TestClient) -> None:
    approval_id = _enqueue(client, "/file/write", {"path": "a.txt", "content": "1"})
    assert client.post(f"/approvals/{approval_id}/approve").status_code == 200
    assert client.post(f"/approvals/{approval_id}/approve").status_code == 409


def test_patch_apply_flow(seeded: TestClient, tmp_path: Path) -> None:
    approval_id = _enqueue(
        seeded,
        "/patch/apply",
        {
            "path": "projects/demo-app/src/app.py",
            "hunks": [{"old": "return a + b", "new": "return a + b  # audited"}],
        },
    )
    res = seeded.post(f"/approvals/{approval_id}/approve")
    assert res.status_code == 200
    content = (tmp_path / "projects/demo-app/src/app.py").read_text(encoding="utf-8")
    assert "# audited" in content


def test_pending_list_survives(client: TestClient) -> None:
    _enqueue(client, "/file/delete", {"path": "projects/x.txt"})
    res = client.get("/approvals")
    assert res.status_code == 200
    assert len(res.json()["pending"]) == 1


def test_audit_log_written(client: TestClient, tmp_path: Path) -> None:
    _enqueue(client, "/file/write", {"path": "audit-probe.txt", "content": "x"})
    log = tmp_path / "logs" / "audit.jsonl"
    assert log.exists()
    lines = [json.loads(l) for l in log.read_text(encoding="utf-8").splitlines()]
    assert any(e["action"] == "file.write" and e["status"] == "pending" for e in lines)
