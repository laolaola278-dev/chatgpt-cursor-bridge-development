# Local Bridge（Phase 1）

FastAPI 本地桥接服务。只暴露文件桥接能力；没有 Shell、没有 Git 自动化、没有浏览器逻辑。

## 运行

```bash
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8765
```

可选环境变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `CCB_HOST` | `127.0.0.1` | 监听地址（保持本地） |
| `CCB_PORT` | `8765` | 端口 |
| `CCB_WORKSPACE` | 仓库根 `workspace/` | 沙箱根目录 |

## 测试

```bash
pytest -q
```

测试使用临时目录作为 workspace，覆盖：挂起→批准→执行、拒绝不落盘、沙箱逃逸 422、patch 应用、审计写入、重复决策 409。
