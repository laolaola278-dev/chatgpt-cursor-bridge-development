/**
 * Phase 43 · Recovery Validation（Task 4）——模块级故障恢复场景。
 * 运行：cd browser-extension && node --test tests/phase43-recovery.test.mjs
 *
 * 真实 Bridge 进程停启在本打包环境无法执行（NOT EXECUTED），
 * 此处以注入式探测与状态机覆盖同一决策路径。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const startup = require("../src/assistant/startup.js");
const streaming = require("../src/assistant/streaming.js");
const persistence = require("../src/assistant/persistence.js");
const errors = require("../src/assistant/errors.js");
const recovery = require("../src/assistant/recovery.js");
const migrate = require("../src/assistant/migrate.js");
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

test("场景 1-3：Bridge 停止 / 启动失败 / 超时 —— 不白屏，给出安全错误与恢复意图", () => {
  // Bridge 停止：聊天中的流被标记 interrupted，内容保留，Retry 手动
  const s = streaming.createStreamSession({});
  s.start(0, "q", 1);
  s.onEvent(1, "TOKEN", "partial");
  s.fail(2, "backend_unreachable");
  assert.equal(s.state.status, "interrupted");
  assert.equal(s.state.content, "partial");
  assert.equal(s.retryIntent().manual, true);

  // Bridge 启动失败：startupChecks 报告失败项，其余模块照常初始化
  const checks = startup.startupChecks({
    bridge: () => false,
    storage: () => true,
    conversations: () => true,
    provider: () => true,
  });
  assert.equal(checks.allOk, false);
  assert.deepEqual(checks.failed, ["bridge"]);
  assert.deepEqual(checks.intents, ["retry", "open-settings", "recovery-center"]);

  // Bridge 超时：错误归类为 BRIDGE_TIMEOUT（安全码，无原始细节）
  const r = startup.startupChecks({ bridge: () => { throw new Error("request timeout after 30000ms"); } });
  assert.equal(r.results.find((x) => x.name === "bridge").error, "BRIDGE_TIMEOUT");
});

test("场景：Provider 未配置 / auth failure —— 安全映射，进程不判死", () => {
  assert.equal(errors.toUserError("provider_not_configured").taxonomy, "PROVIDER_NOT_CONFIGURED");
  assert.equal(errors.toUserError("invalid_api_key").message, "Invalid API key.");
  const checks = startup.startupChecks({
    bridge: () => true,
    provider: () => false, // 未配置
  });
  assert.equal(checks.results.find((x) => x.name === "provider").ok, true, "探测本身成功（值=false 是业务状态，不是崩溃）");
});

test("场景：localStorage 损坏 / 会话缓存损坏 —— 单会话损坏不波及其他", () => {
  const st = memStorage({
    ccb_chat_conversation_v1_bad: "{corrupt!!",
    ccb_chat_conversation_v1_good: JSON.stringify({ messages: [{ id: "m1", role: "user", text: "still here" }] }),
  });
  assert.equal(persistence.loadConversation(st, "bad"), null);
  const good = persistence.loadConversation(st, "good");
  assert.equal(good.messages[0].text, "still here", "坏会话不得拖垮好会话");
  assert.equal(st.m.get("ccb_chat_conversation_v1_bad"), "{corrupt!!", "损坏数据保留原样，不自动删除");

  const rec = startup.recoverConversationList((id) => persistence.loadConversation(st, id), ["good", "bad"]);
  assert.equal(rec.good.length, 1);
  assert.deepEqual(rec.bad, ["bad"]);
});

test("场景：Storage quota —— 不崩溃，降级为内存态", () => {
  const failing = {
    getItem: () => null,
    setItem: () => { throw new DOMException("quota", "QuotaExceededError"); },
    removeItem: () => {},
  };
  const res = persistence.saveConversation(failing, "q", { messages: [{ id: "m", role: "user", text: "x" }] });
  assert.deepEqual(res, { ok: false });
  const r = startup.startupChecks({ storage: () => { throw new DOMException("quota", "QuotaExceededError"); } });
  assert.equal(r.results.find((x) => x.name === "storage").error, "STORAGE_QUOTA");
  assert.equal(r.allOk, false);
});

test("场景：malformed response —— 安全归类，不回显原始内容", () => {
  const c = require("../src/assistant/approval-state.js").createApprovalController();
  const b = c.beginDecide("apr_x", "approve");
  const out = c.settle("apr_x", b.generation, { ok: false, status: 502, data: null });
  assert.equal(out.status, "failed");
  assert.equal(out.safeMessage, "Backend unreachable.");
  const garbage = c.settle("apr_y", 999, "<html>500 Internal Server Error nginx stacktrace at /etc/nginx</html>");
  assert.equal(garbage.applied, false, "未知卡片/世代的结果直接丢弃");
});

test("恢复操作绝不自动修改用户配置 / Provider / 源码", () => {
  const st = memStorage({ ccb_transient_a: "1", ccb_theme_v1: "dark" });
  const keys = st.keys();
  // 非破坏动作只产生意图，不联网不改配置
  const r1 = recovery.runAction(st, keys, "reconnect-bridge", {});
  assert.equal(r1.result, "reconnect-requested");
  assert.equal(st.m.get("ccb_theme_v1"), "dark", "非破坏动作不动任何存储");
  // 破坏动作无确认 → 拒绝
  assert.equal(recovery.runAction(st, keys, "clear-transient", {}).result, "refused");
  assert.ok(st.m.has("ccb_transient_a"));
  // 模块表面无自动修复能力
  for (const banned of ["autoFix", "autoRecover", "modifyConfig", "setProvider", "patchSource", "execute"]) {
    assert.equal(typeof recovery[banned], "undefined", banned + " 不得存在");
  }
});

test("Bridge 恢复后重发：新会话干净起步，旧 transient 不泄漏", () => {
  const s1 = streaming.createStreamSession({});
  s1.bind("req_before_outage");
  s1.start(0, "q", 1);
  s1.onEvent(1, "TOKEN", "before");
  s1.fail(2, "backend_unreachable");
  s1.cleanup();
  assert.equal(s1.state.requestId, null);

  // Bridge 恢复 → 用户重新发送（新会话）
  const s2 = streaming.createStreamSession({});
  s2.bind("req_after_recovery");
  s2.start(100, "q", 1);
  s2.onEvent(101, "TOKEN", "after", "req_after_recovery");
  s2.onEvent(102, "FINISH", null, "req_after_recovery");
  assert.equal(s2.state.status, "completed");
  assert.equal(s2.state.content, "after", "新会话不受旧流污染");
});

test("迁移兼容性再确认：P42 数据在 P43 下完整可读", () => {
  const st = memStorage({
    ccb_feedback_v1: JSON.stringify([{ id: "fb1", description: "d", repro: "r", page: "p", createdAt: "t", auto: {} }]),
    ccb_usage_v1: JSON.stringify({ daily: {}, durations: [1, 2, 3] }),
    ccb_chat_conversation_v1_c1: JSON.stringify({ messages: [{ id: "m", role: "user", text: "hi" }] }),
    ccb_theme_v1: "dark",
  });
  const res = migrate.migrateStorage({ feedback, usage, persistence }, st, st.keys());
  assert.equal(res.schemaTo, migrate.SCHEMA_VERSION);
  assert.equal(res.deletedUserData, 0);
  assert.equal(st.m.get("ccb_theme_v1"), "dark");
  assert.equal(persistence.loadConversation(st, "c1").messages[0].text, "hi");
  assert.equal(feedback.listFeedback(st)[0].description, "d");
});
