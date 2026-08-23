/**
 * Provider / Model UX（Phase 45 · Task 5）——本地模型注册表与能力展示。
 *
 * 镜像后端 GET /assistant/providers 的能力矩阵（Phase 31 规则：本地 mock，无凭据）。
 * 铁律：
 * - **绝无自动 Provider failover / 自动 Model switching / 自动降级**
 * - 能力不足时只返回明确原因码（如 VISION_NOT_SUPPORTED）+ 手动建议，由用户自己换模型
 * - Favorite / Recently used 仅本地，有上限
 */
(function () {
  "use strict";

  const REGISTRY_KEY = "ccb_model_registry_v1";
  const RECENT_MODELS_LIMIT = 10;

  // 与后端 llm_gateway.PROVIDERS 一致的能力矩阵（单一事实源的本地镜像）
  const PROVIDERS = [
    {
      id: "openai",
      label: "OpenAI",
      models: [
        { id: "gpt-5", vision: true, streaming: true, context: true },
        { id: "gpt-4o", vision: true, streaming: true, context: true },
      ],
    },
    {
      id: "anthropic",
      label: "Anthropic",
      models: [
        { id: "claude-sonnet-4-5", vision: true, streaming: true, context: true },
        { id: "claude-haiku-4-5", vision: true, streaming: true, context: true },
      ],
    },
    {
      id: "deepseek",
      label: "DeepSeek",
      models: [
        { id: "deepseek-chat", vision: false, streaming: true, context: true },
        { id: "deepseek-reasoner", vision: false, streaming: true, context: true },
      ],
    },
  ];

  function listProviders() {
    return PROVIDERS.map((p) => ({ id: p.id, label: p.label }));
  }

  function listModels(providerId) {
    const p = PROVIDERS.find((x) => x.id === providerId);
    return p ? p.models.map((m) => Object.assign({}, m)) : [];
  }

  function capabilities(providerId, modelId) {
    const m = listModels(providerId).find((x) => x.id === modelId);
    if (!m) return null;
    return { vision: !!m.vision, streaming: !!m.streaming, context: !!m.context };
  }

  /**
   * 能力检查：不足时返回原因码 + 手动建议。
   * 永远不返回「替代模型选择」这个动作本身 —— 只给信息，决定权在用户。
   */
  function checkCapability(providerId, modelId, need) {
    const caps = capabilities(providerId, modelId);
    if (!caps) return { ok: false, reason: "MODEL_NOT_FOUND", manual: true };
    if (need === "vision" && !caps.vision) {
      return {
        ok: false,
        reason: "VISION_NOT_SUPPORTED",
        message: "该模型不支持图片。请手动选择支持 Vision 的模型。",
        manual: true,
        autoSwitch: false,
      };
    }
    if (need && caps[need] === false) {
      return { ok: false, reason: String(need).toUpperCase() + "_NOT_SUPPORTED", manual: true, autoSwitch: false };
    }
    return { ok: true };
  }

  /** 支持 Vision 的模型清单（仅供 UI 展示，供用户手动选择）。 */
  function visionCapableModels() {
    const out = [];
    PROVIDERS.forEach((p) => p.models.forEach((m) => m.vision && out.push({ provider: p.id, model: m.id })));
    return out;
  }

  function loadRegistry(storage) {
    try {
      const raw = storage.getItem(REGISTRY_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (!parsed || typeof parsed !== "object") return { favorites: [], recent: [] };
      return {
        favorites: Array.isArray(parsed.favorites) ? parsed.favorites.filter((f) => f && f.provider && f.model) : [],
        recent: Array.isArray(parsed.recent) ? parsed.recent.filter((f) => f && f.provider && f.model) : [],
      };
    } catch (_) {
      return { favorites: [], recent: [] };
    }
  }

  function saveRegistry(storage, reg) {
    try {
      storage.setItem(REGISTRY_KEY, JSON.stringify(reg));
      return true;
    } catch (_) {
      return false;
    }
  }

  /** F-45-01：唯一名 toggleModelFavorite —— 平铺层不再使用 toggleFavorite，杜绝静默覆盖。 */
  function toggleModelFavorite(reg, providerId, modelId) {
    const i = reg.favorites.findIndex((f) => f.provider === providerId && f.model === modelId);
    if (i >= 0) reg.favorites.splice(i, 1);
    else reg.favorites.push({ provider: providerId, model: modelId });
    return reg;
  }

  /** 记录最近使用（去重置顶，上限 10）。用户选择后由 UI 调用 —— 不是自动行为。 */
  function recordRecent(reg, providerId, modelId, now) {
    reg.recent = reg.recent.filter((f) => !(f.provider === providerId && f.model === modelId));
    reg.recent.unshift({ provider: providerId, model: modelId, at: Number(now) || Date.now() });
    reg.recent = reg.recent.slice(0, RECENT_MODELS_LIMIT);
    return reg;
  }

  /** 手动选择意图：UI 层执行切换；模块本身不持有任何当前模型状态。 */
  function selectModelIntent(providerId, modelId) {
    return { intent: "select-model", provider: providerId, model: modelId, manual: true, auto: false };
  }

  const api = {
    REGISTRY_KEY,
    RECENT_MODELS_LIMIT,
    PROVIDERS,
    listProviders,
    listModels,
    capabilities,
    checkCapability,
    visionCapableModels,
    loadRegistry,
    saveRegistry,
    toggleModelFavorite,
    recordRecent,
    selectModelIntent,
  };
  // F-45-01：命名空间 CCB.modelRegistry 内保留旧名 toggleFavorite（指向 toggleModelFavorite）；
  // 平铺 CCB 层只暴露唯一名，绝不与 prompt-library 的 toggleFavorite 冲突。
  const modelRegistry = Object.assign({}, api, { toggleFavorite: toggleModelFavorite });
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api, { modelRegistry });
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api, {
      toggleFavorite: toggleModelFavorite, // 模块直接引用方的兼容别名
      modelRegistry,
    });
  }
})();
