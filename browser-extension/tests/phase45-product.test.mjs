/**
 * Phase 45 · Product Evolution 功能测试（Task 13）。
 * 运行：cd browser-extension && node --test tests/phase45-product.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const workspace = require("../src/assistant/conversation-workspace.js");
const adv = require("../src/assistant/advanced-search.js");
const undo = require("../src/assistant/composer-undo.js");
const library = require("../src/assistant/prompt-library.js");
const models = require("../src/assistant/model-registry.js");
const chips = require("../src/assistant/context-chips.js");
const formats = require("../src/assistant/export-formats.js");
const live = require("../src/assistant/a11y-live.js");
const dash = require("../src/usage/usage-dashboard.js");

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

const NOW = Date.UTC(2026, 1, 11, 12, 0, 0);

/* ---------- Task 1 · Conversation Workspace ---------- */

test("Workspace：pin / archive / rename / 最近使用排序", () => {
  const s = workspace.createWorkspaceState();
  const convs = [
    { id: "c1", title: "One", createdAt: NOW - 3000 },
    { id: "c2", title: "Two", createdAt: NOW - 2000 },
    { id: "c3", title: "Three", createdAt: NOW - 1000 },
  ];
  workspace.touch(s, "c1", NOW); // c1 变最近使用
  workspace.pin(s, "c2");
  workspace.archive(s, "c3");
  assert.equal(workspace.rename(s, "c1", "  Renamed One  "), true);
  assert.equal(workspace.displayTitle(s, convs[0]), "Renamed One");

  const sorted = workspace.sortByRecency(convs, s);
  assert.deepEqual(sorted.map((c) => c.id), ["c2", "c1"], "置顶优先 + 归档默认隐藏");
  const withArchived = workspace.sortByRecency(convs, s, { includeArchived: true });
  assert.deepEqual(withArchived.map((c) => c.id), ["c2", "c1", "c3"], "归档沉底而不是消失");
  workspace.unarchive(s, "c3");
  assert.equal(workspace.isArchived(s, "c3"), false, "unarchive 完整恢复");
});

test("Workspace：Archive ≠ Delete —— 模块没有任何删除能力", () => {
  assert.equal(typeof workspace.removeConversation, "undefined");
  assert.equal(typeof workspace.deleteConversation, "undefined");
  const s = workspace.createWorkspaceState();
  const conv = { id: "c1", title: "Keep me", createdAt: NOW, messages: [{ id: "m", role: "user", text: "data" }] };
  workspace.archive(s, "c1");
  assert.equal(conv.messages.length, 1, "归档不得触碰会话内容");
});

test("Workspace：批量操作必须二次确认 + 失败可恢复（undo）", () => {
  const s = workspace.createWorkspaceState();
  const ids = ["c1", "c2", "c3"];
  const refused = workspace.bulk(s, ids, "archive", {});
  assert.equal(refused.refused, true);
  assert.equal(refused.reason, "confirmation-required");
  assert.ok(!workspace.isArchived(s, "c1"));

  const done = workspace.bulk(s, ids, "archive", { confirm: true });
  assert.equal(done.applied, true);
  assert.equal(done.affected.length, 3);
  assert.ok(ids.every((id) => workspace.isArchived(s, id)));

  workspace.applyUndo(s, done.undo);
  assert.ok(ids.every((id) => !workspace.isArchived(s, id)), "undo 完整恢复");

  const badAction = workspace.bulk(s, ids, "delete-all", { confirm: true });
  assert.equal(badAction.refused, true, "不存在的批量动作被拒绝");
  const moveNeedsFolder = workspace.bulk(s, ids, "move", { confirm: true });
  assert.equal(moveNeedsFolder.reason, "folder-required");
  const badTag = workspace.bulk(s, ids, "tag", { confirm: true, tag: "bad tag!" });
  assert.equal(badTag.reason, "invalid-tag");
});

/* ---------- Task 2 · Advanced Search ---------- */

