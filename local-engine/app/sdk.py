"""Dawn Skill Authoring SDK: BaseSkillExecutor & unified SkillContext."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from app.capabilities.ai_client import CloudAIClient
from app.capabilities.l1_diff import SnapshotDiffService, snapshot_diff
from app.capabilities.l1_files import L1FilesCapability
from app.capabilities.l1_truth_catalog import TruthCatalogService, truth_catalog
from app.capabilities.l2_browser import (
    ActionStrategy,
    ActionVerifyResult,
    AnomalyRule,
    L2BrowserCapability,
    PageObservation,
)
from app.capabilities.l3_gui import L3GuiCapability
from app.capabilities.vision_brain import (
    AgentActionSpec,
    AgentBrain,
    DiagnosisResult,
    VisionGrounderError,
    VisionLocateResult,
)
from app.memory_store import MemoryEntry, SkillMemoryFacade
from app.models import (
    AssertionItem,
    DiffItem,
    DisambiguateOption,
    EditableSoftField,
    OutputFileItem,
    PreviewBlock,
    SkillResult,
)
from app.security import LocalSecretVault, vault


@dataclass
class DisambiguateReply:
    selected_value: str
    selected_label: str | None = None


@dataclass
class ReviewReply:
    committed: bool
    edited_soft_fields: dict[str, str]


class L1Namespace:
    def __init__(self) -> None:
        self.files = L1FilesCapability()
        self.catalog: TruthCatalogService = truth_catalog
        self.diff: SnapshotDiffService = snapshot_diff


class SkillSecretsFacade:
    def __init__(self, skill_id: str, store: LocalSecretVault = vault) -> None:
        self._ns = f"skill:{skill_id}"
        self._store = store

    def get(self, key: str) -> str | None:
        return self._store.get_secret(self._ns, key)

    def set(self, key: str, value: str) -> None:
        self._store.set_secret(self._ns, key, value)

    def has(self, key: str) -> bool:
        return self._store.has_secret(self._ns, key)

    def list_keys(self) -> list[str]:
        return self._store.list_keys(self._ns)

    def delete(self, key: str) -> None:
        self._store.delete_secret(self._ns, key)


class SkillUIBridge:
    """Thin ergonomic wrapper exposed to skills as `ctx.ui`."""

    def __init__(self, run_ctx: Any) -> None:
        self._run = run_ctx

    def step(
        self,
        step_id: str,
        label: str,
        status: str = "running",
        progress: dict[str, int] | None = None,
        detail: str | None = None,
    ) -> Any:
        # Supports both `await ctx.ui.step(...)` and fire-and-forget `ctx.ui.step(...)`
        import asyncio

        coro = self._run.emit_step(step_id, label, status, progress=progress, detail=detail)
        try:
            loop = asyncio.get_running_loop()
            return loop.create_task(coro)
        except RuntimeError:
            return coro

    async def disambiguate(
        self,
        field: str,
        question: str,
        options: list[DisambiguateOption | dict[str, Any]],
        *,
        timeout: float = 180.0,
    ) -> DisambiguateReply:
        normalized = [
            o if isinstance(o, DisambiguateOption) else DisambiguateOption.model_validate(o)
            for o in options[:24]
        ]
        raw = await self._run.request_disambiguate(
            field=field,
            question=question,
            options=normalized,
            timeout=timeout,
        )
        return DisambiguateReply(
            selected_value=str(raw.get("selected_value", "")),
            selected_label=raw.get("selected_label"),
        )

    async def request_captcha(
        self,
        image_base64: str,
        attempt: int = 1,
        hint: str = "请输入图中的图形验证码",
        timeout: float = 180.0,
    ) -> dict[str, Any]:
        return await self._run.request_captcha(
            image_base64,
            attempt=attempt,
            hint=hint,
            timeout=timeout,
        )

    async def request_manual_takeover(
        self,
        message: str = "已在桌面弹出浏览器窗口，请完成登录后点击「我已完成登录」",
        timeout: float = 300.0,
    ) -> dict[str, Any]:
        return await self._run.request_manual_takeover(message=message, timeout=timeout)

    async def request_human_review(
        self,
        assertions: list[AssertionItem | dict[str, Any]],
        preview_blocks: list[PreviewBlock | dict[str, Any]] | None = None,
        diffs: list[DiffItem | dict[str, Any]] | None = None,
        editable_soft_fields: list[EditableSoftField | dict[str, Any]] | None = None,
        timeout: float = 600.0,
    ) -> ReviewReply:
        norm_assertions = [
            a if isinstance(a, AssertionItem) else AssertionItem.model_validate(a)
            for a in assertions
        ]
        norm_blocks = [
            b if isinstance(b, PreviewBlock) else PreviewBlock.model_validate(b)
            for b in (preview_blocks or [])
        ]
        norm_diffs = [
            d if isinstance(d, DiffItem) else DiffItem.model_validate(d)
            for d in (diffs or [])
        ]
        norm_soft = [
            s if isinstance(s, EditableSoftField) else EditableSoftField.model_validate(s)
            for s in (editable_soft_fields or [])
        ]
        raw = await self._run.request_human_review(
            assertions=norm_assertions,
            preview_blocks=norm_blocks,
            diffs=norm_diffs,
            editable_soft_fields=norm_soft,
            timeout=timeout,
        )
        return ReviewReply(
            committed=bool(raw.get("approved", False)),
            edited_soft_fields=dict(raw.get("edited_soft_fields") or {}),
        )

    async def emit_output_file(self, item: OutputFileItem) -> None:
        await self._run.emit_file_verified(item)


class SkillContext:
    """Unified execution context injected into every Dawn skill."""

    def __init__(
        self,
        *,
        run_ctx: Any,
        skill_id: str,
        skill_dir: Path,
        manifest: dict[str, Any],
        config: dict[str, Any],
    ) -> None:
        self.run_id: str = run_ctx.run_id
        self.skill_id: str = skill_id
        self.skill_dir: Path = skill_dir
        self.manifest: dict[str, Any] = manifest
        self.config: dict[str, Any] = config
        self._run = run_ctx

        allow_ai = bool(manifest.get("allow_cloud_ai", True))
        self.ui = SkillUIBridge(run_ctx)
        self.secrets = SkillSecretsFacade(skill_id)
        self.memory = SkillMemoryFacade(
            skill_id,
            run_id=self.run_id,
            secret_provider=self.secrets,
        )
        self.trace = getattr(run_ctx, "trace", None)
        self.llm = CloudAIClient(allow_cloud_ai=allow_ai)
        self.brain = AgentBrain(self.llm)
        self.l1 = L1Namespace()
        self.l2 = L2BrowserCapability(
            ui_bridge=self.ui,
            check_aborted=self.check_aborted,
            run_ctx=run_ctx,
            brain=self.brain,
            memory=self.memory,
            trace=self.trace,
        )
        self.l3 = L3GuiCapability(ai_client=self.llm, brain=self.brain)
        self.skill_instructions: str = self._load_skill_instructions(skill_dir)

    @staticmethod
    def _load_skill_instructions(skill_dir: Path) -> str:
        for fname in ("SKILL.md", "skill.md", "README.md"):
            p = skill_dir / fname
            if p.exists() and p.is_file():
                try:
                    return p.read_text(encoding="utf-8")
                except Exception:
                    return ""
        return ""

    def check_aborted(self) -> None:
        self._run.check_aborted()

    async def interruptible_sleep(self, seconds: float) -> None:
        await self._run.interruptible_sleep(seconds)


class BaseSkillExecutor(ABC):
    """Standard interface for Python skill plugins under skills/<id>/executor.py."""

    @abstractmethod
    async def run(self, ctx: SkillContext, params: dict[str, Any]) -> SkillResult:
        raise NotImplementedError


__all__ = [
    "ActionStrategy",
    "ActionVerifyResult",
    "AgentActionSpec",
    "AgentBrain",
    "AnomalyRule",
    "AssertionItem",
    "BaseSkillExecutor",
    "DiagnosisResult",
    "DiffItem",
    "DisambiguateOption",
    "DisambiguateReply",
    "EditableSoftField",
    "MemoryEntry",
    "OutputFileItem",
    "PageObservation",
    "PreviewBlock",
    "ReviewReply",
    "SkillContext",
    "SkillMemoryFacade",
    "SkillResult",
    "VisionGrounderError",
    "VisionLocateResult",
]
