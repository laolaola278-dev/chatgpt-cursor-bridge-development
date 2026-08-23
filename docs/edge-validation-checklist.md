# Microsoft Edge · v1.1.0-beta.2 最小 Beta 回归清单（Task 4）

> 本清单为**真机执行**设计。环境不具备 Edge 时，结论只能写 `EDGE = NOT EXECUTED`，
> 严禁以 Chrome 结果替代。

## 执行信息（必填）

| 项 | 值 |
| --- | --- |
| Edge 版本 | |
| 操作系统 | |
| 扩展版本（manifest version_name） | 1.1.0-beta.2 |
| 测试时间戳（UTC） | |
| 执行人 | |

## 最小覆盖（逐项 PASS / FAIL；FAIL 记录最小安全错误信息，不贴密钥/堆栈）

| # | 项 | 结果 | 备注 |
| --- | --- | --- | --- |
| 1 | Extension installation（edge://extensions 加载已解压） | | |
| 2 | First Run（Welcome → Bridge → Provider → Test → Start） | | |
| 3 | Bridge connection（127.0.0.1:8765 · /health · /ready） | | |
| 4 | Provider settings | | |
| 5 | Chat（发送 / 接收） | | |
| 6 | Streaming（Connecting → Receiving → Completed） | | |
| 7 | Context（Web / File / Image 显式附加） | | |
| 8 | Approval（批准 → executed · 拒绝 → 永不执行 · 409 刷新） | | |
| 9 | Conversation Workspace（Pin / Archive / Rename / 批量 Confirm? / Undo） | | |
| 10 | Advanced Search（AND / 精确短语 / code block / 高亮 / Loc ate） | | |
| 11 | Prompt Library（Fill 只填充不发送） | | |
| 12 | Export（Text / HTML / Print / JSON，脱敏） | | |
| 13 | Usage Dashboard（Today / 7d / 30d / All） | | |
| 14 | Dark / Light / System 主题 | | |
| 15 | Keyboard shortcuts（Enter / Shift+Enter / Ctrl+Enter / Esc / Ctrl+K / Ctrl+Shift+B） | | |

## 判定

- 15 项全部 PASS → Edge 最小回归通过，可计入 Beta 2 Gate 第 10 项
- 任一 FAIL → 记录安全错误信息并阻断 Beta 2 READY
- 未执行 → `EDGE = NOT EXECUTED — reason: <原因>`
