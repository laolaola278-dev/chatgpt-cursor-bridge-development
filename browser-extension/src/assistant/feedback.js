/**
 * Feedback System 2.0（Phase 41 · Task 1 / Task 2，兼容 Phase 40 数据）。
 *
 * History / Detail / Delete / Export JSON / Privacy Preview。
 * 自动收集严格限于白名单三件套：Browser version / Extension version / Last local error code。
 * 禁止收集：Chat / Prompt / Response / Conversation / 文件 / 图片 / 网页内容 /
 *           API Key / Authorization / Provider Secret / workspace 路径 / stack trace / token。
 * 仅 localStorage；不自动上传；无网络原语；导出 JSON 同样脱敏。
 */
(function () {
  "use strict";

  const FEEDBACK_KEY = "ccb_feedback_v1";
  const MAX_ENTRIES = 50;
  const LIMITS = { description: 2000, repro: 2000, page: 200, version: 40 };

  const TYPES = ["Bug", "UX Issue", "Feature Request", "Other"];
  const STATUSES = ["open", "exported", "closed"];

  const EXPORT_FIELDS = [
    "id", "type", "status", "description", "reproductionSteps", "currentPage",
    "browserVersion", "extensionVersion", "lastErrorCode", "createdAt",
  ];

  const SECRET_VALUE_RE =
    /(sk-[A-Za-z0-9_-]{8,}|sk-ant-[A-Za-z0-9_-]{8,}|bearer\s+[A-Za-z0-9._\-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i;

  function redact(value) {
    return typeof value === "string" && SECRET_VALUE_RE.test(value) ? "[redacted]" : value;
  }

  /** 自动诊断字段白名单 —— 只有这三样。 */
  function collectAutoFields(env) {
    const e = env || {};
    return {
      browser: String(e.browser || "").slice(0, 80),
      extensionVersion: String(e.extensionVersion || "").slice(0, LIMITS.version),
      lastErrorCode: e.lastErrorCode == null ? null : String(e.lastErrorCode).slice(0, 60),
    };
  }

  /* ---------------- Phase 40 数据迁移（Task 13：不删除用户数据，只补全） ---------------- */

  function migrateEntry(raw) {
    if (!raw || typeof raw !== "object") return null;
    const auto = raw.auto && typeof raw.auto === "object" ? raw.auto : {};
    return {
      id: String(raw.id || "fb_" + Date.now().toString(36)),
      type: TYPES.includes(raw.type) ? raw.type : "Other",
      status: STATUSES.includes(raw.status) ? raw.status : "open",
      description: redact(String(raw.description || "").slice(0, LIMITS.description)),
      reproductionSteps: redact(String(raw.reproductionSteps || raw.repro || "").slice(0, LIMITS.repro)),
      currentPage: String(raw.currentPage || raw.page || "").slice(0, LIMITS.page),
      browserVersion: String(auto.browser || raw.browserVersion || "").slice(0, 80),
      extensionVersion: String(auto.extensionVersion || raw.extensionVersion || "").slice(0, LIMITS.version),
      lastErrorCode: auto.lastErrorCode == null ? (raw.lastErrorCode || null) : String(auto.lastErrorCode).slice(0, 60),
      createdAt: String(raw.createdAt || new Date().toISOString()),
      auto: {
        browser: String(auto.browser || raw.browserVersion || "").slice(0, 80),
        extensionVersion: String(auto.extensionVersion || raw.extensionVersion || "").slice(0, LIMITS.version),
        lastErrorCode: auto.lastErrorCode == null ? (raw.lastErrorCode || null) : String(auto.lastErrorCode).slice(0, 60),
      },
    };
  }

  function loadAll(storage) {
    try {
      const raw = storage.getItem(FEEDBACK_KEY);
      const list = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(list)) return [];
      return list.map(migrateEntry).filter(Boolean); // 单条坏数据被丢弃，不影响其余
    } catch (_) {
      return [];
    }
  }

  function saveAll(storage, list) {
    try {
      storage.setItem(FEEDBACK_KEY, JSON.stringify(list.slice(0, MAX_ENTRIES)));
      return true;
    } catch (_) {
      return false;
    }
  }

  /* ---------------- Privacy Preview（Task 2：提交前明确告知，Submit/Cancel 由 UI 触发） ---------------- */

  function privacyPreview(input, env) {
    const i = input || {};
    return {
      included: [
        "你填写的描述（≤" + LIMITS.description + " 字符）",
        i.reproductionSteps || i.repro ? "你填写的复现步骤" : null,
        i.currentPage || i.page ? "你填写的当前页面" : null,
        "Browser version",
        "Extension version",
        "Last local error code",
      ].filter(Boolean),
      excluded: [
        "Chat 内容 / Prompt / Assistant 回复",
        "会话（Conversation）",
        "文件内容",
        "图片内容",
        "网页内容",
        "API Key / Authorization Header / Provider Secret",
        "Workspace 路径",
        "Stack trace / Token",
      ],
      auto: collectAutoFields(env),
      note: "反馈仅保存到本地 localStorage；不存在自动上传。",
    };
  }

  /* ---------------- CRUD ---------------- */

  function createFeedback(storage, input, env) {
    const i = input || {};
    const entry = migrateEntry({
      id: "fb_" + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36),
      type: TYPES.includes(i.type) ? i.type : "Other",
      status: "open",
      description: String(i.description || ""),
      reproductionSteps: String(i.reproductionSteps || i.repro || ""),
      currentPage: String(i.currentPage || i.page || ""),
      extensionVersion: String(i.extensionVersion || ""),
      createdAt: new Date().toISOString(),
      auto: collectAutoFields(env),
    });
    const list = loadAll(storage);
    list.unshift(entry);
    const ok = saveAll(storage, list);
    return { entry, saved: ok };
  }

  function listFeedback(storage) {
    return loadAll(storage);
  }

  function getFeedback(storage, id) {
    return loadAll(storage).find((f) => f.id === id) || null;
  }

  function deleteFeedback(storage, id) {
    const list = loadAll(storage);
    const next = list.filter((f) => f && f.id !== id);
    if (next.length === list.length) return false;
    return saveAll(storage, next);
  }

  /** 导出 JSON：字段白名单 + 值脱敏；绝不含 Secret / Chat / File / Image 内容。 */
  function exportFeedbackJSON(storage) {
    const list = loadAll(storage).map((f) => {
      const out = {};
      EXPORT_FIELDS.forEach((k) => {
        out[k] = redact(f[k]);
      });
      return out;
    });
    return JSON.stringify({ exportedAt: new Date().toISOString(), count: list.length, feedback: list }, null, 2);
  }

  function clearFeedback(storage) {
    try {
      storage.removeItem(FEEDBACK_KEY);
      return true;
    } catch (_) {
      return false;
    }
  }

  const api = {
    FEEDBACK_KEY,
    MAX_ENTRIES,
    TYPES,
    STATUSES,
    EXPORT_FIELDS,
    collectAutoFields,
    privacyPreview,
    createFeedback,
    listFeedback,
    getFeedback,
    deleteFeedback,
    exportFeedbackJSON,
    clearFeedback,
    migrateEntry,
  };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
