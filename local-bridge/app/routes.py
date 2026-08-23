"""全部 HTTP 端点。

写操作只产生审批请求（HTTP 202 pending），绝不直接写盘；
批准之后由 _execute() 这条唯一路径执行，全程审计。
"""
from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Query
from fastapi.responses import JSONResponse

from app.core.audit import AuditLogger
from app.core.config import settings
from app.core.permissions import LEVEL_0, LEVEL_1, ApprovalStore
from app.models import (
    FileCreateRequest,
    FileDeleteRequest,
    FileWriteRequest,
    PatchApplyRequest,
)
from app.services import BridgeError, FileService, ResourceNotFound

router = APIRouter()


# 依赖按请求构造，workspace 路径变化（例如测试）即时生效
def get_files() -> FileService:
    return FileService(settings.workspace, settings.max_read_bytes, settings.max_tree_nodes)


def get_approvals() -> ApprovalStore:
    return ApprovalStore(settings.permissions_dir / "approvals.json")


def get_audit() -> AuditLogger:
    return AuditLogger(settings.logs_dir)


def _fail(exc: BridgeError) -> JSONResponse:
    return JSONResponse(status_code=exc.status_code, content={"error": exc.message})


def _enqueue(action: str, payload: dict[str, Any]) -> JSONResponse:
    """LEVEL_1 写请求：只登记审批，不执行。"""
    approvals = get_approvals()
    item = approvals.create(action, payload)
    get_audit().record(action, LEVEL_1, "pending", approval_id=item["id"], risk=item["risk"])
    return JSONResponse(
        status_code=202,
        content={
            "status": "pending",
            "approval_id": item["id"],
            "risk": item["risk"],
            "message": "已登记，等待人工批准；未执行任何写入。",
        },
    )


def _execute(approved_item: dict[str, Any]) -> dict[str, Any]:
    """受控执行器：唯一写盘路径，只在批准之后运行。"""
    files = get_files()
    action = approved_item["action"]
    payload = approved_item["payload"]
    if action == "file.write":
        files.write(payload["path"], payload["content"])
        return {"written": payload["path"]}
    if action == "file.create":
        files.create(payload["path"], payload["content"])
        return {"created": payload["path"]}
    if action == "file.delete":
        files.delete(payload["path"])
        return {"deleted": payload["path"]}
    if action == "patch.apply":
        return files.apply_patch(PatchApplyRequest(**payload))
    if action == "image.upload":
        # Phase 36：批准后激活临时图片；图片若已被删除则静默跳过
        from app.images import get_image_store

        activated = get_image_store().activate(payload["image_id"])
        return {"activated": payload["image_id"]} if activated else {"skipped": "image_deleted"}
    if action == "filectx.upload":
        # Phase 37：批准后激活临时文件
        from app.files_context import get_file_store

        activated = get_file_store().activate(payload["file_id"])
        return {"activated": payload["file_id"]} if activated else {"skipped": "file_gone"}
    if action == "filectx.delete":
        # Phase 37：批准删除 → 立即不可读
        from app.files_context import get_file_store

        get_file_store().delete(payload["file_id"])
        return {"deleted": payload["file_id"]}
    raise BridgeError(f"unknown action: {action}")


# ---------------- LEVEL_0 读操作 ----------------

@router.get("/health")
def health() -> dict[str, Any]:
    get_audit().record("health", LEVEL_0, "ok")
    return {
        "status": "ok",
        "service": "chatgpt-cursor-bridge-local",
        "version": "0.1.0",
        "phase": 1,
        "workspace": str(settings.workspace),
    }


@router.get("/workspace/list")
def workspace_list() -> dict[str, Any]:
    get_audit().record("workspace.list", LEVEL_0, "ok")
    projects = get_files().list_projects()
    return {"projects": projects, "count": len(projects)}


@router.get("/project/tree")
def project_tree(project: str = Query(..., min_length=1)) -> Any:
    try:
        tree = get_files().project_tree(project)
    except BridgeError as exc:
        get_audit().record("project.tree", LEVEL_0, "error", project=project)
        return _fail(exc)
    get_audit().record("project.tree", LEVEL_0, "ok", project=project, nodes=len(tree["nodes"]))
    return tree


@router.get("/file/read")
def file_read(path: str = Query(..., min_length=1)) -> Any:
    try:
        result = get_files().read(path)
    except BridgeError as exc:
        get_audit().record("file.read", LEVEL_0, "error", path=path)
        return _fail(exc)
    get_audit().record("file.read", LEVEL_0, "ok", path=path, size=result["size"])
    return result


# ---------------- LEVEL_1 写操作：只入队 ----------------

