/**
 * Phase 42 · Production Readiness 扩展功能测试。
 * 运行：cd browser-extension && node --test tests/phase42.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const migrate = require("../src/assistant/migrate.js");
const persistence = require("../src/assistant/persistence.js");
const streaming = require("../src/assistant/streaming.js");
const errors = require("../src/assistant/errors.js");
const sysStatus = require("../src/assistant/system-status.js");
const startup = require("../src/assistant/startup.js");
const obs = require("../src/usage/observability.js");
const privacy = require("../src/assistant/privacy.js");
const feedback = require("../src/assistant/feedback.js");
const usage = require("../src/usage/local-usage.js");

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

/* ---------- Task 8 · Storage Migration 2.0 ---------- */

test("迁移链 v1 → v3：organize/theme/onboarding/ui/history 全部安全规范化", () => {
  const st = memStorage({
    ccb_organize_v1: "{corrupt-json!!",
    ccb_theme_v1: "neon-invalid",
    ccb_firstrun_v1: "{also-corrupt",
    ccb_ui_panels: "[1,2,3",
    ccb_prompt_history_v1: JSON.stringify(["ok", 42, null, "fine"]),
    ccb_feedback_v1: JSON.stringify([{ id: "fb1", description: "x", repro: "r", page: "p", createdAt: "t", auto: {} }]),
  });
  const res = migrate.migrateStorage({ feedback, usage, persistence }, st, st.keys());
  assert.equal(res.schemaFrom, 1);
  assert.equal(res.schemaTo, 3);
  assert.equal(res.deletedUserData, 0);

  const org = JSON.parse(st.m.get("ccb_organize_v1"));
  assert.deepEqual(org, { folders: [], folderOf: {}, tags: {} }, "损坏 → 安全默认值");
  assert.equal(st.m.get("ccb_theme_v1"), "system", "非法主题 → system");
  const ob = JSON.parse(st.m.get("ccb_firstrun_v1"));
  assert.equal(ob.status, "new");
  assert.deepEqual(JSON.parse(st.m.get("ccb_ui_panels")), {}, "损坏 ui-state → {}");
  assert.deepEqual(JSON.parse(st.m.get("ccb_prompt_history_v1")), ["ok", "fine"], "非字符串条目被过滤");
});

test("迁移 v2 → v3：已有有效数据原样保留，只推进 schema", () => {
  const organize = { folders: [{ id: "f1", name: "Work" }], folderOf: { c1: "f1" }, tags: { c1: ["#python", "bad-no-hash"] } };
  const st = memStorage({
    ccb_schema_v1: "2",
    ccb_organize_v1: JSON.stringify(organize),
    ccb_theme_v1: "dark",
  });
  const res = migrate.migrateStorage({ feedback, usage, persistence }, st, st.keys());
  assert.equal(res.schemaFrom, 2);
  assert.equal(res.schemaTo, 3);
  const org = JSON.parse(st.m.get("ccb_organize_v1"));
  assert.equal(org.folders[0].name, "Work", "用户文件夹不得丢失");
  assert.deepEqual(org.tags.c1, ["#python"], "非法 tag 被过滤，合法 tag 保留");
  assert.equal(st.m.get("ccb_theme_v1"), "dark");
});

test("迁移幂等 + 绝不删除用户数据（含损坏会话）", () => {
  const st = memStorage({
    ccb_chat_conversation_v1_bad: "{corrupt!!",
    ccb_chat_conversation_v1_good: JSON.stringify({ messages: [{ id: "m1", role: "user", text: "keep" }] }),
    ccb_draft_c1: "my draft",
  });
  const r1 = migrate.migrateStorage({ feedback, usage, persistence }, st, st.keys());
  assert.equal(st.m.get("ccb_chat_conversation_v1_bad"), "{corrupt!!", "坏数据保留原样");
  assert.equal(st.m.get("ccb_draft_c1"), "my draft", "草稿不得被迁移触碰");
  const r2 = migrate.migrateStorage({ feedback, usage, persistence }, st, st.keys());
  assert.equal(r2.schemaFrom, 3);
  assert.equal(r2.deletedUserData, 0);
  assert.equal(r1.deletedUserData, 0);
});

/* ---------- Task 9 · Conversation Integrity ---------- */

