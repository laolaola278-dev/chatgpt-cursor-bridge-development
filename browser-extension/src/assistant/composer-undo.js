/**
 * Better Composer 增强（Phase 45 · Task 3）—— undo/redo · 清空 · 草稿冲突防护 · 发送确认策略。
 *
 * **不改变任何既有快捷键语义**（Enter / Shift+Enter / Ctrl+Enter / Escape 仍由 composer.js 负责）。
 * 本模块只提供纯逻辑：
 * - undo / redo 栈（文本历史，有上限，可清空）
 * - 清空 Composer 是显式意图（manual）
 * - Draft conflict protection：两端草稿不一致时**绝不自动覆盖**，交由用户选择
 * - Send confirmation only when necessary：仅当存在未批准附件时要求确认
 */
(function () {
  "use strict";

  const UNDO_LIMIT = 50;

  function createUndoStack(limit) {
    const cap = Math.max(1, Number(limit) || UNDO_LIMIT);
    // 线性历史 + 游标模型：
    // - push 追加一个到达过的状态（相邻重复忽略），游标移到末尾；
    //   游标不在末尾时追加，其后的「未来分支」自然失效（canRedo → false）
    // - undo 返回游标前一个状态；redo 返回游标后一个状态
    let list = [];
    let idx = -1;
    return {
      push(text) {
        const t = String(text == null ? "" : text);
        if (idx >= 0 && idx === list.length - 1 && list[idx] === t) return; // 相邻去重
        list.push(t);
        if (list.length > cap) list.shift();
        idx = list.length - 1;
      },
      undo(_current) {
        if (idx <= 0) return null;
        idx -= 1;
        return list[idx];
      },
      redo(_current) {
        if (idx >= list.length - 1) return null;
        idx += 1;
        return list[idx];
      },
      canUndo: () => idx > 0,
      canRedo: () => idx < list.length - 1,
      clear() {
        list = [];
        idx = -1;
      },
      get size() {
        return list.length;
      },
    };
  }

  function clearComposerIntent() {
    return { intent: "clear-composer", manual: true };
  }

  /**
   * 草稿冲突防护：存储的草稿比当前编辑更新且内容不同 → 冲突。
   * 返回建议（keep: "stored" | "current"），**永不自动覆盖任何一端**。
   */
  function draftConflictProtection(storedDraft, currentDraft, info) {
    const i = info || {};
    const stored = String(storedDraft == null ? "" : storedDraft);
    const current = String(currentDraft == null ? "" : currentDraft);
    if (stored === current) return { conflict: false, keep: "current" };
    const storedAt = Number(i.storedAt) || 0;
    const editStartedAt = Number(i.editStartedAt) || 0;
    if (storedAt > editStartedAt) return { conflict: true, keep: "stored" };
    return { conflict: true, keep: "current" };
  }

  /**
   * 发送确认策略：只有「存在未批准（pending）附件」时才需要确认 ——
   * 避免用户误以为未批准内容会随消息发出。其余场景直接发送，不打扰。
   */
  function needsSendConfirmation(state) {
    const attachments = (state && state.attachments) || [];
    return attachments.some((a) => a && (a.status === "pending" || a.approved === false));
  }

  /** 附件重排（通用版）：越界保持原序，纯函数。 */
  function reorderAttachments(list, from, to) {
    const arr = (list || []).slice();
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0 || from >= arr.length || to >= arr.length || from === to) {
      return arr;
    }
    const item = arr.splice(from, 1)[0];
    arr.splice(to, 0, item);
    return arr;
  }

  function removeAttachment(list, id) {
    return (list || []).filter((a) => !(a && a.id === id));
  }

  const api = {
    UNDO_LIMIT,
    createUndoStack,
    clearComposerIntent,
    draftConflictProtection,
    needsSendConfirmation,
    reorderAttachments,
    removeAttachment,
  };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
