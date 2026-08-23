/**
 * Phase 45 · Performance Baseline（Task 10）。
 *
 * 规模：1,000 conversations / 10,000 messages / 500 search results / 100 tags /
 *       100 folders / 100 prompt presets / 20 image attachments。
 *
 * 这些是**本地性能基线**：预算宽松、可在 CI 复跑；
 * 绝不描述为生产容量承诺。真实浏览器 render / memory profiler 项为人工验证（NOT EXECUTED 于打包环境）。
 * 运行：cd browser-extension && node --test tests/phase45-perf.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const adv = require("../src/assistant/advanced-search.js");
const workspace = require("../src/assistant/conversation-workspace.js");
const library = require("../src/assistant/prompt-library.js");
const models = require("../src/assistant/model-registry.js");
const chips = require("../src/assistant/context-chips.js");
const undo = require("../src/assistant/composer-undo.js");

const NOW = Date.now();

function bigDataset(nConvs, msgsEach) {
  const convs = [];
  const folders = Array.from({ length: 100 }, (_, i) => "f" + i);
  const tags = Array.from({ length: 100 }, (_, i) => "#t" + i);
  for (let c = 0; c < nConvs; c++) {
    const messages = [];
    for (let m = 0; m < msgsEach; m++) {
      messages.push({
        id: "m" + c + "_" + m,
        role: m % 2 ? "assistant" : "user",
        text: "conv " + c + " message " + m + (m === 5 ? "\n```python\nneedle_" + c + " = True\n```" : ""),
        ts: NOW - m * 1000,
      });
    }
    convs.push({
      id: "c" + c,
      title: "Conversation " + c,
      provider: c % 2 ? "openai" : "deepseek",
      model: c % 2 ? "gpt-5" : "deepseek-chat",
      createdAt: NOW - c * 60000,
      folder: folders[c % 100],
      tags: [tags[c % 100], tags[(c * 7) % 100]],
      messages,
    });
  }
  return convs;
}

function ms(t0) {
  return Number(process.hrtime.bigint() - t0) / 1e6;
}

test("性能：1,000 conversations × 10 messages（10,000 消息）搜索 < 2500ms", () => {
  const convs = bigDataset(1000, 10);
  const t0 = process.hrtime.bigint();
  const r = adv.searchAdvanced(convs, "needle_777");
  const elapsed = ms(t0);
  // needle 仅出现在 conv 777 的一条消息里；该消息同时命中 assistant 与 code 两个范围 → 恰 2 条结果
  assert.equal(r.found, 2);
  assert.equal(new Set(r.results.map((x) => x.conversationId)).size, 1, "命中必须局限于单一会话");
  assert.ok(elapsed < 2500, `搜索耗时 ${elapsed.toFixed(0)}ms 超出基线`);
});

test("性能：搜索结果上限 500（高频词）且耗时 < 2500ms", () => {
  const convs = bigDataset(1000, 10);
  const t0 = process.hrtime.bigint();
  const r = adv.searchAdvanced(convs, "message");
  const elapsed = ms(t0);
  assert.equal(r.capped, true);
  assert.equal(r.results.length, adv.MAX_RESULTS);
  assert.ok(elapsed < 2500, `耗时 ${elapsed.toFixed(0)}ms 超出基线`);
});

test("性能：1,000 会话 workspace 排序（pin/archive/recency）< 500ms", () => {
  const convs = bigDataset(1000, 2);
  const s = workspace.createWorkspaceState();
  for (let i = 0; i < 1000; i++) {
    workspace.touch(s, "c" + i, NOW - i * 1000);
    if (i % 50 === 0) workspace.pin(s, "c" + i);
    if (i % 20 === 0) workspace.archive(s, "c" + i);
  }
  const t0 = process.hrtime.bigint();
  const sorted = workspace.sortByRecency(convs, s);
  const elapsed = ms(t0);
  assert.equal(sorted.length, 950, "归档被隐藏");
  assert.ok(workspace.isPinned(s, sorted[0].id), "置顶优先");
  assert.ok(elapsed < 500, `排序耗时 ${elapsed.toFixed(0)}ms 超出基线`);
});

test("性能：100 prompt presets 的创建/搜索 < 300ms", () => {
  const lib = library.createLibrary();
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 100; i++) {
    library.createPrompt(lib, { title: "Prompt " + i, body: "body " + i, tags: ["t" + (i % 10)] });
  }
  const found = library.searchLibrary(lib, "prompt 5");
  const elapsed = ms(t0);
  assert.ok(found.length >= 11);
  assert.ok(elapsed < 300, `耗时 ${elapsed.toFixed(0)}ms 超出基线`);
});

test("性能：20 image attachments chips 构建/重排 < 100ms", () => {
  const images = Array.from({ length: 20 }, (_, i) => ({
    id: "img" + i, filename: "image" + i + ".png", size: 50000 + i, status: i % 2 ? "approved" : "pending", createdAt: NOW / 1000,
  }));
  const t0 = process.hrtime.bigint();
  let built = chips.buildChips({ images }, NOW);
  for (let i = 0; i < 19; i++) built = chips.reorderChips(built, i, i + 1);
  const elapsed = ms(t0);
  assert.equal(built.length, 20);
  assert.ok(elapsed < 100, `耗时 ${elapsed.toFixed(0)}ms 超出基线`);
});

test("性能：model registry 100 次能力检查 + 最近使用 < 100ms", () => {
  const reg = models.loadRegistry({ getItem: () => null, setItem: () => true, removeItem: () => {} });
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 100; i++) {
    models.checkCapability("deepseek", "deepseek-chat", "vision");
    models.recordRecent(reg, "openai", "m" + (i % 12), NOW + i);
  }
  const elapsed = ms(t0);
  assert.equal(reg.recent.length, models.RECENT_MODELS_LIMIT, "最近使用始终有上限");
  assert.ok(elapsed < 100, `耗时 ${elapsed.toFixed(0)}ms 超出基线`);
});

test("性能：undo 栈 1,000 次 push 后仍有界 < 100ms", () => {
  const u = undo.createUndoStack();
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 1000; i++) u.push("text-" + i);
  const elapsed = ms(t0);
  assert.ok(u.size <= undo.UNDO_LIMIT, "undo 栈有上限，无无限增长");
  assert.ok(elapsed < 100, `耗时 ${elapsed.toFixed(0)}ms 超出基线`);
});
