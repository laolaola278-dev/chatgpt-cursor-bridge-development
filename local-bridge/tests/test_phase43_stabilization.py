"""Phase 43 · Stabilization（后端）：审批恰好一次 / 并发隔离 / Streaming 浸泡子集。

运行：cd local-bridge && pytest -q tests/test_phase43_stabilization.py
真实长时间浸泡与进程级中断为 NOT EXECUTED（打包环境限制），此处覆盖确定性路径。
"""
from __future__ import annotations

import asyncio
import json
import time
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
    import app.llm_health as llm_health

    monkeypatch.setattr(images, "_STORE", images.ImageStore(root=tmp_path / "img", ttl_seconds=1800))
    monkeypatch.setattr(
        files_context, "_STORE", files_context.FileContextStore(root=tmp_path / "fctx", ttl_seconds=1800)
    )
    monkeypatch.setattr(llm_health, "_STORE", llm_health.ProviderHealthTracker())
    from app.main import create_app

    return TestClient(create_app())


def parse_events(text: str):
    events = []
    for block in text.split("\n\n"):
        ev = None
        data = None
        for line in block.splitlines():
            if line.startswith("event: "):
                ev = line[7:]
            elif line.startswith("data: "):
                data = json.loads(line[6:])
        if ev:
            events.append((ev, data))
    return events


# ---------- 审批：恰好一次 / 拒绝永不执行 / 失败受控 ----------

def test_duplicate_approve_executes_exactly_once(client: TestClient, tmp_path: Path) -> None:
    r = client.post("/file/write", json={"path": "projects/demo-app/once.txt", "content": "exactly-once"})
    assert r.status_code == 202
    aid = r.json()["approval_id"]

    first = client.post(f"/approvals/{aid}/approve")
    assert first.status_code == 200 and first.json()["status"] == "executed"
    second = client.post(f"/approvals/{aid}/approve")
    assert second.status_code == 409, "重复批准必须被拒绝"

    target = tmp_path / "ws" / "projects" / "demo-app" / "once.txt"
    assert target.read_text(encoding="utf-8") == "exactly-once"

    audit = (tmp_path / "ws" / "logs" / "audit.jsonl").read_text(encoding="utf-8")
    executed = [l for l in audit.splitlines() if '"executed"' in l and aid in l]
    assert len(executed) == 1, "审计中 executed 只能出现一次"


def test_reject_never_executes_and_blocks_later_approve(client: TestClient, tmp_path: Path) -> None:
    r = client.post("/file/write", json={"path": "projects/demo-app/nope.txt", "content": "x"})
    aid = r.json()["approval_id"]
    assert client.post(f"/approvals/{aid}/reject").json()["status"] == "rejected"
    assert not (tmp_path / "ws" / "projects" / "demo-app" / "nope.txt").exists()
    assert client.post(f"/approvals/{aid}/approve").status_code == 409, "拒绝后不得再批准"


def test_approve_can_fail_with_controlled_error(client: TestClient, tmp_path: Path) -> None:
    dup = tmp_path / "ws" / "projects" / "demo-app" / "dup.txt"
    dup.parent.mkdir(parents=True, exist_ok=True)
    dup.write_text("existing", encoding="utf-8")

    r = client.post("/file/create", json={"path": "projects/demo-app/dup.txt", "content": "x"})
    aid = r.json()["approval_id"]
    res = client.post(f"/approvals/{aid}/approve")
    assert res.status_code == 409, "执行失败必须受控返回"
    assert "Traceback" not in res.text
    audit = (tmp_path / "ws" / "logs" / "audit.jsonl").read_text(encoding="utf-8")
    assert any('"failed"' in l and aid in l for l in audit.splitlines())
    assert dup.read_text(encoding="utf-8") == "existing", "失败不得破坏既有文件"


def test_concurrent_approvals_isolated(client: TestClient) -> None:
    a = client.post("/files/context/upload", json={"project": "demo-app", "filename": "a.md", "content": "A"})
    b = client.post("/files/context/upload", json={"project": "demo-app", "filename": "b.md", "content": "B"})
    aid, bid = a.json()["approval_id"], b.json()["approval_id"]
    assert client.post(f"/approvals/{aid}/approve").json()["status"] == "executed"
    assert client.post(f"/approvals/{bid}/reject").json()["status"] == "rejected"
    fa = client.get(f"/files/context/{a.json()['file_id']}", params={"project": "demo-app"})
    fb = client.get(f"/files/context/{b.json()['file_id']}", params={"project": "demo-app"})
    assert fa.status_code == 200
    assert fb.status_code == 409 and fb.json()["error"] == "file_rejected"


