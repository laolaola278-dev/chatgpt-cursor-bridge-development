/**
 * Theme System（Phase 39 · Task 9）：Light / Dark / System。
 *
 * - localStorage 持久化（ccb_theme_v1），刷新后恢复
 * - 通过 data-theme 属性管理，覆盖全部 UI 表面（见 THEME_SURFACES）
 * - 只改外观：不影响 Chat 数据、不影响 Backend、不触碰任何审批状态
 */
(function () {
  "use strict";

  const THEME_KEY = "ccb_theme_v1";
  const MODES = ["light", "dark", "system"];

  const THEME_SURFACES = [
    "chat-bubbles", "markdown", "code-blocks", "settings", "dialog",
    "composer", "search", "folder", "tags", "share-preview",
  ];

  function resolveTheme(mode, prefersDark) {
    if (mode === "dark") return "dark";
    if (mode === "light") return "light";
    return prefersDark ? "dark" : "light"; // system
  }

  function loadTheme(storage) {
    try {
      const v = storage.getItem(THEME_KEY);
      return MODES.includes(v) ? v : "system";
    } catch (_) {
      return "system";
    }
  }

  function saveTheme(storage, mode) {
    if (!MODES.includes(mode)) return false;
    try {
      storage.setItem(THEME_KEY, mode);
      return true;
    } catch (_) {
      return false;
    }
  }

  /** docLike: {dataset: {}} 即可（真实环境传 document.documentElement）。返回解析后的主题。 */
  function applyTheme(docLike, mode, prefersDark) {
    const resolved = resolveTheme(mode, prefersDark);
    if (docLike && docLike.dataset) docLike.dataset.theme = resolved;
    return resolved;
  }

  function nextMode(mode) {
    return mode === "light" ? "dark" : mode === "dark" ? "system" : "light";
  }

  const api = { THEME_KEY, MODES, THEME_SURFACES, resolveTheme, loadTheme, saveTheme, applyTheme, nextMode };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
