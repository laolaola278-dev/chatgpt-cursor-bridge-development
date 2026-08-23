"""Phase 42 · Production Readiness 功能测试（配置校验 / readiness / requestId / taxonomy）。

运行：cd local-bridge && pytest -q tests/test_phase42.py
"""
from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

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


# ---------- Task 5 · Health / Readiness ----------

def test_health_is_liveness(client: TestClient) -> None:
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


def test_ready_reports_all_checks(client: TestClient) -> None:
    res = client.get("/ready")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ready"
    assert body["checks"]["configuration"] == "ok"
    assert body["checks"]["directories"] == "ok"
    assert body["checks"]["persistence"] == "ok"
    assert body["problems"] == []


def test_ready_not_ready_on_bad_workspace(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    from app.core.config import settings

    # 跨平台的「确定不可写」路径：POSIX 用 /proc 只读挂载；Windows 用 SYSTEM 卷 ACL 拒绝目录
    bad = Path("C:/System Volume Information/ccb-nowrite") if sys.platform == "win32" else Path("/proc/ccb-definitely-not-writable")
    monkeypatch.setattr(settings, "workspace", bad)
    res = client.get("/ready")
    assert res.status_code == 503
    body = res.json()
    assert body["status"] == "not_ready"
    assert body["checks"]["directories"] == "failed"
    assert body["problems"], "必须给出问题码"
    # 安全：只有问题码，没有完整路径 / traceback / secret
    for p in body["problems"]:
        assert re.fullmatch(r"[A-Z_]+", p), "问题必须是安全错误码: " + p
    raw = res.text
    assert "/proc" not in raw
    assert "Traceback" not in raw


def test_config_validation_covers_required_items() -> None:
    import tempfile

    from app.core.config import Settings

    s = Settings()
    s.workspace = Path(tempfile.mkdtemp()) / "ws"
    report = s.validate()
    assert report["ok"] is True
    assert report["problems"] == []

    s2 = Settings()
    s2.port = 99999
    s2.max_file_size_mb = 0
    s2.test_timeout_seconds = -1
    r2 = s2.validate()
    assert "BRIDGE_PORT_INVALID" in r2["problems"]
    assert "MAX_FILE_SIZE_INVALID" in r2["problems"]
    assert "TEST_TIMEOUT_INVALID" in r2["problems"]
    assert all(re.fullmatch(r"[A-Z_]+", p) for p in r2["problems"])


# ---------- Task 11 · Request Correlation ----------

def test_chat_response_carries_safe_request_id(client: TestClient) -> None:
    res = client.post(
        "/assistant/chat",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat",
              "message": "unique-prompt-XYZ123", "api_key": "sk-zz-not-real"},
    )
    assert res.status_code == 200
    body = res.json()
    rid = body["request_id"]
    assert RID_RE.match(rid), "requestId 必须是随机 hex 格式"
    assert "unique-prompt-XYZ123" not in rid, "requestId 不得包含 Prompt"
    assert "sk-zz" not in rid


def test_stream_events_share_one_request_id_and_expose_no_content(client: TestClient) -> None:
    res = client.post(
        "/assistant/chat/stream",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat",
              "message": "another-unique-ABC999"},
    )
    assert res.status_code == 200
    rids = set()
    for block in res.text.split("\n\n"):
        ev = data = None
        for line in block.splitlines():
            if line.startswith("event: "):
                ev = line[7:]
            elif line.startswith("data: "):
                data = json.loads(line[6:])
        if ev in ("token", "finish"):
            assert "request_id" in data
            rids.add(data["request_id"])
            assert "another-unique-ABC999" not in data["request_id"]
    assert len(rids) == 1, "同一次流的所有事件必须共享一个 requestId"
    assert RID_RE.match(rids.pop())


def test_concurrent_requests_get_distinct_request_ids(client: TestClient) -> None:
    ids = set()
    for _ in range(5):
        body = client.post(
            "/assistant/chat",
            json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat", "message": "x"},
        ).json()
        ids.add(body["request_id"])
    assert len(ids) == 5, "并发请求的 requestId 必须可区分"


# ---------- Task 13 · Error Taxonomy ----------

def test_error_responses_carry_taxonomy(client: TestClient) -> None:
    r1 = client.post(
        "/assistant/chat",
        json={"project": "demo-app", "provider": "unconfigured", "model": "m", "message": "x"},
    )
    assert r1.status_code == 400
    assert r1.json()["taxonomy"] == "PROVIDER_NOT_CONFIGURED"
    assert r1.json()["message"] == "LLM provider is not configured."

    r2 = client.post(
        "/assistant/chat",
        json={"project": "demo-app", "provider": "openai", "model": "nope", "message": "x"},
    )
    assert r2.json()["taxonomy"] == "UNKNOWN_ERROR"
    assert "Traceback" not in r2.text


def test_taxonomy_covers_spec_codes() -> None:
    from app.errors import TAXONOMY, taxonomy_for

    values = {v[0] for v in TAXONOMY.values()} | {"UNKNOWN_ERROR"}
    required = {
        "BRIDGE_UNAVAILABLE", "BRIDGE_TIMEOUT", "PROVIDER_NOT_CONFIGURED",
        "PROVIDER_AUTH_FAILED", "PROVIDER_RATE_LIMITED", "PROVIDER_UNAVAILABLE",
        "STREAM_INTERRUPTED", "STREAM_TIMEOUT", "STREAM_CANCELLED",
        "CONTEXT_INVALID", "FILE_CONTEXT_EXPIRED", "IMAGE_CONTEXT_EXPIRED",
        "STORAGE_CORRUPTED", "STORAGE_QUOTA", "UNKNOWN_ERROR",
    }
    assert required <= values
    assert taxonomy_for(None) == "UNKNOWN_ERROR"


# ---------- 本地性能预算 ----------

def test_perf_ready_repeated(client: TestClient) -> None:
    t0 = time.perf_counter()
    for _ in range(20):
        assert client.get("/ready").status_code == 200
    total = time.perf_counter() - t0
    # 本地性能预算。实测基线：POSIX <1s；Windows 单测 4.4s / 全套负载峰值 6.11s
    # （validate 每轮 6 目录探针的 FS 开销），win32 预算留足波动余量。
    budget = 10.0 if sys.platform == "win32" else 3.0
    assert total < budget, f"20 次 /ready 应在 {budget}s 内，实际 {total:.2f}s"
