/**
 * Welcome / First Run Experience（Phase 40 · Task 2）。
 *
 * 三步欢迎流程（兼容原 "Step N of 4" 引导位）+ Setup Checklist。
 * 持久化白名单策略：只保存 {status, step, checklist, settledAt} ——
 * **结构上不可能保存 API Key / Provider Secret**（字段根本不在白名单里）。
 * Bridge 检查走现有 /health，Provider 状态走现有 providers API（由调用方注入探测结果，
 * 本模块不发任何网络请求）。
 */
(function () {
  "use strict";

  const FIRST_RUN_KEY = "ccb_firstrun_v1";
  const WELCOME_TITLE = "Welcome to AI Assistant";

  const STEPS = [
    { id: "provider", title: "Connect your AI provider" },
    { id: "model", title: "Choose GPT / Claude / DeepSeek" },
    { id: "chat", title: "Start chatting" },
  ];

  const CHECKLIST_ITEMS = ["extension", "bridge", "provider", "test"];
  const CHECKLIST_STATES = ["pending", "connected", "error"];
  const SETTLED = ["done", "skipped", "later"];

  function createFirstRunState() {
    return {
      status: "new", // new | active | done | skipped | later
      step: 0,
      checklist: { extension: "pending", bridge: "pending", provider: "pending", test: "pending" },
      settledAt: null,
    };
  }

  function stepLabel(state) {
    return "Step " + (Math.min(state.step, STEPS.length - 1) + 1) + " of " + STEPS.length;
  }

  function advance(state) {
    if (state.status === "new") state.status = "active";
    state.step = Math.min(STEPS.length - 1, state.step + 1);
    return state;
  }

  function back(state) {
    state.step = Math.max(0, state.step - 1);
    return state;
  }

  function settle(state, how) {
    if (!SETTLED.includes(how)) return state;
    state.status = how;
    state.settledAt = Date.now();
    return state;
  }

  /** Continue / Skip / Setup later 三个出口。 */
  function continueFlow(state) {
    return state.step >= STEPS.length - 1 ? settle(state, "done") : advance(state);
  }
  function skipFlow(state) {
    return settle(state, "skipped");
  }
  function setupLater(state) {
    return settle(state, "later");
  }

  function setChecklist(state, item, status) {
    if (!CHECKLIST_ITEMS.includes(item) || !CHECKLIST_STATES.includes(status)) return state;
    state.checklist[item] = status;
    return state;
  }

  /**
   * 由调用方注入探测结果（bridge ← GET /health；provider/test ← 现有 providers/status API）。
   * probes: {bridge: boolean|null, provider: boolean|null, test: boolean|null}
   */
  function evaluateChecklist(state, probes) {
    const p = probes || {};
    state.checklist.extension = "connected"; // 扩展自身在运行 = 已连接
    if (p.bridge != null) state.checklist.bridge = p.bridge ? "connected" : "error";
    if (p.provider != null) state.checklist.provider = p.provider ? "connected" : "error";
    if (p.test != null) state.checklist.test = p.test ? "connected" : "error";
    return state;
  }

  /* ---------------- 持久化（白名单字段，绝不敏感） ---------------- */

  function saveFirstRun(storage, state) {
    try {
      const safe = {
        status: SETTLED.includes(state.status) || state.status === "active" ? state.status : "new",
        step: Math.max(0, Math.min(STEPS.length - 1, state.step | 0)),
        checklist: {},
        settledAt: state.settledAt || null,
      };
      CHECKLIST_ITEMS.forEach((k) => {
        safe.checklist[k] = CHECKLIST_STATES.includes(state.checklist[k]) ? state.checklist[k] : "pending";
      });
      storage.setItem(FIRST_RUN_KEY, JSON.stringify(safe));
      return true;
    } catch (_) {
      return false; // 持久化失败不影响流程
    }
  }

  function loadFirstRun(storage) {
    try {
      const raw = storage.getItem(FIRST_RUN_KEY);
      if (raw == null) return createFirstRunState();
      const parsed = JSON.parse(raw);
      const fresh = createFirstRunState();
      if (!parsed || typeof parsed !== "object") return fresh;
      if (["new", "active"].concat(SETTLED).includes(parsed.status)) fresh.status = parsed.status;
      if (Number.isInteger(parsed.step)) fresh.step = Math.max(0, Math.min(STEPS.length - 1, parsed.step));
      if (parsed.checklist && typeof parsed.checklist === "object") {
        CHECKLIST_ITEMS.forEach((k) => {
          if (CHECKLIST_STATES.includes(parsed.checklist[k])) fresh.checklist[k] = parsed.checklist[k];
        });
      }
      fresh.settledAt = parsed.settledAt || null;
      return fresh;
    } catch (_) {
      return createFirstRunState();
    }
  }

  const api = {
    FIRST_RUN_KEY,
    WELCOME_TITLE,
    STEPS,
    CHECKLIST_ITEMS,
    CHECKLIST_STATES,
    createFirstRunState,
    stepLabel,
    advance,
    back,
    continueFlow,
    skipFlow,
    setupLater,
    setChecklist,
    evaluateChecklist,
    saveFirstRun,
    loadFirstRun,
  };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
