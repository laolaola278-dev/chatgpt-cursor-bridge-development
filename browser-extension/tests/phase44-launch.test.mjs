/**
 * Phase 44 · v1.0.0 Launch Audit（扩展）。
 * 发布前最终一致性审计：不改动既有行为，只验证已稳定的 Phase 1–43 能力。
 * 运行：cd browser-extension && node --test tests/phase44-launch.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..");

const firstRun = require("../src/assistant/first-run.js");
const startup = require("../src/assistant/startup.js");
const errors = require("../src/assistant/errors.js");
const approvalState = require("../src/assistant/approval-state.js");
const streaming = require("../src/assistant/streaming.js");
const conversation = require("../src/assistant/conversation.js");
const migrate = require("../src/assistant/migrate.js");
const persistence = require("../src/assistant/persistence.js");
const feedback = require("../src/assistant/feedback.js");
const usage = require("../src/usage/local-usage.js");
const obs = require("../src/usage/observability.js");
const privacy = require("../src/assistant/privacy.js");
const sysStatus = require("../src/assistant/system-status.js");
const recovery = require("../src/assistant/recovery.js");
const a11y = require("../src/assistant/a11y.js");
const composer = require("../src/assistant/composer.js");
const images = require("../src/assistant/images.js");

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

/* ---------- Task 1 · 版本一致性 ---------- */

test("manifest / package / build script 版本三处一致（GA 后进入 v1.1.0 dev 线）", () => {
  // Phase 45 版本常量维护：一致性不变量不变，期望值更新为 dev 线；GA 产物不受触碰。
  const manifest = JSON.parse(readFileSync(join(ROOT, "browser-extension/manifest.json"), "utf8"));
  const pkg = JSON.parse(readFileSync(join(ROOT, "browser-extension/package.json"), "utf8"));
  const sh = readFileSync(join(ROOT, "release/build-release.sh"), "utf8");
  assert.equal(manifest.version, "1.1.0");
  assert.equal(manifest.version_name, "1.1.0-dev", "v1.1.0 GA 前 version_name 不得转正");
  assert.equal(pkg.version, "1.1.0-dev");
  assert.ok(sh.includes('DEV_VERSION="1.1.0-beta.2"')); // Phase 46：dev 线推进至 beta.2
  assert.ok(!sh.includes("AI-Assistant-v1.0.0.zip"), "dev 线脚本不得触碰 GA 产物");
});

test("manifest 引用的每个模块都存在于磁盘且被打包脚本覆盖", () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, "browser-extension/manifest.json"), "utf8"));
  const sh = readFileSync(join(ROOT, "release/build-release.sh"), "utf8");
  const jsFiles = manifest.content_scripts[0].js;
  const sw = manifest.background.service_worker;
  for (const rel of [...jsFiles, sw]) {
    assert.ok(existsSync(join(ROOT, "browser-extension", rel)), "缺失文件: " + rel);
  }
  const missing = jsFiles.filter((f) => !sh.includes(f));
  assert.deepEqual(missing, [], "打包脚本遗漏模块: " + missing.join(", "));
  assert.ok(sh.includes(sw), "service worker 必须被打包");
});

/* ---------- Task 2 · 首启流程：失败场景全部落在既有错误体系内 ---------- */

test("首启：Bridge 未启动 / Provider 未配置 / 超时 → 状态明确，绝不白屏", () => {
  const s = firstRun.createFirstRunState();
  firstRun.evaluateChecklist(s, { bridge: false, provider: false, test: null });
  assert.equal(s.checklist.extension, "connected", "扩展自身始终可用");
  assert.equal(s.checklist.bridge, "error");
  assert.equal(s.checklist.provider, "error");
  assert.equal(s.checklist.test, "pending", "未探测项保持 pending");
  // 流程仍可走完（Skip / Setup later 始终可用）
  firstRun.skipFlow(s);
  assert.equal(s.status, "skipped");
  assert.ok(s.settledAt > 0);
});

