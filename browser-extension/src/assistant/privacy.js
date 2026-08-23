/**
 * Privacy Center 2.0（Phase 41 → Phase 42 · Task 15）。
 *
 * Local / Sent-only-when-explicitly-requested / Never-automatically-sent 三分区
 * + Data Retention（保存位置 / 上限 / 可清理，不展示内部敏感路径）。
 * 每个 Clear：明确范围 + 二次确认；只动 ccb_ 前缀本地键 ——
 * Backend 加密 Provider Key 与 Backend 会话不在扩展存储里，结构上无法误删。
 */
(function () {
  "use strict";

  const LOCAL_CATEGORIES = {
    conversations: { re: /^ccb_chat_conversation_v1_/, label: "Conversations cache" },
    prompts: { re: /^ccb_prompt_history_v1$/, label: "Prompt history" },
    drafts: { re: /^ccb_draft_/, label: "Drafts" },
    feedback: { re: /^ccb_feedback_v1$/, label: "Feedback" },
    usage: { re: /^ccb_usage_v1$/, label: "Usage statistics" },
    attachments: { re: /^ccb_attach_/, label: "Attachment metadata" },
    observability: { re: /^ccb_observability_v1$/, label: "Observability metadata" },
    diagnostics: { re: /^ccb_recovery_v1$/, label: "Diagnostics metadata" },
  };

  const SENT_EXPLICITLY = [
    "Chat message（你按下发送之后）",
    "Selected Web Context（Ask AI → 预览 → 你确认发送）",
    "Explicit File Context（审批通过 + 你显式附加）",
    "Explicit Image Context（审批通过 + 你显式附加）",
  ];

  const NEVER_AUTO_SENT = [
    "后台页面（background page）",
    "浏览历史（browsing history）",
    "Workspace 内容（除非你显式附加为 Context）",
    "隐藏标签页（hidden tabs）",
    "剪贴板（clipboard）",
    "未经 Ask AI 的完整页面",
    "未显式附加的文件",
    "未显式附加的图片",
  ];

  // 兼容 Phase 41 的常量名
  const NETWORK_DATA = [
    "Chat requests（你显式发送后）",
    "Explicit Web Context（Ask AI 触发并确认后）",
    "Explicit File Context（审批 + 显式附加后）",
    "Explicit Image Context（审批 + 显式附加后）",
    "Provider requests（经本地 Bridge 的 LLM Gateway）",
  ];

  const NEVER_COLLECTED = [
    "API Keys（扩展不存储，Bridge 端 AES-256-GCM 加密存储）",
    "Authorization headers",
    "隐藏浏览历史",
    "后台页面内容",
    "未经显式 Context 的 workspace 内容",
    "反馈自动上传（不存在上传通道）",
    "使用统计中的任何内容（只有计数与时长）",
  ];

  /** Data Retention：位置一律表述为「浏览器 localStorage」，不暴露内部路径。 */
  const DATA_RETENTION = [
    { key: "Conversations cache", where: "浏览器 localStorage", cap: "每会话 200 条消息 / 512KB", clearable: "Settings → Storage Management（二次确认）" },
    { key: "Prompt history", where: "浏览器 localStorage", cap: "最近 20 条", clearable: "Settings → Storage Management" },
    { key: "Drafts", where: "浏览器 localStorage", cap: "每会话 1 份", clearable: "Settings → Privacy / Storage" },
    { key: "Feedback", where: "浏览器 localStorage", cap: "最近 50 条", clearable: "Settings → Privacy Center" },
    { key: "Usage statistics", where: "浏览器 localStorage", cap: "≤200 条时长样本", clearable: "Settings → Privacy Center" },
    { key: "Observability metadata", where: "浏览器 localStorage", cap: "≤200 条样本 · 计数有界", clearable: "Settings → Privacy Center" },
    { key: "Attachment metadata", where: "浏览器 localStorage", cap: "仅文件名/大小", clearable: "Settings → Storage Management" },
    { key: "Theme / Onboarding / UI state", where: "浏览器 localStorage", cap: "单个标记", clearable: "Settings → Recovery Center" },
  ];

  function describeLocalData(storage, keys) {
    const out = {};
    Object.keys(LOCAL_CATEGORIES).forEach((cat) => {
      out[cat] = { label: LOCAL_CATEGORIES[cat].label, count: 0, bytes: 0 };
    });
    let total = 0;
    (keys || []).forEach((k) => {
      let bytes = 0;
      try {
        bytes = String(storage.getItem(k) || "").length * 2;
      } catch (_) {
        bytes = 0;
      }
      Object.keys(LOCAL_CATEGORIES).forEach((cat) => {
        if (LOCAL_CATEGORIES[cat].re.test(k)) {
          out[cat].count += 1;
          out[cat].bytes += bytes;
          total += bytes;
        }
      });
    });
    return { categories: out, totalBytes: total };
  }

  function describeRetention() {
    return DATA_RETENTION.map((r) => Object.assign({}, r));
  }

  function _requireConfirm(confirmFn) {
    return typeof confirmFn === "function" && confirmFn() === true;
  }

  function _clearByPrefix(storage, keys, re) {
    let removed = 0;
    (keys || []).forEach((k) => {
      if (re.test(k)) {
        try {
          storage.removeItem(k);
          removed += 1;
        } catch (_) {
          /* noop */
        }
      }
    });
    return removed;
  }

  function clearLocalFeedback(storage, confirmFn) {
    const scope = "Feedback（ccb_feedback_v1）";
    if (!_requireConfirm(confirmFn)) return { scope, refused: true };
    try {
      storage.removeItem("ccb_feedback_v1");
    } catch (_) {
      /* noop */
    }
    return { scope, cleared: true, refused: false };
  }

  function clearLocalUsage(storage, confirmFn) {
    const scope = "Usage + Observability（ccb_usage_v1 / ccb_observability_v1）";
    if (!_requireConfirm(confirmFn)) return { scope, refused: true };
    try {
      storage.removeItem("ccb_usage_v1");
      storage.removeItem("ccb_observability_v1");
    } catch (_) {
      /* noop */
    }
    return { scope, cleared: true, refused: false };
  }

  function clearLocalCache(storage, keys, confirmFn) {
    const scope = "Drafts + Attachment metadata（ccb_draft_* / ccb_attach_*）";
    if (!_requireConfirm(confirmFn)) return { scope, refused: true };
    const removed =
      _clearByPrefix(storage, keys, /^ccb_draft_/) + _clearByPrefix(storage, keys, /^ccb_attach_/);
    return { scope, removed, refused: false };
  }

  const api = {
    LOCAL_CATEGORIES,
    SENT_EXPLICITLY,
    NEVER_AUTO_SENT,
    NETWORK_DATA,
    NEVER_COLLECTED,
    DATA_RETENTION,
    describeLocalData,
    describeRetention,
    clearLocalFeedback,
    clearLocalUsage,
    clearLocalCache,
  };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
