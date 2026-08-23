/**
 * Phase 42 · Extension Security / Product Tests（Task 17 扩展部分）。
 * 运行：cd browser-extension && node --test tests/phase42-security.test.mjs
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

const a11y = require("../src/assistant/a11y.js");
const errors = require("../src/assistant/errors.js");
const sysStatus = require("../src/assistant/system-status.js");
const startup = require("../src/assistant/startup.js");
const recovery = require("../src/assistant/recovery.js");
const privacy = require("../src/assistant/privacy.js");
const feedback = require("../src/assistant/feedback.js");
const obs = require("../src/usage/observability.js");
const streaming = require("../src/assistant/streaming.js");
const palette = require("../src/assistant/palette.js");
const exporter = require("../src/assistant/exporter.js");

const ALL_MODULES = { errors, sysStatus, startup, recovery, privacy, feedback, obs };

test("User Mode 表面：无任何执行类 API（按模块表面审计，非全局字符串搜索）", () => {
  for (const [name, mod] of Object.entries(ALL_MODULES)) {
    for (const banned of a11y.USER_MODE_FORBIDDEN) {
      assert.equal(typeof mod[banned], "undefined", `${name}.${banned} 不得存在`);
    }
    for (const banned of ["execute", "approve", "applyPatch", "runShell", "autoFix", "autoApprove"]) {
      assert.equal(typeof mod[banned], "undefined", `${name}.${banned} 不得存在`);
    }
  }
  // Command Palette 命令集也不含执行类
  const ids = palette.COMMANDS.map((c) => c.id);
  for (const banned of ["execute", "approve", "apply", "run", "shell"]) {
    assert.ok(!ids.includes(banned), "palette 不得含 " + banned);
  }
});

test("Settings / Storage：所有清理都需确认，且只触碰 ccb_ 键", () => {
  const st = {
    m: new Map([["ccb_draft_x", "d"], ["vendor_provider_key", "MUST_SURVIVE"]]),
    getItem(k) { return this.m.get(k) ?? null; },
    setItem(k, v) { this.m.set(k, v); },
    removeItem(k) { this.m.delete(k); },
  };
  const keys = [...st.m.keys()];
  const refused = privacy.clearLocalCache(st, keys, () => false);
  assert.equal(refused.refused, true);
  assert.ok(st.m.has("ccb_draft_x"));
  privacy.clearLocalCache(st, keys, () => true);
  assert.ok(!st.m.has("ccb_draft_x"));
  assert.ok(st.m.has("vendor_provider_key"), "非 ccb_ 键（如 Provider Key）绝不被触碰");
});

test("Diagnostics / Privacy 输出不暴露内部路径与技术细节", () => {
  const retention = privacy.describeRetention();
  retention.forEach((r) => {
    for (const banned of ["/home/", "/var/", "/tmp/", "C:\\", "chrome://", "IndexedDB"]) {
      assert.ok(!r.where.includes(banned), "retention 位置表述不得含 " + banned);
    }
  });
  const status = sysStatus.buildSystemStatus({ bridge: "online", provider: "ready", storage: { ok: true } });
  const raw = JSON.stringify(status);
  assert.ok(!raw.includes("/") && !raw.includes(":") === false && !raw.includes("stack"));
  assert.ok(!raw.includes("127.0.0.1"), "状态灯不暴露端点细节");
});

test("Recovery Center：无自动修复，破坏性动作作用域仅限 ccb_ 白名单", () => {
  for (const banned of ["autoFix", "autoRepair", "execute", "shell", "applyPatch", "modifyConfig"]) {
    assert.equal(typeof recovery[banned], "undefined");
  }
  recovery.ACTIONS.filter((a) => a.destructive).forEach((a) => {
    assert.ok(a.keys instanceof RegExp);
    assert.ok(a.keys.source.startsWith("^ccb_") || a.keys.source.includes("ccb_"), a.id + " 作用域必须限 ccb_");
    assert.ok(a.scope.includes("不影响") || a.scope.includes("不删"), a.id + " 必须说明影响范围");
  });
});

test("Provider Failover Boundary：只有手动选项，绝无自动切换", () => {
  const opts = sysStatus.failoverOptions();
  assert.equal(opts.manual, true);
  assert.equal(opts.autoSwitchProvider, false);
  assert.equal(opts.autoSwitchModel, false);
  assert.equal(opts.autoRetryFullRequest, false);
  assert.ok(opts.actions.includes("select-provider-manually"));
  for (const banned of ["autoFailover", "switchProvider", "switchModel", "downgradeModel"]) {
    assert.equal(typeof sysStatus[banned], "undefined", banned + " 不得存在");
  }
});

test("Chat / Share：导出与分享页面零脚本零远程资源", () => {
  const conv = { id: "c", title: "t", provider: "openai", model: "gpt-5", createdAt: Date.now(), messages: [{ id: "m", role: "assistant", text: "```python\nprint(1)\n```", ts: Date.now() }] };
  for (const html of [exporter.toHTML(conv), exporter.sharePreviewHTML(conv)]) {
    assert.ok(!/<script/i.test(html));
    assert.ok(!/https?:\/\//i.test(html));
    assert.ok(!/onerror|onload|javascript:/i.test(html));
  }
});

test("Streaming 安全不变量：无自动重发 / ghost 防护 / cancel 后停更", () => {
  const sess = streaming.createStreamSession({});
  sess.bind("req_now");
  sess.start(0, "q", 1);
  sess.onEvent(1, "TOKEN", "t", "req_now");
  sess.fail(2, "provider_unavailable");
  assert.equal(sess.state.autoReconnectAllowed, false, "token 后禁止自动重连");
  assert.equal(sess.state.status, "interrupted");

  const s2 = streaming.createStreamSession({});
  s2.bind("req_x");
  s2.start(0, "q", 1);
  s2.onEvent(1, "TOKEN", "a", "req_old");
  assert.equal(s2.state.content, "", "stale requestId 事件必须被丢弃");
  s2.stop(2);
  s2.onEvent(3, "TOKEN", "b", "req_x");
  assert.equal(s2.state.content, "", "cancel 后不得继续更新 UI");
});

test("Observability / Feedback：无网络原语，存储态无内容字段", () => {
  const st = {
    m: new Map(),
    getItem(k) { return this.m.get(k) ?? null; },
    setItem(k, v) { this.m.set(k, v); },
    removeItem(k) { this.m.delete(k); },
  };
  obs.record(st, { ok: false, provider: "deepseek", model: "deepseek-chat", errorCode: "stream_timeout", latencyMs: 10 });
  const raw = st.m.get(obs.OBS_KEY);
  for (const banned of ["prompt", "message", "response", "content", "text", "api_key", "token"]) {
    assert.ok(!new RegExp('"' + banned + '"\\s*:', "i").test(raw), "observability 不得存储 " + banned + " 字段");
  }
  for (const rel of ["usage/observability.js", "usage/local-usage.js", "assistant/feedback.js"]) {
    const src = readFileSync(join(ROOT, "browser-extension/src", rel), "utf8");
    assert.ok(!src.includes("fetch(") && !src.includes("sendBeacon"), rel + " 必须零网络");
  }
});

test("Manifest 权限终审：最小权限，无高风险权限", () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, "browser-extension/manifest.json"), "utf8"));
  assert.deepEqual([...manifest.permissions].sort(), ["scripting", "storage"]);
  const forbidden = ["tabs", "history", "cookies", "webRequest", "downloads", "management", "debugger", "nativeMessaging"];
  forbidden.forEach((p) => assert.ok(!manifest.permissions.includes(p), "禁止权限: " + p));
  assert.ok(!JSON.stringify(manifest).includes("<all_urls>"));
});

test("错误体系：分类码封闭，原始错误永不直达 UI", () => {
  assert.equal(errors.ERROR_CODES.length, 15);
  const hostile = 'Traceback (most recent call last):\n File "/home/x/app.py", line 9\nsk-live-SECRETSECRET123';
  assert.equal(errors.sanitizeRaw(hostile), "Backend unreachable.");
  assert.equal(errors.toUserError(hostile).taxonomy, "UNKNOWN_ERROR");
  assert.ok(errors.toUserError("invalid_api_key").safe);
});
