# Phase 39 · AI Assistant v1.4 Daily Productivity Enhancement

## 状态

Phase 39 提升日常使用效率：会话搜索与导航、文件夹与标签、导出与只读分享、图片 Context
增强、代码块体验、Command Palette、主题系统、本地存储管理。

**本阶段后端零改动** —— 全部能力是扩展本地 UI（按规格要求：Folder / Tag / 搜索 / 导出 /
主题 / 存储管理只存在于 Extension 本地），或复用 Phase 36–38 既有端点（图片链路）。
这本身就是安全保证：没有新端点，就没有新的绕过面。

- ✅ Task 1 · Chat Search：本地搜索 title / user / assistant；结果含 conversation / 匹配消息 / 摘要 / 时间 / Provider·Model；`<mark>` 高亮先转义再包裹（注入安全）；Search → Open → Locate → Scroll → Highlight；时间过滤 All/Today/7d/30d；Model 过滤；关键词与聊天内容永不离开本地
- ✅ Task 2 · Folders：默认 Work / Study / Coding / Personal；创建 / 重命名 / 删除 / 移入 / 移出 / 过滤；**删除 Folder 不删除 Conversation**；状态与消息体分离存储，不可能回写 Backend
- ✅ Task 3 · Tags：内置 #python #ai #debug #research；归一化 `python → #python`、`#Python → #python`；添加 / 删除 / 重命名 / 多 Tag / 过滤；Tag 永不进入 Provider request（测试断言消息体零变化）
- ✅ Task 4 · Export：Markdown（标题 / 时间 / 消息 / 代码块 / Context metadata）· 自包含 HTML（无脚本、无远程资源、内容转义）· JSON（时间 / Model / Provider / messages / context）；导出前 Sanitization 丢敏感键、redact 密钥值；签名上只接收 conversation，结构上拿不到 Drafts / history / settings / localStorage / ApprovalStore
- ✅ Task 5 · Share Preview：只读静态 HTML；无 Execute / Approve / Apply / Run / Auto Fix；图片以占位呈现不嵌字节；同样经过 Sanitization
- ✅ Task 6 · Image Enhancement：内存 LRU 缩略图缓存（从不上传）· 多图排序 · 描述 metadata（截断 200 字，非分析）· 重新选择（只返回意图）· Composer chips `📷 name`；安全链路不变：Upload → ApprovalStore → Human Approval → Explicit Attach → LLM Gateway；模块无任何 upload / send / analyze 函数
- ✅ Task 7 · Code Block：Copy（纯文本）/ Download（本地文件）/ 行号 / 语言识别（python·javascript·typescript·go·java·rust·c++·sql，围栏 + 启发式）/ 超长块默认折叠；模块 API 无 run / execute / shell / eval
- ✅ Task 8 · Command Palette：Ctrl+K（可配置 `rebind()`，非法输入拒绝）；New Chat / Search / Settings / Toggle Context / Toggle Dark Mode / Stop Generation；命令只产出意图 + autoClose；修复点全部有测试：document 双监听职责分离、触发后立即关闭、Escape 只关面板、输入框焦点内普通按键忽略、Stop 仅 streaming 可见且只停当前流
- ✅ Task 9 · Theme：Light / Dark / System；`ccb_theme_v1` 持久化；`data-theme` 管理；覆盖 10 类 UI 表面；刷新恢复；不影响 Chat 数据与 Backend
- ✅ Task 10 · Storage Management：按类显示用量（会话 / prompts / drafts / 附件 / 主题）；Clear 分类与 Clear all 全部**二次确认**；只删 `ccb_` 前缀键 —— Provider Key 在 Bridge 的 AES-256-GCM 加密存储中、不在扩展存储里，因此 Clear all 不可能删除它；Backend Conversation / ApprovalStore / 项目文件 / Memory 一律不触碰
- ✅ Task 11 · Security Tests：`tests/phase39.test.mjs` 26 用例
- ❌ 不新增 Phase 40 / Intelligence / Governance / Graph / Autonomous Agent
- ❌ 不新增自动执行 / 自动批准 / 自动修改源码 / Shell Executor / 权限提升
- ❌ 无自动图片分析 / 无自动 Context 上传 / 无自动发送 / 无自动切换 Vision Provider
- ❌ 未使用真实 API Key，未调用真实外部 LLM Provider

## 后端状态（明确声明）

Phase 39 **不新增、不修改任何后端端点**。端点总数仍为 20 + 3 审批入口（见 README）。
后端回归即 Phase 34–38 既有套件本身：`pytest -q`（77 用例）无改动、应全绿。

## 关键安全实现

- 搜索高亮：对原文分段转义后再包 `<mark>`，查询串含 `<img onerror>` 也只得到转义文本（测试覆盖）
- 导出 HTML：`renderSafeMarkdown` 全量转义后只还原代码块 / 行内代码 / 粗体；页面零 `<script>`、零 `http(s)://`
- 存储管理：`categorize()` 对非 `ccb_` 键返回 null（只计数）；所有 clear 路径先过 `confirmFn() === true`
- Palette：`executeCommand` 返回 `{intent, autoClose, executedBy: "user"}` —— 类型上没有执行字段

## Task 14 · Validation 命令

```bash
# Extension
cd browser-extension && node --test tests/          # P36 6 + P37 9 + P38 17 + P39 26 = 58 用例

# Backend（本阶段零改动 → 既有套件即回归）
cd local-bridge
python -m compileall -q app tests
pytest -q                                           # 77 用例
pytest -q tests/test_phase36.py tests/test_phase37.py tests/test_phase38.py   # Phase 34–38 定向回归

# Repository
git diff --check
```

执行结果见交付页 Completion Report；无 Python/Node shell 的环境如实标注「未执行」，不伪报。

## 最终安全边界（不变 + 本阶段两条）

```text
User → Chat Search / Folder / Tags（本地）→ Export / Share Preview（Sanitized）
     → GPT / Claude / DeepSeek → Web / File / Image Context（显式）
     → Tool Proposal → ApprovalStore → Human Approval
```

No automatic execution · No automatic approval · No automatic source modification ·
No Shell Executor · No permission bypass · No Memory auto-write · No Governance / Graph write ·
**No automatic image analysis** · **No automatic context upload**。
