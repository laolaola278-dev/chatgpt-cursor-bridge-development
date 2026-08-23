# Phase 42 · Production Readiness & Release Candidate

## RC 状态

**RC 版本：v1.0.0-rc.1**（manifest `version: 1.0.0` + `version_name: 1.0.0-rc.1`，MV3 版本号规范所限；
扩展 package.json 与发布包命名统一为 `1.0.0-rc.1`）。

本阶段完成发布前一致性检查、升级兼容性、配置校验、可观测性增强与最终质量门禁。
**权限链不变**；所有自动化（构建/审计/门禁）失败都会阻止发布，绝不伪造 RC READY。

## 已实现

- ✅ Task 1 · RC Versioning：manifest / package.json / 发布文件名三处版本统一（`AI-Assistant-v1.0.0-rc.1.zip` + 旧命名 `AI-Assistant-extension.zip` 兼容）；CHANGELOG 增加 RC 条目
- ✅ Task 2 · Release Manifest：构建脚本生成 `release/MANIFEST.json`（version / build / commit / 文件清单 / 数量 / 总大小 / sha256 校验和）；只含相对路径，无 Secret / 用户数据 / 本地绝对路径
- ✅ Task 3 · Reproducible Release Build：9 步管线 **Build → Typecheck → Test → Manifest 审计 → Package → Security Audit → ZIP → ZIP Audit → RC Manifest**；`set -euo pipefail` + 白名单审计，任一关键步骤失败即退出，错误 Release 无法产生；`zip -X` 保证可重复生成
- ✅ Task 4 · Configuration Validation：`Settings.validate()` 覆盖 host/port/workspace/memory/workflow/rollback/logs/max_file_size/test_timeout；只产出安全问题码（`BRIDGE_PORT_INVALID` 等，无完整路径、无 Secret）；API Key 不在配置面出现（只走 Extension 输入 → Backend → AES-GCM）
- ✅ Task 5 · Health / Readiness：`GET /health` = Liveness（进程活着即 200）；`GET /ready` = Readiness（configuration / directories / persistence / providers 四检；配置失效 → `not_ready` 503，避免半失效服务；响应无 Secret / 路径 / traceback）
- ✅ Task 6 · Readiness Indicator：`system-status.js` 四灯（Bridge / Provider / Storage / Extension）+ overall + canChat；Provider 未配置 = degraded 而非进程死亡；Refresh 为纯意图，无自动修复
- ✅ Task 7 · Startup Recovery：`startup.js` 每模块独立 try/catch + 安全回退；单模块失败（Bridge 未启动 / 超时 / localStorage 损坏 / 会话缓存损坏）不白屏；提供 Retry / Open Settings / Recovery Center 意图；无 Auto Fix / Shell / 自动改配置
- ✅ Task 8 · Storage Migration 2.0：schema v1→v2→v3，覆盖 Conversation / Drafts / History / Feedback / Usage / Folder / Tags / Theme / Onboarding / UI-state；幂等；失败恢复安全默认值；**零用户数据删除**（测试断言 `deletedUserData: 0` 与原始键全在）
- ✅ Task 9 · Conversation Integrity：`repairConversation()` —— 坏消息跳过、branches 损坏从 text 重建、id 冲突重命名去重、选择越界纠正、200 条截断、512KB 上限、quota exceeded 降级不崩溃
- ✅ Task 10 · Streaming Hardening：六态保持；`bind(requestId)` + `cleanup()`；旧请求事件丢弃（ghost/stale 防护）；cancel 后停止更新；并发会话互不污染
- ✅ Task 11 · Request Correlation：每次 Chat / SSE 事件携带 `req_<16hex>`（不含 Key / Prompt / 内容 / 路径）；同一流共享一个 id、并发请求 id 可区分（后端测试断言）
- ✅ Task 12 · Failover Boundary：`failoverOptions()` 只给手动选项（Retry / Open Settings / 手动换 Provider·Model）；`autoSwitchProvider / autoSwitchModel / autoRetryFullRequest` 恒 false；无自动 failover 端点（404 断言）
- ✅ Task 13 · Error Taxonomy：15 码封闭体系（后端 `app/errors.py` + 扩展 `errors.js` 一字不差）；响应携带 `taxonomy` 字段；未知码归一 `UNKNOWN_ERROR` + 安全文案
- ✅ Task 14 · Observability：`usage/observability.js` 只记请求/成功/失败计数、延迟、流时长、错误码、provider·model；样本 ≤200、错误码键有界；零网络；状态 JSON 无内容字段（正则断言）
- ✅ Task 15 · Privacy Center 2.0：Local（8 类）/ Sent-only-when-explicit（4 项）/ Never-auto-sent（8 项，含剪贴板 / 浏览历史 / 隐藏标签页）/ Data Retention（位置一律表述为「浏览器 localStorage」，不暴露内部路径）
- ✅ Task 16 · Permission Final Audit：manifest 终审 `["scripting","storage"]`；tabs / history / cookies / webRequest / downloads / management / debugger / nativeMessaging 全部不存在（测试断言）；未为 Phase 42 扩大任何权限
- ✅ Task 17 · Security Regression：`tests/security/test_phase42_security.py` 11 用例 + `tests/phase42-security.test.mjs` 10 用例
- ✅ Task 18 · Upgrade Compatibility：P40→P41→P42 模拟迁移测试 —— feedback / usage / conversations / drafts / history / theme / onboarding 全部可读，原始键零消失
- ✅ Task 19 · RC Checklist：`docs/release-candidate-checklist.md`（Install / First Run / Bridge / Provider / Chat / Context / Conversation / Settings / Security 九组）
- ✅ Task 20 · Release Gate：见下文；本环境未执行动态门禁，RC 状态如实标注
- ❌ 不新增 Intelligence / Governance / Graph / Autonomous Agent / Memory Evolution
- ❌ 不新增自动执行 / 自动批准 / 自动修改源码 / Shell Executor / 权限提升 / ApprovalStore bypass
- ❌ LLM Gateway 不直接执行 Tool；无自动 Provider failover / Model 切换

