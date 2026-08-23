/**
 * Phase 39 扩展专项测试（node 内置 test runner，无新增依赖）。
 * 运行：cd browser-extension && node --test tests/
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const search = require("../src/assistant/search.js");
const org = require("../src/assistant/organize.js");
const exp = require("../src/assistant/exporter.js");
const code = require("../src/assistant/codeblock.js");
const palette = require("../src/assistant/palette.js");
const theme = require("../src/assistant/theme.js");
const admin = require("../src/assistant/storage-admin.js");
const images = require("../src/assistant/images.js");
const persistence = require("../src/assistant/persistence.js");

const NOW = Date.UTC(2026, 1, 11, 12, 0, 0);

function sampleConvs() {
  return [
    {
      id: "c1", title: "Retry 逻辑讨论", provider: "openai", model: "gpt-5", createdAt: NOW - 86400000,
      messages: [
        { id: "m1", role: "user", text: "帮我看看 retry 的退避策略", ts: NOW - 86400000, provider: "openai", model: "gpt-5" },
        { id: "m2", role: "assistant", text: "建议指数退避：400ms、800ms，上限一次。", ts: NOW - 86300000 },
      ],
    },
    {
      id: "c2", title: "SQL 优化", provider: "deepseek", model: "deepseek-chat", createdAt: NOW - 40 * 86400000,
      messages: [{ id: "m3", role: "user", text: "这条 SQL 为什么慢？", ts: NOW - 40 * 86400000 }],
    },
  ];
}

/* ---------- Task 1 · Search ---------- */

test("搜索命中 title / user / assistant，结果字段封闭", () => {
  const r = search.searchConversations(sampleConvs(), "退避", { now: NOW });
  assert.equal(r.found, 1);
  const hit = r.results[0];
  assert.deepEqual(Object.keys(hit).sort(), [
    "conversationId", "conversationTitle", "messageId", "model", "provider", "role", "snippet", "snippetHtml", "ts",
  ]);
  assert.equal(hit.conversationId, "c1");
  // 结果按消息插入序返回（无隐式重排）；c1 中 m1（user）先于 m2（assistant）命中
  assert.equal(hit.messageId, "m1");
  assert.equal(hit.provider, "openai");
  assert.equal(hit.model, "gpt-5");
  const titleHit = search.searchConversations(sampleConvs(), "SQL 优化", { now: NOW });
  assert.equal(titleHit.results[0].conversationId, "c2");
});

test("搜索是纯本地函数：无 bridge / fetch / storage 依赖，关键词无处可传", () => {
  for (const k of ["bridge", "fetch", "storage", "upload", "send"]) {
    assert.equal(typeof search[k], "undefined", k + " 不得存在");
  }
  const a = search.searchConversations(sampleConvs(), "retry", { now: NOW });
  const b = search.searchConversations(sampleConvs(), "retry", { now: NOW });
  assert.deepEqual(a, b, "相同输入必须确定性输出");
});

test("<mark> 高亮安全：查询串与内容都被转义", () => {
  const evil = '<img src=x onerror=alert(1)>';
  const out = search.highlight("prefix " + evil + " suffix", evil);
  assert.ok(out.includes("<mark>"), "命中应被高亮");
  assert.ok(!out.includes("<img"), "不得出现未转义的 HTML 标签");
  assert.ok(out.includes("&lt;img"), "内容必须转义");
  const q = search.highlight("a < b && c > d", "a < b");
  assert.ok(!q.includes("< b &&"), "查询含特殊字符也不破坏 HTML");
});

test("时间过滤 all / today / 7d / 30d", () => {
  const convs = sampleConvs();
  assert.equal(search.searchConversations(convs, "SQL", { now: NOW, timeFilter: "all" }).found, 1);
  assert.equal(search.searchConversations(convs, "SQL", { now: NOW, timeFilter: "today" }).found, 0);
  assert.equal(search.searchConversations(convs, "SQL", { now: NOW, timeFilter: "7d" }).found, 0);
  assert.equal(search.searchConversations(convs, "SQL", { now: NOW, timeFilter: "30d" }).found, 0);
  assert.equal(search.searchConversations(convs, "退避", { now: NOW, timeFilter: "7d" }).found, 1);
});

