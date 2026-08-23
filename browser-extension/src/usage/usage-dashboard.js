/**
 * Usage Dashboard（Phase 45 · Task 8）——本地使用统计的聚合视图。
 *
 * 在 local-usage.js 的存储（ccb_usage_v1）之上提供 Today / 7 Days / 30 Days / All Time
 * 的聚合展示：Messages / Conversations / Context usage / Avg response / Model usage / Daily activity。
 *
 * 铁律：
 * - **只读模块**：源码中不存在任何写入类存储调用（测试按源码断言）
 * - local only，零网络，零内容采集（存储结构本身就不含内容）
 * - 样本上限沿用 local-usage 的 200 条；排序确定性（count DESC，平局名称 ASC）
 */
(function () {
  "use strict";

  const USAGE_KEY = "ccb_usage_v1";
  const RANGES = ["today", "7d", "30d", "all"];

  function _load(storage) {
    try {
      const raw = storage.getItem(USAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (!parsed || typeof parsed !== "object" || typeof parsed.daily !== "object") {
        return { daily: {}, durations: [] };
      }
      return {
        daily: parsed.daily,
        durations: Array.isArray(parsed.durations) ? parsed.durations.filter(Number.isFinite) : [],
      };
    } catch (_) {
      return { daily: {}, durations: [] };
    }
  }

  function _dateKey(ts) {
    const d = new Date(Number(ts) || Date.now());
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function _rangeStart(range, now) {
    const n = Number(now) || Date.now();
    if (range === "today") return new Date(_dateKey(n) + "T00:00:00").getTime();
    if (range === "7d") return n - 6 * 86400000;
    if (range === "30d") return n - 29 * 86400000;
    return 0;
  }

  /**
   * 聚合视图。range ∈ RANGES。
   * 返回字段全部为计数/时长/名称 —— 没有任何内容字段。
   */
  function buildDashboard(storage, now, range) {
    const r = RANGES.includes(range) ? range : "all";
    const state = _load(storage);
    const start = _rangeStart(r, now);

    let messages = 0;
    let conversations = 0;
    const context = { web: 0, file: 0, image: 0 };
    const models = {};
    const dailyActivity = [];

    Object.keys(state.daily)
      .sort()
      .forEach((dateKey) => {
        const dayStart = new Date(dateKey + "T12:00:00").getTime();
        const d = state.daily[dateKey] || {};
        const dayMessages = Number(d.messages) || 0;
        const dayConvs = Number(d.conversations) || 0;
        const dayContext = d.context || {};
        if (r === "today") {
          if (dateKey !== _dateKey(now)) return;
        } else if (dayStart < start) {
          return;
        }
        messages += dayMessages;
        conversations += dayConvs;
        ["web", "file", "image"].forEach((k) => (context[k] += Number(dayContext[k]) || 0));
        Object.keys(d.models || {}).forEach((m) => {
          models[m] = (models[m] || 0) + (Number(d.models[m]) || 0);
        });
        dailyActivity.push({ date: dateKey, messages: dayMessages, conversations: dayConvs });
      });

    const durations = state.durations || [];
    const avgResponseMs = durations.length
      ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
      : null;

    const topModels = Object.keys(models)
      .map((m) => ({ model: m, count: models[m] }))
      .sort((a, b) => b.count - a.count || a.model.localeCompare(b.model))
      .slice(0, 5);

    return {
      range: r,
      messages,
      conversations,
      context,
      avgResponseMs,
      trackedDurations: durations.length,
      topModels,
      dailyActivity: dailyActivity.slice(-31), // 视图上限：最近 31 天
    };
  }

  const api = { USAGE_KEY, RANGES, buildDashboard };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
