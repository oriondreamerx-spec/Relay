"""Universal Skill Run Manager: concurrency lock, WS broadcast, human-in-the-loop futures, & 50ms E-Stop."""

from __future__ import annotations

import asyncio
import datetime
import uuid
from collections import OrderedDict
from pathlib import Path
from typing import Any, Literal

from fastapi import WebSocket

from app.capabilities.l3_gui import EmergencyStopTriggeredError, L3GuiCapability
from app.memory_store import RunTraceRecorder
from app.models import (
    AssertionItem,
    DiffItem,
    DisambiguateOption,
    EditableSoftField,
    OutputFileItem,
    PendingCaptcha,
    PendingDisambiguate,
    PendingReview,
    PreviewBlock,
    RunSnapshot,
    SkillResult,
    StepState,
)
from app.sdk import BaseSkillExecutor, SkillContext


def _utc_now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


class RunAbortedError(Exception):
    """Raised internally when a run is aborted by user action or emergency stop."""

    def __init__(self, message: str, *, emergency_stop: bool = False) -> None:
        super().__init__(message)
        self.emergency_stop = emergency_stop


class RunContext:
    def __init__(
        self,
        *,
        run_id: str,
        skill_id: str,
        skill_name: str,
        params: dict[str, Any],
        manager: "RunManager",
    ) -> None:
        self.run_id = run_id
        self.skill_id = skill_id
        self.skill_name = skill_name
        self.params = params
        self._manager = manager
        self.abort_event = asyncio.Event()
        self.emergency_stopped = False
        self._pause_event = asyncio.Event()
        self._pause_event.set()
        self.live_watch_enabled: bool = bool(params.get("_live_watch", True))
        self.force_headed: bool = bool(params.get("_force_headed", False))

        self._captcha_future: asyncio.Future[dict[str, Any]] | None = None
        self._manual_future: asyncio.Future[dict[str, Any]] | None = None
        self._disambiguate_future: asyncio.Future[dict[str, Any]] | None = None
        self._review_future: asyncio.Future[dict[str, Any]] | None = None

        self.snapshot = RunSnapshot(
            run_id=run_id,
            skill_id=skill_id,
            skill_name=skill_name,
            status="running",
            started_at=_utc_now_iso(),
            params=params,
            live_watch_enabled=self.live_watch_enabled,
        )
        self.trace = RunTraceRecorder(skill_id=skill_id, run_id=run_id)

    def check_aborted(self) -> None:
        if self.abort_event.is_set():
            raise RunAbortedError(
                "已触发 50ms 物理急停，任务立即中止" if self.emergency_stopped else "用户已中止本次任务",
                emergency_stop=self.emergency_stopped,
            )

    async def wait_if_paused(self) -> None:
        self.check_aborted()
        if self._pause_event.is_set():
            return
        resume_task = asyncio.create_task(self._pause_event.wait())
        abort_task = asyncio.create_task(self.abort_event.wait())
        try:
            _, pending = await asyncio.wait(
                {resume_task, abort_task},
                return_when=asyncio.FIRST_COMPLETED,
            )
            for p in pending:
                p.cancel()
            self.check_aborted()
        finally:
            for t in (resume_task, abort_task):
                if not t.done():
                    t.cancel()

    async def set_paused(self, paused: bool) -> None:
        if paused:
            self._pause_event.clear()
        else:
            self._pause_event.set()
        self.snapshot.paused = paused
        await self._manager.broadcast(
            {
                "type": "run_paused",
                "run_id": self.run_id,
                "paused": paused,
            }
        )

    async def set_live_watch(self, enabled: bool) -> None:
        self.live_watch_enabled = enabled
        self.snapshot.live_watch_enabled = enabled
        if not enabled:
            self.snapshot.live_preview_base64 = None
        await self._manager.broadcast(
            {
                "type": "live_watch_changed",
                "run_id": self.run_id,
                "enabled": enabled,
            }
        )

    async def emit_live_preview(
        self,
        image_base64: str,
        *,
        url: str = "",
        title: str = "",
    ) -> None:
        if not self.live_watch_enabled:
            return
        ts = _utc_now_iso()
        self.snapshot.live_preview_base64 = image_base64
        self.snapshot.live_preview_url = url
        self.snapshot.live_preview_title = title
        self.snapshot.live_preview_updated_at = ts
        await self._manager.broadcast(
            {
                "type": "live_preview",
                "run_id": self.run_id,
                "image_base64": image_base64,
                "url": url,
                "title": title,
                "updated_at": ts,
            }
        )

    async def interruptible_sleep(self, seconds: float) -> None:
        await self.wait_if_paused()
        if seconds <= 0:
            return
        try:
            await asyncio.wait_for(self.abort_event.wait(), timeout=seconds)
            self.check_aborted()
        except asyncio.TimeoutError:
            await self.wait_if_paused()
            return

    async def emit_started(self) -> None:
        self.trace.record(
            "run_started",
            {
                "skill_id": self.skill_id,
                "skill_name": self.skill_name,
                "params": self.params,
            },
        )
        await self._manager.broadcast(
            {
                "type": "run_started",
                "run_id": self.run_id,
                "skill_id": self.skill_id,
                "skill_name": self.skill_name,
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
        await self.wait_if_paused()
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

        self.trace.record(
            "step_error" if status == "error" else "step_update",
            {
                "step_id": step_id,
                "label": label,
                "status": status,
                "detail": detail or "",
            },
        )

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

    async def _wait_with_abort(
        self,
        fut: asyncio.Future[dict[str, Any]],
        *,
        timeout: float,
        timeout_msg: str,
    ) -> dict[str, Any]:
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
                self.check_aborted()
            if not done:
                raise TimeoutError(timeout_msg)
            return fut.result()
        finally:
            if not abort_task.done():
                abort_task.cancel()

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
        self.trace.record("captcha_required", {"attempt": attempt, "hint": hint})
        await self._manager.broadcast(
            {
                "type": "captcha_required",
                "run_id": self.run_id,
                "image_base64": image_base64,
                "attempt": attempt,
                "hint": hint,
            }
        )
        try:
            return await self._wait_with_abort(
                fut,
                timeout=timeout,
                timeout_msg="等待图形验证码超时（180 秒）",
            )
        finally:
            self._captcha_future = None
            self.snapshot.pending_captcha = None

    async def request_manual_takeover(
        self,
        message: str = "已在桌面弹出浏览器窗口，请完成登录后点击「我已完成登录」",
        *,
        timeout: float = 300.0,
    ) -> dict[str, Any]:
        self.check_aborted()
        loop = asyncio.get_running_loop()
        fut: asyncio.Future[dict[str, Any]] = loop.create_future()
        self._manual_future = fut
        self.snapshot.pending_captcha = None
        self.snapshot.manual_takeover_active = True
        self.snapshot.manual_takeover_message = message
        self.trace.record(
            "human_takeover_started",
            {
                "message": message,
                "before_url": self.snapshot.live_preview_url or "",
            },
        )
        await self._manager.broadcast(
            {
                "type": "manual_takeover_active",
                "run_id": self.run_id,
                "message": message,
            }
        )
        try:
            res = await self._wait_with_abort(
                fut,
                timeout=timeout,
                timeout_msg="等待手动接管登录超时（300 秒）",
            )
            self.trace.record(
                "human_takeover_finished",
                {
                    "after_url": self.snapshot.live_preview_url or "",
                    "action": res.get("action", "manual_done") if isinstance(res, dict) else "manual_done",
                },
            )
            return res
        finally:
            self._manual_future = None
            self.snapshot.manual_takeover_active = False
            self.snapshot.manual_takeover_message = ""

    async def request_disambiguate(
        self,
        *,
        field: str,
        question: str,
        options: list[DisambiguateOption],
        timeout: float = 180.0,
    ) -> dict[str, Any]:
        self.check_aborted()
        loop = asyncio.get_running_loop()
        fut: asyncio.Future[dict[str, Any]] = loop.create_future()
        self._disambiguate_future = fut
        pending = PendingDisambiguate(field=field, question=question, options=options[:24])
        self.snapshot.pending_disambiguate = pending
        await self._manager.broadcast(
            {
                "type": "disambiguate_required",
                "run_id": self.run_id,
                "skill_id": self.skill_id,
                "field": field,
                "question": question,
                "options": [o.model_dump() for o in options[:24]],
            }
        )
        try:
            return await self._wait_with_abort(
                fut,
                timeout=timeout,
                timeout_msg="等待一秒消歧选择超时（180 秒）",
            )
        finally:
            self._disambiguate_future = None
            self.snapshot.pending_disambiguate = None

    async def request_human_review(
        self,
        *,
        assertions: list[AssertionItem],
        preview_blocks: list[PreviewBlock],
        diffs: list[DiffItem],
        editable_soft_fields: list[EditableSoftField],
        timeout: float = 600.0,
    ) -> dict[str, Any]:
        self.check_aborted()
        loop = asyncio.get_running_loop()
        fut: asyncio.Future[dict[str, Any]] = loop.create_future()
        self._review_future = fut

        blocked = [a.label for a in assertions if a.hard_block and not a.passed]
        review = PendingReview(
            assertions=assertions,
            preview_blocks=preview_blocks,
            diffs=diffs,
            editable_soft_fields=editable_soft_fields,
            can_commit=len(blocked) == 0,
            blocked_reasons=blocked,
        )
        self.snapshot.status = "awaiting_review"
        self.snapshot.pending_captcha = None
        self.snapshot.manual_takeover_active = False
        self.snapshot.manual_takeover_message = ""
        self.snapshot.assertions = assertions
        self.snapshot.preview_blocks = preview_blocks
        self.snapshot.diffs = diffs
        self.snapshot.pending_review = review

        await self._manager.broadcast(
            {
                "type": "review_ready",
                "run_id": self.run_id,
                "review": review.model_dump(),
            }
        )
        try:
            result = await self._wait_with_abort(
                fut,
                timeout=timeout,
                timeout_msg="等待人工红线过目确认超时（600 秒）",
            )
            self.trace.record(
                "review_decision",
                {
                    "approved": bool(result.get("approved", False)) if isinstance(result, dict) else False,
                    "blocked_reasons": blocked,
                },
            )
            self.snapshot.status = "running"
            return result
        finally:
            self._review_future = None
            self.snapshot.pending_review = None

    def submit_captcha_response(self, payload: dict[str, Any]) -> bool:
        action = payload.get("action", "submit")
        if action == "manual_done":
            if self._manual_future and not self._manual_future.done():
                self._manual_future.set_result(payload)
                return True
            if self._captcha_future and not self._captcha_future.done():
                self._captcha_future.set_result(payload)
                return True
            return False
        if self._captcha_future and not self._captcha_future.done():
            self._captcha_future.set_result(payload)
            return True
        return False

    def submit_disambiguate_response(self, payload: dict[str, Any]) -> bool:
        if self._disambiguate_future and not self._disambiguate_future.done():
            self._disambiguate_future.set_result(payload)
            return True
        return False

    def submit_review_commit(self, payload: dict[str, Any]) -> tuple[bool, str | None]:
        if not self._review_future or self._review_future.done():
            return False, "当前任务未处于等待人工过目放行状态"
        approved = bool(payload.get("approved", True))
        if approved and self.snapshot.pending_review and not self.snapshot.pending_review.can_commit:
            reasons = "；".join(self.snapshot.pending_review.blocked_reasons) or "存在未通过的硬性校验断言"
            return False, f"红线拦截：{reasons}"
        self._review_future.set_result(payload)
        return True, None

    def trigger_abort(self, *, emergency_stop: bool = False) -> None:
        if emergency_stop:
            self.emergency_stopped = True
        self.abort_event.set()
        self._pause_event.set()
        self.snapshot.paused = False
        for fut in (
            self._captcha_future,
            self._manual_future,
            self._disambiguate_future,
            self._review_future,
        ):
            if fut and not fut.done():
                fut.cancel()

    async def emit_file_verified(self, item: OutputFileItem) -> None:
        self.snapshot.items.append(item)
        await self._manager.broadcast(
            {
                "type": "file_verified",
                "run_id": self.run_id,
                **item.model_dump(),
            }
        )

    async def emit_completed(self, result: SkillResult) -> None:
        self.snapshot.status = result.status
        self.snapshot.completed_at = _utc_now_iso()
        settled_step_status: Literal["done", "warning"] = (
            "done" if result.status == "success" else "warning"
        )
        for step in self.snapshot.steps:
            if step.status == "running":
                step.status = settled_step_status
        if result.output_dir:
            self.snapshot.output_dir = result.output_dir
        self.snapshot.summary = result.summary
        if result.assertions:
            self.snapshot.assertions = result.assertions
        if result.preview_blocks:
            self.snapshot.preview_blocks = result.preview_blocks
        if result.diffs:
            self.snapshot.diffs = result.diffs
        if result.output_files:
            # Merge without duplicates
            existing_paths = {i.saved_path for i in self.snapshot.items}
            for item in result.output_files:
                if item.saved_path not in existing_paths:
                    self.snapshot.items.append(item)
        self.snapshot.pending_captcha = None
        self.snapshot.pending_disambiguate = None
        self.snapshot.pending_review = None
        self.snapshot.manual_takeover_active = False
        self.snapshot.error = result.error

        self.trace.record(
            "run_completed",
            {
                "status": self.snapshot.status,
                "summary": self.snapshot.summary,
                "error": self.snapshot.error or "",
                "output_dir": self.snapshot.output_dir or "",
            },
        )

        await self._manager.broadcast(
            {
                "type": "run_completed",
                "run_id": self.run_id,
                "status": self.snapshot.status,
                "output_dir": self.snapshot.output_dir,
                "summary": self.snapshot.summary,
                "assertions": [a.model_dump() for a in self.snapshot.assertions],
                "preview_blocks": [p.model_dump() for p in self.snapshot.preview_blocks],
                "diffs": [d.model_dump() for d in self.snapshot.diffs],
                "items": [i.model_dump() for i in self.snapshot.items],
                "error": self.snapshot.error,
                "needs_reflection": self.trace.needs_reflection,
                "trace_stats": self.trace.stats(),
            }
        )


class RunManager:
    def __init__(self, max_history: int = 30) -> None:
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
        if ctx and ctx.snapshot.status in ("running", "awaiting_review"):
            return ctx
        return None

    async def start_run(
        self,
        *,
        skill_id: str,
        skill_name: str,
        skill_dir: Path,
        manifest: dict[str, Any],
        config: dict[str, Any],
        params: dict[str, Any],
        executor: BaseSkillExecutor,
    ) -> RunContext:
        if self.get_active_run() is not None:
            raise RuntimeError("已有技能任务正在执行，请等待完成或先中止当前任务")

        run_id = f"run_{uuid.uuid4().hex[:12]}"
        run_ctx = RunContext(
            run_id=run_id,
            skill_id=skill_id,
            skill_name=skill_name,
            params=params,
            manager=self,
        )
        self._runs[run_id] = run_ctx
        while len(self._runs) > self._max_history:
            oldest_id, _ = next(iter(self._runs.items()))
            if oldest_id == run_id:
                break
            self._runs.pop(oldest_id, None)

        self._active_run_id = run_id

        layers = [str(x).upper() for x in manifest.get("required_layers", ["L1"])]
        estop_mode = "l3" if "L3" in layers else ("l2" if "L2" in layers else None)

        skill_ctx = SkillContext(
            run_ctx=run_ctx,
            skill_id=skill_id,
            skill_dir=skill_dir,
            manifest=manifest,
            config=config,
        )
        # Register secret values with the trace recorder so credentials are always scrubbed
        try:
            sec_vals = [
                str(skill_ctx.secrets.get(k) or "")
                for k in skill_ctx.secrets.list_keys()
            ]
            run_ctx.trace.set_secret_values([v for v in sec_vals if v])
        except Exception:
            pass

        async def _runner_wrapper() -> None:
            estop_armed = False
            try:
                if estop_mode and skill_ctx.l3.is_available():
                    try:
                        await skill_ctx.l3.arm_estop(estop_mode)
                        estop_armed = True
                    except Exception:
                        pass

                await run_ctx.emit_started()
                result = await executor.run(skill_ctx, params)
                if not isinstance(result, SkillResult):
                    result = SkillResult(status="success", summary="执行完成")
                if run_ctx.snapshot.status in ("running", "awaiting_review"):
                    await run_ctx.emit_completed(result)
            except (RunAbortedError, EmergencyStopTriggeredError) as exc:
                is_estop = isinstance(exc, EmergencyStopTriggeredError) or getattr(
                    exc, "emergency_stop", False
                )
                status = "emergency_stopped" if is_estop else "aborted"
                if run_ctx.snapshot.status in ("running", "awaiting_review"):
                    await run_ctx.emit_completed(
                        SkillResult(
                            status=status,  # type: ignore[arg-type]
                            output_dir=run_ctx.snapshot.output_dir,
                            summary=str(exc) or ("已触发物理急停" if is_estop else "任务已中止"),
                        )
                    )
            except Exception as exc:
                if run_ctx.snapshot.status in ("running", "awaiting_review"):
                    await run_ctx.emit_step("error", "执行遇到异常", "error", detail=str(exc))
                    await run_ctx.emit_completed(
                        SkillResult(
                            status="failed",
                            output_dir=run_ctx.snapshot.output_dir,
                            summary=f"执行失败：{exc}",
                            error=str(exc),
                        )
                    )
            finally:
                if estop_armed:
                    try:
                        await skill_ctx.l3.disarm_estop()
                    except Exception:
                        pass
                if self._active_run_id == run_id:
                    self._active_run_id = None
                    self._active_task = None

        self._active_task = asyncio.create_task(_runner_wrapper())
        return run_ctx

    def abort_run(self, run_id: str) -> bool:
        ctx = self._runs.get(run_id)
        if not ctx:
            return False
        ctx.trigger_abort(emergency_stop=False)
        return True

    async def emergency_stop_all(self, reason: str = "用户触发 50ms 物理急停") -> dict[str, Any]:
        stopped_ids: list[str] = []
        active = self.get_active_run()
        if active is not None:
            active.trigger_abort(emergency_stop=True)
            stopped_ids.append(active.run_id)

        # Also lock native bridge if called from UI / test API directly
        l3 = L3GuiCapability()
        if l3.is_available():
            try:
                await l3.trigger_estop_freeze()
            except Exception:
                pass

        await self.broadcast(
            {
                "type": "emergency_stopped",
                "run_ids": stopped_ids,
                "reason": reason,
                "timestamp": _utc_now_iso(),
            }
        )
        return {"ok": True, "stopped_runs": stopped_ids, "reason": reason}


run_manager = RunManager()