test("会话完整性：坏消息跳过 / branches 重建 / id 冲突去重 / 选择越界纠正", () => {
  const state = {
    messages: [
      { id: "m1", role: "user", text: "q1" },
      "garbage-string",
      { id: "m1", role: "user", text: "duplicate id" },
      { id: "m2", role: "assistant", text: "answer", branches: "broken-not-array" },
      { id: "m3", role: "assistant", text: "ans2", branches: [{ id: "b0", text: "A" }, { id: "b1", text: "B" }] },
      { noRole: true },
    ],
    selectedBranches: { m3: 99 },
  };
  const fixed = persistence.repairConversation(state);
  assert.equal(fixed.messages.length, 4, "坏消息被跳过，合法消息全保留");
  // 实现语义：首个冲突重命名为 <id>_dup1（dup 编号自 1 起）
  assert.deepEqual(fixed.messages.map((m) => m.id), ["m1", "m1_dup1", "m2", "m3"], "id 冲突重命名而非丢弃");
  assert.ok(Array.isArray(fixed.messages[2].branches) && fixed.messages[2].branches[0].text === "answer", "branches 从 text 重建");
  assert.equal(fixed.selectedBranches.m3, 0, "越界选择纠正为 0");
});

test("200 条截断 + 512KB 上限 + quota exceeded 不崩溃", () => {
  const st = memStorage();
  // 单条 ~1.5KB：确保先触发「200 条上限」而非 512KB 字节上限（本用例验证条数裁剪）
  const messages = Array.from({ length: 260 }, (_, i) => ({ id: "m" + i, role: i % 2 ? "assistant" : "user", text: "x".repeat(1500), ts: i }));
  const res = persistence.saveConversation(st, "big", { messages });
  assert.equal(res.ok, true);
  assert.equal(res.messages, 200);
  assert.ok(st.m.get("ccb_chat_conversation_v1_big").length <= persistence.MAX_BYTES);

  const failing = {
    getItem: () => null,
    setItem: () => { throw new DOMException("quota exceeded", "QuotaExceededError"); },
    removeItem: () => {},
  };
  const r2 = persistence.saveConversation(failing, "q", { messages: [{ id: "m", role: "user", text: "x" }] });
  assert.deepEqual(r2, { ok: false }, "quota 超限只降级不抛错");
});

/* ---------- Task 10/11 · Streaming Hardening + Request Correlation ---------- */

test("requestId 关联：旧请求事件被丢弃，cleanup 后不再接收", () => {
  const sess = streaming.createStreamSession({});
  sess.bind("req_aaaa");
  sess.start(0, "q", 1);
  sess.onEvent(1, "TOKEN", "ghost", "req_bbbb"); // 旧/别的请求 → 丢弃
  assert.equal(sess.state.content, "", "ghost stream 不得污染当前会话");
  sess.onEvent(2, "TOKEN", "real", "req_aaaa");
  assert.equal(sess.state.content, "real");
  sess.onEvent(3, "TOKEN", "no-id"); // 未携带 id 的事件照常接受（向后兼容）
  assert.equal(sess.state.content, "realno-id");

  sess.cleanup();
  assert.equal(sess.state.status, "cancelled");
  assert.equal(sess.state.requestId, null);
  sess.onEvent(9, "TOKEN", "after-cleanup", "req_aaaa");
  assert.equal(sess.state.content, "realno-id", "cleanup 后不得继续更新");
});

test("并发会话隔离：s1 的 cleanup 不影响 s2；transient 不泄漏", () => {
  const s1 = streaming.createStreamSession({});
  const s2 = streaming.createStreamSession({});
  s1.bind("req_1"); s2.bind("req_2");
  s1.start(0, "q1", 1); s2.start(0, "q2", 1);
  s1.onEvent(1, "TOKEN", "one", "req_1");
  s2.onEvent(1, "TOKEN", "two", "req_2");
  s1.cleanup();
  assert.equal(s1.state.status, "cancelled");
  assert.equal(s2.state.status, "receiving", "s2 不受 s1 清理影响");
  s2.onEvent(2, "TOKEN", "-more", "req_2");
  assert.equal(s2.state.content, "two-more");
  // 新会话绑定新 id 后，旧 id 事件无效
  s2.cleanup();
  s2.bind("req_3");
  s2.start(10, "q3", 2);
  s2.onEvent(11, "TOKEN", "stale", "req_2");
  assert.equal(s2.state.content, "", "上一次 stream 不得污染下一次");
});

