# Phase 45 · v1.1.0 Product Evolution & User Experience Expansion

> 基线：**v1.0.0 GA（冻结，不可破坏）**。本阶段只做产品进化，全部通过**新增模块**完成；
> 后端代码**零改动**（冻结证明即 `tests/test_phase45_freeze.py`）。

## 版本线

| 线 | 版本 | 状态 |
| --- | --- | --- |
| GA 基线 | v1.0.0（manifest 曾为 1.0.0/1.0.0-rc.1） | 冻结；产物 `release/AI-Assistant-v1.0.0.zip` + MANIFEST 不可覆盖 |
| Dev 线 | manifest `1.1.0` / `version_name: 1.1.0-dev`；package `1.1.0-dev`；发布脚本 `DEV_VERSION=1.1.0-beta.1` | 开发中；beta 产物仅在 Release Gate 实际通过后生成 |

## IMPLEMENTED（9 个新模块，纯新增 · 既有模块零行为改动）

| 模块 | Task | 能力与不变量 |
| --- | --- | --- |
| `assistant/conversation-workspace.js` | T1 | 最近使用排序 / Pin / Archive（**≠ Delete，模块无删除能力**）/ Rename / 批量 archive·unarchive·move·tag；批量必须 `confirm: true`，返回 undo 记录可回滚；Backend 存储不动 |
| `assistant/advanced-search.js` | T2 | title/user/assistant/**code block**/tags/folder 范围 + model + 日期区间；多关键词 AND + "精确短语" + 大小写不敏感 + `<mark>` 高亮（注入安全）+ 上下文摘要；结果上限 500；**local only：源码无 setItem、不联网、查询不进 analytics** |
| `assistant/composer-undo.js` | T3 | undo/redo 栈（上限 50、相邻去重、新输入清 redo 分支）/ 清空意图 / **草稿冲突防护（绝不自动覆盖）** / 发送确认仅在存在未批准附件时 / 附件重排移除；**既有快捷键语义一字未改** |
| `assistant/prompt-library.js` | T4 | CRUD / Duplicate / Search / Tags 归一化 / Favorite / Recently used（≤20）；容量 ≤100；`fillIntent` 的 `autoSend` 恒 false；损坏安全恢复 |
| `assistant/model-registry.js` | T5 | Provider/Model 列表 + 能力矩阵（vision/streaming/context）+ Favorite + Recently used（≤10）；能力不足返回 `VISION_NOT_SUPPORTED` + 手动建议，`autoSwitch` 恒 false；**表面无任何 failover/switch 函数** |
| `assistant/context-chips.js` | T6 | [Web]/[File]/[Image] 统一 chips：name/type/size/status/expiration（TTL 30m）/ reorder / remove / inspect（`contentIncluded: false`）/ retry-upload 意图（manual）/ expired 建议（`autoAction: null`）；安全链路 Upload→Approval→Explicit Attach→Request 不变 |
| `assistant/export-formats.js` | T7 | 新增 **Plain Text** 与 **Print-friendly HTML**（自包含、@media print、无脚本无远程资源）；导出前脱敏（Secret/Authorization/路径/localStorage 键）；`assertClean` 产物自检闸 |
| `assistant/a11y-live.js` | T9 | aria-live 状态区属性；**Streaming 六态对辅助技术的完整播报文案**；dialog focus-trap Tab 环绕逻辑（纯函数）；loading/empty/error 三态文案；不接管任何键盘语义 |
| `usage/usage-dashboard.js` | T8 | Today/7d/30d/All 聚合：messages/conversations/context/avg response/top models（确定性排序）/daily activity（≤31 天视图）；**严格只读（源码无 setItem/removeItem，测试按源码断言）** |

## 测试（实测计数，grep 逐文件统计）

- 后端：**196 pytest items**（194 defs + 1 个 parametrize×3 展开；Phase 45 新增 18：freeze 8 + security 10）
- 扩展：**200 用例**（187 功能 + 13 性能预算；Phase 45 新增 33：product 17 + perf 7 + security 9）
- 性能基线（T10）：1,000 会话 × 10,000 消息搜索 / 500 结果上限 / 100 tags·folders·presets / 20 附件 —— 预算宽松可复跑，**不描述为生产容量**；真实浏览器 render/memory profiler 为人工项

## 必要的版本常量维护（按冻结例外程序说明）

GA 完成后版本状态由规格强制变更，以下 4 处测试的**版本期望值**已更新（一致性不变量与权限断言保持原样，未弱化任何安全/行为断言）：
`test_phase42_security.py`（2 行）· `test_phase44_launch.py`（2 个测试）· `phase44-launch.test.mjs`（1 个测试）。
影响范围：仅版本字面量；回归覆盖：`test_phase45_freeze.py::test_dev_line_version_consistency` 锁定新状态。

## NOT EXECUTED（本打包环境）

`pytest -q` / `node --test tests/` / `bash release/build-release.sh` / `compileall` / `tsc` / `git diff --check` / Chrome·Edge E2E —— 环境无对应通道；命令齐备，本地可跑。
**v1.1.0-beta.1 产物未生成**（门禁未实际通过，符合 Task 15）。

## RELEASE STATUS

**DEVELOPMENT** —— v1.1.0 GA 转正须先通过完整 Release Gate（测试全绿 + RC build + 真机 E2E），禁止提前宣布。

## 验证命令

```bash
cd local-bridge && python -m compileall -q app tests
cd local-bridge && pytest -q                                   # 196 items
cd local-bridge && pytest -q tests/test_phase45_freeze.py tests/security/test_phase45_security.py
cd browser-extension && node --test tests/                     # 200 用例
bash release/build-release.sh                                  # dev 线门禁（生成 v1.1.0-beta.1）
git diff --check
```
