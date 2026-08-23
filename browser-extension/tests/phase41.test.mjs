/**
 * Phase 41 · Open Beta Feedback Loop & Production Hardening 扩展专项测试。
 * 运行：cd browser-extension && node --test tests/phase41.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..");

const feedback = require("../src/assistant/feedback.js");
const recovery = require("../src/assistant/recovery.js");
const privacy = require("../src/assistant/privacy.js");
const migrate = require("../src/assistant/migrate.js");
const streaming = require("../src/assistant/streaming.js");
const diag = require("../src/assistant/diagnostics.js");
const usage = require("../src/usage/local-usage.js");
const persistence = require("../src/assistant/persistence.js");

function memStorage(seed) {
  const m = new Map(Object.entries(seed || {}));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, v),
    removeItem: (k) => m.delete(k),
    keys: () => [...m.keys()],
    m,
  };
}

/* ---------- Task 1 · Feedback 2.0 ---------- */

test("Feedback 2.0 模型：type / status / detail / delete / 历史", () => {
  const st = memStorage();
  const { entry } = feedback.createFeedback(
    st,
    { type: "Bug", description: "停止按钮无响应", repro: "1. 发送 2. 停止", page: "chatgpt.com", extensionVersion: "1.0.0" },
    { browser: "Chrome/131", extensionVersion: "1.0.0", lastErrorCode: "stream_timeout" }
  );
  assert.equal(entry.type, "Bug");
  assert.equal(entry.status, "open");
  assert.equal(entry.reproductionSteps, "1. 发送 2. 停止");
  assert.equal(entry.currentPage, "chatgpt.com");
  assert.equal(feedback.getFeedback(st, entry.id).id, entry.id);
  assert.equal(feedback.listFeedback(st).length, 1);
  assert.equal(feedback.deleteFeedback(st, entry.id), true);
  assert.equal(feedback.listFeedback(st).length, 0);
  assert.ok(!feedback.TYPES.includes(undefined));
  assert.deepEqual(feedback.TYPES, ["Bug", "UX Issue", "Feature Request", "Other"]);
});

test("Phase 40 老数据兼容迁移：repro/page → reproductionSteps/currentPage，补全 type/status", () => {
  const legacy = [{
    id: "fb_old", description: "old bug", repro: "legacy steps", page: "old page",
    createdAt: "2026-01-01T00:00:00Z",
    auto: { browser: "Chrome/130", extensionVersion: "0.2.0", lastErrorCode: null },
  }];
  const st = memStorage({ [feedback.FEEDBACK_KEY]: JSON.stringify(legacy) });
  const list = feedback.listFeedback(st);
  assert.equal(list.length, 1);
  assert.equal(list[0].reproductionSteps, "legacy steps");
  assert.equal(list[0].currentPage, "old page");
  assert.equal(list[0].type, "Other");
  assert.equal(list[0].status, "open");
  assert.equal(list[0].browserVersion, "Chrome/130");
});

test("单条坏数据不拖垮整个列表", () => {
  const st = memStorage({
    [feedback.FEEDBACK_KEY]: JSON.stringify([{ id: "ok1", description: "fine" }, "garbage", 42, null]),
  });
  const list = feedback.listFeedback(st);
  assert.equal(list.length, 1);
  assert.equal(list[0].id, "ok1");
});

test("Export JSON：字段白名单 + 密钥脱敏", () => {
  const st = memStorage();
  feedback.createFeedback(
    st,
    { type: "Bug", description: "key 是 sk-live-SECRETVALUE12345", extensionVersion: "1.0.0" },
    { browser: "Chrome/131", extensionVersion: "1.0.0", lastErrorCode: null }
  );
  const out = JSON.parse(feedback.exportFeedbackJSON(st));
  assert.equal(out.count, 1);
  const keys = Object.keys(out.feedback[0]);
  assert.ok(keys.every((k) => feedback.EXPORT_FIELDS.includes(k)), "导出字段必须来自白名单: " + keys);
  const raw = JSON.stringify(out);
  assert.ok(!raw.includes("SECRETVALUE"), "密钥不得出现在导出中");
  assert.ok(raw.includes("[redacted]"));
  assert.ok(!raw.includes("auto"), "auto 子对象不在导出白名单中");
});

