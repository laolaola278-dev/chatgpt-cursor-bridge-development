# Release Candidate Checklist（v1.0.0-rc.1）

执行人工验收时逐项勾选。自动化部分由 `release/build-release.sh` 与测试套件覆盖，标注 ⚙️。

## Install

- [ ] Chrome 114+：加载已解压 / 解压 RC ZIP 加载成功
- [ ] Edge 114+：同上
- [ ] ⚙️ manifest 审计：MV3、权限 `storage + scripting`、无 `<all_urls>`、无高风险权限

## First Run

- [ ] Welcome to AI Assistant 显示，Step 1 of 3 起
- [ ] Setup Checklist 四灯 pending → connected / error
- [ ] Skip / Setup later 可用，之后不再自动弹出
- [ ] 首启状态不含任何 Key（localStorage 白名单检查）

## Bridge

- [ ] Running：`/health` 200，`/ready` ready，`/dashboard` 可打开
- [ ] Offline：扩展显示 Backend unreachable，会话本地仍可读
- [ ] Timeout：状态灯 degraded，不白屏
- [ ] Recovery：Recovery Center Check Bridge / Reconnect 可用，无自动修复

## Provider

- [ ] Not configured：`provider_not_configured`（400 + 安全文案），/ready 不因之判死
- [ ] Valid（mock）：Chat 正常，Provider Health healthy
- [ ] Invalid model：422 + `UNKNOWN_ERROR` 分类，无 traceback
- [ ] 401 → Invalid API key. · 429 → Rate limit reached. · 5xx → Provider unavailable.
- [ ] Provider Health：degraded（1–2 失败）→ unavailable（≥3），成功一次恢复

## Chat

- [ ] Normal message 正常收发
- [ ] Streaming：Connecting → Receiving → Completed
- [ ] Stop：Generation stopped，部分内容保留
- [ ] Retry：不产生重复 User 消息
- [ ] Continue：不重复已生成内容
- [ ] Network interruption：Streaming interrupted，token 保留，**无自动重发**
- [ ] Timeout：idle 30s / total 120s → Streaming timed out.
- [ ] 并发会话：requestId 区分，无 ghost / stale 更新

## Context

- [ ] Web：Ask AI → Capture → Preview → 显式发送
- [ ] File：多文件独立审批；预览只读；删除需审批，批准后 404
- [ ] Image：魔数校验；未批准 409；显式附加才进请求
- [ ] Expired context：TTL 到期后 404，无残留可读

## Conversation

- [ ] Search：本地命中 + `<mark>` 高亮 + 定位消息
- [ ] Folder / Tags：增删改移；删 Folder 不删会话
- [ ] Branch：a/b/c 切换，旧回答保留
- [ ] Export：MD / HTML / JSON 三格式，无 Secret
- [ ] Archive / Delete 本地操作不回写 Backend

## Settings

- [ ] Provider 配置（mock 模式说明清晰）
- [ ] Diagnostics：Bridge / Provider / Streaming / Storage 全 metadata，无凭据
- [ ] Recovery Center：破坏性操作二次确认 + 范围说明
- [ ] Privacy Center：三分区 + Data Retention；三个 Clear 均需确认
- [ ] Usage / Observability：只有计数与时长
- [ ] Feedback：Privacy Preview → 本地保存 → 导出 JSON 脱敏

## Security

- [ ] ⚙️ ZIP audit：白名单 3 文件，无 .env / sourcemap / tests / db / TS 源码
- [ ] ⚙️ Secret scan：sk- / 私钥 / Authorization 硬编码零命中
- [ ] ⚙️ Manifest audit：权限最小化
- [ ] ⚙️ Release MANIFEST.json：版本 / 校验和 / 文件数一致
- [ ] 无 execute / shell / apply_patch / auto-approve 端点或控件
- [ ] 写操作全部 202 pending → 人工批准 → 受控执行

## Gate 判定

全部 ⚙️ 项由 `bash release/build-release.sh` 强制执行（失败即退出）；
人工项全部勾选 + `pytest -q` 与 `node --test tests/` 全绿 → **RC READY**，否则 **RC NOT READY**。

## Phase 44 · GA 最终节（动态门禁全绿后执行）

- [ ] `pytest -q` 176 用例全绿（含 P44 发布审计 20）
- [ ] `node --test tests/` 154 用例 + 13 性能预算全绿（含 P44 审计 14）
- [ ] `bash release/build-release.sh` 9 步全过，产物 + MANIFEST.json 生成
- [ ] Chrome 114+ 按上文九组复跑全绿；Edge 114+ 至少 Install / First Run / Chat / Streaming / Context / Settings / Reload
- [ ] 上述全绿后，单一动作转正：manifest `version_name: 1.0.0-rc.1 → 1.0.0`，CHANGELOG 记 GA 条目
- [ ] **任何一项未执行或失败 → 保持 RC NOT READY，不转正**