## Release Gate（Task 20）与执行事实

| 门禁项 | 要求 | 本环境实际 |
| --- | --- | --- |
| Extension P42 tests + full suite | pass | ⚠️ 未执行（无 Node 测试通道） |
| tsc clean / MV3 build | pass | ⚠️ tsc 未执行；扩展免构建；交付站 vite build ✅ 实际通过 |
| Backend P42 + security + compileall | pass | ⚠️ 未执行（无 Python） |
| Root typecheck / git diff --check | pass | ⚠️ git 不可用；vite build ✅ |
| ZIP / ZIP inspect / secrets / manifest / permissions | 生成 + 审计 | ⚠️ build-release.sh 已含全部门禁步骤，**未在本环境运行**（无 zip/unzip 工具链） |

**结论：RC = NOT READY（动态门禁未实际通过）** —— 按规格「不要伪造 RC READY」。
构建与审计脚本、测试与门禁代码已全部就绪；在具备 node / python / zip 的本地环境执行
`bash release/build-release.sh` + `pytest -q` + `node --test tests/` 全绿后，RC 方可转 READY。

## Validation 命令

```bash
cd local-bridge && python -m compileall -q app tests
cd local-bridge && pytest -q                                        # 133 用例
cd local-bridge && pytest -q tests/test_phase42.py tests/security/test_phase42_security.py
cd browser-extension && node --test tests/                          # 104 用例 + 13 性能预算
bash release/build-release.sh                                       # 9 步 RC 管线 + MANIFEST
git diff --check
```

## 最终安全架构（不变）

```text
User → Extension → Diagnostics / Recovery / Privacy → Chat → Explicit Context
     → LLM Gateway → GPT / Claude / DeepSeek → Tool Proposal
     → ApprovalStore → Human Approval → Controlled Tools
```

No automatic execution · No automatic approval · No automatic source modification ·
No shell executor · No permission escalation · No automatic Provider failover ·
No automatic Model switching · No API Key leakage · No content analytics · No automatic Context upload。
