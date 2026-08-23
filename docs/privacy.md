# 隐私说明（Open Beta v1.0）

## 一句话

**聊天内容不离开本机；本地计数不含内容；密钥不进入任何存储。**

## 收集什么（全部仅 localStorage，可随时清除）

| 数据 | 键 | 内容 |
| --- | --- | --- |
| 会话缓存 | `ccb_chat_conversation_v1_*` | 你与 Assistant 的消息、分支选择（保存前剥除 api_key / authorization / secret 类字段） |
| 草稿 | `ccb_draft_*` | Composer 草稿（疑似密钥值拒收） |
| Prompt 历史 | `ccb_prompt_history_v1` | 最近 20 条（疑似密钥拒收） |
| 主题 | `ccb_theme_v1` | light / dark / system |
| 首启标记 | `ccb_firstrun_v1` | 仅 {status, step, checklist, settledAt}，白名单之外字段结构上无法落盘 |
| 反馈 | `ccb_feedback_v1` | 你填写的表单 + 自动三件套（浏览器版本 / 扩展版本 / 最后错误码） |
| 使用统计 | `ccb_usage_v1` | 消息数 / 会话数 / 模型分布 / Context 使用次数 / ≤200 条响应时长 / 日桶 |

## 绝不收集

- 聊天内容、Prompt、Response 的**任何片段**进入统计或反馈的自动字段
- 文件内容、图片内容、页面内容（Context 只在你显式操作时随单条请求发送）
- API Key / Authorization Header / Provider Secret（不进 storage、日志、URL、响应、异常）
- workspace 内容

## 绝不上传

- 扩展无任何遥测 / 反馈 / 统计的网络通道（源码级断言：无 fetch / XHR / sendBeacon）
- 后端无 /feedback /usage /analytics /telemetry 路由（测试断言 404）
- 搜索关键词、文件夹、标签只存在于本地

## 数据流向

```text
Context（Web/File/Image）：你的显式操作 → 单条 Chat 请求 → 本地 mock Gateway（不出本机）
写操作：Proposal → ApprovalStore → 你批准 → 受控执行器（本地 workspace）
```

Open Beta 的 LLM Gateway 是确定性本地模拟，**不调用真实外部 Provider**；
即便未来接入真实 Provider，API Key 也只作为瞬时参数经 Bridge 加密存储（AES-256-GCM），
不在扩展存储中停留。

## 你的控制

Settings → Storage Management：按类查看用量，Clear conversations / prompts / drafts / all
均需二次确认；只清 `ccb_*` 键，Provider Key（在 Bridge 加密存储中）清不掉也不会被误删。
