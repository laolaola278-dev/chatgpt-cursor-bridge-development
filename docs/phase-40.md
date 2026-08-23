# Phase 40 · Open Beta & Real User Validation

## 状态

Phase 40 把 AI Assistant 推进到 Open Beta：Release Package 2.0、Welcome / Setup Checklist、
本地 Bug Report、Diagnostics、本地使用统计、无障碍基线、Chrome/Edge 114+ 兼容矩阵、
本地性能预算、最终安全审计。**权限链（Proposal → ApprovalStore → Human Approval →
Controlled Tools）一字未动。**

- ✅ Task 1 · Release Package 2.0：`release/build-release.sh` 8 步构建（Clean → node --check → Manifest 审计 → 必需文件 → 安全审计 → ZIP → ZIP 白名单审计 → Inspect），产物 `AI-Assistant-v1.0.zip` / `AI-Assistant-extension.zip` 可重复生成；ZIP 只含 manifest.json + content/content.js + background/service-worker.js；排除 .env / 密钥 / SQLite / 测试 / TS 源码 / sourcemap / workspace / 开发配置；配套 INSTALL.md / CONFIG.md / CHANGELOG.md / USER_GUIDE.md
- ✅ Task 2 · First Run：Welcome to AI Assistant 三步（Connect provider → Choose GPT/Claude/DeepSeek → Start chatting）+ 四项 Setup Checklist（Extension / Bridge / Provider / Test），状态 pending / connected / error；Continue / Skip / Setup later；持久化白名单只存 {status, step, checklist, settledAt} —— API Key **结构上**无法落盘；Bridge 探测用 /health，Provider 用现有 providers API
- ✅ Task 3 · Feedback：Settings → Report a Bug；表单 Description / Repro / Page / Version；自动字段严格限于 Browser version / Extension version / Last error code；仅 localStorage，可查可删；**无 /feedback 网络路由**（后端测试断言 404）
- ✅ Task 4 · Diagnostics：只读视图（Bridge status/version/lastCheck · Provider configured/lastTest · Extension version/build/storage）；scrub 掉 sk- / api_key / Authorization / secret / 路径 / traceback；数据源 GET /health + providers 状态
- ✅ Task 5 · Local Usage：`src/usage/local-usage.js`（规格路径为 .ts；当前扩展免构建原生 JS，以同 API 的 .js 实现，见下文偏差说明）；只记 message/conversation/model/context 计数 + ≤200 条 duration + daily buckets；事件：Message completed · Web/File/Image Context used；API 签名里没有"内容"的位置；无网络
- ✅ Task 6 · Accessibility：全部注入按钮显式 `type="button"` + aria-label；region/select 属性助手；`:focus-visible` 焦点样式；`auditControls()` 自检（缺 type 按钮 / 缺 label select）；不拦截键盘事件，Chat UX 与快捷键不受影响
- ✅ Task 7 · Browser Compatibility：`docs/browser-support.md` 覆盖矩阵；Chrome/Edge 114+（manifest.minimum_chrome_version=114）；权限保持最小 `storage + scripting`，不为兼容性扩大
- ✅ Task 8 · Performance：扩展 7 项本地预算（1000 消息搜索 / 100 会话定位 / 60KB Markdown / 500 行代码块 / 10 缩略图 / 2000 次 usage / 200 消息持久化）；后端 3 项（health p50 / 200 次状态查询 / 100 轮 upload+reject + 未配置 Provider 的 400 延迟）。**仅为本地预算，不宣称生产 Provider 并发容量**
- ✅ Task 9 · Final Security Audit：见下文审计表；按 API 表面审计而非全局字符串搜索（不误伤 Phase 8 审批门控代码）；本实现中不存在 /execution/.../execute 路径，受控执行唯一入口仍是 /approvals/{id}/approve
- ✅ Task 10/11 · 测试与文档：后端 `tests/test_phase40.py` 15 用例 + 扩展 `phase40.test.mjs` 11 用例 + `phase40-perf.test.mjs` 7 用例；新增本文档 + user-guide.md + privacy.md + browser-support.md + release 四件套
- ❌ 不新增 Intelligence / Governance / Graph / Autonomous Agent
- ❌ 不新增自动执行 / 自动批准 / 自动修改源码 / Shell Executor / 权限提升
- ❌ LLM Gateway 不直接执行 Tool（tool_proposals 恒为空数组，执行仍走 ApprovalStore）
- ❌ 不自动发送网页 Context / 不自动上传文件图片 / 不自动分析图片
- ❌ API Key 不出现在 Extension storage / 日志 / URL / 响应 / 异常（白名单 + scrub + 测试断言）
- ❌ 不调用真实外部 LLM Provider 做默认测试；不伪造测试结果（未执行项如实标注）

