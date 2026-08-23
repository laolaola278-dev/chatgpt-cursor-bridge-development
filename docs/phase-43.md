# Phase 43 · Release Candidate Stabilization & Real-World Pilot

> Stabilize the RC, validate real-world usage, eliminate remaining release-quality issues,
> and prepare the project for v1.0.0.
> 第一原则：**不为完成 Phase 43 重构已稳定的 Phase 1–42 核心架构**。本阶段全部为局部修复与验证。

## IMPLEMENTED（实际修改，均为局部修复）

| 项 | 修改 | 影响面 |
| --- | --- | --- |
| Task 1 · 审批 UI 状态同步 | 新增 `src/assistant/approval-state.js`（UI 侧状态机：pending→executing→executed/rejected/failed，generation stale 防护、在途去重、409→needsRefresh、失败安全词表）；`content-script.js` 批准/拒绝改走控制器（不再假设成功、不再回显原始错误）；`dashboard.py` 新增 `decideApproval()`（即时「执行中…」→ 真实结果，inflight 去重，冲突回查）；交付页 `decide()` per-id ref 去重 + 响应驱动状态 | **后端协议一字未改**（approve→200 executed/409；reject→200 rejected/409）；executing 为 UI 侧在途标记 |
| Task 2 · 确定性排序 | `local-usage.js` topModels 与 `observability.js` topErrors/topProviders 增加稳定 tiebreaker（count DESC，平局按名称 ASC） | 统计数据 / schema / local-only 策略 / 零网络 全部不变 |
| 发布管线同步 | `manifest.json` 注册 approval-state.js（content-script 之前）；`build-release.sh` cat 列表加入该模块 | ZIP 白名单（3 文件）/ 门禁步骤不变 |

**完全没有触碰**：ApprovalStore、streaming.py、persistence、LLM Gateway、routes 协议、errors 词表、安全架构、任何既有测试断言。

## TESTED（新增测试，覆盖 Task 13 全部主题）

| 套件 | 用例 | 覆盖 |
| --- | --- | --- |
| `tests/phase43-stabilization.test.mjs` | 18 | approve→eventually executed · backend failure→failed · reject→never executed · duplicate 不重复执行 · stale 不污染 · 多卡片并发隔离 · refresh 恢复 · 409 conflict · topModels/tiebreaker 确定性 · 流式浸泡子集 A–K（长流/短流/首字节前/首字节后/timeout/cancel/刷新/多会话/retry/continue） |
| `tests/phase43-recovery.test.mjs` | 8 | Bridge 停止/启动失败/超时 · Provider 未配置/auth · localStorage 损坏 · 会话缓存损坏 · quota · malformed response · 无自动修复 · 恢复后重发 · 迁移兼容 |
| `tests/phase43-security.test.mjs` | 10 | Secret 词表扫描 · 终态不可改写 · requestId 形状 · Privacy 边界 · 零内容采集 · User Mode 表面 · 词表封闭 · 发布完整性 · dashboard 无敏感词 · content-script 链路审计 |
| `tests/test_phase43_stabilization.py` | 11 | 审批恰好一次（审计 executed 仅 1 条）· 拒绝永不执行 · 执行失败受控 · 并发隔离 · 浸泡 A–F/K 确定性场景 · cancel 即停 · 本地性能预算 |
| `tests/test_phase43_recovery.py` | 7 | **Bridge 重启状态持久**（新实例同 workspace：已批准文件仍可读、pending 审批保留、重启后批准链路正常）· Provider 未配置不判死 · workspace 消失 → not_ready · malformed 不崩溃 · 参数滥用受控 · auth 失败安全追踪 · 无自动配置修改 |
| `tests/security/test_phase43_security.py` | 9 | 审批不回显文件内容 · dashboard 无敏感词 · 路由表面未变且最小 · 错误表面零泄露 · requestId 安全 · health/audit 清洁 · memory 不被触碰 · 发布门禁完整 · manifest 无扩权 |

## NOT EXECUTED（本打包环境无对应通道，按规格如实记录）

| 项 | 原因 |
| --- | --- |
| `pytest -q`（后端 160 用例）/ `node --test tests/`（扩展 140 用例 + 13 性能预算） | 环境无 Python / Node 测试通道 |
| 真实长时间 Streaming 浸泡（小时级）、真实 Bridge 进程停启 | 无长时运行与进程管理能力；已用确定性状态机子集 + 新实例模拟覆盖决策路径 |
| **Chrome 真机 E2E（Phase 43 轮次）** | 环境无浏览器。**注：Phase 42 轮次 Chrome 真机 E2E 已通过（试点记录）** |
| **Edge 验证** | NOT EXECUTED —— 从未在任一轮次执行 |
| `bash release/build-release.sh` 实跑（ZIP / MANIFEST 产物） | 无 zip/unzip 工具链；门禁脚本完整 |
| `tsc --noEmit` / `python -m compileall` / `git diff --check` | 无对应工具 / 非 git 环境 |
| 真实浏览器 memory profiler（Task 7 人工项） | 无浏览器；性能以本地预算测试表达，不伪造数字 |

## KNOWN LIMITATION

1. RC 动态门禁（测试 / 构建 / 真机）仍待本地环境执行 —— Release Gate 据此判 **NOT READY**（不降低标准换取 READY）
2. `approval-state.js` 的 executing 是 UI 侧状态，后端协议无独立 approved 态（approve 成功原子返回 executed）——按规格「不强行改协议」执行
3. 交付页控制台在 409 冲突后的刷新窗口内可能短暂保留 failed 标记（即时反馈层局限，真相由随后的 refresh 纠正）

## Release Gate（Task 11）

12 项条件中，1–9 依赖本地动态执行（本环境未跑），10–11 已 IMPLEMENTED + 测试已写未跑，12 无新增 blocker 代码。
**结论：RC = NOT READY（等待本地执行）**；本地全绿即可转 READY FOR v1.0.0。

## 验证命令

```bash
cd local-bridge && python -m compileall -q app tests
cd local-bridge && pytest -q                                   # 160 用例
cd local-bridge && pytest -q tests/test_phase43_stabilization.py tests/test_phase43_recovery.py tests/security/test_phase43_security.py
cd browser-extension && node --test tests/                     # 140 用例 + 13 性能预算
bash release/build-release.sh                                  # 9 步 RC 门禁
git diff --check
```
