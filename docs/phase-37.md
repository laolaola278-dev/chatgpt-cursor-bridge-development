# Phase 37 · AI Assistant v1.2 Productivity & Release Preparation

## 状态

Phase 37 在 Phase 36 的 Image Context / Vision Gateway / Presets 之上做日常对话效率与
Composer 体验增强：消息操作与 Conversation Branch、Smart Composer、Better File Assistant、
键盘快捷键。全部新增能力**不触碰 ApprovalStore 边界**，全部测试 mock。

- ✅ Task 1 · Continue generation：当前 branch 追加续写，不新建 User 气泡、不重复已生成内容、沿用当前 Provider/Model、不绕过 Gateway（`mode:"continue"`，request shape 中无 User 文本 part）
- ✅ Task 1 · Quote：消息转 `> ` 引用草稿填入 Composer，只作草稿，从不自动发送
- ✅ Task 2 · Conversation Branch：Regenerate 保留旧回答并新增 branch，标签 `a b … z aa ab …`（bijective base-26），`selectedBranches` 纯本地，Backend Conversation Storage 不被修改
- ✅ Task 3 · Prompt history：最近 20 条 / localStorage / 一键回填 / 疑似 Secret 拒收 / 不上传 Backend
- ✅ Task 3 · Draft auto-save：按 Conversation 持久化，刷新可恢复，可清除，不保存 API Key
- ✅ Task 3 · Token estimate：`N chars · ~M tokens` 本地近似（CJK ≈ 1 token/字），不调外部 Token API
- ✅ Task 3 · Attachment preview：文件名 / 大小 chips，可移除；预览不自动发送 Context
- ✅ Task 4 · 快捷键：Enter 发送 / Shift+Enter 换行 / Ctrl+Enter 发送 / Escape 停止当前 Streaming；只映射为意图，不触碰 Tool / Approval
- ✅ Task 5 · Multi-file upload：每个文件独立 ApprovalStore 条目，一个失败不牵连其他
- ✅ Task 5 · File list：Name / Size / Status（Pending / Approved / Attached / Deleted / Rejected）
- ✅ Task 5 · File search：纯客户端文件名过滤，关键词不上传（后端无搜索端点，测试断言 404）
- ✅ Task 5 · File preview：`GET /files/context/{id}` 只读（响应含 `read_only:true`），关闭即释放前端状态
- ✅ Task 5 · File delete：DELETE → ApprovalStore → Human Approval → 立即不可读
- ✅ Task 8 · Security Tests：后端 `tests/test_phase37.py` 18 用例 + 扩展 `tests/phase37.test.mjs` 9 用例
- ❌ 不新增 Phase 38 / Intelligence / Governance / Graph / Autonomous Agent
- ❌ 不新增自动执行 / 自动批准 / 自动修改源码 / Shell Executor / 权限提升
- ❌ Context 不自动抓取 / 上传 / 附加 / 发送 / 刷新；不写入 Memory / Governance / Graph
- ❌ 未使用真实 API Key，未调用真实外部 LLM Provider

## 新增 API（4 条）

| 端点 | 行为 |
| --- | --- |
| `GET /files/context/status` | 白名单 / 上限 / TTL / 各状态计数 |
| `POST /files/context/upload` | 登记单个文件 → **202 pending**（多文件 = 逐个登记，独立审批） |
| `GET /files/context/{id}?project=` | 只读预览：active → meta + content + `read_only:true`；pending/rejected 409；deleted/跨项目 404 |
| `DELETE /files/context/{id}` | 删除请求 → **202 pending**；批准后 blob 立即销毁、状态 deleted |

`POST /assistant/chat` 升级为 v2：新增 `attached_file_ids` / `mode(new|continue)` / `continue_of_chars`。
文件与图片走同一套校验：存在 ∧ 未过期 ∧ 项目匹配 ∧ 已批准。

## Context 生命周期（Task 6，三条链路全显式）

```text
File:  Upload → Approval → Explicit Attach → Chat Request
Image: Upload → Approval → Explicit Attach → Chat Request
Web:   Ask AI → Capture → Preview → User sends → Chat Request
```

禁止项：后台自动抓取 / 自动上传 / 自动附加 / 自动发送 / 自动刷新 Provider 请求 /
Context 写入 Memory / Context 进入 Governance / Graph。

## Conversation Branch 设计

```text
User Q ──► Answer a
             ↓ regenerate（旧的保留）
           Answer b   ← selectedBranches[msgId] 指向当前
             ↓
           Answer c
```

- `branchLabel(i)`：bijective base-26，`0→a … 25→z, 26→aa, 27→ab, 702→aaa`
- Continue 只追加到当前 branch 的 `text`；重复续写内容被拒绝（`appended: 0`）
- 所有结构仅在扩展本地内存；删除/编辑 User 消息同样只动本地状态

## Smart Composer 安全细节

- `SECRET_RE` 命中（sk-… / sk-ant-… / api_key=… / Bearer … / PRIVATE KEY / xox…）→
  history 与 draft **一律拒收**；加载历史时二次过滤
- token 估计是纯函数：`cjk + ceil(rest/4)`，无网络
- `handleKeyDown()` 返回值域只有 `send | newline | stop | null` —— 类型上就不存在执行语义

## Task 10 · Validation 命令

```bash
# Backend
cd local-bridge
python -m compileall -q app tests
pytest -q                              # 全量：MVP 12 + Phase 36 24 + Phase 37 18
pytest -q tests/test_phase37.py        # 专项
pytest -q tests/test_phase36.py        # Phase 35/36 定向回归
pytest -q tests/test_mvp.py            # Phase 31/34 Gateway 链路基础回归

# Extension
cd browser-extension && node --test tests/

# Repository
git diff --check
```

执行结果见交付页 Completion Report；无 Python/Node shell 的环境如实标注「未执行」。

## 最终安全边界（不变）

```text
User → Extension Chat → Smart Composer → Optional Web / File / Image Context
     → LLM Gateway → GPT / Claude / DeepSeek → Tool Proposal → ApprovalStore → Human Approval
```

No automatic execution · No automatic approval · No automatic source modification ·
No Shell Executor · No permission bypass · No Memory auto-write · No Governance / Graph write。
