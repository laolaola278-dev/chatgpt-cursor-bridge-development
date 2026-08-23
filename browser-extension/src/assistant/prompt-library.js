/**
 * Prompt Library（Phase 45 · Task 4）——本地提示词库。
 *
 * Create / Edit / Delete / Duplicate / Search / Tags / Favorite / Recently used。
 * 铁律：
 * - 点击 Prompt **只填充 Composer**（fillIntent），用户必须手动检查并发送
 * - 不自动发送 / 不自动执行 / 不自动批准 / 不自动附加 Context
 * - localStorage only；损坏安全恢复；库容量有上限
 */
(function () {
  "use strict";

  const LIBRARY_KEY = "ccb_prompt_library_v1";
  const MAX_PROMPTS = 100;
  const RECENT_LIMIT = 20;

  function createLibrary() {
    return { prompts: [] };
  }

  function _newId() {
    return "p_" + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
  }

  function normalizeTags(tags) {
    return (tags || [])
      .map((t) => String(t || "").trim().replace(/^#+/, "").trim().toLowerCase())
      .filter((t) => t && /^[\w\u4e00-\u9fff-]+$/u.test(t))
      .map((t) => "#" + t)
      .filter((t, i, arr) => arr.indexOf(t) === i);
  }

  function createPrompt(lib, input) {
    const i = input || {};
    const title = String(i.title || "").trim().slice(0, 80);
    const body = String(i.body || "").slice(0, 4000);
    if (!title && !body) return null;
    if (lib.prompts.length >= MAX_PROMPTS) return null;
    const entry = {
      id: _newId(),
      title: title || body.slice(0, 40),
      body,
      tags: normalizeTags(i.tags),
      favorite: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      lastUsedAt: null,
      useCount: 0,
    };
    lib.prompts.unshift(entry);
    return entry;
  }

  function editPrompt(lib, id, patch) {
    const p = lib.prompts.find((x) => x.id === id);
    if (!p) return false;
    const pa = patch || {};
    if (pa.title !== undefined) p.title = String(pa.title).trim().slice(0, 80) || p.title;
    if (pa.body !== undefined) p.body = String(pa.body).slice(0, 4000);
    if (pa.tags !== undefined) p.tags = normalizeTags(pa.tags);
    p.updatedAt = Date.now();
    return true;
  }

  function deletePrompt(lib, id) {
    const before = lib.prompts.length;
    lib.prompts = lib.prompts.filter((p) => p.id !== id);
    return lib.prompts.length < before;
  }

  /** 复制：新 id、标题加 " (copy)"、计数清零。 */
  function duplicatePrompt(lib, id) {
    const src = lib.prompts.find((x) => x.id === id);
    if (!src || lib.prompts.length >= MAX_PROMPTS) return null;
    const copy = Object.assign({}, src, {
      id: _newId(),
      title: (src.title + " (copy)").slice(0, 80),
      tags: src.tags.slice(),
      favorite: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      lastUsedAt: null,
      useCount: 0,
    });
    lib.prompts.unshift(copy);
    return copy;
  }

  function searchLibrary(lib, query) {
    const q = String(query == null ? "" : query).trim().toLowerCase();
    const list = lib.prompts || [];
    if (!q) return list.slice();
    return list.filter((p) =>
      p.title.toLowerCase().includes(q) ||
      p.body.toLowerCase().includes(q) ||
      p.tags.some((t) => t.toLowerCase().includes(q))
    );
  }

  /** F-45-01：主名 togglePromptFavorite；toggleFavorite 为兼容别名（平铺命名空间的合法所有者）。 */
  function togglePromptFavorite(lib, id) {
    const p = lib.prompts.find((x) => x.id === id);
    if (!p) return false;
    p.favorite = !p.favorite;
    return true;
  }

  function recordUse(lib, id, now) {
    const p = lib.prompts.find((x) => x.id === id);
    if (!p) return false;
    p.lastUsedAt = Number(now) || Date.now();
    p.useCount += 1;
    return true;
  }

  function recentlyUsed(lib) {
    return (lib.prompts || [])
      .filter((p) => p.lastUsedAt != null)
      .sort((a, b) => b.lastUsedAt - a.lastUsedAt || a.title.localeCompare(b.title))
      .slice(0, RECENT_LIMIT);
  }

  function favorites(lib) {
    return (lib.prompts || []).filter((p) => p.favorite);
  }

  /** 点击 Prompt 的唯一效果：填充 Composer 的意图。autoSend 恒为 false。 */
  function fillIntent(entry) {
    return {
      intent: "fill-composer",
      promptId: entry ? entry.id : null,
      text: entry ? entry.body : "",
      manual: true,
      autoSend: false,
      autoAttachContext: false,
    };
  }

  function loadLibrary(storage) {
    try {
      const raw = storage.getItem(LIBRARY_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.prompts)) return createLibrary();
      parsed.prompts = parsed.prompts.filter((p) => p && typeof p === "object" && p.id);
      return parsed;
    } catch (_) {
      return createLibrary();
    }
  }

  function saveLibrary(storage, lib) {
    try {
      storage.setItem(LIBRARY_KEY, JSON.stringify({ prompts: (lib.prompts || []).slice(0, MAX_PROMPTS) }));
      return true;
    } catch (_) {
      return false;
    }
  }

  const api = {
    LIBRARY_KEY,
    MAX_PROMPTS,
    RECENT_LIMIT,
    createLibrary,
    normalizeTags,
    createPrompt,
    editPrompt,
    deletePrompt,
    duplicatePrompt,
    searchLibrary,
    togglePromptFavorite,
    toggleFavorite: togglePromptFavorite, // 兼容别名（F-45-01）
    recordUse,
    recentlyUsed,
    favorites,
    fillIntent,
    loadLibrary,
    saveLibrary,
  };
  // F-45-01：显式命名空间 CCB.promptLibrary（含新旧两个名字），平铺层保留兼容别名
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api, { promptLibrary: api });
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api, { promptLibrary: api });
  }
})();