/* ---------- Task 2 · Privacy Preview ---------- */

test("Privacy Preview：明确包含/不包含清单，且预览不写存储", () => {
  const st = memStorage();
  const before = st.keys().length;
  const pv = feedback.privacyPreview({ description: "x", repro: "y", page: "z" }, { browser: "Chrome/131", extensionVersion: "1.0.0", lastErrorCode: "e" });
  assert.ok(pv.included.length >= 5);
  assert.ok(pv.excluded.some((s) => s.includes("API Key")));
  assert.ok(pv.excluded.some((s) => s.includes("图片内容")));
  assert.ok(pv.excluded.some((s) => s.includes("Stack trace")));
  assert.deepEqual(Object.keys(pv.auto).sort(), ["browser", "extensionVersion", "lastErrorCode"]);
  assert.equal(st.keys().length, before, "预览不得产生任何写入");
});

/* ---------- Task 3 · Recovery Center ---------- */

test("Recovery：检查类动作 + 破坏性动作二次确认 + 作用域白名单", () => {
  const st = memStorage({
    ccb_transient_x: "1",
    ccb_theme_v1: "dark",
    ccb_firstrun_v1: "{}",
    ccb_draft_c1: "draft",
    ccb_attach_c1: "{}",
    ccb_chat_conversation_v1_c1: JSON.stringify({ messages: [{ id: "m", role: "user", text: "keep me" }] }),
    ccb_feedback_v1: "[]",
  });
  const keys = st.keys();

  assert.equal(recovery.runAction(st, keys, "check-bridge", { probes: { bridge: true } }).result, "connected");
  assert.equal(recovery.runAction(st, keys, "check-provider", { probes: { provider: false } }).result, "not-configured");
  assert.equal(recovery.runAction(st, keys, "reconnect-bridge", {}).result, "reconnect-requested");

  // 未确认 → 拒绝，数据不动
  const refused = recovery.runAction(st, keys, "clear-transient", {});
  assert.equal(refused.result, "refused");
  assert.ok(st.m.has("ccb_transient_x"));

  // 确认 → 只删作用域内的键
  assert.equal(recovery.runAction(st, keys, "clear-transient", { confirmFn: () => true }).result, "cleared");
  assert.ok(!st.m.has("ccb_transient_x"));
  recovery.runAction(st, keys, "reset-ui", { confirmFn: () => true });
  recovery.runAction(st, keys, "reset-onboarding", { confirmFn: () => true });
  recovery.runAction(st, keys, "clear-cache", { confirmFn: () => true });
  assert.ok(!st.m.has("ccb_theme_v1") && !st.m.has("ccb_firstrun_v1"));
  assert.ok(!st.m.has("ccb_draft_c1") && !st.m.has("ccb_attach_c1"));
  // 会话与反馈绝不在任何破坏性动作的作用域里
  assert.ok(st.m.has("ccb_chat_conversation_v1_c1"), "Backend/本地会话不得被 Recovery 删除");
  assert.ok(st.m.has("ccb_feedback_v1"));

  const status = recovery.recoveryStatus(st);
  assert.equal(status.lastAction, "clear-cache");
  assert.equal(status.lastResult, "cleared");
  assert.ok(status.history.length >= 4);

  for (const banned of ["autoFix", "execute", "shell", "repairSource", "applyPatch"]) {
    assert.equal(typeof recovery[banned], "undefined", banned + " 不得存在");
  }
});

/* ---------- Task 10 · Privacy Center ---------- */

