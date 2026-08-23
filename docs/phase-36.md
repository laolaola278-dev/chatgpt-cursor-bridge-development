# Phase 36 · AI Assistant v1.1 Capability Expansion

## 状态

Phase 36 在现有 ApprovalStore / Context / LLM Gateway 架构上扩展多模态与 Prompt 辅助能力：
临时图片 Context、带 Vision 能力的 mock Provider Gateway、快捷 Prompt Presets。
本阶段 **不新增任何能力边界**，权限模型与既有 ApprovalStore 完全一致。

- ✅ Task 1 · Image Context：PNG / JPEG / WEBP 白名单（按内容魔数判定）、5 MB 上限、TTL 30 分钟、项目级隔离、删除后立即不可读取、显式附加
- ✅ Task 2 · Vision Provider：OpenAI `image_url`（data URL）/ Anthropic base64 image block / DeepSeek 文本模型受控拒绝，绝不自动切换模型或 Provider
- ✅ Task 3 · Prompt Presets：6 个 preset，点击只填充 Composer，从不自动发送
- ✅ Task 4 · Chat Integration：`POST /assistant/chat` 只接受「已批准 + 显式附加」的图片；未附加图片不进入请求形态；`tool_proposals` 恒为只读空数组
- ✅ Task 5 · Security Tests：`tests/test_phase36.py` 24 用例 + `browser-extension/tests/phase36.test.mjs` 6 用例
- ✅ Task 7 · Documentation：本文档 + README 当前阶段更新为 Phase 36
- ❌ 不新增 Phase 37 / Intelligence / Governance / Graph / Autonomous Agent
- ❌ 不新增自动执行 / 自动批准 / 自动修改源码 / Shell Executor / 权限提升
- ❌ 不自动写入 Memory / Governance / Graph；图片永不进入 workspace
- ❌ 不自动上传图片、不自动分析图片、不自动发送图片给 LLM
- ❌ 未使用真实 API Key，未调用真实外部 LLM Provider（全部 mock）

## Task 1 · Image Context

新增 API：

| 端点 | 行为 |
| --- | --- |
| `GET /files/image/status` | 白名单 / 上限 / TTL / pending / active 计数（LEVEL_0） |
| `POST /files/image/upload` | 登记图片 → ApprovalStore **202 pending**；批准前不可读、不可附加 |
| `GET /files/image/{id}?project=` | 已批准且未过期 → meta + data URL；未批准 409；不存在 / 过期 / 跨项目 404 |
| `DELETE /files/image/{id}` | 立即删除，返回后任何路径不可再读取（撤销同意，不经审批） |

安全生命周期：

```text
Upload（用户显式）
  ↓
ApprovalStore（image.upload · 202 pending）
  ↓
Human Approval（/approvals/{id}/approve，唯一激活路径）
  ↓
Temporary Image Context（系统临时目录 · TTL 30m · 项目隔离）
  ↓
User explicitly attaches（勾选「附加」）
  ↓
LLM Gateway（POST /assistant/chat 的 attached_image_ids）
```

实现要点：

- 类型判定按**内容魔数**（PNG `89 50 4E 47`、JPEG `FF D8 FF`、WEBP `RIFF…WEBP`），扩展名说了不算
- 存储位于系统临时目录（`ccb_images_<pid>`），**不在 workspace/ 内**，因此不可能进入 memory / permissions / logs / projects
- `GET` 对跨项目 id 返回 404（按不存在处理），不泄露其他项目图片的存在性
- 响应只含 meta 白名单字段 + data URL，不含存储路径、不含内部异常

## Task 2 · Vision Provider Integration

| Provider | 模型 | Vision | 传输形态 |
| --- | --- | --- | --- |
| openai | gpt-5 / gpt-4o | ✅ | content part `image_url` + `data:<media>;base64,…` |
| anthropic | claude-sonnet-4-5 / claude-haiku-4-5 | ✅ | content block `{type:"image", source:{type:"base64"}}` |
| deepseek | deepseek-chat / deepseek-reasoner | ❌ | 文本模型；带图片请求 → **受控拒绝** `vision_not_supported` |

铁律：

- 不支持 Vision 时返回受控错误（422 + 固定文案），**绝不自动切换模型、绝不自动选择其他 Provider**
- `api_key` 是瞬时值：只进网关参数，不进响应、不进审计、不进日志
- 响应只回传 sanitized request shape（`<image bytes omitted>`），不回传完整图片字节
- Gateway 是确定性本地 mock：`GET /assistant/providers` 明确标注 no real external call

## Task 3 · Prompt Presets

`GET /assistant/presets` 返回 6 个 preset：Explain / Summarize / Rewrite / Translate / Review code / Suggest tests。

扩展侧 `src/assistant/presets.js` 的 `applyPreset(composer, id)`：

- 只写 `composer.value`（已有草稿时安全追加），**从不调用 send / submit**
- `streaming` / `disabled` 状态下完全 no-op，不破坏进行中的请求
- 未知 preset id 被拒绝且不留副作用

## Task 4 · Chat Integration

`POST /assistant/chat`（mock）接线规则：

- `attached_image_ids` 中的每个 id 必须：存在 ∧ 未过期 ∧ 项目匹配 ∧ 已批准，否则受控错误
- 未附加的图片**不会**进入 `request_shape`（测试断言 content 中无 image part）
- Streaming / Stop / Retry 等既有交互由扩展本地状态管理，本阶段未改动；`tool_proposals` 恒为 `[]`（只读，任何修改仍走 Proposal → ApprovalStore → Human Approval）

## Task 5 · Security Tests 覆盖表

| 测试 | 位置 |
| --- | --- |
| 类型白名单 / 非法类型（GIF、假 PNG）/ 大小上限 | test_phase36.py |
| 未审批不可读 · 不可附加 · ApprovalStore 未被绕过 | test_phase36.py |
| 项目隔离 · 删除后立即不可读 · TTL 过期不可读 | test_phase36.py |
| 未显式附加不进入 Chat request | test_phase36.py |
| DeepSeek 拒绝图片且不自动切换 · OpenAI/Anthropic 传输形态 | test_phase36.py |
| API Key 不进响应 / 不进审计 · Authorization 不进日志 | test_phase36.py |
| 原始 Provider 错误不直接暴露（无 Traceback） | test_phase36.py |
| Preset 只读 · 无副作用 · 不自动发送 | 两侧各一组 |
| 无新增 execute / shell / run 表面 | test_phase36.py |
| 扩展名白名单前端双保险 | phase36.test.mjs |

## Task 6 · Regression 命令

```bash
# Backend
cd local-bridge
python -m compileall -q app tests
pytest -q                          # 全量（MVP + Phase 36）
pytest -q tests/test_phase36.py    # 定向

# Extension
cd browser-extension && node --test tests/

# Repository
git diff --check
```

执行结果见交付页的 Phase 36 Completion Report；打包环境无 Python/Node shell 时如实标注「未在本环境执行」。

## 最终安全边界（不变）

```text
User → Extension Chat → Optional Web / File / Image Context → LLM Gateway
     → GPT / Claude / DeepSeek → Tool Proposal → ApprovalStore → Human Approval
```

No automatic execution · No automatic approval · No automatic source modification ·
No Shell Executor · No permission escalation · No Memory auto-write · No Governance / Graph write。
