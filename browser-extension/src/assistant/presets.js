/**
 * Prompt Presets（Phase 36 · Task 3）。
 *
 * 铁律：点击 preset 只填充 Composer ——
 *   不自动发送、不自动请求 LLM、不自动执行 Tool、不自动批准 Proposal。
 * 已有草稿 / Context / 附件 / Streaming 状态一律不被破坏。
 */
(function () {
  "use strict";

  const PROMPT_PRESETS = [
    { id: "explain", label: "Explain", template: "Explain the following code step by step:\n\n" },
    { id: "summarize", label: "Summarize", template: "Summarize the following content in 5 bullet points:\n\n" },
    { id: "rewrite", label: "Rewrite", template: "Rewrite the following text to be clearer and more concise. Keep the meaning unchanged:\n\n" },
    { id: "translate", label: "Translate", template: "Translate the following content to English. Preserve code blocks as-is:\n\n" },
    { id: "review-code", label: "Review code", template: "Review the following code for bugs, security issues and readability. Do not modify anything:\n\n" },
    { id: "suggest-tests", label: "Suggest tests", template: "Suggest a test plan and test cases for the following code. Do not modify anything:\n\n" },
  ];

  /**
   * 把 preset 模板安全插入目标 Composer。
   *
   * @param {{value?: string, disabled?: boolean, streaming?: boolean, onInput?: (v: string) => void}} target
   * @param {string} presetId
   * @returns {{applied: boolean, reason?: string, preset?: string}}
   */
  function applyPreset(target, presetId) {
    if (!target) return { applied: false, reason: "no-target" };
    // Streaming / 禁用状态下完全不动 Composer，避免破坏进行中的请求
    if (target.disabled || target.streaming) return { applied: false, reason: "busy" };

    const preset = PROMPT_PRESETS.find((p) => p.id === presetId);
    if (!preset) return { applied: false, reason: "unknown-preset" };

    const existing = typeof target.value === "string" ? target.value : "";
    const next = existing.trim()
      ? existing.replace(/\s+$/, "") + "\n\n" + preset.template
      : preset.template;

    target.value = next;
    if (typeof target.onInput === "function") {
      try {
        target.onInput(next);
      } catch (_) {
        /* onInput 只是通知，失败不影响填充结果 */
      }
    }
    // 注意：这里从不调用任何 send / submit —— 用户必须检查后手动发送
    return { applied: true, preset: preset.id };
  }

  globalThis.CCB = Object.assign(globalThis.CCB || {}, { PROMPT_PRESETS, applyPreset });

  // 供 node --test 直接加载（CommonJS 环境）
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { PROMPT_PRESETS, applyPreset };
  }
})();
