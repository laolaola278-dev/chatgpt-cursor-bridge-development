"""Mock LLM Gateway（Phase 36 · Task 2 起，Phase 37 扩展 Continue 与 File Context）。

确定性本地模拟器：**绝不发起任何真实外部 Provider 调用**。

Provider 能力矩阵：
- openai    gpt-5 / gpt-4o                       vision=True  → image_url + data URL
- anthropic claude-sonnet-4-5 / claude-haiku-4-5 vision=True → base64 image block
- deepseek  deepseek-chat / deepseek-reasoner    vision=False → 受控拒绝

铁律：
- 不支持 Vision 时受控拒绝，**绝不自动切换模型或 Provider**
- Continue 模式不新增 User 消息、不重复已生成内容、沿用当前 Provider / Model
- api_key 是瞬时值：不进响应、不进审计、不进日志
- 响应只回传 sanitized request shape，不回传完整图片字节或文件内容
"""
from __future__ import annotations

import secrets
from typing import Any

from app.files_context import FileContextStore
from app.images import ImageStore

PROVIDERS: dict[str, dict[str, Any]] = {
    "openai": {
        "models": {"gpt-5": {"vision": True}, "gpt-4o": {"vision": True}},
        "transport": "openai.image_url",
    },
    "anthropic": {
        "models": {"claude-sonnet-4-5": {"vision": True}, "claude-haiku-4-5": {"vision": True}},
        "transport": "anthropic.image_block",
    },
    "deepseek": {
        "models": {"deepseek-chat": {"vision": False}, "deepseek-reasoner": {"vision": False}},
        "transport": "text-only",
    },
}

OMITTED = "<image bytes omitted>"
FILE_OMITTED = "<file content omitted>"


class GatewayError(Exception):
    def __init__(self, code: str, message: str, status_code: int = 422) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


