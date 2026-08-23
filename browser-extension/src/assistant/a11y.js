/**
 * Accessibility（Phase 40 · Task 6）。
 *
 * - 所有按钮显式 type="button"（buttonAttrs / 各面板 btn() 已落实）
 * - region 必须 role="region" + aria-label；select 必须 aria-label
 * - :focus-visible 焦点样式（FOCUS_CSS 随注入面板一同生效）
 * - auditControls：对注入 HTML 做可访问性自检（缺 type 的按钮、缺 label 的 select）
 * - 不破坏既有 Chat UX 与快捷键（本模块只产出属性与样式，不拦截键盘事件）
 */
(function () {
  "use strict";

  const FOCUS_CSS =
    ":focus-visible{outline:2px solid #5cc8ff;outline-offset:2px;border-radius:2px}";

  /** User Mode 禁止出现的执行类控件（API 表面清单；审计按表面而非全局字符串搜索，避免误伤 Phase 8 审批门控代码）。 */
  const USER_MODE_FORBIDDEN = ["execute", "approve-from-chat", "apply-patch", "auto-fix", "auto-approve", "run-shell"];

  function buttonAttrs(label) {
    return { type: "button", "aria-label": String(label || "button") };
  }

  function regionAttrs(label) {
    return { role: "region", "aria-label": String(label || "region") };
  }

  function selectAttrs(label) {
    return { "aria-label": String(label || "select") };
  }

  /** 把属性对象落到元素上。 */
  function applyAttrs(el, attrs) {
    Object.keys(attrs || {}).forEach((k) => {
      if (k === "type") el.type = attrs[k];
      else el.setAttribute(k, attrs[k]);
    });
    return el;
  }

  /**
   * 注入 HTML 的可访问性审计（开发期 / 测试用）。
   * 返回 {buttons, buttonsMissingType, selects, selectsMissingLabel, ok}
   */
  function auditControls(html) {
    const src = String(html || "");
    const buttons = (src.match(/<button\b[^>]*>/gi) || []);
    const selects = (src.match(/<select\b[^>]*>/gi) || []);
    const buttonsMissingType = buttons.filter((b) => !/\btype\s*=\s*["'](button|submit|reset)["']/i.test(b));
    const selectsMissingLabel = selects.filter((s) => !/\baria-label\s*=/i.test(s) && !/\baria-labelledby\s*=/i.test(s));
    return {
      buttons: buttons.length,
      buttonsMissingType,
      selects: selects.length,
      selectsMissingLabel,
      ok: buttonsMissingType.length === 0 && selectsMissingLabel.length === 0,
    };
  }

  const api = { FOCUS_CSS, USER_MODE_FORBIDDEN, buttonAttrs, regionAttrs, selectAttrs, applyAttrs, auditControls };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
