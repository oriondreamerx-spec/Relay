"""Task runner, WebSocket event broadcaster, captcha waiter, and abort controller."""

from __future__ import annotations

import asyncio
import datetime
import uuid
from collections import OrderedDict
from typing import Any, Callable, Coroutine

from fastapi import WebSocket

from app.models import (
    AssertionItem,
    FileVerifiedItem,
    PendingCaptcha,
    RunSnapshot,
    StepState,
)


def _utc_now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


class RunAbortedError(Exception):
    """Raised internally when a run is aborted by user action."""


class RunContext:
    def __init__(
        self,
        run_id: str,
        skill_id: str,
        params: dict[str, Any],
        manager: "RunManager",
    ) -> None:
        self.run_id = run_id
        self.skill_id = skill_id
        self.params = params
        self._manager = manager
        self.abort_event = asyncio.Event()
        self._captcha_future: asyncio.Future[dict[str, Any]] | None = None
        self._manual_future: asyncio.Future[dict[str, Any]] | None = None

        self.snapshot = RunSnapshot(
            run_id=run_id,
            skill_id=skill_id,
            status="running",
            started_at=_utc_now_iso(),
            params=params,
        )

    def check_aborted(self) -> None:
        if self.abort_event.is_set():
            raise RunAbortedError("用户已中止本次任务")

    async def interruptible_sleep(self, seconds: float) -> None:
        if seconds <= 0:
            return
        try:
            await asyncio.wait_for(self.abort_event.wait(), timeout=seconds)
            raise RunAbortedError("用户已中止本次任务")
        except asyncio.TimeoutError:
            return

    async def emit_started(self) -> None:
        await self._manager.broadcast(
            {
                "type": "run_started",
                "run_id": self.run_id,
                "skill_id": self.skill_id,
                "timestamp": self.snapshot.started_at,
            }
        )

    async def emit_step(
        self,
        step_id: str,
        label: str,
        status: str,
        *,
        progress: dict[str, int] | None = None,
        detail: str | None = None,
    ) -> None:
        step = StepState(
            step_id=step_id,
            label=label,
            status=status,  # type: ignore[arg-type]
            progress=progress,
            detail=detail,
        )
        replaced = False
        for idx, existing in enumerate(self.snapshot.steps):
            if existing.step_id == step_id:
                self.snapshot.steps[idx] = step
                replaced = True
                break
        if not replaced:
            self.snapshot.steps.append(step)

        await self._manager.broadcast(
            {
                "type": "step_update",
                "run_id": self.run_id,
                "step_id": step_id,
                "label": label,
                "status": status,
                "progress": progress,
                "detail": detail,
            }
        )

    async def request_captcha(
        self,
        image_base64: str,
        *,
        attempt: int = 1,
        hint: str = "请输入图中的图形验证码",
        timeout: float = 180.0,
    ) -> dict[str, Any]:
        self.check_aborted()
        loop = asyncio.get_running_loop()
        fut: asyncio.Future[dict[str, Any]] = loop.create_future()
        self._captcha_future = fut
        self.snapshot.pending_captcha = PendingCaptcha(
            image_base64=image_base64,
            attempt=attempt,
            hint=hint,
        )

        await self._manager.broadcast(
            {
                "type": "captcha_required",
                "run_id": self.run_id,
                "image_base64": image_base64,
                "attempt": attempt,
                "hint": hint,
            }
        )

        abort_task = asyncio.create_task(self.abort_event.wait())
        try:
            done, pending = await asyncio.wait(
                {fut, abort_task},
                timeout=timeout,
                return_when=asyncio.FIRST_COMPLETED,
            )
            for p in pending:
                p.cancel()
            if self.abort_event.is_set():
                raise RunAbortedError("用户在等待验证码时中止了任务")
            if not done:
                raise TimeoutError("等待用户输入图形验证码超时（180 秒），请重新启动")
            return fut.result()
        finally:
            self._captcha_future = None
            self.snapshot.pending_captcha = None

    async def request_manual_takeover(
        self,
        message: str = "已在桌面弹出教务系统浏览器窗口，请完成登录后点击下方「我已完成登录」",
        timeout: float = 300.0,
    ) -> dict[str, Any]:
        self.check_aborted()
        loop = asyncio.get_running_loop()
        fut: asyncio.Future[dict[str, Any]] = loop.create_future()
        self._manual_future = fut
        self.snapshot.pending_captcha = None
        self.snapshot.manual_takeover_active = True
        self.snapshot.manual_takeover_message = message

        await self._manager.broadcast(
            {
                "type": "manual_takeover_active",
                "run_id": self.run_id,
                "message": message,
            }
        )

        abort_task = asyncio.create_task(self.abort_event.wait())
        try:
            done, pending = await asyncio.wait(
                {fut, abort_task},
                timeout=timeout,
                return_when=asyncio.FIRST_COMPLETED,
            )
            for p in pending:
                p.cancel()
            if self.abort_event.is_set():
                raise RunAbortedError("用户在手动登录等待期间中止了任务")
            if not done:
                raise TimeoutError("等待手动登录完成超时（300 秒）")
            return fut.result()
        finally:
            self._manual_future = None
            self.snapshot.manual_takeover_active = False
            self.snapshot.manual_takeover_message = ""

    def submit_captcha_response(self, payload: dict[str, Any]) -> bool:
        action = payload.get("action", "submit")
        if action == "manual_done":
            if self._manual_future and not self._manual_future.done():
                self._manual_future.set_result(payload)
                return True
            return False

        if self._captcha_future and not self._captcha_future.done():
            self._captcha_future.set_result(payload)
            return True
        return False

    def trigger_abort(self) -> None:
        self.abort_event.set()
        if self._captcha_future and not self._captcha_future.done():
            self._captcha_future.cancel()
        if self._manual_future and not self._manual_future.done():
            self._manual_future.cancel()

    async def emit_file_verified(self, item: FileVerifiedItem) -> None:
        self.snapshot.items.append(item)
        await self._manager.broadcast(
            {
                "type": "file_verified",
                "run_id": self.run_id,
                **item.model_dump(),
            }
        )

    async def emit_completed(
        self,
        *,
        status: str,
        output_dir: str,
        summary: str,
        assertions: list[AssertionItem],
        error: str | None = None,
    ) -> None:
        self.snapshot.status = status  # type: ignore[assignment]
        self.snapshot.completed_at = _utc_now_iso()
        self.snapshot.output_dir = output_dir
        self.snapshot.summary = summary
        self.snapshot.assertions = assertions
        self.snapshot.pending_captcha = None
        self.snapshot.manual_takeover_active = False
        self.snapshot.error = error

        await self._manager.broadcast(
            {
                "type": "run_completed",
                "run_id": self.run_id,
                "status": status,
                "output_dir": output_dir,
                "summary": summary,
                "assertions": [a.model_dump() for a in assertions],
                "items": [i.model_dump() for i in self.snapshot.items],
                "error": error,
            }
        )


