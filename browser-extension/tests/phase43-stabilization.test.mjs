/**
 * Phase 43 · Stabilization 专项（Task 1 审批同步 + Task 2 确定性排序 + Task 3 流式浸泡子集）。
 * 运行：cd browser-extension && node --test tests/phase43-stabilization.test.mjs
 *
 * 真实长时间浸泡 / Bridge 实停 / 真机刷新等场景在本打包环境无法执行 ——
 * 报告中按 NOT EXECUTED 如实记录，此处覆盖其确定性状态机子集。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const approvalState = require("../src/assistant/approval-state.js");
const usage = require("../src/usage/local-usage.js");
const obs = require("../src/usage/observability.js");
const streaming = require("../src/assistant/streaming.js");
const conv = require("../src/assistant/conversation.js");

const ok = (status, data) => ({ ok: status < 400, status, data });

/* ---------- Task 1 · Approval UI State Synchronization ---------- */

test("approve → UI eventually executed（以真实后端响应为准）", () => {
  const c = approvalState.createApprovalController();
  const begin = c.beginDecide("apr_1", "approve");
  assert.equal(begin.accepted, true);
  assert.equal(c.snapshot("apr_1").status, "executing");
  // 真实后端形状：200 + {status:"executed", result:{...}}
  const out = c.settle("apr_1", begin.generation, ok(200, { status: "executed", result: { written: "notes.txt" } }));
  assert.equal(out.applied, true);
  assert.equal(out.status, "executed");
  assert.deepEqual(out.resultPayload, { written: "notes.txt" });
  assert.equal(c.snapshot("apr_1").status, "executed");
});

test("approve → backend failure → failed + 安全文案（不编造成功）", () => {
  const c = approvalState.createApprovalController();
  const b = c.beginDecide("apr_2", "approve");
  const out = c.settle("apr_2", b.generation, ok(500, { error: "weird-internal-thing" }));
  assert.equal(out.status, "failed");
  assert.equal(out.safeMessage, "Backend unreachable.", "未知错误必须归一到安全词表");
  assert.notEqual(c.snapshot("apr_2").status, "executed");
  // Bridge 不可达（null）同样是 failed
  const b2 = c.beginDecide("apr_3", "approve");
  assert.equal(c.settle("apr_3", b2.generation, null).status, "failed");
});

test("reject → never executed", () => {
  const c = approvalState.createApprovalController();
  const b = c.beginDecide("apr_4", "reject");
  const out = c.settle("apr_4", b.generation, ok(200, { status: "rejected" }));
  assert.equal(out.status, "rejected");
  assert.equal(c.snapshot("apr_4").status, "rejected");
  // 终态后再次批准被拒绝
  assert.equal(c.beginDecide("apr_4", "approve").accepted, false);
});

test("duplicate approve 不重复执行（在途去重 + 终态去重）", () => {
  const c = approvalState.createApprovalController();
  const b1 = c.beginDecide("apr_5", "approve");
  assert.equal(b1.accepted, true);
  const dup = c.beginDecide("apr_5", "approve");
  assert.equal(dup.accepted, false);
  assert.equal(dup.reason, "duplicate-in-flight");
  c.settle("apr_5", b1.generation, ok(200, { status: "executed" }));
  const after = c.beginDecide("apr_5", "approve");
  assert.equal(after.accepted, false);
  assert.equal(after.reason, "already-decided");
});

test("stale event 不污染当前 card（generation 防护）", () => {
  const c = approvalState.createApprovalController();
  const b = c.beginDecide("apr_6", "approve");
  c.markViewChanged(); // 刷新 / 会话切换 → 旧在途结果作废
  const out = c.settle("apr_6", b.generation, ok(200, { status: "executed" }));
  assert.equal(out.applied, false);
  assert.equal(out.reason, "stale");
  assert.equal(c.snapshot("apr_6").status, "executing", "stale 结果不得改写卡片");
});

test("多个 approval 并发互不影响", () => {
  const c = approvalState.createApprovalController();
  const a = c.beginDecide("apr_A", "approve");
  const b = c.beginDecide("apr_B", "approve");
  const r = c.beginDecide("apr_C", "reject");
  c.settle("apr_B", b.generation, ok(500, { error: "rate_limit" }));
  c.settle("apr_A", a.generation, ok(200, { status: "executed" }));
  c.settle("apr_C", r.generation, ok(200, { status: "rejected" }));
  assert.equal(c.snapshot("apr_A").status, "executed");
  assert.equal(c.snapshot("apr_B").status, "failed");
  assert.equal(c.snapshot("apr_B").safeMessage, "Rate limit reached.");
  assert.equal(c.snapshot("apr_C").status, "rejected");
});

