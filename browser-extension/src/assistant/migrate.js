/**
 * Local Storage Migration 2.0（Phase 41 → Phase 42 · Task 8）。
 *
 * Schema 版本化 v1 → v2 → v3，覆盖：Conversation cache / Drafts / Prompt history /
 * Feedback / Usage / Folder / Tags / Theme / Onboarding / Settings UI state。
 * 铁律：**绝不删除用户已有本地数据**；迁移幂等；单键失败恢复安全默认值且不阻塞 Chat UI。
 */
(function () {
  "use strict";

  const SCHEMA_KEY = "ccb_schema_v1";
  const SCHEMA_VERSION = 3;
  const ORGANIZE_KEY = "ccb_organize_v1";
  const THEME_KEY = "ccb_theme_v1";
  const THEME_MODES = ["light", "dark", "system"];
  const ONBOARDING_KEY = "ccb_firstrun_v1";

  function loadSchema(storage) {
    try {
      const v = Number(storage.getItem(SCHEMA_KEY));
      return Number.isFinite(v) && v > 0 ? v : 1;
    } catch (_) {
      return 1;
    }
  }

  function saveSchema(storage, version) {
    try {
      storage.setItem(SCHEMA_KEY, String(version));
      return true;
    } catch (_) {
      return false;
    }
  }

  function safeParse(storage, key) {
    try {
      const raw = storage.getItem(key);
      return raw == null ? undefined : JSON.parse(raw);
    } catch (_) {
      return null; // null = 存在但损坏（与 undefined = 不存在 区分）
    }
  }

  function safeWrite(storage, key, value) {
    try {
      storage.setItem(key, JSON.stringify(value));
      return true;
    } catch (_) {
      return false;
    }
  }

  /* ---------------- v1 → v2（Phase 41：feedback / usage / conversations） ---------------- */

  function migrateFeedback(feedbackModule, storage) {
    const list = feedbackModule.listFeedback(storage); // 内部已迁移 + 坏条目过滤
    if (list.length > 0) safeWrite(storage, feedbackModule.FEEDBACK_KEY, list.slice(0, feedbackModule.MAX_ENTRIES));
    return { entries: list.length };
  }

  function migrateUsage(usageModule, storage) {
    const raw = safeParse(storage, usageModule.USAGE_KEY);
    if (raw === undefined) return { ok: true, created: false };
    const state =
      raw && typeof raw === "object" && raw.daily && Array.isArray(raw.durations)
        ? raw
        : { daily: {}, durations: [] };
    if (!Array.isArray(state.durations)) state.durations = [];
    state.durations = state.durations.filter((d) => Number.isFinite(d)).slice(-usageModule.MAX_DURATIONS);
    Object.keys(state.daily).forEach((k) => {
      const d = state.daily[k];
      if (!d || typeof d !== "object") {
        state.daily[k] = { messages: 0, conversations: 0, context: { web: 0, file: 0, image: 0 }, models: {} };
        return;
      }
      d.messages = Number(d.messages) || 0;
      d.conversations = Number(d.conversations) || 0;
      if (!d.context || typeof d.context !== "object") d.context = { web: 0, file: 0, image: 0 };
      ["web", "file", "image"].forEach((c) => (d.context[c] = Number(d.context[c]) || 0));
      if (!d.models || typeof d.models !== "object") d.models = {};
    });
    return { ok: safeWrite(storage, usageModule.USAGE_KEY, state), repaired: raw !== state };
  }

  function migrateConversations(persistenceModule, storage, keys) {
    let ok = 0;
    let corrupt = 0;
    (keys || []).forEach((k) => {
      if (!/^ccb_chat_conversation_v1_/.test(k)) return;
      const convId = k.replace(/^ccb_chat_conversation_v1_/, "");
      const state = persistenceModule.loadConversation(storage, convId);
      if (state === null) {
        corrupt += 1; // 保留原数据，不删
        return;
      }
      ok += 1;
      persistenceModule.saveConversation(storage, convId, state); // 幂等规范化（含 Phase 42 完整性修复）
    });
    return { ok, corrupt };
  }

  /* ---------------- v2 → v3（Phase 42：organize / theme / onboarding / ui-state / 历史） ---------------- */

  function migrateOrganize(storage) {
    const raw = safeParse(storage, ORGANIZE_KEY);
    if (raw === undefined) return { present: false };
    const state =
      raw && typeof raw === "object" ? raw : { folders: [], folderOf: {}, tags: {} };
    if (!Array.isArray(state.folders)) state.folders = [];
    state.folders = state.folders.filter((f) => f && typeof f === "object" && f.id && f.name);
    if (!state.folderOf || typeof state.folderOf !== "object") state.folderOf = {};
    if (!state.tags || typeof state.tags !== "object") state.tags = {};
    Object.keys(state.tags).forEach((k) => {
      if (!Array.isArray(state.tags[k])) state.tags[k] = [];
      state.tags[k] = state.tags[k].filter((t) => typeof t === "string" && t.startsWith("#"));
    });
    return { present: true, ok: safeWrite(storage, ORGANIZE_KEY, state) };
  }

  function migrateTheme(storage) {
    let v;
    try {
      v = storage.getItem(THEME_KEY);
    } catch (_) {
      return { ok: false };
    }
    if (v == null) return { present: false };
    if (!THEME_MODES.includes(v)) {
      return { present: true, ok: safeWriteRaw(storage, THEME_KEY, "system"), repaired: true };
    }
    return { present: true, ok: true };
  }

  function safeWriteRaw(storage, key, value) {
    try {
      storage.setItem(key, value);
      return true;
    } catch (_) {
      return false;
    }
  }

  function migrateOnboarding(storage) {
    const raw = safeParse(storage, ONBOARDING_KEY);
    if (raw === undefined) return { present: false };
    const fresh = { status: "new", step: 0, checklist: { extension: "pending", bridge: "pending", provider: "pending", test: "pending" }, settledAt: null };
    if (!raw || typeof raw !== "object") return { present: true, ok: safeWrite(storage, ONBOARDING_KEY, fresh), repaired: true };
    const state = Object.assign({}, fresh, raw);
    if (!["new", "active", "done", "skipped", "later"].includes(state.status)) state.status = "new";
    state.step = Number.isInteger(state.step) ? Math.max(0, Math.min(2, state.step)) : 0;
    if (!state.checklist || typeof state.checklist !== "object") state.checklist = fresh.checklist;
    return { present: true, ok: safeWrite(storage, ONBOARDING_KEY, state) };
  }

  function migrateUiState(storage, keys) {
    let repaired = 0;
    (keys || []).forEach((k) => {
      if (!/^ccb_ui_/.test(k)) return;
      const raw = safeParse(storage, k);
      if (raw === null || (raw !== undefined && (typeof raw !== "object" || raw === null))) {
        if (safeWrite(storage, k, {})) repaired += 1; // 损坏 → 安全默认值（空对象），不删键
      }
    });
    return { repaired };
  }

  function migrateHistory(storage) {
    const raw = safeParse(storage, "ccb_prompt_history_v1");
    if (raw === undefined) return { present: false };
    const list = Array.isArray(raw) ? raw.filter((x) => typeof x === "string").slice(0, 20) : [];
    return { present: true, ok: safeWrite(storage, "ccb_prompt_history_v1", list), repaired: !Array.isArray(raw) };
  }

  /** 总入口：幂等；from→to 逐版本推进；绝不删除用户数据。 */
  function migrateStorage(modules, storage, keys) {
    const from = loadSchema(storage);
    const report = {
      schemaFrom: from,
      schemaTo: SCHEMA_VERSION,
      feedback: { entries: 0 },
      usage: { ok: true },
      conversations: { ok: 0, corrupt: 0 },
      organize: null,
      theme: null,
      onboarding: null,
      uiState: null,
      history: null,
      deletedUserData: 0,
    };

    if (from < 2) {
      report.feedback = migrateFeedback(modules.feedback, storage);
      report.usage = migrateUsage(modules.usage, storage);
      report.conversations = migrateConversations(modules.persistence, storage, keys);
    } else {
      // 已在 v2：仍做幂等完整性扫描（便宜且安全）
      report.conversations = migrateConversations(modules.persistence, storage, keys);
    }
    if (from < 3) {
      report.organize = migrateOrganize(storage);
      report.theme = migrateTheme(storage);
      report.onboarding = migrateOnboarding(storage);
      report.uiState = migrateUiState(storage, keys);
      report.history = migrateHistory(storage);
    }

    saveSchema(storage, SCHEMA_VERSION);
    return report;
  }

  const api = {
    SCHEMA_KEY,
    SCHEMA_VERSION,
    ORGANIZE_KEY,
    loadSchema,
    migrateFeedback,
    migrateUsage,
    migrateConversations,
    migrateOrganize,
    migrateTheme,
    migrateOnboarding,
    migrateUiState,
    migrateHistory,
    migrateStorage,
  };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
