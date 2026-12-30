"""Post-Run Reflection Engine & Controlled SKILL.md Revision Manager (Phase 3).

Safety invariants:
1. Never modifies executable `executor.py` or `skill.yaml` code.
2. Never weakens or removes existing `SKILL.md` rules or human-review safeguards (append/section-update only).
3. Blocks any proposal that suggests bypassing CAPTCHAs, anti-bot gates, or security boundaries.
4. Every `SKILL.md` write requires explicit user approval and creates a rollback snapshot under
   `~/.dawn/skills/<skill_id>/revisions/`.
"""

from __future__ import annotations

import datetime
import difflib
import json
import os
import re
import tempfile
import uuid
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.capabilities.ai_client import AIClientError, CloudAIClient
from app.config import get_skill_state_dir, sanitize_id
from app.memory_store import (
    MemoryCategory,
    list_skill_traces,
    memory_store,
    read_skill_trace,
    redact_sensitive_text,
)

MAX_REVISIONS_PER_SKILL = 20
MAX_REFLECTIONS_PER_SKILL = 20

_FORBIDDEN_PROPOSAL_RE = re.compile(
    r"(绕过验证码|破解验证码|自动识别验证码|自动填写验证码|ocr\s*验证码|ddddocr|"
    r"跳过人工确认|取消人工过目|关闭红线|require_human_review_before_commit\s*[:=]\s*false|"
    r"绕过人机|bypass\s+captcha|solve\s+captcha)",
    flags=re.IGNORECASE,
)


