/**
 * Approval UI State Synchronization（Phase 43 · Task 1）。
 *
 * 修复 Phase 42 已知问题：「审批卡片点击批准后状态文字未即时刷新」。
 * 原则：**UI 状态永远以真实后端响应为准，绝不根据点击事件假设成功**。
 * 后端协议一字未改（approve → 200 executed / 409；reject → 200 rejected / 409）；
 * executing 是 UI 侧的在途标记，不是后端状态。
 *
 * 状态模型：pending → executing → executed | rejected | failed
 * 保证：duplicate-approve 去重不重复执行 · stale 事件丢弃 · 并发审批互不串扰 ·
 *       conflict(409) → needsRefresh（真相由刷新取得，绝不编造）。
 * 文案词表与 errors.js 保持同步（封闭安全词表，原始错误不外泄）。
 */
(function () {
  "use strict";

  const STATUSES = ["pending", "executing", "executed", "rejected", "failed"];
  // Phase 46 · 长时稳定性：卡片表有界。仅回收终态（executed/rejected）条目；
  // failed（可重试）与 executing（在途）永不回收，刷新恢复语义不受影响。
  const MAX_CARDS = 200;

  const SAFE_MESSAGES = {
    invalid_api_key: "Invalid API key.",
    rate_limit: "Rate limit reached.",
    provider_unavailable: "Provider unavailable.",
    backend_unreachable: "Backend unreachable.",
    file_rejected: "Request was rejected.",
    unknown: "Backend unreachable.",
  };

  function safeMessage(codeOrMessage) {
    const s = String(codeOrMessage || "");
    if (SAFE_MESSAGES[s]) return SAFE_MESSAGES[s];
    // 未知码/原始串一律归一到安全文案，绝不回显原文
    return SAFE_MESSAGES.unknown;
  }

  function createApprovalController() {
    const cards = new Map(); // approvalId -> { status, generation, decision, safeMessage, resultPayload }
    let viewGeneration = 0;

    function snapshot(id) {
      const c = cards.get(id);
      return c
        ? { status: c.status, decision: c.decision, safeMessage: c.safeMessage, resultPayload: c.resultPayload }
        : { status: "pending", decision: null, safeMessage: null, resultPayload: null };
    }

    /** 刷新 / 会话切换后调用：此后到达的旧在途结果一律视为 stale。 */
    function markViewChanged() {
      viewGeneration += 1;
      return viewGeneration;
    }

    /**
     * 发起决策（点击批准/拒绝时）。
     * 去重：executing 中或已终态（executed/rejected）一律拒绝，防止 duplicate 执行。
     */
    function beginDecide(id, decision) {
      if (decision !== "approve" && decision !== "reject") {
        return { accepted: false, reason: "bad-decision" };
      }
      let c = cards.get(id);
      if (!c) {
        c = { status: "pending", generation: viewGeneration, decision: null, safeMessage: null, resultPayload: null };
        cards.set(id, c);
      }
      if (c.status === "executing" && c.generation === viewGeneration) {
        // 仅同一视图代内的在途决策视为重复；刷新（generation 推进）后允许重新决策，
        // 旧在途结果因 generation 失配会被 settle 判为 stale，无法覆盖新状态。
        return { accepted: false, reason: "duplicate-in-flight", status: c.status };
      }
      if (c.status === "executed" || c.status === "rejected") {
        return { accepted: false, reason: "already-decided", status: c.status };
      }
      c.status = "executing";
      c.decision = decision;
      c.generation = viewGeneration;
      c.safeMessage = null;
      c.resultPayload = null;
      prune();
      return { accepted: true, generation: c.generation, status: c.status };
    }

    function prune() {
      if (cards.size <= MAX_CARDS) return;
      for (const [id, card] of cards) {
        if (cards.size <= MAX_CARDS) break;
        if (card.status === "executed" || card.status === "rejected") cards.delete(id);
      }
    }

    /**
     * 用**真实后端结果**落定状态。
     * @param result Bridge 中继形状 {ok, status(HTTP), data:{status:"executed"|"rejected", error?, message?, result?}}；
     *               null / status 0 = Bridge 不可达。
     * 返回 {applied, status?, reason?, needsRefresh?, safeMessage?, resultPayload?}
     */
    function settle(id, generation, result) {
      const c = cards.get(id);
      if (!c) return { applied: false, reason: "unknown-card" };
      // Phase 46 契约修正：stale 的充要条件有三 ——
      //   ① 传入 generation 与卡片当前 generation 不符（该卡片已被新一轮决策替换）
      //   ② 卡片 generation 已落后于当前视图代（视图已切换 / 刷新，旧在途结果作废）
      //   ③ 卡片不在 executing 态（已被其他流落定）
      // 三者任一成立即判 stale，保证「刷新后旧 Promise 不得覆盖新状态」。
      if (generation !== c.generation || c.generation !== viewGeneration || c.status !== "executing") {
        return { applied: false, reason: "stale", status: c.status };
      }
      const http = result ? result.status : 0;
      const body = (result && result.data) || {};

      if (http === 200 && body.status === "executed") {
        c.status = "executed";
        c.resultPayload = body.result || null;
        return { applied: true, status: c.status, resultPayload: c.resultPayload };
      }
      if (http === 200 && body.status === "rejected") {
        c.status = "rejected";
        return { applied: true, status: c.status };
      }
      if (http === 409) {
        // 已被其他决策处理：不编造状态，回到 pending 并请求刷新取真相
        c.status = "pending";
        c.decision = null;
        return { applied: false, reason: "conflict", needsRefresh: true, status: c.status };
      }
      c.status = "failed";
      c.safeMessage = safeMessage(body.error || body.message);
      return { applied: true, status: c.status, safeMessage: c.safeMessage };
    }

    /**
     * 刷新后的恢复同步：后端仍列为 pending 的卡片，
     * failed → 恢复为 pending（可重试）；executing 孤儿 → pending；终态保持不变。
     */
    function noteStillPending(id) {
      const c = cards.get(id);
      if (!c) return "pending";
      if (c.status === "failed" || c.status === "executing") {
        c.status = "pending";
        c.decision = null;
        c.safeMessage = null;
      }
      return c.status;
    }

    function size() {
      return cards.size;
    }

    return { snapshot, markViewChanged, beginDecide, settle, noteStillPending, size };
  }

  // content-script 使用的模块级单例（同一页面共享，天然支持多卡片互不串扰）
  let _shared = null;
  function getApprovalController() {
    if (!_shared) _shared = createApprovalController();
    return _shared;
  }

  const api = { STATUSES, SAFE_MESSAGES, MAX_CARDS, safeMessage, createApprovalController, getApprovalController };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
