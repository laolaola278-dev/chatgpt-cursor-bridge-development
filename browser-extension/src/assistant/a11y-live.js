/**
 * UI / Accessibility 增强（Phase 45 · Task 9）——aria-live · focus trap · 状态语义。
 *
 * 与 a11y.js（属性助手 / auditControls）并列的**新模块**，不改动既有实现。
 * 重点：Streaming 状态必须对辅助技术可理解（aria-live 播报 + 明确语义）。
 * 全部为纯逻辑/属性生成，不接管任何键盘语义（Escape / Enter 语义仍由既有模块负责）。
 */
(function () {
  "use strict";

  /** 状态播报区域属性：polite 不打断用户，streaming 变化可被读屏感知。 */
  function liveRegionAttrs() {
    return { role: "status", "aria-live": "polite", "aria-atomic": "true" };
  }

  /** Streaming 状态 → 辅助技术友好的完整句子（与 streaming.statusLabel 语义一致）。 */
  function streamAnnouncement(status, extra) {
    const e = extra || {};
    switch (status) {
      case "connecting":
        return "正在连接，等待首个响应…";
      case "receiving":
        return "正在接收回复…" + (e.receivedTokens ? "（已收到 " + e.receivedTokens + " 段）" : "");
      case "completed":
        return "回复完成。";
      case "interrupted":
        return "Streaming 中断。已保留部分内容，可手动 Retry 或 Continue。";
      case "cancelled":
        return "已停止生成。已保留部分内容。";
      case "failed":
        return "请求失败：" + (e.safeMessage || "Backend unreachable.") + " 可手动重试。";
      default:
        return "";
    }
  }

  /** Dialog 属性：role=dialog + aria-modal + 可访问名称。 */
  function dialogAttrs(label) {
    return { role: "dialog", "aria-modal": "true", "aria-label": String(label || "dialog") };
  }

  /**
   * 焦点陷阱的 Tab 环绕逻辑（纯函数）：
   * 在首个元素上 Shift+Tab → 跳到末尾；在末尾元素上 Tab → 跳到开头。
   */
  function focusTrapKeydown(event, position) {
    const p = position || {};
    const key = event && event.key;
    if (key !== "Tab") return null;
    if (event.shiftKey && p.atFirst) return "focus-last";
    if (!event.shiftKey && p.atLast) return "focus-first";
    return null;
  }

  /** Dialog 的 Escape 语义：只关闭 dialog（不触发其他全局行为）。 */
  function dialogEscapeIntent() {
    return { intent: "close-dialog", manual: true, globalSideEffect: false };
  }

  /* 三态文案：loading / empty / error —— 对辅助技术一致可读。 */

  function loadingStateText(what) {
    return "正在加载" + (what ? " " + what : "") + "…";
  }

  function emptyStateText(what, hint) {
    return "暂无" + (what || "内容") + "。" + (hint || "");
  }

  function errorStateText(safeMessage, recoverable) {
    const base = safeMessage || "Backend unreachable.";
    return base + (recoverable === false ? "" : " 可通过 Retry / Settings / Recovery Center 处理。");
  }

  const api = {
    liveRegionAttrs,
    streamAnnouncement,
    dialogAttrs,
    focusTrapKeydown,
    dialogEscapeIntent,
    loadingStateText,
    emptyStateText,
    errorStateText,
  };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
