"""Unit tests for Phase 4: Multimodal Long-Horizon Playbook Executor (Vision + OAV + Compaction)."""

from __future__ import annotations

import asyncio
import json
import os
import tempfile
from pathlib import Path
from typing import Any

_TMP_HOME = tempfile.mkdtemp(prefix="dawn_phase4_test_")
os.environ["DAWN_HOME"] = _TMP_HOME

from app.capabilities.ai_client import CloudAIClient
from app.capabilities.l2_browser import BrowserSession, PageObservation
from app.capabilities.vision_brain import AgentBrain, VisionLocateResult
from app.generic_executor import (
    GenericPlaybookExecutor,
    _diff_observations,
    compact_playbook_messages,
)
from app.memory_store import RunTraceRecorder, SkillMemoryFacade, SkillMemoryStore


def test_sliding_window_compaction() -> None:
    msgs = [
        {"role": "system", "content": "SYS"},
        {"role": "user", "content": "BRIEF"},
    ]
    for i in range(1, 16):
        msgs.append({"role": "assistant", "content": json.dumps({"tool": "l2_click", "args": {"selector": f"#b{i}"}})})
        msgs.append({"role": "user", "content": f"工具 `l2_click` 返回结果：ok {i}"})

    assert len(msgs) == 32
    compacted = compact_playbook_messages(msgs, max_messages=18, keep_recent=10)
    # head(2) + summary(1) + tail(10) = 13
    assert len(compacted) == 13
    assert compacted[0]["content"] == "SYS"
    assert compacted[1]["content"] == "BRIEF"
    assert "[历史轮次摘要" in compacted[2]["content"]
    assert "#b15" in compacted[-2]["content"]


def test_diff_observations_detects_changes() -> None:
    b = PageObservation(url="https://a.com/1", title="T1", tabs=[{"index": 0}], dialogs=[], text_excerpt="hello")
    same = PageObservation(url="https://a.com/1", title="T1", tabs=[{"index": 0}], dialogs=[], text_excerpt="hello")
    assert _diff_observations(b, same)["changed"] is False

    changed_dialog = PageObservation(url="https://a.com/1", title="T1", tabs=[{"index": 0}], dialogs=["弹窗"], text_excerpt="hello")
    d = _diff_observations(b, changed_dialog)
    assert d["changed"] is True
    assert d["dialogs_changed"] is True


class _DummyMouse:
    def __init__(self, page: "_DummyPage") -> None:
        self._page = page
        self.clicks: list[tuple[float, float]] = []

    async def click(self, x: float, y: float, delay: int = 0) -> None:
        self.clicks.append((x, y))
        self._page.text = "vision_clicked_success"

    async def wheel(self, dx: int, dy: int) -> None:
        pass


class _DummyLocator:
    async def wait_for(self, **kwargs: Any) -> None:
        pass

    async def click(self, **kwargs: Any) -> None:
        # Broken button: does NOT change page state
        pass

    @property
    def first(self) -> "_DummyLocator":
        return self


class _DummyPage:
    def __init__(self) -> None:
        self.url = "https://example.com/start"
        self.text = "initial_state"
        self._closed = False
        self.viewport_size = {"width": 1000, "height": 800}
        self.mouse = _DummyMouse(self)

    def is_closed(self) -> bool:
        return self._closed

    async def goto(self, url: str, **kwargs: Any) -> None:
        self.url = url

    async def title(self) -> str:
        return "Demo Page"

    def locator(self, sel: str) -> _DummyLocator:
        return _DummyLocator()

    async def wait_for_timeout(self, ms: int) -> None:
        pass

    async def screenshot(self, **kwargs: Any) -> bytes:
        return b"\xff\xd8\xff\xd9"

    async def evaluate(self, js: str, arg: Any = None) -> Any:
        return {
            "url": self.url,
            "title": "Demo Page",
            "dialogs": [],
            "text_excerpt": self.text,
        }


class _DummyContext:
    def __init__(self, page: _DummyPage) -> None:
        self.pages = [page]


