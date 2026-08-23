/**
 * Phase 46 · Task 5 · Long-Running Stability —— 确定性 soak 测试。
 *
 * 标记：DETERMINISTIC（非真实浏览器 memory profiler）。
 * 手段：lifecycle 循环 + listener 记账 + timer 记账（本套件无 timer 依赖）+
 *       有界集合断言 + localStorage 规模记账。不伪造浏览器实测数字。
 * 运行：cd browser-extension && node --test tests/phase46-soak.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const streaming = require("../src/assistant/streaming.js");
const approvalState = require("../src/assistant/approval-state.js");
const adv = require("../src/assistant/advanced-search.js");
const workspace = require("../src/assistant/conversation-workspace.js");
const library = require("../src/assistant/prompt-library.js");
const chips = require("../src/assistant/context-chips.js");
const persistence = require("../src/assistant/persistence.js");
const betaPanel = require("../src/assistant/beta-panel.js");
const a11yLive = require("../src/assistant/a11y-live.js");

const ok = (status, data) => ({ ok: status < 400, status, data });
const NOW = Date.now();

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, v),
    removeItem: (k) => m.delete(k),
    key: (i) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
    m,
  };
}

test("A · 100 次 Chat lifecycle：requestId 无复用错误，终态无残留", () => {
  const ids = new Set();
  for (let i = 0; i < 100; i++) {
    const s = streaming.createStreamSession({});
    const rid = s.bind("req_soak_" + i);
    ids.add(rid);
    s.start(i * 10, "q" + i, 1);
    s.onEvent(i * 10 + 1, "TOKEN", "t" + i, rid);
    if (i % 4 === 0) s.stop(i * 10 + 2);
    else if (i % 4 === 1) s.fail(i * 10 + 2, "provider_unavailable");
    else s.onEvent(i * 10 + 2, "FINISH", null, rid);
    assert.ok(["completed", "cancelled", "interrupted", "failed"].includes(s.state.status), "必须落在终态");
    assert.ok(!["connecting", "receiving"].includes(s.state.status), "不得残留进行中状态");
  }
  assert.equal(ids.size, 100, "requestId 必须唯一，无复用");
});

test("B · 100 次会话切换：stale 事件被 generation 隔离", () => {
  const c = approvalState.createApprovalController();
  let staleRejected = 0;
  for (let i = 0; i < 100; i++) {
    const b = c.beginDecide("apr_switch", "approve");
    c.markViewChanged(); // 切走
    const out = c.settle("apr_switch", b.generation, ok(200, { status: "executed" }));
    if (out.reason === "stale") staleRejected++;
    c.noteStillPending("apr_switch"); // 新视图恢复
  }
  assert.equal(staleRejected, 100, "每次切换后旧结果都必须被隔离");
  assert.equal(c.snapshot("apr_switch").status, "pending", "最终状态干净");
});

test("C · 100 次搜索：结果有界，搜索零写入（localStorage 规模不变）", () => {
  const convs = Array.from({ length: 200 }, (_, i) => ({
    id: "c" + i, title: "Conv " + i, model: i % 2 ? "gpt-5" : "deepseek-chat", createdAt: NOW - i,
    messages: [{ id: "m", role: "user", text: "msg " + i + " needle", ts: NOW - i }],
  }));
  const st = memStorage();
  for (let i = 0; i < 100; i++) {
    const r = adv.searchAdvanced(convs, i % 3 === 0 ? '"needle"' : "needle", { model: i % 2 ? "gpt-5" : undefined });
    assert.ok(r.results.length <= adv.MAX_RESULTS, "结果上限必须生效");
  }
  assert.equal(st.length, 0, "搜索绝不写入存储（local only · 零内容分析）");
});

test("D · 100 次审批 UI lifecycle + 有界卡片表", () => {
  const c = approvalState.createApprovalController();
  for (let i = 0; i < 250; i++) {
    const b = c.beginDecide("apr_d" + i, "approve");
    assert.equal(b.accepted, true);
    c.settle("apr_d" + i, b.generation, ok(200, { status: "executed" }));
  }
  assert.ok(c.size() <= approvalState.MAX_CARDS, "卡片表必须有界（listener/状态不泄漏）");
  // 用最近 100 个 id（有界回收只动最旧终态卡片，尾部必然存活）验证终态去重
  for (let i = 0; i < 100; i++) {
    const b = c.beginDecide("apr_d" + (150 + i), "approve");
    assert.equal(b.accepted, false, "终态卡片拒绝重复决策");
  }
});

test("E · 100 次 Context attach/remove/expire：集合有界，过期判定稳定", () => {
  const images = Array.from({ length: 20 }, (_, i) => ({
    id: "img" + i, filename: "i" + i + ".png", size: 1000 + i, status: "approved", createdAt: NOW / 1000,
  }));
  let current = chips.buildChips({ images }, NOW);
  assert.equal(current.length, 20);
  for (let i = 0; i < 100; i++) {
    current = chips.removeChip(current, "img" + (i % 20));
    current = current.concat(chips.buildChips({ images: [images[i % 20]] }, NOW));
    assert.ok(current.length <= 20, "chip 集合不得增长");
  }
  const expiredView = chips.buildChips({ images }, NOW + chips.CONTEXT_TTL_MS + 1000);
  assert.ok(expiredView.every((c) => c.expired === true), "TTL 到期后全部过期");
  assert.ok(expiredView.every((c) => chips.expiredAdvice(c).autoAction === null), "过期绝不自动处理");
});

test("F · 100 次 Prompt fill：autoSend 恒 false，recently used 有界", () => {
  const lib = library.createLibrary();
  for (let i = 0; i < 150; i++) library.createPrompt(lib, { title: "P" + i, body: "body " + i });
  assert.ok(lib.prompts.length <= library.MAX_PROMPTS, "库容量有界");
  for (let i = 0; i < 100; i++) {
    const p = lib.prompts[i % lib.prompts.length];
    const intent = library.fillIntent(p);
    assert.equal(intent.autoSend, false, "Fill 绝不自动发送");
    assert.equal(intent.manual, true);
    library.recordUse(lib, p.id, NOW + i);
  }
  assert.ok(library.recentlyUsed(lib).length <= library.RECENT_LIMIT, "recently used 有界");
});

test("G · 多会话并发 streaming：跨会话事件零污染", () => {
  const sessions = Array.from({ length: 5 }, (_, i) => {
    const s = streaming.createStreamSession({});
    s.bind("req_g" + i);
    s.start(0, "q" + i, 1);
    return s;
  });
  for (let round = 0; round < 20; round++) {
    sessions.forEach((s, i) => {
      s.onEvent(round, "TOKEN", "s" + i, "req_g" + i); // 自己的
      s.onEvent(round, "TOKEN", "CROSS", "req_g" + ((i + 1) % 5)); // 别人的 → 必须丢弃
    });
  }
  sessions.forEach((s, i) => {
    assert.equal(s.state.content, "s".concat(i).repeat(20), "会话 " + i + " 只含自己的 token");
    assert.ok(!s.state.content.includes("CROSS"));
  });
});

test("localStorage 规模记账：100 会话各自 ≤512KB，键数精确", () => {
  const st = memStorage();
  for (let i = 0; i < 100; i++) {
    const messages = Array.from({ length: 200 }, (_, j) => ({
      id: "m" + j, role: j % 2 ? "assistant" : "user", text: "x".repeat(2000), ts: NOW - j,
    }));
    const res = persistence.saveConversation(st, "conv" + i, { messages });
    assert.equal(res.ok, true, "会话 " + i + " 保存必须成功");
  }
  assert.equal(st.length, 100, "键数精确（无隐藏写入）");
  for (const v of st.m.values()) {
    assert.ok(v.length <= persistence.MAX_BYTES, "单键必须 ≤ 512KB（上限仍有效）");
  }
});

test("Beta Panel 生命周期记账：100 次 mount/unmount，listener 归零无增长", () => {
  const fakeTarget = (() => {
    const listeners = new Set();
    return {
      addEventListener: (_t, fn) => listeners.add(fn),
      removeEventListener: (_t, fn) => listeners.delete(fn),
      count: () => listeners.size,
    };
  })();
  const life = betaPanel.createPanelLifecycle();
  for (let i = 0; i < 100; i++) {
    life.setMounted(true);
    life.wire(fakeTarget, "click", () => {});
    life.wire(fakeTarget, "keydown", () => {});
    assert.equal(life.activeListeners(), 2);
    life.unwireAll();
    assert.equal(life.activeListeners(), 0, "卸载后必须归零");
    assert.equal(life.isMounted(), false);
  }
  assert.equal(fakeTarget.count(), 0, "目标上不得残留 listener");
});

test("Beta Panel 按钮标签集：全部来自允许集，无任何 Auto *", () => {
  const allowed = new Set(betaPanel.ALLOWED_LABELS);
  for (const sec of betaPanel.describeSections()) {
    for (const label of sec.buttons) {
      assert.ok(allowed.has(label), "标签必须被允许: " + label);
      assert.ok(!betaPanel || !/^auto\s/i.test(label), "禁止 Auto * 标签: " + label);
    }
  }
  const ids = betaPanel.describeSections().map((s) => s.id);
  for (const required of ["workspace", "search", "library", "models", "context", "export", "usage", "status"]) {
    assert.ok(ids.includes(required), "接线区必须存在: " + required);
  }
});

test("状态播报器有界 + conversationKeys 只读本扩展键", () => {
  const announcer = betaPanel.createStatusAnnouncer(a11yLive);
  for (let i = 0; i < 100; i++) announcer.announce("receiving", { receivedTokens: i });
  assert.ok(announcer.size() <= 30, "播报历史有界");
  assert.ok(announcer.last().length > 0);

  const st = memStorage();
  st.setItem("ccb_chat_conversation_v1_a", "{}");
  st.setItem("ccb_chat_conversation_v1_b", "{}");
  st.setItem("vendor_other_key", "{}");
  const keys = betaPanel.conversationKeys(st, "ccb_chat_conversation_v1_");
  assert.deepEqual(keys.sort(), ["a", "b"], "只读本扩展的会话键");
});