# ---------- Streaming 浸泡子集（A–F 确定性场景） ----------

def test_soak_a_b_long_and_short_streams(client: TestClient) -> None:
    long_res = client.post(
        "/assistant/chat/stream",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat", "message": "long"},
    )
    events = parse_events(long_res.text)
    tokens = [d for e, d in events if e == "token"]
    assert len(tokens) > 3
    assert events[-1][0] == "finish"
    assert events[-1][1]["reply_chars"] == sum(len(t["text"]) for t in tokens), "内容完整不丢"

    short_res = client.post(
        "/assistant/chat/stream",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat", "message": "x"},
    )
    assert parse_events(short_res.text)[-1][0] == "finish"


def test_soak_c_pre_first_byte_failure_allows_limited_reconnect(client: TestClient) -> None:
    res = client.post(
        "/assistant/chat/stream",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat",
              "message": "x", "fail": "before_first_byte"},
    )
    events = parse_events(res.text)
    assert all(e != "token" for e, _ in events), "首字节前不得有 token"
    err = [d for e, d in events if e == "error"][0]
    assert err["reconnect"] == "allowed"
    assert err["received"] is False


def test_soak_d_post_token_disconnect_forbids_resend_and_keeps_content(client: TestClient) -> None:
    res = client.post(
        "/assistant/chat/stream",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat",
              "message": "x", "fail": "mid_stream"},
    )
    events = parse_events(res.text)
    kinds = [e for e, _ in events]
    assert "token" in kinds
    err_idx = kinds.index("error")
    assert all(k != "token" for k in kinds[err_idx:]), "error 之后禁止再出现 token（无重复请求）"
    assert kinds.count("error") == 1
    err = events[err_idx][1]
    assert err["reconnect"] == "forbidden"
    assert err["keep_chars"] > 0, "已生成内容必须保留"


def test_soak_e_timeout(client: TestClient) -> None:
    res = client.post(
        "/assistant/chat/stream",
        json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat",
              "message": "x", "debug_idle_ms": 1, "debug_sleep_ms": 10},
    )
    err = [d for e, d in parse_events(res.text) if e == "error"][0]
    assert err["code"] == "stream_timeout"
    assert err["message"] == "Streaming timed out."


def test_soak_f_cancel_stops_reading() -> None:
    """直接驱动生成器：收到第一个 token 后置 cancel —— 必须立刻停止，无后续 token。"""
    from app.streaming import stream_chat

    state = {"stop": False}

    async def run():
        out = []
        async for chunk in stream_chat("t" * 100, cancelled=lambda: state["stop"]):
            out.append(chunk)
            state["stop"] = True
        return out

    events = asyncio.run(run())
    assert len(events) == 2, "恰好 1 个 token + 1 个 cancelled 事件"
    assert events[0].startswith("event: token")
    assert '"code": "stream_cancelled"' in events[1]


def test_soak_k_concurrent_streams_distinct_request_ids(client: TestClient) -> None:
    rids = set()
    for _ in range(3):
        res = client.post(
            "/assistant/chat/stream",
            json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat", "message": "x"},
        )
        for e, d in parse_events(res.text):
            if e == "token" and "request_id" in d:
                rids.add(d["request_id"])
                break
    assert len(rids) == 3, "并发流的 requestId 必须可区分（防串扰）"


def test_soak_perf_budget_repeated_streams(client: TestClient) -> None:
    t0 = time.perf_counter()
    for _ in range(20):
        res = client.post(
            "/assistant/chat/stream",
            json={"project": "demo-app", "provider": "deepseek", "model": "deepseek-chat", "message": "x"},
        )
        assert res.status_code == 200
    total = time.perf_counter() - t0
    assert total < 6.0, f"20 次流式请求应在 6s 内，实际 {total:.2f}s（本地预算，非生产容量）"
