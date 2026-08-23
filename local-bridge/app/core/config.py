"""全局配置 + 启动配置校验（Phase 42 · Task 4）。

校验只产出**安全问题码**：不含 Secret、不含完整路径、不含 traceback。
任何配置项失效都在 /ready 中暴露为 not_ready，而不是启动一个半失效服务。
"""
from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parents[2]  # local-bridge/
REPO_ROOT = BASE_DIR.parent


class Settings:
    """从环境变量读取默认值；workspace 默认指向仓库根下的 workspace/。"""

    def __init__(self) -> None:
        self.host: str = os.environ.get("CCB_HOST", "127.0.0.1")
        self.port: int = int(os.environ.get("CCB_PORT", "8765"))
        self.workspace: Path = Path(
            os.environ.get("CCB_WORKSPACE", str(REPO_ROOT / "workspace"))
        )
        self.max_read_bytes: int = 1_000_000  # 单文件读取上限（1 MB）
        self.max_tree_nodes: int = 500        # 项目树节点上限
        # Phase 42：显式配置面（缺失时给出安全错误码，而不是半失效启动）
        self.max_file_size_mb: int = int(os.environ.get("CCB_MAX_FILE_SIZE_MB", "1"))
        self.test_timeout_seconds: int = int(os.environ.get("CCB_TEST_TIMEOUT_SECONDS", "300"))
        self.provider_base_url: str = os.environ.get("CCB_PROVIDER_BASE_URL", "")

    @property
    def projects_dir(self) -> Path:
        return self.workspace / "projects"

    @property
    def memory_dir(self) -> Path:
        return self.workspace / "memory"

    @property
    def permissions_dir(self) -> Path:
        return self.workspace / "permissions"

    @property
    def logs_dir(self) -> Path:
        return self.workspace / "logs"

    @property
    def workflow_dir(self) -> Path:
        return self.workspace / "workflow"

    @property
    def rollback_dir(self) -> Path:
        return self.workspace / "rollback"

    def ensure_layout(self) -> None:
        """首次启动时补齐 workspace 子目录。"""
        for d in (
            self.projects_dir, self.memory_dir, self.permissions_dir,
            self.logs_dir, self.workflow_dir, self.rollback_dir,
        ):
            d.mkdir(parents=True, exist_ok=True)

    def validate(self) -> dict:
        """启动/就绪校验。problems 只含安全错误码（无路径、无 Secret）。

        API Key 不在此处处理：它只允许 Extension 输入 → Backend → AES-GCM 加密存储，
        配置校验永远接触不到密钥。
        """
        problems: list[str] = []
        if not (0 < self.port < 65536):
            problems.append("BRIDGE_PORT_INVALID")
        if self.max_file_size_mb <= 0:
            problems.append("MAX_FILE_SIZE_INVALID")
        if self.test_timeout_seconds <= 0:
            problems.append("TEST_TIMEOUT_INVALID")
        dir_checks = (
            (self.projects_dir, "WORKSPACE_ROOT_INVALID"),
            (self.memory_dir, "MEMORY_ROOT_INVALID"),
            (self.workflow_dir, "WORKFLOW_ROOT_INVALID"),
            (self.rollback_dir, "ROLLBACK_ROOT_INVALID"),
            (self.permissions_dir, "WORKSPACE_ROOT_INVALID"),
            (self.logs_dir, "LOG_PATH_INVALID"),
        )
        for directory, code in dir_checks:
            try:
                directory.mkdir(parents=True, exist_ok=True)
                probe = directory / ".ccb_probe"
                probe.write_text("ok", encoding="utf-8")
                probe.unlink(missing_ok=True)
            except OSError:
                if code not in problems:
                    problems.append(code)
        return {"ok": not problems, "problems": problems}


settings = Settings()
