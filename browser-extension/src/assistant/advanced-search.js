/**
 * Advanced Chat Search（Phase 45 · Task 2）。
 *
 * 范围：title / user / assistant / code block / tags / folder / model / date range。
 * 多关键词 AND · "引号内" 精确短语 · 大小写不敏感 · <mark> 高亮 · 上下文摘要 · 跳转定位。
 *
 * 铁律：**local only** —— 本模块不写任何存储（搜索词不进 analytics）、
 * 不联网、不建远程索引。纯函数。
 */
(function () {
  "use strict";

  const SCOPES = ["title", "user", "assistant", "code", "tags", "folder"];
  const SNIPPET_RADIUS = 70;
  const MAX_RESULTS = 500;

  /** 查询解析：空格分词；"双引号" 内为精确短语。全部小写化。 */
  function parseQuery(query) {
    const q = String(query == null ? "" : query);
    const exact = [];
    const terms = [];
    const re = /"([^"]+)"|(\S+)/g;
    let m;
    while ((m = re.exec(q)) !== null) {
      const piece = (m[1] !== undefined ? m[1] : m[2]).trim();
      if (!piece) continue;
      (m[1] !== undefined ? exact : terms).push(piece.toLowerCase());
    }
    return { terms, exact, empty: terms.length + exact.length === 0 };
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  /** 高亮：命中词（大小写不敏感）包 <mark>，其余转义。 */
  function highlight(text, parsed) {
    const raw = String(text == null ? "" : text);
    const words = parsed.terms.concat(parsed.exact);
    if (!words.length) return escapeHtml(raw);
    const re = new RegExp("(" + words.map(escapeRe).join("|") + ")", "ig");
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

  function matches(text, parsed) {
    const t = String(text == null ? "" : text).toLowerCase();
    for (const term of parsed.terms) if (!t.includes(term)) return false;
    for (const phrase of parsed.exact) if (!t.includes(phrase)) return false;
    return true;
  }

  function snippetAround(text, parsed) {
    const t = String(text == null ? "" : text);
    const lower = t.toLowerCase();
    const words = parsed.terms.concat(parsed.exact);
    let idx = -1;
    for (const w of words) {
      const i = lower.indexOf(w);
      if (i >= 0 && (idx < 0 || i < idx)) idx = i;
    }
    if (idx < 0) return t.slice(0, SNIPPET_RADIUS * 2);
    const from = Math.max(0, idx - SNIPPET_RADIUS);
    return (from > 0 ? "…" : "") + t.slice(from, idx + (words[0] || "").length + SNIPPET_RADIUS) + (idx + SNIPPET_RADIUS < t.length ? "…" : "");
  }

  /** 从 assistant 消息里抽取 ``` 代码块内容（供 code 范围搜索）。 */
  function extractCodeBlocks(text) {
    const blocks = [];
    const parts = String(text == null ? "" : text).split(/```/);
    for (let i = 1; i < parts.length; i += 2) {
      const nl = parts[i].indexOf("\n");
      blocks.push(nl >= 0 ? parts[i].slice(nl + 1) : parts[i]);
    }
    return blocks;
  }

  /**
   * @param conversations [{id,title,provider,model,createdAt,tags?,folder?,messages:[{id,role,text,ts}]}]
   * @param query 原始查询串
   * @param opts {scopes?, model?, folder?, tag?, dateFrom?, dateTo?, now?}
   * 结果字段封闭；results 上限 500（UI 分页自取）。
   */
  function searchAdvanced(conversations, query, opts) {
    const o = opts || {};
    const parsed = parseQuery(query);
    const results = [];
    if (parsed.empty) return { parsed, found: 0, results, capped: false };

    const scopes = Array.isArray(o.scopes) && o.scopes.length ? o.scopes.filter((s) => SCOPES.includes(s)) : SCOPES;
    const has = (s) => scopes.includes(s);

    for (const conv of conversations || []) {
      if (results.length >= MAX_RESULTS) break;
      if (!conv) continue;
      if (o.model && (conv.model || "") !== o.model) continue;
      if (o.folder && (conv.folder || "") !== o.folder) continue;
      if (o.tag && !(conv.tags || []).includes(String(o.tag).toLowerCase().startsWith("#") ? o.tag.toLowerCase() : "#" + String(o.tag).toLowerCase())) continue;

      const inRange = (ts) => {
        const t = Number(ts) || 0;
        if (o.dateFrom && t < Number(o.dateFrom)) return false;
        if (o.dateTo && t > Number(o.dateTo)) return false;
        return true;
      };

      const push = (messageId, role, scope, text, ts) => {
        if (results.length >= MAX_RESULTS) return;
        if (!inRange(ts)) return;
        const snippet = snippetAround(text, parsed);
        results.push({
          conversationId: conv.id,
          title: conv.title || "(untitled)",
          messageId,
          role: role || null,
          scope,
          snippet,
          snippetHtml: highlight(snippet, parsed),
          ts: ts || conv.createdAt || 0,
          model: conv.model || "",
          folder: conv.folder || null,
          tags: (conv.tags || []).slice(),
        });
      };

      if (has("title") && matches(conv.title, parsed)) push(null, null, "title", conv.title || "", conv.createdAt);

      for (const msg of conv.messages || []) {
        if (results.length >= MAX_RESULTS) break;
        if (!msg) continue;
        const isUser = msg.role === "user";
        if (isUser && has("user") && matches(msg.text, parsed)) push(msg.id, "user", "user", msg.text, msg.ts);
        if (!isUser) {
          if (has("assistant") && matches(msg.text, parsed)) push(msg.id, "assistant", "assistant", msg.text, msg.ts);
          if (has("code")) {
            for (const block of extractCodeBlocks(msg.text)) {
              if (matches(block, parsed)) {
                push(msg.id, "assistant", "code", block, msg.ts);
                break;
              }
            }
          }
        }
      }

      if (has("tags") && (conv.tags || []).some((t) => matches(t, parsed))) push(null, null, "tags", (conv.tags || []).join(" "), conv.createdAt);
      if (has("folder") && conv.folder && matches(conv.folder, parsed)) push(null, null, "folder", conv.folder, conv.createdAt);
    }

    return { parsed, found: results.length, results, capped: results.length >= MAX_RESULTS };
  }

  const api = { SCOPES, MAX_RESULTS, parseQuery, highlight, extractCodeBlocks, searchAdvanced };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
