# 故障排查（Open Beta）

遇到问题先走 **Settings → Recovery Center**：Check Bridge / Check Provider 会给出
`connected / unreachable / configured / not-configured` 状态；破坏性操作都有二次确认。

## Bridge 相关

| 现象 | 原因 / 处理 |
| --- | --- |
| 扩展提示 Backend unreachable | Bridge 未启动或端口被占：`cd local-bridge && uvicorn app.main:app --host 127.0.0.1 --port 8765`；检查 `CCB_PORT` 是否为 8765 |
| 打开 / 提示 CORS 错误 | 确认从 `http://127.0.0.1:8765/dashboard` 或 localhost 访问；CORS 只放行本地来源与扩展（设计如此，不要改成 `*`） |
| 写操作一直是 202 pending | 这是**正常行为**：所有写操作必须人工批准。去 `/dashboard` 或 `GET /approvals` 批准 |
| 文件读取 422 path escapes workspace | 路径越界被沙箱拒绝（安全特性，非故障） |

## Provider / Streaming

| 现象 | 原因 / 处理 |
| --- | --- |
| HTTP 400 provider_not_configured | 未配置 Provider 的受控错误（Phase 34 固定文案）。Open Beta 的 mock 模式无需真实 Key |
| Streaming interrupted. | 网络断开 / Provider 断开：**已收到的内容已保留**，手动 Retry / Continue。系统不会自动重发（避免重复计费） |
| Streaming ended unexpectedly. Please retry. | 流未收到任何事件就结束（token 丢失检测），手动重试 |
| Streaming timed out. | idle > 30s 或 total > 120s；已收内容保留，手动 Retry / Continue |
| Generation stopped | 你点了 Stop —— 部分生成内容已保留 |
| Provider 一直 degraded / unavailable | `GET /providers/health` 查看连续失败数与 lastErrorCode（安全词表）；成功一次即恢复 healthy |

## Context

| 现象 | 原因 / 处理 |
| --- | --- |
| 上传图片后读不到（409） | 图片要**人工批准**后才可读；批准后仍 404 → 已过 30 分钟 TTL 或已删除（删除后立即不可读是设计） |
| 上传被拒 unsupported_type | 仅 PNG/JPEG/WEBP，按**内容魔数**判定；改名伪装无效 |
| 文件上传 too_many_files | 每项目最多 20 份临时文件 |
| 附加的文件/图片没进请求 | 必须**显式勾选附加**；采集 ≠ 发送（设计如此） |

## 扩展本地

| 现象 | 原因 / 处理 |
| --- | --- |
| 刷新后草稿/会话没了？ | 不会：会话 / 草稿 / 分支都持久化在 localStorage。若真丢失，检查浏览器是否禁用了扩展存储 |
| Welcome 反复出现 | Recovery Center → Reset onboarding state 可重置；正常情况只出现一次 |
| 存储占用高 | Settings → Privacy Center 查看六类本地数据用量；Clear 操作均需二次确认，且不触碰 Backend 数据 |
| 想报 Bug | Settings → Feedback：先看 Privacy Preview（只含你填写的内容 + 三件套），保存到本地后自行提交到仓库 Issues |

## 审批与状态（Phase 43）

| 现象 | 原因 / 处理 |
| --- | --- |
| 点批准后卡片显示「执行中…」后没变化 | 正常：状态以 Bridge 真实响应为准。若网络中断会显示「失败：Backend unreachable.」，可重试；若显示「已被其他决策处理」，页面刷新后即为真实状态 |
| 同一审批点了两次批准 | 第二次会被去重忽略；后端亦有 409 兜底，**不会重复执行**（审计中 executed 仅一条） |
| 批准失败显示 409 | 该审批已被其他决策（如 Web Preview 先行批准）处理，刷新后以 Bridge 状态为准 |
| 切换会话后旧卡片状态跳变 | stale 事件已被 generation 防护丢弃；当前卡片只反映当前会话的真实状态 |

## 仍然解决不了

1. Settings → Feedback 记录一份（本地保存，含最后错误码）
2. Settings → Diagnostics 截图（只读 metadata，不含凭据）
3. 到仓库 Issues 提交，附上 Feedback 导出的 JSON（`exportFeedbackJSON`，已脱敏）

**不要**在 Issue 里粘贴 API Key / Authorization / 完整日志原文。
