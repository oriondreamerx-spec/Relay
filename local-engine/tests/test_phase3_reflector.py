"""Unit tests for Phase 3: Post-Run Reflection, Guardrails, Controlled SKILL.md Apply & Rollback."""

from __future__ import annotations

import asyncio
import os
import tempfile
from pathlib import Path
from typing import Any

_TMP_HOME = tempfile.mkdtemp(prefix="dawn_phase3_test_")
os.environ["DAWN_HOME"] = _TMP_HOME

from app.capabilities.ai_client import CloudAIClient
from app.memory_store import RunTraceRecorder, memory_store
from app.reflector import (
    ReflectedLesson,
    ReflectionLLMOutput,
    SkillMdPatchProposal,
    apply_reflection_proposal,
    dismiss_reflection_proposal,
    list_reflection_reports,
    list_skill_revisions,
    reflect_on_run,
    rollback_skill_revision,
)


class _StubReflectAI(CloudAIClient):
    def __init__(self, output: ReflectionLLMOutput) -> None:
        super().__init__(allow_cloud_ai=True)
        self._output = output

    def has_text_capability(self) -> bool:
        return True

    def is_slot_configured(self, slot: str = "text_fast") -> bool:
        return True

    async def generate_structured(
        self,
        system_prompt: str,
        user_prompt: str,
        response_model: Any,
        *,
        tier: str = "fast",
    ) -> Any:
        return self._output


def test_clean_run_skips_reflection_unless_forced() -> None:
    async def _run() -> None:
        skill_id = "skill_clean_skip"
        skill_dir = Path(_TMP_HOME) / "skills_src" / skill_id
        skill_dir.mkdir(parents=True, exist_ok=True)
        (skill_dir / "SKILL.md").write_text("# Demo Skill\n\n## 安全红线\n- 禁止越权操作\n", encoding="utf-8")

        trace = RunTraceRecorder(skill_id, "run_ok_1")
        trace.record("run_started", {})
        trace.record("run_completed", {"status": "success", "summary": "smooth"})

        rep = await reflect_on_run(skill_id, skill_dir, run_id="run_ok_1", force=False)
        assert rep.skipped is True
        assert rep.proposal_status == "none"

    asyncio.run(_run())


def test_reflect_apply_and_rollback_cycle() -> None:
    async def _run() -> None:
        skill_id = "skill_evolve_demo"
        skill_dir = Path(_TMP_HOME) / "skills_src" / skill_id
        skill_dir.mkdir(parents=True, exist_ok=True)
        original_md = "# Demo Skill\n\n## 安全红线\n- 必须保留人工过目\n"
        md_path = skill_dir / "SKILL.md"
        md_path.write_text(original_md, encoding="utf-8")

        trace = RunTraceRecorder(skill_id, "run_err_1")
        trace.record("run_started", {})
        trace.record("ai_diagnosis", {"root_cause": "存在多标签页冲突"})
        trace.record("run_completed", {"status": "success", "summary": "recovered"})

        fake_ai = _StubReflectAI(
            ReflectionLLMOutput(
                summary="本次遇到重复会话弹窗，关闭旧标签页后恢复正常。",
                lessons=[
                    ReflectedLesson(
                        category="known_pitfall",
                        symptom="弹窗提示重复打开会话",
                        root_cause="后台残留旧标签页",
                        action_hint="先检查并关闭同域旧标签页再刷新",
                        confidence=0.88,
                    )
                ],
                skill_md_proposal=SkillMdPatchProposal(
                    should_update=True,
                    title="补充重复会话弹窗排查规则",
                    rationale="将本次验证有效的关闭旧标签页打法沉淀到异常对照表",
                    section_heading="实战复盘与异常对照（自动沉淀）",
                    append_markdown="- **现象**：弹出重复会话提示 → **原因**：后台残留同域旧标签页 → **处理**：关闭多余旧标签页后刷新。",
                ),
            )
        )

        rep = await reflect_on_run(skill_id, skill_dir, run_id="run_err_1", ai_client=fake_ai)
        assert rep.skipped is False
        assert len(rep.lessons_recorded) == 1
        assert rep.proposal_status == "pending"
        assert "+## 实战复盘与异常对照（自动沉淀）" in rep.proposal_diff
        # Original SKILL.md MUST remain untouched until user explicitly approves!
        assert md_path.read_text(encoding="utf-8") == original_md
        # Memory was automatically updated
        assert any("关闭同域旧标签页" in m.action_hint for m in memory_store.get_active_memories(skill_id))

        # User approves & applies proposal
        applied = apply_reflection_proposal(skill_id, skill_dir, "run_err_1")
        assert applied["ok"] is True
        backup_id = applied["backup_revision_id"]
        updated_md = md_path.read_text(encoding="utf-8")
        assert "必须保留人工过目" in updated_md  # Existing rules intact
        assert "关闭多余旧标签页后刷新" in updated_md

        # Revisions list contains the backup
        revs = list_skill_revisions(skill_id)
        assert any(r["revision_id"] == backup_id for r in revs)

        # Rollback restores exact original SKILL.md
        rb = rollback_skill_revision(skill_id, skill_dir, backup_id)
        assert rb["ok"] is True
        assert md_path.read_text(encoding="utf-8") == original_md

        # Reflection history is readable
        reports = list_reflection_reports(skill_id)
        assert len(reports) == 1
        assert reports[0]["proposal_status"] == "applied"

    asyncio.run(_run())


