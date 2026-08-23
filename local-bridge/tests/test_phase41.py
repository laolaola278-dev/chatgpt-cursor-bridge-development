"""Phase 41 · Provider Health Tracker 功能测试 + 本地性能预算。

运行：cd local-bridge && pytest -q tests/test_phase41.py
性能数字仅为本地预算，绝不宣称生产 Provider 并发容量。
"""
from __future__ import annotations

import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

HEALTH_FIELDS = {
    "provider", "model", "status", "lastSuccessAt", "lastFailureAt",
    "consecutiveFailures", "latencyMs", "lastErrorCode", "checkedAt",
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


def chat(client: TestClient, provider: str = "deepseek", model: str = "deepseek-chat", **kw) -> "object":
    body = {"project": "demo-app", "provider": provider, "model": model, "message": "hi"}
    body.update(kw)
    return client.post("/assistant/chat", json=body)


def stream(client: TestClient, **kw) -> "object":
    body = {"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat", "message": "hi"}
    body.update(kw)
    return client.post("/assistant/chat/stream", json=body)


def health(client: TestClient):
    return client.get("/providers/health").json()["providers"]


def entry(client: TestClient, provider: str, model: str):
    return next(e for e in health(client) if e["provider"] == provider and e["model"] == model)


# ---------- 状态机 ----------

def test_initial_snapshot_is_empty_and_well_formed(client: TestClient) -> None:
    res = client.get("/providers/health")
    assert res.status_code == 200
    assert res.json() == {"providers": []}


def test_success_records_healthy_with_latency(client: TestClient) -> None:
    assert chat(client).status_code == 200
    e = entry(client, "deepseek", "deepseek-chat")
    assert e["status"] == "healthy"
    assert e["consecutiveFailures"] == 0
    assert isinstance(e["latencyMs"], int) and e["latencyMs"] >= 0
    assert e["lastSuccessAt"] and e["checkedAt"]
    assert set(e.keys()) == HEALTH_FIELDS, "字段必须封闭"


def test_single_failure_degrades(client: TestClient) -> None:
    assert stream(client, debug_status=503).status_code == 200  # SSE error 事件
    e = entry(client, "deepseek", "deepseek-chat")
    assert e["status"] == "degraded"
    assert e["consecutiveFailures"] == 1
    assert e["lastErrorCode"] == "provider_unavailable"
    assert e["lastFailureAt"]


def test_three_consecutive_failures_unavailable(client: TestClient) -> None:
    for _ in range(3):
        stream(client, debug_status=429)
    e = entry(client, "deepseek", "deepseek-chat")
    assert e["status"] == "unavailable"
    assert e["consecutiveFailures"] == 3
    assert e["lastErrorCode"] == "rate_limit"


def test_success_resets_failure_streak(client: TestClient) -> None:
    stream(client, debug_status=503)
    stream(client, debug_status=503)
    assert entry(client, "deepseek", "deepseek-chat")["status"] == "degraded"
    assert chat(client).status_code == 200
    e = entry(client, "deepseek", "deepseek-chat")
    assert e["status"] == "healthy"
    assert e["consecutiveFailures"] == 0


def test_unconfigured_provider_tracked_as_not_configured(client: TestClient) -> None:
    chat(client, provider="unconfigured", model="whatever")
    e = entry(client, "unconfigured", "whatever")
    assert e["status"] == "not_configured"
    assert e["lastErrorCode"] == "provider_not_configured"


def test_failed_stream_start_is_not_a_false_success(client: TestClient) -> None:
    # 首字节之前失败：不得记为 healthy
    stream(client, fail="before_first_byte")
    e = entry(client, "deepseek", "deepseek-chat")
    assert e["status"] != "healthy"
    assert e["lastSuccessAt"] is None
    assert e["consecutiveFailures"] >= 1


def test_models_tracked_independently(client: TestClient) -> None:
    chat(client, model="deepseek-chat")
    stream(client, model="deepseek-reasoner", debug_status=503)
    assert entry(client, "deepseek", "deepseek-chat")["status"] == "healthy"
    assert entry(client, "deepseek", "deepseek-reasoner")["status"] == "degraded"


# ---------- 本地性能预算 ----------

def test_perf_health_update_and_query_budget(client: TestClient) -> None:
    t0 = time.perf_counter()
    for i in range(100):
        get_health_tracker_for_test().record("p", "m" + str(i % 10), ok=i % 3 != 0, latency_ms=i)
    for _ in range(100):
        assert client.get("/providers/health").status_code == 200
    total = time.perf_counter() - t0
    assert total < 6.0, f"100 次更新 + 100 次查询应在 6s 内，实际 {total:.2f}s"


def get_health_tracker_for_test():
    from app.llm_health import get_health_tracker

    return get_health_tracker()


def test_perf_streaming_error_path_budget(client: TestClient) -> None:
    t0 = time.perf_counter()
    for _ in range(30):
        res = stream(client, fail="before_first_byte")
        assert res.status_code == 200
    total = time.perf_counter() - t0
    assert total < 6.0, f"30 次失败流路径应在 6s 内，实际 {total:.2f}s"
