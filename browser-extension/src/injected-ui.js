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

  globalThis.CCB = Object.assign(globalThis.CCB || {}, { createActionCard });
})();
