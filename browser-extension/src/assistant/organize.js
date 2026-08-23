/**
 * Conversation Folders & Tags（Phase 39 · Task 2 / Task 3）。
 *
 * 全部本地：Folder / Tag 状态与消息完全分离，绝不回写消息体 ——
 * 因此天然不会进入 Provider request、不会触碰 Backend Conversation Storage。
 * 删除 Folder 只解除归属，**不删除任何 Conversation**。
 */
(function () {
  "use strict";

  const DEFAULT_FOLDERS = ["Work", "Study", "Coding", "Personal"];
  const SUGGESTED_TAGS = ["#python", "#ai", "#debug", "#research"];

  function createOrganizeState() {
    return {
      folders: DEFAULT_FOLDERS.map((name, i) => ({ id: "f" + (i + 1), name })),
      folderOf: {}, // conversationId -> folderId
      tags: {},     // conversationId -> ["#tag", ...]
    };
  }

  /* ---------------- Folders ---------------- */

  function createFolder(state, name) {
    const n = String(name || "").trim();
    if (!n) return null;
    if (state.folders.some((f) => f.name.toLowerCase() === n.toLowerCase())) return null;
    const id = "f" + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
    state.folders.push({ id, name: n });
    return id;
  }

  function renameFolder(state, folderId, name) {
    const n = String(name || "").trim();
    if (!n) return false;
    const f = state.folders.find((x) => x.id === folderId);
    if (!f) return false;
    if (state.folders.some((x) => x.id !== folderId && x.name.toLowerCase() === n.toLowerCase())) return false;
    f.name = n;
    return true;
  }

  /** 删除 Folder：会话保留，仅解除归属（等效于「移出」）。 */
  function deleteFolder(state, folderId) {
    const before = state.folders.length;
    state.folders = state.folders.filter((f) => f.id !== folderId);
    if (state.folders.length === before) return false;
    Object.keys(state.folderOf).forEach((convId) => {
      if (state.folderOf[convId] === folderId) delete state.folderOf[convId];
    });
    return true;
  }

  function moveConversation(state, conversationId, folderId) {
    if (folderId == null) {
      delete state.folderOf[conversationId]; // 移出 Folder
      return true;
    }
    if (!state.folders.some((f) => f.id === folderId)) return false;
    state.folderOf[conversationId] = folderId;
    return true;
  }

  /** folderId: 具体 id | "all" | "none"（未分类） */
  function filterByFolder(conversations, state, folderId) {
    if (!folderId || folderId === "all") return conversations.slice();
    return conversations.filter((c) => {
      const f = state.folderOf[c.id];
      return folderId === "none" ? !f : f === folderId;
    });
  }

  /* ---------------- Tags ---------------- */

  /** 归一化：python → #python；#Python → #python；"  #AI " → #ai；非法 → null */
  function normalizeTag(input) {
    const t = String(input || "").trim().replace(/^#+/, "").trim().toLowerCase();
    if (!t) return null;
    if (!/^[\w\u4e00-\u9fff-]+$/u.test(t)) return null;
    return "#" + t;
  }

  function addTag(state, conversationId, rawTag) {
    const tag = normalizeTag(rawTag);
    if (!tag) return null;
    const list = state.tags[conversationId] || (state.tags[conversationId] = []);
    if (!list.includes(tag)) list.push(tag);
    return tag;
  }

  function removeTag(state, conversationId, rawTag) {
    const tag = normalizeTag(rawTag);
    const list = state.tags[conversationId];
    if (!tag || !list) return false;
    const i = list.indexOf(tag);
    if (i < 0) return false;
    list.splice(i, 1);
    return true;
  }

  /** 全局重命名：所有会话中的旧 tag 换成新 tag。 */
  function renameTag(state, oldRaw, newRaw) {
    const from = normalizeTag(oldRaw);
    const to = normalizeTag(newRaw);
    if (!from || !to) return 0;
    let n = 0;
    Object.keys(state.tags).forEach((convId) => {
      const list = state.tags[convId];
      const i = list.indexOf(from);
      if (i >= 0) {
        list.splice(i, 1);
        if (!list.includes(to)) list.push(to);
        n += 1;
      }
    });
    return n;
  }

  function filterByTag(conversations, state, tag) {
    const t = normalizeTag(tag);
    if (!t) return conversations.slice();
    return conversations.filter((c) => (state.tags[c.id] || []).includes(t));
  }

  function tagsOf(state, conversationId) {
    return (state.tags[conversationId] || []).slice();
  }

  const api = {
    DEFAULT_FOLDERS,
    SUGGESTED_TAGS,
    createOrganizeState,
    createFolder,
    renameFolder,
    deleteFolder,
    moveConversation,
    filterByFolder,
    normalizeTag,
    addTag,
    removeTag,
    renameTag,
    filterByTag,
    tagsOf,
  };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
