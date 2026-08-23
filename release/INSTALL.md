# 安装指南（GA 基线 v1.0.0 · Dev 线 v1.1.0-dev）

> 稳定用户请安装 **v1.0.0 GA**（`AI-Assistant-v1.0.0.zip`，已冻结）。
> Beta 用户可安装 **v1.1.0-beta.1**（Phase 45 门禁全绿产物）。
> `v1.1.0-beta.2` 为开发推进线（Phase 46），仅在希望试用 Beta 面板（Ctrl+Shift+B）时从源码加载 `browser-extension/`。

## 1. 启动本地 Bridge

```bash
cd local-bridge
python -m venv .venv && source .venv/bin/activate     # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8765
```

打开 http://127.0.0.1:8765/dashboard 能看到 Web Preview 即成功。

## 2. 安装扩展（方式二选一）

### A. 使用发布 ZIP（推荐）

1. 解压 `AI-Assistant-v1.0.0-rc.1.zip`（或兼容旧命名 `AI-Assistant-extension.zip`）到任意目录；
   可用同目录 `MANIFEST.json` 中的 sha256 校验完整性
2. 打开 `chrome://extensions/`（Edge：`edge://extensions/`），开启「开发者模式」
3. 点「加载已解压的扩展程序」，选择解压后的目录（含 `manifest.json` 的那层）

### B. 直接加载源码目录

选择仓库里的 `browser-extension/` 目录即可（开发用）。

## 3. 首次启动

扩展会显示 **Welcome to AI Assistant**：

1. Connect your AI provider（Open Beta 内置本地 mock，无需真实 Key 也可体验）
2. Choose GPT / Claude / DeepSeek
3. Start chatting

Setup Checklist 四项（Extension / Bridge / Provider / Test Connection）状态为
`pending → connected / error`。随时可 **Skip** 或 **Setup later**，
首启状态只保存非敏感本地标记，**绝不保存 API Key**。

## 4. 浏览器要求

Chrome 114+ / Edge 114+（MV3）。详见 `docs/browser-support.md`。

## 5. 卸载

扩展页点「移除」即可；Bridge 关闭终端即可。本地数据清理：Settings → Storage Management。