/* ---------- Task 13 · Error Taxonomy ---------- */

test("错误分类：15 个码全覆盖 + 未知归一 + 原始串兜底", () => {
  assert.equal(errors.ERROR_CODES.length, 15);
  assert.equal(errors.toUserError("invalid_api_key").taxonomy, "PROVIDER_AUTH_FAILED");
  assert.equal(errors.toUserError("rate_limit").message, "Rate limit reached.");
  assert.equal(errors.toUserError("stream_incomplete").taxonomy, "STREAM_INTERRUPTED");
  assert.equal(errors.toUserError("totally_new_code").taxonomy, "UNKNOWN_ERROR");
  assert.equal(errors.toUserError("totally_new_code").message, "Backend unreachable.");
  assert.equal(errors.sanitizeRaw('Traceback ... File "/etc/x.py" sk-abcdefgh1234'), "Backend unreachable.");
  assert.equal(errors.sanitizeRaw("all good"), "all good");
});

/* ---------- Task 6/7 · System Status + Startup Recovery ---------- */

test("System Status：四灯 + overall + canChat，无内部细节", () => {
  const ok = sysStatus.buildSystemStatus({ bridge: "online", provider: "ready", storage: { ok: true } });
  assert.equal(ok.overall, "ready");
  assert.equal(ok.canChat, true);
  const noBridge = sysStatus.buildSystemStatus({ bridge: "offline", provider: "ready", storage: { ok: true } });
  assert.equal(noBridge.components.bridge, "error");
  assert.equal(noBridge.canChat, false);
  const noProv = sysStatus.buildSystemStatus({ bridge: "online", provider: "not_configured", storage: { ok: true } });
  assert.equal(noProv.overall, "degraded", "Provider 未配置 ≠ 进程死亡");
  assert.equal(noProv.components.provider, "not_configured");
  const raw = JSON.stringify(ok);
  assert.ok(!raw.includes("/") && !raw.includes("trace"), "不展示内部技术细节");
  assert.equal(sysStatus.refreshIntent().autoFix, false);
});

test("Startup Recovery：单模块失败不白屏 + 安全错误码 + 恢复意图", () => {
  const res = startup.startupChecks({
    bridge: () => true,
    storage: () => { throw new DOMException("quota", "QuotaExceededError"); },
    conversations: () => { throw new SyntaxError("JSON parse failed"); },
    provider: () => true,
  });
  assert.equal(res.allOk, false);
  assert.deepEqual(res.failed.sort(), ["conversations", "storage"]);
  const storageR = res.results.find((r) => r.name === "storage");
  assert.equal(storageR.error, "STORAGE_QUOTA");
  assert.equal(res.results.find((r) => r.name === "conversations").error, "STORAGE_CORRUPTED");
  assert.deepEqual(res.intents, ["retry", "open-settings", "recovery-center"]);
  assert.equal(typeof startup.autoFix, "undefined", "禁止 Auto Fix");

  const rec = startup.recoverConversationList(
    (id) => (id === "bad" ? (() => { throw new Error("corrupt"); })() : { id }),
    ["good1", "bad", "good2"]
  );
  assert.equal(rec.good.length, 2);
  assert.deepEqual(rec.bad, ["bad"]);
});

/* ---------- Task 14 · Observability ---------- */

test("Observability：只记元数据、样本有界、无内容", () => {
  const st = memStorage();
  for (let i = 0; i < 300; i++) {
    obs.record(st, { ok: i % 4 !== 0, provider: "openai", model: "gpt-5", errorCode: i % 4 === 0 ? "rate_limit" : null, latencyMs: 50 + (i % 30), streamDurationMs: 900 + i });
  }
  const sum = obs.summarize(st);
  assert.equal(sum.requests, 300);
  assert.equal(sum.success, 225);
  assert.equal(sum.failures, 75);
  assert.equal(sum.topErrors[0].code, "rate_limit");
  assert.ok(sum.avgLatencyMs > 0 && sum.avgStreamDurationMs > 0);
  const raw = st.m.get(obs.OBS_KEY);
  assert.ok(raw.length > 0);
  assert.ok(!/prompt|response|content|text/i.test(raw.replace("streamDurations", "").replace(/"[a-z]+":/g, "")), "状态中不得出现内容字段");
  obs.clearObservability(st);
  assert.equal(st.m.get(obs.OBS_KEY), null);
});

