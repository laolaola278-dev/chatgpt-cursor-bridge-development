"""结构化审计日志：JSONL，只追加。每个操作（含失败）都必须留痕。"""
from __future__ import annotations

import json
import time
import uuid
from pathlib import Path
from typing import Any


class AuditLogger:
    def __init__(self, log_dir: Path) -> None:
        self.path = log_dir / "audit.jsonl"
        try:
            log_dir.mkdir(parents=True, exist_ok=True)
        except OSError:
            pass  # 目录失效时降级：/ready 会以 WORKSPACE_ROOT_INVALID 上报，不得拖垮 Liveness

    def record(self, action: str, level: str, status: str, **fields: Any) -> str:
        entry = {
            "ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "id": uuid.uuid4().hex[:8],
            "action": action,
            "level": level,
            "status": status,
            **fields,
        }
        try:
            with self.path.open("a", encoding="utf-8") as fh:
                fh.write(json.dumps(entry, ensure_ascii=False) + "\n")
        except OSError:
            pass  # 审计写入失败不影响业务主链路（同「统计失败不影响 Chat」原则）
        return entry["id"]
