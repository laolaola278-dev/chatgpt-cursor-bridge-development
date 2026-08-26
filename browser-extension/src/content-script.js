/**
 * content script：监听 ChatGPT 新消息 → 解析 <action> → 注入审批卡片 → 中继到 Bridge。
 *
 * 关键不变量：
 * - 写操作 POST 到 Bridge 后只会得到 202 pending，卡片进入「等待批准」态；
 * - 只有用户点击「批准执行」才会调 /approvals/{id}/approve，执行由 Bridge 完成；
 * - 同一条消息节点只处理一次（WeakSet 去重）。
 */
(function () {
  "use strict";

  const TYPE_ENDPOINT = {
    "file.write": "/file/write",
    "file.create": "/file/create",
    "file.delete": "/file/delete",
    "patch.apply": "/patch/apply",
  };

  const seen = new WeakSet();

  function bridge(method, path, body) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: "ccb:bridge", method, path, body }, (res) => {
          resolve(chrome.runtime.lastError ? { ok: false, status: 0, data: null } : res);
        });
      } catch (_) {
        resolve({ ok: false, status: 0, data: null });
      }
    });
  }

  function bodyFor(action) {
    const payload = action.payload || {};
    switch (action.type) {
      case "file.write":
        return { path: action.target, content: String(payload.content ?? payload.raw ?? "") };
      case "file.create":
        return { path: action.target, content: String(payload.content ?? payload.raw ?? "") };
      case "file.delete":
        return { path: action.target };
      case "patch.apply":
        return { path: action.target, hunks: Array.isArray(payload.hunks) ? payload.hunks : [] };
      default:
        return null;
    }
  }

  async function runApprovalFlow(action, card) {
    const endpoint = TYPE_ENDPOINT[action.type];
    if (!endpoint) {
      card.setStatus("不支持的 action 类型：" + action.type + "（已忽略）", "#ff6b6b");
      return;
    }

    const res = await bridge("POST", endpoint, bodyFor(action));
    const data = res && res.data;

    if (!res || !res.ok || !data || data.status !== "pending") {
      const reason = (data && (data.error || data.message)) || "Bridge 不可达（127.0.0.1:8765）";
      card.setStatus("已停止：" + reason, "#ff6b6b");
      return;
    }

    card.setStatus(
      "pending · " + data.approval_id + " · 风险 " + data.risk + " —— 批准前不会写盘",
      "#ffb454"
    );
    card.setButtonsEnabled(true);

    // Phase 43：UI 状态以真实后端响应为准（approval-state 控制器：去重 / stale 防护 / 不编造）
    const approvals = CCB.getApprovalController();

    card.onApprove = async () => {
      const begin = approvals.beginDecide(data.approval_id, "approve");
      if (!begin.accepted) return; // duplicate-approve：不重复执行
      card.setButtonsEnabled(false);
      card.setStatus("执行中… —— 等待受控执行器的真实结果", "#ffb454");
      const done = await bridge("POST", "/approvals/" + data.approval_id + "/approve");
      const out = approvals.settle(data.approval_id, begin.generation, done);
      if (!out.applied) {
        if (out.reason === "stale") return; // stale 事件不污染当前卡片
        if (out.needsRefresh) card.setStatus("该审批已被其他决策处理 —— 以 Bridge 状态为准", "#8fa5c9");
        return;
      }
      if (out.status === "executed") {
        card.setStatus("执行完成 · 审计已留痕：" + JSON.stringify(out.resultPayload || {}), "#3ecf8e");
      } else {
        card.setStatus("执行失败：" + (out.safeMessage || "Backend unreachable."), "#ff6b6b");
      }
    };

    card.onReject = async () => {
      const begin = approvals.beginDecide(data.approval_id, "reject");
      if (!begin.accepted) return;
      card.setButtonsEnabled(false);
      card.setStatus("正在记录拒绝决策… —— 等待 Bridge 确认", "#ffb454");
      const done = await bridge("POST", "/approvals/" + data.approval_id + "/reject");
      const out = approvals.settle(data.approval_id, begin.generation, done);
      if (!out.applied) {
        if (out.reason === "stale") return;
        if (out.needsRefresh) card.setStatus("该审批已被其他决策处理 —— 以 Bridge 状态为准", "#8fa5c9");
        return;
      }
      if (out.status === "rejected") {
        card.setStatus("已拒绝 —— 该操作不会被执行", "#ff6b6b");
      } else {
        card.setStatus("拒绝记录失败：" + (out.safeMessage || "Backend unreachable."), "#ff6b6b");
      }
    };
  }

  /** Phase 47 · file.read：读自动化（Level_0），不产生审批、不自动发送。 */
  function handleReadAction(action, hostNode) {
    const target = String(action.target || "");
    const card = CCB.createFileReadCard(action, {
      onFill: (formattedText) => fillComposer(formattedText),
    });
    hostNode.appendChild(card.root);

    if (CCB.isUnsafeReadPath(target)) {
      card.setFailed("Unsafe path rejected.");
      return;
    }

    bridge("GET", "/file/read?path=" + encodeURIComponent(target)).then((res) => {
      const data = res && res.ok ? res.data : null;
      if (data && typeof data.content === "string") {
        card.setContent(data.content, { truncated: data.truncated, size: data.size });
      } else {
        card.setFailed(CCB.formatReadError(res && res.data));
      }
    });
  }

  /** Phase 47 · 把文本填入 ChatGPT composer；只填充，绝不触发发送。 */
  function fillComposer(text) {
    const ta = document.querySelector("#prompt-textarea");
    if (!ta) return false;
    ta.value = text;
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }

  function scan() {
    const nodes = document.querySelectorAll('[data-message-author-role="assistant"]');
    nodes.forEach((node) => {
      if (seen.has(node)) return;
      seen.add(node);

      const text = node.innerText || "";
      const actions = CCB.parseActions(text);
      if (!actions.length) return;

      actions.forEach((action) => {
        if (action.type === "file.read") {
          handleReadAction(action, node);
          return;
        }
        // 点击发生在审批流登记之后，这里惰性读取 card 上的回调
        const card = CCB.createActionCard(action, {
          onApprove: () => {
            if (card.onApprove) card.onApprove();
          },
          onReject: () => {
            if (card.onReject) card.onReject();
          },
        });
        node.appendChild(card.root);
        void runApprovalFlow(action, card);
      });
    });
  }

  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
  scan();
})();