test("Model 过滤：Provider · Model", () => {
  const convs = sampleConvs();
  assert.equal(search.searchConversations(convs, "e", { modelFilter: "openai · gpt-5", now: NOW }).found >= 1, true);
  assert.equal(search.searchConversations(convs, "e", { modelFilter: "anthropic · claude-sonnet-4-5", now: NOW }).found, 0);
});

test("定位消息：Search Result → Locate Message", () => {
  const conv = sampleConvs()[0];
  assert.equal(search.findMessage(conv, "m2").role, "assistant");
  assert.equal(search.findMessage(conv, "nope"), null);
});

/* ---------- Task 2 / 3 · Folder & Tags ---------- */

test("默认文件夹 + 创建/重命名/删除（删 Folder 不删会话）", () => {
  const s = org.createOrganizeState();
  assert.deepEqual(s.folders.map((f) => f.name), ["Work", "Study", "Coding", "Personal"]);
  const fid = org.createFolder(s, "Side Project");
  assert.ok(fid);
  assert.equal(org.createFolder(s, "side project"), null, "重名拒绝");
  assert.equal(org.renameFolder(s, fid, "Hobby"), true);
  const convs = sampleConvs();
  org.moveConversation(s, "c1", fid);
  assert.equal(org.filterByFolder(convs, s, fid).length, 1);
  assert.equal(org.deleteFolder(s, fid), true);
  assert.equal(s.folders.some((f) => f.id === fid), false);
  assert.equal(convs.length, 2, "会话必须保留");
  assert.equal(org.filterByFolder(convs, s, fid).length, 0);
  assert.equal(s.folderOf["c1"], undefined, "归属解除 = 移出");
});

test("Tag 归一化与增删改查", () => {
  assert.equal(org.normalizeTag("python"), "#python");
  assert.equal(org.normalizeTag("#Python"), "#python");
  assert.equal(org.normalizeTag("  #AI "), "#ai");
  assert.equal(org.normalizeTag(""), null);
  assert.equal(org.normalizeTag("bad tag!"), null);
  const s = org.createOrganizeState();
  assert.equal(org.addTag(s, "c1", "Python"), "#python");
  assert.equal(org.addTag(s, "c1", "#python"), "#python");
  assert.equal(org.tagsOf(s, "c1").length, 1, "去重");
  org.addTag(s, "c2", "python");
  assert.equal(org.renameTag(s, "python", "py3"), 2);
  assert.deepEqual(org.tagsOf(s, "c1"), ["#py3"]);
  assert.equal(org.removeTag(s, "c1", "py3"), true);
  assert.equal(org.filterByTag(sampleConvs(), s, "py3").length, 1);
});

test("Tag / Folder 绝不进入消息体（因此不可能进入 Provider request）", () => {
  const s = org.createOrganizeState();
  const convs = sampleConvs();
  const before = JSON.stringify(convs);
  org.addTag(s, "c1", "ai");
  org.moveConversation(s, "c1", s.folders[0].id);
  assert.equal(JSON.stringify(convs), before, "消息结构必须零变化");
});

/* ---------- Task 4 / 5 · Export & Share Preview ---------- */

const secretConv = () => ({
  id: "c1", title: "Secret 演练", provider: "openai", model: "gpt-5", createdAt: NOW,
  api_key: "sk-test-SECRETKEY123456789",
  authorization: "Bearer abcdefghijklmnopqrstuvwxyz",
  messages: [
    { id: "m1", role: "user", text: "key 是 sk-live-SECRETVALUE999999，小心", ts: NOW },
    { id: "m2", role: "assistant", text: "收到。\n\n```python\ndef f():\n    return 1\n```\n\n**注意**保密 <script>alert(1)</script>", ts: NOW },
  ],
  context: { files: [{ name: "notes.md" }], images: [{ name: "shot.png" }] },
});