class _ScriptedMultimodalAI(CloudAIClient):
    def __init__(self) -> None:
        super().__init__(allow_cloud_ai=True)
        self.turns = 0
        self.saw_image_turns: list[int] = []
        self.saw_warning = False

    def is_slot_configured(self, slot: str = "text_fast") -> bool:
        return True

    def has_vision_capability(self) -> bool:
        return True

    async def analyze_image(self, image_base64: str, prompt: str, **kwargs: Any) -> Any:
        return VisionLocateResult(found=True, rx=0.5, ry=0.5, confidence=0.93, reason="center button")

    async def chat_multimodal_turn(
        self,
        messages: list[dict[str, str]],
        *,
        image_base64: str | None = None,
        mime_type: str = "image/jpeg",
        tier: str = "smart",
    ) -> str:
        self.turns += 1
        if image_base64:
            self.saw_image_turns.append(self.turns)
        last_msg = messages[-1]["content"] if messages else ""
        if "连续 2 次动作均未引起页面状态变化" in last_msg:
            self.saw_warning = True

        script = [
            {"tool": "l2_open", "args": {"url": "https://example.com/course"}},
            {"tool": "l2_click", "args": {"selector": "#broken-btn", "wait_ms": 0}},
            {"tool": "l2_click", "args": {"selector": "#broken-btn", "wait_ms": 0}},
            {"tool": "l2_vision_click", "args": {"target_description": "中央大按钮"}},
            {
                "tool": "record_memory",
                "args": {
                    "category": "playbook_win",
                    "symptom": "#broken-btn 点击无变化",
                    "action_hint": "改用视觉定位点击中央大按钮",
                },
            },
            {"tool": "finish", "args": {"summary": "已换打法成功完成"}},
        ]
        idx = min(self.turns - 1, len(script) - 1)
        return json.dumps(script[idx], ensure_ascii=False)


class _DummyUI:
    async def step(self, *args: Any, **kwargs: Any) -> None:
        pass

    async def emit_output_file(self, *args: Any, **kwargs: Any) -> None:
        pass


class _DummySecrets:
    def list_keys(self) -> list[str]:
        return []

    def get(self, key: str) -> str | None:
        return None


class _DummyL2:
    def __init__(self, brain: AgentBrain, mem: SkillMemoryFacade, trace: RunTraceRecorder) -> None:
        self._brain = brain
        self._mem = mem
        self._trace = trace
        self.page = _DummyPage()

    def create_session(self, **kwargs: Any) -> BrowserSession:
        sess = BrowserSession(
            profile_dir=Path(_TMP_HOME) / "prof",
            brain=self._brain,
            memory=self._mem,
            trace=self._trace,
        )

        async def _fake_start() -> Any:
            sess.context = _DummyContext(self.page)  # type: ignore[assignment]
            sess.page = self.page  # type: ignore[assignment]
            return self.page

        async def _fake_close() -> None:
            pass

        sess.start = _fake_start  # type: ignore[method-assign]
        sess.close = _fake_close  # type: ignore[method-assign]
        return sess


class _DummyCtx:
    def __init__(self, skill_id: str, skill_dir: Path, llm: _ScriptedMultimodalAI) -> None:
        self.skill_id = skill_id
        self.skill_dir = skill_dir
        self.config: dict[str, Any] = {}
        self.ui = _DummyUI()
        self.secrets = _DummySecrets()
        self.llm = llm
        self.brain = AgentBrain(llm)
        self.memory = SkillMemoryFacade(skill_id, run_id="run_pb_1", store=SkillMemoryStore())
        self.trace = RunTraceRecorder(skill_id, "run_pb_1")
        self.l2 = _DummyL2(self.brain, self.memory, self.trace)

    def check_aborted(self) -> None:
        pass

    async def interruptible_sleep(self, seconds: float) -> None:
        pass


def test_playbook_multimodal_oav_and_memory() -> None:
    async def _run() -> None:
        skill_dir = Path(_TMP_HOME) / "pb_skill"
        skill_dir.mkdir(parents=True, exist_ok=True)
        ai = _ScriptedMultimodalAI()
        ctx = _DummyCtx("demo_pb_skill", skill_dir, ai)
        executor = GenericPlaybookExecutor(
            manifest={"id": "demo_pb_skill", "name": "Demo Playbook", "max_turns": 40},
            instructions_text="# 测试技能\n如果小按钮点不动，改用视觉点击中央大按钮。",
        )

        result = await executor.run(ctx, {})  # type: ignore[arg-type]
        assert result.status == "success"
        # After l2_open on turn 1, subsequent turns attached live browser screenshots
        assert len(ai.saw_image_turns) >= 4
        # After 2 consecutive no-change clicks, executor warned the model to switch tactic
        assert ai.saw_warning is True
        # Vision click actually moved Playwright mouse inside browser
        assert ctx.l2.page.mouse.clicks == [(500.0, 400.0)]
        # Agent persisted learned lesson to memory.json
        active_mem = ctx.memory.get_active()
        assert any("中央大按钮" in m.action_hint for m in active_mem)
        # Trace recorded OAV failures -> needs_reflection is True
        assert ctx.trace.needs_reflection is True

    asyncio.run(_run())


if __name__ == "__main__":
    test_sliding_window_compaction()
    test_diff_observations_detects_changes()
    test_playbook_multimodal_oav_and_memory()
    print("ALL PHASE 4 TESTS PASSED")