test("首启：Continue / Back / Setup later 全路径 + Step N of M 标签", () => {
  const s = firstRun.createFirstRunState();
  assert.equal(firstRun.stepLabel(s), "Step 1 of 3");
  firstRun.continueFlow(s);
  assert.equal(s.step, 1);
  firstRun.back(s);
  assert.equal(s.step, 0);
  const s2 = firstRun.createFirstRunState();
  firstRun.setupLater(s2);
  assert.equal(s2.status, "later");
});

test("首启：任何失败场景的错误码都属于既有 Error Taxonomy（无第二套体系）", () => {
  const codes = [
    startup.classifyStartupError(new DOMException("quota exceeded", "QuotaExceededError")),
    startup.classifyStartupError(new SyntaxError("JSON parse failed")),
    startup.classifyStartupError(new Error("request timeout")),
    startup.classifyStartupError(new TypeError("fetch failed")),
    startup.classifyStartupError(new Error("something unknown")),
  ];
  for (const c of codes) {
    assert.ok(errors.ERROR_CODES.includes(c), c + " 必须在统一词表内");
  }
  assert.equal(approvalState.STATUSES.length, 5, "approval 状态模型保持 5 态");
});

/* ---------- Task 3 · Chat UX 不变量 ---------- */

test("Chat：Retry 不重复消息 · ghost 流被丢弃 · cancel 终态 · interrupted 恢复标记", () => {
  const c = conversation.createConversationState();
  conversation.addUserMessage(c, "q1");
  const a = conversation.addAssistantMessage(c, "half");

  const s = streaming.createStreamSession({});
  s.bind("req_1");
  s.start(0, "q1", 1);
  s.onEvent(1, "TOKEN", "half");
  s.fail(2, "provider_unavailable");
  assert.equal(s.state.status, "interrupted");
  assert.equal(s.retryIntent().duplicateUserMessage, false);

  s.onEvent(3, "TOKEN", "ghost", "req_other");
  assert.equal(s.state.content, "half", "stale requestId 事件必须被丢弃");

  s.stop(4); // interrupted 之后 stop 为 no-op（终态不可再变）
  assert.equal(s.state.status, "interrupted");

  const st = memStorage();
  persistence.saveConversation(st, "c1", {
    messages: [{ id: a.id, role: "assistant", text: "half", status: "streaming", branches: a.branches }],
  });
  const back = persistence.loadConversation(st, "c1");
  assert.equal(back.messages[0].status, "interrupted");
  assert.equal(back.streamInterrupted, true, "刷新后必须提示可恢复");
});

/* ---------- Task 4 · Approval 状态机最终扫描 ---------- */

test("Approval：全状态转换一致 + 重复拒绝去重 + 并发隔离 + 失败安全文案", () => {
  const ctl = approvalState.createApprovalController();
  const ok = (status, data) => ({ ok: status < 400, status, data });

  const okFlow = ctl.beginDecide("a1", "approve");
  assert.equal(ctl.settle("a1", okFlow.generation, ok(200, { status: "executed" })).status, "executed");

  const rejFlow = ctl.beginDecide("a2", "reject");
  assert.equal(ctl.settle("a2", rejFlow.generation, ok(200, { status: "rejected" })).status, "rejected");
  assert.equal(ctl.beginDecide("a2", "reject").accepted, false, "重复拒绝必须去重");

  const f1 = ctl.beginDecide("a3", "approve");
  const f2 = ctl.beginDecide("a4", "approve");
  ctl.settle("a3", f1.generation, ok(500, { error: "rate_limit" }));
  ctl.settle("a4", f2.generation, null);
  assert.equal(ctl.snapshot("a3").safeMessage, "Rate limit reached.");
  assert.equal(ctl.snapshot("a4").safeMessage, "Backend unreachable.");

  const conflict = ctl.beginDecide("a5", "approve");
  const out = ctl.settle("a5", conflict.generation, ok(409, {}));
  assert.equal(out.needsRefresh, true);
  assert.equal(ctl.snapshot("a5").status, "pending");

  // 原始异常/路径/secret 绝不回显
  const raw = ctl.beginDecide("a6", "approve");
  const o6 = ctl.settle("a6", raw.generation, ok(500, { error: 'Traceback at /home/x sk-live-SECRETSECRET123456' }));
  assert.equal(o6.safeMessage, "Backend unreachable.");
});

