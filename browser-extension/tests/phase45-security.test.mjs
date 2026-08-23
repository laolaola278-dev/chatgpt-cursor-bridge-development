/**
 * Phase 45 · Security Regression（Task 11 扩展部分）。
 * 运行：cd browser-extension && node --test tests/phase45-security.test.mjs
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

const NEW_MODULES = [
  "assistant/conversation-workspace.js",
  "assistant/advanced-search.js",
  "assistant/composer-undo.js",
  "assistant/prompt-library.js",
  "assistant/model-registry.js",
  "assistant/context-chips.js",
  "assistant/export-formats.js",
  "assistant/a11y-live.js",
  "usage/usage-dashboard.js",
];

const workspace = require("../src/assistant/conversation-workspace.js");
const library = require("../src/assistant/prompt-library.js");
const models = require("../src/assistant/model-registry.js");
const chips = require("../src/assistant/context-chips.js");
const formats = require("../src/assistant/export-formats.js");
const undo = require("../src/assistant/composer-undo.js");

test("Task 11：新模块零网络原语（无遥测 / 无上传 / 无反馈回传）", () => {
  for (const rel of NEW_MODULES) {
    const src = readFileSync(join(ROOT, "browser-extension/src", rel), "utf8");
    for (const banned of ["fetch(", "XMLHttpRequest", "sendBeacon", "WebSocket", "navigator.sendBeacon"]) {
      assert.ok(!src.includes(banned), rel + " 不得包含 " + banned);
    }
  }
});

test("Task 11：Usage Dashboard 严格只读（源码无 setItem/removeItem）", () => {
  const src = readFileSync(join(ROOT, "browser-extension/src/usage/usage-dashboard.js"), "utf8");
  assert.ok(!src.includes("setItem"), "usage-dashboard 不得写入存储");
  assert.ok(!src.includes("removeItem"), "usage-dashboard 不得删除存储");
});

test("Task 11：搜索不记录查询（advanced-search 源码无任何存储写入）", () => {
  const src = readFileSync(join(ROOT, "browser-extension/src/assistant/advanced-search.js"), "utf8");
  assert.ok(!src.includes("setItem"), "搜索词绝不进 analytics / localStorage");
  assert.ok(!src.includes("removeItem"));
});

test("Task 11：新模块表面无任何自动化能力", () => {
  for (const mod of [workspace, library, models, chips, undo, formats]) {
    for (const banned of [
      "autoSend", "autoUpload", "autoApprove", "autoExecute", "autoFix",
      "autoFailover", "autoSwitch", "autoRetry", "autoAttach", "execute", "approve",
    ]) {
      assert.equal(typeof mod[banned], "undefined", "模块表面不得存在 " + banned);
    }
  }
  assert.equal(library.fillIntent({ id: "x", body: "b" }).autoSend, false);
  assert.equal(models.selectModelIntent("openai", "gpt-5").auto, false);
  assert.equal(chips.retryUploadIntent({ id: "x", type: "image" }).auto, false);
});

test("Task 11：导出产物自检闸捕获 Secret / Authorization / 本地键 / 路径", () => {
  assert.equal(formats.assertClean("normal text").clean, true);
  assert.equal(formats.assertClean("sk-ant-SECRETSECRET123456").clean, false);
  assert.equal(formats.assertClean("Authorization: Bearer abcdefgh12345678").clean, false);
  assert.equal(formats.assertClean("stored in ccb_prompt_library_v1").clean, false);
  assert.equal(formats.assertClean("log at /home/user/app.log").clean, false);
});

test("Task 11：导出产物不含 localStorage 键与内部 metadata", () => {
  const conv = { id: "c", title: "T", createdAt: Date.now(), messages: [{ id: "m", role: "user", text: "hi", ts: Date.now() }] };
  for (const artifact of [formats.toPlainText(conv), formats.toPrintHTML(conv)]) {
    assert.ok(!/ccb_[a-z_]+_v\d/.test(artifact), "产物不得提及本地存储键");
    assert.ok(!/authorization|api[_-]?key/i.test(artifact));
  }
});

test("Task 11：Workspace 无删除能力 · 批量操作无确认即拒绝", () => {
  assert.equal(typeof workspace.deleteConversation, "undefined");
  const s = workspace.createWorkspaceState();
  const out = workspace.bulk(s, ["c1"], "archive", {});
  assert.equal(out.refused, true, "未二次确认的批量操作必须拒绝");
});

test("Task 11：Manifest 权限保持最小（Phase 45 零扩权）", () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, "browser-extension/manifest.json"), "utf8"));
  assert.deepEqual([...manifest.permissions].sort(), ["scripting", "storage"]);
  for (const p of ["tabs", "history", "cookies", "webRequest", "downloads", "management", "debugger", "nativeMessaging"]) {
    assert.ok(!manifest.permissions.includes(p), "禁止权限: " + p);
  }
  assert.ok(!JSON.stringify(manifest).includes("<all_urls>"));
  assert.equal(manifest.version, "1.1.0", "dev 线版本号");
  assert.equal(manifest.version_name, "1.1.0-dev", "GA 前不得转正");
});

test("Task 11：发布脚本覆盖全部新模块且 GA 产物受保护", () => {
  const sh = readFileSync(join(ROOT, "release/build-release.sh"), "utf8");
  for (const rel of NEW_MODULES) {
    assert.ok(sh.includes("src/" + rel), "打包脚本必须包含 " + rel);
  }
  assert.ok(sh.includes("GA FREEZE"), "GA 冻结声明必须存在");
  assert.ok(sh.includes("1.1.0-beta.2"), "dev 线产物版本（Phase 46 推进至 beta.2）");
  assert.ok(!sh.includes("AI-Assistant-v1.0.0.zip"), "脚本不得触碰 v1.0.0 GA 产物");
});