## 偏差说明

1. `src/usage/local-usage.ts` → 实现为 `src/usage/local-usage.js`：当前扩展是免构建原生 JS 架构（MV3 直接加载、发布 ZIP 只含运行时 JS、Phase 33 属性），引入单个 TS 文件会强制整包引入构建链。API 完全一致，若后续引入 TS 构建可原样迁回。
2. Provider "Configured / Not configured"：本实现的 Gateway 是无凭据本地 mock（Phase 31 规则），Diagnostics 的 configured 字段由调用方按部署注入；未配置 Provider 的受控语义以 `provider_not_configured`（HTTP 400，Phase 34 词表）为准，本阶段已接入 Gateway 与 SSE 前置校验。

## 最终安全审计表（Task 9）

| 审计项 | 结论 | 证据 |
| --- | --- | --- |
| ZIP 无 Secret / .env / sourcemap / 测试 / db | 构建脚本第 5/7 步强制审计，命中即退出码非 0 | release/build-release.sh |
| Manifest MV3 正确 · 权限最小 | `["scripting","storage"]`，无 `<all_urls>`，114+ | test_phase40.py + phase40.test.mjs |
| API Key 不进 storage / 日志 / 响应 / 异常 | 首启白名单持久化 + scrub + 后端响应/审计断言 | 三侧测试 |
| Provider status 不泄露 Secret | 响应文本断言无 sk- / authorization / secret | test_phase40.py |
| Chat 不自动上传 · Context 不自动发送/上传/分析 | 模块无网络原语（fetch/XHR/beacon 文件级断言） | test_phase40.py + phase40.test.mjs |
| Usage / Feedback 不联网 · 不记内容 | 同上 + API 签名无内容参数 + 后端无 /feedback /usage 路由（404 断言） | 双侧 |
| User Mode 无 Execute / Approve / Run / Apply / Auto-Fix | 按 API 表面清单审计（USER_MODE_FORBIDDEN），非全局字符串搜索 | phase40.test.mjs |
| 受控执行路径 | 唯一写盘入口 /approvals/{id}/approve；/execute /shell /run /apply 全部 404 | test_phase40.py |
| 无 Shell / 无自动 source modification / 无权限提升 / 无 ApprovalStore bypass / 无 Memory auto-write | 写操作全 202 pending；workspace 外临时 Context 不进 memory | 全量既有套件 |

## Task 10 · Validation 命令

```bash
# Extension
cd browser-extension && node --test tests/                 # 6+9+17+26+11 = 69 用例（另有 7 项性能预算）
cd browser-extension && node --test tests/phase40-perf.test.mjs   # 7 项本地性能预算

# Backend
cd local-bridge && python -m compileall -q app tests
cd local-bridge && pytest -q                               # 77 + 15 = 92 用例
cd local-bridge && pytest -q tests/test_phase40.py         # Phase 40 专项
cd local-bridge && pytest -q tests/test_phase36.py tests/test_phase37.py tests/test_phase38.py  # 定向回归

# Release
bash release/build-release.sh                              # 8 步构建 + ZIP 审计

# Repository
git diff --check
```

执行结果见交付页 Completion Report；打包环境无 Python/Node shell/zip 工具链，
上述命令**未在本环境执行**，一律如实标注，不伪报通过。

## 最终安全架构（不变）

```text
User → Welcome / Checklist → Settings / Provider → Chat
     → Web / File / Image Context（显式）→ LLM Gateway → GPT / Claude / DeepSeek
     → Tool Proposal → ApprovalStore → Human Approval → Controlled Tools
```
