"""User-Facing Error Taxonomy（Phase 42 · Task 13）。

Backend → Extension 使用稳定 error code（小写下划线，沿用 Phase 34 词表）；
每个 code 映射到用户友好的分类码（大写下划线）与安全文案。
绝不直出：stack / traceback / raw provider error / secret / filesystem path。
"""
from __future__ import annotations

# 内部 code → (TAXONOMY, 安全文案)
TAXONOMY: dict[str, tuple[str, str]] = {
    "backend_unreachable": ("BRIDGE_UNAVAILABLE", "Backend unreachable."),
    "bridge_timeout": ("BRIDGE_TIMEOUT", "Backend unreachable."),
    "provider_not_configured": ("PROVIDER_NOT_CONFIGURED", "LLM provider is not configured."),
    "invalid_api_key": ("PROVIDER_AUTH_FAILED", "Invalid API key."),
    "rate_limit": ("PROVIDER_RATE_LIMITED", "Rate limit reached."),
    "provider_unavailable": ("PROVIDER_UNAVAILABLE", "Provider unavailable."),
    "stream_incomplete": ("STREAM_INTERRUPTED", "Streaming ended unexpectedly. Please retry."),
    "stream_timeout": ("STREAM_TIMEOUT", "Streaming timed out."),
    "stream_cancelled": ("STREAM_CANCELLED", "Streaming stopped."),
    "context_invalid": ("CONTEXT_INVALID", "Context is invalid."),
    "file_expired": ("FILE_CONTEXT_EXPIRED", "File context expired."),
    "image_expired": ("IMAGE_CONTEXT_EXPIRED", "Image context expired."),
    "storage_corrupted": ("STORAGE_CORRUPTED", "Local storage corrupted."),
    "storage_quota": ("STORAGE_QUOTA", "Local storage is full."),
}

UNKNOWN = ("UNKNOWN_ERROR", "Backend unreachable.")


def taxonomy_for(code: str | None) -> str:
    return TAXONOMY.get(code or "", UNKNOWN)[0]


def safe_message_for(code: str | None) -> str:
    return TAXONOMY.get(code or "", UNKNOWN)[1]