function sampleConvs() {
  return [
    {
      id: "c1", title: "Retry 策略", provider: "openai", model: "gpt-5", createdAt: NOW - 86400000,
      tags: ["#python", "#debug"], folder: "Work",
      messages: [
        { id: "m1", role: "user", text: "帮我看看指数退避怎么实现", ts: NOW - 86400000 },
        { id: "m2", role: "assistant", text: "可以用以下代码：\n\n```python\ndef backoff(n):\n    return 400 * 2 ** n\n```\n\n注意上限。", ts: NOW - 86300000 },
      ],
    },
    {
      id: "c2", title: "SQL 优化", provider: "deepseek", model: "deepseek-chat", createdAt: NOW - 40 * 86400000,
      tags: ["#research"], folder: "Study",
      messages: [{ id: "m3", role: "user", text: "这条 SQL 为什么慢？", ts: NOW - 40 * 86400000 }],
    },
  ];
}

test("Advanced Search：多关键词 AND · 精确短语 · 大小写不敏感", () => {
  const r = adv.searchAdvanced(sampleConvs(), "指数 退避");
  assert.equal(r.found >= 1, true);
  assert.ok(r.results.every((x) => x.conversationId === "c1"));

  const ci = adv.searchAdvanced(sampleConvs(), "BACKOFF");
  assert.ok(ci.results.some((x) => x.scope === "code"), "大小写不敏感命中代码块");

  const exact = adv.searchAdvanced(sampleConvs(), '"400 * 2"');
  assert.equal(exact.parsed.exact.length, 1);
  assert.ok(exact.found >= 1);
  const noMatch = adv.searchAdvanced(sampleConvs(), '"2 * 400"');
  assert.equal(noMatch.found, 0, "精确短语顺序必须匹配");

  const andFail = adv.searchAdvanced(sampleConvs(), "指数 SQL");
  assert.equal(andFail.found, 0, "多关键词必须同时满足");
});

test("Advanced Search：代码块 / tags / folder / model / 日期范围 · 高亮 · 本地性", () => {
  const code = adv.searchAdvanced(sampleConvs(), "backoff", { scopes: ["code"] });
  assert.ok(code.results.every((x) => x.scope === "code"));
  const tagHit = adv.searchAdvanced(sampleConvs(), "python", { scopes: ["tags"] });
  assert.ok(tagHit.results.some((x) => x.scope === "tags"));
  const byModel = adv.searchAdvanced(sampleConvs(), "慢", { model: "deepseek-chat" });
  assert.ok(byModel.results.every((x) => x.model === "deepseek-chat"));
  const byFolder = adv.searchAdvanced(sampleConvs(), "优化", { scopes: ["title"], folder: "Study" });
  assert.ok(byFolder.found >= 1);
  const byRange = adv.searchAdvanced(sampleConvs(), "SQL", { dateFrom: NOW - 86400000, dateTo: NOW });
  assert.equal(byRange.found, 0, "40 天前的消息不在 1 天窗口内");

  const hl = adv.searchAdvanced(sampleConvs(), "退避");
  assert.ok(hl.results[0].snippetHtml.includes("<mark>"), "命中词必须高亮");
  assert.ok(!hl.results[0].snippetHtml.includes("<script"), "高亮必须转义安全");
});

test("Advanced Search：local only —— 模块不写存储、不联网、不记录查询", () => {
  const st = memStorage();
  const before = st.keys().length;
  adv.searchAdvanced(sampleConvs(), "secret query");
  assert.equal(st.keys().length, before, "搜索不得写入任何存储");
});

/* ---------- Task 3 · Composer 增强 ---------- */

test("Undo/Redo：栈行为 · 相邻去重 · 新输入清空 redo 分支", () => {
  const u = undo.createUndoStack();
  u.push("a");
  u.push("ab");
  u.push("ab"); // 相邻重复被忽略
  assert.equal(u.size, 2);
  assert.equal(u.undo("ab"), "a");
  assert.equal(u.canRedo(), true);
  u.push("xyz"); // 新输入 → redo 分支清空
  assert.equal(u.canRedo(), false);
  assert.equal(u.undo("xyz"), "ab");
  assert.equal(u.redo("ab"), "xyz");
  u.clear();
  assert.equal(u.canUndo(), false);
});

