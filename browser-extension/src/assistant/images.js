/**
 * Image Context Enhancement（Phase 39 · Task 6）。
 *
 * 缩略图缓存（内存 LRU，从不上传）/ 多图排序 / 描述 metadata / 重新选择 / Composer chips。
 * 安全链路不变：Upload → ApprovalStore → Human Approval → Explicit Attach → LLM Gateway。
 * 本模块**没有任何**上传 / 发送 / 分析函数 —— 全部由用户显式触发（image-context.js 面板）。
 */
(function () {
  "use strict";

  /** 内存 LRU 缩略图缓存：只存本地预览，绝不离开浏览器。 */
  function createThumbnailCache(cap) {
    const limit = Math.max(1, Number(cap) || 32);
    const map = new Map();
    return {
      get(id) {
        if (!map.has(id)) return undefined;
        const v = map.get(id);
        map.delete(id);
        map.set(id, v); // LRU 提升
        return v;
      },
      set(id, value) {
        if (map.has(id)) map.delete(id);
        map.set(id, value);
        while (map.size > limit) map.delete(map.keys().next().value);
      },
      has: (id) => map.has(id),
      get size() {
        return map.size;
      },
      clear: () => map.clear(),
    };
  }

  /** 多图排序：把 from 位置的图片移动到 to 位置（稳定、纯函数）。 */
  function moveImage(list, from, to) {
    const arr = (list || []).slice();
    if (
      !Number.isInteger(from) || !Number.isInteger(to) ||
      from < 0 || to < 0 || from >= arr.length || to >= arr.length || from === to
    ) {
      return arr;
    }
    const item = arr.splice(from, 1)[0];
    arr.splice(to, 0, item);
    return arr;
  }

  /** 图片描述：纯 metadata，截断 200 字；不是分析，不产生任何推断字段。 */
  function describeImage(meta, description) {
    return Object.assign({}, meta, {
      description: String(description == null ? "" : description).slice(0, 200),
    });
  }

  /** 重新选择：只返回意图，由 UI 打开文件选择器；没有自动重选。 */
  function reselectIntent(imageId) {
    return { intent: "reselect", imageId, manual: true };
  }

  /** Composer attachment chip：📷 image1.png */
  function chipLabel(file) {
    const name = (file && (file.filename || file.name)) || "image";
    return "📷 " + name;
  }

  const api = { createThumbnailCache, moveImage, describeImage, reselectIntent, chipLabel };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
