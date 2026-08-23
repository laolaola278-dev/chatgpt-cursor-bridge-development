/**
 * Chat Search & Knowledge Navigation（Phase 39 · Task 1）。
 *
 * 只搜索 Extension 本地数据：会话标题 + User/Assistant 消息。
 * 不请求 Backend、不上传关键词、不上传聊天内容、不调用 LLM —— 全部纯函数。
 * 高亮用 <mark>：先转义再包裹，查询串本身也被转义，杜绝 HTML 注入。
 */
(function () {
  "use strict";

  const TIME_FILTERS = ["all", "today", "7d", "30d"];
  const SNIPPET_RADIUS = 60;

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function escapeRe(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  /** 安全高亮：分段转义 + <mark> 包裹原文匹配段。查询含 < > & 也安全。 */
  function highlight(text, query) {
    const raw = String(text == null ? "" : text);
    if (!query) return escapeHtml(raw);
    const re = new RegExp(escapeRe(query), "ig");
    let out = "";
    let last = 0;
    let m;
    while ((m = re.exec(raw)) !== null) {
      out += escapeHtml(raw.slice(last, m.index)) + "<mark>" + escapeHtml(m[0]) + "</mark>";
      last = m.index + m[0].length;
      if (m.index === re.lastIndex) re.lastIndex++;
    }
    return out + escapeHtml(raw.slice(last));
  }

  function inTimeWindow(ts, filter, now) {
    if (!filter || filter === "all") return true;
    const t = Number(ts) || 0;
    const n = Number(now) || Date.now();
    if (filter === "today") {
      const a = new Date(t);
      const b = new Date(n);
      return (
        a.getFullYear() === b.getFullYear() &&
        a.getMonth() === b.getMonth() &&
        a.getDate() === b.getDate()
      );
    }
    if (filter === "7d") return n - t <= 7 * 86400000;
    if (filter === "30d") return n - t <= 30 * 86400000;
    return true;
  }

  function matchesModel(msg, conv, modelFilter) {
    if (!modelFilter) return true;
    const p = msg.provider || conv.provider || "";
    const m = msg.model || conv.model || "";
    return (p + " · " + m) === modelFilter;
  }

  /**
   * @param {Array} conversations 本地会话：{id,title,provider,model,createdAt,messages:[{id,role,text,ts,provider?,model?}]}
   * @param {string} query
   * @param {{timeFilter?:string, modelFilter?:string, now?:number, limit?:number}} opts
   * 结果字段是封闭集合：conversation / messageId / role / snippet(Html) / ts / provider / model
   */
  function searchConversations(conversations, query, opts) {
    const o = opts || {};
    const q = String(query || "").trim();
    const results = [];
    if (!q) return { found: 0, results };
    const lq = q.toLowerCase();
    const now = o.now || Date.now();
    const limit = o.limit || 100;

    (conversations || []).forEach((conv) => {
      if (!conv) return;
      const titleHit = String(conv.title || "").toLowerCase().includes(lq);
      (conv.messages || []).forEach((msg) => {
        if (results.length >= limit) return;
        if (!msg || (msg.role !== "user" && msg.role !== "assistant")) return;
        const text = String(msg.text || "");
        const hit = titleHit || text.toLowerCase().includes(lq);
        if (!hit) return;
        if (!inTimeWindow(msg.ts || conv.createdAt, o.timeFilter, now)) return;
        if (!matchesModel(msg, conv, o.modelFilter)) return;
        const idx = text.toLowerCase().indexOf(lq);
        const from = idx < 0 ? 0 : Math.max(0, idx - SNIPPET_RADIUS);
        const snippet = idx < 0 ? String(conv.title || "") : text.slice(from, idx + q.length + SNIPPET_RADIUS);
        results.push({
          conversationId: conv.id,
          conversationTitle: String(conv.title || "(untitled)"),
          messageId: msg.id,
          role: msg.role,
          snippet,
          snippetHtml: highlight(snippet, q),
          ts: msg.ts || conv.createdAt || 0,
          provider: msg.provider || conv.provider || "",
          model: msg.model || conv.model || "",
        });
      });
    });
    // Phase 39 语义：found 计「命中的会话数」（去重），results 仍逐消息列出
    const hitConvs = new Set(results.map((r) => r.conversationId));
    return { found: hitConvs.size, results };
  }

  /** Search Result → Open Conversation → Locate Message（滚动/高亮由 UI 层完成）。 */
  function findMessage(conv, messageId) {
    if (!conv || !Array.isArray(conv.messages)) return null;
    return conv.messages.find((m) => m && m.id === messageId) || null;
  }

  const api = { TIME_FILTERS, escapeHtml, highlight, inTimeWindow, searchConversations, findMessage };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
