"""Temporary File Context（Phase 37 · Task 5）。

多文件临时上下文：每个文件独立登记、独立审批、独立状态。
状态机：pending → active（批准）→ deleted（删除批准后立即不可读）
              └── rejected（审批被拒）

不变量：
- 存储位于系统临时目录（workspace 之外），永不进入 memory / governance / graph
- 仅文本类文件白名单（按扩展名 + UTF-8 可解码）；单文件 ≤ 1 MB；每项目 ≤ 20 份
- TTL 30 分钟，到期即焚；删除经 ApprovalStore，批准后**立即不可读**
- 读取（预览）只发生在批准之后，且只读 —— 没有任何编辑路径
"""
from __future__ import annotations

import json
import os
import re
import secrets
import tempfile
import time
from pathlib import Path
from typing import Any

ALLOWED_EXT = {
    "md", "txt", "py", "js", "mjs", "ts", "tsx", "json", "yml", "yaml",
    "csv", "html", "css", "toml", "ini", "log", "sh",
}
MAX_BYTES = 1_000_000
MAX_FILES_PER_PROJECT = 20
TTL_SECONDS = 30 * 60

_ID_RE = re.compile(r"fctx_[0-9a-f]{12}")
_SAFE_NAME = re.compile(r"[^\w.\-]+")

_STORE: "FileContextStore | None" = None


class FileContextError(Exception):
    def __init__(self, code: str, message: str, status_code: int = 422) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


def get_file_store() -> "FileContextStore":
    global _STORE
    if _STORE is None:
        _STORE = FileContextStore()
    return _STORE


def _ext_of(filename: str) -> str:
    m = re.search(r"\.([A-Za-z0-9]+)$", filename or "")
    return m.group(1).lower() if m else ""


