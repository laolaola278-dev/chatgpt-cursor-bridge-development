/**
 * Phase 40 · 本地性能预算（扩展侧）。
 *
 * 这些只是**本地预算**：验证大数据量下本地逻辑不退化。
 * 绝不宣称生产环境 Provider 并发容量。
 * 运行：cd browser-extension && node --test tests/phase40-perf.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const search = require("../src/assistant/search.js");
const exporter = require("../src/assistant/exporter.js");
const codeblock = require("../src/assistant/codeblock.js");
const images = require("../src/assistant/images.js");
const usage = require("../src/usage/local-usage.js");
const persistence = require("../src/assistant/persistence.js");

function makeConvs(nConvs, msgsEach) {
  const convs = [];
  for (let c = 0; c < nConvs; c++) {
    const messages = [];
    for (let m = 0; m < msgsEach; m++) {
      messages.push({
        id: "m" + c + "_" + m,
        role: m % 2 ? "assistant" : "user",
        text: "conversation " + c + " message " + m + (m === 3 ? " needle-token-" + c : ""),
        ts: Date.now() - m * 60000,
      });
    }
    convs.push({ id: "c" + c, title: "Conv " + c, provider: "openai", model: "gpt-5", createdAt: Date.now(), messages });
  }
  return convs;
}

test("性能：1000 条消息全文搜索 < 300ms", () => {
  const convs = makeConvs(100, 10); // 100 会话 × 10 消息 = 1000 消息
  const t0 = process.hrtime.bigint();
  const r = search.searchConversations(convs, "needle-token-42");
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.equal(r.found, 1);
  assert.ok(ms < 300, `搜索耗时 ${ms.toFixed(1)}ms 超出 300ms 预算`);
});

test("性能：100 会话过滤 + 分支切换开销 < 100ms", () => {
  const convs = makeConvs(100, 5);
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 100; i++) {
    search.findMessage(convs[i], "m" + i + "_2");
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 100, `定位耗时 ${ms.toFixed(1)}ms 超出预算`);
});

test("性能：Large Markdown（约 60KB）安全渲染 < 500ms", () => {
  const chunk = "Normal paragraph with **bold** and `inline code`.\n\n```python\ndef f():\n    return 1\n```\n\n";
  const big = chunk.repeat(600);
  const t0 = process.hrtime.bigint();
  const html = exporter.renderSafeMarkdown(big);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(html.includes("<pre class=\"code\">"));
  assert.ok(ms < 500, `渲染耗时 ${ms.toFixed(1)}ms 超出预算`);
});

test("性能：500 行代码块描述 + 折叠 < 100ms", () => {
  const code = Array.from({ length: 500 }, (_, i) => "line_" + i + " = compute(" + i + ")").join("\n");
  const t0 = process.hrtime.bigint();
  const b = codeblock.describeBlock(code, "python");
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.equal(b.lineCount, 500);
  assert.equal(b.collapsedDefault, true, "超长代码块默认折叠");
  assert.ok(ms < 100, `描述耗时 ${ms.toFixed(1)}ms 超出预算`);
});

test("性能：10 张图片缩略图缓存 < 50ms 且命中正确", () => {
  const cache = images.createThumbnailCache(32);
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 10; i++) cache.set("img" + i, "data:image/png;base64," + "x".repeat(4096));
  for (let i = 0; i < 10; i++) assert.ok(cache.has("img" + i));
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 50, `缓存耗时 ${ms.toFixed(1)}ms 超出预算`);
});

test("性能：Usage 记录 2000 次 + 汇总 < 300ms", () => {
  const m = new Map();
  const st = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  const NOW = Date.now();
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 2000; i++) {
    usage.recordMessage(st, { model: "gpt-5", durationMs: 80 + (i % 40), now: NOW });
  }
  const sum = usage.summarize(st, NOW);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.equal(sum.today.messages, 2000);
  assert.equal(sum.durationsTracked, 200);
  assert.ok(ms < 300, `记录+汇总耗时 ${ms.toFixed(1)}ms 超出预算`);
});

test("性能：200 条消息会话持久化往返 < 200ms", () => {
  const m = new Map();
  const st = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  const messages = Array.from({ length: 200 }, (_, i) => ({
    id: "m" + i,
    role: i % 2 ? "assistant" : "user",
    text: "message body " + i + " " + "y".repeat(200),
    ts: Date.now() - i * 1000,
  }));
  const t0 = process.hrtime.bigint();
  const res = persistence.saveConversation(st, "perf", { messages });
  const back = persistence.loadConversation(st, "perf");
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.equal(res.ok, true);
  assert.equal(back.messages.length, 200);
  assert.ok(ms < 200, `持久化往返 ${ms.toFixed(1)}ms 超出预算`);
});
