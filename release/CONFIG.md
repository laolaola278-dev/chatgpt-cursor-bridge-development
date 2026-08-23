# 配置说明（Open Beta v1.0）

## Bridge 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `CCB_HOST` | `127.0.0.1` | 监听地址。保持本地，不要暴露到公网 |
| `CCB_PORT` | `8765` | 端口（扩展 host_permissions 固定为 127.0.0.1:8765） |
| `CCB_WORKSPACE` | 仓库根 `workspace/` | 沙箱根目录。所有文件读写被限制在其内 |

## CORS

只放行 `http://127.0.0.1:*`、`http://localhost:*` 与 `chrome-extension://*`。
绝不配置为 `*`。

## Provider（Open Beta）

- LLM Gateway 为**确定性本地 mock**：不发起任何真实外部调用
- `api_key` 是瞬时参数：不进响应、不进日志、不进审计；不要把它写进任何配置文件
- 未配置 Provider 时 `/assistant/chat` 返回 HTTP 400 `provider_not_configured`（固定安全文案）
- DeepSeek 为文本模型：带图片请求受控拒绝（422 `vision_not_supported`），绝不自动切换模型

## 临时 Context

- 图片 / 文件存于系统临时目录（workspace 之外），TTL 30 分钟
- 单图 ≤5 MB（PNG/JPEG/WEBP，按魔数校验）；单文件 ≤1 MB（文本白名单）
- 每项目最多 20 份临时文件

## 扩展本地存储键（全部 `ccb_` 前缀，可在 Storage Management 清理）

`ccb_chat_conversation_v1_*` · `ccb_draft_*` · `ccb_prompt_history_v1` ·
`ccb_theme_v1` · `ccb_firstrun_v1` · `ccb_feedback_v1` · `ccb_usage_v1` · `ccb_attach_*`
