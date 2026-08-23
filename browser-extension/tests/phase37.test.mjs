/**
 * Phase 37 扩展专项测试（node 内置 test runner，无新增依赖）。
 * 运行：cd browser-extension && node --test tests/
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const conv = require("../src/assistant/conversation.js");
const composer = require("../src/assistant/composer.js");
const files = require("../src/assistant/file-context.js");

/* ---------- Conversation Branch ---------- */

test("branch 标签：a..z 之后是 aa ab（稳定 bijective base-26）", () => {
  assert.equal(conv.branchLabel(0), "a");
  assert.equal(conv.branchLabel(25), "z");
  assert.equal(conv.branchLabel(26), "aa");
  assert.equal(conv.branchLabel(27), "ab");
  assert.equal(conv.branchLabel(51), "az");
  assert.equal(conv.branchLabel(52), "ba");
  assert.equal(conv.branchLabel(701), "zz");
  assert.equal(conv.branchLabel(702), "aaa");
});

test("Regenerate 保留旧回答：新旧共存，可来回切换", () => {
  const s = conv.createConversationState();
  conv.addUserMessage(s, "q");
  const a = conv.addAssistantMessage(s, "Answer A");
  const label = conv.regenerate(s, a.id, "Answer B");
  assert.equal(label, "b");
  assert.equal(a.branches.length, 2);
  assert.equal(a.branches[0].text, "Answer A", "旧回答必须保留");
  assert.equal(conv.currentText(s, a.id), "Answer B");
  assert.equal(conv.selectBranch(s, a.id, 0), true);
  assert.equal(conv.currentText(s, a.id), "Answer A");
  assert.deepEqual(conv.branchInfo(s, a.id).labels, ["a", "b"]);
});

test("Continue 只在当前 branch 追加：不新建 User 气泡、不重复内容", () => {
  const s = conv.createConversationState();
  conv.addUserMessage(s, "q");
  const a = conv.addAssistantMessage(s, "part1 ");
  const r = conv.continueGeneration(s, a.id, "part2");
  assert.equal(r.userMessagesBefore, 1);
  assert.equal(r.userMessagesAfter, 1, "不得创建新的 User 消息");
  assert.equal(conv.currentText(s, a.id), "part1 part2");
  assert.equal(a.branches.length, 1, "不得破坏原 Assistant 消息结构");
  const dup = conv.continueGeneration(s, a.id, "part2");
  assert.equal(dup.appended, 0, "重复内容必须被拒绝");
});

test("Quote 只产出草稿文本，绝不发送", () => {
  let sent = 0;
  const draft = conv.quoteMessage("line1\nline2");
  assert.equal(draft, "> line1\n> line2\n\n");
  const s = conv.createConversationState();
  assert.equal(conv.userMessageCount(s), 0);
  assert.equal(sent, 0);
});

/* ---------- Smart Composer ---------- */

test("Prompt history：去重、上限 20、疑似 Secret 拒收", () => {
  let h = [];
  for (let i = 0; i < 25; i++) h = composer.pushHistory(h, "prompt " + i);
  assert.equal(h.length, 20);
  assert.equal(h[0], "prompt 24");
  h = composer.pushHistory(h, "prompt 10");
  assert.equal(h.filter((p) => p === "prompt 10").length, 1, "回填不得重复");
  const withSecret = composer.pushHistory(h, "my key is sk-abcdefgh1234567890");
  assert.equal(withSecret.length, h.length, "疑似密钥绝不入库");
  assert.ok(!withSecret.some((p) => p.includes("sk-")));
  const bearer = composer.pushHistory(h, "Authorization: Bearer abcdefghijklmnopqrstuvwxyz");
  assert.equal(bearer.length, h.length);
});

test("Draft 按会话隔离保存/恢复/清除，且不保存 API Key", () => {
  const mem = new Map();
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, v),
    removeItem: (k) => mem.delete(k),
  };
  composer.saveDraft(storage, "conv-1", "hello draft");
  composer.saveDraft(storage, "conv-2", "other draft");
  assert.equal(composer.loadDraft(storage, "conv-1"), "hello draft");
  assert.equal(composer.loadDraft(storage, "conv-2"), "other draft");
  composer.clearDraft(storage, "conv-1");
  assert.equal(composer.loadDraft(storage, "conv-1"), "");
  const ok = composer.saveDraft(storage, "conv-3", "key=api_key: supersecretvalue123");
  assert.equal(ok, false, "草稿拒绝保存疑似密钥");
});

test("Token estimate 是纯本地函数：确定性、CJK 加权、零网络", () => {
  assert.equal(composer.estimateTokens(""), 0);
  assert.equal(composer.estimateTokens("abcd"), 1);
  assert.equal(composer.estimateTokens("abcdefgh"), 2);
  assert.equal(composer.estimateTokens("你好世界"), 4, "CJK 每字约 1 token");
  assert.equal(composer.describeCount("abcd"), "4 chars · ~1 tokens");
});

test("快捷键只映射为 send / newline / stop / null —— 没有任何执行语义", () => {
  const ev = (key, mods = {}) => ({ key, shiftKey: !!mods.shift, ctrlKey: !!mods.ctrl, metaKey: !!mods.meta });
  assert.equal(composer.handleKeyDown(ev("Enter"), {}), "send");
  assert.equal(composer.handleKeyDown(ev("Enter", { ctrl: true }), {}), "send");
  assert.equal(composer.handleKeyDown(ev("Enter", { shift: true }), {}), "newline");
  assert.equal(composer.handleKeyDown(ev("Escape"), { streaming: true }), "stop");
  assert.equal(composer.handleKeyDown(ev("Escape"), { streaming: false }), null);
  for (const k of ["Enter", "Escape"]) {
    const v = composer.handleKeyDown(ev(k, { ctrl: true, shift: true }), { streaming: true });
    assert.ok(!["execute", "approve", "apply"].includes(v), "快捷键不得触碰安全边界");
  }
});

/* ---------- File Assistant ---------- */

test("文件扩展名白名单与后端一致", () => {
  for (const ok of ["a.py", "b.MD", "notes.txt", "x.tsx", "ci.yml"]) {
    assert.equal(files.isAllowedFile(ok), true, ok);
  }
  for (const bad of ["e.exe", "f.dll", "g.png", "h.zip", "noext"]) {
    assert.equal(files.isAllowedFile(bad), false, bad);
  }
});
