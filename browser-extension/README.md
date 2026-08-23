# Browser Extension（MV3 · MVP）

注入 ChatGPT 网页，捕获 GPT 输出中的 `<action>` 指令并展示审批卡片。

## 安装

1. `chrome://extensions/` → 打开「开发者模式」
2. 「加载已解压的扩展程序」→ 选择本目录
3. 确认本地 Bridge 已运行：`http://127.0.0.1:8765/health`

## 文件

| 文件 | 职责 |
| --- | --- |
| `src/action-parser.js` | 解析 `<action type="..." target="...">JSON</action>` |
| `src/injected-ui.js` | 审批卡片（批准 / 拒绝），无自动执行路径 |
| `src/content-script.js` | 监听消息 → 解析 → 提交 Bridge → 审批流 |
| `src/background.js` | service worker，仅做本地请求中继 |

## 试一试

在 ChatGPT 里让它原样输出（可先启动 Bridge 并批准）：

```text
<action type="file.create" target="projects/demo-app/src/hello.py">
{"content": "def greet(name):\n    return f\"Hello, {name}!\"\n"}
</action>
```

卡片会先显示 `pending · apr_xxx —— 批准前不会写盘`，点「批准执行」后文件才真正出现。

## Phase 36 · AI Assistant v1.1

| 文件 | 职责 |
| --- | --- |
| `src/assistant/presets.js` | 6 个 Prompt Presets；**只填充 Composer，从不自动发送** |
| `src/assistant/image-context.js` | 图片 Context 面板：显式上传 / 预览 / 移除 / 显式附加 |

图片流程：选择图片 → 点「上传到 Bridge」（绝不自动上传）→ `202 pending` →
人工批准 → 点「刷新状态」变 APPROVED → 勾选「附加」→ 下一条 Chat 请求才会携带
`attached_image_ids`。移除会调用 `DELETE /files/image/{id}`，删除后立即不可读取。

扩展专项测试（node 内置 runner，无新增依赖）：

```bash
cd browser-extension && node --test tests/
```

## 权限说明

- `storage` / `scripting`：最小权限，无 `<all_urls>`
- host 只含 chatgpt.com / chat.openai.com / 127.0.0.1:8765
