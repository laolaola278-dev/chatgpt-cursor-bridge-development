"""沙箱：唯一的路径入口。任何逃逸 workspace 的路径都会被拒绝。"""
from __future__ import annotations

from pathlib import Path


class SandboxViolation(Exception):
    """路径逃逸 workspace 沙箱。"""


def resolve_within(root: Path, rel: str) -> Path:
    """把用户传入的相对路径解析为 workspace 内的绝对路径。

    规则：
    - 空路径拒绝
    - 前导 "/" 与 "\\" 一律剥掉（不接受绝对路径）
    - 解析后必须仍在 root 之内，否则抛 SandboxViolation
    """
    root_resolved = root.resolve()
    cleaned = (rel or "").strip().lstrip("/").lstrip("\\")
    if not cleaned:
        raise SandboxViolation("empty path")
    candidate = (root_resolved / cleaned).resolve()
    if candidate != root_resolved and root_resolved not in candidate.parents:
        raise SandboxViolation(f"path escapes workspace: {rel!r}")
    return candidate