test("Privacy Center：本地数据清单 + 三个 Clear 的范围与确认门", () => {
  const st = memStorage({
    ccb_chat_conversation_v1_c1: "{}",
    ccb_prompt_history_v1: "[]",
    ccb_draft_c1: "d",
    ccb_feedback_v1: "[]",
    ccb_usage_v1: "{}",
    ccb_attach_c1: "{}",
  });
  const desc = privacy.describeLocalData(st, st.keys());
  assert.equal(desc.categories.conversations.count, 1);
  assert.equal(desc.categories.feedback.count, 1);
  assert.equal(desc.categories.usage.count, 1);
  assert.ok(desc.totalBytes > 0);
  assert.ok(privacy.NETWORK_DATA.length >= 5);
  assert.ok(privacy.NEVER_COLLECTED.length >= 7);

  assert.equal(privacy.clearLocalFeedback(st, () => false).refused, true);
  assert.ok(st.m.has("ccb_feedback_v1"));
  assert.equal(privacy.clearLocalFeedback(st, () => true).cleared, true);
  assert.ok(!st.m.has("ccb_feedback_v1"));

  assert.equal(privacy.clearLocalUsage(st, () => true).cleared, true);
  assert.ok(!st.m.has("ccb_usage_v1"));

  const cache = privacy.clearLocalCache(st, st.keys(), () => true);
  assert.equal(cache.removed, 2); // draft + attach
  assert.ok(st.m.has("ccb_chat_conversation_v1_c1"), "Clear cache 不删会话");
  assert.ok(st.m.has("ccb_prompt_history_v1"), "Clear cache 不删历史");
});

/* ---------- Task 13 · Data Migration ---------- */

test("迁移：修复坏结构、补全旧字段、保留坏数据不删除、幂等", () => {
  const st = memStorage({
    ccb_feedback_v1: JSON.stringify([{ id: "fb1", description: "x", repro: "r", page: "p", createdAt: "2026-01-01T00:00:00Z", auto: {} }]),
    ccb_usage_v1: "{corrupt-json!!",
    ccb_chat_conversation_v1_bad: "{also-corrupt!!",
    ccb_chat_conversation_v1_good: JSON.stringify({ messages: [{ id: "m1", role: "assistant", text: "hi", status: "streaming" }] }),
  });
  const keys = st.keys();
  const res = migrate.migrateStorage({ feedback, usage, persistence }, st, keys);

  assert.equal(res.schemaFrom, 1);
  assert.equal(res.schemaTo, migrate.SCHEMA_VERSION); // Phase 42 起为 v3
  assert.equal(res.deletedUserData, 0, "迁移绝不删除用户数据");
  assert.equal(res.conversations.corrupt, 1);
  assert.equal(res.conversations.ok, 1);
  assert.equal(st.m.get("ccb_chat_conversation_v1_bad"), "{also-corrupt!!", "坏数据保留原样，不删除");

  const fixedUsage = JSON.parse(st.m.get("ccb_usage_v1"));
  assert.deepEqual(fixedUsage.durations, []);
  assert.deepEqual(fixedUsage.daily, {});

  const goodConv = persistence.loadConversation(st, "good");
  assert.equal(goodConv.messages[0].status, "interrupted", "streaming → interrupted 规范化");

  // 幂等：再跑一次不变化、不报错
  const res2 = migrate.migrateStorage({ feedback, usage, persistence }, st, st.keys());
  assert.equal(res2.schemaFrom, migrate.SCHEMA_VERSION);
  assert.equal(res2.deletedUserData, 0);
});

/* ---------- Task 6–8 · Streaming Reliability 2.0 ---------- */

test("六态状态机与用户可见文案", () => {
  const sess = streaming.createStreamSession({});
  assert.deepEqual(streaming.STREAM_STATUSES, ["connecting", "receiving", "completed", "interrupted", "cancelled", "failed"]);

  sess.start(0, "q", 1);
  assert.equal(streaming.statusLabel(sess), "Connecting...");
  sess.onEvent(5, "TOKEN", "hello ");
  assert.equal(streaming.statusLabel(sess), "Receiving...");
  sess.onEvent(9, "FINISH");
  assert.equal(sess.state.status, "completed");
  assert.equal(streaming.statusLabel(sess), "Completed");

  const s2 = streaming.createStreamSession({});
  s2.start(0, "q", 1);
  s2.onEvent(5, "TOKEN", "partial");
  s2.fail(20, "provider_unavailable");
  assert.equal(s2.state.status, "interrupted");
  assert.equal(streaming.statusLabel(s2), "Streaming interrupted.");
  assert.equal(s2.state.content, "partial", "已收到 token 必须保留");

  const s3 = streaming.createStreamSession({});
  s3.start(0, "q", 1);
  s3.fail(1, "invalid_api_key");
  assert.equal(s3.state.status, "failed");
  assert.equal(streaming.statusLabel(s3), "Invalid API key.");

  const s4 = streaming.createStreamSession({ idleMs: 100, maxStreamMs: 1000 });
  s4.start(0, "q", 1);
  s4.onEvent(5, "TOKEN", "x");
  s4.checkTimeout(200);
  assert.equal(s4.state.status, "interrupted", "超时但有内容 → interrupted 可 Continue");
  assert.equal(s4.state.lastMessage, "Streaming timed out.");

  const s5 = streaming.createStreamSession({});
  s5.start(0, "q", 1);
  s5.onEvent(5, "TOKEN", "keep");
  s5.stop(6);
  assert.equal(s5.state.status, "cancelled");
  assert.equal(streaming.statusLabel(s5), "Generation stopped");
  assert.equal(s5.state.content, "keep");
});

