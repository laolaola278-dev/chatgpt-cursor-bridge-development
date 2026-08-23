"""Pydantic 请求/响应模型——唯一的数据契约。"""
from __future__ import annotations

from pydantic import BaseModel, Field


class FileWriteRequest(BaseModel):
    path: str = Field(..., min_length=1, description="相对 workspace 的路径")
    content: str = ""


class FileCreateRequest(BaseModel):
    path: str = Field(..., min_length=1)
    content: str = ""


class FileDeleteRequest(BaseModel):
    path: str = Field(..., min_length=1)


class PatchHunk(BaseModel):
    """简化 patch 模型：精确子串替换（old 必须在文件中存在，替换第一处）。"""

    old: str = Field(..., min_length=1)
    new: str


class PatchApplyRequest(BaseModel):
    path: str = Field(..., min_length=1)
    hunks: list[PatchHunk] = Field(..., min_length=1)
