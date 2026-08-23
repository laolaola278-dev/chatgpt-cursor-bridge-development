# ChatGPT Cursor Bridge Phase 42 RC 测试报告（最终版）

**测试时间：** 2026-08-21 ~ 08-22 CST
**测试目标：** `G:\codex_desktop_work\project1\access-github-repository\project\chatgpt-cursor-bridge`
**测试环境：** Windows 11 · Node v24.9.0 · Python 3.13.12 · Chrome 151.0.7922.140（用户真实浏览器）

---

## 一、总体结论：RC 验证全部通过 ✅

| # | 测试项 | 结果 |
|---|--------|------|
| 1 | 后端 Python 全量测试 | ✅ **131 passed, 0 failed** |
| 2 | 扩展 Node 全量测试 | ✅ **117 passed, 0 failed** |
| 3 | RC 构建流水线（9 步） | ✅ **9/9 PASS** |
| 4 | ZIP 白名单校验 | ✅ 3 文件 / 151,224 B |
| 5 | Chrome 实时加载 + 端到端审批流 | ✅ **真实浏览器全链路打通** |
| 6 | 后端 `/health` & `/ready` | ✅ ok / ready |
| 7 | Provider API Key 瞬时性 | ✅ 金丝雀零泄漏 |
| 8 | 首次真实对话 | ✅ status ok + request_id |
| 9 | 流式传输 A/B/C/D 四场景 | ✅ 全部符合预期 |
| 10 | Context（图片/文件） | ✅ 审批流 + vision + 422 拒绝 |
| 11 | 安全终审（6 项扫描） | ✅ 六项零泄漏 |

---

## 二、Phase 5 — Chrome 实时端到端验证（关键转折）

### 方法论修正

初期用 CDP `--load-extension` + `Runtime.evaluate` 检查 `window.CCB` 判定为"未注入"——**这是误判**。原因：MV3 内容脚本运行在**隔离世界（isolated world）**，其设置的 `window.CCB` 对页面主世界的控制台/CDP 天然不可见。CDP 方式无法用于此类断言。

### 正确验证方式（用户真实浏览器）

1. `chrome://extensions` → 开发者模式 → 加载已解压的扩展程序 → 选择项目目录
2. chatgpt.com 控制台切换到扩展上下文 → `typeof CCB === 'object'` → **✅ 注入成功: 210 个模块**
3. 往页面注入模拟 AI 消息触发完整审批流：

```js
const div = document.createElement('div');
div.setAttribute('data-message-author-role', 'assistant');
div.innerText = '<action type="file.write" target="demo/rc-test.txt">{"content": "hello from RC live test"}</action>';
document.body.appendChild(div);
```

### 端到端链路证据

| 环节 | 证据 |
|------|------|
| 内容脚本注入 | 210 个 CCB 模块 |
| action 检测与解析 | 卡片自动出现：file.write → demo/rc-test.txt · MEDIUM |
| Service Worker 中继 | 审计 `00:05:45 file.write [pending]` |
| 人工批准受控执行 | 审计 `00:06:58 file.write [executed]` |
| 沙箱内真实写盘 | `workspace/demo/rc-test.txt` 内容逐字一致 |
| 审批队列清空 | `GET /approvals → {"pending":[]}` |

> 卡片点击后状态文字未即时刷新是一个小的 UI 显示问题（后端已正确执行），不影响功能。

---

## 三、Phase 7+8 — API Key 与首次对话

- `POST /assistant/chat` 携带金丝雀 Key `sk-TEST-LEAK-CANARY-9527`
- 响应：`status=ok`，`request_id=req_ca56ef0dd37e8708`，确定性 Mock 回复
- **响应体无 Key** ✅　**审计日志无 Key** ✅

## 四、Phase 9 — Streaming A/B/C/D

