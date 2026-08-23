/**
 * Better Code Block Experience（Phase 39 · Task 7）。
 *
 * Copy（只复制文本）/ Download（只生成本地文件）/ 行号 / 语言识别 / 折叠。
 * 模块 API 中**不存在** run / execute / shell —— 代码块只展示，从不执行。
 */
(function () {
  "use strict";

  const LANG_ALIASES = {
    python: ["python", "py"],
    javascript: ["javascript", "js", "node"],
    typescript: ["typescript", "ts", "tsx"],
    go: ["go", "golang"],
    java: ["java"],
    rust: ["rust", "rs"],
    "c++": ["cpp", "c++", "cc", "cxx"],
    sql: ["sql"],
  };

  const EXT_FOR = {
    python: "py", javascript: "js", typescript: "ts", go: "go",
    java: "java", rust: "rs", "c++": "cpp", sql: "sql", text: "txt",
  };

  function byFence(fence) {
    const f = String(fence || "").trim().toLowerCase();
    for (const lang of Object.keys(LANG_ALIASES)) {
      if (LANG_ALIASES[lang].includes(f)) return lang;
    }
    return null;
  }

  /** 内容启发式：围栏缺失/未知时的兜底识别。 */
  function byContent(code) {
    const s = String(code || "");
    if (/^\s*def\s+\w+\s*\(|^\s*import\s+\w+\s*$/m.test(s)) return "python";
    if (/^\s*(export\s+)?(interface|type)\s+\w+.*[{=]/m.test(s)) return "typescript";
    if (/\bfunction\s+\w+\s*\(|=>\s*[{(]/.test(s)) return "javascript";
    if (/^\s*func\s+(\(\w+\s+\*?\w+\)\s*)?\w+\s*\(/m.test(s)) return "go";
    if (/^\s*(pub\s+)?fn\s+\w+\s*[<(]/m.test(s)) return "rust";
    if (/\bpublic\s+(static\s+)?(class|void)\b/.test(s)) return "java";
    if (/^\s*#include\s*</m.test(s)) return "c++";
    if (/^\s*(select|insert|update|delete|create\s+table)\b/im.test(s)) return "sql";
    return "text";
  }

  function detectLanguage(fence, code) {
    return byFence(fence) || byContent(code);
  }

  function describeBlock(code, fence) {
    const language = detectLanguage(fence, code);
    const lines = String(code == null ? "" : code).replace(/\n$/, "").split("\n");
    return {
      language,
      lines,
      lineCount: lines.length,
      chars: String(code == null ? "" : code).length,
      collapsedDefault: lines.length > 40, // 超长代码块默认折叠（可展开）
    };
  }

  /** Copy：只复制纯文本。 */
  function copyPayload(code) {
    return { kind: "copy", text: String(code == null ? "" : code) };
  }

  /** Download：只生成本地文件（由 UI 层用 Blob 触发下载，无网络、无执行）。 */
  function downloadPayload(code, language) {
    const lang = language && EXT_FOR[language] ? language : "text";
    return {
      kind: "download",
      filename: "snippet." + EXT_FOR[lang],
      mime: "text/plain;charset=utf-8",
      text: String(code == null ? "" : code),
    };
  }

  /** 折叠状态机：纯函数，UI 持有。 */
  function toggleCollapse(state) {
    return { collapsed: !!(state && state.collapsed) === false };
  }

  const api = { LANG_ALIASES, detectLanguage, describeBlock, copyPayload, downloadPayload, toggleCollapse };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
