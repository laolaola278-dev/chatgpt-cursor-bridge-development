# Phase 46 · Beta Stabilization, Edge Validation & UX Integration

> 基线：**v1.1.0 Beta READY**（Phase 45 动态门禁用户环境全绿 · Chrome E2E 通过）。
> v1.0.0 GA 永久冻结。本阶段只做 Beta 稳定化，不新增功能扩张，不重构 Phase 1–45 核心。

## IMPLEMENTED

### Task 1 · F-45-01 toggleFavorite 命名冲突（已修复）

- **冲突实质**：`prompt-library.js` 与 `model-registry.js` 都以 `Object.assign(globalThis.CCB, api)` 平铺导出 `toggleFavorite`；manifest 加载顺序下 model-registry 后载 → **静默覆盖** prompt-library 的 API
- **修复方案**（不删除任何 API、不破坏调用方）：
  - `prompt-library.js`：主名 `togglePromptFavorite`；平铺 `CCB.toggleFavorite` 为其兼容别名（平铺层合法所有者）；新增命名空间 `CCB.promptLibrary`（含新旧两名）
  - `model-registry.js`：唯一名 `toggleModelFavorite`；**平铺层不再写 toggleFavorite**（消除覆盖源）；命名空间 `CCB.modelRegistry.toggleFavorite` 保留旧名；模块级 `models.toggleFavorite` 兼容别名保留（直接 require 的调用方不受影响）
  - 加载顺序无关：平铺所有权恒定属于 prompt-library（测试以函数身份断言）
- **验证**：`tests/phase46-f45-01.test.mjs` 7 用例（同时加载 / 行为归属 / 命名空间 / legacy 兼容 / 顺序无关 / 交替使用互不干扰）

### Task 2 · Beta UI Integration（`src/assistant/beta-panel.js`，新模块 · 自挂载）

不改 content-script.js；Ctrl+Shift+B 或悬浮按钮打开。八个接线区全部接真实模块与 localStorage：
Workspace（Pin/Archive/Rename/批量 Confirm? 二次确认/Undo）· Advanced Search（AND/"精确"/code/高亮/Locate）·
Prompt Library（Fill 只填充 ChatGPT composer，绝不发送）· Models（能力徽标 + 手动 Select Model）·
Context Chips（Attach/Remove/Retry 均手动）· Export（Text/HTML/Print/JSON 脱敏下载）·
Usage Dashboard（四时间窗）· aria-live 状态区（role=status + aria-live=polite）。
按钮标签集封闭（`ALLOWED_LABELS`），**无任何 "Auto *" 标签**（测试强制）。
DOM 构建失败被捕获，绝不影响审批主链路。

### Task 3 · UI State Safety（approval-state.js 三处加固）

1. **去重按视图代区分**：同代在途 → `duplicate-in-flight`；刷新（generation 推进）后旧在途卡片允许重新决策
2. **卡片表有界（MAX_CARDS=200）**：仅回收 executed/rejected 终态；failed（可重试）与 executing（在途）永不回收 —— 长会话无状态泄漏，刷新恢复语义不变
3. **settle stale 守卫契约修正**（按 HARD RULE 8 先证明契约再修正并记录）：原守卫仅校验「传入 generation == 卡片 generation」，无法满足 P43 既有测试「markViewChanged 后旧在途结果作废」与 P46「新决策替换后旧 generation 作废」两个编码契约。修正为三重条件任一成立即 stale：① 传入 generation ≠ 卡片 generation（卡片已被新一轮决策替换）② 卡片 generation ≠ 当前视图代（视图已切换/刷新）③ 卡片非 executing（已被其他流落定）。正常单次决策流（begin 后立即 settle、无视图切换）行为不变；P43 全部既有断言兼容
- 验证：`tests/phase46-ui-state.test.mjs` 10 用例（stale generation / stale view / duplicate / 409 reconciliation / refresh 恢复 / 多卡片并发 / 多会话隔离 / reload 模拟 / 有界性 / 快照只读）

### Task 5 · Long-Running Stability（确定性 soak）

`tests/phase46-soak.test.mjs` 11 用例（标记 DETERMINISTIC，非浏览器 profiler）：
A 100×Chat lifecycle（requestId 唯一 · 终态无残留）· B 100×会话切换（stale 全隔离）·
C 100×搜索（上限 500 · 零写入）· D 250×审批（卡片表 ≤200 · 终态去重）·
E 100×Context attach/remove/expire（集合有界 · TTL 判定 · 过期不自动处理）·
F 100×Prompt fill（autoSend 恒 false · 库/最近使用有界）· G 多会话并发（跨会话 token 零污染）·
localStorage 规模记账（100 会话 · 键数精确 · 单键 ≤512KB）· listener 记账（100×mount/unmount 归零）·
按钮标签封闭 · 播报器有界。

### Task 4 · Edge 验证准备

`docs/edge-validation-checklist.md`：15 项最小覆盖 + 执行信息字段（Edge 版本 / OS / 扩展版本 / 时间戳）。
**EDGE = NOT EXECUTED**（本环境无浏览器；严禁以 Chrome 结果替代）。

### Task 10 · Release 管线推进至 beta.2

`build-release.sh`：`DEV_VERSION=1.1.0-beta.2`；产物 `AI-Assistant-v1.1.0-beta.2.zip` +
`MANIFEST-1.1.0-beta.2.json`（仅在 Beta 2 Gate 全过后生成）；rm 只清理本次目标，
**beta.1 与 GA 产物均不被覆盖**；白名单 / secret 扫描 / 权限审计门禁不变；打包列表纳入 beta-panel.js。
版本常量维护（冻结例外程序）：P44/P45 共 4 处 `DEV_VERSION` 断言同步至 beta.2（一致性不变量不变）。

## NOT EXECUTED（本打包环境）

`pytest -q`（196 items）· `node --test tests/`（228 用例）· `compileall` · `build-release.sh`（beta.2 产物）·
`git diff --check` · Chrome E2E · Edge E2E —— 环境无对应通道；动态门禁全部未执行 →
**Release Gate：DEVELOPMENT / NOT READY**（Task 11 第 1–10、13–15 项未验证；第 11 项 GA 未触碰 ✅、第 12 项无代码 blocker ✅）。

## SECURITY（静态 ✅ / 动态待执行）

F-45-01 修复不引入任何新数据流；beta-panel 只读本地键（`conversationKeys` 仅匹配 `ccb_chat_conversation_v1_` 前缀）；
Fill 只写 ChatGPT composer 文本域、绝不触发发送；导出走既有脱敏 + assertClean；
Secret / sk- / PEM / Authorization / 绝对路径 / traceback 复扫由 P44/P45 安全套件覆盖（动态待跑）。

## 验证命令

```bash
cd local-bridge && python -m compileall -q app tests && pytest -q        # 196 items
cd browser-extension && node --test tests/                               # 228 用例
bash release/build-release.sh                                            # beta.2 门禁
git diff --check
# + Chrome E2E（20 步）· Edge 按 docs/edge-validation-checklist.md 15 项
```