test("Markdown 导出：含标题/消息/代码块，无 Secret", () => {
  const md = exp.toMarkdown(secretConv());
  assert.ok(md.startsWith("# Secret 演练"));
  assert.ok(md.includes("```python"), "代码块保留");
  assert.ok(md.includes("Context: 1 file(s): notes.md"), "Context metadata（仅文件名）");
  for (const s of ["SECRETKEY", "SECRETVALUE", "Bearer abcdefgh"]) assert.ok(!md.includes(s), s + " 不得导出");
  assert.ok(md.includes("[redacted]"), "密钥值被 redact");
});

test("HTML 导出：自包含、无脚本、无远程资源、内容转义", () => {
  const html = exp.toHTML(secretConv());
  assert.ok(html.includes("<!doctype html>"));
  assert.ok(!/<script/i.test(html), "禁止脚本");
  assert.ok(!/https?:\/\//i.test(html), "禁止远程资源");
  assert.ok(!html.includes("<script>alert"), "用户内容必须转义");
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(!html.includes("SECRETKEY") && !html.includes("SECRETVALUE"));
  assert.ok(html.includes("<pre class=\"code\"><code>"), "代码块安全渲染");
});

test("JSON 导出：结构完整、键名封闭、无敏感键值", () => {
  const obj = JSON.parse(exp.toJSON(secretConv()));
  assert.deepEqual(Object.keys(obj).sort(), ["context", "exportedAt", "messages", "model", "provider", "title"]);
  const raw = JSON.stringify(obj);
  // 敏感信息以「键名」为审计对象（标题含 Secret 字样的用户内容不是泄露）
  assert.ok(!/"(api_?key|authorization|secret)"\s*:/i.test(raw));
  assert.ok(!raw.includes("SECRETKEY") && !raw.includes("SECRETVALUE"));
  assert.equal(obj.messages.length, 2);
});

test("导出范围天然不含 Drafts / history / settings / localStorage / ApprovalStore", () => {
  // 导出函数签名只接收 conversation —— 结构上拿不到其他状态
  assert.equal(exp.toMarkdown.length, 1);
  assert.equal(exp.toJSON.length, 1);
  const raw = exp.toJSON({ id: "x", title: "t", messages: [] });
  assert.ok(!raw.includes("ccb_"), "不含任何本地存储键");
  assert.ok(!raw.includes("approval"), "不含 ApprovalStore 数据");
});

test("Share Preview：只读、无执行入口、无 Secret、图片占位", () => {
  const html = exp.sharePreviewHTML(secretConv());
  assert.ok(html.includes("READ-ONLY SHARE PREVIEW"));
  for (const banned of ["<script", "Execute", "Approve", "Apply", "Run", "Auto Fix", "https://", "http://"]) {
    assert.ok(!html.includes(banned), banned + " 不得出现");
  }
  assert.ok(html.includes("📷 shot.png"), "图片以占位呈现，不嵌入字节");
  assert.ok(!html.includes("SECRETKEY") && !html.includes("SECRETVALUE"));
});

/* ---------- Task 7 · Code Block ---------- */

test("语言识别：8 种语言（围栏 + 启发式）", () => {
  assert.equal(code.detectLanguage("py", "x = 1"), "python");
  assert.equal(code.detectLanguage("", "def f():\n    return 1"), "python");
  assert.equal(code.detectLanguage("js", ""), "javascript");
  assert.equal(code.detectLanguage("", "export interface A { x: number }"), "typescript");
  assert.equal(code.detectLanguage("", "func main() {"), "go");
  assert.equal(code.detectLanguage("", "public class A {"), "java");
  assert.equal(code.detectLanguage("", "fn main() {"), "rust");
  assert.equal(code.detectLanguage("", "#include <vector>"), "c++");
  assert.equal(code.detectLanguage("", "SELECT * FROM t"), "sql");
});

test("行号 / 折叠 + Copy 只复制文本 + Download 只生成本地文件 + 无执行语义", () => {
  const b = code.describeBlock("a\nb\nc", "py");
  assert.equal(b.lineCount, 3);
  assert.deepEqual(b.lines, ["a", "b", "c"]);
  assert.equal(b.language, "python");
  assert.equal(code.copyPayload("a\nb").text, "a\nb");
  const dl = code.downloadPayload("SELECT 1", "sql");
  assert.equal(dl.filename, "snippet.sql");
  assert.equal(dl.mime.startsWith("text/plain"), true);
  for (const banned of ["execute", "run", "shell", "eval", "apply"]) {
    assert.equal(typeof code[banned], "undefined", banned + " 不得存在");
    assert.equal(banned in dl, false);
  }
});

/* ---------- Task 8 · Command Palette ---------- */

test("Ctrl+K 打开（输入框内也生效）；普通按键在输入框内被忽略", () => {
  assert.equal(palette.handleGlobalKeyDown({ key: "k", ctrlKey: true }, {}), "open");
  assert.equal(palette.handleGlobalKeyDown({ key: "k", ctrlKey: false, targetEditable: true }, {}), null);
  assert.equal(palette.handleGlobalKeyDown({ key: "Enter" }, {}), null);
});

test("Escape 只关闭面板；命令执行后立即关闭；Stop 仅 streaming 可见", () => {
  assert.deepEqual(palette.handlePaletteKey({ key: "Escape" }, {}), { action: "close" });
  const res = palette.executeCommand("new-chat", {});
  assert.equal(res.autoClose, true);
  assert.equal(res.intent, "new-chat");
  assert.equal(palette.visibleCommands({ streaming: false }).some((c) => c.id === "stop-generation"), false);
  assert.equal(palette.visibleCommands({ streaming: true }).some((c) => c.id === "stop-generation"), true);
  const stop = palette.executeCommand("stop-generation", { streaming: true });
  assert.equal(stop.intent, "stop-generation");
  assert.equal(palette.executeCommand("stop-generation", { streaming: false }), null);
});

test("面板无 Tool 执行 / 批准语义；快捷键可配置且校验非法输入", () => {
  for (const banned of ["approve", "executeTool", "apply", "shell"]) {
    assert.equal(typeof palette[banned], "undefined");
  }
  const nb = palette.rebind(palette.DEFAULT_BINDINGS, "open", "ctrl+shift+p");
  assert.equal(nb.open, "ctrl+shift+p");
  assert.equal(palette.matchesBinding({ key: "P", ctrlKey: true, shiftKey: true }, nb.open), true);
  assert.equal(palette.rebind(palette.DEFAULT_BINDINGS, "open", "rm -rf /"), null);
  assert.equal(palette.rebind(palette.DEFAULT_BINDINGS, "open", "delete"), null);
});

/* ---------- Task 9 · Theme ---------- */

test("主题：Light/Dark/System 解析、持久化、data-theme 应用", () => {
  assert.equal(theme.resolveTheme("dark", false), "dark");
  assert.equal(theme.resolveTheme("light", true), "light");
  assert.equal(theme.resolveTheme("system", true), "dark");
  assert.equal(theme.resolveTheme("system", false), "light");
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  assert.equal(theme.saveTheme(storage, "dark"), true);
  assert.equal(theme.loadTheme(storage), "dark");
  assert.equal(theme.saveTheme(storage, "neon"), false);
  const doc = { dataset: {} };
  assert.equal(theme.applyTheme(doc, "system", true), "dark");
  assert.equal(doc.dataset.theme, "dark");
  assert.ok(theme.THEME_SURFACES.includes("share-preview") && theme.THEME_SURFACES.length >= 10);
});

/* ---------- Task 10 · Storage Management ---------- */

function adminStorage() {
  const m = new Map([
    ["ccb_chat_conversation_v1_c1", JSON.stringify({ messages: [1, 2, 3] })],
    ["ccb_chat_conversation_v1_c2", "{}"],
    ["ccb_draft_c1", "draft text"],
    ["ccb_prompt_history_v1", JSON.stringify(["q1"])],
    ["ccb_attach_c1", "{}"],
    ["ccb_theme_v1", "dark"],
    ["unrelated_vendor_key", "MUST_SURVIVE"],
  ]);
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, v),
    removeItem: (k) => m.delete(k),
    keys: () => [...m.keys()],
    m,
  };
}

