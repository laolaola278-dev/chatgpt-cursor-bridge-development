/**
 * Phase 36 扩展专项测试（node 内置 test runner，无新增依赖）。
 * 运行：cd browser-extension && node --test tests/
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PROMPT_PRESETS, applyPreset } = require("../src/assistant/presets.js");
const { isAcceptedImage } = require("../src/assistant/image-context.js");

test("恰好 6 个 preset，id 与规格一致", () => {
  assert.deepEqual(
    PROMPT_PRESETS.map((p) => p.id),
    ["explain", "summarize", "rewrite", "translate", "review-code", "suggest-tests"]
  );
  for (const p of PROMPT_PRESETS) {
    assert.ok(p.label && p.template, "preset 必须有 label 与 template");
  }
});

test("只填充 Composer，从不触发发送", () => {
  let sent = 0;
  const composer = {
    value: "",
    onInput() {},
    send() {
      sent += 1; // 任何自动发送都会让这里 +1
    },
  };
  const res = applyPreset(composer, "explain");
  assert.equal(res.applied, true);
  assert.equal(composer.value, PROMPT_PRESETS[0].template);
  assert.equal(sent, 0, "preset 不得自动发送");
});

test("不破坏已有草稿：追加而不是覆盖", () => {
  const composer = { value: "我有一段代码 " };
  applyPreset(composer, "review-code");
  assert.ok(composer.value.startsWith("我有一段代码"), "草稿必须保留");
  assert.ok(composer.value.includes("Review the following code"), "模板被追加");
});

test("streaming / disabled 状态下完全不动 Composer", () => {
  for (const busy of [{ streaming: true }, { disabled: true }]) {
    const composer = Object.assign({ value: "draft" }, busy);
    const res = applyPreset(composer, "summarize");
    assert.equal(res.applied, false);
    assert.equal(composer.value, "draft", "进行中状态不得被修改");
  }
});

test("未知 preset 被拒绝且不留副作用", () => {
  const composer = { value: "" };
  const res = applyPreset(composer, "auto-fix");
  assert.equal(res.applied, false);
  assert.equal(res.reason, "unknown-preset");
  assert.equal(composer.value, "");
});

test("图片扩展名白名单：png/jpg/jpeg/webp 通过，其余拒绝", () => {
  for (const ok of ["a.png", "b.JPG", "c.jpeg", "d.webp"]) {
    assert.equal(isAcceptedImage(ok), true, ok + " 应通过");
  }
  for (const bad of ["e.gif", "f.bmp", "g.svg", "h.txt", "noext", "i.png.exe"]) {
    assert.equal(isAcceptedImage(bad), false, bad + " 应被拒绝");
  }
});
