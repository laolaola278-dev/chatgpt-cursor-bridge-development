/**
 * Smart Composer（Phase 37 · Task 3 / Task 4）——全部本地，零后端上传。
 *
 * - Prompt history：最近 20 条，localStorage 持久化；**疑似 Secret 的内容拒绝入库**
 * - Draft auto-save：按 Conversation 保存草稿，刷新可恢复，可清除
 * - Token estimate：纯本地近似（CJK ≈ 1 token/字，其余 ≈ 4 chars/token），不调外部 API
 * - 快捷键：Enter 发送 / Shift+Enter 换行 / Ctrl+Enter 发送 / Escape 停止当前 Streaming
 *   （本模块只把按键**映射为意图**，从不直接执行 Tool / 批准 Proposal）
 * - 附件 chips：文件名 / 大小 / 可移除；预览绝不自动发送 Context
 */
(function () {
  "use strict";

  const HISTORY_KEY = "ccb_prompt_history_v1";
  const MAX_HISTORY = 20;

  // 命中任意一条即视为疑似密钥：绝不写入 localStorage / 绝不上行
  const SECRET_RE =
    /(sk-[A-Za-z0-9_-]{8,}|sk-ant-[A-Za-z0-9_-]{8,}|api[_-]?key\s*[:=]\s*["']?\S{8,}|bearer\s+[A-Za-z0-9._\-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|xox[baprs]-[A-Za-z0-9-]{8,})/i;

  function looksLikeSecret(text) {
    return SECRET_RE.test(String(text || ""));
  }

  /** 返回新的历史数组（纯函数，便于测试）。疑似 Secret 直接拒收。 */
  function pushHistory(list, prompt) {
    const text = String(prompt || "").trim();
    if (!text) return list.slice(0, MAX_HISTORY);
    if (looksLikeSecret(text)) return list.slice(0, MAX_HISTORY);
    return [text, ...list.filter((p) => p !== text)].slice(0, MAX_HISTORY);
  }

  function loadHistory(storage) {
    try {
      const raw = storage.getItem(HISTORY_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((p) => typeof p === "string" && !looksLikeSecret(p)).slice(0, MAX_HISTORY);
    } catch (_) {
      return [];
    }
  }

  function saveHistory(storage, list) {
    try {
      storage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, MAX_HISTORY)));
    } catch (_) {
      /* 存储不可用时静默降级：历史只是便利，不是功能 */
    }
  }

  function draftKey(conversationId) {
    return "ccb_draft_" + String(conversationId).replace(/[^a-zA-Z0-9_-]/g, "_");
  }

  function saveDraft(storage, conversationId, text) {
    if (looksLikeSecret(text)) return false; // 草稿同样不保存疑似密钥
    try {
      storage.setItem(draftKey(conversationId), String(text == null ? "" : text));
      return true;
    } catch (_) {
      return false;
    }
  }

  function loadDraft(storage, conversationId) {
    try {
      const v = storage.getItem(draftKey(conversationId));
      return v == null ? "" : v;
    } catch (_) {
      return "";
    }
  }

  function clearDraft(storage, conversationId) {
    try {
      storage.removeItem(draftKey(conversationId));
    } catch (_) {
      /* noop */
    }
  }

  /** 本地 token 近似：CJK 每字约 1 token，其余约 4 chars/token。不联网、不发送文本。 */
  function estimateTokens(text) {
    const s = String(text || "");
    const cjk = (s.match(/[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
    const rest = s.length - cjk;
    return cjk + Math.ceil(rest / 4);
  }

  function describeCount(text) {
    const s = String(text || "");
    return s.length + " chars · ~" + estimateTokens(s) + " tokens";
  }

  /**
   * 把 keydown 映射为意图。返回值只可能是：
   *   "send" | "newline" | "stop" | null
   * 永远不会是 execute / approve / apply —— 快捷键不触碰任何安全边界。
   */
  function handleKeyDown(event, opts) {
    const streaming = !!(opts && opts.streaming);
    const key = event && event.key;
    if (key === "Enter") {
      if (event.shiftKey) return "newline";
      return "send"; // 含 Ctrl/Meta+Enter：同样是发送意图，别无其他
    }
    if (key === "Escape") {
      return streaming ? "stop" : null; // 只停止当前 Streaming，其余一概不做
    }
    return null;
  }

  /** 附件 → chips 的纯映射（文件名 / 大小 / 类型）。移除由调用方处理。 */
  function buildAttachmentChips(attachments) {
    return (attachments || []).map((a) => ({
      id: a.id,
      label: a.filename || a.name || "attachment",
      sizeText: formatSize(a.size),
      kind: a.kind || "file", // file | image
    }));
  }

  function formatSize(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    return (n / 1024 / 1024).toFixed(2) + " MB";
  }

  const api = {
    HISTORY_KEY,
    MAX_HISTORY,
    looksLikeSecret,
    pushHistory,
    loadHistory,
    saveHistory,
    saveDraft,
    loadDraft,
    clearDraft,
    estimateTokens,
    describeCount,
    handleKeyDown,
    buildAttachmentChips,
    formatSize,
  };

  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