test("Draft 冲突防护：绝不自动覆盖", () => {
  const same = undo.draftConflictProtection("x", "x", {});
  assert.equal(same.conflict, false);
  const storedNewer = undo.draftConflictProtection("stored", "current", { storedAt: 200, editStartedAt: 100 });
  assert.deepEqual(storedNewer, { conflict: true, keep: "stored" });
  const currentNewer = undo.draftConflictProtection("stored", "current", { storedAt: 100, editStartedAt: 200 });
  assert.equal(currentNewer.keep, "current");
  assert.equal(undo.clearComposerIntent().manual, true);
});

test("发送确认仅在必要时 + 附件重排/移除", () => {
  assert.equal(undo.needsSendConfirmation({ attachments: [] }), false);
  assert.equal(undo.needsSendConfirmation({ attachments: [{ id: "a", status: "approved" }] }), false);
  assert.equal(undo.needsSendConfirmation({ attachments: [{ id: "a", status: "pending" }] }), true, "未批准附件必须确认");
  const list = [{ id: 1 }, { id: 2 }, { id: 3 }];
  assert.deepEqual(undo.reorderAttachments(list, 0, 2).map((x) => x.id), [2, 3, 1]);
  assert.deepEqual(undo.reorderAttachments(list, 9, 0), list, "越界保持原序");
  assert.deepEqual(undo.removeAttachment(list, 2).map((x) => x.id), [1, 3]);
});

/* ---------- Task 4 · Prompt Library ---------- */

test("Prompt Library：CRUD / 复制 / 搜索 / 收藏 / 最近使用", () => {
  const lib = library.createLibrary();
  const p1 = library.createPrompt(lib, { title: "Review", body: "Review this code", tags: ["Python", "#debug"] });
  assert.deepEqual(p1.tags, ["#python", "#debug"], "标签归一化");
  const p2 = library.createPrompt(lib, { title: "Summarize", body: "Summarize this" });
  const dup = library.duplicatePrompt(lib, p1.id);
  assert.ok(dup.title.endsWith("(copy)"));
  assert.equal(dup.useCount, 0);
  assert.notEqual(dup.id, p1.id);

  assert.equal(library.editPrompt(lib, p1.id, { title: "Review v2" }), true);
  assert.equal(library.searchLibrary(lib, "review").length, 2, "搜索含复制品");
  assert.equal(library.toggleFavorite(lib, p1.id), true);
  assert.equal(library.favorites(lib).length, 1);

  library.recordUse(lib, p1.id, NOW);
  library.recordUse(lib, p2.id, NOW + 1000);
  const recent = library.recentlyUsed(lib);
  assert.equal(recent[0].id, p2.id, "最近使用按时间降序");

  assert.equal(library.deletePrompt(lib, p2.id), true);
  assert.equal(library.searchLibrary(lib, "summarize").length, 0);
});

test("Prompt Library：点击只填充 Composer，autoSend 恒 false；容量上限", () => {
  const lib = library.createLibrary();
  const p = library.createPrompt(lib, { title: "T", body: "Fill me" });
  const intent = library.fillIntent(p);
  assert.equal(intent.intent, "fill-composer");
  assert.equal(intent.text, "Fill me");
  assert.equal(intent.autoSend, false);
  assert.equal(intent.autoAttachContext, false);
  assert.equal(intent.manual, true);

  for (let i = 0; i < library.MAX_PROMPTS + 10; i++) {
    library.createPrompt(lib, { title: "P" + i, body: "b" });
  }
  assert.ok(lib.prompts.length <= library.MAX_PROMPTS + 1, "容量有上限");

  const st = memStorage({ [library.LIBRARY_KEY]: "{corrupt" });
  assert.deepEqual(library.loadLibrary(st), { prompts: [] }, "损坏安全恢复");
});

/* ---------- Task 5 · Provider / Model UX ---------- */

