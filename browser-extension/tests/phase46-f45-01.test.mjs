/**
 * Phase 46 · F-45-01 修复验证：prompt-library 与 model-registry 的 toggleFavorite 命名冲突。
 * 运行：cd browser-extension && node --test tests/phase46-f45-01.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const library = require("../src/assistant/prompt-library.js");
const models = require("../src/assistant/model-registry.js");

const CCB = globalThis.CCB;

function freshLibraryWithPrompt() {
  const lib = library.createLibrary();
  const p = library.createPrompt(lib, { title: "Review", body: "Review this" });
  return { lib, id: p.id };
}

function freshRegistry() {
  return models.loadRegistry({ getItem: () => null, setItem: () => true, removeItem: () => {} });
}

test("两模块同时加载后，API 均存在（无 silent overwrite）", () => {
  assert.equal(typeof CCB.toggleFavorite, "function", "prompt-library 的平铺 API 必须存在");
  assert.equal(typeof CCB.toggleModelFavorite, "function", "model-registry 的唯一名 API 必须存在");
  assert.ok(CCB.promptLibrary, "promptLibrary 命名空间必须存在");
  assert.ok(CCB.modelRegistry, "modelRegistry 命名空间必须存在");
});

test("CCB.toggleFavorite 行为属于 prompt-library（历史平铺 API 的合法所有者）", () => {
  const { lib, id } = freshLibraryWithPrompt();
  assert.equal(lib.prompts[0].favorite, false);
  CCB.toggleFavorite(lib, id);
  assert.equal(lib.prompts[0].favorite, true, "必须切换的是 prompt 的 favorite");
  CCB.toggleFavorite(lib, id);
  assert.equal(lib.prompts[0].favorite, false, "再切回 —— 证明不是 model-registry 的行为");
});

test("CCB.toggleModelFavorite 行为属于 model-registry", () => {
  const reg = freshRegistry();
  CCB.toggleModelFavorite(reg, "openai", "gpt-5");
  assert.deepEqual(reg.favorites, [{ provider: "openai", model: "gpt-5" }]);
  CCB.toggleModelFavorite(reg, "openai", "gpt-5");
  assert.equal(reg.favorites.length, 0);
});

test("命名空间内旧名可用：promptLibrary.toggleFavorite / modelRegistry.toggleFavorite", () => {
  assert.equal(CCB.promptLibrary.toggleFavorite, library.togglePromptFavorite);
  assert.equal(CCB.modelRegistry.toggleFavorite, models.toggleModelFavorite);

  const { lib, id } = freshLibraryWithPrompt();
  CCB.promptLibrary.toggleFavorite(lib, id);
  assert.equal(lib.prompts[0].favorite, true);

  const reg = freshRegistry();
  CCB.modelRegistry.toggleFavorite(reg, "anthropic", "claude-haiku-4-5");
  assert.deepEqual(reg.favorites, [{ provider: "anthropic", model: "claude-haiku-4-5" }]);
});

test("legacy API 兼容：模块直接引用方的旧名字仍然有效", () => {
  assert.equal(library.toggleFavorite, library.togglePromptFavorite, "prompt-library 旧名 = 新名");
  assert.equal(models.toggleFavorite, models.toggleModelFavorite, "model-registry 模块级旧名可用");
  const reg = freshRegistry();
  models.toggleFavorite(reg, "deepseek", "deepseek-chat");
  assert.equal(reg.favorites.length, 1);
});

test("加载顺序无关：model-registry 从不写平铺 toggleFavorite", () => {
  // 平铺 toggleFavorite 的函数身份必须始终是 prompt-library 的（无论加载顺序）
  assert.equal(CCB.toggleFavorite, library.togglePromptFavorite);
  assert.notEqual(CCB.toggleFavorite, models.toggleModelFavorite);
  // 再次触发 model-registry 的 API 不会污染平铺名字
  const reg = freshRegistry();
  CCB.toggleModelFavorite(reg, "openai", "gpt-4o");
  assert.equal(CCB.toggleFavorite, library.togglePromptFavorite, "平铺所有权不得漂移");
});

test("冲突回归：同一会话流里交替使用两个 favorite 互不干扰", () => {
  const { lib, id } = freshLibraryWithPrompt();
  const reg = freshRegistry();
  CCB.toggleFavorite(lib, id); // prompt ★
  CCB.toggleModelFavorite(reg, "openai", "gpt-5"); // model ★
  assert.equal(library.favorites(lib).length, 1);
  assert.equal(reg.favorites.length, 1);
  assert.equal(CCB.toggleFavorite(lib, id), true); // 再切回
  assert.equal(library.favorites(lib).length, 0);
  assert.equal(reg.favorites.length, 1, "model favorite 不受影响");
});
