/**
 * Phase 38 扩展专项测试（node 内置 test runner，无新增依赖）。
 * 运行：cd browser-extension && node --test tests/
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const P = require("../src/assistant/persistence.js");
const S = require("../src/assistant/streaming.js");
const composer = require("../src/assistant/composer.js");
const conv = require("../src/assistant/conversation.js");

function memStorage(failSet = false) {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => {
      if (failSet) throw new Error("quota");
      m.set(k, v);
    },
    removeItem: (k) => m.delete(k),
    _m: m,
  };
}

const msg = (role, text, extra = {}) => ({ id: "m" + Math.random(), role, text, ...extra });

/* ---------- Task 1 · Message Persistence ---------- */

test("key 规范 + 往返恢复（消息 / 分支 / 状态 / lastUserMessage）", () => {
  const st = memStorage();
  assert.equal(P.convKey("abc-123"), "ccb_chat_conversation_v1_abc-123");
  const state = {
    messages: [msg("user", "q"), msg("assistant", "a", { branches: [{ text: "a" }, { text: "b" }], status: "done" })],
    selectedBranches: { m1: 1 },
    lastUserMessage: "q",
  };
  assert.equal(P.saveConversation(st, "abc-123", state).ok, true);
  const back = P.loadConversation(st, "abc-123");
  assert.equal(back.messages.length, 2);
  assert.equal(back.messages[1].branches.length, 2);
  assert.equal(back.selectedBranches.m1, 1);
  assert.equal(P.getLastUserMessage(back), "q");
});

test("刷新时未完成的 stream 恢复为 interrupted，且绝不自动续", () => {
  const st = memStorage();
  P.saveConversation(st, "c1", { messages: [msg("user", "q"), msg("assistant", "half…", { status: "streaming" })] });
  const back = P.loadConversation(st, "c1");
  assert.equal(back.messages[1].status, "interrupted");
  assert.equal(back.messages[1].streamInterrupted, true);
  assert.equal(back.streamInterrupted, true);
  assert.equal(back.messages[1].text, "half…", "已收到 token 必须保留");
});

test("localStorage 不保存 API Key / Authorization / Secret", () => {
  const st = memStorage();
  const state = {
    messages: [msg("user", "plain text")],
    api_key: "sk-test-SECRETKEY123456789",
    authorization: "Bearer abcdefghijklmnopqrstuvwxyz",
    providerSecret: "x",
    settings: { apiKey: "sk-ant-SECRET000111222333", theme: "dark" },
  };
  P.saveConversation(st, "c2", state);
  const raw = st._m.get(P.convKey("c2"));
  assert.ok(!raw.includes("SECRET"), "密钥值不得落盘");
  assert.ok(!raw.includes("Bearer"), "Authorization 不得落盘");
  assert.ok(!/api_?key/i.test(raw), "api_key 键不得落盘");
  const back = P.loadConversation(st, "c2");
  assert.equal(back.settings.theme, "dark", "非敏感字段正常保留");
});

test("上限：最多 200 条消息，超限裁剪最旧", () => {
  const st = memStorage();
  const messages = [];
  for (let i = 0; i < 250; i++) messages.push(msg(i % 2 ? "assistant" : "user", "m" + i));
  const res = P.saveConversation(st, "c3", { messages });
  assert.equal(res.messages, 200);
  const back = P.loadConversation(st, "c3");
  assert.equal(back.messages.length, 200);
  assert.equal(back.messages[199].text, "m249", "保留的是最新消息");
});

test("上限：≤512KB，超限安全裁剪且不崩溃", () => {
  const st = memStorage();
  const messages = [];
  for (let i = 0; i < 40; i++) messages.push(msg("user", "x".repeat(32 * 1024) + i));
  const res = P.saveConversation(st, "c4", { messages });
  assert.equal(res.ok, true);
  assert.ok(st._m.get(P.convKey("c4")).length <= P.MAX_BYTES);
});

test("损坏 JSON / 存储抛错：安全降级，UI 不受影响", () => {
  const st = memStorage();
  st._m.set(P.convKey("bad"), "{not json!!");
  assert.equal(P.loadConversation(st, "bad"), null);
  const failing = memStorage(true);
  assert.equal(P.saveConversation(failing, "c5", { messages: [msg("user", "x")] }).ok, false);
  assert.equal(composer.saveDraft(failing, "c5", "draft"), false, "draft 失败只降级不抛错");
});

/* ---------- Task 2 · Draft 兼容 ---------- */

test("Draft 按会话持久化：刷新可恢复、可清除、不上传", () => {
  const st = memStorage();
  composer.saveDraft(st, "conv-A", "my draft");
  assert.equal(composer.loadDraft(st, "conv-A"), "my draft");
  composer.clearDraft(st, "conv-A");
  assert.equal(composer.loadDraft(st, "conv-A"), "");
  assert.equal(composer.saveDraft(st, "conv-B", "api_key: supersecretvalue123"), false);
});

/* ---------- Task 3–5 · Streaming 策略 ---------- */

test("首字节之前失败：至多一次自动重连（400ms），绝无无限重试", () => {
  const sess = S.createStreamSession({});
  sess.start(0, "hello", 1);
  sess.fail(10, "backend_unreachable");
  assert.equal(sess.state.autoReconnectAllowed, true);
  assert.equal(sess.state.reconnectDelayMs, 400);
  assert.equal(sess.state.reconnectsUsed, 1);
  // 第二次、第三次失败：不再允许（上限 1；800ms 槽位永远轮不到）
  sess.start(100, "hello", 1);
  sess.fail(110, "backend_unreachable");
  assert.equal(sess.state.autoReconnectAllowed, false);
  assert.equal(sess.state.reconnectsUsed, 1);
  sess.start(200, "hello", 1);
  sess.fail(210, "provider_unavailable");
  assert.equal(sess.state.autoReconnectAllowed, false);
});