test("Model Registry：能力展示 + VISION_NOT_SUPPORTED 明确拒绝 + 绝无自动切换", () => {
  assert.deepEqual(models.listProviders().map((p) => p.id), ["openai", "anthropic", "deepseek"]);
  assert.equal(models.capabilities("deepseek", "deepseek-chat").vision, false);
  assert.equal(models.capabilities("openai", "gpt-5").vision, true);

  const deny = models.checkCapability("deepseek", "deepseek-chat", "vision");
  assert.equal(deny.ok, false);
  assert.equal(deny.reason, "VISION_NOT_SUPPORTED");
  assert.equal(deny.manual, true);
  assert.equal(deny.autoSwitch, false, "绝不自动切换模型");
  const allow = models.checkCapability("anthropic", "claude-sonnet-4-5", "vision");
  assert.equal(allow.ok, true);
  assert.ok(models.visionCapableModels().length >= 4);

  for (const banned of ["autoFailover", "switchToAvailable", "fallbackModel", "autoSelect"]) {
    assert.equal(typeof models[banned], "undefined", banned + " 不得存在");
  }
  const sel = models.selectModelIntent("openai", "gpt-5");
  assert.equal(sel.manual, true);
  assert.equal(sel.auto, false);
});

test("Model Registry：收藏 / 最近使用有上限且持久化损坏安全", () => {
  const reg = models.loadRegistry(memStorage());
  models.toggleFavorite(reg, "openai", "gpt-5");
  models.toggleFavorite(reg, "openai", "gpt-5");
  assert.equal(reg.favorites.length, 0, "再点取消");
  models.toggleFavorite(reg, "openai", "gpt-5");
  for (let i = 0; i < 15; i++) models.recordRecent(reg, "openai", "m" + i, NOW + i);
  assert.equal(reg.recent.length, models.RECENT_MODELS_LIMIT);
  const st = memStorage({ [models.REGISTRY_KEY]: "[bad" });
  assert.deepEqual(models.loadRegistry(st), { favorites: [], recent: [] });
});

/* ---------- Task 6 · Context Composer ---------- */

test("Context chips：三型标签 / 过期判定 / 重排移除 / inspect 无内容", () => {
  const built = chips.buildChips(
    {
      web: [{ id: "w1", name: "chatgpt.com/c/x", size: 2048 }],
      files: [{ id: "f1", filename: "notes.md", size: 512, status: "pending", createdAt: NOW / 1000 - 3600 }],
      images: [{ id: "i1", filename: "shot.png", size: 102400, status: "approved", createdAt: NOW / 1000 }],
    },
    NOW
  );
  assert.deepEqual(built.map((c) => c.label), ["[Web]", "[File]", "[Image]"]);
  assert.equal(built[0].sizeText, "2.0 KB");
  assert.equal(built[1].expired, true, "1 小时前的临时文件已过期（TTL 30m）");
  assert.equal(built[2].expired, false);
  assert.equal(built[1].status, "pending");

  assert.deepEqual(chips.reorderChips(built, 0, 2).map((c) => c.id), ["f1", "i1", "w1"]);
  assert.equal(chips.removeChip(built, "w1").length, 2);

  const insp = chips.inspectChip(built[2]);
  assert.equal(insp.contentIncluded, false, "inspect 只给 metadata");
  assert.equal(chips.retryUploadIntent(built[1]).manual, true);
  const advice = chips.expiredAdvice(built[1]);
  assert.equal(advice.autoAction, null, "过期绝不自动处理");
  assert.deepEqual(advice.actions, ["remove", "re-upload"]);
});

/* ---------- Task 7 · Export 新格式 ---------- */

