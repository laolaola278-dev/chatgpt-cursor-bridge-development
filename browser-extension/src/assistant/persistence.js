/**
 * Message Persistence + Conversation Integrity（Phase 38 起，Phase 41/42 增强）。
 *
 * Key: ccb_chat_conversation_v1_<conversationId>
 * 限制：≤200 条消息 / ≤512KB（超限裁剪最旧）；quota exceeded 不崩溃（ok:false 降级）。
 * 净化：api_key / authorization / secret 类键整体丢弃；疑似密钥值 [redacted]。
 * Phase 42 完整性：坏消息跳过、branches 损坏重建、message id 冲突去重、
 * 单会话损坏不波及其他会话；Backend Conversation Storage 从不修改。
 */
(function () {
  "use strict";

  const KEY_PREFIX = "ccb_chat_conversation_v1_";
  const MAX_MESSAGES = 200;
  const MAX_BYTES = 512 * 1024;

  const FORBIDDEN_KEY_RE = /(api[_-]?key|authorization|secret|password|credential|provider[_-]?token)/i;
  const SECRET_VALUE_RE =
    /(sk-[A-Za-z0-9_-]{8,}|sk-ant-[A-Za-z0-9_-]{8,}|bearer\s+[A-Za-z0-9._\-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i;

  function convKey(conversationId) {
    return KEY_PREFIX + String(conversationId).replace(/[^a-zA-Z0-9_-]/g, "_");
  }

  function sanitize(value) {
    if (Array.isArray(value)) return value.map(sanitize);
    if (value && typeof value === "object") {
      const out = {};
      for (const k of Object.keys(value)) {
        if (FORBIDDEN_KEY_RE.test(k)) continue;
        out[k] = sanitize(value[k]);
      }
      return out;
    }
    if (typeof value === "string" && SECRET_VALUE_RE.test(value)) return "[redacted]";
    return value;
  }

  /** Phase 42 · 会话完整性修复：幂等，绝不删除整个会话。 */
  function repairConversation(state) {
    if (!state || typeof state !== "object") return null;
    if (!Array.isArray(state.messages)) state.messages = [];

    // 1) 坏消息跳过（非对象 / 无 role）
    state.messages = state.messages.filter(
      (m) => m && typeof m === "object" && (m.role === "user" || m.role === "assistant")
    );

    // 2) message id 冲突去重（保留先出现的，后来的坏 id 重命名而不是丢弃内容）
    const seen = new Set();
    state.messages = state.messages.map((m) => {
      const id = String(m.id || "");
      if (!id) return Object.assign({}, m, { id: "m_repaired_" + seen.size });
      if (seen.has(id)) return Object.assign({}, m, { id: id + "_dup" + seen.size });
      seen.add(id);
      return m;
    });

    // 3) assistant 分支损坏 → 从 text 安全重建
    state.messages = state.messages.map((m) => {
      if (m.role !== "assistant") return m;
      if (!Array.isArray(m.branches) || m.branches.length === 0) {
        return Object.assign({}, m, {
          branches: [{ id: (m.id || "m") + "_br0", text: String(m.text == null ? "" : m.text), createdAt: m.ts || null }],
        });
      }
      const branches = m.branches.filter((b) => b && typeof b === "object").map((b) => ({
        id: String(b.id || "br"),
        text: String(b.text == null ? "" : b.text),
        createdAt: b.createdAt || null,
      }));
      return Object.assign({}, m, { branches: branches.length ? branches : [{ id: m.id + "_br0", text: String(m.text || ""), createdAt: null }] });
    });

    // 4) selectedBranches 越界纠正
    if (!state.selectedBranches || typeof state.selectedBranches !== "object") state.selectedBranches = {};
    state.messages.forEach((m) => {
      if (m.role !== "assistant") return;
      const idx = state.selectedBranches[m.id];
      if (!Number.isInteger(idx) || idx < 0 || idx >= m.branches.length) {
        state.selectedBranches[m.id] = 0;
      }
    });

    // 5) 截断（保留最新）
    if (state.messages.length > MAX_MESSAGES) {
      state.messages = state.messages.slice(state.messages.length - MAX_MESSAGES);
    }
    return state;
  }

  function saveConversation(storage, conversationId, state) {
    try {
      let messages = Array.isArray(state && state.messages) ? state.messages.slice() : [];
      if (messages.length > MAX_MESSAGES) messages = messages.slice(messages.length - MAX_MESSAGES);
      const payload = sanitize(Object.assign({}, state, { messages }));
      let json = JSON.stringify(payload);
      while (json.length > MAX_BYTES && payload.messages.length > 1) {
        payload.messages.shift();
        json = JSON.stringify(payload);
      }
      storage.setItem(convKey(conversationId), json);
      return { ok: true, messages: payload.messages.length };
    } catch (_) {
      return { ok: false }; // quota exceeded / 序列化失败 → 降级，不崩溃
    }
  }

  function loadConversation(storage, conversationId) {
    try {
      const raw = storage.getItem(convKey(conversationId));
      if (raw == null) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.messages)) return null;

      const state = repairConversation(parsed);
      if (!state) return null;

      // 刷新时未完成的 stream → interrupted（等待用户手动 Retry / Continue）
      let interrupted = false;
      state.messages = state.messages.map((m) => {
        if (m.status === "streaming") {
          interrupted = true;
          return Object.assign({}, m, { status: "interrupted", streamInterrupted: true });
        }
        return m;
      });
      state.streamInterrupted = interrupted || !!state.streamInterrupted;
      return state;
    } catch (_) {
      return null; // 损坏 → null（原数据保留，由迁移层决定是否修复）
    }
  }

  function clearConversation(storage, conversationId) {
    try {
      storage.removeItem(convKey(conversationId));
    } catch (_) {
      /* noop */
    }
  }

  function getLastUserMessage(state) {
    const users = ((state && state.messages) || []).filter((m) => m && m.role === "user");
    return users.length ? users[users.length - 1].text : "";
  }

  function safeSaveDraft(composer, storage, conversationId, text) {
    try {
      return composer.saveDraft(storage, conversationId, text);
    } catch (_) {
      return false;
    }
  }

  const api = {
    KEY_PREFIX,
    MAX_MESSAGES,
    MAX_BYTES,
    convKey,
    sanitize,
    repairConversation,
    saveConversation,
    loadConversation,
    clearConversation,
    getLastUserMessage,
    safeSaveDraft,
  };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
