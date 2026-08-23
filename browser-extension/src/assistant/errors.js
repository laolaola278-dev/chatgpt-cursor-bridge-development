/**
 * User-Facing Error Taxonomy（Phase 42 · Task 13）。
 *
 * Backend → Extension 使用稳定 error code；UI 使用用户友好文案。
 * 绝不直出：stack / traceback / raw provider error / secret / filesystem path。
 */
(function () {
  "use strict";

  const ERROR_CODES = [
    "BRIDGE_UNAVAILABLE", "BRIDGE_TIMEOUT", "PROVIDER_NOT_CONFIGURED",
    "PROVIDER_AUTH_FAILED", "PROVIDER_RATE_LIMITED", "PROVIDER_UNAVAILABLE",
    "STREAM_INTERRUPTED", "STREAM_TIMEOUT", "STREAM_CANCELLED",
    "CONTEXT_INVALID", "FILE_CONTEXT_EXPIRED", "IMAGE_CONTEXT_EXPIRED",
    "STORAGE_CORRUPTED", "STORAGE_QUOTA", "UNKNOWN_ERROR",
  ];

  // 后端稳定 code → 分类码 + 安全文案（与 backend app/errors.py 一字不差）
  const TAXONOMY = {
    backend_unreachable: ["BRIDGE_UNAVAILABLE", "Backend unreachable."],
    bridge_timeout: ["BRIDGE_TIMEOUT", "Backend unreachable."],
    provider_not_configured: ["PROVIDER_NOT_CONFIGURED", "LLM provider is not configured."],
    invalid_api_key: ["PROVIDER_AUTH_FAILED", "Invalid API key."],
    rate_limit: ["PROVIDER_RATE_LIMITED", "Rate limit reached."],
    provider_unavailable: ["PROVIDER_UNAVAILABLE", "Provider unavailable."],
    stream_incomplete: ["STREAM_INTERRUPTED", "Streaming ended unexpectedly. Please retry."],
    stream_timeout: ["STREAM_TIMEOUT", "Streaming timed out."],
    stream_cancelled: ["STREAM_CANCELLED", "Streaming stopped."],
    context_invalid: ["CONTEXT_INVALID", "Context is invalid."],
    file_expired: ["FILE_CONTEXT_EXPIRED", "File context expired."],
    image_expired: ["IMAGE_CONTEXT_EXPIRED", "Image context expired."],
    storage_corrupted: ["STORAGE_CORRUPTED", "Local storage corrupted."],
    storage_quota: ["STORAGE_QUOTA", "Local storage is full."],
  };

  function toUserError(code) {
    const hit = TAXONOMY[code || ""];
    return hit
      ? { taxonomy: hit[0], message: hit[1], safe: true }
      : { taxonomy: "UNKNOWN_ERROR", message: "Backend unreachable.", safe: true };
  }

  /** 兜底闸：任何携带禁止内容的原始串 → 安全文案（原始内容绝不展示）。 */
  function sanitizeRaw(text) {
    const s = String(text == null ? "" : text);
    if (!s) return "";
    return /(traceback|stack\s*trace|sk-[A-Za-z0-9_-]{6,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|api[_-]?key|authorization|bearer\s+[A-Za-z0-9._-]{8,}|\/home\/|\/etc\/|C:\\|File ")/i.test(s)
      ? "Backend unreachable."
      : s;
  }

  const api = { ERROR_CODES, TAXONOMY, toUserError, sanitizeRaw };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
