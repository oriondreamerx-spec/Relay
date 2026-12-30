"""Unit tests for Phase 2: Persistent Skill Memory, Sanitized Run Traces, & OAV Auto-Learning."""

from __future__ import annotations

import asyncio
import json
import os
import tempfile
from pathlib import Path
from typing import Any

# Isolate DAWN_HOME to a temp directory before importing app modules
_TMP_HOME = tempfile.mkdtemp(prefix="dawn_phase2_test_")
os.environ["DAWN_HOME"] = _TMP_HOME

from app.capabilities.ai_client import CloudAIClient
from app.capabilities.l2_browser import ActionStrategy, BrowserSession
from app.capabilities.vision_brain import AgentActionSpec, AgentBrain, DiagnosisResult
from app.memory_store import (
    RunTraceRecorder,
    SkillMemoryFacade,
    SkillMemoryStore,
    list_skill_traces,
    read_skill_trace,
    redact_payload,
    redact_sensitive_text,
)


class _DummyMouse:
    async def click(self, x: float, y: float, delay: int = 0) -> None:
        pass


class _DummyPage:
    def __init__(self, url: str = "https://example.com/app", title: str = "App") -> None:
        self.url = url
        self._title = title
        self._closed = False
        self.viewport_size = {"width": 1000, "height": 800}
        self.mouse = _DummyMouse()
        self.state = {"progress": 10, "dialogs": []}

    def is_closed(self) -> bool:
        return self._closed

    async def close(self) -> None:
        self._closed = True

    async def title(self) -> str:
        return self._title

    async def bring_to_front(self) -> None:
        pass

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


class _CaptureAI(CloudAIClient):
    def __init__(self, diag: DiagnosisResult) -> None:
        super().__init__(allow_cloud_ai=True)
        self._diag = diag
        self.captured_prompts: list[str] = []

    def has_vision_capability(self) -> bool:
        return True

    def has_text_capability(self) -> bool:
        return True

    async def analyze_image_structured(
        self,
        image_base64: str,
        system_prompt: str,
        user_prompt: str,
        response_model: Any,
        **kwargs: Any,
    ) -> Any:
        self.captured_prompts.append(user_prompt)
        return self._diag


def test_redaction_scrubs_secrets_and_blobs() -> None:
    text = "login with MySuperPass99 and Bearer abcdefghijkl123456 and AIzaSyDummyKey123456789012345"
    clean = redact_sensitive_text(text, secret_values=["MySuperPass99"])
    assert "MySuperPass99" not in clean
    assert "abcdefghijkl123456" not in clean
    assert "AIzaSyDummyKey" not in clean

    payload = redact_payload(
        {
            "password": "secret_value",
            "screenshot_b64": "AAAA" * 100,
            "nested": {"note": "user pass is MySuperPass99"},
        },
        secret_values=["MySuperPass99"],
    )
    assert payload["password"] == "[REDACTED]"
    assert payload["screenshot_b64"].startswith("<omitted_binary")
    assert "MySuperPass99" not in payload["nested"]["note"]


def test_memory_store_merge_stale_and_prompt_block() -> None:
    store = SkillMemoryStore()
    sid = "demo_skill_mem"

    e1 = store.record_lesson(
        sid,
        category="playbook_win",
        symptom="底部小按钮点不动",
        root_cause="小按钮被遮挡",
        action_hint="改点页面中央大按钮",
        confidence=0.75,
        source="runtime_oav",
        run_id="run_1",
    )
    assert e1.hit_count == 1
    assert e1.confidence == 0.75

    # Recording equivalent lesson merges and boosts confidence
    e2 = store.record_lesson(
        sid,
        category="playbook_win",
        symptom="底部小按钮点不动",
        action_hint="改点页面中央大按钮",
        confidence=0.78,
        source="runtime_oav",
        run_id="run_2",
    )
    assert e2.id == e1.id
    assert e2.hit_count == 2
    assert e2.confidence > 0.78

    block = store.render_prompt_block(sid)
    assert "改点页面中央大按钮" in block

    # Failing twice marks entry as stale and excludes from active prompt block
    store.mark_failed(sid, e1.id)
    assert store.get_active_memories(sid)[0].status == "active"
    marked = store.mark_failed(sid, e1.id)
    assert marked is not None and marked.status == "stale"
    assert store.get_active_memories(sid) == []
    assert store.render_prompt_block(sid) == ""