class FileContextStore:
    def __init__(self, root: Path | None = None, ttl_seconds: int = TTL_SECONDS) -> None:
        self.root = Path(root) if root else Path(tempfile.gettempdir()) / f"ccb_files_{os.getpid()}"
        self.ttl_seconds = ttl_seconds
        self.root.mkdir(parents=True, exist_ok=True)

    # ---------- 内部 ----------

    def _meta_path(self, file_id: str) -> Path:
        return self.root / f"{file_id}.json"

    def _blob_path(self, file_id: str) -> Path:
        return self.root / f"{file_id}.txt"

    def _read_meta(self, file_id: str) -> dict[str, Any] | None:
        if not _ID_RE.fullmatch(file_id or ""):
            return None
        p = self._meta_path(file_id)
        if not p.exists():
            return None
        try:
            meta = json.loads(p.read_text(encoding="utf-8"))
            return meta if isinstance(meta, dict) else None
        except (OSError, json.JSONDecodeError):
            return None

    def _write_meta(self, meta: dict[str, Any]) -> None:
        self._meta_path(meta["id"]).write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")

    def _purge_expired(self) -> None:
        now = time.time()
        for meta_file in list(self.root.glob("*.json")):
            try:
                meta = json.loads(meta_file.read_text(encoding="utf-8"))
                if meta.get("status") != "deleted" and float(meta.get("expires_at", 0)) <= now:
                    self._remove(str(meta.get("id", meta_file.stem)))
            except (OSError, json.JSONDecodeError, TypeError, ValueError):
                self._remove(meta_file.stem)

    def _remove(self, file_id: str) -> None:
        for p in (self._meta_path(file_id), self._blob_path(file_id)):
            try:
                p.unlink(missing_ok=True)
            except OSError:
                pass

    # ---------- 对外 ----------

    def register(self, project: str, filename: str, content: str) -> dict[str, Any]:
        """登记一个文件（多文件上传 = 逐个登记，彼此完全独立）。"""
        self._purge_expired()
        if not project or "/" in project or "\\" in project or project in {".", ".."}:
            raise FileContextError("invalid_project", "非法项目名")
        ext = _ext_of(filename)
        if ext not in ALLOWED_EXT:
            raise FileContextError(
                "unsupported_file", f"仅允许文本类文件：{', '.join(sorted(ALLOWED_EXT))}"
            )
        data = content.encode("utf-8")
        if len(data) > MAX_BYTES:
            raise FileContextError("too_large", "文件超过 1 MB 上限", 413)

        alive = sum(
            1
            for mf in self.root.glob("*.json")
            if (lambda m: m.get("project") == project and m.get("status") in {"pending", "active"})(
                json.loads(mf.read_text(encoding="utf-8"))
            )
        )
        if alive >= MAX_FILES_PER_PROJECT:
            raise FileContextError("too_many_files", f"每项目最多 {MAX_FILES_PER_PROJECT} 份临时文件")

        file_id = "fctx_" + secrets.token_hex(6)
        now = time.time()
        meta = {
            "id": file_id,
            "project": project,
            "filename": (_SAFE_NAME.sub("_", os.path.basename(filename or "file"))[:80] or "file"),
            "ext": ext,
            "size": len(data),
            "status": "pending",
            "created_at": now,
            "expires_at": now + self.ttl_seconds,
        }
        self._blob_path(file_id).write_bytes(data)
        self._write_meta(meta)
        return meta

    def activate(self, file_id: str) -> bool:
        meta = self._read_meta(file_id)
        if meta is None or meta.get("status") != "pending":
            return False
        meta["status"] = "active"
        self._write_meta(meta)
        return True

    def mark_rejected(self, file_id: str) -> bool:
        meta = self._read_meta(file_id)
        if meta is None or meta.get("status") != "pending":
            return False
        meta["status"] = "rejected"
        self._write_meta(meta)
        self._blob_path(file_id).unlink(missing_ok=True)  # 拒绝即销毁内容
        return True

    def get(self, file_id: str, *, project: str) -> dict[str, Any] | None:
        """跨项目按不存在处理，不泄露存在性。"""
        self._purge_expired()
        meta = self._read_meta(file_id)
        if meta is None or meta.get("project") != project:
            return None
        return meta

    def read(self, file_id: str, *, project: str) -> str:
        """只读预览：仅 active 且未过期；删除后立即失败。"""
        meta = self.get(file_id, project=project)
        if meta is None:
            raise FileContextError("file_not_found", "文件不存在、已过期或不属于该项目", 404)
        if meta["status"] == "pending":
            raise FileContextError("file_not_approved", "文件尚未获得人工批准", 409)
        if meta["status"] == "rejected":
            raise FileContextError("file_rejected", "文件审批已被拒绝", 409)
        if meta["status"] == "deleted":
            raise FileContextError("file_deleted", "文件已删除，不可再读取", 404)
        try:
            return self._blob_path(file_id).read_text(encoding="utf-8")
        except OSError as exc:
            raise FileContextError("file_deleted", "文件已删除，不可再读取", 404) from exc

    def delete(self, file_id: str) -> bool:
        """删除批准后的执行动作：内容立即不可读，meta 保留 deleted 状态供列表展示。"""
        meta = self._read_meta(file_id)
        if meta is None:
            return False
        try:
            self._blob_path(file_id).unlink(missing_ok=True)
        except OSError:
            pass
        meta["status"] = "deleted"
        self._write_meta(meta)
        return True

    def status(self) -> dict[str, Any]:
        self._purge_expired()
        counts = {"pending": 0, "active": 0, "rejected": 0, "deleted": 0}
        for meta_file in self.root.glob("*.json"):
            try:
                st = json.loads(meta_file.read_text(encoding="utf-8")).get("status")
            except (OSError, json.JSONDecodeError):
                continue
            if st in counts:
                counts[st] += 1
        return {
            "storage": "temporary（系统临时目录，位于 workspace 之外）",
            "allowed_extensions": sorted(ALLOWED_EXT),
            "max_bytes": MAX_BYTES,
            "max_files_per_project": MAX_FILES_PER_PROJECT,
            "ttl_minutes": self.ttl_seconds // 60,
            "counts": counts,
            "rules": [
                "each file has its own approval",
                "delete requires approval; unreadable immediately after",
                "preview is read-only; search stays client-side",
                "never written to memory / governance / graph",
            ],
        }
