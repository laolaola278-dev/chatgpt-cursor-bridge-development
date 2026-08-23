/**
 * Observability Metadata（Phase 42 · Task 14）——最小化本地可观测性。
 *
 * 只记录：request count / success / failure / latency / streaming duration /
 *          error code / provider / model（聚合计数 + 有上限的时长样本）。
 * 严禁记录：Prompt / Response / Chat / 文件 / 图片 / 网页内容 / API Key。
 * local only，绝不上传（模块无任何网络原语，测试断言）。
 */
(function () {
  "use strict";

  const OBS_KEY = "ccb_observability_v1";
  const MAX_SAMPLES = 200; // latency / duration 样本上限
  const MAX_CODE_KEYS = 50;

  function loadState(storage) {
    try {
      const raw = storage.getItem(OBS_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (!parsed || typeof parsed !== "object") return freshState();
      return {
        requests: Number(parsed.requests) || 0,
        success: Number(parsed.success) || 0,
        failures: Number(parsed.failures) || 0,
        byCode: parsed.byCode && typeof parsed.byCode === "object" ? parsed.byCode : {},
        byProvider: parsed.byProvider && typeof parsed.byProvider === "object" ? parsed.byProvider : {},
        latencies: Array.isArray(parsed.latencies) ? parsed.latencies.filter(Number.isFinite).slice(-MAX_SAMPLES) : [],
        streamDurations: Array.isArray(parsed.streamDurations) ? parsed.streamDurations.filter(Number.isFinite).slice(-MAX_SAMPLES) : [],
        updatedAt: parsed.updatedAt || null,
      };
    } catch (_) {
      return freshState();
    }
  }

  function freshState() {
    return { requests: 0, success: 0, failures: 0, byCode: {}, byProvider: {}, latencies: [], streamDurations: [], updatedAt: null };
  }

  function saveState(storage, state) {
    try {
      storage.setItem(OBS_KEY, JSON.stringify(state));
      return true;
    } catch (_) {
      return false; // 可观测性失败绝不影响 Chat
    }
  }

  function bump(map, key, cap) {
    const k = String(key || "unknown").slice(0, 60);
    if (Object.keys(map).length >= cap && !(k in map)) return; // 有界：不无限扩张
    map[k] = (map[k] || 0) + 1;
  }

  /**
   * 记录一次请求结果。入参只有元数据 —— 签名里没有内容的位置。
   * @param {{ok: boolean, provider?: string, model?: string, errorCode?: string|null,
   *          latencyMs?: number, streamDurationMs?: number}} entry
   */
  function record(storage, entry) {
    const e = entry || {};
    const state = loadState(storage);
    state.requests += 1;
    if (e.ok) state.success += 1;
    else {
      state.failures += 1;
      if (e.errorCode) bump(state.byCode, e.errorCode, MAX_CODE_KEYS);
    }
    if (e.provider) bump(state.byProvider, e.provider + " · " + (e.model || "?"), MAX_CODE_KEYS);
    if (Number.isFinite(e.latencyMs) && e.latencyMs >= 0) {
      state.latencies.push(Math.round(e.latencyMs));
      if (state.latencies.length > MAX_SAMPLES) state.latencies = state.latencies.slice(-MAX_SAMPLES);
    }
    if (Number.isFinite(e.streamDurationMs) && e.streamDurationMs >= 0) {
      state.streamDurations.push(Math.round(e.streamDurationMs));
      if (state.streamDurations.length > MAX_SAMPLES) state.streamDurations = state.streamDurations.slice(-MAX_SAMPLES);
    }
    state.updatedAt = new Date().toISOString();
    return saveState(storage, state);
  }

  function summarize(storage) {
    const s = loadState(storage);
    const avg = (arr) => (arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : null);
    return {
      requests: s.requests,
      success: s.success,
      failures: s.failures,
      avgLatencyMs: avg(s.latencies),
      avgStreamDurationMs: avg(s.streamDurations),
      // Phase 43：确定性排序 —— count DESC，平局按名称 ASC（稳定 tiebreaker）
      topErrors: Object.keys(s.byCode)
        .map((k) => ({ code: k, count: s.byCode[k] }))
        .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code))
        .slice(0, 5),
      topProviders: Object.keys(s.byProvider)
        .map((k) => ({ provider: k, count: s.byProvider[k] }))
        .sort((a, b) => b.count - a.count || a.provider.localeCompare(b.provider))
        .slice(0, 5),
      updatedAt: s.updatedAt,
    };
  }

  function clearObservability(storage) {
    try {
      // 置 null 而非 removeItem：loadState 读到 null → 安全空态，且语义上「已清空」可被感知
      storage.setItem(OBS_KEY, null);
      return true;
    } catch (_) {
      return false;
    }
  }

  const api = { OBS_KEY, MAX_SAMPLES, record, summarize, clearObservability };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