/* ---------- Task 5/6 · Context 与 Settings 表面 ---------- */

test("Context 模块表面无自动化能力；Vision 拒绝与手动 failover 保持", () => {
  for (const mod of [images, require("../src/assistant/image-context.js"), require("../src/assistant/file-context.js")]) {
    for (const banned of ["autoUpload", "autoSend", "autoAnalyze", "upload", "send"]) {
      assert.equal(typeof mod[banned], "undefined");
    }
  }
  assert.equal(images.chipLabel({ name: "a.png" }), "📷 a.png");
  const opts = sysStatus.failoverOptions();
  assert.equal(opts.autoSwitchProvider, false);
  assert.equal(opts.autoSwitchModel, false);
  assert.equal(opts.autoRetryFullRequest, false);
});

test("Settings / Recovery / Diagnostics：任何异常只有手动出口", () => {
  assert.deepEqual(startup.RECOVERY_INTENTS, ["retry", "open-settings", "recovery-center"]);
  const st = memStorage({ ccb_transient_x: "1" });
  assert.equal(recovery.runAction(st, st.keys(), "clear-transient", {}).result, "refused");
  assert.ok(st.m.has("ccb_transient_x"), "未确认绝不删除");
  assert.equal(sysStatus.refreshIntent().autoFix, false);
});

/* ---------- Task 7 · 本地数据完整性 ---------- */

test("Migration：全类目损坏均安全恢复 · 幂等 · 零删除", () => {
  const st = memStorage({
    ccb_feedback_v1: "{corrupt",
    ccb_usage_v1: "[1,2,3",
    ccb_organize_v1: "\"just-a-string\"",
    ccb_theme_v1: "hot-pink",
    ccb_firstrun_v1: "12345",
    ccb_ui_layout: "{bad",
    ccb_prompt_history_v1: "{\"not\":\"array\"}",
    ccb_chat_conversation_v1_c1: "{broken",
    ccb_chat_conversation_v1_c2: JSON.stringify({ messages: [{ id: "m", role: "user", text: "ok" }] }),
  });
  const keysBefore = st.keys().length;
  const r1 = migrate.migrateStorage({ feedback, usage, persistence }, st, st.keys());
  assert.equal(r1.deletedUserData, 0);
  assert.equal(st.keys().length, keysBefore + 1, "只新增 schema 键，不删除任何用户键");
  assert.equal(st.m.get("ccb_theme_v1"), "system", "主题存裸字符串（与 theme.js 持久化约定一致）");
  assert.deepEqual(JSON.parse(st.m.get("ccb_prompt_history_v1")), []);
  assert.equal(persistence.loadConversation(st, "c2").messages[0].text, "ok", "好会话不受坏会话影响");
  assert.equal(st.m.get("ccb_chat_conversation_v1_c1"), "{broken", "坏数据保留原样");
  const r2 = migrate.migrateStorage({ feedback, usage, persistence }, st, st.keys());
  assert.equal(r2.schemaFrom, migrate.SCHEMA_VERSION, "幂等");
  assert.equal(r2.deletedUserData, 0);
});

test("quota 不崩溃 · Clear 范围准确 · 未 Clear 不删数据", () => {
  const failing = {
    getItem: () => null,
    setItem: () => { throw new DOMException("quota", "QuotaExceededError"); },
    removeItem: () => {},
  };
  assert.deepEqual(persistence.saveConversation(failing, "x", { messages: [] }), { ok: false });

  const st = memStorage({ ccb_draft_a: "d", ccb_attach_a: "{}", ccb_chat_conversation_v1_z: "{}" });
  const refused = privacy.clearLocalCache(st, st.keys(), () => false);
  assert.equal(refused.refused, true);
  privacy.clearLocalCache(st, st.keys(), () => true);
  assert.ok(st.m.has("ccb_chat_conversation_v1_z"), "Clear cache 绝不触碰会话");
});

