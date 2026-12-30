"""Unit tests for Phase 1: Shared Vision Brain + L2 OAV Observe/Verify + Safe AI Recovery."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

from app.capabilities.ai_client import CloudAIClient
from app.capabilities.l2_browser import (
    ActionStrategy,
    AnomalyRule,
    BrowserSession,
    PageObservation,
)
from app.capabilities.l3_vision_grounder import (
    VisionGrounder,
    VisionGrounderError,
    VisionLocateResult,
    evaluate_vision_result,
)
from app.capabilities.vision_brain import (
    AgentActionSpec,
    AgentBrain,
    DiagnosisResult,
    evaluate_diagnosis_result,
)


class _DummyMouse:
    def __init__(self) -> None:
        self.clicks: list[tuple[float, float]] = []
        self.wheels: list[tuple[int, int]] = []

    async def click(self, x: float, y: float, delay: int = 0) -> None:
        self.clicks.append((x, y))

    async def wheel(self, dx: int, dy: int) -> None:
        self.wheels.append((dx, dy))


class _DummyKeyboard:
    def __init__(self) -> None:
        self.keys: list[str] = []

    async def press(self, key: str) -> None:
        self.keys.append(key)


class _DummyPage:
    def __init__(self, url: str = "https://example.com/app", title: str = "App") -> None:
        self.url = url
        self._title = title
        self._closed = False
        self.viewport_size = {"width": 1000, "height": 800}
        self.mouse = _DummyMouse()
        self.keyboard = _DummyKeyboard()
        self.state = {"progress": 10, "dialogs": [], "reloaded": 0}

    def is_closed(self) -> bool:
        return self._closed

    async def close(self) -> None:
        self._closed = True

    async def title(self) -> str:
        return self._title

    async def bring_to_front(self) -> None:
        pass

    async def reload(self, wait_until: str = "domcontentloaded") -> None:
        self.state["reloaded"] += 1

    async def screenshot(self, **kwargs: Any) -> bytes:
        return b"\xff\xd8\xff\xd9"

    async def evaluate(self, js: str, arg: Any = None) -> Any:
        if "probe" in js:
            return {"progress": self.state["progress"]}
        return {
            "url": self.url,
            "title": self._title,
            "dialogs": list(self.state["dialogs"]),
            "text_excerpt": f"progress={self.state['progress']}",
        }


class _DummyContext:
    def __init__(self, pages: list[_DummyPage]) -> None:
        self.pages = pages


class _FakeAI(CloudAIClient):
    def __init__(self, *, vision_result: VisionLocateResult | None = None, diag_result: DiagnosisResult | None = None) -> None:
        super().__init__(allow_cloud_ai=True)
        self._vision_result = vision_result
        self._diag_result = diag_result
        self.calls: list[str] = []

    def has_vision_capability(self) -> bool:
        return True

    def has_text_capability(self) -> bool:
        return True

    async def analyze_image(self, image_base64: str, prompt: str, **kwargs: Any) -> Any:
        self.calls.append("analyze_image")
        assert self._vision_result is not None
        return self._vision_result

    async def analyze_image_structured(self, image_base64: str, system_prompt: str, user_prompt: str, response_model: Any, **kwargs: Any) -> Any:
        self.calls.append("analyze_image_structured")
        assert self._diag_result is not None
        return self._diag_result


def test_multimodal_capability_detection() -> None:
    assert CloudAIClient._is_multimodal_capable("gemini", "gemini-2.5-pro")
    assert CloudAIClient._is_multimodal_capable("gemini", "gemini-2.5-flash")
    assert CloudAIClient._is_multimodal_capable("qwen", "qwen-vl-max")
    assert not CloudAIClient._is_multimodal_capable("deepseek", "deepseek-chat")


def test_diagnosis_safety_guardrails() -> None:
    # Low confidence -> forced escalate_human
    low = DiagnosisResult(
        page_state="unknown",
        root_cause="not sure",
        recommended_action=AgentActionSpec(action="click_selector", selector="#btn"),
        confidence=0.45,
    )
    guarded = evaluate_diagnosis_result(low, min_confidence=0.65)
    assert guarded.need_human is True
    assert guarded.rejected_by_guard is True
    assert guarded.recommended_action.action == "escalate_human"

    # Hard redline (captcha dialog) -> forced escalate_human even if confidence is high
    captcha = DiagnosisResult(
        page_state="登录弹窗",
        root_cause="需要完成图形验证码",
        recommended_action=AgentActionSpec(action="click_selector", selector="#submit"),
        confidence=0.95,
    )
    guarded_captcha = evaluate_diagnosis_result(captcha, observed_dialogs=["请输入图形验证码"])
    assert guarded_captcha.need_human is True
    assert guarded_captcha.rejected_by_guard is True
    assert guarded_captcha.recommended_action.action == "escalate_human"


def test_l3_grounder_backward_compat() -> None:
    low = VisionLocateResult(found=True, rx=0.5, ry=0.5, confidence=0.6, reason="blurry")
    res = evaluate_vision_result(low, min_confidence=0.8)
    assert res.found is False
    assert res.rejected_low_confidence is True
    assert VisionGrounder is not None
    assert VisionGrounderError is not None


def test_l2_vision_click_uses_browser_mouse() -> None:
    async def _run() -> None:
        fake_ai = _FakeAI(
            vision_result=VisionLocateResult(found=True, rx=0.5, ry=0.25, confidence=0.92, reason="center button")
        )
        brain = AgentBrain(fake_ai)
        page = _DummyPage()
        sess = BrowserSession(profile_dir=Path("/tmp/test_prof"), brain=brain)
        sess.context = _DummyContext([page])  # type: ignore[assignment]
        sess.page = page  # type: ignore[assignment]

        loc = await sess.vision_click("中央大按钮")
        assert loc.found is True
        assert page.mouse.clicks == [(500.0, 200.0)]

    asyncio.run(_run())


def test_l2_act_and_verify_switches_strategy_on_failure() -> None:
    async def _run() -> None:
        page = _DummyPage()
        sess = BrowserSession(profile_dir=Path("/tmp/test_prof"))
        sess.context = _DummyContext([page])  # type: ignore[assignment]
        sess.page = page  # type: ignore[assignment]

        async def _bad_tactic() -> None:
            # Simulates clicking a broken button: progress does NOT advance
            pass

        async def _good_tactic() -> None:
            page.state["progress"] = 25

        res = await sess.act_and_verify(
            strategies=[
                ActionStrategy(name="small_btn", fn=_bad_tactic),
                ActionStrategy(name="center_btn", fn=_good_tactic),
            ],
            verify_fn=lambda b, a: a.metrics.get("progress", 0) > b.metrics.get("progress", 0),
            settle_seconds=0.0,
            probe_js="probe",
        )
        assert res.ok is True
        assert res.used_strategy == "center_btn"
        assert len(res.attempts) == 2
        assert res.attempts[0]["ok"] is False
        assert res.attempts[1]["ok"] is True

    asyncio.run(_run())


def test_l2_act_and_verify_ai_recovery_closes_stale_tab() -> None:
    async def _run() -> None:
        stale_tab = _DummyPage(url="https://example.com/old-session", title="Old Session")
        active_tab = _DummyPage(url="https://example.com/active", title="Active")
        active_tab.state["dialogs"] = ["检测到重复打开的会话窗口"]

        fake_ai = _FakeAI(
            diag_result=DiagnosisResult(
                page_state="存在重复会话提示",
                root_cause="残留的旧标签页占用了会话",
                is_blocked_by_popup=True,
                recommended_action=AgentActionSpec(
                    action="close_tab",
                    tab_index=0,
                    reason="关闭第 0 个旧标签页解除会话冲突",
                ),
                verify_expectation="活动标签页数量从 2 变为 1",
                confidence=0.91,
                lesson_learned="出现重复会话弹窗时先检查并关闭多余旧标签页",
            )
        )
        brain = AgentBrain(fake_ai)
        sess = BrowserSession(profile_dir=Path("/tmp/test_prof"), brain=brain)
        sess.context = _DummyContext([stale_tab, active_tab])  # type: ignore[assignment]
        sess.page = active_tab  # type: ignore[assignment]

        async def _useless_retry() -> None:
            pass

        res = await sess.act_and_verify(
            strategies=[ActionStrategy(name="click_ok", fn=_useless_retry)],
            verify_fn=lambda b, a: len(a.tabs) < len(b.tabs),
            goal="消除重复会话阻塞",
            settle_seconds=0.0,
            probe_js="probe",
            allow_ai_recovery=True,
        )
        assert res.ok is True
        assert res.used_strategy == "ai_recovery:close_tab"
        assert stale_tab.is_closed() is True
        assert active_tab.is_closed() is False
        assert res.diagnosis is not None
        assert "旧标签页" in res.diagnosis.lesson_learned

    asyncio.run(_run())


def test_l2_declarative_anomaly_rule_fast_path() -> None:
    async def _run() -> None:
        page = _DummyPage()
        page.state["dialogs"] = ["长时间未操作，页面已暂停"]
        sess = BrowserSession(profile_dir=Path("/tmp/test_prof"))
        sess.context = _DummyContext([page])  # type: ignore[assignment]
        sess.page = page  # type: ignore[assignment]

        async def _handle_idle(p: Any, obs: PageObservation) -> bool:
            page.state["dialogs"] = []
            page.state["progress"] = 30
            return True

        rule = AnomalyRule(
            name="idle_popup",
            diagnosis="页面空闲弹窗遮挡",
            symptom_keywords=("长时间未操作",),
            handler=_handle_idle,
        )

        res = await sess.act_and_verify(
            strategies=[],
            verify_fn=lambda b, a: a.metrics.get("progress", 0) > b.metrics.get("progress", 0),
            settle_seconds=0.0,
            probe_js="probe",
            anomaly_rules=[rule],
        )
        assert res.ok is True
        assert res.used_strategy == "anomaly_rule:idle_popup"

    asyncio.run(_run())


if __name__ == "__main__":
    test_multimodal_capability_detection()
    test_diagnosis_safety_guardrails()
    test_l3_grounder_backward_compat()
    test_l2_vision_click_uses_browser_mouse()
    test_l2_act_and_verify_switches_strategy_on_failure()
    test_l2_act_and_verify_ai_recovery_closes_stale_tab()
    test_l2_declarative_anomaly_rule_fast_path()
    print("ALL PHASE 1 TESTS PASSED")
