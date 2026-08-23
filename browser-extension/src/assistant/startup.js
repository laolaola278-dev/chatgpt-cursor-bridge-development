/**
 * Startup Recovery（Phase 42 · Task 7）。
 *
 * 任何单一模块失败（Bridge 未启动 / 不可访问 / Provider 未配置或 invalid /
 * Backend 超时 / localStorage 损坏 / 会话缓存损坏）都**不能**导致整个扩展白屏。
 * 每个模块独立 try/catch + 安全回退；用户可选 Retry / Open Settings / Recovery Center。
 * 禁止：Auto Fix / Shell / 自动修改配置 / 自动修改源码。
 */
(function () {
  "use strict";

  const RECOVERY_INTENTS = ["retry", "open-settings", "recovery-center"];

  /** 把任意初始化函数包成不会抛的安全单元。失败返回 fallback + 安全错误码。 */
  function safeInit(name, fn, fallback) {
    try {
      const value = fn();
      return { name, ok: true, value };
    } catch (e) {
      return {
        name,
        ok: false,
        value: fallback === undefined ? null : fallback,
        error: classifyStartupError(e),
      };
    }
  }

  function classifyStartupError(e) {
    const msg = String((e && e.message) || e || "");
    if (/quota/i.test(msg)) return "STORAGE_QUOTA";
    if (/json|parse|corrupt/i.test(msg)) return "STORAGE_CORRUPTED";
    if (/timeout/i.test(msg)) return "BRIDGE_TIMEOUT";
    if (/network|fetch|unreachable/i.test(msg)) return "BRIDGE_UNAVAILABLE";
    return "UNKNOWN_ERROR"; // 不暴露原始错误对象
  }

  /**
   * 启动体检：逐项探测，单项失败不影响其余项。
   * @param probes {bridge?: () => boolean, storage?: () => boolean, conversations?: () => boolean, provider?: () => boolean}
   */
  function startupChecks(probes) {
    const p = probes || {};
    const results = [
      safeInit("bridge", () => (p.bridge ? p.bridge() : true), false),
      safeInit("storage", () => (p.storage ? p.storage() : true), false),
      safeInit("conversations", () => (p.conversations ? p.conversations() : true), []),
      safeInit("provider", () => (p.provider ? p.provider() : true), false),
    ];
    // 两层语义：r.ok = 探测未崩溃（值=false 是业务状态，不是错误）；
    // allOk/failed = 崩溃 或 显式返回 false（未就绪）都必须给出恢复意图。
    const notReady = (r) => !r.ok || r.value === false;
    return {
      results,
      allOk: results.every((r) => !notReady(r)),
      failed: results.filter(notReady).map((r) => r.name),
      intents: RECOVERY_INTENTS.slice(),
    };
  }

  /** 损坏的会话缓存：跳过坏条目而不是整体失败（配合 persistence.repairConversation）。 */
  function recoverConversationList(loadOne, conversationIds) {
    const good = [];
    const bad = [];
    (conversationIds || []).forEach((id) => {
      const conv = safeInit("conversation:" + id, () => loadOne(id), null);
      if (conv.ok && conv.value) good.push(conv.value);
      else bad.push(id);
    });
    return { good, bad };
  }

  const api = { RECOVERY_INTENTS, safeInit, classifyStartupError, startupChecks, recoverConversationList };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