/* ---------- Task 8 · 隐私：local only · zero content ---------- */

test("Privacy 三分区完整 · 本地模块零网络 · 分析零内容", () => {
  assert.ok(privacy.SENT_EXPLICITLY.length >= 4);
  assert.ok(privacy.NEVER_AUTO_SENT.some((s) => s.includes("剪贴板")));
  assert.ok(privacy.NEVER_AUTO_SENT.some((s) => s.includes("浏览历史")));
  assert.ok(privacy.describeRetention().every((r) => r.where === "浏览器 localStorage"));
  const m = new Map();
  const st = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  usage.recordMessage(st, { model: "gpt-5", durationMs: 10, now: Date.now() });
  obs.record(st, { ok: false, errorCode: "stream_timeout", provider: "openai", model: "gpt-5" });
  feedback.createFeedback(st, { description: "d" }, { browser: "b", extensionVersion: "v", lastErrorCode: null });
  const raw = [...m.values()].join(" ");
  assert.ok(!/"(prompt|message|response|content|text)"\s*:/.test(raw), "本地分析状态不得含内容字段");
});

/* ---------- Task 9 · 无障碍与快捷键 ---------- */

test("a11y：focus 样式 / region / select / button type / 快捷键意图封闭", () => {
  assert.ok(a11y.FOCUS_CSS.includes(":focus-visible"));
  assert.equal(a11y.buttonAttrs("Go").type, "button");
  assert.equal(a11y.regionAttrs("Chat").role, "region");
  assert.ok(a11y.auditControls('<button type="button" aria-label="x">x</button>').ok);
  assert.ok(!a11y.auditControls("<button>x</button>").ok);
  const h = composer.handleKeyDown;
  assert.equal(h({ key: "Enter", shiftKey: false, ctrlKey: false }, {}), "send");
  assert.equal(h({ key: "Enter", shiftKey: true, ctrlKey: false }, {}), "newline");
  assert.equal(h({ key: "Enter", shiftKey: false, ctrlKey: true }, {}), "send");
  assert.equal(h({ key: "Escape", shiftKey: false, ctrlKey: false }, { streaming: true }), "stop");
  assert.equal(h({ key: "Escape", shiftKey: false, ctrlKey: false }, { streaming: false }), null);
});

/* ---------- Task 10 · 性能上限仍有效 ---------- */

test("上限常量与样本封顶：无无限增长数组", () => {
  assert.equal(persistence.MAX_MESSAGES, 200);
  assert.equal(persistence.MAX_BYTES, 512 * 1024);
  assert.equal(usage.MAX_DURATIONS, 200);
  assert.equal(obs.MAX_SAMPLES, 200);
  assert.equal(feedback.MAX_ENTRIES, 50);
  assert.equal(composer.MAX_HISTORY, 20);

  const m = new Map();
  const st = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  const NOW = Date.now();
  for (let i = 0; i < 500; i++) usage.recordMessage(st, { model: "m", durationMs: i, now: NOW });
  for (let i = 0; i < 500; i++) obs.record(st, { ok: i % 2 === 0, errorCode: "e" + (i % 3), provider: "p", model: "m", latencyMs: i });
  const uState = JSON.parse(st.getItem(usage.USAGE_KEY));
  const oState = JSON.parse(st.getItem(obs.OBS_KEY));
  assert.equal(uState.durations.length, 200, "usage 样本必须封顶 200");
  assert.equal(oState.latencies.length, 200, "observability 样本必须封顶 200");
  assert.ok(Object.keys(oState.byCode).length <= 50, "错误码键有界");
});
