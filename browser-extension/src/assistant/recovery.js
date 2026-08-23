/**
 * Recovery Center（Phase 41 · Task 3）——Settings 里的故障恢复中心。
 *
 * 只提供只读检查与**本地、可逆/明确范围**的清理动作：
 *   Check Bridge / Check Provider / Reconnect Bridge（非破坏）
 *   Clear transient chat state / Reset local UI state /
 *   Reset onboarding state / Clear local cache（破坏性 → 二次确认 + 范围说明）
 *
 * 绝不：删除 Backend Conversation Storage / Provider 加密 Key / Workspace / Memory；
 * 绝不提供 Auto Fix / Execute / Shell / Repair source / Apply patch。
 * 检查类动作的探测结果由调用方注入（/health 与 providers API），本模块零网络。
 */
(function () {
  "use strict";

  const RECOVERY_KEY = "ccb_recovery_v1";
  const MAX_HISTORY = 20;

  /** 每个破坏性动作的精确作用域（白名单正则）—— 作用域之外的键一律不碰。 */
  const ACTIONS = [
    { id: "check-bridge", label: "Check Bridge", destructive: false },
    { id: "check-provider", label: "Check Provider", destructive: false },
    { id: "reconnect-bridge", label: "Reconnect Bridge", destructive: false },
    {
      id: "clear-transient",
      label: "Clear transient chat state",
      destructive: true,
      scope: "仅 ccb_transient_* 临时标记；不影响会话、草稿、历史、反馈",
      keys: /^ccb_transient_/,
    },
    {
      id: "reset-ui",
      label: "Reset local UI state",
      destructive: true,
      scope: "主题与 UI 标记（ccb_theme_v1 / ccb_ui_*）；不影响聊天数据",
      keys: /^(ccb_theme_v1|ccb_ui_)/,
    },
    {
      id: "reset-onboarding",
      label: "Reset onboarding state",
      destructive: true,
      scope: "首启标记（ccb_firstrun_v1）；下次打开将重新显示 Welcome；不影响会话、草稿、统计",
      keys: /^ccb_firstrun_v1$/,
    },
    {
      id: "clear-cache",
      label: "Clear local cache",
      destructive: true,
      scope: "草稿与附件 metadata（ccb_draft_* / ccb_attach_*）；不删会话、反馈、统计",
      keys: /^(ccb_draft_|ccb_attach_)/,
    },
  ];

  function describeActions() {
    return ACTIONS.map((a) => ({ id: a.id, label: a.label, destructive: a.destructive, scope: a.scope || null }));
  }

  function loadLog(storage) {
    try {
      const raw = storage.getItem(RECOVERY_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.history)) {
        return { lastAction: null, lastResult: null, lastAt: null, history: [] };
      }
      return parsed;
    } catch (_) {
      return { lastAction: null, lastResult: null, lastAt: null, history: [] };
    }
  }

  function saveLog(storage, log) {
    try {
      storage.setItem(RECOVERY_KEY, JSON.stringify(log));
      return true;
    } catch (_) {
      return false;
    }
  }

  /**
   * 执行一个恢复动作。
   * @param probes  {bridge?: boolean|null, provider?: boolean|null} 调用方注入的探测结果
   * @param confirmFn 破坏性动作必须传入且返回 true（二次确认门）
   */
  function runAction(storage, keys, actionId, opts) {
    const o = opts || {};
    const action = ACTIONS.find((a) => a.id === actionId);
    if (!action) return { action: actionId, result: "unknown-action", at: Date.now() };

    let result;
    let detail = null;

    if (!action.destructive) {
      if (action.id === "check-bridge") {
        result = o.probes && o.probes.bridge === true ? "connected" : o.probes && o.probes.bridge === false ? "unreachable" : "unknown";
      } else if (action.id === "check-provider") {
        result = o.probes && o.probes.provider === true ? "configured" : o.probes && o.probes.provider === false ? "not-configured" : "unknown";
      } else {
        // reconnect-bridge：只发出意图，由 UI 层重新触发 /health 探测；模块不联网
        result = "reconnect-requested";
        detail = "UI 层将重新探测 /health；本模块不发起网络请求";
      }
    } else {
      if (typeof o.confirmFn !== "function" || o.confirmFn() !== true) {
        return { action: actionId, result: "refused", reason: "未通过二次确认", at: Date.now() };
      }
      let removed = 0;
      (keys || []).forEach((k) => {
        if (action.keys.test(k)) {
          try {
            storage.removeItem(k);
            removed += 1;
          } catch (_) {
            /* 单项失败不中断 */
          }
        }
      });
      result = "cleared";
      detail = "已删除 " + removed + " 个本地键（" + action.scope + "）";
    }

    const log = loadLog(storage);
    const record = { action: actionId, result, at: Date.now() };
    log.lastAction = actionId;
    log.lastResult = result;
    log.lastAt = record.at;
    log.history.unshift(record);
    log.history = log.history.slice(0, MAX_HISTORY);
    saveLog(storage, log);
    return Object.assign({ detail }, record);
  }

  function recoveryStatus(storage) {
    return loadLog(storage);
  }

  const api = { RECOVERY_KEY, ACTIONS, describeActions, runAction, recoveryStatus };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
