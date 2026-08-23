# Phase 0 · 项目初始化方案（精简版）

## 目标

让 ChatGPT 网页版产出的 `<action>` 指令，通过本地桥接在**受控、可审计、需人工批准**的前提下落地为文件 / 项目操作。Phase 0 只输出方案，不写实现。

## 技术选型

| 组件 | 选型 | 理由 |
| --- | --- | --- |
| 本地服务 | Python + FastAPI + Pydantic | 异步、类型契约、生态成熟 |
| 存储 | JSON / JSONL 文件 | Phase 1 不引入数据库，降低门槛；SQLite 留给后续阶段 |
| 浏览器扩展 | Manifest V3 + 原生 JS content script | 无构建步骤即可加载，权限最小化 |
| 测试 | pytest + fastapi TestClient | 全本地、无网络依赖 |

## 路线图（Phase 1 – 6）

1. **Phase 1**：本地桥接服务 —— 8 条基础 API + 沙箱 + 审计 + 审批预留（本包实现）
2. **Phase 2**：浏览器扩展 —— `<action>` 捕获与审批面板
3. **Phase 3**：项目记忆系统（project / decisions / tasks）
4. **Phase 5**：工作流编排
5. **Phase 6**：Git / Test Runner / Command Policy / Rollback

## 关键风险与缓解

| 风险 | 缓解 |
| --- | --- |
| 路径穿越（`../../etc/passwd`） | 所有路径经 `resolve_within()` 归一化，逃逸即 422 |
| GPT 无人值守时自动改盘 | 写操作一律 `202 pending`，唯一执行路径在批准之后 |
| GPT 输出格式漂移 | 解析器只认 `<action type="..." target="...">`，其余一律忽略 |
| 审计缺失导致不可追溯 | 每个操作（含失败）追加 JSONL 审计行 |

## Phase 1 实施计划

- 8 条端点：4 读（LEVEL_0）+ 4 写（LEVEL_1 → ApprovalStore）
- 审批决策端点：approve / reject，approve 后由受控执行器落盘
- 测试覆盖：健康检查、读、写-挂起-批准-执行、拒绝不落盘、沙箱逃逸、patch、审计