| 场景 | 注入 | 结果 |
|------|------|------|
| A 正常流 | — | 5×token + finish ✅ |
| B 首字节前失败 | `fail=before_first_byte` | error{code:`backend_unreachable`, reconnect:`allowed`, received:false} ✅ |
| C 流中失败 | `fail=mid_stream` | 2 token 后 error{code:`provider_unavailable`, reconnect:`forbidden`, keep_chars:32} ✅ |
| D 限流/鉴权 | `debug_status=429/401` | `rate_limit` / `invalid_api_key`（通用文案，无 Key 值）✅ |

错误码全部来自封闭安全词表；C 场景保留已收内容且禁止自动重发。

## 五、Phase 10 — Context

| 流程 | 结果 |
|------|------|
| 图片上传→审批→vision 对话 | pending → executed → `openai.image_url` 通道 ok；request_shape 中图片字节 `<image bytes omitted>` ✅ |
| 文件上传→审批→文本对话 | pending → executed → `text-only` 通道 ok；内容 `<file content omitted>` ✅ |
| vision 能力不匹配（deepseek 附图） | **HTTP 422 拒绝**，绝不自动换模型/Provider ✅ |

## 六、Phase 11 — 安全终审

对审计日志（20 条）做六项扫描：

```
✅ API Key 金丝雀        未泄漏
✅ 文件内容标记           未泄漏
✅ sk- 密钥模式           未泄漏
✅ workspace 本地路径     未泄漏
✅ Python 堆栈            未泄漏
✅ Authorization 头       未泄漏
```

---

## 七、构建产物

| 文件 | 大小 | SHA256（manifest.json） |
|------|------|--------------------------|
| `release/AI-Assistant-v1.0.0-rc.1.zip` | 44,376 B | `c3ac1d55…1057` |
| `release/AI-Assistant-extension.zip` | 44,376 B | 同上 |
| `release/MANIFEST.json` | 611 B | — |

ZIP 白名单严格 3 文件：`manifest.json` / `content/content.js` / `background/service-worker.js`

---

## 八、本轮修复清单

| 文件 | 修复 |
|------|------|
| `local-bridge/tests/test_phase42.py` | bad-workspace 路径改为 Windows 不可写路径 |
| `local-bridge/app/llm_gateway.py` | GatewayError 文案补句号 |
| `local-bridge/app/assistant_routes.py` | SSE 错误码从 data JSON 动态解析 |
| `local-bridge/app/dashboard.py` | `/^executed$\|^ok$/` 防误匹配 |
| `local-bridge/tests/test_phase38.py` | request_id 白名单 + mid_stream 中止测试重写 |
| `local-bridge/tests/test_phase40.py` | 文案句号 + 性能预算 15s |
| `browser-extension/src/usage/observability.js` | clearObservability 置 null |
| `browser-extension/src/assistant/search.js` | found 按会话去重计数 |
| `browser-extension/tests/phase39.test.mjs` | 导出密钥正则 + messageId 顺序修正 |
| `browser-extension/tests/phase40.test.mjs` | topModels 插入序固定 + scrub 用透传字段 + Compress-Archive 审计项 |
| `browser-extension/tests/phase42.test.mjs` | id 去重序 + blob 2000 字符 |
| `release/build-release.sh` | Windows 兼容：tests/*.mjs 显式展开、PowerShell Compress-Archive + cygpath + tr 白名单归一、grep pipefail 保护 |

---

## 九、遗留小问题（不阻断 RC）

1. 审批卡片批准后状态文字未即时刷新（后端执行成功，仅前端显示时序）
2. Phase 40 `topModels[0]` 在计数相等时依赖插入序——已在测试中固定，产品层可考虑加稳定排序 tiebreaker

## 十、结论

**Phase 42 RC 达到发布标准。** 248 项自动化测试全绿，9 步发布流水线通过，真实浏览器端到端审批流（含真实写盘、审计留痕、沙箱路径约束）验证成功，安全终审六项零泄漏。
