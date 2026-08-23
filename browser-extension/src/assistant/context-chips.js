/**
 * Context Composer（Phase 45 · Task 6）——Composer 里的统一 Context chips。
 *
 * [Web] / [File] / [Image] 三类 Context 的统一视图模型：
 * name / type / size / status / expiration；支持 reorder / remove / inspect /
 * retry-upload 意图 / expired 状态。
 *
 * 安全链路保持不变：Upload → Approval → Explicit Attach → LLM Request。
 * 禁止：自动上传 / 自动发送 / 自动分析 / 自动 Context switching。
 * inspect 只返回 metadata，绝不返回内容。
 */
(function () {
  "use strict";

  const CONTEXT_TYPES = ["web", "file", "image"];
  const CONTEXT_TTL_MS = 30 * 60 * 1000; // 与后端临时 Context TTL 一致（30 分钟）
  const TYPE_LABEL = { web: "[Web]", file: "[File]", image: "[Image]" };

  function formatSize(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return "—";
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    return (n / 1024 / 1024).toFixed(2) + " MB";
  }

  /**
   * 把三类 Context 归一为 chips。入参：
   * {web?: [{id,name,size?}], files?: [{id,name|filename,size,status,createdAt?}], images?: [同 files]}
   */
  function buildChips(input, now) {
    const i = input || {};
    const ts = Number(now) || Date.now();
    const chips = [];
    (i.web || []).forEach((w) => {
      chips.push({
        id: w.id, type: "web", label: TYPE_LABEL.web, name: w.name || "page context",
        sizeText: formatSize(w.size), status: w.status || "ready", createdAt: null, expiresAt: null,
      });
    });
    (i.files || []).forEach((f) => {
      const createdAt = f.createdAt ? f.createdAt * 1000 : null;
      chips.push({
        id: f.id, type: "file", label: TYPE_LABEL.file, name: f.name || f.filename || "file",
        sizeText: formatSize(f.size), status: f.status || "pending",
        createdAt,
        expiresAt: createdAt ? createdAt + CONTEXT_TTL_MS : null,
      });
    });
    (i.images || []).forEach((g) => {
      const createdAt = g.createdAt ? g.createdAt * 1000 : null;
      chips.push({
        id: g.id, type: "image", label: TYPE_LABEL.image, name: g.name || g.filename || "image",
        sizeText: formatSize(g.size), status: g.status || "pending",
        createdAt,
        expiresAt: createdAt ? createdAt + CONTEXT_TTL_MS : null,
      });
    });
    return chips.map((c) => Object.assign({}, c, { expired: isExpired(c, ts) }));
  }

  function isExpired(chip, now) {
    if (!chip || chip.expiresAt == null) return false;
    return Number(now) > chip.expiresAt;
  }

  function reorderChips(chips, from, to) {
    const arr = (chips || []).slice();
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0 || from >= arr.length || to >= arr.length || from === to) {
      return arr;
    }
    const item = arr.splice(from, 1)[0];
    arr.splice(to, 0, item);
    return arr;
  }

  function removeChip(chips, id) {
    return (chips || []).filter((c) => !(c && c.id === id));
  }

  /** Inspect：仅 metadata（name / type / size / status / 过期时间），绝不包含内容。 */
  function inspectChip(chip) {
    if (!chip) return null;
    return {
      id: chip.id,
      type: chip.type,
      name: chip.name,
      sizeText: chip.sizeText,
      status: chip.status,
      expiresAt: chip.expiresAt,
      expired: !!chip.expired,
      contentIncluded: false,
    };
  }

  /** 上传失败后的重试：只是意图，用户手动触发；绝不自动重传。 */
  function retryUploadIntent(chip) {
    return { intent: "retry-upload", id: chip ? chip.id : null, type: chip ? chip.type : null, manual: true, auto: false };
  }

  /** 过期 Context 的处理建议：移除或重新上传（均手动）。 */
  function expiredAdvice(chip) {
    if (!chip || !chip.expired) return null;
    return {
      expired: true,
      actions: ["remove", "re-upload"],
      autoAction: null, // 绝不自动处理
    };
  }

  const api = {
    CONTEXT_TYPES,
    CONTEXT_TTL_MS,
    TYPE_LABEL,
    buildChips,
    isExpired,
    reorderChips,
    removeChip,
    inspectChip,
    retryUploadIntent,
    expiredAdvice,
    formatSize,
  };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