/* ---------- Task 15 · Privacy Center 2.0 ---------- */

test("Privacy 2.0：三分区 + Data Retention + Clear 范围", () => {
  assert.equal(privacy.SENT_EXPLICITLY.length, 4);
  assert.ok(privacy.NEVER_AUTO_SENT.length >= 8);
  assert.ok(privacy.NEVER_AUTO_SENT.some((s) => s.includes("剪贴板")));
  assert.ok(privacy.NEVER_AUTO_SENT.some((s) => s.includes("浏览历史")));
  const retention = privacy.describeRetention();
  assert.ok(retention.length >= 8);
  retention.forEach((r) => {
    assert.equal(r.where, "浏览器 localStorage", "位置表述不得暴露内部路径");
    assert.ok(r.cap && r.clearable);
  });

  const st = memStorage({ ccb_usage_v1: "{}", ccb_observability_v1: "{}", ccb_chat_conversation_v1_c1: "{}" });
  assert.equal(privacy.clearLocalUsage(st, () => false).refused, true);
  assert.ok(st.m.has("ccb_observability_v1"));
  privacy.clearLocalUsage(st, () => true);
  assert.ok(!st.m.has("ccb_usage_v1") && !st.m.has("ccb_observability_v1"));
  assert.ok(st.m.has("ccb_chat_conversation_v1_c1"), "会话不在 usage 清理范围内");
  const desc = privacy.describeLocalData(st, st.keys());
  assert.ok("observability" in desc.categories && "diagnostics" in desc.categories);
});

/* ---------- Task 18 · Upgrade Compatibility（P40 → P41 → P42） ---------- */

test("升级兼容：Phase 40 时代的全部本地数据完整迁移到 v3，零删除", () => {
  const st = memStorage({
    // Phase 40 形态
    ccb_feedback_v1: JSON.stringify([{ id: "fb40", description: "beta bug", repro: "steps", page: "p", createdAt: "2026-01-01T00:00:00Z", auto: { browser: "Chrome/126", extensionVersion: "0.9.0", lastErrorCode: null } }]),
    ccb_usage_v1: JSON.stringify({ daily: { "2026-01-01": { messages: 5, conversations: 1, context: { web: 1, file: 0, image: 0 }, models: { "gpt-5": 5 } } }, durations: [100, 200] }),
    ccb_chat_conversation_v1_main: JSON.stringify({ messages: [{ id: "m1", role: "user", text: "old conversation" }, { id: "m2", role: "assistant", text: "old answer", branches: [{ id: "b", text: "old answer" }] }], selectedBranches: { m2: 0 } }),
    ccb_draft_main: "unfinished thought",
    ccb_prompt_history_v1: JSON.stringify(["old prompt"]),
    ccb_theme_v1: "dark",
    ccb_firstrun_v1: JSON.stringify({ status: "done", step: 2, checklist: { extension: "connected", bridge: "connected", provider: "connected", test: "connected" }, settledAt: 1 }),
  });
  const keysBefore = st.keys().sort();
  const res = migrate.migrateStorage({ feedback, usage, persistence }, st, st.keys());

  assert.equal(res.schemaTo, 3);
  assert.equal(res.deletedUserData, 0);
  // 所有原始键仍然存在（零删除）
  keysBefore.forEach((k) => assert.ok(st.m.has(k), "键不得消失: " + k));
  // 数据内容可读且正确
  const fb = feedback.listFeedback(st)[0];
  assert.equal(fb.description, "beta bug");
  assert.equal(fb.reproductionSteps, "steps");
  assert.equal(fb.type, "Other");
  const conv = persistence.loadConversation(st, "main");
  assert.equal(conv.messages[0].text, "old conversation");
  assert.equal(conv.messages[1].branches[0].text, "old answer");
  assert.equal(st.m.get("ccb_draft_main"), "unfinished thought");
  assert.equal(st.m.get("ccb_theme_v1"), "dark");
  assert.equal(JSON.parse(st.m.get("ccb_firstrun_v1")).status, "done");
  const sum = usage.summarize(st, Date.UTC(2026, 0, 1, 12));
  assert.ok(sum.total.messages >= 5);
});
