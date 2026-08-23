"""业务服务层：全部磁盘 I/O 集中在这里，且全部发生在沙箱之内。"""
from __future__ import annotations

from pathlib import Path
from typing import Any

from app.core.sandbox import SandboxViolation, resolve_within
from app.models import PatchApplyRequest


class BridgeError(Exception):
    """携带 HTTP 状态码的业务错误。"""

    def __init__(self, message: str, status_code: int = 422) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code


class ResourceNotFound(BridgeError):
    def __init__(self, message: str) -> None:
        super().__init__(message, 404)


class FileService:
    def __init__(self, workspace: Path, max_read_bytes: int, max_tree_nodes: int = 500) -> None:
        self.workspace = workspace
        self.max_read_bytes = max_read_bytes
        self.max_tree_nodes = max_tree_nodes

    def _resolve(self, rel: str) -> Path:
        try:
            return resolve_within(self.workspace, rel)
        except SandboxViolation as exc:
            raise BridgeError(str(exc)) from exc

    # ---------- 读 ----------

    def list_projects(self) -> list[str]:
        root = self.workspace / "projects"
        if not root.exists():
            return []
        return sorted(p.name for p in root.iterdir() if p.is_dir())

    def project_tree(self, project: str) -> dict[str, Any]:
        root = self._resolve(f"projects/{project}")
        if not root.is_dir():
            raise ResourceNotFound(f"project not found: {project}")
        nodes: list[dict[str, Any]] = []
        truncated = False

        def walk(dir_path: Path, prefix: str) -> None:
            nonlocal truncated
            for child in sorted(dir_path.iterdir(), key=lambda p: (p.is_file(), p.name)):
                if len(nodes) >= self.max_tree_nodes:
                    truncated = True
                    return
                rel = f"{prefix}/{child.name}"
                if child.is_dir():
                    nodes.append({"path": rel, "type": "dir"})
                    walk(child, rel)
                else:
                    nodes.append({"path": rel, "type": "file", "size": child.stat().st_size})

        walk(root, "")
        return {"project": project, "nodes": nodes, "truncated": truncated}

    def read(self, rel: str) -> dict[str, Any]:
        target = self._resolve(rel)
        if not target.is_file():
            raise ResourceNotFound(f"file not found: {rel}")
        size = target.stat().st_size
        truncated = size > self.max_read_bytes
        content = target.read_bytes()[: self.max_read_bytes].decode("utf-8", errors="replace")
        return {"path": rel, "size": size, "truncated": truncated, "content": content}

    # ---------- 写（只在受控执行器中被调用） ----------

    def write(self, rel: str, content: str) -> None:
        target = self._resolve(rel)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")

    def create(self, rel: str, content: str) -> None:
        target = self._resolve(rel)
        if target.exists():
            raise BridgeError(f"file already exists: {rel}", 409)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")

    def delete(self, rel: str) -> None:
        target = self._resolve(rel)
        if not target.is_file():
            raise ResourceNotFound(f"file not found: {rel}")
        target.unlink()

    def apply_patch(self, req: PatchApplyRequest) -> dict[str, Any]:
        target = self._resolve(req.path)
        if not target.is_file():
            raise ResourceNotFound(f"file not found: {req.path}")
        content = target.read_text(encoding="utf-8")
        applied = 0
        for hunk in req.hunks:
            if hunk.old not in content:
                raise BridgeError(f"hunk #{applied + 1} not matched: {hunk.old[:40]!r}")
            content = content.replace(hunk.old, hunk.new, 1)
            applied += 1
        target.write_text(content, encoding="utf-8")
        return {"path": req.path, "applied_hunks": applied}
