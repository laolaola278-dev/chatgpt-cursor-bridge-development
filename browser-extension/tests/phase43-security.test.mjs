/**
 * Phase 43 · Security Regression（Task 8）——Phase 42 安全边界复扫 + Phase 43 新表面。
 * 运行：cd browser-extension && node --test tests/phase43-security.test.mjs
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

const approvalState = require("../src/assistant/approval-state.js");
const errors = require("../src/assistant/errors.js");
const privacy = require("../src/assistant/privacy.js");
const usage = require("../src/usage/local-usage.js");
const obs = require("../src/usage/observability.js");
const a11y = require("../src/assistant/a11y.js");

const SECRET_SAMPLES = [
  "sk-live-SECRETSECRET123",
  "sk-ant-SECRETSECRET456",
  "-----BEGIN RSA PRIVATE KEY-----",
  "Authorization: Bearer abcdefghijklmnopqrstuvwxyz",
  'Traceback ... File "/home/user/app.py"',
  "C:\\Users\\secret\\path",
];

test("API Key / Authorization / Secret / Path / Traceback 扫描：新模块表面与词表零泄露", () => {
  // 词表函数对恶意输入只产出安全文案
  for (const s of SECRET_SAMPLES) {
    assert.equal(errors.sanitizeRaw(s), "Backend unreachable.");
    assert.equal(errors.toUserError(s).taxonomy, "UNKNOWN_ERROR");
  }
  const c = approvalState.createApprovalController();
  const b = c.beginDecide("apr_s1", "approve");
  const out = c.settle("apr_s1", b.generation, { ok: false, status: 500, data: { error: SECRET_SAMPLES[0] } });
  assert.equal(out.safeMessage, "Backend unreachable.", "原始错误绝不外泄");
  assert.ok(!JSON.stringify(c.snapshot("apr_s1")).includes("SECRET"));
});

test("approval-state 控制器：终态不可被后续恶意/异常结果改写", () => {
  const c = approvalState.createApprovalController();
  const b = c.beginDecide("apr_s2", "approve");
  c.settle("apr_s2", b.generation, { ok: true, status: 200, data: { status: "executed" } });
  // 伪造的后续结果（重放 / stale / 异常形状）不得改写终态
  assert.equal(c.settle("apr_s2", b.generation, { ok: true, status: 200, data: { status: "rejected" } }).applied, false);
  assert.equal(c.settle("apr_s2", b.generation, null).applied, false);
  assert.equal(c.snapshot("apr_s2").status, "executed");
  assert.equal(c.beginDecide("apr_s2", "reject").accepted, false, "终态后禁止任何新决策（防绕过）");
});

test("requestId / 事件关联不含敏感信息（形状审计）", () => {
  const src = readFileSync(join(ROOT, "browser-extension/src/assistant/streaming.js"), "utf8");
  assert.ok(src.includes("accepts(requestId)"), "ghost/stale 防护必须存在");
  const c = approvalState.createApprovalController();
  const snap = JSON.stringify(c.snapshot("nonexistent"));
  for (const s of SECRET_SAMPLES) assert.ok(!snap.includes(s));
});

test("Privacy 边界保持：clipboard / history / background 仍在 Never 列表；无自动上传", () => {
  assert.ok(privacy.NEVER_AUTO_SENT.some((x) => x.includes("剪贴板")));
  assert.ok(privacy.NEVER_AUTO_SENT.some((x) => x.includes("浏览历史")));
  assert.ok(privacy.NEVER_AUTO_SENT.some((x) => x.includes("后台页面")));
  assert.ok(privacy.NEVER_AUTO_SENT.some((x) => x.includes("未显式附加的文件")));
  for (const rel of ["assistant/approval-state.js", "usage/local-usage.js", "usage/observability.js"]) {
    const src = readFileSync(join(ROOT, "browser-extension/src", rel), "utf8");
    for (const banned of ["fetch(", "XMLHttpRequest", "sendBeacon", "WebSocket"]) {
      assert.ok(!src.includes(banned), rel + " 不得包含 " + banned);
    }
  }
});

test("Usage / Observability 仍为零内容采集（汇总键封闭）", () => {
  const m = new Map();
  const st = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  usage.recordMessage(st, { model: "gpt-5", durationMs: 12, now: Date.now() });
  obs.record(st, { ok: true, provider: "openai", model: "gpt-5", latencyMs: 12 });
  const all = [...m.values()].join(" ");
  for (const banned of ["prompt", "message", "response", "content", "api_key", "authorization"]) {
    assert.ok(!new RegExp('"' + banned + '"\\s*:', "i").test(all), "存储态不得含 " + banned + " 字段");
  }
});

test("User Mode 表面：Phase 43 新模块无执行类 API", () => {
  for (const mod of [approvalState, errors, privacy]) {
    for (const banned of a11y.USER_MODE_FORBIDDEN) {
      assert.equal(typeof mod[banned], "undefined");
    }
    for (const banned of ["execute", "approve", "applyPatch", "runShell", "autoFix"]) {
      assert.equal(typeof mod[banned], "undefined");
    }
  }
});

test("审批词表封闭：失败文案只来自固定列表", () => {
  const allowed = new Set(Object.values(approvalState.SAFE_MESSAGES));
  for (const code of ["invalid_api_key", "rate_limit", "provider_unavailable", "anything-else", "", null]) {
    assert.ok(allowed.has(approvalState.safeMessage(code)));
  }
});

test("Release 完整性：构建脚本包含 approval-state.js，白名单与门禁未被削弱", () => {
  const sh = readFileSync(join(ROOT, "release/build-release.sh"), "utf8");
  assert.ok(sh.includes("approval-state.js"), "发布包必须打入新模块");
  assert.ok(sh.includes("manifest.json|content/content.js|background/service-worker.js"), "ZIP 白名单保持 3 文件");
  assert.ok(sh.includes("sk-"), "Secret 扫描仍在");
  assert.ok(sh.includes("node --test tests/"), "测试门禁仍在");
  assert.ok(sh.includes("set -euo pipefail"), "失败即退出仍在");
  const manifest = JSON.parse(readFileSync(join(ROOT, "browser-extension/manifest.json"), "utf8"));
  const js = manifest.content_scripts[0].js;
  assert.ok(js.includes("src/assistant/approval-state.js"));
  assert.ok(js.indexOf("src/assistant/approval-state.js") < js.indexOf("src/content-script.js"), "加载顺序必须在 content-script 之前");
});

test("Dashboard（Bridge 自带 Web Preview）：审批同步函数在位，页面无敏感词", () => {
  const html = readFileSync(join(ROOT, "local-bridge/app/dashboard.py"), "utf8");
  assert.ok(html.includes("decideApproval"), "Phase 43 审批即时同步必须存在");
  assert.ok(html.includes("__ccbInflight"), "去重保护必须存在");
  for (const banned of ["sk-", "Authorization", "Traceback", "/home/", "C:\\\\"]) {
    assert.ok(!html.includes(banned), "dashboard 不得含 " + banned);
  }
});

test("content-script 审批链路：以真实后端响应为准（不再假设成功）", () => {
  const src = readFileSync(join(ROOT, "browser-extension/src/content-script.js"), "utf8");
  assert.ok(src.includes("getApprovalController"), "必须走状态控制器");
  assert.ok(src.includes("begin.generation"), "stale 防护必须接线");
  assert.ok(!src.includes('card.setStatus("已拒绝 —— 该操作不会被执行", "#ff6b6b");\n    };'), "旧版无条件写状态的代码不得残留");
  assert.ok(src.includes("out.reason === \"stale\""), "stale 分支必须存在");
});
