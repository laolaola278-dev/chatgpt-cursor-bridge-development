/**
 * Phase 47 · Agent Read Loop（file.read 动作 · 读自动化 / 写闸门不变）。
 *
 * 运行：cd browser-extension && node --test tests/phase47-agent-read.test.mjs
 * 纪律：全部断言来自真实执行；纯函数直测 + 源码契约扫描；无 DOM 依赖。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..", "..");
const SRC = join(ROOT, "browser-extension", "src");

const injected = require(join(SRC, "injected-ui.js"));
const { isUnsafeReadPath, buildReadContinuation, formatReadError } = injected;

/* ---------- Task 1 · 路径预检（纵深防御） ---------- */

test("isUnsafeReadPath：绝对路径/盘符/上跳 全部拒绝", () => {
  for (const bad of [
    "/etc/passwd",
    "\\Windows\\system32",
    "C:\\Users\\x",
    "c:/windows",
    "../secret.txt",
    "a/../../b.txt",
    "demo/..\\..\\x",
    "",
    null,
    undefined,
  ]) {
    assert.equal(isUnsafeReadPath(bad), true, "应拒绝: " + String(bad));
  }
});

test("isUnsafeReadPath：合法相对路径放行", () => {
  for (const ok of ["src/app.py", "projects/demo-app/README.md", "demo/my file.txt", "a.b/c.md"]) {
    assert.equal(isUnsafeReadPath(ok), false, "应放行: " + ok);
  }
});

/* ---------- Task 2 · 续聊文本构造 ---------- */

test("buildReadContinuation：固定模板包裹代码块", () => {
  const out = buildReadContinuation("src/app.py", "print(1)\nprint(2)");
  assert.ok(out.startsWith("以下是 src/app.py 的内容："), "应以文件说明开头");
  assert.ok(out.includes("```"), "应包含代码围栏");
  assert.ok(out.includes("print(1)"), "应包含文件内容");
  assert.ok(out.endsWith("请基于以上文件内容继续。"), "应以继续指令结尾");
});

test("buildReadContinuation：内容中的围栏不会破坏结构判定（原样透传）", () => {
  const out = buildReadContinuation("a.md", "text\n```\nnested\n```\nend");
  assert.ok(out.includes("nested"), "嵌套围栏内容必须原样保留");
});

/* ---------- Task 3 · 错误映射封闭词表 ---------- */

test("formatReadError：message 优先 / not-found / unsafe / 兜底", () => {
  assert.equal(formatReadError({ message: "自定义安全文案" }), "自定义安全文案");
  assert.equal(formatReadError({ error: "file not found: x/y" }), "File not found in sandbox.");
  assert.equal(formatReadError({ error: "unsafe path: ../x" }), "Unsafe path rejected.");
  assert.equal(formatReadError({}), "Bridge unreachable.");
  assert.equal(formatReadError(null), "Bridge unreachable.");
});

/* ---------- Task 4 · 源码契约扫描 ---------- */

test("file.read 接线源码契约：只填充不发送 / 无自动执行标签", () => {
  const cs = readFileSync(join(SRC, "content-script.js"), "utf8");
  assert.ok(cs.includes('action.type === "file.read"'), "必须显式分派 file.read");
  assert.ok(cs.includes("handleReadAction"), "必须有独立处理函数");
  assert.ok(cs.includes("fillComposer"), "必须有 composer 填充入口");

  // fill-only 铁律：填充函数体内不得出现提交/发送语义
  const fillBody = cs.slice(cs.indexOf("function fillComposer"), cs.indexOf("function scan"));
  assert.ok(!/\bclick\b|submit|dispatchEvent\(new KeyboardEvent/i.test(fillBody), "fillComposer 绝不触发发送");

  // 不产生审批：file.read 分支不得进入审批卡片
  const readBranch = cs.slice(cs.indexOf("if (action.type === \"file.read\")"), cs.indexOf("actions.forEach") > 0 ? cs.indexOf("// 点击发生") : undefined);
  assert.ok(readBranch.includes("return;"), "read 分支必须 return，不走审批流");
  assert.ok(!readBranch.includes("createActionCard"), "read 分支不得创建审批卡片");
});

test("injected-ui 源码契约：Read Card 内容用 textContent 注入（防 XSS）", () => {
  const src = readFileSync(join(SRC, "injected-ui.js"), "utf8");
  const i = src.indexOf("function createFileReadCard");
  assert.ok(i >= 0, "工厂必须存在");
  const body = src.slice(i, src.indexOf("globalThis.CCB", i));
  assert.ok(body.includes("pre.textContent ="), "内容必须走 textContent");
  assert.ok(!/innerHTML\s*=[^=]/.test(body.split("head.innerHTML")[1] || ""), "正文不得用 innerHTML");
});
