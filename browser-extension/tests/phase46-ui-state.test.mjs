/**
 * Phase 46 · Task 3 · UI State Safety：approval-state 与 P46 UI 组合的状态安全。
 * 运行：cd browser-extension && node --test tests/phase46-ui-state.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const approvalState = require("../src/assistant/approval-state.js");

const ok = (status, data) => ({ ok: status < 400, status, data });

test("stale generation：视图切换后旧 Promise 不得覆盖新状态", () => {
  const c = approvalState.createApprovalController();
  const b = c.beginDecide("apr_1", "approve");
  c.markViewChanged(); // 刷新 / 会话切换
  const out = c.settle("apr_1", b.generation, ok(200, { status: "executed" }));
  assert.equal(out.applied, false);
  assert.equal(out.reason, "stale");
  assert.equal(c.snapshot("apr_1").status, "executing", "旧结果不得写入");
});

test("stale view：多次 markViewChanged 后所有旧 generation 全部作废", () => {
  const c = approvalState.createApprovalController();
  const b1 = c.beginDecide("apr_2", "approve");
  c.markViewChanged();
  c.markViewChanged();
  const b2 = c.beginDecide("apr_2", "approve"); // executing 被 viewGeneration 重置后可再次决策
  assert.equal(b2.accepted, true);
  assert.equal(c.settle("apr_2", b1.generation, ok(200, { status: "executed" })).reason, "stale");
  assert.equal(c.settle("apr_2", b2.generation, ok(200, { status: "executed" })).status, "executed");
});

test("duplicate decision：在途去重 + 终态去重，后端恰好一次", () => {
  const c = approvalState.createApprovalController();
  const b = c.beginDecide("apr_3", "approve");
  assert.equal(c.beginDecide("apr_3", "approve").reason, "duplicate-in-flight");
  assert.equal(c.beginDecide("apr_3", "reject").reason, "duplicate-in-flight", "在途时任何决策都拒绝");
  c.settle("apr_3", b.generation, ok(200, { status: "executed" }));
  assert.equal(c.beginDecide("apr_3", "approve").reason, "already-decided");
  assert.equal(c.beginDecide("apr_3", "reject").reason, "already-decided");
});

test("409 冲突：不编造状态，触发 refresh/reconciliation", () => {
  const c = approvalState.createApprovalController();
  const b = c.beginDecide("apr_4", "approve");
  const out = c.settle("apr_4", b.generation, ok(409, { error: "approval already decided: rejected" }));
  assert.equal(out.applied, false);
  assert.equal(out.needsRefresh, true);
  assert.equal(out.status, "pending", "回到 pending 等待刷新取真相");
  assert.equal(c.noteStillPending("apr_4"), "pending");
  const retry = c.beginDecide("apr_4", "approve");
  assert.equal(retry.accepted, true, "reconciliation 后可重新决策");
});

test("backend failure → failed + 安全文案；refresh 后 failed 恢复为可重试", () => {
  const c = approvalState.createApprovalController();
  const b1 = c.beginDecide("apr_5", "approve");
  const out = c.settle("apr_5", b1.generation, null); // Bridge 不可达
  assert.equal(out.status, "failed");
  assert.equal(out.safeMessage, "Backend unreachable.");
  assert.equal(c.noteStillPending("apr_5"), "pending", "后端仍 pending → failed 恢复可重试");
  const b2 = c.beginDecide("apr_5", "approve");
  assert.equal(b2.accepted, true);
  assert.equal(c.settle("apr_5", b2.generation, ok(200, { status: "executed" })).status, "executed");
  assert.equal(c.noteStillPending("apr_5"), "executed", "终态不被刷新覆盖");
});

test("多 approval card 并发：各自独立，结果互不串扰", () => {
  const c = approvalState.createApprovalController();
  const flows = [];
  for (let i = 0; i < 10; i++) flows.push({ id: "apr_c" + i, b: c.beginDecide("apr_c" + i, i % 2 ? "reject" : "approve") });
  flows.forEach((f, i) => {
    if (i % 3 === 0) c.settle(f.id, f.b.generation, null); // 失败
    else if (i % 2) c.settle(f.id, f.b.generation, ok(200, { status: "rejected" }));
    else c.settle(f.id, f.b.generation, ok(200, { status: "executed" }));
  });
  flows.forEach((f, i) => {
    const expect = i % 3 === 0 ? "failed" : i % 2 ? "rejected" : "executed";
    assert.equal(c.snapshot(f.id).status, expect, f.id);
  });
});

test("多会话并发：两个控制器实例完全隔离（会话 A 的刷新不影响会话 B）", () => {
  const a = approvalState.createApprovalController();
  const b = approvalState.createApprovalController();
  const ba = a.beginDecide("shared_id", "approve");
  const bb = b.beginDecide("shared_id", "approve");
  a.markViewChanged(); // 会话 A 刷新
  assert.equal(a.settle("shared_id", ba.generation, ok(200, { status: "executed" })).reason, "stale");
  assert.equal(b.settle("shared_id", bb.generation, ok(200, { status: "executed" })).status, "executed", "会话 B 不受影响");
});

test("browser reload 模拟：旧实例在途结果不得污染新实例", () => {
  const before = approvalState.createApprovalController();
  const b = before.beginDecide("apr_r", "approve");
  // —— 浏览器刷新：构建全新控制器，从「后端真相」恢复 ——
  const after = approvalState.createApprovalController();
  assert.equal(after.snapshot("apr_r").status, "pending", "新实例从 pending 起步");
  assert.equal(after.noteStillPending("apr_r"), "pending");
  // 旧实例迟到的响应只可能写旧实例，且新实例与之零共享
  before.settle("apr_r", b.generation, ok(200, { status: "executed" }));
  assert.equal(after.snapshot("apr_r").status, "pending", "旧实例结果不得跨实例污染");
});

test("长时运行有界：卡片表 ≤ MAX_CARDS，终态回收、failed 保留", () => {
  const c = approvalState.createApprovalController();
  for (let i = 0; i < 250; i++) {
    const b = c.beginDecide("apr_" + i, "approve");
    c.settle("apr_" + i, b.generation, ok(200, { status: "executed" }));
  }
  assert.ok(c.size() <= approvalState.MAX_CARDS, `size=${c.size()} 必须 ≤ ${approvalState.MAX_CARDS}`);
  // failed 卡片永不回收（可重试语义）
  for (let i = 0; i < 5; i++) {
    const b = c.beginDecide("fail_" + i, "approve");
    c.settle("fail_" + i, b.generation, null);
  }
  for (let i = 0; i < 5; i++) {
    assert.equal(c.snapshot("fail_" + i).status, "failed", "failed 必须保留可重试");
  }
});

test("UI 状态永远不是 Backend 真相来源：snapshot 只读且不产生副作用", () => {
  const c = approvalState.createApprovalController();
  const s1 = c.snapshot("apr_none");
  s1.status = "executed"; // 篡改快照
  assert.equal(c.snapshot("apr_none").status, "pending", "快照篡改不得影响内部状态");
  assert.equal(typeof c.execute, "undefined");
  assert.equal(typeof c.writeBackend, "undefined");
});
