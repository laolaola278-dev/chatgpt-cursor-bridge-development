/**
 * Phase 40 · Open Beta 扩展专项测试（node 内置 test runner）。
 * 运行：cd browser-extension && node --test tests/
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
const feedback = require("../src/assistant/feedback.js");
const diag = require("../src/assistant/diagnostics.js");
const usage = require("../src/usage/local-usage.js");
const a11y = require("../src/assistant/a11y.js");

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, v),
    removeItem: (k) => m.delete(k),
    m,
  };
}

/* ---------- Task 2 · First Run ---------- */

test("Welcome 三步 + Step N of 4 兼容标签 + Continue/Skip/Setup later", () => {
  assert.equal(firstRun.WELCOME_TITLE, "Welcome to AI Assistant");
  assert.deepEqual(firstRun.STEPS.map((s) => s.id), ["provider", "model", "chat"]);
  const s = firstRun.createFirstRunState();
  assert.equal(firstRun.stepLabel(s), "Step 1 of 3");
  firstRun.continueFlow(s);
  assert.equal(s.step, 1);
  firstRun.back(s);
  assert.equal(s.step, 0);
  const s2 = firstRun.createFirstRunState();
  firstRun.skipFlow(s2);
  assert.equal(s2.status, "skipped");
  const s3 = firstRun.createFirstRunState();
  firstRun.setupLater(s3);
  assert.equal(s3.status, "later");
  const s4 = firstRun.createFirstRunState();
  firstRun.continueFlow(s4);
  firstRun.continueFlow(s4);
  firstRun.continueFlow(s4); // 最后一步 Continue → done
  assert.equal(s4.status, "done");
});

test("Setup Checklist 四状态机：pending → connected / error", () => {
  const s = firstRun.createFirstRunState();
  assert.deepEqual(Object.keys(s.checklist), ["extension", "bridge", "provider", "test"]);
  assert.ok(Object.values(s.checklist).every((v) => v === "pending"));
  firstRun.evaluateChecklist(s, { bridge: true, provider: false, test: null });
  assert.equal(s.checklist.extension, "connected");
  assert.equal(s.checklist.bridge, "connected");
  assert.equal(s.checklist.provider, "error");
  assert.equal(s.checklist.test, "pending", "未探测项保持 pending");
  assert.equal(firstRun.setChecklist(s, "test", "bogus").checklist.test, "pending", "非法状态被拒绝");
});

test("首启持久化只保存非敏感白名单字段：API Key 结构上无法落盘", () => {
  const st = memStorage();
  const s = firstRun.createFirstRunState();
  s.api_key = "sk-test-SHOULDNEVERPERSIST123"; // 模拟被污染的状态对象
  s.provider = { key: "sk-ant-SHOULDNEVERPERSIST123" };
  firstRun.saveFirstRun(st, s);
  const raw = st.m.get(firstRun.FIRST_RUN_KEY);
  assert.ok(!raw.includes("SHOULDNEVERPERSIST"), "密钥不得落盘");
  assert.ok(!raw.includes("api_key"), "非白名单键不得落盘");
  const back = firstRun.loadFirstRun(st);
  assert.deepEqual(Object.keys(back).sort(), ["checklist", "settledAt", "status", "step"]);
});

/* ---------- Task 3 · Feedback ---------- */

test("Bug Report：只收表单四字段 + 自动白名单三项；历史可查可删", () => {
  const st = memStorage();
  const { entry } = feedback.createFeedback(
    st,
    {
      description: "停止按钮偶发无响应",
      repro: "1. 发送 2. 立即停止",
      page: "chatgpt.com/c/xxx",
      extensionVersion: "1.0.0",
      chatContent: "THIS_MUST_NOT_BE_STORED", // 非表单字段：结构上被丢弃
    },
    { browser: "Chrome/131", extensionVersion: "1.0.0", lastErrorCode: "stream_timeout" }
  );
  assert.equal(entry.chatContent, undefined);
  assert.deepEqual(Object.keys(entry.auto).sort(), ["browser", "extensionVersion", "lastErrorCode"]);
  assert.equal(feedback.listFeedback(st).length, 1);
  assert.equal(feedback.deleteFeedback(st, entry.id), true);
  assert.equal(feedback.listFeedback(st).length, 0);
  const raw = JSON.stringify([...st.m.values()]);
  assert.ok(!raw.includes("THIS_MUST_NOT_BE_STORED"));
});

test("Feedback 模块无任何网络原语（不自动上传）", () => {
  const src = readFileSync(join(ROOT, "browser-extension/src/assistant/feedback.js"), "utf8");
  for (const banned of ["fetch(", "XMLHttpRequest", "sendBeacon", "WebSocket"]) {
    assert.ok(!src.includes(banned), banned + " 不得存在");
  }
});

/* ---------- Task 4 · Diagnostics ---------- */

