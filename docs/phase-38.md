# Phase 38 · AI Assistant v1.3 Real Usage Optimization

## 状态

Phase 38 解决真实日常使用里的可靠性问题：本地会话恢复、Streaming 稳定性、网络异常、
流式中断与 Retry / Continue 的确定性。**不新增任何能力边界**；新增一条铁律：
**一旦已收到 TOKEN / TOOL_CALL / FINISH，禁止自动重新发送整个请求。**

- ✅ Task 1 · Message Persistence：`ccb_chat_conversation_v1_<conversationId>`，刷新恢复 User / Assistant / Edit / Delete / Branch / 消息状态 / Streaming interrupted；≤200 条消息、≤512 KB，超限裁剪**最旧**；API Key / Authorization / Secret 不落盘；损坏数据安全降级
- ✅ Task 2 · Draft Persistence：Phase 37 草稿按会话持久化、刷新/重开可恢复、可清除；保存失败降级为内存状态，不影响 Chat、不崩溃
- ✅ Task 3 · Streaming Interrupted Recovery：网络断开 / fetch 错误 / Provider 断开 / 刷新 / 用户停止 / Backend 断开 → 保留已收到 token，标记 interrupted / failed / cancelled，持久化 `streamInterrupted`；刷新后提示「A previous response was interrupted. Retry to continue.」，**绝不自动续**
- ✅ Task 4 · Network Error Recovery：失败不清空输入，`lastUserMessage` 持久化，User message 标记 failed；Retry 复用同一条 User message（`duplicateUserMessage: false`），不重复提交已完成的 Assistant 响应，不绕过 Gateway；无自动无限重试
- ✅ Task 5 · Streaming Stability：首字节之前失败 → 至多**一次**自动重连（退避 400ms → 800ms，上限 1）；token 开始后失败 → 禁止自动重发（避免重复调用 / 重复计费 / 重复回复 / 重复 Tool Proposal）
- ✅ Task 6 · Token Loss Detection：流结束无任何 TOKEN / TOOL_CALL / FINISH → `stream_incomplete` → 「Streaming ended unexpectedly. Please retry.」；不显示 stack trace / 路径 / 原始错误 / 密钥
- ✅ Task 7 · Streaming Timeout：idle 30 000 ms / total 120 000 ms（常量 `IDLE_TIMEOUT_MS` / `MAX_STREAM_MS`）→ `stream_timeout`；保留已收到内容、正确标记、等待手动 Retry / Continue
- ✅ Task 8 · Cancel / Stop：AbortController 中止 → `stream_cancelled` → 「Streaming stopped.」；已收到 token 保留，不自动重发 / Retry / Continue
- ✅ Task 9 · Provider Error Mapping：401 → Invalid API key. / 429 → Rate limit reached. / 5xx → Provider unavailable. / Network → Backend unreachable. / Timeout → Streaming timed out. / Cancelled → Streaming stopped.；封闭词表，原始响应永不展示
- ✅ Task 11 · Security Tests：后端 `tests/test_phase38.py` 16 用例 + 扩展 `tests/phase38.test.mjs` 17 用例
- ❌ 不新增 Phase 39 / Intelligence / Governance / Graph / Autonomous Agent
- ❌ 不新增自动执行 / 自动批准 / 自动修改源码 / Shell Executor / 权限提升
- ❌ 无自动无限重试、无 token 开始后的重复 Provider 请求、无 Memory / Governance / Graph 写入
- ❌ 未使用真实 API Key，未调用真实外部 LLM Provider

## 新增 API（1 条）

| 端点 | 行为 |
| --- | --- |
| `POST /assistant/chat/stream` | SSE 流式：`token`（TOKEN 分块）→ `finish`（FINISH）；异常以单个 `error` 事件收尾。验证与 `/assistant/chat` 同路（不绕过 Gateway / 附件审批校验，未批准附件在流开始前以 JSON 409/422 拒绝） |

error 事件字段是**封闭集合**：`{code, message, reconnect, received, keep_chars}` ——
没有 stack trace / 内部路径 / Provider 原始响应 / 密钥的容身之处。
`reconnect` 由服务端给出策略信号：首字节前 `"allowed"`，token 开始后 `"forbidden"`；
客户端自行执行「至多一次」上限。客户端中途断开 → 审计记 `stream_cancelled`，不重发。

## SSE 重连策略（明确声明）

```text
首字节之前的网络失败   → 最多自动 reconnect 一次（400ms；退避表 400→800，上限 1）
已收到 TOKEN/TOOL_CALL/FINISH 后失败 → 禁止自动重新发送整个请求
                                       保留已收到内容 → 用户手动 Retry / Continue
```

## 持久化与安全数据策略

- Key：`ccb_chat_conversation_v1_<conversationId>`（localStorage，仅扩展本地）
- 上限：200 条消息 / 512 KB；超限裁剪最旧，裁剪过程任何异常 → `{ok:false}` 降级
- 净化：`api_key` / `authorization` / `secret` / `password` / `credential` 等键**整体丢弃**；
  疑似密钥值（sk-… / Bearer … / PRIVATE KEY）替换为 `[redacted]`；加载时不再二次信任
- 恢复：`status === "streaming"` 的未完成消息 → `interrupted` + `streamInterrupted: true`
- Backend Conversation Storage **从不修改**；Draft 永不发送 Backend、不进 Memory / Governance / Graph

## 错误映射词表（前后端一字不差）

| 情形 | 用户看到的唯一文案 |
| --- | --- |
| 401 / 403 | Invalid API key. |
| 429 | Rate limit reached. |
| 5xx | Provider unavailable. |
| 网络 / Backend 不可达 | Backend unreachable. |
| 超时（idle 30s / total 120s） | Streaming timed out. |
| 用户 Stop | Streaming stopped. |
| 无事件异常结束 | Streaming ended unexpectedly. Please retry. |

## Task 12 · Validation 命令

```bash
# Backend
cd local-bridge
python -m compileall -q app tests
pytest -q                               # 全量：MVP 12 + P36 24 + P37 18 + P38 16 = 70
pytest -q tests/test_phase38.py         # 专项
pytest -q tests/test_phase36.py tests/test_phase37.py   # Phase 35/36/37 定向回归
pytest -q tests/test_mvp.py             # Phase 31/34 链路基础回归

# Extension
cd browser-extension && node --test tests/   # P36 6 + P37 9 + P38 17 = 32 用例

# Repository
git diff --check
```

执行结果见交付页 Completion Report；无 Python/Node shell 的环境如实标注「未执行」，不伪报。

## 最终安全边界（不变 + 两条新铁律）

```text
User → Extension Chat → Local Persistence / Streaming Recovery → LLM Gateway
     → GPT / Claude / DeepSeek → Tool Proposal → ApprovalStore → Human Approval
```

No automatic execution · No automatic approval · No automatic source modification ·
No Shell Executor · No permission bypass · No Memory auto-write · No Governance / Graph write ·
**No infinite retry** · **No duplicate Provider request after tokens started**。
