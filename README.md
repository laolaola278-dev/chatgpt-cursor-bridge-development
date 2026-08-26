# ChatGPT Cursor Bridge

> **ChatGPT 负责思考，本地 Bridge 负责安全执行。**
> 面向 ChatGPT 网页版的本地工程桥接：所有写操作先进入人工审批队列，
> 等待批准后才由受控执行器落盘——AI 永远无法绕过你的确认。

![status](https://img.shields.io/badge/v1.0.0-GA%20%E5%B7%B2%E5%8F%91%E5%B8%83-2ea44f) ![status](https://img.shields.io/badge/v1.1.0--beta.3-BETA%20READY-blue) ![edge](https://img.shields.io/badge/Edge-DEFERRED-lightgrey)

---

## ✨ 核心特性

| 能力 | 说明 |
| --- | --- |
| 🔒 **人工审批工作流** | 写操作 `202 pending` → 卡片确认 → 受控执行器落盘；**恰好一次**语义，重复点击 / 并发 / 刷新均安全（409 防护） |
| 🌿 **会话管理** | 分支对话 · 持久化（200 条 / 512KB 有界）· 置顶 / 归档 / 重命名 / 批量 + Undo |
| 🔍 **高级搜索** | 多关键词 AND · `"精确短语"` · 代码块范围 · 日期区间 · 结果封顶 500 条 |
| 🌊 **流式恢复** | SSE 流式输出 · 断线自动重连 · 超时保护 · Stop/刷新后内容保留可 Retry |
| 🖼 **多模态 Context** | 临时图片 / 文件（30 分钟 TTL）· Vision 能力矩阵**显式拒绝，绝不自动换模型** |
| 📤 **脱敏导出** | Text / HTML / Print / JSON，密钥自动 `[redacted]` + `assertClean` 断言 |
| 📊 **使用统计** | Today / 7d / 30d / All 四窗口聚合 · 严格只读模块 |
| 🧩 **Beta Panel** | `Ctrl+Shift+B` 八区控制面板，按钮标签封闭集，**无任何 Auto \* 行为** |
| ♿ **无障碍播报** | `aria-live=polite` 状态区，五态流式播报对屏幕阅读器友好 |

## 🛡 安全模型（四条铁律）

1. **写操作永远等待人工批准** —— LEVEL_1 操作只登记不执行，批准前文件保持原状
2. **API Key 绝不落盘** —— 瞬时传入网关，不进日志、不进审计、不进响应
3. **错误封闭词表** —— 15 个分类码；原始 Provider 错误 / 堆栈 / 路径永不直达 UI
4. **Local only** —— 无遥测无上传；扩展权限恰为 `storage + scripting`，无 `<all_urls>`

## 🏗 架构

```
┌─────────────────────┐   HTTP / SSE    ┌──────────────────────────┐
│  Browser Extension  │ ──────────────▶ │  Local Bridge (FastAPI)  │
│  MV3 · chatgpt.com  │                 │  127.0.0.1:8765          │
│  内容脚本 + 面板      │ ◀────────────── │  审批队列 · 审计 · 网关    │
└─────────────────────┘                 └──────────┬───────────────┘
                                                   ▼
                                        受控执行器（沙箱内落盘）
                                        workspace/ + MANIFEST 校验
```

## 🚀 快速开始

1. 从 [Releases](../../releases) 下载 `AI-Assistant-v1.1.0-beta.3.zip`（校验同目录 `MANIFEST-*.json` 的 sha256）并解压
2. `chrome://extensions/` → 开发者模式 → **加载已解压的扩展程序** → 选择解压目录
3. 启动本地服务：

   ```bash
   cd local-bridge
   pip install -r requirements.txt
   uvicorn app.main:app --host 127.0.0.1 --port 8765
   ```

4. 打开 [chatgpt.com](https://chatgpt.com/) → 完成 Welcome 三步 → 开始对话
5. 让 AI 输出 `<action>` 指令（如写文件），页面会出现审批卡片——**批准前不会写盘**

要求：Chrome / Edge 114+（MV3）。详见 [安装指南](release/INSTALL.md)。

## 📦 版本状态

| 版本 | 状态 | 说明 |
| --- | --- | --- |
| **v1.0.0** | ✅ GA 已发布（冻结） | 正式版基线 |
| **v1.1.0-beta.3** | 🧪 BETA READY | 新增 Beta Panel / 高级搜索 / Workspace / Model Registry 等；Chrome E2E 全绿 |
| Edge | ⚠️ DEFERRED | 从未验证，后续补测（checklist 见 docs） |

质量证据：后端 **196** 测试 · 扩展 **228** 测试全绿 · Release Pipeline 8 步门禁 · ZIP 白名单 3 文件 + sha256 清单。

## 📚 文档索引

| 类别 | 位置 |
| --- | --- |
| 项目总规格 | [docs/phase-0.md](docs/phase-0.md) |
| 历史 Phase 1–34 | [docs/phase-1.md](docs/phase-1.md) … [docs/phase-34.md](docs/phase-34.md) · [用户流程实测](docs/user-flow-test.md) |
| 当前生产线 Phase 36–46 | [docs/phase-36.md](docs/phase-36.md) … [docs/phase-46.md](docs/phase-46.md)（各含 completion report） |
| 验证报告 | [Phase 45 Beta Validation](docs/phase-45-beta-validation-report.md) · [Phase 46 Completion](docs/phase-46-completion-report.md) |
| 使用帮助 | [USER_GUIDE](release/USER_GUIDE.md) · [INSTALL](release/INSTALL.md) · [troubleshooting](docs/troubleshooting.md) |
| Edge 补测清单 | [edge-validation-checklist](docs/edge-validation-checklist.md)（15 项） |

## 📄 License

见 [LICENSE](LICENSE)。

---

> **Maintenance 模式**：功能开发已收官，进入真实 Beta 使用反馈期。
> v1.0.0 GA 永久冻结；v1.1.0 转正须通过完整 Release Gate（含 Edge 补测）。