test("token 已开始后失败：禁止自动重发，内容保留，状态 interrupted", () => {
  const sess = S.createStreamSession({});
  sess.start(0, "q", 1);
  sess.onEvent(5, "TOKEN", "part1 ");
  sess.onEvent(9, "TOKEN", "part2");
  sess.fail(20, "provider_unavailable");
  assert.equal(sess.state.autoReconnectAllowed, false, "禁止自动重发整个请求");
  assert.equal(sess.state.status, "interrupted");
  assert.equal(sess.state.content, "part1 part2", "已收到 token 必须保留");
  assert.equal(sess.retryIntent().mustNotResendIfTokensStarted, true);
});

test("token 丢失检测：无任何事件就结束 → stream_incomplete + 安全文案", () => {
  const sess = S.createStreamSession({});
  sess.start(0, "q", 1);
  const code = sess.endOfStream();
  assert.equal(code, "stream_incomplete");
  assert.equal(sess.state.lastMessage, "Streaming ended unexpectedly. Please retry.");
});

test("idle timeout（30s 默认；注入小值验证）：保留内容并标记", () => {
  assert.equal(S.DEFAULTS.idleMs, 30000);
  assert.equal(S.DEFAULTS.maxStreamMs, 120000);
  const sess = S.createStreamSession({ idleMs: 100, maxStreamMs: 100000 });
  sess.start(0, "q", 1);
  sess.onEvent(10, "TOKEN", "keep me");
  assert.equal(sess.checkTimeout(105), null);
  assert.equal(sess.checkTimeout(111), "stream_timeout");
  assert.equal(sess.state.lastMessage, "Streaming timed out.");
  assert.equal(sess.state.content, "keep me");
  assert.equal(sess.state.status, "interrupted");
});

test("total stream timeout：总时长超限同样触发", () => {
  const sess = S.createStreamSession({ idleMs: 100000, maxStreamMs: 100 });
  sess.start(0, "q", 1);
  sess.onEvent(50, "TOKEN", "x");
  assert.equal(sess.checkTimeout(90), null);
  assert.equal(sess.checkTimeout(101), "stream_timeout");
});

test("Stop：cancelled + 内容保留 + 不自动 Retry/Continue", () => {
  const sess = S.createStreamSession({});
  sess.start(0, "q", 1);
  sess.onEvent(5, "TOKEN", "visible");
  sess.stop(6);
  assert.equal(sess.state.status, "cancelled");
  assert.equal(sess.state.lastErrorCode, "stream_cancelled");
  assert.equal(sess.state.lastMessage, "Streaming stopped.");
  assert.equal(sess.state.content, "visible");
  assert.equal(sess.state.autoReconnectAllowed, false);
  assert.equal(sess.retryIntent().manual, true);
});

/* ---------- Task 9 · Provider Error Mapping ---------- */

test("错误映射使用封闭安全词表", () => {
  assert.equal(S.safeMessageFor("invalid_api_key"), "Invalid API key.");
  assert.equal(S.safeMessageFor("rate_limit"), "Rate limit reached.");
  assert.equal(S.safeMessageFor("provider_unavailable"), "Provider unavailable.");
  assert.equal(S.safeMessageFor("backend_unreachable"), "Backend unreachable.");
  assert.equal(S.safeMessageFor("stream_timeout"), "Streaming timed out.");
  assert.equal(S.safeMessageFor("stream_cancelled"), "Streaming stopped.");
  assert.equal(S.safeMessageFor("stream_incomplete"), "Streaming ended unexpectedly. Please retry.");
  assert.equal(S.safeMessageFor("totally_unknown"), "Backend unreachable.");
});

test("原始 Provider 错误 / 路径 / 密钥永远不展示", () => {
  const evil = 'Traceback (most recent call last): File "/etc/secrets.py" key=sk-abcdefgh1234567890 Authorization: Bearer zzzzzzzzzzzzzzzzzz';
  assert.equal(S.sanitizeRaw(evil), "Backend unreachable.");
  assert.equal(S.sanitizeRaw("all good"), "all good");
  const sess = S.createStreamSession({});
  sess.start(0, "q", 1);
  sess.fail(1, "provider_unavailable");
  assert.ok(!/traceback|\/etc\/|sk-/i.test(sess.state.lastMessage));
});

/* ---------- Retry / Continue 语义 ---------- */

test("Retry 复用最后一条 User message：不重复插入、不新增计数", () => {
  const s = conv.createConversationState();
  conv.addUserMessage(s, "explain retry");
  const a = conv.addAssistantMessage(s, "half…");
  const sess = S.createStreamSession({});
  sess.start(0, "explain retry", conv.userMessageCount(s));
  sess.onEvent(1, "TOKEN", "half…");
  sess.fail(2, "backend_unreachable");
  const intent = sess.retryIntent();
  assert.equal(intent.reuseUserMessage, "explain retry");
  assert.equal(intent.duplicateUserMessage, false);
  assert.equal(conv.userMessageCount(s), sess.state.userMessageCount, "Retry 前后 User 消息数不变");
  // Continue 不重复已生成内容（Phase 37 不变量仍在）
  const r = conv.continueGeneration(s, a.id, "half…");
  assert.equal(r.appended, 0);
});

test("会话 API 无任何 execute / approve / apply / shell 语义", () => {
  const sess = S.createStreamSession({});
  for (const banned of ["execute", "approve", "apply", "shell", "autoRetry"]) {
    assert.equal(typeof sess[banned], "undefined", banned + " 不得存在");
    assert.equal(typeof sess.state[banned], "undefined");
  }
});