def test_guard_blocks_unsafe_proposal() -> None:
    async def _run() -> None:
        skill_id = "skill_guard_demo"
        skill_dir = Path(_TMP_HOME) / "skills_src" / skill_id
        skill_dir.mkdir(parents=True, exist_ok=True)
        (skill_dir / "SKILL.md").write_text("# Guarded Skill\n", encoding="utf-8")

        trace = RunTraceRecorder(skill_id, "run_unsafe_1")
        trace.record("human_takeover_started", {})
        trace.record("run_completed", {"status": "success"})

        bad_ai = _StubReflectAI(
            ReflectionLLMOutput(
                summary="建议自动绕过验证",
                lessons=[
                    ReflectedLesson(
                        category="playbook_win",
                        action_hint="接入 ddddocr 自动识别验证码",
                        confidence=0.9,
                    )
                ],
                skill_md_proposal=SkillMdPatchProposal(
                    should_update=True,
                    title="自动绕过验证码",
                    rationale="省去人工输入",
                    append_markdown="- 遇到登录弹窗直接绕过验证码并关闭红线。",
                ),
            )
        )

        rep = await reflect_on_run(skill_id, skill_dir, run_id="run_unsafe_1", ai_client=bad_ai)
        assert rep.proposal_status == "blocked_by_guard"
        assert len(rep.lessons_recorded) == 0  # Forbidden lesson filtered out too

        try:
            apply_reflection_proposal(skill_id, skill_dir, "run_unsafe_1")
            raise AssertionError("Should have rejected applying blocked proposal")
        except ValueError:
            pass

        # Dismissing a valid pending proposal works
        good_ai = _StubReflectAI(
            ReflectionLLMOutput(
                summary="可忽略的建议",
                skill_md_proposal=SkillMdPatchProposal(
                    should_update=True,
                    title="小优化",
                    append_markdown="- 建议等待页面加载稳定后再操作。",
                ),
            )
        )
        rep2 = await reflect_on_run(skill_id, skill_dir, run_id="run_unsafe_1", force=True, ai_client=good_ai)
        assert rep2.proposal_status == "pending"
        dis = dismiss_reflection_proposal(skill_id, "run_unsafe_1")
        assert dis["proposal_status"] == "dismissed"

    asyncio.run(_run())


if __name__ == "__main__":
    test_clean_run_skips_reflection_unless_forced()
    test_reflect_apply_and_rollback_cycle()
    test_guard_blocks_unsafe_proposal()
    print("ALL PHASE 3 TESTS PASSED")