test("用量统计按类分桶；外部键只计数不触碰", () => {
  const st = adminStorage();
  const u = admin.computeUsage(st, st.keys());
  assert.equal(u.categories.conversations.count, 2);
  assert.equal(u.categories.drafts.count, 1);
  assert.equal(u.categories.prompts.count, 1);
  assert.equal(u.foreignKeys, 1);
  assert.ok(u.totalBytes > 0);
});

test("Clear 分类：只删本类 ccb_ 键；无确认 → 拒绝执行", () => {
  const st = adminStorage();
  const refused = admin.clearCategory(st, st.keys(), "drafts", () => false);
  assert.deepEqual(refused, { removed: 0, refused: true });
  assert.ok(st.m.has("ccb_draft_c1"), "未确认不得删除");
  const ok = admin.clearCategory(st, st.keys(), "drafts", () => true);
  assert.equal(ok.removed, 1);
  assert.ok(!st.m.has("ccb_draft_c1"));
  assert.ok(st.m.has("ccb_chat_conversation_v1_c1"), "其他类不受影响");
  assert.ok(st.m.has("unrelated_vendor_key"));
});

test("Clear all：二次确认 + 仅 ccb_ 前缀；Provider Key（外部键）必须幸存", () => {
  const st = adminStorage();
  assert.equal(admin.clearAll(st, st.keys()).refused, true, "缺少确认函数必须拒绝");
  const res = admin.clearAll(st, st.keys(), () => true);
  assert.equal(res.removed, 6);
  assert.ok(st.m.has("unrelated_vendor_key"), "Clear all 不得影响非 ccb_ 键（如 Provider Key）");
  assert.equal([...st.m.keys()].every((k) => !k.startsWith("ccb_")), true);
});