test("refresh 后状态正确恢复（failed 可重试，终态保持）", () => {
  const c = approvalState.createApprovalController();
  const b1 = c.beginDecide("apr_7", "approve");
  c.settle("apr_7", b1.generation, ok(503, {}));
  assert.equal(c.snapshot("apr_7").status, "failed");
  assert.equal(c.noteStillPending("apr_7"), "pending", "后端仍 pending → failed 恢复为可重试");
  const b2 = c.beginDecide("apr_7", "approve");
  assert.equal(b2.accepted, true, "恢复后可以重试");
  c.settle("apr_7", b2.generation, ok(200, { status: "executed" }));
  assert.equal(c.noteStillPending("apr_7"), "executed", "终态不被刷新覆盖");
});

test("conflict(409) → needsRefresh，绝不编造 executed", () => {
  const c = approvalState.createApprovalController();
  const b = c.beginDecide("apr_8", "approve");
  const out = c.settle("apr_8", b.generation, ok(409, { error: "approval already decided: rejected" }));
  assert.equal(out.applied, false);
  assert.equal(out.needsRefresh, true);
  assert.equal(out.status, "pending");
  assert.notEqual(c.snapshot("apr_8").status, "executed");
});

test("200 但结果异常（非 executed/rejected）→ failed，不得视为成功", () => {
  const c = approvalState.createApprovalController();
  const b = c.beginDecide("apr_9", "approve");
  const out = c.settle("apr_9", b.generation, ok(200, { status: "pending" }));
  assert.equal(out.status, "failed");
});

/* ---------- Task 2 · Deterministic Usage Ordering ---------- */

function usageStorage() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
}

test("topModels：count 不同按 count DESC；count 相同按模型名 ASC；多次运行完全一致", () => {
  const st = usageStorage();
  const NOW = Date.UTC(2026, 1, 11, 12);
  // zebra 与 alpha 同计数（3），middle 更高（5）
  for (let i = 0; i < 3; i++) usage.recordMessage(st, { model: "zebra-9", durationMs: 10, now: NOW });
  for (let i = 0; i < 3; i++) usage.recordMessage(st, { model: "alpha-1", durationMs: 10, now: NOW });
  for (let i = 0; i < 5; i++) usage.recordMessage(st, { model: "middle-5", durationMs: 10, now: NOW });

  const first = usage.summarize(st, NOW).topModels;
  assert.deepEqual(first, [
    { model: "middle-5", count: 5 },
    { model: "alpha-1", count: 3 },
    { model: "zebra-9", count: 3 },
  ]);
  for (let i = 0; i < 5; i++) {
    assert.deepEqual(usage.summarize(st, NOW).topModels, first, "重复运行必须完全一致（确定性 tiebreaker）");
  }
});

test("observability topErrors / topProviders 同为确定性排序", () => {
  const st = usageStorage();
  for (let i = 0; i < 2; i++) obs.record(st, { ok: false, errorCode: "z_error", provider: "deepseek", model: "deepseek-chat" });
  for (let i = 0; i < 3; i++) obs.record(st, { ok: false, errorCode: "a_error", provider: "openai", model: "gpt-5" });
  const s1 = obs.summarize(st);
  assert.deepEqual(s1.topErrors.map((e) => e.code), ["a_error", "z_error"]);
  assert.deepEqual(s1.topProviders.map((p) => p.provider), ["openai · gpt-5", "deepseek · deepseek-chat"]);
  assert.deepEqual(obs.summarize(st).topErrors, s1.topErrors, "稳定可复现");
});

/* ---------- Task 3 · Streaming Soak（确定性子集；真实长时间浸泡 NOT EXECUTED） ---------- */

test("A/B 正常长流与短流：完整收尾，内容不丢", () => {
  const long = streaming.createStreamSession({});
  long.bind("req_long");
  long.start(0, "q", 1);
  for (let i = 0; i < 500; i++) long.onEvent(i, "TOKEN", "t", "req_long");
  long.onEvent(501, "FINISH", null, "req_long");
  assert.equal(long.state.status, "completed");
  assert.equal(long.state.content.length, 500);

  const short = streaming.createStreamSession({});
  short.start(0, "q", 1);
  short.onEvent(1, "TOKEN", "x");
  short.onEvent(2, "FINISH");
  assert.equal(short.state.status, "completed");
  assert.equal(short.state.content, "x");
});

