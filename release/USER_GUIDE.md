# 用户指南（GA 基线 v1.0.0 · Dev 线 v1.1.0-dev）

## v1.1.0-beta.2 开发线新增（Phase 46）

- **Beta 面板**：ChatGPT 页面按 `Ctrl+Shift+B`（或右下角 ◧ Beta 按钮）打开 ——
  会话工作区（置顶/归档/批量）、高级搜索、提示词库（Fill 只填充不发送）、模型能力、
  Context chips、导出、Usage 一屏可用；全部本地数据，无任何自动行为
- 审批卡片状态即时同步已加固：刷新 / 多卡片 / 409 冲突场景状态最终一致

## v1.1.0-dev 新能力（Phase 45，开发线）

- **会话工作区**：最近使用排序、置顶、归档（归档 ≠ 删除，随时恢复）、批量操作（二次确认、可撤销）
- **高级搜索**：搜代码块 / 标签 / 文件夹，多关键词 + "精确短语"，结果高亮可跳转，纯本地
- **Composer**：撤销/重做、草稿冲突保护、仅在存在未批准附件时弹发送确认
- **提示词库**：自建常用提示词，点击只填充输入框，发送永远由你决定
- **模型面板**：各模型能力一目了然；不支持图片会明确告诉你 VISION_NOT_SUPPORTED，由你手动换
- **Context chips**：`[Web] [File] [Image]` 统一显示状态与过期时间
- **导出**：新增纯文本与打印友好 HTML
- **Usage Dashboard**：Today / 7 天 / 30 天 / 全部的本地使用概览

安全承诺不变：全部本地、无自动发送 / 上传 / 切换；审批链路 Human-in-the-loop。

---

## 日常使用

1. 启动 Bridge（见 INSTALL.md）→ 打开 ChatGPT 网页 → 扩展面板自动就绪
2. 聊天：Enter 发送 · Shift+Enter 换行 · Ctrl+Enter 发送 · Esc 停止当前 Streaming
3. `Ctrl+K` 打开 Command Palette：New Chat / Search / Settings / Toggle Context / 主题 / Stop

## 会话管理

- **搜索**：标题 + 消息全文，本地完成，关键词不上传；支持 All/Today/7d/30d 与 Provider·Model 过滤；点结果直达消息并高亮
- **分支**：Regenerate 不删旧回答，`a / b / c …` 标签自由切换
- **文件夹 / 标签**：本地组织；删除文件夹不删除会话；标签输入自动归一化（`python → #python`）
- **导出**：Markdown / 自包含 HTML / JSON，导出前自动脱敏
- **分享预览**：只读静态页，无任何执行类控件

## Context（全部显式）

| 类型 | 链路 |
| --- | --- |
| Web | Ask AI → Capture → Preview → 你发送 |
| File | Upload → 审批 → 显式附加（多文件独立审批，删除也要审批） |
| Image | Upload → 审批 → 显式附加（PNG/JPEG/WEBP · ≤5MB · TTL 30m） |

没有后台抓取、自动上传、自动附加、自动分析。

## 设置

- **Feedback / Report a Bug**：纯本地，只采集浏览器版本 / 扩展版本 / 最后错误码 + 你填写的表单；不上传
- **Diagnostics**：只读查看 Bridge / Provider / 扩展状态与存储用量；不回显任何凭据
- **Your Usage**：本地匿名计数（消息数 / 模型分布 / Context 使用 / 平均响应时长）；不含任何内容
- **Storage Management**：按类查看用量；所有 Clear 均需二次确认；只清 `ccb_*` 本地键，Provider Key 不在扩展存储里，清不掉

## Open Beta 限制

- LLM Gateway 为本地 mock：回复是确定性模拟文本，**不调用真实 Provider**
- 性能数字是本地预算，不代表任何 Provider 的生产容量
- 发现问题请走 Settings → Feedback（本地保存，自行附带提交到仓库 Issues）

## 安全边界（不会变）

任何修改（文件 / Patch / Context 激活 / 删除）都必须经过 ApprovalStore → 人工批准 →
受控执行器。扩展里不存在自动执行、自动批准、Shell、Auto-Fix 按钮。