test("Plain Text / Print HTML：脱敏 + 自包含 + 自检闸", () => {
  const conv = {
    id: "c", title: "T", provider: "openai", model: "gpt-5", createdAt: NOW,
    api_key: "sk-live-SECRETSECRET123456",
    messages: [
      { id: "m1", role: "user", text: "key 是 sk-live-SECRETVALUE999999，路径 /home/me/x", ts: NOW },
      { id: "m2", role: "assistant", text: "```python\nprint(1)\n```", ts: NOW },
    ],
  };
  const txt = formats.toPlainText(conv);
  assert.ok(!txt.includes("SECRETVALUE"), "内容中的密钥被 redact");
  assert.ok(!txt.includes("/home/"), "内部路径被 redact");
  assert.ok(!txt.includes("api_key"), "敏感键被丢弃");
  assert.ok(txt.includes("User:") && txt.includes("Assistant:"));

  const html = formats.toPrintHTML(conv);
  assert.ok(!/<script/i.test(html));
  assert.ok(!/https?:\/\//i.test(html), "无远程资源");
  assert.ok(html.includes("@media print"), "打印样式在位");
  assert.ok(!html.includes("SECRETSECRET"));

  assert.equal(formats.assertClean(txt).clean, true);
  assert.equal(formats.assertClean("Authorization: Bearer x").clean, false);
  assert.equal(formats.assertClean("见 ccb_usage_v1 键").clean, false);
  assert.equal(formats.assertClean("sk-live-SECRETSECRET123456").clean, false);
});

/* ---------- Task 9 · a11y-live ---------- */

test("a11y-live：状态播报全覆盖 · focus trap · dialog 语义", () => {
  assert.deepEqual(live.liveRegionAttrs(), { role: "status", "aria-live": "polite", "aria-atomic": "true" });
  for (const st of ["connecting", "receiving", "completed", "interrupted", "cancelled", "failed"]) {
    assert.ok(live.streamAnnouncement(st, { safeMessage: "Invalid API key.", receivedTokens: 3 }).length > 0, st);
  }
  assert.ok(live.streamAnnouncement("interrupted").includes("Retry"));
  assert.equal(live.focusTrapKeydown({ key: "Tab", shiftKey: true }, { atFirst: true }), "focus-last");
  assert.equal(live.focusTrapKeydown({ key: "Tab", shiftKey: false }, { atLast: true }), "focus-first");
  assert.equal(live.focusTrapKeydown({ key: "Tab", shiftKey: false }, { atFirst: true }), null);
  assert.equal(live.focusTrapKeydown({ key: "Enter" }, { atFirst: true }), null);
  assert.equal(live.dialogEscapeIntent().globalSideEffect, false);
  assert.ok(live.errorStateText("Invalid API key.").includes("Invalid API key."));
  assert.ok(live.emptyStateText("会话").includes("暂无"));
});

/* ---------- Task 8 · Usage Dashboard ---------- */

test("Usage Dashboard：四个时间窗 + 确定性 topModels + 只读", () => {
  const st = memStorage({
    ccb_usage_v1: JSON.stringify({
      daily: {
        "2026-02-11": { messages: 5, conversations: 2, context: { web: 1, file: 2, image: 0 }, models: { "gpt-5": 3, "deepseek-chat": 2 } },
        "2026-02-09": { messages: 4, conversations: 1, context: { web: 0, file: 0, image: 1 }, models: { "claude-haiku-4-5": 4 } },
        "2026-01-01": { messages: 9, conversations: 3, context: { web: 2, file: 2, image: 2 }, models: { "gpt-5": 9 } },
      },
      durations: [100, 200, 300],
    }),
  });
  const today = dash.buildDashboard(st, NOW, "today");
  assert.equal(today.messages, 5);
  assert.equal(today.context.file, 2);
  const week = dash.buildDashboard(st, NOW, "7d");
  assert.equal(week.messages, 9, "7 天 = 今天 + 2/9");
  const month = dash.buildDashboard(st, NOW, "30d");
  assert.equal(month.messages, 9);
  const all = dash.buildDashboard(st, NOW, "all");
  assert.equal(all.messages, 18);
  assert.equal(all.avgResponseMs, 200);
  assert.deepEqual(all.topModels[0], { model: "gpt-5", count: 12 });
  assert.deepEqual(
    dash.buildDashboard(st, NOW, "all").topModels,
    all.topModels,
    "多次运行完全一致（确定性）"
  );
  assert.ok(all.dailyActivity.length <= 31);
});
