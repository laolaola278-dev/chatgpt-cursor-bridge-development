/**
 * Extension Readiness Indicator（Phase 42 · Task 6）。
 *
 * Settings / Diagnostics 的 System Status：Bridge / Provider / Storage / Extension
 * 四灯 + overall + canChat，让用户一眼判断「现在能不能正常聊天」。
 * 只输出状态词（Ready / Degraded / Not configured / Error），不展示内部技术细节。
 * Refresh Status 只返回意图；**绝不自动执行修复**。
 */
(function () {
  "use strict";

  const COMPONENTS = ["bridge", "provider", "storage", "extension"];
  const STATES = ["ready", "degraded", "not_configured", "error"];

  /**
   * @param {{bridge?: "online"|"offline"|"timeout", provider?: "ready"|"not_configured"|"invalid",
   *          storage?: {ok?: boolean, quota?: boolean}}} input
   */
  function buildSystemStatus(input) {
    const i = input || {};
    const bridge =
      i.bridge === "online" ? "ready" : i.bridge === "timeout" ? "degraded" : "error";
    const provider =
      i.provider === "ready" ? "ready" : i.provider === "not_configured" ? "not_configured" : "error";
    const storage =
      i.storage && i.storage.ok === false
        ? i.storage.quota ? "degraded" : "error"
        : "ready";
    const extension = "ready"; // 本模块能运行 = 扩展自身就绪

    const parts = { bridge, provider, storage, extension };
    const values = COMPONENTS.map((c) => parts[c]);
    const overall =
      values.every((v) => v === "ready") ? "ready"
        : values.some((v) => v === "error") ? "error"
        : "degraded";
    // 聊天可用条件：扩展就绪 +（Bridge 就绪 或 Provider 已配置走本地链路）——保守起见要求 bridge 非 error
    const canChat = extension === "ready" && bridge !== "error";

    return {
      components: parts,
      overall,
      canChat,
      label:
        overall === "ready" ? "Ready"
          : overall === "degraded" ? "Degraded"
          : overall === "error" ? "Error" : "Not configured",
    };
  }

  /** Refresh：纯意图，由 UI 层重新探测 /health 与 providers；不自动修复。 */
  function refreshIntent() {
    return { intent: "refresh-status", manual: true, autoFix: false };
  }

  /**
   * Provider Failover Boundary（Phase 42 · Task 12）。
   * Provider 不可用时只给**手动**选项：Retry / Open Settings / 手动换 Provider·Model。
   * 严禁自动切换 Provider / 自动切换 Model / 自动重发完整付费请求 / 自动降级模型 /
   * 自动修改 Provider 配置 —— 本模块不存在任何这类函数（测试按表面断言）。
   */
  function failoverOptions() {
    return {
      actions: ["retry", "open-settings", "select-provider-manually"],
      manual: true,
      autoSwitchProvider: false,
      autoSwitchModel: false,
      autoRetryFullRequest: false,
    };
  }

  const api = { COMPONENTS, STATES, buildSystemStatus, refreshIntent, failoverOptions };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
