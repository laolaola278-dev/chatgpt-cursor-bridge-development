/**
 * Streaming 会话状态机（Phase 38 · Task 3–9）——纯逻辑，可测试，无定时器。
 *
 * 重连策略（与服务端 app/streaming.py 同参数）：
 *   首字节之前失败 → 允许自动重连 **至多一次**（退避表 [400, 800]，上限 1 → 实际 400ms 那次）
 *   TOKEN / TOOL_CALL / FINISH 已开始后失败 → **禁止**自动重发整个请求
 *     （避免重复调用 Provider / 重复计费 / 重复 Assistant 回复 / 重复 Tool Proposal）
 *
 * 超时：idle 30s · total 120s（checkTimeout 由调用方按节奏 tick，本模块不开时钟）。
 * Token 丢失：流结束时没有任何 TOKEN/TOOL_CALL/FINISH → stream_incomplete。
 * 错误文案：封闭安全词表；原始 Provider 错误 / 路径 / 密钥永远不展示。
 * Retry / Continue 永远是用户手动动作 —— 本模块没有任何自动重试路径。
 */
(function () {
  "use strict";

  const DEFAULTS = { idleMs: 30000, maxStreamMs: 120000 };
  const RECONNECT_BACKOFF_MS = [400, 800];
  const MAX_AUTO_RECONNECTS = 1;

  /** Phase 41 · 六态状态机：Connecting / Receiving / Completed / Interrupted / Cancelled / Failed */
  const STREAM_STATUSES = ["connecting", "receiving", "completed", "interrupted", "cancelled", "failed"];
  const UNRECOVERABLE_CODES = [
    "invalid_api_key", "rate_limit", "model_not_supported",
    "provider_not_configured", "vision_not_supported", "message_required", "mode_not_supported",
  ];

  const SAFE_MESSAGES = {
    invalid_api_key: "Invalid API key.",
    rate_limit: "Rate limit reached.",
    provider_unavailable: "Provider unavailable.",
    backend_unreachable: "Backend unreachable.",
    stream_timeout: "Streaming timed out.",
    stream_cancelled: "Streaming stopped.",
    stream_incomplete: "Streaming ended unexpectedly. Please retry.",
    streaming_interrupted: "Streaming interrupted.",
  };

  const FORBIDDEN_RE =
    /(traceback|\/home\/|\/var\/|\/etc\/|C:\\|sk-[A-Za-z0-9_-]{8,}|bearer\s+[A-Za-z0-9._-]{16,}|authorization|password)/i;

  /** code → 固定文案。rawMessage 仅作参考，绝不原样返回。 */
  function safeMessageFor(code) {
    return SAFE_MESSAGES[code] || SAFE_MESSAGES.backend_unreachable;
  }

  /** 兜底闸：任何携带禁止内容的原始状态行 → 替换为安全文案。 */
  function sanitizeRaw(text) {
    const s = String(text == null ? "" : text);
    if (!s) return "";
    return FORBIDDEN_RE.test(s) ? SAFE_MESSAGES.backend_unreachable : s;
  }

  function createStreamSession(opts) {
    const idleMs = (opts && opts.idleMs) || DEFAULTS.idleMs;
    const maxStreamMs = (opts && opts.maxStreamMs) || DEFAULTS.maxStreamMs;

    const s = {
      status: "idle", // idle | connecting | receiving | completed | interrupted | failed | cancelled
      received: { token: 0, toolCall: 0, finish: 0 },
      content: "",
      reconnectsUsed: 0,
      autoReconnectAllowed: false,
      reconnectDelayMs: null,
      lastErrorCode: null,
      lastMessage: null,
      startedAt: null,
      lastEventAt: null,
      lastUserMessage: null,
      userMessageCount: 0, // 发起时快照：Retry 后必须保持不变
      requestId: null,     // Phase 42：只接受当前 active requestId 的事件（防 ghost / stale stream）
    };

    /** 绑定本次 Chat 的 requestId（新会话 = 新 session 或 cleanup 后重新 bind）。 */
    function bind(id) {
      s.requestId = id ? String(id) : null;
      return s.requestId;
    }

    function accepts(requestId) {
      // 未绑定或未携带 id 的事件照常处理（向后兼容）；两者都有且不匹配 → 丢弃
      return !s.requestId || !requestId || requestId === s.requestId;
    }

    /** 页面卸载 / 新会话前调用：停止接收、释放关联、transient 不泄漏到下一次 Chat。 */
    function cleanup() {
      if (s.status === "connecting" || s.status === "receiving") {
        s.status = "cancelled";
        s.lastErrorCode = "stream_cancelled";
        s.lastMessage = SAFE_MESSAGES.stream_cancelled;
      }
      s.requestId = null;
      s.autoReconnectAllowed = false;
      s.reconnectDelayMs = null;
    }

    function receivedAny() {
      return s.received.token + s.received.toolCall + s.received.finish > 0;
    }

    function start(now, userMessage, userMessageCount) {
      s.status = "connecting"; // 首 token 前显示 Connecting...
      s.startedAt = now;
      s.lastEventAt = now;
      s.lastUserMessage = userMessage == null ? null : userMessage;
      s.userMessageCount = userMessageCount || 0;
      s.content = "";
      s.received = { token: 0, toolCall: 0, finish: 0 };
      s.lastErrorCode = null;
      s.lastMessage = null;
      s.autoReconnectAllowed = false;
      s.reconnectDelayMs = null;
    }

    function onEvent(now, type, text, requestId) {
      if (s.status !== "connecting" && s.status !== "receiving") return;
      if (!accepts(requestId)) return; // Phase 42：旧请求事件不得污染当前会话
      s.lastEventAt = now;
      if (type === "TOKEN") {
        s.received.token += 1;
        s.content += text || "";
        s.status = "receiving"; // 首 token 到达 → Receiving...
      } else if (type === "TOOL_CALL") {
        s.received.toolCall += 1;
        s.status = "receiving";
      } else if (type === "FINISH") {
        s.received.finish += 1;
        s.status = "completed";
      }
    }

    function fail(now, code) {
      if (s.status !== "connecting" && s.status !== "receiving") return;
      s.lastEventAt = now;
      s.lastErrorCode = code;
      s.lastMessage = safeMessageFor(code);
      // Phase 41 状态归类：
      // - 超时：有内容 → interrupted（可 Continue），无内容 → failed
      // - 不可恢复错误（密钥/限流/配置）→ failed（保留用户输入，允许 Retry）
      // - 网络断开 / Provider 断开 / 无事件异常结束 → interrupted（保留 token，等待手动 Retry/Continue）
      if (code === "stream_timeout") {
        s.status = receivedAny() ? "interrupted" : "failed";
      } else if (UNRECOVERABLE_CODES.includes(code)) {
        s.status = "failed";
      } else {
        s.status = "interrupted";
      }

      // 重连策略：仅限「首字节之前 + 网络类原因 + 未超过 1 次」
      const networkish = code === "backend_unreachable" || code === "provider_unavailable";
      if (!receivedAny() && networkish && s.reconnectsUsed < MAX_AUTO_RECONNECTS) {
        s.reconnectDelayMs = RECONNECT_BACKOFF_MS[s.reconnectsUsed];
        s.reconnectsUsed += 1;
        s.autoReconnectAllowed = true;
      } else {
        s.autoReconnectAllowed = false;
        s.reconnectDelayMs = null;
      }
    }

    function stop(now) {
      if (s.status !== "connecting" && s.status !== "receiving") return;
      s.lastEventAt = now;
      s.status = "cancelled";
      s.lastErrorCode = "stream_cancelled";
      s.lastMessage = SAFE_MESSAGES.stream_cancelled;
      s.autoReconnectAllowed = false;
      s.reconnectDelayMs = null;
      // 已收到 content 原样保留 —— Stop 从不删除已生成内容
    }

    /** 由调用方周期性 tick；返回 "stream_timeout" 或 null。 */
    function checkTimeout(now) {
      if (s.status !== "connecting" && s.status !== "receiving") return null;
      if (now - s.lastEventAt > idleMs || now - s.startedAt > maxStreamMs) {
        fail(now, "stream_timeout");
        return "stream_timeout";
      }
      return null;
    }

    /** Token 丢失检测：流已结束但没有收到任何 TOKEN/TOOL_CALL/FINISH。 */
    function endOfStream() {
      if ((s.status === "connecting" || s.status === "receiving") && !receivedAny()) {
        fail(s.lastEventAt == null ? s.startedAt : s.lastEventAt, "stream_incomplete");
      }
      return s.lastErrorCode;
    }

    /**
     * Retry 意图：复用最后一条 User message，绝不插入新消息、
     * 绝不自动重发已经开始产生 Token 的流（由用户决定 Retry / Continue）。
     */
    function retryIntent() {
      return {
        manual: true,
        reuseUserMessage: s.lastUserMessage,
        duplicateUserMessage: false,
        mustNotResendIfTokensStarted: receivedAny(),
      };
    }

    return {
      state: s,
      start,
      onEvent,
      fail,
      stop,
      checkTimeout,
      endOfStream,
      retryIntent,
      receivedAny,
      bind,     // Phase 42：绑定当前 requestId
      cleanup,  // Phase 42：卸载/新会话前释放，防 ghost stream
    };
  }

  /** Phase 41 · 状态 → 用户可见文案（封闭词表，原始错误永不展示）。 */
  function statusLabel(session) {
    const st = session && session.state ? session.state : session || {};
    switch (st.status) {
      case "connecting":
        return "Connecting...";
      case "receiving":
        return "Receiving...";
      case "completed":
        return "Completed";
      case "cancelled":
        return "Generation stopped";
      case "interrupted":
        return SAFE_MESSAGES.streaming_interrupted;
      case "failed":
        return st.lastMessage || SAFE_MESSAGES.backend_unreachable;
      default:
        return "";
    }
  }

  const api = {
    DEFAULTS,
    RECONNECT_BACKOFF_MS,
    MAX_AUTO_RECONNECTS,
    STREAM_STATUSES,
    SAFE_MESSAGES,
    safeMessageFor,
    sanitizeRaw,
    statusLabel,
    createStreamSession,
  };

  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, api);
  }
})();
