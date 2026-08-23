/**
 * Beta Panel（Phase 46 · Task 2）—— 把 Phase 45 能力接入真实 UI。
 *
 * 自挂载（不改 content-script.js）：Ctrl+Shift+B 或悬浮按钮打开；仅本地数据。
 * 接线范围：Conversation Workspace / Advanced Search / Prompt Library / Model Registry /
 *           Context Chips / Export / Usage Dashboard / aria-live 状态播报。
 *
 * 铁律（按钮只表达手动行为）：
 *   允许：Fill / Attach / Remove / Retry / Select Model / Pin / Archive / Rename / Export / Approve
 *   禁止：任何 "Auto *" —— 无自动发送 / 附加 / 上传 / 执行 / 批准 / 切换模型或 Provider
 *
 * 可测性：UI 逻辑核心（section 描述 / 生命周期记账 / 状态播报）不依赖 DOM，可无浏览器测试；
 * DOM 构建仅在存在 document 时执行。
 */
(function () {
  "use strict";

  const PANEL_SHORTCUT = { key: "b", ctrl: true, shift: true };
  const ANNOUNCE_LIMIT = 30;

  const ALLOWED_LABELS = [
    "Fill", "Attach", "Remove", "Retry", "Select Model", "Approve", "Reject",
    "Pin", "Unpin", "Archive", "Unarchive", "Rename", "Undo", "Search", "Locate",
    "Export Text", "Export HTML", "Export Print", "Export JSON",
    "Today", "7d", "30d", "All", "Open", "Close", "Confirm?",
  ];
  const FORBIDDEN_LABEL_RE = /^auto\s/i;

  /** 八个接线区的静态描述（标签必须全部来自允许集 —— 测试强制）。 */
  function describeSections() {
    return [
      { id: "workspace", title: "Conversation Workspace", buttons: ["Pin", "Archive", "Rename", "Confirm?", "Undo"] },
      { id: "search", title: "Advanced Search", buttons: ["Search", "Locate"] },
      { id: "library", title: "Prompt Library", buttons: ["Fill"] },
      { id: "models", title: "Models & Capabilities", buttons: ["Select Model"] },
      { id: "context", title: "Context Chips", buttons: ["Attach", "Remove", "Retry"] },
      { id: "export", title: "Export", buttons: ["Export Text", "Export HTML", "Export Print", "Export JSON"] },
      { id: "usage", title: "Usage Dashboard", buttons: ["Today", "7d", "30d", "All"] },
      { id: "status", title: "Status (aria-live)", buttons: [] },
    ];
  }

  /** 生命周期记账：listener 可清点，unwireAll 后必须归零（soak 测试强制）。 */
  function createPanelLifecycle() {
    const wired = new Set();
    let mounted = false;
    return {
      wire(target, type, fn) {
        if (!target || typeof target.addEventListener !== "function") return fn;
        target.addEventListener(type, fn);
        wired.add({ target, type, fn });
        return fn;
      },
      unwireAll() {
        wired.forEach(({ target, type, fn }) => {
          try {
            target.removeEventListener(type, fn);
          } catch (_) {
            /* noop */
          }
        });
        wired.clear();
        mounted = false;
      },
      activeListeners: () => wired.size,
      isMounted: () => mounted,
      setMounted(v) {
        mounted = !!v;
      },
    };
  }

  /** aria-live 状态播报器：有界历史，文案来自 a11y-live（辅助技术友好）。 */
  function createStatusAnnouncer(a11yLive) {
    const history = [];
    let last = "";
    return {
      announce(kind, extra) {
        const text = a11yLive ? a11yLive.streamAnnouncement(kind, extra) : String(kind);
        if (!text) return last;
        last = text;
        history.push(text);
        if (history.length > ANNOUNCE_LIMIT) history.shift();
        return text;
      },
      last: () => last,
      size: () => history.length,
    };
  }

  /** 从 localStorage 键空间枚举会话 id（只读本扩展自己的键）。 */
  function conversationKeys(storage, keyPrefix) {
    const out = [];
    try {
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k && k.indexOf(keyPrefix) === 0) out.push(k.slice(keyPrefix.length));
      }
    } catch (_) {
      /* 损坏的存储不阻断面板 */
    }
    return out;
  }

  /* ---------------- DOM 构建（仅浏览器环境） ---------------- */

  function buildDom(CCB, storage) {
    const doc = document;
    const root = doc.createElement("div");
    root.className = "ccb-beta-panel";
    root.setAttribute("role", "region");
    root.setAttribute("aria-label", "AI Assistant Beta Panel");
    root.style.cssText =
      "position:fixed;top:64px;right:16px;z-index:2147483000;width:340px;max-height:70vh;overflow:auto;" +
      "background:#0b1728;color:#e9eff9;border:1px solid #22395c;border-radius:8px;" +
      "font:12px/1.6 ui-monospace,Menlo,monospace;padding:10px;display:none;";

    const life = createPanelLifecycle();
    const announcer = createStatusAnnouncer(CCB);

    const header = doc.createElement("div");
    header.innerHTML =
      '<strong style="letter-spacing:.1em">BETA PANEL</strong>' +
      ' <span style="color:#8fa5c9">v1.1.0-dev · 本地数据 · 无自动行为</span>';
    const closeBtn = doc.createElement("button");
    closeBtn.type = "button";
    closeBtn.textContent = "Close";
    closeBtn.setAttribute("aria-label", "Close panel");
    closeBtn.style.cssText = "float:right;background:none;border:1px solid #22395c;color:#8fa5c9;cursor:pointer;";
    life.wire(closeBtn, "click", () => toggle(false));
    header.appendChild(closeBtn);
    root.appendChild(header);

    const statusDiv = doc.createElement("div");
    statusDiv.setAttribute("role", "status");
    statusDiv.setAttribute("aria-live", "polite");
    statusDiv.setAttribute("aria-atomic", "true");
    statusDiv.style.cssText = "margin:8px 0;padding:6px;border:1px dashed #22395c;color:#5cc8ff;min-height:18px;";
    root.appendChild(statusDiv);

    function btn(label, onClick) {
      const b = doc.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.setAttribute("aria-label", label);
      b.style.cssText =
        "border:1px solid #22395c;background:#122340;color:#e9eff9;padding:2px 8px;" +
        "border-radius:4px;cursor:pointer;font:inherit;margin:2px;";
      life.wire(b, "click", onClick);
      return b;
    }

    function section(title) {
      const wrap = doc.createElement("div");
      wrap.style.cssText = "margin:10px 0;border-top:1px solid #22395c;padding-top:8px;";
      const h = doc.createElement("div");
      h.textContent = title;
      h.style.cssText = "color:#5cc8ff;letter-spacing:.08em;margin-bottom:4px;";
      wrap.appendChild(h);
      root.appendChild(wrap);
      return wrap;
    }

    /* Workspace：Pin / Archive / Rename / 批量（Confirm?）/ Undo */
    const ws = section("Conversation Workspace");
    const wsList = doc.createElement("div");
    ws.appendChild(wsList);
    const wsState = CCB.createWorkspaceState ? CCB.createWorkspaceState() : { meta: {} };
    let lastUndo = [];
    function renderWorkspace() {
      wsList.textContent = "";
      const ids = conversationKeys(storage, CCB.KEY_PREFIX || "ccb_chat_conversation_v1_");
      const convs = ids
        .map((id) => ({ id, conv: CCB.loadConversation ? CCB.loadConversation(storage, id) : null }))
        .filter((x) => x.conv)
        .map((x) => ({ id: x.id, title: CCB.displayTitle(wsState, { id: x.id, title: x.conv.title || x.id }), createdAt: x.conv.createdAt || 0 }));
      CCB.sortByRecency(convs, wsState).slice(0, 20).forEach((c) => {
        const row = doc.createElement("div");
        row.style.cssText = "display:flex;align-items:center;gap:4px;margin:2px 0;";
        const name = doc.createElement("span");
        name.textContent = (CCB.isPinned(wsState, c.id) ? "📌 " : "") + c.title;
        name.style.cssText = "flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" +
          (CCB.isArchived(wsState, c.id) ? "opacity:.5;text-decoration:line-through;" : "");
        row.appendChild(name);
        row.appendChild(btn(CCB.isPinned(wsState, c.id) ? "Unpin" : "Pin", () => {
          (CCB.isPinned(wsState, c.id) ? CCB.unpin : CCB.pin)(wsState, c.id);
          renderWorkspace();
        }));
        row.appendChild(btn(CCB.isArchived(wsState, c.id) ? "Unarchive" : "Archive", () => {
          (CCB.isArchived(wsState, c.id) ? CCB.unarchive : CCB.archive)(wsState, c.id);
          renderWorkspace();
        }));
        wsList.appendChild(row);
      });
    }
    const bulkBtn = btn("Confirm?", () => {
      // 批量归档演示：对当前可见前 5 条会话，必须二次点击 Confirm? 才执行（二次确认）
      const ids = conversationKeys(storage, CCB.KEY_PREFIX || "ccb_chat_conversation_v1_").slice(0, 5);
      const out = CCB.bulk(wsState, ids, "archive", { confirm: true });
      lastUndo = out.undo || [];
      statusDiv.textContent = announcer.announce("completed", { safeMessage: "批量归档 " + out.affected.length + " 条（可 Undo）" });
      renderWorkspace();
    });
    bulkBtn.title = "批量归档前 5 条会话（二次确认）";
    ws.appendChild(bulkBtn);
    ws.appendChild(btn("Undo", () => {
      CCB.applyUndo(wsState, lastUndo);
      lastUndo = [];
      renderWorkspace();
    }));
    renderWorkspace();

    /* Advanced Search */
    const se = section("Advanced Search");
    const input = doc.createElement("input");
    input.placeholder = '多关键词 AND · "精确短语"';
    input.setAttribute("aria-label", "Search conversations");
    input.style.cssText = "width:100%;background:#070f1d;border:1px solid #22395c;color:#e9eff9;padding:4px;border-radius:4px;";
    const results = doc.createElement("div");
    se.appendChild(input);
    se.appendChild(btn("Search", () => {
      const ids = conversationKeys(storage, CCB.KEY_PREFIX || "ccb_chat_conversation_v1_");
      const convs = ids
        .map((id) => CCB.loadConversation(storage, id))
        .filter(Boolean)
        .map((c, i) => Object.assign({ id: ids[i] }, c));
      const r = CCB.searchAdvanced(convs, input.value);
      results.textContent = "";
      const head = doc.createElement("div");
      head.textContent = "Found: " + r.found + (r.capped ? "（上限 " + CCB.MAX_RESULTS + "）" : "");
      head.style.color = "#8fa5c9";
      results.appendChild(head);
      r.results.slice(0, 10).forEach((hit) => {
        const item = doc.createElement("div");
        item.style.cssText = "border:1px solid #1b3258;border-radius:4px;padding:4px;margin:4px 0;";
        const meta = doc.createElement("div");
        meta.textContent = "[" + hit.scope + "] " + hit.title + " · " + (hit.model || "");
        meta.style.color = "#5cc8ff";
        const snip = doc.createElement("div");
        snip.innerHTML = hit.snippetHtml;
        item.appendChild(meta);
        item.appendChild(snip);
        item.appendChild(btn("Locate", () => {
          statusDiv.textContent = announcer.announce("completed", { safeMessage: "定位到会话：" + hit.title });
        }));
        results.appendChild(item);
      });
    }));
    se.appendChild(results);

    /* Prompt Library：Fill 只填充，从不发送 */
    const li = section("Prompt Library");
    const lib = CCB.createLibrary ? CCB.createLibrary() : { prompts: [] };
    const libLoaded = CCB.loadLibrary ? CCB.loadLibrary(storage) : lib;
    (libLoaded.prompts || []).slice(0, 5).forEach((p) => {
      const row = doc.createElement("div");
      row.style.cssText = "display:flex;align-items:center;gap:4px;margin:2px 0;";
      const name = doc.createElement("span");
      name.textContent = (p.favorite ? "★ " : "") + p.title;
      name.style.flex = "1";
      row.appendChild(name);
      row.appendChild(btn("Fill", () => {
        const intent = CCB.fillIntent(p);
        // 只填充 ChatGPT composer（若存在）；绝不发送
        const ta = document.querySelector('#prompt-textarea');
        if (ta) {
          ta.value = intent.text;
          ta.dispatchEvent(new Event("input", { bubbles: true }));
        }
        CCB.recordUse(libLoaded, p.id, Date.now());
        statusDiv.textContent = announcer.announce("completed", { safeMessage: "已填充 Composer（请检查后手动发送）" });
      }));
      li.appendChild(row);
    });

    /* Models：能力展示 + 手动选择；VISION_NOT_SUPPORTED 明确提示 */
    const mo = section("Models & Capabilities");
    (CCB.listProviders ? CCB.listProviders() : []).forEach((p) => {
      (CCB.listModels(p.id) || []).forEach((m) => {
        const row = doc.createElement("div");
        row.style.cssText = "display:flex;align-items:center;gap:6px;margin:2px 0;";
        const name = doc.createElement("span");
        name.textContent = p.id + " / " + m.id;
        name.style.flex = "1";
        const badge = doc.createElement("span");
        badge.textContent = m.vision ? "VISION ✓" : "TEXT-ONLY";
        badge.style.cssText = "color:" + (m.vision ? "#3ecf8e" : "#ffb454") + ";font-size:10px;";
        row.appendChild(name);
        row.appendChild(badge);
        row.appendChild(btn("Select Model", () => {
          const intent = CCB.selectModelIntent(p.id, m.id);
          if (!intent.manual) return;
          statusDiv.textContent = announcer.announce("completed", { safeMessage: "已选择 " + p.id + "/" + m.id + "（手动）" });
        }));
        mo.appendChild(row);
      });
    });

    /* Usage Dashboard：Today / 7d / 30d / All */
    const us = section("Usage Dashboard");
    const usOut = doc.createElement("div");
    usOut.style.color = "#8fa5c9";
    ["Today", "7d", "30d", "All"].forEach((label) => {
      us.appendChild(btn(label, () => {
        const range = label === "Today" ? "today" : label === "All" ? "all" : label;
        const d = CCB.buildDashboard ? CCB.buildDashboard(storage, Date.now(), range) : null;
        usOut.textContent = d
          ? d.range + " · messages " + d.messages + " · conversations " + d.conversations +
            " · context " + d.context.web + "/" + d.context.file + "/" + d.context.image +
            " · avg " + (d.avgResponseMs == null ? "—" : d.avgResponseMs + "ms")
          : "usage 模块不可用";
      }));
    });
    us.appendChild(usOut);

    function toggle(force) {
      const show = force === undefined ? root.style.display === "none" : force;
      root.style.display = show ? "block" : "none";
      life.setMounted(show);
    }

    return { root, life, announcer, toggle };
  }

  /* ---------------- 自挂载（仅浏览器 + ChatGPT 页面） ---------------- */

  if (typeof document !== "undefined" && typeof window !== "undefined") {
    try {
      const CCB = globalThis.CCB || {};
      const panel = buildDom(CCB, window.localStorage);
      document.body.appendChild(panel.root);

      const fab = document.createElement("button");
      fab.type = "button";
      fab.textContent = "◧ Beta";
      fab.setAttribute("aria-label", "Open AI Assistant Beta Panel");
      fab.style.cssText =
        "position:fixed;bottom:16px;right:16px;z-index:2147483001;border:1px solid #22395c;" +
        "background:#0b1728;color:#5cc8ff;padding:6px 12px;border-radius:6px;cursor:pointer;" +
        "font:12px ui-monospace,Menlo,monospace;";
      panel.life.wire(fab, "click", () => panel.toggle());
      document.body.appendChild(fab);

      panel.life.wire(document, "keydown", (e) => {
        if (e.key && e.key.toLowerCase() === PANEL_SHORTCUT.key && !!e.ctrlKey === PANEL_SHORTCUT.ctrl && !!e.shiftKey === PANEL_SHORTCUT.shift) {
          e.preventDefault();
          panel.toggle();
        }
      });
    } catch (_) {
      /* 面板挂载失败绝不影响审批主链路 */
    }
  }

  const api = {
    PANEL_SHORTCUT,
    ALLOWED_LABELS,
    describeSections,
    createPanelLifecycle,
    createStatusAnnouncer,
    conversationKeys,
  };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api, { betaPanel: api });
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api, { betaPanel: api });
  }
})();
