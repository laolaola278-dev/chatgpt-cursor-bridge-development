# Changelog

## v1.1.0-beta.2（dev 线推进中 · 门禁未过，产物未生成）

Phase 46 Beta 稳定化：修复 F-45-01（prompt-library 与 model-registry 的 toggleFavorite
静默覆盖 → 命名空间 + 唯一名，兼容别名保留，加载顺序无关）；新增 beta-panel 八区 UI 接线
（Workspace / Search / Prompt Library / Models / Context / Export / Usage / aria-live，
按钮无 "Auto *"）；approval-state 加固（去重按视图代区分 · 卡片表 ≤200 有界 · failed 保留）；
确定性 soak 套件（100×生命周期 · listener 归零 · 有界集合）；发布管线推进至
DEV_VERSION=1.1.0-beta.2（beta.1 与 v1.0.0 GA 产物均不覆盖）。后端零改动。

## v1.1.0-dev — Product Evolution（Phase 45 · dev 线，GA 基线 v1.0.0 冻结不可覆盖）

9 个新扩展模块（后端零改动）：Conversation Workspace（最近使用 / Pin / Archive≠Delete /
批量二次确认 + undo）· Advanced Search（code block / tags / folder / 精确短语 / 日期区间，local only）·
Composer undo/redo + 草稿冲突防护 + 仅在未批准附件时发送确认 · Prompt Library（点击只填充，
autoSend 恒 false）· Model 能力面板（VISION_NOT_SUPPORTED 明确拒绝，绝无自动切换）·
Context chips（[Web]/[File]/[Image] + TTL 过期 + inspect 无内容）· Plain Text 与 Print-friendly
HTML 导出（脱敏 + 自检闸）· aria-live / focus trap / Streaming 六态播报 · Usage Dashboard
（四时间窗，严格只读）。发布管线 dev 线化：GA FREEZE 声明 + `DEV_VERSION=1.1.0-beta.1`，
脚本绝不触碰 v1.0.0 GA 产物。

## v1.0.0 — GA（General Availability · 冻结基线）

GA 门禁全绿（用户环境实际执行）：Backend 178/178 · Extension 167/167 · compileall PASS ·
Release Pipeline 9/9 · ZIP audit PASS · Chrome 真机 E2E PASS。
产物：`release/AI-Assistant-v1.0.0.zip` + `release/MANIFEST.json` —— **已冻结，禁止覆盖**。

## v1.0.0-rc.1 — Launch Hardening（Phase 44，RC 版本号不变）

发布前最终打磨（核心架构零改动）：先行全树审计（Secret 0 命中、网络原语仅 background.js、
版本三处一致）；修正历史报告失真的测试计数为实测值（后端 176 / 扩展 154+13）；
新增发布审计测试三套 —— 版本一致性、manifest↔打包脚本一致性、API 表面冻结（26 路径）、
后端↔扩展错误词表逐条一致、源码树 Secret/路径复扫、本地模块零网络、数据完整性全类目、
样本封顶仍有效。GA 转正（version_name 去掉 rc 后缀）须等本地动态门禁全绿后执行。

## v1.0.0-rc.1 — Stabilization（Phase 43，RC 版本号不变）

RC 稳定化（核心架构零重构）：修复 Phase 42 已知问题 ——
① 审批卡片点击批准后状态即时同步：新增 UI 侧状态机（pending → executing → executed /
rejected / failed），以**真实后端响应**为准，duplicate 去重、stale 事件防护、409 冲突回查、
失败安全词表；Web Preview 与注入卡片同步接线，后端协议一字未改。
② Usage topModels（及 Observability topErrors/topProviders）增加确定性 tiebreaker
（count DESC，平局按名称 ASC），多次运行结果完全一致。
新增恢复 / 浸泡 / 安全验证测试 27（后端）+ 36（扩展）；发布管线纳入新模块，门禁不变。

## v1.0.0-rc.1 — Release Candidate（Phase 42）

生产准备与发布候选：配置校验（安全问题码，无路径/Secret 泄露）、`GET /ready` 就绪探针
（Liveness/Readiness 分离）、requestId 请求关联（防 ghost/stale stream）、15 码用户错误分类、
本地 Observability（计数与时长样本，零内容零网络）、Storage Migration v3（v1→v2→v3 幂等，
零用户数据删除）、会话完整性修复（坏消息/坏分支/id 冲突/quota）、Provider Failover 边界
（只手动，绝无自动切换）、Privacy Center 2.0（三分区 + Data Retention）、权限终审
（storage + scripting，无高风险权限）。可复现 RC 发布管线：9 步 Build → Typecheck → Test →
审计 → Package → ZIP Audit → MANIFEST → RC，任一失败阻止发布；产物
`AI-Assistant-v1.0.0-rc.1.zip` + `MANIFEST.json`（sha256 校验）。

## v1.0.0 — Open Beta（Phase 40）

首个公开 Beta：Release Package 2.0、Welcome / Setup Checklist、本地 Bug Report、
Diagnostics、本地使用统计、无障碍基线、Chrome/Edge 114+ 兼容矩阵、本地性能预算、
最终安全审计。Human-in-the-loop 权限链（Proposal → ApprovalStore → Human Approval →
Controlled Tools）保持不变。

## Phase 39 — AI Assistant v1.4

Chat 搜索与导航（`<mark>` 注入安全高亮）、Folders / Tags（本地，删 Folder 不删会话）、
Markdown / 自包含 HTML / JSON 导出与只读 Share Preview、代码块 Copy/Download/行号/8 语言识别、
Command Palette（Ctrl+K 可配置）、Light/Dark/System 主题、Storage Management（二次确认，
只删 `ccb_*` 键）。后端零改动。

## Phase 38 — AI Assistant v1.3

本地会话持久化（≤200 条 / ≤512KB / Secret 不落盘）、Streaming 中断恢复
（interrupted / failed / cancelled）、SSE 重连策略（首字节前 ≤1 次自动重连；
token 开始后禁止自动重发）、idle 30s / total 120s 超时、封闭错误词表、
SSE 端点 `/assistant/chat/stream`、Web Preview `/dashboard`、`/audit/tail`。

## Phase 37 — AI Assistant v1.2

Conversation Branch（a…z, aa, ab…）、Continue / Quote、Smart Composer
（历史 / 草稿 / token 估算 / 附件 chips）、多文件 Temporary Context（每文件独立审批）、
快捷键 Enter / Shift+Enter / Ctrl+Enter / Escape。

## Phase 36 — AI Assistant v1.1

临时图片 Context（魔数白名单 · TTL · 项目隔离 · 删除即失效）、Vision mock Gateway
（OpenAI image_url / Anthropic base64 / DeepSeek 受控拒绝不自动切换）、6 个 Prompt Presets。

## Phase 1 MVP — 基座

8 条桥接 API、workspace 沙箱、JSONL 审计、ApprovalStore（写操作永远 202 pending）。
