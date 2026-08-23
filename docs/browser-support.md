# 浏览器兼容性（Open Beta v1.0）

## 支持矩阵

| 浏览器 | 最低版本 | 依据 |
| --- | --- | --- |
| Chrome | 114+ | manifest.json `minimum_chrome_version: "114"`（MV3 稳定基线） |
| Edge | 114+ | Chromium 内核，与 Chrome 同等对待 |

其他 Chromium 内核浏览器（Arc / Brave 等）理论可用，未纳入官方验证。
Firefox / Safari 不支持（MV3 content script 与 host_permissions 模型不同）。

## 功能覆盖矩阵（Chrome 114+ / Edge 114+ 同构验证项）

| 功能 | 依赖 | 状态 |
| --- | --- | --- |
| Install（加载已解压 / 发布 ZIP） | MV3 manifest | ✅ 发布脚本第 3 步自动审计 |
| Reload（扩展重载后恢复） | localStorage 持久化 | ✅ Phase 38 持久化覆盖 |
| Chat（发送 / 分支 / 引用） | content script + storage | ✅ |
| Streaming（SSE / Stop / Retry） | fetch + AbortController（114 已稳定） | ✅ Phase 38 |
| Web Context（Ask AI → 预览 → 发送） | DOM 读取（仅 chatgpt.com host） | ✅ |
| File Context（多文件 / 预览 / 删除审批） | File API + FileReader | ✅ 114+ |
| Image Context（魔数校验 / 缩略图） | FileReader + 内存缓存 | ✅ |
| Settings / Provider Configuration | storage | ✅ |
| Command Palette / 主题 / a11y | 键盘事件 + data-theme + focus-visible | ✅ 114+ |

## 权限最小化（不因兼容性扩大）

```json
"permissions": ["storage", "scripting"],
"host_permissions": ["https://chatgpt.com/*", "https://chat.openai.com/*", "http://127.0.0.1:8765/*"]
```

- 无 `<all_urls>`、无 `tabs` / `webRequest` / `cookies`
- Bridge 只监听 127.0.0.1；CORS 只放行 localhost 与扩展来源
- 发布脚本对 manifest 做机器审计（字段、权限、版本），偏离即构建失败

## 已知限制

- 非 chatgpt.com 页面不注入（设计如此）
- Bridge 离线时扩展进入只读降级：会话本地可用，Context / Chat 请求被拒绝并提示启动命令