test("重试边界不变量（Phase 38 铁律在 2.0 下仍成立）", () => {
  const sess = streaming.createStreamSession({});
  sess.start(0, "q", 1);
  sess.fail(5, "backend_unreachable");
  assert.equal(sess.state.autoReconnectAllowed, true);
  assert.equal(sess.state.reconnectDelayMs, 400);
  sess.start(100, "q", 1);
  sess.fail(105, "backend_unreachable");
  assert.equal(sess.state.autoReconnectAllowed, false, "至多一次自动重连");
  assert.equal(sess.state.reconnectsUsed, 1);

  const s2 = streaming.createStreamSession({});
  s2.start(0, "q", 1);
  s2.onEvent(5, "TOKEN", "t");
  s2.fail(10, "backend_unreachable");
  assert.equal(s2.state.autoReconnectAllowed, false, "token 开始后禁止自动重发");
  for (const banned of ["autoRetry", "resend", "execute", "approve"]) {
    assert.equal(typeof s2[banned], "undefined");
  }
});

/* ---------- Task 11 · Diagnostics Enhancement ---------- */

test("Diagnostics：Provider Health 封闭字段 + Streaming metadata + scrub 不变", () => {
  const out = diag.buildDiagnostics({
    health: { status: "ok", version: "0.1.0" },
    providerStatus: [{ id: "openai", configured: true, lastTest: Date.UTC(2026, 1, 11) }],
    providerHealth: [
      { provider: "openai", model: "gpt-5", status: "degraded", lastSuccessAt: "t", lastFailureAt: "t",
        consecutiveFailures: 2, latencyMs: 42, lastErrorCode: "rate_limit", checkedAt: "t", leaked: "sk-live-OOPS123456" },
    ],
    streaming: { lastStatus: "interrupted", lastErrorCode: "stream_timeout", lastDurationMs: 1234 },
    version: "1.0.0", build: "p41", storageBytes: 1024, bridgeLatencyMs: 7,
    lastBridgeCheck: Date.UTC(2026, 1, 11),
  });
  assert.equal(out.bridge.latencyMs, 7);
  assert.equal(out.streaming.lastStatus, "interrupted");
  assert.equal(out.streaming.lastDurationMs, 1234);
  const ph = out.providerHealth[0];
  assert.deepEqual(Object.keys(ph).sort(), [...diag.PROVIDER_HEALTH_FIELDS].sort());
  assert.equal("leaked" in ph, false, "封闭字段之外的键不得出现");
  const raw = JSON.stringify(out);
  assert.ok(!raw.includes("OOPS") && !raw.includes("sk-live"));
  assert.equal(out.providers[0].configured, true);
});

/* ---------- 模块级安全断言 ---------- */

test("Phase 41 四个新模块零网络原语、无执行语义", () => {
  for (const rel of ["assistant/feedback.js", "assistant/recovery.js", "assistant/privacy.js", "assistant/migrate.js"]) {
    const src = readFileSync(join(ROOT, "browser-extension/src", rel), "utf8");
    for (const banned of ["fetch(", "XMLHttpRequest", "sendBeacon", "WebSocket"]) {
      assert.ok(!src.includes(banned), rel + " 不得包含 " + banned);
    }
  }
  for (const banned of ["upload", "send", "execute", "approve", "deleteUserData"]) {
    assert.equal(typeof migrate[banned], "undefined", "migrate 不得有 " + banned);
  }
  for (const banned of ["uploadFeedback", "sendFeedback", "execute"]) {
    assert.equal(typeof feedback[banned], "undefined");
    assert.equal(typeof privacy[banned], "undefined");
  }
});
