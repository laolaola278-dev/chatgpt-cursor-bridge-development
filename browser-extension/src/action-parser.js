/**
 * action-parser：从 GPT 输出文本中提取 <action> 指令。
 *
 * 约定格式（GPT 侧）：
 *   <action type="file.write" target="projects/demo-app/src/app.py">
 *     {"content": "..."}
 *   </action>
 *
 * 只认 type + target 两个属性都齐备的指令；解析失败宁缺毋滥。
 */
(function () {
  "use strict";

  const ACTION_RE = /<action\s+([^>]*)>([\s\S]*?)<\/action>/g;
  const ATTR_RE = /(\w+)\s*=\s*"([^"]*)"/g;

  /**
   * @param {string} text
   * @returns {Array<{type: string, target: string, payload: any}>}
   */
  function parseActions(text) {
    const actions = [];
    if (typeof text !== "string") return actions;

    let match;
    ACTION_RE.lastIndex = 0;
    while ((match = ACTION_RE.exec(text)) !== null) {
      const attrs = {};
      let attr;
      ATTR_RE.lastIndex = 0;
      while ((attr = ATTR_RE.exec(match[1])) !== null) {
        attrs[attr[1]] = attr[2];
      }

      let payload = null;
      const body = (match[2] || "").trim();
      if (body) {
        try {
          payload = JSON.parse(body);
        } catch (_) {
          payload = { raw: body };
        }
      }

      if (attrs.type && attrs.target) {
        actions.push({ type: attrs.type, target: attrs.target, payload });
      }
    }
    return actions;
  }

  globalThis.CCB = Object.assign(globalThis.CCB || {}, { parseActions });
})();
