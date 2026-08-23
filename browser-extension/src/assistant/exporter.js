/**
 * Conversation Export & Share Preview（Phase 39 · Task 4 / Task 5）。
 *
 * 三种格式：Markdown / 自包含 HTML / JSON。导出前统一 Sanitization：
 * 敏感键（api_key / authorization / secret / password / credential）整体丢弃，
 * 疑似密钥值替换为 [redacted]。
 * 绝不导出：Drafts / Prompt history / Settings / localStorage / ApprovalStore 数据 ——
 * 导出函数在签名上就只接收 conversation 对象，拿不到那些状态。
 * HTML 自包含：无 <script>、无远程资源、全部内容转义。
 */
(function () {
  "use strict";

  const FORBIDDEN_KEY_RE = /(api[_-]?key|authorization|secret|password|credential|provider[_-]?token)/i;
  const SECRET_VALUE_RE =
    /(sk-[A-Za-z0-9_-]{8,}|sk-ant-[A-Za-z0-9_-]{8,}|bearer\s+[A-Za-z0-9._\-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i;

  function sanitize(value) {
    if (Array.isArray(value)) return value.map(sanitize);
    if (value && typeof value === "object") {
      const out = {};
      Object.keys(value).forEach((k) => {
        if (FORBIDDEN_KEY_RE.test(k)) return;
        out[k] = sanitize(value[k]);
      });
      return out;
    }
    if (typeof value === "string" && SECRET_VALUE_RE.test(value)) return "[redacted]";
    return value;
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function iso(ts) {
    const d = new Date(Number(ts) || Date.now());
    return isNaN(d.getTime()) ? "" : d.toISOString();
  }

  function contextMeta(conv) {
    const files = ((conv.context && conv.context.files) || []).map((f) => f.name || f.filename || "file");
    const images = ((conv.context && conv.context.images) || []).map((f) => f.name || f.filename || "image");
    return { files, images };
  }

  /* ---------------- Markdown ---------------- */

  function toMarkdown(conv) {
    const c = sanitize(conv);
    const meta = contextMeta(c);
    const lines = [];
    lines.push("# " + (c.title || "(untitled)"));
    lines.push("");
    lines.push(
      "> Exported: " + iso(Date.now()) + " · Provider: " + (c.provider || "—") +
      " · Model: " + (c.model || "—") + " · Messages: " + ((c.messages || []).length)
    );
    if (meta.files.length || meta.images.length) {
      lines.push("> Context: " +
        (meta.files.length ? meta.files.length + " file(s): " + meta.files.join(", ") : "") +
        (meta.files.length && meta.images.length ? " · " : "") +
        (meta.images.length ? meta.images.length + " image(s): " + meta.images.join(", ") : ""));
    }
    (c.messages || []).forEach((m) => {
      lines.push("");
      lines.push("## " + (m.role === "user" ? "User" : "Assistant") + " — " + iso(m.ts));
      lines.push("");
      lines.push(String(m.text == null ? "" : m.text));
    });
    lines.push("");
    return lines.join("\n");
  }

  /* ---------------- HTML（自包含 · 无脚本 · 无远程资源） ---------------- */

  /** 极简安全 Markdown 渲染：整体转义后只还原 ``` 代码块、行内代码与 **bold**。 */
  function renderSafeMarkdown(text) {
    const raw = String(text == null ? "" : text);
    const parts = raw.split(/```/);
    return parts
      .map((part, i) => {
        if (i % 2 === 1) {
          const nl = part.indexOf("\n");
          const code = nl >= 0 ? part.slice(nl + 1) : part;
          return "<pre class=\"code\"><code>" + escapeHtml(code.replace(/\n$/, "")) + "</code></pre>";
        }
        return part
          .split(/\n{2,}/)
          .map((para) => {
            let html = escapeHtml(para);
            html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
            html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
            return "<p>" + html.replace(/\n/g, "<br>") + "</p>";
          })
          .join("");
      })
      .join("");
  }

  const PAGE_CSS =
    "body{margin:0;padding:32px;background:#f6f7f9;color:#17202e;font:15px/1.7 -apple-system,'Segoe UI','Noto Sans SC',sans-serif}" +
    ".wrap{max-width:760px;margin:0 auto}h1{font-size:22px}.meta{color:#5c6a80;font-size:12.5px;margin:6px 0 22px}" +
    ".msg{border:1px solid #dde2ea;border-radius:8px;padding:14px 16px;margin:14px 0;background:#fff}" +
    ".role{font-size:11px;letter-spacing:.14em;color:#0b7dc2;font-weight:700}.role.a{color:#a3610a}" +
    ".time{float:right;color:#8a97ab;font-size:11px}" +
    "pre.code{background:#101826;color:#e9eff9;padding:12px 14px;border-radius:6px;overflow:auto;font:12.5px/1.6 ui-monospace,Menlo,monospace}" +
    "code{background:#eceff4;padding:1px 5px;border-radius:4px;font:12.5px ui-monospace,Menlo,monospace}" +
    "pre.code code{background:transparent;padding:0}" +
    ".banner{border:1px solid #d8b64a;background:#fff8e6;color:#7a5b00;padding:10px 14px;border-radius:6px;font-size:13px;margin-bottom:18px}";

  function htmlPage(title, bannerHtml, bodyHtml) {
    return (
      "<!doctype html>\n<html lang=\"zh-CN\">\n<head>\n<meta charset=\"utf-8\">\n" +
      "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n" +
      "<title>" + escapeHtml(title) + "</title>\n" +
      "<!-- self-contained: no scripts, no remote resources -->\n" +
      "<style>" + PAGE_CSS + "</style>\n</head>\n<body>\n<div class=\"wrap\">\n" +
      bannerHtml + bodyHtml + "\n</div>\n</body>\n</html>\n"
    );
  }

  function toHTML(conv) {
    const c = sanitize(conv);
    const meta = contextMeta(c);
    let body = "<h1>" + escapeHtml(c.title || "(untitled)") + "</h1>";
    body +=
      '<div class="meta">Exported ' + escapeHtml(iso(Date.now())) + " · Provider: " +
      escapeHtml(c.provider || "—") + " · Model: " + escapeHtml(c.model || "—") +
      (meta.files.length ? " · Files: " + escapeHtml(meta.files.join(", ")) : "") +
      (meta.images.length ? " · Images: " + escapeHtml(meta.images.join(", ")) : "") + "</div>";
    (c.messages || []).forEach((m) => {
      const isUser = m.role === "user";
      body +=
        '<div class="msg"><span class="time">' + escapeHtml(iso(m.ts)) + '</span>' +
        '<div class="role ' + (isUser ? "u" : "a") + '">' + (isUser ? "USER" : "ASSISTANT") + "</div>" +
        renderSafeMarkdown(m.text) + "</div>";
    });
    return htmlPage(c.title || "conversation", "", body);
  }

  /* ---------------- JSON ---------------- */

  function toJSON(conv) {
    const c = sanitize(conv);
    const meta = contextMeta(c);
    return JSON.stringify(
      {
        exportedAt: iso(Date.now()),
        title: c.title || "(untitled)",
        provider: c.provider || null,
        model: c.model || null,
        context: { files: meta.files, images: meta.images },
        messages: (c.messages || []).map((m) => ({
          role: m.role,
          text: m.text == null ? "" : String(m.text),
          ts: m.ts || null,
          branches: Array.isArray(m.branches) ? m.branches.map((b) => ({ text: String(b.text || "") })) : undefined,
        })),
      },
      null,
      2
    );
  }

  /* ---------------- Share Preview（只读） ---------------- */

  function sharePreviewHTML(conv) {
    const c = sanitize(conv);
    const meta = contextMeta(c);
    const banner =
      "<div class=\"banner\">READ-ONLY SHARE PREVIEW —— 本页只读：不含任何执行 / 批准 / 应用 / 修复类控件；" +
      "不含密钥、授权信息、草稿与本地设置；无脚本、无远程资源。</div>";
    let body = "<h1>" + escapeHtml(c.title || "(untitled)") + "</h1>";
    body +=
      '<div class="meta">' + escapeHtml(iso(c.createdAt || Date.now())) + " · Provider: " +
      escapeHtml(c.provider || "—") + " · Model: " + escapeHtml(c.model || "—") + "</div>";
    (c.messages || []).forEach((m) => {
      const isUser = m.role === "user";
      body +=
        '<div class="msg"><span class="time">' + escapeHtml(iso(m.ts)) + '</span>' +
        '<div class="role ' + (isUser ? "u" : "a") + '">' + (isUser ? "USER" : "ASSISTANT") + "</div>" +
        renderSafeMarkdown(m.text) + "</div>";
    });
    if (meta.images.length) {
      body += '<div class="meta">Images（占位，不嵌入字节）: ' +
        meta.images.map((n) => "📷 " + escapeHtml(n)).join(" · ") + "</div>";
    }
    if (meta.files.length) {
      body += '<div class="meta">Context files（仅文件名）: ' + escapeHtml(meta.files.join(", ")) + "</div>";
    }
    return htmlPage(c.title || "share-preview", banner, body);
  }

  const api = { sanitize, escapeHtml, renderSafeMarkdown, toMarkdown, toHTML, toJSON, sharePreviewHTML };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