test("C 首字节前失败：有限重连保持（≤1 次，400ms）", () => {
  const s = streaming.createStreamSession({});
  s.start(0, "q", 1);
  s.fail(5, "backend_unreachable");
  assert.equal(s.state.autoReconnectAllowed, true);
  assert.equal(s.state.reconnectDelayMs, 400);
  s.start(500, "q", 1);
  s.fail(505, "backend_unreachable");
  assert.equal(s.state.autoReconnectAllowed, false, "至多一次");
  assert.equal(s.state.reconnectsUsed, 1);
});

test("D 首字节后 Provider disconnect：保留 token，禁止自动完整重发", () => {
  const s = streaming.createStreamSession({});
  s.start(0, "q", 1);
  s.onEvent(1, "TOKEN", "partial");
  s.fail(2, "provider_unavailable");
  assert.equal(s.state.status, "interrupted");
  assert.equal(s.state.content, "partial", "部分回答不丢失");
  assert.equal(s.state.autoReconnectAllowed, false);
  const intent = s.retryIntent();
  assert.equal(intent.manual, true);
  assert.equal(intent.mustNotResendIfTokensStarted, true);
});

test("E timeout / F cancel：cancel 后不再更新 UI", () => {
  const t = streaming.createStreamSession({ idleMs: 100, maxStreamMs: 1000 });
  t.start(0, "q", 1);
  t.onEvent(1, "TOKEN", "x");
  assert.equal(t.checkTimeout(200), "stream_timeout");
  assert.equal(t.state.lastMessage, "Streaming timed out.");
  assert.equal(t.state.content, "x");

  const c = streaming.createStreamSession({});
  c.start(0, "q", 1);
  c.onEvent(1, "TOKEN", "keep");
  c.stop(2);
  assert.equal(c.state.status, "cancelled");
  c.onEvent(3, "TOKEN", "ghost");
  assert.equal(c.state.content, "keep", "cancel 后禁止继续更新");
});

test("I 刷新 during streaming：旧流结果被 generation 机制隔离（审批同构防护）", () => {
  // 会话切换后旧 stream 的 requestId 不再匹配，事件被丢弃
  const s = streaming.createStreamSession({});
  s.bind("req_old");
  s.start(0, "q", 1);
  s.cleanup(); // 页面卸载 / 会话切换
  s.bind("req_new");
  s.start(10, "q2", 2);
  s.onEvent(11, "TOKEN", "stale-pollution", "req_old");
  assert.equal(s.state.content, "", "旧 requestId 事件必须被丢弃");
  s.onEvent(12, "TOKEN", "fresh", "req_new");
  assert.equal(s.state.content, "fresh");
});

test("K 多会话并发 streaming 互不污染", () => {
  const sessions = [0, 1, 2].map((i) => {
    const s = streaming.createStreamSession({});
    s.bind("req_" + i);
    s.start(0, "q" + i, 1);
    return s;
  });
  sessions.forEach((s, i) => s.onEvent(1, "TOKEN", "msg" + i, "req_" + i));
  sessions.forEach((s, i) => s.onEvent(2, "TOKEN", "X", "req_other")); // 串扰注入
  sessions.forEach((s, i) => assert.equal(s.state.content, "msg" + i));
});

test("G/H Retry / Continue 不重复发送错误请求（意图层保证）", () => {
  const s = streaming.createStreamSession({});
  s.start(0, "explain retry", 1);
  s.onEvent(1, "TOKEN", "half");
  s.fail(2, "backend_unreachable");
  const intent = s.retryIntent();
  assert.equal(intent.reuseUserMessage, "explain retry");
  assert.equal(intent.duplicateUserMessage, false, "Retry 复用而非新增 User 消息");

  const c = conv.createConversationState();
  conv.addUserMessage(c, "q");
  const a = conv.addAssistantMessage(c, "half");
  assert.equal(conv.continueGeneration(c, a.id, "half").appended, 0, "Continue 不重复已生成内容");
  assert.equal(conv.continueGeneration(c, a.id, " more").appended, 5);
  assert.equal(conv.userMessageCount(c), 1);
});