@router.post("/file/write")
def file_write(req: FileWriteRequest) -> JSONResponse:
    return _enqueue("file.write", req.model_dump())


@router.post("/file/create")
def file_create(req: FileCreateRequest) -> JSONResponse:
    return _enqueue("file.create", req.model_dump())


@router.post("/file/delete")
def file_delete(req: FileDeleteRequest) -> JSONResponse:
    return _enqueue("file.delete", req.model_dump())


@router.post("/patch/apply")
def patch_apply(req: PatchApplyRequest) -> JSONResponse:
    return _enqueue("patch.apply", req.model_dump())


# ---------------- 审批决策（人工入口） ----------------

@router.get("/approvals")
def list_approvals() -> dict[str, Any]:
    return {"pending": get_approvals().pending()}


@router.post("/approvals/{approval_id}/approve")
def approve(approval_id: str) -> Any:
    approvals = get_approvals()
    item = approvals.get(approval_id)
    if item is None:
        return _fail(ResourceNotFound(f"approval not found: {approval_id}"))
    if item["status"] != "pending":
        return _fail(BridgeError(f"approval already decided: {item['status']}", 409))
    decided = approvals.decide(approval_id, approved=True)
    try:
        result = _execute(decided)
    except BridgeError as exc:
        # 已批准但执行失败（例如目标已存在）：记录失败，不重试
        get_audit().record(decided["action"], LEVEL_1, "failed", approval_id=approval_id)
        return _fail(exc)
    get_audit().record(decided["action"], LEVEL_1, "executed", approval_id=approval_id)
    return {"status": "executed", "approval_id": approval_id, "result": result}


@router.post("/approvals/{approval_id}/reject")
def reject(approval_id: str) -> Any:
    approvals = get_approvals()
    item = approvals.get(approval_id)
    if item is None:
        return _fail(ResourceNotFound(f"approval not found: {approval_id}"))
    if item["status"] != "pending":
        return _fail(BridgeError(f"approval already decided: {item['status']}", 409))
    approvals.decide(approval_id, approved=False)
    if item["action"] == "filectx.upload":
        # Phase 37：上传被拒 → 文件状态 rejected，内容立即销毁
        from app.files_context import get_file_store

        get_file_store().mark_rejected(item["payload"]["file_id"])
    get_audit().record(item["action"], LEVEL_1, "rejected", approval_id=approval_id)
    return {"status": "rejected", "approval_id": approval_id}


# ---------------- 审计（只读 · 供 Web Preview） ----------------

@router.get("/audit/tail")
def audit_tail(limit: int = Query(20, ge=1, le=200)) -> dict[str, Any]:
    """最近 N 条审计记录（JSONL 尾部）。高频只读，自身不记审计。"""
    path = settings.logs_dir / "audit.jsonl"
    lines: list[str] = []
    if path.exists():
        lines = path.read_text(encoding="utf-8").splitlines()[-limit:]
    entries: list[dict[str, Any]] = []
    for line in lines:
        line = line.strip()
        if not line:
            continue
        try:
            entries.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    return {"count": len(entries), "entries": entries}


# ---------------- Phase 42 · Readiness ----------------

@router.get("/ready")
def ready() -> JSONResponse:
    """Readiness 探针（与 /health 的 Liveness 区分）。

    - /health：进程活着即 200
    - /ready：配置 / 目录 / 持久化 / Provider 子系统全部可用才 ready；
      配置或目录失效 → not_ready(503)，避免半失效服务继续接客。
    响应只含状态与安全问题码：无 Secret、无完整路径、无 traceback。
    """
    report = settings.validate()
    directory_ok = not any(
        p in {"WORKSPACE_ROOT_INVALID", "MEMORY_ROOT_INVALID", "WORKFLOW_ROOT_INVALID",
              "ROLLBACK_ROOT_INVALID", "LOG_PATH_INVALID"}
        for p in report["problems"]
    )
    config_ok = not any(
        p in {"BRIDGE_PORT_INVALID", "MAX_FILE_SIZE_INVALID", "TEST_TIMEOUT_INVALID"}
        for p in report["problems"]
    )
    checks = {
        "configuration": "ok" if config_ok else "failed",
        "directories": "ok" if directory_ok else "failed",
        "persistence": "ok" if "LOG_PATH_INVALID" not in report["problems"] else "failed",
        # 本地 mock Gateway 始终就绪；真实部署中 Provider 未配置 → degraded（进程不算死亡）
        "providers": "ready-local-mock",
    }
    status = "ready" if (config_ok and directory_ok) else "not_ready"
    return JSONResponse(
        status_code=200 if status == "ready" else 503,
        content={"status": status, "checks": checks, "problems": report["problems"]},
    )
