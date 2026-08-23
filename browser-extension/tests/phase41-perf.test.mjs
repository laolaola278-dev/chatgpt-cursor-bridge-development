/**
 * Phase 41 · 性能 Hardening（扩展侧本地预算）。
 * 只是本地基准，绝不描述为生产容量承诺。
 * 运行：cd browser-extension && node --test tests/phase41-perf.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const exporter = require("../src/assistant/exporter.js");
const search = require("../src/assistant/search.js");
const org = require("../src/assistant/organize.js");
const streaming = require("../src/assistant/streaming.js");

function bigConv(msgCount) {
  const messages = [];
  for (let i = 0; i < msgCount; i++) {
    messages.push({
      id: "m" + i,
      role: i % 2 ? "assistant" : "user",
      text: "Message " + i + (i % 97 === 0 ? "\n\n```python\ndef f():\n    return " + i + "\n```" : ""),
      ts: Date.now() - i * 1000,
    });
  }
  return { id: "big", title: "Big", provider: "openai", model: "gpt-5", createdAt: Date.now(), messages };
}

function manyConvs(n, each) {
  const convs = [];
  for (let c = 0; c < n; c++) {
    const messages = [];
    for (let m = 0; m < each; m++) {
      messages.push({ id: "m" + c + "_" + m, role: m % 2 ? "assistant" : "user", text: "conv " + c + " msg " + m, ts: Date.now() });
    }
    convs.push({ id: "c" + c, title: "Conv " + c, provider: c % 2 ? "openai" : "deepseek", model: "m", createdAt: Date.now(), messages });
  }
  return convs;
}

test("性能：1000 条消息会话导出 HTML < 800ms", () => {
  const conv = bigConv(1000);
  const t0 = process.hrtime.bigint();
  const html = exporter.toHTML(conv);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(html.includes("ASSISTANT"));
  assert.ok(ms < 800, `导出耗时 ${ms.toFixed(1)}ms 超出预算`);
});

test("性能：大历史搜索（100 会话 × 50 消息）< 500ms", () => {
  const convs = manyConvs(100, 50);
  const t0 = process.hrtime.bigint();
  const r = search.searchConversations(convs, "conv 77 msg 3");
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(r.found >= 1);
  assert.ok(ms < 500, `搜索耗时 ${ms.toFixed(1)}ms 超出预算`);
});

test("性能：Folder / Tag 过滤 100 会话 × 200 轮 < 300ms", () => {
  const convs = manyConvs(100, 4);
  const s = org.createOrganizeState();
  convs.forEach((c, i) => {
    org.moveConversation(s, c.id, s.folders[i % 4].id);
    org.addTag(s, c.id, i % 2 ? "python" : "ai");
  });
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 200; i++) {
    const byFolder = org.filterByFolder(convs, s, s.folders[i % 4].id);
    org.filterByTag(byFolder, s, i % 2 ? "#python" : "#ai");
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 300, `过滤耗时 ${ms.toFixed(1)}ms 超出预算`);
});

test("性能：1000 条消息内导航（findMessage × 1000）< 300ms", () => {
  const conv = bigConv(1000);
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 1000; i++) {
    assert.ok(search.findMessage(conv, "m" + i));
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 300, `导航耗时 ${ms.toFixed(1)}ms 超出预算`);
});

test("性能：Streaming 高频更新（1000 次 onEvent）< 150ms", () => {
  const sess = streaming.createStreamSession({});
  sess.start(0, "q", 1);
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 1000; i++) {
    sess.onEvent(i, "TOKEN", "t");
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.equal(sess.state.received.token, 1000);
  assert.equal(sess.state.status, "receiving");
  assert.ok(ms < 150, `更新耗时 ${ms.toFixed(1)}ms 超出预算`);
});

test("性能：120KB Markdown 安全渲染 < 800ms", () => {
  const chunk = "Paragraph with **bold**, `code`, and <unsafe> tags.\n\n```sql\nSELECT * FROM t WHERE id = 1;\n```\n\n";
  const big = chunk.repeat(1000);
  const t0 = process.hrtime.bigint();
  const html = exporter.renderSafeMarkdown(big);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(html.includes("&lt;unsafe&gt;"), "内容必须转义");
  assert.ok(ms < 800, `渲染耗时 ${ms.toFixed(1)}ms 超出预算`);
});
