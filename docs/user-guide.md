# 用户指南

> 与 `release/USER_GUIDE.md` 同源；此处为仓库内完整版本。
> GA 基线 v1.0.0（冻结）· Beta v1.1.0-beta.1（可用）· Dev 线 v1.1.0-beta.2 推进中
> （Phase 46 Beta 面板：ChatGPT 页面 `Ctrl+Shift+B` 打开，详见 `release/USER_GUIDE.md` 顶部）。

## 安装

1. 启动 Bridge：`cd local-bridge && pip install -r requirements.txt && uvicorn app.main:app --host 127.0.0.1 --port 8765`
2. 打开 http://127.0.0.1:8765/dashboard 确认 Web Preview 可用
3. `chrome://extensions/`（或 `edge://extensions/`）→ 开发者模式 → 加载已解压 → 选 `browser-extension/`（或解压后的发布 ZIP）
4. 浏览器要求：Chrome 114+ / Edge 114+，见 `browser-support.md`

## 首次启动

**Welcome to AI Assistant** 三步：Connect your AI provider → Choose GPT / Claude / DeepSeek → Start chatting。
Setup Checklist：Extension / Bridge / Provider / Test Connection，状态 `pending → connected / error`。
可随时 Skip 或 Setup later。首启状态只保存非敏感本地标记，**不保存 API Key**。

## Chat

- Enter 发送 · Shift+Enter 换行 · Ctrl+Enter 发送 · Esc 停止当前 Streaming · Ctrl+K Command Palette
- Regenerate 保留旧回答（分支 a/b/c…）· Continue 续写不重复 · Quote 引用只填草稿
- 刷新自动恢复会话 / 草稿 / 分支；中断的 Streaming 标记 interrupted，由你手动 Retry / Continue

## Context（一切显式）

- **Web**：Ask AI → Capture → Preview → 你发送。无后台抓取
- **File**：多文件各自独立审批；预览只读；删除也要审批，批准后立即不可读；搜索只在浏览器里
- **Image**：PNG/JPEG/WEBP（魔数校验）· ≤5MB · TTL 30 分钟 · 显式附加后才进入请求；缩略图只在内存

## 导出与分享

Markdown / 自包含 HTML（无脚本无远程资源）/ JSON；导出前自动脱敏（密钥 redact）。
Share Preview 为只读静态页，无任何执行类控件。

## 设置

- **Feedback**：本地 Bug Report，只自动收集浏览器版本 / 扩展版本 / 最后错误码
- **Diagnostics**：只读查看 Bridge / Provider / 扩展状态与存储用量，不回显凭据
- **Your Usage**：本地匿名计数（Today / This week / Total / Avg response / Top models / Context usage），不含任何内容，可一键清除
- **Storage Management**：按类查看用量；Clear 全部二次确认；只清 `ccb_*` 本地键

## 隐私

详见 `privacy.md`。一句话：内容不离开本机，计数不含内容，密钥不进存储。

## Open Beta 限制

- LLM Gateway 为本地 mock：回复是确定性模拟文本，不调用真实 Provider
- 性能数字是本地预算，不代表任何 Provider 的生产容量
- 反馈保存在本地，需自行提交到仓库 Issues

## 安全边界

任何修改都必须经过 ApprovalStore → 人工批准 → 受控执行器。扩展中不存在
自动执行 / 自动批准 / Shell / Auto-Fix / Auto-Approve 控件。
