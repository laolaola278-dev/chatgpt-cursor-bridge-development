/**
 * Export / Share Enhancement（Phase 45 · Task 7）——新增 Plain Text 与 Print-friendly HTML。
 *
 * 与 exporter.js（MD / HTML / JSON）并列的**新模块**（不改动稳定模块）。
 * 导出前继续清洗：API Key / Authorization / Provider Secret / Settings Secret /
 * localStorage / internal paths / diagnostics secret / hidden metadata 一律不出现在产物中。
 * 仅在用户明确选择 Export 后由 UI 调用生成；模块自身不触发下载、不联网。
 */
(function () {
  "use strict";

  const FORBIDDEN_KEY_RE = /(api[_-]?key|authorization|secret|password|credential|provider[_-]?token)/i;
  const SECRET_VALUE_RE =
    /(sk-[A-Za-z0-9_-]{8,}|sk-ant-[A-Za-z0-9_-]{8,}|bearer\s+[A-Za-z0-9._\-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i;
  const PATH_RE = /(\/home\/|\/Users\/|\/var\/|\/etc\/|C:\\)/i;

  function redact(value) {
    if (typeof value !== "string") return value;
    if (SECRET_VALUE_RE.test(value) || PATH_RE.test(value)) return "[redacted]";
    return value;
  }

  function sanitize(value) {
    if (Array.isArray(value)) return value.map(sanitize);
    if (value && typeof value === "object") {
      const out = {};
      Object.keys(value).forEach((k) => {
        if (FORBIDDEN_KEY_RE.test(k)) return; // 敏感键整体丢弃
        out[k] = sanitize(value[k]);
      });
      return out;
    }
    return redact(value);
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function iso(ts) {
    const d = new Date(Number(ts) || Date.now());
    return isNaN(d.getTime()) ? "" : d.toISOString();
  }

  /** Plain Text：纯文本行，脱敏后输出。 */
  function toPlainText(conv) {
    const c = sanitize(conv || {});
    const lines = [];
    lines.push("# " + (c.title || "(untitled)"));
    lines.push("Exported: " + iso(Date.now()) + " | Provider: " + (c.provider || "—") + " | Model: " + (c.model || "—"));
    lines.push("");
    (c.messages || []).forEach((m) => {
      lines.push("[" + iso(m.ts) + "] " + (m.role === "user" ? "User" : "Assistant") + ":");
      lines.push(String(m.text == null ? "" : m.text));
      lines.push("");
    });
    return lines.join("\n");
  }

  /** Print-friendly HTML：自包含、无脚本、无远程资源、带 @media print 规则。 */
  function toPrintHTML(conv) {
    const c = sanitize(conv || {});
    const css =
      "body{margin:0;padding:28px;color:#111;background:#fff;font:14px/1.7 Georgia,'Noto Serif SC',serif}" +
      ".wrap{max-width:720px;margin:0 auto}" +
      "h1{font-size:20px;border-bottom:2px solid #111;padding-bottom:8px}" +
      ".meta{color:#555;font-size:12px;margin:6px 0 18px}" +
      ".msg{margin:14px 0;padding:10px 14px;border-left:3px solid #bbb;break-inside:avoid}" +
      ".msg.user{border-left-color:#111}" +
      ".role{font-size:11px;letter-spacing:.12em;font-weight:700;text-transform:uppercase}" +
      ".time{float:right;color:#888;font-size:11px}" +
      "pre{background:#f4f4f4;border:1px solid #ddd;padding:10px;overflow:auto;font:12px/1.6 ui-monospace,Menlo,monospace;white-space:pre-wrap}" +
      "@media print{body{padding:0}.msg{border-left-width:2px}pre{break-inside:avoid}}" +
      "@page{margin:2cm}";

    const body = (c.messages || [])
      .map((m) => {
        const isUser = m.role === "user";
        const text = escapeHtml(m.text == null ? "" : m.text);
        return '<div class="msg ' + (isUser ? "user" : "assistant") + '">' +
          '<span class="time">' + escapeHtml(iso(m.ts)) + "</span>" +
          '<div class="role">' + (isUser ? "User" : "Assistant") + "</div>" +
          "<p>" + text.replace(/\n/g, "<br>") + "</p></div>";
      })
      .join("\n");

    return (
      "<!doctype html>\n<html lang=\"zh-CN\">\n<head>\n<meta charset=\"utf-8\">\n" +
      "<title>" + escapeHtml(c.title || "conversation") + " — print</title>\n" +
      "<!-- self-contained · no scripts · no remote resources -->\n" +
      "<style>" + css + "</style>\n</head>\n<body>\n<div class=\"wrap\">\n" +
      "<h1>" + escapeHtml(c.title || "(untitled)") + "</h1>\n" +
      '<div class="meta">Exported ' + escapeHtml(iso(Date.now())) + " · Provider: " + escapeHtml(c.provider || "—") +
      " · Model: " + escapeHtml(c.model || "—") + "</div>\n" +
      body + "\n</div>\n</body>\n</html>\n"
    );
  }

  /** 产物自检：导出物必须通过的安全断言（供测试与 UI 双重保障）。 */
  function assertClean(artifact) {
    const s = String(artifact || "");
    if (SECRET_VALUE_RE.test(s)) return { clean: false, reason: "secret-detected" };
    if (/Authorization\s*:/i.test(s)) return { clean: false, reason: "authorization-detected" };
    if (/ccb_[a-z_]+_v\d/i.test(s)) return { clean: false, reason: "local-storage-key-detected" };
    if (PATH_RE.test(s)) return { clean: false, reason: "internal-path-detected" };
    return { clean: true };
  }

  const api = { toPlainText, toPrintHTML, sanitize, assertClean };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
