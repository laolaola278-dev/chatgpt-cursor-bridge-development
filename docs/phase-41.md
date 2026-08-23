# Phase 41 · Open Beta Feedback Loop & Production Hardening

## 状态

Phase 41 是正式生产发布前最后一轮 Hardening：反馈闭环、故障恢复、Provider 健康、
Streaming 可靠性 2.0、性能 Hardening、隐私中心与数据迁移安全。
**本阶段只做 Product Hardening / Reliability / Feedback / Diagnostics** ——
权限链（… → Tool Proposal → ApprovalStore → Human Approval → Controlled Tools）不变。

- ✅ Task 1 · Feedback 2.0：History / Detail / Delete / Export JSON；模型含 id / type（Bug / UX Issue / Feature Request / Other）/ status / description / reproductionSteps / currentPage / browserVersion / extensionVersion / lastErrorCode / createdAt；自动收集仍严格限白名单三件套；导出字段白名单 + 值脱敏；Phase 40 旧条目自动迁移（repro→reproductionSteps 等），单条坏数据丢弃不拖垮列表
- ✅ Task 2 · Privacy Preview：提交前明确列出「将包含 / 不会包含」，Submit / Cancel 由 UI 显式触发；预览本身零写入、零发送
- ✅ Task 3 · Recovery Center：Check Bridge / Check Provider / Reconnect（非破坏，探测结果注入式，模块零网络）+ 四个破坏性动作（clear-transient / reset-ui / reset-onboarding / clear-cache），每个都有**精确作用域正则白名单 + 二次确认**；会话 / 反馈 / Backend 数据 / Provider Key / Workspace / Memory 结构上不可触碰；记录 lastAction / lastResult / history；无 Auto Fix / Execute / Shell / Repair / Apply patch
- ✅ Task 4 · Provider Health Tracker：`app/llm_health.py`（规格路径 `local-bridge/llm_gateway/health.py`；按本仓库 `app.*` 包结构落位，见偏差说明），记录 provider / model / status / lastSuccessAt / lastFailureAt / consecutiveFailures / latencyMs / lastErrorCode / checkedAt；状态 healthy →（1–2 次失败）degraded →（≥3 次）unavailable，未配置 → not_configured；成功即恢复；错误码封闭词表归一，原始错误永不外泄；只记录元数据，绝不记录内容
- ✅ Task 5 · Provider Health UI：`GET /providers/health`（字段封闭）；Diagnostics 视图模型增加 providerHealth（封闭字段映射）+ Streaming metadata（lastStatus / lastErrorCode / lastDurationMs）+ Bridge latency；Web Preview 控制台同步展示健康面板
- ✅ Task 6 · Streaming Reliability 2.0：六态状态机 connecting / receiving / completed / interrupted / cancelled / failed + 用户文案 Connecting... / Receiving... / Completed / Streaming interrupted. / Generation stopped / 安全错误文案；Connecting 阶段允许 Stop；Interrupted 保留 token 等待手动 Retry/Continue；Failed 保留用户输入允许 Retry；严禁 token 开始后自动重发 / 自动切换 Provider / 自动切换 Model
- ✅ Task 7 · Streaming Recovery（Phase 38 策略延续 + 状态归类）：首字节前失败退避 400→800、至多一次自动重连；收到 TOKEN/TOOL_CALL/FINISH 后禁止自动重请求；无事件结束 → stream_incomplete；idle>30s / total>120s → stream_timeout；全部映射为安全提示
- ✅ Task 8 · Error Recovery UX：401→Invalid API key. / 429→Rate limit reached. / 5xx→Provider unavailable. / Network→Backend unreachable. / 中断→Streaming interrupted. / 超时→Streaming timed out. / 取消→Generation stopped.；永不展示 stack trace / 路径 / 原始响应 / 密钥
- ✅ Task 9 · Performance Hardening：扩展 6 项（1000 消息导出 / 5000 消息大历史搜索 / Folder·Tag 过滤 200 轮 / 1000 消息导航 / 1000 次 streaming 更新 / 120KB Markdown）+ 后端 2 项（health 更新+查询 / 失败流路径）；**本地预算，不是生产容量承诺**
- ✅ Task 10 · Privacy Center：Local Data 六类（Conversations / Prompt history / Drafts / Feedback / Usage / Attachments）用量展示；Network Data 五项（全部显式触发）；Never Collected 七项承诺；三个 Clear（feedback / usage / cache）均明确范围 + 二次确认 + 只动 `ccb_` 键
- ✅ Task 11 · Diagnostics Enhancement：Bridge（status/version/lastCheck/latency）· Provider（configured/health/lastTest/lastSuccess/lastFailure）· Streaming（last status/error/duration）· Extension（version/build/storage）—— 全部 metadata，零内容
- ✅ Task 12 · Security Audit：`tests/security/test_phase41_security.py` 10 用例（health 泄露面 / 错误码词表 / 重试边界 / 无重复请求 / API Key 全表面排除 / 无执行表面 / ApprovalStore 唯一写路径 / 未批准 Context 阻断 / 无反馈网络路由 / 导出构造性安全）+ 扩展 12 用例
- ✅ Task 13 · Data Migration：schema 版本化（`ccb_schema_v1` → v2）；老数据兼容读取 + 字段补全；坏结构安全恢复默认值；**坏会话键保留原样不删除**（`deletedUserData: 0` 硬保证）；迁移幂等
- ✅ Task 14 · Documentation：本文档 + `docs/troubleshooting.md` + README 更新 + release 文档延续
- ❌ 不新增 Intelligence / Governance / Graph / Autonomous Agent / Memory Evolution
- ❌ 不新增自动执行 / 自动批准 / 自动修改源码 / Shell Executor / 权限提升 / ApprovalStore bypass
- ❌ LLM Gateway 不直接执行 Tool（tool_proposals 恒为空数组）
- ❌ 不调用真实外部 LLM Provider；不伪造测试结果（未执行项如实标注，Backend full suite not confirmed）