def test_trace_recorder_and_needs_reflection() -> None:
    sid = "demo_skill_trace"
    # Clean run -> needs_reflection == False
    clean_trace = RunTraceRecorder(sid, "run_clean", secret_values=["TopSecret888"])
    clean_trace.record("run_started", {"params": {"note": "TopSecret888", "password": "abc"}})
    clean_trace.record("step_update", {"step_id": "s1", "label": "ok", "status": "done"})
    clean_trace.record("run_completed", {"status": "success", "summary": "all good"})
    assert clean_trace.needs_reflection is False

    events = read_skill_trace(sid, "run_clean")
    assert len(events) == 3
    raw_text = json.dumps(events, ensure_ascii=False)
    assert "TopSecret888" not in raw_text
    assert events[0]["data"]["params"]["password"] == "[REDACTED]"

    # Run with human takeover -> needs_reflection == True
    dirty_trace = RunTraceRecorder(sid, "run_dirty")
    dirty_trace.record("run_started", {})
    dirty_trace.record("human_takeover_started", {"before_url": "https://example.com/login"})
    dirty_trace.record("human_takeover_finished", {"after_url": "https://example.com/user"})
    dirty_trace.record("run_completed", {"status": "success", "summary": "recovered"})
    assert dirty_trace.needs_reflection is True

    listing = list_skill_traces(sid)
    assert len(listing) >= 2
    dirty_item = next(x for x in listing if x["run_id"] == "run_dirty")
    assert dirty_item["needs_reflection"] is True


def test_l2_oav_injects_memory_and_auto_learns() -> None:
    async def _run() -> None:
        sid = "demo_skill_oav_learn"
        store = SkillMemoryStore()
        mem = SkillMemoryFacade(sid, run_id="run_oav1", store=store)
        trace = RunTraceRecorder(sid, "run_oav1")

        # Seed an existing memory so we verify it gets injected into AI diagnosis
        mem.record(
            category="site_quirk",
            symptom="窗口过窄时控件折叠",
            action_hint="保持视口至少 1280 宽",
            confidence=0.85,
        )

        stale_tab = _DummyPage(url="https://example.com/old", title="Old")
        active_tab = _DummyPage(url="https://example.com/cur", title="Current")
        active_tab.state["dialogs"] = ["检测到重复会话窗口"]

        fake_ai = _CaptureAI(
            DiagnosisResult(
                page_state="重复会话阻断",
                root_cause="残留旧标签页占用会话",
                is_blocked_by_popup=True,
                recommended_action=AgentActionSpec(
                    action="close_tab",
                    tab_index=0,
                    reason="关闭第 0 个残留标签页",
                ),
                confidence=0.9,
                lesson_learned="出现重复会话弹窗时关闭旧标签页即可恢复",
            )
        )
        brain = AgentBrain(fake_ai)
        sess = BrowserSession(
            profile_dir=Path(_TMP_HOME) / "prof",
            brain=brain,
            memory=mem,
            trace=trace,
        )
        sess.context = _DummyContext([stale_tab, active_tab])  # type: ignore[assignment]
        sess.page = active_tab  # type: ignore[assignment]

        async def _noop() -> None:
            pass

        res = await sess.act_and_verify(
            strategies=[ActionStrategy(name="retry_click", fn=_noop)],
            verify_fn=lambda b, a: len(a.tabs) < len(b.tabs),
            goal="恢复页面操作",
            settle_seconds=0.0,
            probe_js="probe",
            allow_ai_recovery=True,
        )
        assert res.ok is True
        # Existing memory was injected into AI prompt
        assert fake_ai.captured_prompts and "保持视口至少 1280 宽" in fake_ai.captured_prompts[0]
        # New verified AI lesson was persisted into memory.json
        active_entries = mem.get_active()
        assert any("关闭旧标签页即可恢复" in e.action_hint for e in active_entries)
        # Trace captured both ai_diagnosis and oav_result and marked needs_reflection
        assert trace.ai_diagnosis_count == 1
        assert trace.needs_reflection is True

    asyncio.run(_run())


def test_merge_imported_memory() -> None:
    store = SkillMemoryStore()
    src_path = Path(_TMP_HOME) / "exported_memory.json"
    src_path.write_text(
        json.dumps(
            {
                "schema_version": 1,
                "skill_id": "imported_skill",
                "entries": [
                    {
                        "category": "known_pitfall",
                        "symptom": "弹窗提示会话冲突",
                        "root_cause": "后台多标签页",
                        "action_hint": "先关闭其他同域标签页",
                        "confidence": 0.9,
                        "status": "active",
                    },
                    {
                        "category": "playbook_win",
                        "symptom": "旧失效经验",
                        "action_hint": "不应导入的过期经验",
                        "confidence": 0.3,
                        "status": "stale",
                    },
                ],
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    merged = store.merge_imported_memory("target_skill", src_path)
    assert merged == 1
    active = store.get_active_memories("target_skill")
    assert len(active) == 1
    assert active[0].source == "imported"
    assert "关闭其他同域标签页" in active[0].action_hint


if __name__ == "__main__":
    test_redaction_scrubs_secrets_and_blobs()
    test_memory_store_merge_stale_and_prompt_block()
    test_trace_recorder_and_needs_reflection()
    test_l2_oav_injects_memory_and_auto_learns()
    test_merge_imported_memory()
    print("ALL PHASE 2 TESTS PASSED")
