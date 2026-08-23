/**
 * Local Usage Analytics（Phase 40 · Task 5）。
 *
 * 规格路径为 src/usage/local-usage.ts；当前扩展为免构建原生 JS 架构（MV3 直接加载、
 * 发布 ZIP 只含运行时 JS），故以 local-usage.js 实现**同一 API**，见 docs/phase-40.md 偏差说明。
 *
 * 只记录匿名、非内容型统计：message count / conversation count / model usage /
 * Context usage / response duration（最多 200 条）/ daily buckets。
 * 记录事件：Message completed · Web/File/Image Context used。
 * 严格不记录：内容 / Prompt / Response / 文件 / 图片 / 页面 / API Key / Token / Secret。
 * 禁止网络上传 —— 本模块没有任何网络原语（后端+扩展测试双重断言）。
 */
(function () {
  "use strict";

  const USAGE_KEY = "ccb_usage_v1";
  const MAX_DURATIONS = 200;
  const CONTEXT_KINDS = ["web", "file", "image"];

  function todayKey(now) {
    const d = new Date(Number(now) || Date.now());
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + m + "-" + day;
  }

  function emptyDay() {
    return { messages: 0, conversations: 0, context: { web: 0, file: 0, image: 0 }, models: {} };
  }

  function loadState(storage) {
    try {
      const raw = storage.getItem(USAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (!parsed || typeof parsed !== "object" || !parsed.daily || !Array.isArray(parsed.durations)) {
        return { daily: {}, durations: [] };
      }
      return parsed;
    } catch (_) {
      return { daily: {}, durations: [] };
    }
  }

  function saveState(storage, state) {
    try {
      storage.setItem(USAGE_KEY, JSON.stringify(state));
      return true;
    } catch (_) {
      return false; // 统计失败不影响 Chat
    }
  }

  function dayOf(state, now) {
    const k = todayKey(now);
    if (!state.daily[k]) state.daily[k] = emptyDay();
    return state.daily[k];
  }

  /* ---------------- 记录点（API 签名里没有"内容"的位置） ---------------- */

  /** Message completed：只记模型与耗时。 */
  function recordMessage(storage, opts) {
    const o = opts || {};
    const state = loadState(storage);
    const day = dayOf(state, o.now);
    day.messages += 1;
    const model = String(o.model || "unknown").slice(0, 60);
    day.models[model] = (day.models[model] || 0) + 1;
    const ms = Number(o.durationMs);
    if (Number.isFinite(ms) && ms >= 0) {
      state.durations.push(Math.round(ms));
      if (state.durations.length > MAX_DURATIONS) {
        state.durations = state.durations.slice(state.durations.length - MAX_DURATIONS);
      }
    }
    return saveState(storage, state);
  }

  function recordConversationCreated(storage, opts) {
    const state = loadState(storage);
    dayOf(state, (opts || {}).now).conversations += 1;
    return saveState(storage, state);
  }

  /** Web / File / Image Context used。 */
  function recordContext(storage, kind, opts) {
    if (!CONTEXT_KINDS.includes(kind)) return false;
    const state = loadState(storage);
    dayOf(state, (opts || {}).now).context[kind] += 1;
    return saveState(storage, state);
  }

  /* ---------------- 汇总（Settings → Your Usage） ---------------- */

  function summarize(storage, now) {
    const state = loadState(storage);
    const n = Number(now) || Date.now();
    const tKey = todayKey(n);

    const total = { messages: 0, conversations: 0, context: { web: 0, file: 0, image: 0 }, models: {} };
    const week = { messages: 0, conversations: 0, context: { web: 0, file: 0, image: 0 } };
    const weekStart = n - 6 * 86400000;

    Object.keys(state.daily).forEach((k) => {
      const d = state.daily[k];
      total.messages += d.messages || 0;
      total.conversations += d.conversations || 0;
      CONTEXT_KINDS.forEach((c) => {
        total.context[c] += (d.context && d.context[c]) || 0;
        const dayDate = new Date(k + "T12:00:00").getTime();
        if (dayDate >= weekStart) week.context[c] += (d.context && d.context[c]) || 0;
      });
      Object.keys(d.models || {}).forEach((m) => {
        total.models[m] = (total.models[m] || 0) + d.models[m];
      });
      const dayDate = new Date(k + "T12:00:00").getTime();
      if (dayDate >= weekStart) {
        week.messages += d.messages || 0;
        week.conversations += d.conversations || 0;
      }
    });

    const today = state.daily[tKey] || emptyDay();
    const durations = state.durations || [];
    const avg = durations.length
      ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
      : null;
    // Phase 43：确定性排序 —— count DESC，平局按模型名 ASC（稳定 tiebreaker，不依赖插入顺序）
    const topModels = Object.keys(total.models)
      .map((m) => ({ model: m, count: total.models[m] }))
      .sort((a, b) => b.count - a.count || a.model.localeCompare(b.model))
      .slice(0, 5);

    return {
      today: { messages: today.messages, conversations: today.conversations },
      week: { messages: week.messages, conversations: week.conversations, context: week.context },
      total: { messages: total.messages, conversations: total.conversations, context: total.context },
      avgResponseMs: avg,
      durationsTracked: durations.length,
      topModels,
    };
  }

  function clearUsage(storage) {
    try {
      storage.removeItem(USAGE_KEY);
      return true;
    } catch (_) {
      return false;
    }
  }

  const api = {
    USAGE_KEY,
    MAX_DURATIONS,
    todayKey,
    recordMessage,
    recordConversationCreated,
    recordContext,
    summarize,
    clearUsage,
  };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
