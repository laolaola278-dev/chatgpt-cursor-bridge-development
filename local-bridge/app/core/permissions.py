"""权限系统：LEVEL_0 读直返；LEVEL_1 写一律进 ApprovalStore 等待人工批准。"""
from __future__ import annotations

import json
import time
import uuid
from pathlib import Path
from typing import Any

LEVEL_0 = "LEVEL_0"  # 读操作：直返 + 审计
LEVEL_1 = "LEVEL_1"  # 写操作：挂起等待人工批准

WRITE_ACTIONS = {
    "file.write", "file.create", "file.delete", "patch.apply",
    "image.upload", "filectx.upload", "filectx.delete",
}
RISK_BY_ACTION = {
    "file.write": "MEDIUM",
    "file.create": "LOW",
    "file.delete": "HIGH",
    "patch.apply": "MEDIUM",
    "image.upload": "LOW",     # Phase 36：临时、TTL、批准后仍只读用途
    "filectx.upload": "LOW",   # Phase 37：临时文件上下文
    "filectx.delete": "MEDIUM",
}


def level_for_action(action: str) -> str:
    return LEVEL_1 if action in WRITE_ACTIONS else LEVEL_0


def _now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


class ApprovalStore:
    """审批请求的持久化存储；pending 项在服务重启后可恢复。"""

    def __init__(self, path: Path) -> None:
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        self._items: dict[str, dict[str, Any]] = self._load()

    def _load(self) -> dict[str, dict[str, Any]]:
        if not self.path.exists():
            return {}
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except (OSError, json.JSONDecodeError):
            return {}

    def _save(self) -> None:
        self.path.write_text(
            json.dumps(self._items, indent=2, ensure_ascii=False), encoding="utf-8"
        )

    def create(self, action: str, payload: dict[str, Any]) -> dict[str, Any]:
        approval_id = "apr_" + uuid.uuid4().hex[:10]
        item = {
            "id": approval_id,
            "action": action,
            "payload": payload,
            "risk": RISK_BY_ACTION.get(action, "MEDIUM"),
            "status": "pending",
            "created_at": _now(),
            "decided_at": None,
        }
        self._items[approval_id] = item
        self._save()
        return item

    def get(self, approval_id: str) -> dict[str, Any] | None:
        return self._items.get(approval_id)

    def decide(self, approval_id: str, approved: bool) -> dict[str, Any] | None:
        """只有 pending 项可以被决策；拒绝的记录保留供审计。"""
        item = self._items.get(approval_id)
        if item is None or item["status"] != "pending":
            return None
        item["status"] = "approved" if approved else "rejected"
        item["decided_at"] = _now()
        self._save()
        return item

    def pending(self) -> list[dict[str, Any]]:
        return [i for i in self._items.values() if i["status"] == "pending"]