def _utc_now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def _atomic_write_text(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".rev.", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(content)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def get_skill_reflections_dir(skill_id: str) -> Path:
    path = get_skill_state_dir(skill_id) / "reflections"
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_skill_revisions_dir(skill_id: str) -> Path:
    path = get_skill_state_dir(skill_id) / "revisions"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _find_skill_md_path(skill_dir: Path) -> Path:
    for fname in ("SKILL.md", "skill.md"):
        cand = skill_dir / fname
        if cand.exists() and cand.is_file():
            return cand
    return skill_dir / "SKILL.md"


class ReflectedLesson(BaseModel):
    category: MemoryCategory = "playbook_win"
    symptom: str = ""
    root_cause: str = ""
    action_hint: str = ""
    confidence: float = Field(default=0.80, ge=0.1, le=0.95)


class SkillMdPatchProposal(BaseModel):
    should_update: bool = False
    title: str = ""
    rationale: str = ""
    section_heading: str = "实战复盘与异常对照（自动沉淀）"
    append_markdown: str = ""


class ReflectionLLMOutput(BaseModel):
    summary: str = ""
    lessons: list[ReflectedLesson] = Field(default_factory=list)
    skill_md_proposal: SkillMdPatchProposal = Field(default_factory=SkillMdPatchProposal)


class ReflectionReport(BaseModel):
    run_id: str
    skill_id: str
    created_at: str = Field(default_factory=_utc_now_iso)
    skipped: bool = False
    skip_reason: str = ""
    summary: str = ""
    lessons_recorded: list[dict[str, Any]] = Field(default_factory=list)
    proposal_status: Literal["none", "pending", "applied", "dismissed", "blocked_by_guard"] = "none"
    proposal_title: str = ""
    proposal_rationale: str = ""
    proposal_diff: str = ""
    proposed_full_markdown: str = ""
    guard_warning: str = ""
    applied_revision_id: str = ""


REFLECTION_SYSTEM_PROMPT = """你是 Nova 本地技能运行时的「赛后复盘工程师」。
每次技能执行结束后，你会审阅本次运行的脱敏轨迹（trace）、现有持久记忆（memory.json）以及技能说明书（SKILL.md），完成两项任务：

1. **提炼可复用的实战经验（lessons）**（写入持久记忆 memory.json）：
   - 重点关注：哪类打法失败了、换了什么打法才验证生效、遇到了什么未知弹窗/多标签页冲突、用户人工接管前后页面发生了什么变化。
   - 每条经验必须具体、可操作、与本次真实轨迹有因果对应；如果没有新经验，返回空数组即可，绝不编造。

2. **判断是否需要进化 SKILL.md（skill_md_proposal）**：
   - 仅当本次运行暴露了说明书里缺失的**通用异常对照规则、操作注意事项或排查顺序**时，才设 `should_update: true`。
   - `append_markdown` 只需写出**新增的 Markdown 条目/对照表内容**（如 `- **现象**：... → **原因**：... → **处理**：...`），系统会自动将其安全追加到 SKILL.md 的复盘章节下，**绝不删改原有内容**。

严格遵守的安全红线：
- 严禁提议绕过、破解、自动识别或自动填写图形验证码/滑块/人机校验；
- 严禁提议跳过人工过目审批、放宽红线边界或修改密码/支付逻辑；
- 严禁包含任何具体账号、密码、Cookie、Token 或个人隐私数据。"""


def build_proposed_skill_markdown(
    current_md: str,
    *,
    section_heading: str,
    append_markdown: str,
    run_id: str,
) -> tuple[str, str]:
    """Append new lessons into a dedicated section of SKILL.md without deleting existing rules."""
    heading = (section_heading or "实战复盘与异常对照（自动沉淀）").strip().lstrip("#").strip()
    addition = append_markdown.strip()
    if not addition:
        return current_md, ""

    date_tag = datetime.datetime.now().strftime("%Y-%m-%d")
    stamped_block = f"<!-- reflection:{run_id} date:{date_tag} -->\n{addition}"

    base = current_md.rstrip()
    header_line = f"## {heading}"

    if header_line in base:
        proposed = f"{base}\n\n{stamped_block}\n"
    else:
        sep = "\n\n" if base else ""
        proposed = f"{base}{sep}{header_line}\n\n{stamped_block}\n"

    diff_lines = list(
        difflib.unified_diff(
            (current_md.splitlines(keepends=True) if current_md else []),
            proposed.splitlines(keepends=True),
            fromfile="SKILL.md (当前版本)",
            tofile="SKILL.md (复盘进化提案)",
            n=2,
        )
    )
    return proposed, "".join(diff_lines)


def _save_reflection_report(report: ReflectionReport) -> None:
    ref_dir = get_skill_reflections_dir(report.skill_id)
    path = ref_dir / f"{sanitize_id(report.run_id, 'run')}.json"
    _atomic_write_text(path, json.dumps(report.model_dump(), ensure_ascii=False, indent=2))
    # Prune old reflections
    try:
        files = sorted(ref_dir.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
        for old in files[MAX_REFLECTIONS_PER_SKILL:]:
            old.unlink(missing_ok=True)
    except Exception:
        pass


def load_reflection_report(skill_id: str, run_id: str) -> ReflectionReport | None:
    safe_run = sanitize_id(run_id, "")
    if not safe_run:
        return None
    path = get_skill_reflections_dir(skill_id) / f"{safe_run}.json"
    if not path.exists():
        return None
    try:
        return ReflectionReport.model_validate(json.loads(path.read_text(encoding="utf-8")))
    except Exception:
        return None


def list_reflection_reports(skill_id: str, *, limit: int = 15) -> list[dict[str, Any]]:
    ref_dir = get_skill_reflections_dir(skill_id)
    files = sorted(ref_dir.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)[:limit]
    out: list[dict[str, Any]] = []
    for fpath in files:
        try:
            rep = ReflectionReport.model_validate(json.loads(fpath.read_text(encoding="utf-8")))
            item = rep.model_dump()
            # Keep list payload compact (full markdown is only needed on apply)
            item.pop("proposed_full_markdown", None)
            out.append(item)
        except Exception:
            continue
    return out


def create_skill_md_revision(
    skill_id: str,
    skill_dir: Path,
    *,
    reason: str = "更新前自动备份",
    source_run_id: str = "",
) -> dict[str, Any]:
    """Snapshot current SKILL.md under ~/.dawn/skills/<skill_id>/revisions/."""
    md_path = _find_skill_md_path(skill_dir)
    current_text = md_path.read_text(encoding="utf-8") if md_path.exists() else ""

    rev_dir = get_skill_revisions_dir(skill_id)
    ts_str = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
    rev_id = f"rev_{ts_str}_{uuid.uuid4().hex[:6]}"
    md_backup = rev_dir / f"{rev_id}.md"
    meta_path = rev_dir / f"{rev_id}.meta.json"

    _atomic_write_text(md_backup, current_text)
    meta = {
        "revision_id": rev_id,
        "skill_id": skill_id,
        "created_at": _utc_now_iso(),
        "reason": reason,
        "source_run_id": source_run_id,
        "size_bytes": len(current_text.encode("utf-8")),
        "line_count": len(current_text.splitlines()),
    }
    _atomic_write_text(meta_path, json.dumps(meta, ensure_ascii=False, indent=2))

    # Prune old revisions
    try:
        metas = sorted(rev_dir.glob("*.meta.json"), key=lambda p: p.stat().st_mtime, reverse=True)
        for old_meta in metas[MAX_REVISIONS_PER_SKILL:]:
            old_id = old_meta.name.replace(".meta.json", "")
            old_meta.unlink(missing_ok=True)
            (rev_dir / f"{old_id}.md").unlink(missing_ok=True)
    except Exception:
        pass
    return meta


def list_skill_revisions(skill_id: str, *, limit: int = 20) -> list[dict[str, Any]]:
    rev_dir = get_skill_revisions_dir(skill_id)
    metas = sorted(rev_dir.glob("*.meta.json"), key=lambda p: p.stat().st_mtime, reverse=True)[:limit]
    items: list[dict[str, Any]] = []
    for mp in metas:
        try:
            items.append(json.loads(mp.read_text(encoding="utf-8")))
        except Exception:
            continue
    return items


def rollback_skill_revision(
    skill_id: str,
    skill_dir: Path,
    revision_id: str,
) -> dict[str, Any]:
    safe_rev = sanitize_id(revision_id, "")
    if not safe_rev:
        raise ValueError("无效的版本 ID")
    rev_dir = get_skill_revisions_dir(skill_id)
    rev_md = rev_dir / f"{safe_rev}.md"
    if not rev_md.exists():
        raise FileNotFoundError(f"未找到历史快照：{safe_rev}")

    # Always backup current state before rolling back so rollback itself is reversible
    pre_backup = create_skill_md_revision(
        skill_id,
        skill_dir,
        reason=f"回滚至 {safe_rev} 前自动备份",
    )
    target_md = _find_skill_md_path(skill_dir)
    restored_text = rev_md.read_text(encoding="utf-8")
    _atomic_write_text(target_md, restored_text)

    return {
        "ok": True,
        "skill_id": skill_id,
        "restored_revision_id": safe_rev,
        "pre_rollback_backup_id": pre_backup["revision_id"],
        "size_bytes": len(restored_text.encode("utf-8")),
    }


def apply_reflection_proposal(
    skill_id: str,
    skill_dir: Path,
    run_id: str,
) -> dict[str, Any]:
    report = load_reflection_report(skill_id, run_id)
    if report is None:
        raise FileNotFoundError(f"未找到复盘报告：{run_id}")
    if report.proposal_status == "blocked_by_guard":
        raise ValueError(f"该提案已被安全守卫拦截，禁止采纳：{report.guard_warning}")
    if report.proposal_status != "pending" or not report.proposed_full_markdown.strip():
        raise ValueError("该复盘报告没有待采纳的 SKILL.md 变更提案")

    backup = create_skill_md_revision(
        skill_id,
        skill_dir,
        reason=f"采纳复盘提案（{report.proposal_title or run_id}）前自动备份",
        source_run_id=run_id,
    )
    md_path = _find_skill_md_path(skill_dir)
    _atomic_write_text(md_path, report.proposed_full_markdown)

    report.proposal_status = "applied"
    report.applied_revision_id = backup["revision_id"]
    _save_reflection_report(report)

    return {
        "ok": True,
        "skill_id": skill_id,
        "run_id": run_id,
        "backup_revision_id": backup["revision_id"],
        "report": report.model_dump(exclude={"proposed_full_markdown"}),
    }


def dismiss_reflection_proposal(skill_id: str, run_id: str) -> dict[str, Any]:
    report = load_reflection_report(skill_id, run_id)
    if report is None:
        raise FileNotFoundError(f"未找到复盘报告：{run_id}")
    if report.proposal_status == "pending":
        report.proposal_status = "dismissed"
        _save_reflection_report(report)
    return {
        "ok": True,
        "skill_id": skill_id,
        "run_id": run_id,
        "proposal_status": report.proposal_status,
    }


async def reflect_on_run(
    skill_id: str,
    skill_dir: Path,
    *,
    run_id: str | None = None,
    force: bool = False,
    ai_client: CloudAIClient | None = None,
) -> ReflectionReport:
    """Analyze a completed run trace with a strong LLM, record lessons, and propose a safe SKILL.md diff."""
    target_run_id = run_id
    if not target_run_id:
        traces = list_skill_traces(skill_id, limit=1)
        if not traces:
            raise FileNotFoundError("该技能还没有可复盘的运行轨迹，请先运行一次技能")
        target_run_id = str(traces[0]["run_id"])

    events = read_skill_trace(skill_id, target_run_id)
    if not events:
        raise FileNotFoundError(f"未找到运行轨迹：{target_run_id}")

    last_evt = events[-1]
    completed_data = last_evt.get("data", {}) if last_evt.get("event") == "run_completed" else {}
    trace_stats = completed_data.get("trace_stats", {}) if isinstance(completed_data, dict) else {}
    needs_reflection = bool(trace_stats.get("needs_reflection", False))

    if not force and not needs_reflection:
        report = ReflectionReport(
            run_id=target_run_id,
            skill_id=skill_id,
            skipped=True,
            skip_reason="本次运行全程顺畅无异常、无重试、无人工接管，已自动跳过复盘以节省 Token（可点击强制复盘）。",
            summary="本次执行零异常，无需调整记忆或说明书。",
        )
        _save_reflection_report(report)
        return report

    client = ai_client or CloudAIClient(allow_cloud_ai=True)
    if not client.has_text_capability():
        raise AIClientError("尚未配置可用的云端 AI 模型（请在「引擎与体检」填入 Gemini 或其他模型 API Key）")

    md_path = _find_skill_md_path(skill_dir)
    current_md = md_path.read_text(encoding="utf-8") if md_path.exists() else ""
    existing_mem = memory_store.render_prompt_block(skill_id, limit=12)

    compact_events = events[-60:]
    user_prompt = (
        f"## 技能 ID：{skill_id}（本次运行：{target_run_id}）\n\n"
        f"## 当前 SKILL.md（节选）\n{current_md[:6000] or '(当前无 SKILL.md)'}\n\n"
        f"{existing_mem or '## 历史持久记忆\n（暂无）'}\n\n"
        f"## 本次运行脱敏轨迹（共 {len(events)} 条事件，展示关键事件）\n"
        f"{json.dumps(compact_events, ensure_ascii=False, indent=2)[:10000]}\n\n"
        "请完成赛后复盘，输出结构化 JSON（lessons + skill_md_proposal）。"
    )

    tier = "smart" if client.is_slot_configured("text_smart") else "fast"
    llm_out = await client.generate_structured(
        system_prompt=REFLECTION_SYSTEM_PROMPT,
        user_prompt=user_prompt,
        response_model=ReflectionLLMOutput,
        tier=tier,
    )

    # 1. Auto-record Class A lessons into persistent memory.json
    recorded: list[dict[str, Any]] = []
    for lesson in llm_out.lessons[:6]:
        hint = redact_sensitive_text(lesson.action_hint).strip()
        if not hint or _FORBIDDEN_PROPOSAL_RE.search(hint):
            continue
        entry = memory_store.record_lesson(
            skill_id,
            category=lesson.category,
            symptom=lesson.symptom,
            root_cause=lesson.root_cause,
            action_hint=hint,
            confidence=lesson.confidence,
            source="reflection",
            run_id=target_run_id,
        )
        recorded.append(entry.model_dump())

    # 2. Evaluate Class B SKILL.md proposal with hard safety guard
    proposal = llm_out.skill_md_proposal
    proposal_status: Literal["none", "pending", "applied", "dismissed", "blocked_by_guard"] = "none"
    proposal_diff = ""
    proposed_full = ""
    guard_warning = ""

    if proposal and proposal.should_update and proposal.append_markdown.strip():
        clean_append = redact_sensitive_text(proposal.append_markdown).strip()
        if _FORBIDDEN_PROPOSAL_RE.search(f"{proposal.title} {proposal.rationale} {clean_append}"):
            proposal_status = "blocked_by_guard"
            guard_warning = "安全守卫拦截：提案内容疑似触及验证码绕过或安全红线边界，已禁止应用。"
        else:
            proposed_full, proposal_diff = build_proposed_skill_markdown(
                current_md,
                section_heading=proposal.section_heading,
                append_markdown=clean_append,
                run_id=target_run_id,
            )
            if proposal_diff.strip():
                proposal_status = "pending"

    report = ReflectionReport(
        run_id=target_run_id,
        skill_id=skill_id,
        skipped=False,
        summary=redact_sensitive_text(llm_out.summary).strip() or "已完成本次运行复盘。",
        lessons_recorded=recorded,
        proposal_status=proposal_status,
        proposal_title=redact_sensitive_text(proposal.title).strip() if proposal else "",
        proposal_rationale=redact_sensitive_text(proposal.rationale).strip() if proposal else "",
        proposal_diff=proposal_diff,
        proposed_full_markdown=proposed_full,
        guard_warning=guard_warning,
    )
    _save_reflection_report(report)
    return report
