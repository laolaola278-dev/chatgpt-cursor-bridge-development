/**
 * injected-ui：在 ChatGPT 消息下方注入审批卡片。
 *
 * 卡片本身没有任何自动执行路径——两个按钮只是把决定交回 content script，
 * 再由 content script 调 Bridge 的 /approvals/{id}/approve 或 /reject。
 * 样式全部内联并带 ccb- 语义类，避免污染宿主页面。
 */
(function () {
  "use strict";

  const RISK_COLOR = { LOW: "#3ecf8e", MEDIUM: "#ffb454", HIGH: "#ff6b6b" };

  function riskOf(type) {
    if (/delete/.test(type)) return "HIGH";
    if (/write|patch/.test(type)) return "MEDIUM";
    return "LOW";
  }

  /**
   * @param {{type: string, target: string, payload: any}} action
   * @param {{onApprove: () => void, onReject: () => void}} handlers
   * @returns {{root: HTMLElement, setStatus: (text: string, color?: string) => void}}
   */
  function createActionCard(action, handlers) {
    const risk = riskOf(action.type);

    const root = document.createElement("div");
    root.className = "ccb-card";
    root.style.cssText = [
      "margin:12px 0",
      "padding:12px 14px",
      "border:1px solid #22395c",
      "border-left:3px solid " + RISK_COLOR[risk],
      "border-radius:6px",
      "background:#0b1728",
      "color:#e9eff9",
      "font:12px/1.6 ui-monospace,Menlo,Consolas,monospace",
      "max-width:680px",
    ].join(";");

    const head = document.createElement("div");
    head.style.cssText = "display:flex;align-items:center;gap:8px;flex-wrap:wrap;";
    head.innerHTML =
      '<span style="color:#5cc8ff">&lt;action&gt;</span>' +
      '<span style="color:#8fa5c9">' + escapeHtml(action.type) + "</span>" +
      '<span style="color:#e9eff9;word-break:break-all">' + escapeHtml(action.target) + "</span>" +
      '<span style="margin-left:auto;border:1px solid ' +
      RISK_COLOR[risk] +
      ";color:" +
      RISK_COLOR[risk] +
      ';padding:0 6px;font-size:10px;letter-spacing:.12em">' +
      risk +
      "</span>";

    const status = document.createElement("div");
    status.style.cssText = "margin-top:8px;color:#8fa5c9;";
    status.textContent = "» 解析完成，准备提交到本地 Bridge…";

    const btnRow = document.createElement("div");
    btnRow.style.cssText = "display:flex;gap:8px;margin-top:10px;";

    const approveBtn = button("批准执行", "#3ecf8e", "#07131f", handlers.onApprove);
    const rejectBtn = button("拒绝", "#ff6b6b", "transparent", handlers.onReject);
    approveBtn.disabled = true;
    rejectBtn.disabled = true;
    btnRow.append(approveBtn, rejectBtn);

    root.append(head, status, btnRow);

    return {
      root,
      setButtonsEnabled(enabled) {
        approveBtn.disabled = !enabled;
        rejectBtn.disabled = !enabled;
        btnRow.style.opacity = enabled ? "1" : "0.45";
      },
      setStatus(text, color) {
        status.textContent = "» " + text;
        status.style.color = color || "#8fa5c9";
      },
    };
  }

  function button(label, color, bg, onClick) {
    const btn = document.createElement("button");
    btn.type = "button"; // Phase 40 a11y：显式 type
    btn.setAttribute("aria-label", label);
    btn.className = "ccb-btn";
    btn.textContent = label;
    btn.style.cssText = [
      "border:1px solid " + color,
      "color:" + (bg === "transparent" ? color : bg),
      "background:" + bg,
      "padding:4px 12px",
      "font:inherit",
      "font-weight:600",
      "border-radius:4px",
      "cursor:pointer",
    ].join(";");
    btn.addEventListener("click", () => {
      btn.disabled = true;
      onClick();
    });
    return btn;
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /* ================= Phase 47 · Agent Read Loop ================= */

  /** 纯函数：路径预检（纵深防御；服务端仍强制沙箱）。 */
  function isUnsafeReadPath(p) {
    const s = String(p == null ? "" : p);
    if (!s) return true;
    if (/^[A-Za-z]:[\\/]/.test(s)) return true;            // 盘符绝对路径
    if (/^[/\\]/.test(s)) return true;                      // 根相对绝对路径
    if (/(^|[/\\])\.\.([/\\]|$)/.test(s)) return true;      // .. 上跳
    return false;
  }

  /** 纯函数：构造续聊文本（固定模板；只填充 composer，发送由用户手动）。 */
  function buildReadContinuation(p, content) {
    return "以下是 " + p + " 的内容：\n```\n" + String(content == null ? "" : content) + "\n```\n请基于以上文件内容继续。";
  }

  /** 纯函数：失败响应 → 封闭安全文案（不透传原始错误细节）。 */
  function formatReadError(data) {
    const d = data || {};
    if (typeof d.message === "string" && d.message) return d.message;
    const e = typeof d.error === "string" ? d.error : "";
    if (/not found/i.test(e)) return "File not found in sandbox.";
    if (/unsafe|invalid|traversal/i.test(e)) return "Unsafe path rejected.";
    return "Bridge unreachable.";
  }

  /**
   * Phase 47 · file.read 结果卡片。
   * 内容用 textContent 注入（防 XSS）；按钮只有 [Fill Reply] / [Copy Content]，
   * 绝无 autoSend / autoExecute。opts: { onFill(formattedText), project? }
   */
  function createFileReadCard(action, opts) {
    const o = opts || {};
    const target = String(action.target || "");
    const root = document.createElement("div");
    root.className = "ccb-read-card";
    root.style.cssText = [
      "margin:12px 0", "padding:10px 14px",
      "border:1px dashed #5cc8ff", "border-radius:6px",
      "background:#0b1728", "color:#e9eff9",
      "font:12px/1.6 ui-monospace,Menlo,Consolas,monospace", "max-width:680px",
    ].join(";");

    const head = document.createElement("div");
    head.style.cssText = "display:flex;align-items:center;gap:8px;flex-wrap:wrap;";
    head.innerHTML =
      '<span style="color:#5cc8ff;font-weight:700">&lt;read&gt;</span>' +
      '<span style="word-break:break-all"></span>';
    head.lastElementChild.textContent = target;

    const status = document.createElement("div");
    status.style.cssText = "margin-top:6px;color:#9db4d6;";
    status.textContent = "» Reading from local Bridge…";

    const bodyWrap = document.createElement("details");
    bodyWrap.style.cssText = "margin-top:6px;";
    const summary = document.createElement("summary");
    summary.textContent = "file content";
    const pre = document.createElement("pre");
    pre.style.cssText = "white-space:pre-wrap;word-break:break-all;margin:4px 0 0;padding:6px;background:#07131f;border-radius:4px;max-height:240px;overflow:auto;";
    bodyWrap.append(summary, pre);

    const btnRow = document.createElement("div");
    btnRow.style.cssText = "display:flex;gap:8px;margin-top:8px;";
    btnRow.style.display = "none";

    root.append(head, status, bodyWrap, btnRow);

    function fillBtn(label, onClick) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.style.cssText = [
        "border:none", "background:#1a56db", "color:#ffffff",
        "padding:4px 12px", "font:inherit", "font-weight:700",
        "border-radius:4px", "cursor:pointer",
      ].join(";");
      b.addEventListener("click", () => { b.disabled = true; onClick(); });
      return b;
    }

    return {
      root,
      /** 成功：展示内容 + 出现 [Fill Reply]/[Copy Content] */
      setContent(content, meta) {
        pre.textContent = String(content == null ? "" : content);
        const flag = meta && meta.truncated ? " (truncated)" : "";
        summary.textContent = "file content — " + ((meta && meta.size) || pre.textContent.length) + " chars" + flag;
        status.textContent = "» 已读取：以下内容可填入回复继续";
        status.style.color = "#3ecf8e";
        const fill = fillBtn("Fill Reply", () => {
          if (typeof o.onFill === "function") o.onFill(buildReadContinuation(target, pre.textContent));
        });
        const copy = fillBtn("Copy Content", () => {
          try { navigator.clipboard.writeText(pre.textContent); } catch (_) {}
        });
        copy.style.background = "#334155";
        btnRow.append(fill, copy);
        btnRow.style.display = "flex";
      },
      /** 失败：封闭安全文案，不泄露任何原始错误 */
      setFailed(safeMessage) {
        status.textContent = "» " + safeMessage;
        status.style.color = "#ff6b6b";
        status.style.fontWeight = "600";
      },
    };
  }

  globalThis.CCB = Object.assign(globalThis.CCB || {}, {
    createActionCard,
    isUnsafeReadPath,
    buildReadContinuation,
    formatReadError,
    createFileReadCard,
  });

  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, {
      createActionCard,
      isUnsafeReadPath,
      buildReadContinuation,
      formatReadError,
      createFileReadCard,
    });
  }
})();
