"""L3 macOS Native GUI Atomic Client + smart_click (AX semantic first -> Vision fallback)."""

from __future__ import annotations

from typing import Any

import httpx

from app.capabilities.ai_client import CloudAIClient
from app.capabilities.vision_brain import (
    AgentBrain,
    DiagnosisResult,
    VisionGrounder,
    VisionGrounderError,
    VisionLocateResult,
)
from app.config import get_bridge_token, get_native_bridge_url


class EmergencyStopTriggeredError(RuntimeError):
    """Raised immediately when Swift NativeGuiBridge returns HTTP 423 Locked."""


class NativeBridgeUnavailableError(RuntimeError):
    """Raised when Swift NativeGuiBridge URL is not configured or unreachable."""


class L3GuiCapability:
    """Async client over all 8 Swift NativeGuiBridge endpoints + smart_click."""

    def __init__(
        self,
        *,
        ai_client: CloudAIClient | None = None,
        brain: AgentBrain | None = None,
        native_url: str | None = None,
        bridge_token: str | None = None,
    ) -> None:
        self._native_url = native_url
        self._token = bridge_token
        self._ai = ai_client or CloudAIClient(allow_cloud_ai=True)
        self._brain = brain or AgentBrain(self._ai)
        self._grounder = self._brain.grounder

    @property
    def base_url(self) -> str | None:
        return (self._native_url or get_native_bridge_url() or "").rstrip("/") or None

    @property
    def token(self) -> str:
        return self._token or get_bridge_token()

    def is_available(self) -> bool:
        return bool(self.base_url)

    async def _request(
        self,
        method: str,
        path: str,
        *,
        json_body: dict[str, Any] | None = None,
        timeout: float = 15.0,
    ) -> dict[str, Any]:
        base = self.base_url
        if not base:
            raise NativeBridgeUnavailableError(
                "未检测到 macOS 原生桥接服务（DAWN_NATIVE_BRIDGE_URL 未注入），请在 Mac 版 Nova 桌面端中运行"
            )
        headers = {"Authorization": f"Bearer {self.token}"}
        # IMPORTANT: trust_env=False so loopback calls never route through macOS SOCKS/HTTP proxy
        async with httpx.AsyncClient(trust_env=False, timeout=timeout) as client:
            try:
                resp = await client.request(method, f"{base}{path}", headers=headers, json=json_body)
            except httpx.RequestError as exc:
                raise NativeBridgeUnavailableError(f"无法连接 macOS 原生桥接服务：{exc}") from exc

        if resp.status_code == 423:
            raise EmergencyStopTriggeredError("已触发 50ms 物理急停，原生操控写操作已被内核锁定（423 Locked）")

        data: dict[str, Any] = {}
        try:
            parsed = resp.json()
            if isinstance(parsed, dict):
                data = parsed
        except Exception:
            pass

        if resp.status_code >= 400:
            code = data.get("code") or f"HTTP_{resp.status_code}"
            msg = data.get("message") or data.get("error") or resp.text or f"原生桥接错误 ({resp.status_code})"
            raise RuntimeError(f"[{code}] {msg}")
        return data

    # --- Permissions & E-Stop ---

    async def get_permissions(self) -> dict[str, Any]:
        if not self.is_available():
            return {
                "available": False,
                "accessibility": False,
                "screen_recording": False,
                "estop_armed": False,
                "estop_frozen": False,
            }
        try:
            res = await self._request("GET", "/native/permissions", timeout=4.0)
            res["available"] = True
            return res
        except Exception as exc:
            return {
                "available": False,
                "accessibility": False,
                "screen_recording": False,
                "estop_armed": False,
                "estop_frozen": False,
                "error": str(exc),
            }

    async def open_privacy_settings(self, target: str) -> dict[str, Any]:
        return await self._request("POST", "/native/open-privacy-settings", json_body={"target": target})

    async def arm_estop(self, mode: str = "l3") -> dict[str, Any]:
        if not self.is_available():
            return {"ok": False, "skipped": True}
        return await self._request("POST", "/native/estop/arm", json_body={"mode": mode})

    async def disarm_estop(self) -> dict[str, Any]:
        if not self.is_available():
            return {"ok": False, "skipped": True}
        return await self._request("POST", "/native/estop/disarm", json_body={})

    async def trigger_estop_freeze(self) -> dict[str, Any]:
        if not self.is_available():
            return {"ok": False, "skipped": True}
        return await self._request("POST", "/native/estop/trigger", json_body={})

    # --- 8 Atomic GUI Endpoints ---

    async def activate_app(
        self,
        *,
        bundle_id: str | None = None,
        app_name: str | None = None,
        wait_ms: int = 400,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"wait_ms": wait_ms}
        if bundle_id:
            payload["bundle_id"] = bundle_id
        if app_name:
            payload["app_name"] = app_name
        return await self._request("POST", "/native/activate-app", json_body=payload)

    async def ax_tree(
        self,
        *,
        pid: int | None = None,
        max_depth: int = 4,
        max_nodes: int = 120,
        roles: list[str] | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"max_depth": max_depth, "max_nodes": max_nodes}
        if pid is not None:
            payload["pid"] = pid
        if roles:
            payload["roles"] = roles
        return await self._request("POST", "/native/ax-tree", json_body=payload)

    async def ax_assert(
        self,
        *,
        app_name_contains: str | None = None,
        window_title_contains: str | None = None,
        must_exist: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {}
        if app_name_contains is not None:
            payload["app_name_contains"] = app_name_contains
        if window_title_contains is not None:
            payload["window_title_contains"] = window_title_contains
        if must_exist is not None:
            payload["must_exist"] = must_exist
        return await self._request("POST", "/native/ax-assert", json_body=payload)

    async def ax_action(
        self,
        *,
        action: str,
        pid: int | None = None,
        node_path: str | None = None,
        match: dict[str, Any] | None = None,
        value: str | None = None,
        readback_verify: bool = False,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"action": action, "readback_verify": readback_verify}
        if pid is not None:
            payload["pid"] = pid
        if node_path:
            payload["node_path"] = node_path
        if match:
            payload["match"] = match
        if value is not None:
            payload["value"] = value
        return await self._request("POST", "/native/ax-action", json_body=payload)

    async def click_relative(
        self,
        rx: float,
        ry: float,
        *,
        click_type: str = "click",
        use_front_window: bool = True,
    ) -> dict[str, Any]:
        return await self._request(
            "POST",
            "/native/input-action",
            json_body={
                "action": click_type,
                "rx": float(rx),
                "ry": float(ry),
                "use_front_window": use_front_window,
            },
        )

    async def double_click_relative(self, rx: float, ry: float, *, use_front_window: bool = True) -> dict[str, Any]:
        return await self.click_relative(rx, ry, click_type="double_click", use_front_window=use_front_window)

    async def right_click_relative(self, rx: float, ry: float, *, use_front_window: bool = True) -> dict[str, Any]:
        return await self.click_relative(rx, ry, click_type="right_click", use_front_window=use_front_window)

    async def scroll(self, rx: float, ry: float, dx: int = 0, dy: int = -120) -> dict[str, Any]:
        return await self._request(
            "POST",
            "/native/input-action",
            json_body={"action": "scroll", "rx": float(rx), "ry": float(ry), "dx": int(dx), "dy": int(dy)},
        )

    async def hotkey(self, keys: list[str]) -> dict[str, Any]:
        return await self._request("POST", "/native/input-action", json_body={"action": "hotkey", "keys": keys})

    async def paste_text(self, text: str, *, restore_clipboard: bool = True) -> dict[str, Any]:
        return await self._request(
            "POST",
            "/native/input-action",
            json_body={
                "action": "paste_text",
                "text": text,
                "restore_clipboard": restore_clipboard,
            },
        )

    async def capture_window(
        self,
        *,
        pid: int | None = None,
        app_name: str | None = None,
        max_width: int = 1440,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"max_width": max_width}
        if pid is not None:
            payload["pid"] = pid
        if app_name:
            payload["app_name"] = app_name
        return await self._request("POST", "/native/capture-window", json_body=payload, timeout=20.0)

    # --- Vision Locate & High-Level smart_click ---

    async def vision_locate(
        self,
        image_base64: str,
        target_description: str,
        *,
        min_confidence: float = 0.80,
    ) -> VisionLocateResult:
        return await self._grounder.vision_locate(
            image_base64=image_base64,
            target_description=target_description,
            min_confidence=min_confidence,
        )

    async def diagnose_window(
        self,
        app_name: str,
        *,
        goal: str,
        pid: int | None = None,
        recent_history: list[dict[str, Any]] | None = None,
        skill_rules: str = "",
        min_confidence: float = 0.65,
    ) -> DiagnosisResult:
        """Capture native app window screenshot and invoke shared AgentBrain for root-cause diagnosis."""
        cap = await self.capture_window(pid=pid, app_name=app_name)
        img_b64 = str(cap.get("image_base64", ""))
        observation = {
            "app_name": app_name,
            "pid": pid,
            "window_title": str(cap.get("window_title") or ""),
            "dialogs": [],
        }
        return await self._brain.diagnose(
            observation,
            goal=goal,
            recent_history=recent_history,
            skill_rules=skill_rules,
            screenshot_base64=img_b64 or None,
            mime_type="image/png",
            min_confidence=min_confidence,
        )

    async def smart_click(
        self,
        app_name: str,
        *,
        bundle_id: str | None = None,
        ax_match: dict[str, Any] | None = None,
        vision_desc: str | None = None,
        min_confidence: float = 0.80,
    ) -> dict[str, Any]:
        """Activate app -> prefer AX semantic press -> fallback to single-window vision grounding."""
        activated = await self.activate_app(bundle_id=bundle_id, app_name=app_name)
        pid = activated.get("pid")

        # 1. AX semantic priority (fast, resolution-independent)
        if ax_match:
            try:
                ax_res = await self.ax_action(pid=pid, match=ax_match, action="press")
                if ax_res.get("ok"):
                    return {"ok": True, "strategy": "ax_semantic", "detail": ax_res}
            except EmergencyStopTriggeredError:
                raise
            except Exception:
                # Fall through cleanly to vision grounding if vision_desc is provided
                if not vision_desc:
                    raise

        # 2. Vision grounding fallback
        if vision_desc:
            cap = await self.capture_window(pid=pid, app_name=app_name)
            img_b64 = str(cap.get("image_base64", ""))
            if not img_b64:
                raise VisionGrounderError("单窗口截图返回空数据，无法执行视觉定位")
            loc = await self.vision_locate(img_b64, vision_desc, min_confidence=min_confidence)
            if not loc.found:
                raise VisionGrounderError(loc.reason or f"视觉定位未找到目标：{vision_desc}")
            click_res = await self.click_relative(loc.rx, loc.ry, use_front_window=True)
            return {
                "ok": True,
                "strategy": "vision_grounding",
                "vision": loc.model_dump(),
                "detail": click_res,
            }

        raise RuntimeError("smart_click 必须提供 ax_match 或 vision_desc 至少一项")