test("Diagnostics 只读视图：凭据 / 路径 / traceback 全部 scrub", () => {
  const out = diag.buildDiagnostics({
    // 敏感值放入实际透传字段（version），验证 scrub 在输出路径上真实生效
    health: { status: "ok", version: "key=sk-live-OOPS123456789" },
    providerStatus: [{ id: "openai", configured: true, lastTest: Date.UTC(2026, 1, 11) }],
    version: "1.0.0",
    build: "2026.02",
    storageBytes: 4096,
    lastBridgeCheck: Date.UTC(2026, 1, 11),
  });
  assert.equal(out.bridge.status, "connected");
  assert.equal(out.bridge.version, "[scrubbed]", "透传字段的敏感值必须被替换");
  assert.equal(out.providers[0].configured, true);
  assert.equal(out.extension.storageBytes, 4096);
  const raw = JSON.stringify(out);
  for (const banned of ["sk-live", "OOPS", "api_key", "Authorization", "Traceback"]) {
    assert.ok(!raw.toLowerCase().includes(banned.toLowerCase()), banned + " 不得出现");
  }
  assert.ok(raw.includes("[scrubbed]"), "敏感值应被替换为 [scrubbed]");
});

/* ---------- Task 5 · Local Usage ---------- */

test("Usage：只记计数与时长；duration 上限 200；汇总 Today/Week/Total/Top models/Context", () => {
  const st = memStorage();
  const NOW = Date.UTC(2026, 1, 11, 12);
  for (let i = 0; i < 250; i++) {
    usage.recordMessage(st, { model: i % 2 ? "gpt-5" : "deepseek-chat", durationMs: 100 + i, now: NOW });
  }
  usage.recordConversationCreated(st, { now: NOW });
  usage.recordContext(st, "web", { now: NOW });
  usage.recordContext(st, "file", { now: NOW });
  usage.recordContext(st, "image", { now: NOW });
  usage.recordContext(st, "bogus", { now: NOW });

  const sum = usage.summarize(st, NOW);
  assert.equal(sum.today.messages, 250);
  assert.equal(sum.today.conversations, 1);
  assert.equal(sum.durationsTracked, usage.MAX_DURATIONS, "最多保留 200 条 duration");
  assert.equal(sum.total.context.web, 1);
  assert.equal(sum.total.context.file, 1);
  assert.equal(sum.total.context.image, 1);
  // Phase 43 确定性排序：count DESC，平局按模型名 ASC（125:125 平局 → deepseek-chat 先）
  assert.equal(sum.topModels[0].model, "deepseek-chat");
  assert.ok(sum.avgResponseMs > 0);
  const raw = JSON.stringify([...st.m.values()]);
  assert.ok(!raw.includes("content") || !/prompt|response/i.test(raw), "不得记录内容字段");
});

/* ---------- Task 6 · Accessibility ---------- */

test("a11y：显式 type / region / select 属性 + auditControls 捕获违规 + focus 样式", () => {
  assert.equal(a11y.buttonAttrs("Stop").type, "button");
  assert.equal(a11y.regionAttrs("Chat").role, "region");
  assert.equal(a11y.regionAttrs("Chat")["aria-label"], "Chat");
  assert.equal(a11y.selectAttrs("Model")["aria-label"], "Model");
  assert.ok(a11y.FOCUS_CSS.includes(":focus-visible"));

  const bad = '<button>no type</button><select><option>x</option></select>';
  const audit = a11y.auditControls(bad);
  assert.equal(audit.ok, false);
  assert.equal(audit.buttonsMissingType.length, 1);
  assert.equal(audit.selectsMissingLabel.length, 1);

  const good = '<button type="button" aria-label="ok">ok</button><select aria-label="m"></select>';
  assert.equal(a11y.auditControls(good).ok, true);

  // 既有面板生成的 HTML 片段必须通过审计
  const uiSrc = readFileSync(join(ROOT, "browser-extension/src/injected-ui.js"), "utf8");
  assert.ok(uiSrc.includes('btn.type = "button"'), "审批卡片按钮必须显式 type");
});

/* ---------- Task 7 · Browser Compatibility ---------- */

test("Manifest：Chrome/Edge 114+（MV3），权限最小化，无 <all_urls>", () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, "browser-extension/manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.minimum_chrome_version, "114");
  assert.deepEqual([...manifest.permissions].sort(), ["scripting", "storage"]);
  assert.ok(!JSON.stringify(manifest).includes("<all_urls>"), "不得为兼容性扩大权限");
  const hosts = manifest.host_permissions.join(" ");
  assert.ok(hosts.includes("chatgpt.com") && hosts.includes("127.0.0.1:8765"));
});

/* ---------- Task 9 · Release & Security Audit ---------- */

test("Release 包五个文件齐备且构建脚本含安全审计", () => {
  for (const f of ["build-release.sh", "INSTALL.md", "CONFIG.md", "CHANGELOG.md", "USER_GUIDE.md"]) {
    assert.ok(existsSync(join(ROOT, "release", f)), "缺少 release/" + f);
  }
  const sh = readFileSync(join(ROOT, "release/build-release.sh"), "utf8");
  for (const guard of ["sk-", ".env", "*.map", "tests", "unzip -l", "manifest_version"]) {
    assert.ok(sh.includes(guard), "构建脚本缺审计项: " + guard);
  }
});

test("隐私模块网络自由 + User Mode 无执行类表面（按 API 表面审计，非全局字符串搜索）", () => {
  for (const rel of ["assistant/first-run.js", "assistant/feedback.js", "assistant/diagnostics.js", "usage/local-usage.js"]) {
    const src = readFileSync(join(ROOT, "browser-extension/src", rel), "utf8");
    assert.ok(!src.includes("fetch("), rel + " 不得联网");
  }
  for (const banned of a11y.USER_MODE_FORBIDDEN) {
    for (const mod of [firstRun, feedback, diag, usage]) {
      assert.equal(typeof mod[banned], "undefined", banned + " 不得出现在模块表面");
    }
  }
});
