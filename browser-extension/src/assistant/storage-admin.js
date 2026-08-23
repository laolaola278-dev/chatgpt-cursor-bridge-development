/**
 * Local Data Management（Phase 39 · Task 10）—— Settings 里的 Storage Management。
 *
 * 只清理 Extension localStorage 中 **ccb_ 前缀**的键：会话缓存 / Prompt history / Drafts /
 * 附件 metadata / 主题。任何非 ccb_ 前缀的键（例如他处存放的 Provider Key）一律不碰；
 * Provider API Key 本就不在扩展存储里（在 Bridge 的 AES-256-GCM 加密存储中），因此
 * **Clear all 不可能删除 Provider Key**，也不可能触碰 Backend / ApprovalStore / 项目文件。
 *
 * 所有 Clear 操作必须传入返回 true 的 confirm 函数（二次确认门）；
 * 未通过确认 → {removed: 0, refused: true}，什么都不删。
 */
(function () {
  "use strict";

  const CCB_PREFIX = "ccb_";
  const CATEGORIES = {
    conversations: /^ccb_chat_conversation_v1_/,
    prompts: /^ccb_prompt_history_v1$/,
    drafts: /^ccb_draft_/,
    attachments: /^ccb_attach_/,
    theme: /^ccb_theme_v1$/,
  };

  function categorize(key) {
    for (const cat of Object.keys(CATEGORIES)) {
      if (CATEGORIES[cat].test(key)) return cat;
    }
    return String(key).startsWith(CCB_PREFIX) ? "other" : null; // 非 ccb_ 键：永不管理
  }

  /** keys 由调用方提供（浏览器里 = Object.keys(localStorage)），便于测试与隔离。 */
  function computeUsage(storage, keys) {
    const out = { categories: {}, totalBytes: 0, foreignKeys: 0 };
    Object.keys(CATEGORIES).forEach((c) => (out.categories[c] = { count: 0, bytes: 0 }));
    (keys || []).forEach((k) => {
      const cat = categorize(k);
      if (!cat) {
        out.foreignKeys += 1; // 非 ccb_ 键：只计数，永不触碰
        return;
      }
      let bytes = 0;
      try {
        bytes = String(storage.getItem(k) || "").length * 2; // UTF-16 近似
      } catch (_) {
        bytes = 0;
      }
      if (out.categories[cat]) {
        out.categories[cat].count += 1;
        out.categories[cat].bytes += bytes;
      }
      out.totalBytes += bytes;
    });
    return out;
  }

  function clearCategory(storage, keys, category, confirmFn) {
    if (typeof confirmFn !== "function" || confirmFn() !== true) {
      return { removed: 0, refused: true };
    }
    if (!CATEGORIES[category]) return { removed: 0, refused: true };
    let removed = 0;
    (keys || []).forEach((k) => {
      if (CATEGORIES[category].test(k)) {
        try {
          storage.removeItem(k);
          removed += 1;
        } catch (_) {
          /* 单项失败不中断整体 */
        }
      }
    });
    return { removed, refused: false };
  }

  /** Clear all：仅删除 ccb_* 键；confirm 必须二次确认；外部键一个都不动。 */
  function clearAll(storage, keys, confirmFn) {
    if (typeof confirmFn !== "function" || confirmFn() !== true) {
      return { removed: 0, refused: true };
    }
    let removed = 0;
    (keys || []).forEach((k) => {
      if (String(k).startsWith(CCB_PREFIX)) {
        try {
          storage.removeItem(k);
          removed += 1;
        } catch (_) {
          /* noop */
        }
      }
    });
    return { removed, refused: false };
  }

  const api = { CCB_PREFIX, CATEGORIES, categorize, computeUsage, clearCategory, clearAll };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
