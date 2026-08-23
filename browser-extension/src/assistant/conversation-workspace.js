/**
 * Conversation Workspace（Phase 45 · Task 1）。
 *
 * 本地会话管理增强：最近使用排序 / Pin / Archive / Rename / 批量选择操作。
 * 铁律：
 * - 全部本地；Backend Conversation Storage 一字不动
 * - **Archive ≠ Delete**：归档只是标记，会话数据原样保留，随时 unarchive
 * - 不删除用户数据（模块里根本没有 removeConversation）
 * - 批量操作必须二次确认（confirm: true），否则 refused
 * - 每次批量操作返回 undo 记录，失败可恢复
 * - 不重新设计 Folder / Tag 数据模型（folderId / tag 格式沿用 organize.js）
 */
(function () {
  "use strict";

  const WORKSPACE_KEY = "ccb_workspace_v1";
  const MAX_TITLE = 80;
  const BULK_ACTIONS = ["archive", "unarchive", "move", "tag"];

  function createWorkspaceState() {
    return { meta: {} }; // conversationId -> {pinned, archived, title, lastUsedAt}
  }

  function _entry(state, id) {
    if (!state.meta[id]) state.meta[id] = {};
    return state.meta[id];
  }

  function touch(state, id, now) {
    _entry(state, id).lastUsedAt = Number(now) || Date.now();
    return state;
  }

  function pin(state, id) {
    _entry(state, id).pinned = true;
    return state;
  }
  function unpin(state, id) {
    _entry(state, id).pinned = false;
    return state;
  }
  function isPinned(state, id) {
    return !!(_entry(state, id).pinned);
  }

  /** 归档：只打标记，绝不触碰会话内容。 */
  function archive(state, id) {
    _entry(state, id).archived = true;
    return state;
  }
  function unarchive(state, id) {
    _entry(state, id).archived = false;
    return state;
  }
  function isArchived(state, id) {
    return !!(_entry(state, id).archived);
  }

  function rename(state, id, title) {
    const t = String(title == null ? "" : title).trim().slice(0, MAX_TITLE);
    if (!t) return false;
    _entry(state, id).title = t;
    return true;
  }

  function displayTitle(state, conv) {
    const override = conv && state.meta[conv.id] && state.meta[conv.id].title;
    return override || (conv && conv.title) || "(untitled)";
  }

  /**
   * 排序：置顶优先（各自按最近使用降序），其余按最近使用降序；
   * 默认排除已归档（includeArchived 时归档沉底）。
   */
  function sortByRecency(conversations, state, opts) {
    const o = opts || {};
    const lastUsed = (c) => (state.meta[c.id] && state.meta[c.id].lastUsedAt) || c.createdAt || 0;
    const list = (conversations || []).slice();
    const visible = o.includeArchived ? list : list.filter((c) => !isArchived(state, c.id));
    const pinned = visible.filter((c) => isPinned(state, c.id)).sort((a, b) => lastUsed(b) - lastUsed(a));
    const rest = visible.filter((c) => !isPinned(state, c.id)).sort((a, b) => lastUsed(b) - lastUsed(a));
    if (o.includeArchived) {
      const archived = list.filter((c) => isArchived(state, c.id) && !isPinned(state, c.id));
      return pinned.concat(rest.filter((c) => !isArchived(state, c.id)), archived.sort((a, b) => lastUsed(b) - lastUsed(a)));
    }
    return pinned.concat(rest);
  }

  /**
   * 批量操作：必须显式 confirm；返回 {applied, refused?, affected, undo}。
   * undo 记录每个 id 的前值，调用方可原样恢复 —— 操作失败可回滚。
   */
  function bulk(state, ids, action, opts) {
    const o = opts || {};
    if (!BULK_ACTIONS.includes(action)) return { applied: false, refused: true, reason: "unknown-action", affected: [], undo: [] };
    if (o.confirm !== true) return { applied: false, refused: true, reason: "confirmation-required", affected: [], undo: [] };
    if (action === "move" && typeof o.folderId !== "string") {
      return { applied: false, refused: true, reason: "folder-required", affected: [], undo: [] };
    }
    if (action === "tag") {
      const t = String(o.tag || "").trim().replace(/^#+/, "").trim().toLowerCase();
      if (!t || !/^[\w\u4e00-\u9fff-]+$/u.test(t)) {
        return { applied: false, refused: true, reason: "invalid-tag", affected: [], undo: [] };
      }
      o.normalizedTag = "#" + t;
    }

    const undo = [];
    const affected = [];
    (ids || []).forEach((id) => {
      const before = JSON.parse(JSON.stringify(state.meta[id] || {}));
      if (action === "archive") _entry(state, id).archived = true;
      else if (action === "unarchive") _entry(state, id).archived = false;
      else if (action === "move") _entry(state, id).folderId = o.folderId; // 与 organize.folderOf 语义一致的本地映射
      else if (action === "tag") {
        const e = _entry(state, id);
        e.pendingTags = (e.pendingTags || []).concat(o.normalizedTag); // 供 UI 合并进 organize.tags（不直接改 organize 存储）
      }
      undo.push({ id, before });
      affected.push(id);
    });
    return { applied: true, affected, undo };
  }

  /** 应用 undo 记录恢复前值（幂等、可重放）。 */
  function applyUndo(state, undoRecords) {
    (undoRecords || []).forEach((rec) => {
      if (rec && rec.id) state.meta[rec.id] = rec.before || {};
    });
    return state;
  }

  function loadWorkspace(storage) {
    try {
      const raw = storage.getItem(WORKSPACE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (!parsed || typeof parsed !== "object" || typeof parsed.meta !== "object") return createWorkspaceState();
      return { meta: parsed.meta };
    } catch (_) {
      return createWorkspaceState(); // 损坏 → 安全默认值
    }
  }

  function saveWorkspace(storage, state) {
    try {
      storage.setItem(WORKSPACE_KEY, JSON.stringify(state));
      return true;
    } catch (_) {
      return false; // quota 等失败不影响 Chat
    }
  }

  const api = {
    WORKSPACE_KEY,
    MAX_TITLE,
    BULK_ACTIONS,
    createWorkspaceState,
    touch,
    pin,
    unpin,
    isPinned,
    archive,
    unarchive,
    isArchived,
    rename,
    displayTitle,
    sortByRecency,
    bulk,
    applyUndo,
    loadWorkspace,
    saveWorkspace,
  };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