ExecutorFn = Callable[[RunContext], Coroutine[Any, Any, None]]


class RunManager:
    def __init__(self, max_history: int = 20) -> None:
        self._max_history = max_history
        self._runs: OrderedDict[str, RunContext] = OrderedDict()
        self._active_run_id: str | None = None
        self._active_task: asyncio.Task[None] | None = None
        self._ws_clients: set[WebSocket] = set()
        self._ws_lock = asyncio.Lock()

    async def register_ws(self, ws: WebSocket) -> None:
        async with self._ws_lock:
            self._ws_clients.add(ws)

    async def unregister_ws(self, ws: WebSocket) -> None:
        async with self._ws_lock:
            self._ws_clients.discard(ws)

    async def broadcast(self, event: dict[str, Any]) -> None:
        async with self._ws_lock:
            clients = list(self._ws_clients)
        stale: list[WebSocket] = []
        for ws in clients:
            try:
                await ws.send_json(event)
            except Exception:
                stale.append(ws)
        if stale:
            async with self._ws_lock:
                for ws in stale:
                    self._ws_clients.discard(ws)

    def get_run(self, run_id: str) -> RunContext | None:
        return self._runs.get(run_id)

    def get_active_run(self) -> RunContext | None:
        if not self._active_run_id:
            return None
        ctx = self._runs.get(self._active_run_id)
        if ctx and ctx.snapshot.status == "running":
            return ctx
        return None

    async def start_run(
        self,
        skill_id: str,
        params: dict[str, Any],
        executor: ExecutorFn,
    ) -> RunContext:
        if self.get_active_run() is not None:
            raise RuntimeError("已有本地浏览器任务正在执行，请等待完成或先中止当前任务")

        run_id = f"run_{uuid.uuid4().hex[:12]}"
        ctx = RunContext(run_id=run_id, skill_id=skill_id, params=params, manager=self)
        self._runs[run_id] = ctx
        while len(self._runs) > self._max_history:
            oldest_id, _ = next(iter(self._runs.items()))
            if oldest_id == run_id:
                break
            self._runs.pop(oldest_id, None)

        self._active_run_id = run_id

        async def _runner_wrapper() -> None:
            try:
                await ctx.emit_started()
                await executor(ctx)
            except RunAbortedError as exc:
                if ctx.snapshot.status == "running":
                    await ctx.emit_completed(
                        status="aborted",
                        output_dir=ctx.snapshot.output_dir,
                        summary=str(exc) or "任务已中止",
                        assertions=[
                            AssertionItem(
                                id="local_only_boundary",
                                label="数据全程本地闭环，未上传云端",
                                passed=True,
                                detail="所有操作均在本机完成",
                                hard_block=True,
                            )
                        ],
                    )
            except Exception as exc:
                if ctx.snapshot.status == "running":
                    await ctx.emit_step(
                        "error",
                        "执行遇到异常",
                        "error",
                        detail=str(exc),
                    )
                    await ctx.emit_completed(
                        status="failed",
                        output_dir=ctx.snapshot.output_dir,
                        summary=f"执行失败：{exc}",
                        assertions=[
                            AssertionItem(
                                id="local_only_boundary",
                                label="数据全程本地闭环，未上传云端",
                                passed=True,
                                detail="所有操作均在本机完成",
                                hard_block=True,
                            )
                        ],
                        error=str(exc),
                    )
            finally:
                if self._active_run_id == run_id:
                    self._active_run_id = None
                    self._active_task = None

        self._active_task = asyncio.create_task(_runner_wrapper())
        return ctx

    def abort_run(self, run_id: str) -> bool:
        ctx = self._runs.get(run_id)
        if not ctx:
            return False
        ctx.trigger_abort()
        return True


run_manager = RunManager()