## 偏差说明

1. `local-bridge/llm_gateway/health.py` → 实现为 `local-bridge/app/llm_health.py`：本仓库后端统一在 `app.*` 包内（`app/llm_gateway.py` 为模块而非包），顶层另建 `llm_gateway/` 包会破坏既有导入结构。API 与字段完全按规格实现。
2. Provider "Configured" 语义：本地 mock 无凭据即可用（Phase 31 规则）；`not_configured` 状态由 `provider_not_configured`（HTTP 400）驱动，对应规格中的未配置路径。

## Task 15 · Validation 命令

```bash
# Extension
cd browser-extension && node --test tests/                     # 69 + 12 = 81 用例
cd browser-extension && node --test tests/phase41-perf.test.mjs  # 6 项本地性能预算

# Backend
cd local-bridge && python -m compileall -q app tests
cd local-bridge && pytest -q                                   # 92 + 20 = 112 用例
cd local-bridge && pytest -q tests/test_phase41.py             # Phase 41 功能（10）
cd local-bridge && pytest -q tests/security/test_phase41_security.py          # Phase 41 安全（10）
cd local-bridge && pytest -q tests/test_phase36.py tests/test_phase37.py tests/test_phase38.py tests/test_phase40.py  # Phase 31–40 定向回归

# Release / Repo
bash release/build-release.sh
git diff --check
```

**实际执行情况**：打包环境只能运行 `npm run build`（交付站构建，✅ 通过）。
上述 pytest / node --test / compileall / build-release.sh / git 均**未在本环境执行** ——
按规格要求明确记录：**Backend full suite not confirmed**；专项测试已编写并完成断言推演，
本地执行命令如上，出现失败按实际输出修复。

## 最终安全架构（不变）

```text
User → Extension → Feedback / Recovery / Diagnostics（本地）→ Chat
     → Optional Context（显式）→ LLM Gateway → GPT / Claude / DeepSeek
     → Tool Proposal → ApprovalStore → Human Approval → Controlled Tools
```

No automatic execution · No automatic approval · No automatic source modification ·
No shell executor · No permission escalation · No API Key leakage · No feedback upload ·
No analytics content collection · No automatic Web/File/Image Context。
