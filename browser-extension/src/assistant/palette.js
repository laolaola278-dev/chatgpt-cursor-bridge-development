/**
 * Command Palette（Phase 39 · Task 8）。
 *
 * Ctrl+K 打开；命令只产出**意图**（intent），由调用方在 UI 层执行 ——
 * 面板本身从不自动执行 Tool、从不自动批准、从不触碰 ApprovalStore。
 *
 * 已修复并测试的要点：
 * - document 双监听：handleGlobalKeyDown 与 handlePaletteKey 职责分离，避免重复触发
 * - 快捷键触发后立即关闭（命令返回 autoClose: true）
 * - Escape：面板打开时关闭面板；未打开时不做任何事（不误停 streaming）
 * - 输入框获得焦点时：普通按键一律忽略，只有组合键（Ctrl+K）生效
 * - Streaming 状态下 Stop Generation 才可见；非 streaming 时该命令不存在
 * - 快捷键可配置：rebind() 校验后返回新绑定，非法输入返回 null
 */
(function () {
  "use strict";

  const COMMANDS = [
    { id: "new-chat", label: "New Chat", autoClose: true },
    { id: "search-conversations", label: "Search Conversation", autoClose: true },
    { id: "open-settings", label: "Open Settings", autoClose: true },
    { id: "toggle-context", label: "Toggle Context", autoClose: true },
    { id: "toggle-theme", label: "Toggle Dark Mode", autoClose: true },
    { id: "stop-generation", label: "Stop Generation", autoClose: true, requiresStreaming: true },
  ];

  const DEFAULT_BINDINGS = { open: "ctrl+k" };
  const BINDING_RE = /^(ctrl\+)?(shift\+)?([a-z0-9]|escape|enter|\/)$/i;

  function parseBinding(combo) {
    const s = String(combo || "").trim().toLowerCase();
    if (!BINDING_RE.test(s)) return null;
    const parts = s.split("+");
    const key = parts.pop();
    return { ctrl: parts.includes("ctrl"), shift: parts.includes("shift"), key };
  }

  function matchesBinding(event, combo) {
    const b = typeof combo === "string" ? parseBinding(combo) : combo;
    if (!b || !event) return false;
    const key = String(event.key || "").toLowerCase();
    return key === b.key && !!event.ctrlKey === b.ctrl && !!event.shiftKey === b.shift;
  }

  /** 全局监听（document 层）：只在「组合键打开」时响应；输入框里的普通按键被忽略。 */
  function handleGlobalKeyDown(event, opts) {
    const o = opts || {};
    const bindings = o.bindings || DEFAULT_BINDINGS;
    if (matchesBinding(event, bindings.open)) return "open";
    return null; // 其余一切（含输入框内的单键）都不触发面板
  }

  /** 面板自身监听：Escape 关闭；Enter 选中当前项（由 UI 传入 selectedId）。 */
  function handlePaletteKey(event, opts) {
    const o = opts || {};
    const key = String((event && event.key) || "").toLowerCase();
    if (key === "escape") return { action: "close" };
    if (key === "enter" && o.selectedId) return executeCommand(o.selectedId, o);
    return null;
  }

  /** streaming 时 Stop Generation 才可见；命令永远只是意图。 */
  function visibleCommands(opts) {
    const o = opts || {};
    return COMMANDS.filter((c) => !c.requiresStreaming || !!o.streaming);
  }

  function executeCommand(id, opts) {
    const cmd = COMMANDS.find((c) => c.id === id);
    if (!cmd) return null;
    const o = opts || {};
    if (cmd.requiresStreaming && !o.streaming) return null; // Stop 只停当前流：非 streaming 时不可执行
    return { intent: cmd.id, label: cmd.label, autoClose: !!cmd.autoClose, executedBy: "user" };
  }

  /** 可配置快捷键：校验通过返回新绑定对象，非法返回 null（原绑定不变）。 */
  function rebind(bindings, action, combo) {
    if (action !== "open") return null;
    if (!parseBinding(combo)) return null;
    return Object.assign({}, bindings, { open: String(combo).trim().toLowerCase() });
  }

  const api = {
    COMMANDS,
    DEFAULT_BINDINGS,
    parseBinding,
    matchesBinding,
    handleGlobalKeyDown,
    handlePaletteKey,
    visibleCommands,
    executeCommand,
    rebind,
  };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