class MockGateway:
    def __init__(self, images: ImageStore, files: FileContextStore) -> None:
        self.images = images
        self.files = files

    def describe(self) -> dict[str, Any]:
        return {
            "providers": [
                {
                    "id": pid,
                    "transport": spec["transport"],
                    "models": [
                        {"id": mid, "vision": m["vision"]} for mid, m in spec["models"].items()
                    ],
                }
                for pid, spec in PROVIDERS.items()
            ],
            "mode": "local deterministic mock — no real external provider is ever contacted",
            "unsupported_vision_policy": "controlled reject; never auto-switch model or provider",
        }

    def chat(
        self,
        *,
        project: str,
        provider: str,
        model: str,
        message: str = "",
        attached_image_ids: list[str] | None = None,
        attached_file_ids: list[str] | None = None,
        mode: str = "new",
        continue_of_chars: int | None = None,
        api_key: str | None = None,  # 仅接收，绝不回显、绝不落日志
    ) -> dict[str, Any]:
        if not provider or provider == "unconfigured":
            # Phase 34 统一错误词表：未配置 Provider → HTTP 400 + 固定安全文案
            raise GatewayError("provider_not_configured", "LLM provider is not configured.", 400)
        if mode not in {"new", "continue"}:
            raise GatewayError("mode_not_supported", "mode 只能是 new 或 continue", 422)
        attached_image_ids = attached_image_ids or []
        attached_file_ids = attached_file_ids or []

        spec = PROVIDERS.get(provider)
        if spec is None or model not in spec["models"]:
            raise GatewayError("model_not_supported", "不支持的 Provider 或模型", 422)
        vision: bool = spec["models"][model]["vision"]

        if mode == "new" and not message.strip():
            raise GatewayError("message_required", "新消息不能为空", 422)

        # 图片：存在 + 未过期 + 项目匹配 + 已批准
        resolved_images = []
        for image_id in attached_image_ids:
            meta = self.images.get(image_id, project=project)
            if meta is None:
                raise GatewayError("image_unavailable", "附加的图片不存在、已过期或不属于当前项目", 422)
            if meta["status"] != "active":
                raise GatewayError("image_not_approved", "附加的图片尚未获得人工批准", 409)
            resolved_images.append(meta)

        # 文件：同一套显式生命周期
        resolved_files = []
        for file_id in attached_file_ids:
            meta = self.files.get(file_id, project=project)
            if meta is None:
                raise GatewayError("file_unavailable", "附加的文件不存在、已过期或不属于当前项目", 422)
            if meta["status"] != "active":
                raise GatewayError("file_not_approved", "附加的文件尚未获得人工批准", 409)
            resolved_files.append(meta)

        if resolved_images and not vision:
            raise GatewayError(
                "vision_not_supported",
                f"{provider}/{model} 是文本模型，不支持图片。系统不会自动切换模型或 Provider。",
                422,
            )

        # 组装各 Provider 的请求形态（真实字节只在这一侧，不回传给调用方）
        for meta in resolved_images:
            url = self.images.data_url(meta["id"], project=project)
            if provider == "openai":
                _ = {"type": "image_url", "image_url": {"url": url}}
            elif provider == "anthropic":
                _ = {
                    "type": "image",
                    "source": {
                        "type": "base64",
                        "media_type": meta["media_type"],
                        "data": url.split(",", 1)[1],
                    },
                }
        for meta in resolved_files:
            _ = {"type": "file", "name": meta["filename"], "content": self.files.read(meta["id"], project=project)}

        reply = (
            "[mock continuation — extends the previous answer without repeating it; "
            "no external LLM provider was contacted]"
            if mode == "continue"
            else "[local deterministic mock reply — no external LLM provider was contacted]"
        )

        return {
            "status": "ok",
            # Phase 42 · requestId：随机 hex，不含 API Key / Prompt / 内容 / 路径
            "request_id": "req_" + secrets.token_hex(8),
            "provider": provider,
            "model": model,
            "mode": mode,
            "transport": spec["transport"],
            "images": [
                {"id": m["id"], "media_type": m["media_type"], "size": m["size"]}
                for m in resolved_images
            ],
            "files": [
                {"id": m["id"], "filename": m["filename"], "size": m["size"]}
                for m in resolved_files
            ],
            "request_shape": self._sanitized_shape(
                provider, model, message, resolved_images, resolved_files, mode, continue_of_chars
            ),
            "reply": reply,
            # 只读：任何修改仍只能以 Proposal 形式进入 ApprovalStore 等待人工批准
            "tool_proposals": [],
        }

    def _sanitized_shape(
        self,
        provider: str,
        model: str,
        message: str,
        resolved_images: list[dict[str, Any]],
        resolved_files: list[dict[str, Any]],
        mode: str,
        continue_of_chars: int | None,
    ) -> dict[str, Any]:
        shape: dict[str, Any] = {"provider": provider, "model": model, "mode": mode, "content": []}
        if mode == "continue":
            # Continue：没有新的 User 文本 part —— 不创建额外 User 消息
            shape["content"].append({"type": "continuation", "of_chars": continue_of_chars or 0})
        else:
            shape["content"].append({"type": "text", "chars": len(message)})
        for meta in resolved_images:
            if provider == "openai":
                shape["content"].append(
                    {
                        "type": "image_url",
                        "url_prefix": "data:" + meta["media_type"] + ";base64,",
                        "payload": OMITTED,
                        "bytes": meta["size"],
                    }
                )
            elif provider == "anthropic":
                shape["content"].append(
                    {
                        "type": "image",
                        "source": {
                            "type": "base64",
                            "media_type": meta["media_type"],
                            "data": OMITTED,
                            "bytes": meta["size"],
                        },
                    }
                )
        for meta in resolved_files:
            shape["content"].append(
                {
                    "type": "file",
                    "filename": meta["filename"],
                    "chars": meta["size"],
                    "content": FILE_OMITTED,
                }
            )
        return shape
