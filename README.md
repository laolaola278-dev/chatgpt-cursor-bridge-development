# ChatGPT Cursor Bridge

当前阶段：**Phase 46 - Beta Stabilization, Edge Validation & UX Integration**
基线：**v1.0.0 GA（永久冻结）** + **v1.1.0 Beta READY（Phase 45 用户环境门禁全绿）** · Dev 线：`1.1.0-dev` → beta.2 推进中

面向 ChatGPT 网页版的本地工程桥接（依据 [laolaola278-dev/chatgpt-cursor-bridge](https://github.com/laolaola278-dev/chatgpt-cursor-bridge) 的规格实现）。ChatGPT 负责思考；本地 Bridge 负责**安全执行**——所有写操作先进入审批队列，等待人工批准后才由受控执行器落盘。

- **Phase 1 MVP**：8 条桥接 API + 沙箱 + 审计 + ApprovalStore
- **Phase 36**：临时图片 Context / Vision mock Gateway / Prompt Presets
- **Phase 37**：Conversation Branch / Continue / Quote / Smart Composer / 多文件 Context / 快捷键
- **Phase 38**：会话持久化 / Streaming 中断恢复 / 重连策略 / 超时保护 / SSE / Web Preview
- **Phase 39**：搜索 / Folder / Tags / 导出 / Share Preview / 代码块 / Command Palette / 主题 / 存储管理
- **Phase 40 · Open Beta**：Release Package 2.0 / Welcome + Setup Checklist / 本地反馈 / Diagnostics / 本地使用统计 / 无障碍 / Chrome·Edge 114+ / 性能预算 / 最终安全审计
- **Phase 41 · Hardening**：Feedback 2.0（隐私预览 / 导出）/ Recovery Center / Provider Health Tracker（`GET /providers/health`）/ Streaming 六态状态机 / Privacy Center / 数据迁移安全
- **Phase 42 · RC**：配置校验 / `GET /ready` 就绪探针 / requestId 关联 / 15 码错误分类 / Observability / Storage Migration v3 / 会话完整性修复 / Failover 边界（只手动）/ 可复现 RC 发布管线 + MANIFEST / 权限终审
- **Phase 43 · Stabilization**：审批 UI 状态即时同步（`approval-state.js`，以后端真实响应为准，协议零改动）/ Usage 确定性排序（稳定 tiebreaker）/ 恢复与浸泡验证测试（+27 后端 / +36 扩展），核心架构零重构
- **Phase 44 · Launch Hardening**：先行审计（Secret 全树 0 命中 · 计数修正为实测值）+ 发布审计测试三套（版本一致 / API 表面冻结 / 词表两端一致 / 数据完整性 / 隐私复扫），核心架构零改动
- **Phase 45 · v1.1.0 Dev**：9 个新模块（会话工作区 / 高级搜索 / Composer undo / 提示词库 / 模型能力面板 / Context chips / Plain Text·Print 导出 / aria-live 无障碍 / Usage Dashboard），后端零改动，GA 冻结保护
- **Phase 46 · Beta 稳定化**：F-45-01 命名冲突修复（命名空间 + 唯一名，零静默覆盖）/ beta-panel 八区 UI 接线（无 Auto * 标签）/ approval-state 视图代隔离 + 有界卡片表 / 确定性 soak（listener 记账 · 有界集合）/ Edge 验证清单 / 发布管线 beta.2

## 快速开始

```bash
# 1. 启动 Bridge
cd local-bridge && pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8765
# Web Preview：http://127.0.0.1:8765/dashboard

# 2. 扩展：chrome://extensions → 开发者模式 → 加载已解压 → browser-extension/

# 3. 发布包（可选）：bash release/build-release.sh
#    → release/AI-Assistant-v1.0.0-rc.1.zip（9 步 RC 管线 + MANIFEST.json，见 release/INSTALL.md）
```

## 文档

| 文档 | 内容 |
| --- | --- |
| `release/INSTALL.md` / `CONFIG.md` | 安装与配置 |
| `release/USER_GUIDE.md` · `docs/user-guide.md` | 用户使用指南 |
| `docs/privacy.md` | 隐私：收集什么 / 绝不收集 / 绝不上传 |
| `docs/browser-support.md` | Chrome / Edge 114+ 覆盖矩阵与权限最小化 |
| `release/CHANGELOG.md` | v1.0.0 Open Beta 及历次阶段 |
| `docs/phase-*.md` | 各阶段规格与验证 |

## API（22 端点 + 3 审批入口）

- **Phase 1（8）**：`/health` · `/workspace/list` · `/project/tree` · `/file/read`；`/file/write` · `/file/create` · `/file/delete` · `/patch/apply`（L1 → 202 → 人工批准）
- **Phase 36（7）**：`/files/image/*` · `/assistant/providers` · `/assistant/presets` · `/assistant/chat`
- **Phase 37（4）**：`/files/context/*`（独立审批 · 只读预览 · 删除需审批）· chat v2
- **Phase 38（3）**：`/assistant/chat/stream`（SSE）· `/dashboard` · `/audit/tail`
- **Phase 41（1）**：`/providers/health`（Provider 健康元数据 · 字段封闭 · 安全错误码词表）
- **Phase 42（1）**：`/ready`（Readiness：configuration / directories / persistence / providers；`/health` 保持 Liveness）
- **审批入口**：`GET /approvals` · `POST /approvals/{id}/approve` · `POST /approvals/{id}/reject`
- 未配置 Provider → HTTP 400 `provider_not_configured`（Phase 34 固定词表，Phase 40 接入 Gateway 与 SSE 前置校验）
- **无** `/feedback` / `/usage` / `/analytics` / `/telemetry` 路由（反馈与统计纯扩展本地，测试断言 404）

## Phase 40 · Open Beta 要点

- **Release**：`release/build-release.sh` 9 步 RC 管线（Build → Typecheck → Test → Manifest 审计 → Package → Secret 审计 → ZIP → ZIP 白名单审计 → MANIFEST），任一失败阻止发布，ZIP 只含 3 个运行时文件，可重复生成
- **First Run**：Welcome 三步 + 四项 Checklist（pending / connected / error）；持久化白名单只存非敏感标记，API Key 结构上无法落盘
- **Feedback / Diagnostics / Usage**：全部本地；自动收集仅限浏览器版本 / 扩展版本 / 最后错误码；统计只记计数与 ≤200 条时长，API 签名里没有"内容"的位置
- **无障碍**：按钮显式 `type="button"` + aria-label；region/select 属性助手；`:focus-visible`；`auditControls()` 自检
- **性能**：全部数字是**本地预算**，不宣称生产 Provider 并发容量

## 安全边界（Human-in-the-loop，Open Beta 不变）

- 读 L0 直返 + 审计；写永远 L1 → 202 pending，批准前对磁盘写权限为零
- LLM Gateway 不直接执行 Tool（`tool_proposals` 恒为空数组）；不自动发送 Context / 上传文件图片 / 分析图片
- API Key 不进 Extension storage / 日志 / URL / 响应 / 异常
- No automatic execution / approval / source modification · No Shell · No permission bypass · No Memory / Governance / Graph auto-write

## 测试

```bash
cd local-bridge && pytest -q                        # 后端 196 items（P46 后端零改动）
cd browser-extension && node --test tests/          # 扩展 228 用例（P46 +28：f45-01 / ui-state / soak）
bash release/build-release.sh                       # dev 线门禁 → v1.1.0-beta.2（GA 与 beta.1 不触碰）
bash release/build-release.sh                       # RC 门禁：任一关键步骤失败即阻止发布
```

全部测试使用 mock：**未使用真实 API Key，未调用真实外部 LLM Provider**。
