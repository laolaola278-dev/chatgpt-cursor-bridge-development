# Phase 47 · Agent Read Loop（读自动化 · 写保持人工闸门）

> 基线：v1.1.0-beta.2（Phase 46 BETA READY）。
> 目标：让 ChatGPT 能在对话中**按需读取沙箱内的项目文件**，从而具备"浏览项目树 → 定位问题 → 提出修改"的多轮能力。
> **灵魂不变式：读自动化（Level_0 · 全程审计），写保持人工闸门（Level_1 · 永远弹卡片）。**

## 背景

用户真实需求：把一个项目交给 ChatGPT，让它找问题、改问题。现有能力只能整文件复制粘贴。
Bridge 已有底层接口 `GET /file/read`（Level_0、自动审计、沙箱解析、大小截断），缺的只是扩展侧的动作接线。

## IMPLEMENTED

### Task 1 · `file.read` 动作类型（扩展侧接线）

ChatGPT 在回复中输出：

```xml
<action type="file.read" target="projects/demo-app/src/app.py"></action>
```

content-script 扫描到后**不弹审批卡片**，改为：

1. 客户端预检 `isUnsafeReadPath()`（绝对路径 / 盘符 / `..` 上跳 / 反斜杠 → 直接拒绝并显示安全提示；纵深防御，服务端仍强制）
2. 经 Service Worker 调 `GET /file/read?path=<encodeURIComponent(target)>`
3. 成功 → 渲染 **Read Result Card**：`<details>` 折叠展示文件内容（`textContent` 注入，天然防 XSS）+ 截断/大小标记
4. 失败 → 封闭安全文案（文件不存在 / 越界拒绝 / Bridge 不可达）
5. 卡片按钮 **[Fill Reply]**：把格式化的续聊文本注入 ChatGPT composer——
   `以下是 <path> 的内容：\n```​\n<content>\n```​\n请基于此继续。`
   **只填充，绝不发送**（沿用 #prompt-textarea + input 事件的既有模式）
6. 每次读取由 Bridge 自动写入审计（既有行为，零新增代码）

### Task 2 · 纯函数层（可测性）

`injected-ui.js` 新增三个导出：

- `isUnsafeReadPath(p)` —— 绝对路径 / 盘符 / `..` / 反斜杠判定
- `buildReadContinuation(path, content)` —— 续聊文本构造（固定模板）
- `formatReadError(data)` —— 失败响应 → 安全文案映射

DOM 工厂 `createFileReadCard` 只做薄包装，逻辑全部落在纯函数上。

### Task 3 · 边界与不变量

- 读动作**不产生审批**、不计入审批队列；写动作流程原样不动
- 路径永远相对 `workspace\` 根；服务端 `_resolve` 强制沙箱（既有）
- 内容展示用 `textContent`，杜绝文件内容中的 HTML/脚本执行
- 无 autoSend / autoExecute / autoAttach 字段或标签
- 后端零改动（`/file/read` 既有路由原样使用）

### Task 4 · 版本推进

`DEV_VERSION=1.1.0-beta.3`；产物 `AI-Assistant-v1.1.0-beta.3.zip` + MANIFEST（Gate 过后生成）；
beta.2 与 GA 产物不被覆盖；6 处版本断言同步维护。

## NOT IMPLEMENTED（明确出圈）

- 自动发送消息的完全自主循环（违背 fill-only 铁律；每轮由用户手动发送）
- 整项目自动索引 / 向量化
- 后端任何改动

## 验证命令

```bash
cd browser-extension && node --test tests/*.mjs      # 228 + P47 新增
cd local-bridge && python -m compileall -q app tests && pytest -q   # 回归 196
bash release/build-release.sh                         # beta.3 门禁
git diff --check（等价）
# Chrome：真实对话中让 ChatGPT 输出 <read> → 卡片展示内容 → Fill Reply 手动续聊
```
