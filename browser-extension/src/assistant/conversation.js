/**
 * Conversation Branch（Phase 37 · Task 1 / Task 2）——纯本地状态，绝不触碰 Backend。
 *
 * - Regenerate 不删除旧回答：旧答案保留为 branch，新答案作为新 branch
 * - 分支标签：a b c ... z aa ab ...（稳定的 bijective base-26）
 * - Continue 只在当前 branch 上追加内容：不新建 User 气泡、不重复已生成内容
 * - Quote 只产出草稿文本（> 引用），从不发送
 * - selectedBranches 是本地选择状态；Backend Conversation Storage 不被修改
 */
(function () {
  "use strict";

  /** 0→a, 25→z, 26→aa, 27→ab, 51→az, 52→ba, 701→zz, 702→aaa */
  function branchLabel(index) {
    let n = Math.max(0, Math.floor(index));
    let s = "";
    do {
      s = String.fromCharCode(97 + (n % 26)) + s;
      n = Math.floor(n / 26) - 1;
    } while (n >= 0);
    return s;
  }

  function createConversationState() {
    return {
      messages: [], // {id, role:"user"|"assistant", text?, branches?, createdAt}
      selectedBranches: {}, // messageId -> branch index
    };
  }

  let seq = 0;
  function nextId(prefix) {
    seq += 1;
    return prefix + "_" + Date.now().toString(36) + "_" + seq;
  }

  function addUserMessage(state, text) {
    const msg = { id: nextId("msg"), role: "user", text: String(text), createdAt: Date.now() };
    state.messages.push(msg);
    return msg;
  }

  function addAssistantMessage(state, text) {
    const msg = {
      id: nextId("msg"),
      role: "assistant",
      branches: [{ id: nextId("br"), text: String(text), createdAt: Date.now() }],
      createdAt: Date.now(),
    };
    state.messages.push(msg);
    state.selectedBranches[msg.id] = 0;
    return msg;
  }

  function currentBranch(msg) {
    return msg.branches[0]; // 由 selectedBranches 决定，见 currentBranchIndex
  }

  function currentBranchIndex(state, messageId) {
    const msg = state.messages.find((m) => m.id === messageId);
    if (!msg || msg.role !== "assistant") return -1;
    const idx = state.selectedBranches[messageId];
    return Number.isInteger(idx) && idx >= 0 && idx < msg.branches.length ? idx : 0;
  }

  function currentText(state, messageId) {
    const msg = state.messages.find((m) => m.id === messageId);
    if (!msg) return "";
    if (msg.role === "user") return msg.text;
    return msg.branches[currentBranchIndex(state, messageId)].text;
  }

  /** Regenerate：保留全部旧回答，新回答作为新 branch 并选中。返回新标签。 */
  function regenerate(state, messageId, newText) {
    const msg = state.messages.find((m) => m.id === messageId && m.role === "assistant");
    if (!msg) return null;
    msg.branches.push({ id: nextId("br"), text: String(newText), createdAt: Date.now() });
    state.selectedBranches[messageId] = msg.branches.length - 1;
    return branchLabel(msg.branches.length - 1);
  }

  function selectBranch(state, messageId, index) {
    const msg = state.messages.find((m) => m.id === messageId && m.role === "assistant");
    if (!msg) return false;
    if (!Number.isInteger(index) || index < 0 || index >= msg.branches.length) return false;
    state.selectedBranches[messageId] = index;
    return true;
  }

  function branchInfo(state, messageId) {
    const msg = state.messages.find((m) => m.id === messageId && m.role === "assistant");
    if (!msg) return null;
    const selected = currentBranchIndex(state, messageId);
    return {
      labels: msg.branches.map((_, i) => branchLabel(i)),
      selected: selected,
      selectedLabel: branchLabel(selected),
      count: msg.branches.length,
    };
  }

  /**
   * Continue：在当前 branch 末尾追加续写内容。
   * - 不创建 User 气泡（返回前后 user 计数供调用方断言）
   * - 不重复已生成内容：若 continuation 与已有结尾重复则被裁剪
   */
  function continueGeneration(state, messageId, continuationText) {
    const msg = state.messages.find((m) => m.id === messageId && m.role === "assistant");
    if (!msg) return null;
    const userBefore = state.messages.filter((m) => m.role === "user").length;
    const branch = msg.branches[currentBranchIndex(state, messageId)];
    let text = String(continuationText || "");
    if (text && branch.text.endsWith(text)) {
      text = ""; // 拒绝重复已生成内容
    }
    branch.text += text;
    branch.continuedAt = Date.now();
    const userAfter = state.messages.filter((m) => m.role === "user").length;
    return { userMessagesBefore: userBefore, userMessagesAfter: userAfter, appended: text.length };
  }

  /** Quote：把消息转成 `> ` 引用草稿。只返回文本 —— 发送与否完全由用户决定。 */
  function quoteMessage(text) {
    const lines = String(text || "").split("\n").map((l) => "> " + l);
    return lines.join("\n") + "\n\n";
  }

  function editUserMessage(state, messageId, newText) {
    const msg = state.messages.find((m) => m.id === messageId && m.role === "user");
    if (!msg) return false;
    msg.text = String(newText);
    msg.editedAt = Date.now();
    return true;
  }

  function deleteUserMessage(state, messageId) {
    const before = state.messages.length;
    state.messages = state.messages.filter((m) => m.id !== messageId);
    delete state.selectedBranches[messageId];
    return state.messages.length < before;
  }

  function userMessageCount(state) {
    return state.messages.filter((m) => m.role === "user").length;
  }

  const api = {
    branchLabel,
    createConversationState,
    addUserMessage,
    addAssistantMessage,
    currentBranchIndex,
    currentText,
    regenerate,
    selectBranch,
    branchInfo,
    continueGeneration,
    quoteMessage,
    editUserMessage,
    deleteUserMessage,
    userMessageCount,
  };

  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
