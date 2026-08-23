# Phase 42（清理后）vs 上游 main 分支 对比报告

**对比对象：**
- A：`access-github-repository/project/chatgpt-cursor-bridge`（Phase 42 生产 RC，已清理脚手架）
- B：`chatgpt-cursor-bridge-main/chatgpt-cursor-bridge-main`（上游 laolaola278-dev/main 分支原型，commit `a5931325`）

---

## 一、结论

**同一个仓库的两条演化路线：**

| | A：Phase 42 | B：上游 main |
|---|---|---|
| 定位 | 可发布的生产 RC | 全功能研究原型 |
| 扩展版本 | v1.0.0 (version_name 1.0.0-rc.1) | v0.2.0 |
| 前端栈 | 纯原生 JS MV3（免构建） | TypeScript + Next.js + Vite + Vitest |
| 后端栈 | FastAPI 单服务（app/ 平铺） | FastAPI + **45 个领域模块** + Drizzle/PostgreSQL |
| 运行时依赖 | **零**（扩展无 node_modules，ZIP 只含 3 文件） | package-lock 281KB，node_modules 2618 文件 |
| 源码规模 | 107 文件（JS 41 / PY 29 / 其他 docs） | 633 文件（TS 105 / PY 449） |

## 二、量化对比（排除 node_modules / __pycache__ / .pytest_cache / dist）

| 指标 | A：Phase 42 | B：上游 main |
|------|-------------|--------------|
| 源码文件总数 | **107** | 633 |
| JS/MJS | 41（5,244 行） | 2 |
| TS/TSX | 0 | 105（19,887 行） |
| Python | 29（3,322 行） | 449 |
| 顶层目录 | 6（browser-extension / local-bridge / release / docs / workspace / .github） | 9（多出 src / deployment / tests，及 10 个 TS 工程配置文件） |

## 三、上游 main 的后端模块全景（Phase 42 未采纳的部分）

上游 `local-bridge/app/` 含 45 个子模块，重点包括：

- 智能/推理类：`intelligence`(146 文件!)、`code_intelligence`、`project_intelligence`、`engineering_graph`、`knowledge_graph`、`failure_intelligence`
- 组织与治理类：`governance`(24)、`organization` / `organization_graph` / `organization_strategy`(54)、`quality`(30)、`security`、`hardening`
- 执行编排类：`execution`、`execution_dag`、`execution_loop`、`workflow`、`planning`、`task`、`simulation`、`replay`
- 记忆与上下文类：`memory`(42)、`context`(61)、`session`、`event`
- 模型路由类：`llm_gateway`(24)、`model_router`(22)、`models`、`benchmark`

另有 `src/`（Next.js 页面）、`deployment/`（Docker 等）、`drizzle.config.json`（PostgreSQL schema）、根级 TS 工程链（tsconfig / eslint / postcss / vitest）。

## 四、Phase 42 保留了什么、去掉了什么

**保留并生产化：**
- 浏览器扩展骨架（manifest 同为 MV3 + storage/scripting 最小权限，content_scripts 匹配 chatgpt.com）
- 助手核心能力（Phase 36-42 全部功能：对话/流式/搜索/组织/导出/隐私/迁移/诊断/用量）
- Bridge 核心（审批流水线、SSE 流式、图片/文件 Context、审计、健康探针、Dashboard）
- 发布工程（build-release.sh 9 步流水线 → 3 文件白名单 ZIP）

**裁剪掉：**
- Next.js Web 前端与整套 TS 构建链
- PostgreSQL/Drizzle 持久层（改为本地文件 workspace + AES-256-GCM Key 存储）
- 45 个实验性后端模块（intelligence/governance/organization… 全部未纳入 RC）
- deployment 编排

## 五、一致性确认

- 两边 manifest 权限完全一致：`storage, scripting`，无 `<all_urls>`，最小权限原则贯穿
- 扩展名称一致："ChatGPT Cursor Bridge"
- 上游 main 的 browser-extension 自带 node_modules/dist 提交在仓库里（2618 文件）；Phase 42 清理后零二进制依赖入库

## 六、最终判定

Phase 42 是从上游 main 原型中**萃取出的可发布子集**：砍掉 83% 的源码体积与全部运行时依赖，保留经过 248 项测试验证的核心安全链路（人工审批、瞬时 Key、封闭错误词表、审计留痕）。清理操作（删除外层 index.html/vite/tsconfig/package.json/src/reference 死脚手架）正确无误——那些文件属于另一条已被放弃的展示壳路线，与本 RC 无引用关系。
