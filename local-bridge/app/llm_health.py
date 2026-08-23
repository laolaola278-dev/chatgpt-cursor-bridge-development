"""Provider Health Tracker（Phase 41 · Task 4 / Task 5）。

只记录元数据：provider / model / status / lastSuccessAt / lastFailureAt /
consecutiveFailures / latencyMs / lastErrorCode / checkedAt。
绝不记录 Prompt / Response / Chat / File / Image 内容；
绝不返回 API Key / Authorization Header / 原始 Provider 响应 / 内部路径 / traceback。

状态机：healthy →（失败 1–2 次）degraded →（连续失败 ≥3 次）unavailable；
未配置 → not_configured（Phase 34 词表 provider_not_configured 驱动）。
成功一次即恢复 healthy 并清零连续失败。
"""
from __future__ import annotations

import time
from typing import Any

STATUSES = ("healthy", "degraded", "unavailable", "not_configured")

# 封闭错误码词表：任何词表之外的码一律归一为 provider_unavailable，原始错误永不外泄
SAFE_ERROR_CODES = frozenset(
    {
        "invalid_api_key",
        "rate_limit",
        "provider_unavailable",
        "backend_unreachable",
        "stream_timeout",
        "stream_incomplete",
        "stream_cancelled",
        "provider_not_configured",
        "model_not_supported",
        "vision_not_supported",
        "message_required",
        "mode_not_supported",
    }
)

UNAVAILABLE_AFTER = 3


def sanitize_error_code(code: str | None) -> str:
    return code if code in SAFE_ERROR_CODES else "provider_unavailable"


def _now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


class ProviderHealthTracker:
    def __init__(self) -> None:
        self._entries: dict[tuple[str, str], dict[str, Any]] = {}

    def record(
        self,
        provider: str,
        model: str,
        *,
        ok: bool,
        latency_ms: int | None = None,
        error_code: str | None = None,
    ) -> dict[str, Any]:
        key = (str(provider or "unknown"), str(model or "unknown"))
        entry = self._entries.get(key)
        if entry is None:
            entry = {
                "provider": key[0],
                "model": key[1],
                "status": "healthy",
                "lastSuccessAt": None,
                "lastFailureAt": None,
                "consecutiveFailures": 0,
                "latencyMs": None,
                "lastErrorCode": None,
                "checkedAt": None,
            }
            self._entries[key] = entry

        entry["checkedAt"] = _now_iso()
        code = sanitize_error_code(error_code) if error_code else None

        if code == "provider_not_configured":
            entry["status"] = "not_configured"
            entry["lastErrorCode"] = code
            entry["consecutiveFailures"] = 0
        elif ok:
            entry["status"] = "healthy"
            entry["consecutiveFailures"] = 0
            entry["lastSuccessAt"] = entry["checkedAt"]
            if latency_ms is not None:
                entry["latencyMs"] = max(0, int(latency_ms))
        else:
            entry["consecutiveFailures"] += 1
            entry["lastFailureAt"] = entry["checkedAt"]
            entry["lastErrorCode"] = code or "provider_unavailable"
            entry["status"] = (
                "unavailable" if entry["consecutiveFailures"] >= UNAVAILABLE_AFTER else "degraded"
            )
        return entry

    def snapshot(self) -> list[dict[str, Any]]:
        """字段封闭的只读快照（值本身即元数据，无内容可泄露）。"""
        return [dict(e) for _, e in sorted(self._entries.items())]


_STORE: ProviderHealthTracker | None = None


def get_health_tracker() -> ProviderHealthTracker:
    global _STORE
    if _STORE is None:
        _STORE = ProviderHealthTracker()
    return _STORE