/* ---------- Task 6 · Image Enhancement ---------- */

test("缩略图缓存 LRU 有上限且只在内存", () => {
  const cache = images.createThumbnailCache(2);
  cache.set("a", "da"); cache.set("b", "db"); cache.get("a"); cache.set("c", "dc");
  assert.equal(cache.size, 2);
  assert.equal(cache.has("b"), false, "LRU 淘汰最久未用");
  assert.equal(cache.get("a"), "da");
  for (const banned of ["upload", "send", "analyze"]) assert.equal(typeof cache[banned], "undefined");
});

test("多图排序 / 描述 metadata / 重选意图 / chip 文案", () => {
  const list = [{ id: 1 }, { id: 2 }, { id: 3 }];
  assert.deepEqual(images.moveImage(list, 0, 2).map((x) => x.id), [2, 3, 1]);
  assert.deepEqual(images.moveImage(list, 5, 0), list, "越界保持原序");
  const d = images.describeImage({ id: "img1" }, "x".repeat(500));
  assert.equal(d.description.length, 200);
  assert.equal(images.reselectIntent("img1").manual, true);
  assert.equal(images.chipLabel({ name: "image1.png" }), "📷 image1.png");
  for (const banned of ["upload", "send", "autoAnalyze"]) assert.equal(typeof images[banned], "undefined");
});

/* ---------- 回归 ---------- */

test("Phase 38 持久化链路无回归", () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  persistence.saveConversation(storage, "c9", { messages: [{ id: "m", role: "assistant", text: "x", status: "streaming" }] });
  const back = persistence.loadConversation(storage, "c9");
  assert.equal(back.messages[0].status, "interrupted");
  assert.equal(back.streamInterrupted, true);
});
