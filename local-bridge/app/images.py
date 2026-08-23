"""Temporary Image Context（Phase 36 · Task 1）。

生命周期：
    Upload → ApprovalStore → Human Approval → Temporary Image Context
           → User explicitly attaches → LLM Gateway

不变量：
- 存储位于系统临时目录，**不在 workspace/ 内**，永不进入 memory / governance / graph
- 类型白名单按内容（魔数）判定：PNG / JPEG / WEBP；扩展名说了不算
- 单张上限 5 MB；TTL 30 分钟，到期即焚
- 删除后立即不可读取（blob 与 meta 同时 unlink）
- 未批准的图片任何 API 都读不到，也不能被附加进 Chat
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import secrets
import tempfile
import time
from pathlib import Path
from typing import Any

MAX_BYTES = 5 * 1024 * 1024
TTL_SECONDS = 30 * 60

MEDIA_TYPES = {"png": "image/png", "jpeg": "image/jpeg", "webp": "image/webp"}
_SAFE_NAME = re.compile(r"[^\w.\-]+")
_ID_RE = re.compile(r"img_[0-9a-f]{12}")

_STORE: "ImageStore | None" = None


class ImageError(Exception):
    def __init__(self, code: str, message: str, status_code: int = 422) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


def detect_kind(data: bytes) -> str | None:
    """按内容魔数识别类型，而不是相信文件名。"""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


def get_image_store() -> "ImageStore":
    global _STORE
    if _STORE is None:
        _STORE = ImageStore()
    return _STORE


class ImageStore:
    """临时图片存储：项目级隔离、TTL、删除立即失效。"""

    def __init__(self, root: Path | None = None, ttl_seconds: int = TTL_SECONDS) -> None:
        self.root = Path(root) if root else Path(tempfile.gettempdir()) / f"ccb_images_{os.getpid()}"
        self.ttl_seconds = ttl_seconds
        self.root.mkdir(parents=True, exist_ok=True)

    # ---------- 内部 ----------

    def _meta_path(self, image_id: str) -> Path:
        return self.root / f"{image_id}.json"

    def _blob_path(self, image_id: str) -> Path:
        return self.root / f"{image_id}.bin"

    def _remove_files(self, image_id: str) -> None:
        for p in (self._meta_path(image_id), self._blob_path(image_id)):
            try:
                p.unlink(missing_ok=True)
            except OSError:
                pass

    def _purge_expired(self) -> None:
        now = time.time()
        for meta_file in list(self.root.glob("*.json")):
            try:
                meta = json.loads(meta_file.read_text(encoding="utf-8"))
                if float(meta.get("expires_at", 0)) <= now:
                    self._remove_files(str(meta.get("id", meta_file.stem)))
            except (OSError, json.JSONDecodeError, TypeError, ValueError):
                self._remove_files(meta_file.stem)

    def _read_meta(self, image_id: str) -> dict[str, Any] | None:
        if not _ID_RE.fullmatch(image_id or ""):
            return None
        p = self._meta_path(image_id)
        if not p.exists():
            return None
        try:
            meta = json.loads(p.read_text(encoding="utf-8"))
            return meta if isinstance(meta, dict) else None
        except (OSError, json.JSONDecodeError):
            return None

    # ---------- 对外 ----------

    def register(self, project: str, filename: str, data: bytes) -> dict[str, Any]:
        """登记上传。返回的 meta 状态为 pending —— 批准前任何读路径都拿不到内容。"""
        self._purge_expired()
        if not project or "/" in project or "\\" in project or project in {".", ".."}:
            raise ImageError("invalid_project", "非法项目名")
        kind = detect_kind(data)
        if kind is None:
            raise ImageError(
                "unsupported_type", "仅允许 PNG / JPEG / WEBP（按内容魔数判定，与扩展名无关）"
            )
        if len(data) > MAX_BYTES:
            raise ImageError("too_large", "图片超过 5 MB 上限", 413)

        image_id = "img_" + secrets.token_hex(6)
        now = time.time()
        meta = {
            "id": image_id,
            "project": project,
            "filename": (_SAFE_NAME.sub("_", os.path.basename(filename or "image"))[:80] or "image"),
            "kind": kind,
            "media_type": MEDIA_TYPES[kind],
            "size": len(data),
            "sha256": hashlib.sha256(data).hexdigest(),
            "status": "pending",
            "created_at": now,
            "expires_at": now + self.ttl_seconds,
        }
        self._blob_path(image_id).write_bytes(data)
        self._meta_path(image_id).write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
        return meta

    def activate(self, image_id: str) -> bool:
        """人工批准后调用。图片若已被删除则静默 no-op 返回 False。"""
        meta = self._read_meta(image_id)
        if meta is None:
            return False
        meta["status"] = "active"
        self._meta_path(image_id).write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
        return True

    def get(self, image_id: str, *, project: str) -> dict[str, Any] | None:
        """project 不匹配时按「不存在」处理（不泄露其他项目图片的存在性）。"""
        self._purge_expired()
        meta = self._read_meta(image_id)
        if meta is None or meta.get("project") != project:
            return None
        return meta

    def data_url(self, image_id: str, *, project: str) -> str:
        meta = self.get(image_id, project=project)
        if meta is None:
            raise ImageError("image_not_found", "图片不存在或已过期", 404)
        if meta["status"] != "active":
            raise ImageError("image_not_approved", "图片尚未获得人工批准", 409)
        try:
            data = self._blob_path(image_id).read_bytes()
        except OSError as exc:
            raise ImageError("image_not_found", "图片不存在或已过期", 404) from exc
        return "data:" + meta["media_type"] + ";base64," + base64.b64encode(data).decode("ascii")

    def delete(self, image_id: str) -> bool:
        """立即删除：本调用返回后，任何路径都不可再读取。"""
        existed = self._meta_path(image_id).exists()
        self._remove_files(image_id)
        return existed

    def status(self) -> dict[str, Any]:
        self._purge_expired()
        pending = active = 0
        for meta_file in self.root.glob("*.json"):
            try:
                st = json.loads(meta_file.read_text(encoding="utf-8")).get("status")
            except (OSError, json.JSONDecodeError):
                continue
            if st == "pending":
                pending += 1
            elif st == "active":
                active += 1
        return {
            "storage": "temporary（系统临时目录，位于 workspace 之外）",
            "supported": ["png", "jpeg", "webp"],
            "max_bytes": MAX_BYTES,
            "ttl_minutes": self.ttl_seconds // 60,
            "pending": pending,
            "active": active,
            "rules": [
                "no auto upload",
                "no permanent storage",
                "unreadable immediately after deletion",
                "never written to memory / governance / graph",
            ],
        }
