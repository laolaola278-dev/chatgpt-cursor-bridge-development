/**
 * Error Diagnostics（Phase 40 起，Phase 41 增强）——Settings 只读诊断页的视图模型。
 *
 * 数据源（由调用方注入）：GET /health · GET /providers/status · GET /providers/health · 本地 metadata。
 * Phase 41 增加：Bridge latency · Provider health（status/连续失败/最后成功失败）·
 *                Streaming（last status / last error code / last duration，均 metadata）。
 * 输出前统一 scrub：api key / sk- / Authorization / Secret / 文件路径 /
 * traceback / stack trace / 原始 Provider response 一律替换为 [scrubbed]。
 * 本模块不发网络请求、不回显凭据、不记录内容。
 */
(function () {
  "use strict";

  const FORBIDDEN_RE =
    /(sk-[A-Za-z0-9_-]{6,}|sk-ant-[A-Za-z0-9_-]{6,}|api[_-]?key|authorization|bearer\s+[A-Za-z0-9._-]{8,}|secret|traceback|stack\s*trace|File "|\.(py|ts|js|pyc):\d+|\/home\/|\/var\/|\/etc\/|C:\\)/i;

  const PROVIDER_HEALTH_FIELDS = [
    "provider", "model", "status", "lastSuccessAt", "lastFailureAt",
    "consecutiveFailures", "latencyMs", "lastErrorCode", "checkedAt",
  ];

  function scrub(value) {
    if (Array.isArray(value)) return value.map(scrub);
    if (value && typeof value === "object") {
      const out = {};
      Object.keys(value).forEach((k) => {
        out[k] = scrub(value[k]);
      });
      return out;
    }
    if (typeof value === "string") {
      return FORBIDDEN_RE.test(value) ? "[scrubbed]" : value;
    }
    return value;
  }

  /**
   * @param {{health?: object|null, providerStatus?: Array, providerHealth?: Array,
   *          streaming?: {lastStatus?: string, lastErrorCode?: string, lastDurationMs?: number},
   *          version?: string, build?: string, storageBytes?: number,
   *          lastBridgeCheck?: number, lastProviderTest?: number, bridgeLatencyMs?: number}} input
   */
  function buildDiagnostics(input) {
    const i = input || {};
    const h = i.health || null;
    const providers = Array.isArray(i.providerStatus) ? i.providerStatus : [];
    const healthList = Array.isArray(i.providerHealth) ? i.providerHealth : [];
    const streaming = i.streaming || {};
    return scrub({
      bridge: {
        status: h && h.status === "ok" ? "connected" : "unreachable",
        version: h ? String(h.version || "—") : "—",
        lastCheck: i.lastBridgeCheck ? new Date(i.lastBridgeCheck).toISOString() : null,
        latencyMs: Number(i.bridgeLatencyMs) >= 0 ? Number(i.bridgeLatencyMs) : null,
      },
      providers: providers.map((p) => ({
        id: String(p.id || "unknown"),
        configured: !!p.configured,
        lastTest: p.lastTest ? new Date(p.lastTest).toISOString() : null,
      })),
      providerHealth: healthList.map((e) => {
        const out = {};
        PROVIDER_HEALTH_FIELDS.forEach((k) => {
          out[k] = e && e[k] !== undefined ? e[k] : null;
        });
        return out;
      }),
      streaming: {
        lastStatus: streaming.lastStatus || null,
        lastErrorCode: streaming.lastErrorCode || null,
        lastDurationMs: Number(streaming.lastDurationMs) >= 0 ? Number(streaming.lastDurationMs) : null,
      },
      extension: {
        version: String(i.version || "—"),
        build: String(i.build || "—"),
        storageBytes: Number(i.storageBytes) || 0,
      },
    });
  }

  const api = { FORBIDDEN_RE, PROVIDER_HEALTH_FIELDS, scrub, buildDiagnostics };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
