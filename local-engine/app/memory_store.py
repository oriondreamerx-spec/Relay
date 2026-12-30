"""Persistent Skill Memory (memory.json) & Sanitized Structured Run Traces (traces/<run_id>.jsonl)."""

from __future__ import annotations

import datetime
import json
import os
import re
import tempfile
import uuid
from pathlib import Path
from typing import Any, Literal, Sequence

from pydantic import BaseModel, Field

from app.config import get_skill_state_dir, sanitize_id

MemoryCategory = Literal["playbook_win", "known_pitfall", "site_quirk", "selector_hint"]
MemoryStatus = Literal["active", "stale", "archived"]
MemorySource = Literal["runtime_oav", "ai_diagnosis", "reflection", "manual", "imported"]

MAX_MEMORY_ENTRIES = 80
MAX_TRACES_PER_SKILL = 20

_SENSITIVE_KEY_RE = re.compile(
    r"(password|passwd|pwd|secret|token|api[_-]?key|cookie|authorization|auth_header|credential|private[_-]?key)",
    flags=re.IGNORECASE,
)
_INLINE_SECRET_RE = re.compile(
    r"(Bearer\s+[A-Za-z0-9._\-]{12,}|AIza[0-9A-Za-z_\-]{20,}|sk-[A-Za-z0-9_\-]{16,})",
    flags=re.IGNORECASE,
)
_BLOB_KEYS = {"image_base64", "screenshot_b64", "screenshot_base64"}


def _utc_now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def _normalize_key(text: str) -> str:
    return re.sub(r"[\s\W_]+", "", (text or "").lower())[:80]


def redact_sensitive_text(text: str, secret_values: Sequence[str] = ()) -> str:
    """Scrub explicit skill secrets and common credential patterns before writing to disk."""
    out = str(text or "")
    for val in secret_values:
        clean = str(val or "").strip()
        if len(clean) >= 3 and clean in out:
            out = out.replace(clean, "[REDACTED]")
    out = _INLINE_SECRET_RE.sub("[REDACTED]", out)
    return out


def redact_payload(
    obj: Any,
    secret_values: Sequence[str] = (),
    *,
    max_str_len: int = 800,
    depth: int = 0,
) -> Any:
    """Recursively sanitize nested dicts/lists for safe trace & memory persistence."""
    if depth > 6:
        return "[TRUNCATED]"
    if obj is None or isinstance(obj, (bool, int, float)):
        return obj
    if isinstance(obj, str):
        cleaned = redact_sensitive_text(obj, secret_values)
        if len(cleaned) > max_str_len:
            return cleaned[:max_str_len] + "...[truncated]"
        return cleaned
    if isinstance(obj, (list, tuple)):
        return [
            redact_payload(item, secret_values, max_str_len=max_str_len, depth=depth + 1)
            for item in obj[:40]
        ]
    if isinstance(obj, dict):
        result: dict[str, Any] = {}
        for k, v in list(obj.items())[:50]:
            ks = str(k)
            if ks in _BLOB_KEYS:
                result[ks] = f"<omitted_binary len={len(str(v or ''))}>"
            elif _SENSITIVE_KEY_RE.search(ks):
                result[ks] = "[REDACTED]" if v else ""
            else:
                result[ks] = redact_payload(v, secret_values, max_str_len=max_str_len, depth=depth + 1)
        return result
    return redact_sensitive_text(str(obj), secret_values)[:max_str_len]


class MemoryEntry(BaseModel):
    id: str = Field(default_factory=lambda: f"mem_{uuid.uuid4().hex[:8]}")
    category: MemoryCategory = "playbook_win"
    symptom: str = ""
    root_cause: str = ""
    action_hint: str = ""
    confidence: float = Field(default=0.75, ge=0.0, le=1.0)
    hit_count: int = Field(default=1, ge=0)
    fail_count: int = Field(default=0, ge=0)
    status: MemoryStatus = "active"
    source: MemorySource = "runtime_oav"
    created_at: str = Field(default_factory=_utc_now_iso)
    last_verified_at: str = Field(default_factory=_utc_now_iso)
    last_run_id: str = ""


class SkillMemoryFile(BaseModel):
    schema_version: int = 1
    skill_id: str
    updated_at: str = Field(default_factory=_utc_now_iso)
    entries: list[MemoryEntry] = Field(default_factory=list)


def get_skill_memory_path(skill_id: str) -> Path:
    return get_skill_state_dir(skill_id) / "memory.json"


def get_skill_traces_dir(skill_id: str) -> Path:
    path = get_skill_state_dir(skill_id) / "traces"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".mem.", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


class SkillMemoryStore:
    """Manages persistent, self-pruning, sanitized experience memory per skill."""

    def load(self, skill_id: str) -> SkillMemoryFile:
        path = get_skill_memory_path(skill_id)
        if not path.exists():
            return SkillMemoryFile(skill_id=skill_id)
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
            mem = SkillMemoryFile.model_validate(raw)
            mem.skill_id = skill_id
            return mem
        except Exception:
            return SkillMemoryFile(skill_id=skill_id)

    def save(self, mem: SkillMemoryFile) -> None:
        mem.updated_at = _utc_now_iso()
        if len(mem.entries) > MAX_MEMORY_ENTRIES:
            mem.entries = self._prune_entries(mem.entries, MAX_MEMORY_ENTRIES)
        _atomic_write_json(get_skill_memory_path(mem.skill_id), mem.model_dump())

    @staticmethod
    def _score_entry(entry: MemoryEntry) -> tuple[int, float, str]:
        status_rank = 2 if entry.status == "active" else (1 if entry.status == "stale" else 0)
        score = entry.confidence * (1.0 + min(entry.hit_count, 10) * 0.08) - entry.fail_count * 0.2
        return (status_rank, round(score, 4), entry.last_verified_at)

    @classmethod
    def _prune_entries(cls, entries: list[MemoryEntry], max_count: int) -> list[MemoryEntry]:
        ranked = sorted(entries, key=cls._score_entry, reverse=True)
        return ranked[:max_count]

    def record_lesson(
        self,
        skill_id: str,
        *,
        category: MemoryCategory = "playbook_win",
        symptom: str = "",
        root_cause: str = "",
        action_hint: str,
        confidence: float = 0.78,
        source: MemorySource = "runtime_oav",
        run_id: str = "",
        secret_values: Sequence[str] = (),
    ) -> MemoryEntry:
        clean_symptom = redact_sensitive_text(symptom, secret_values).strip()[:260]
        clean_cause = redact_sensitive_text(root_cause, secret_values).strip()[:260]
        clean_hint = redact_sensitive_text(action_hint, secret_values).strip()[:320]
        if not clean_hint:
            raise ValueError("action_hint 不能为空")

        mem = self.load(skill_id)
        now = _utc_now_iso()
        norm_hint = _normalize_key(clean_hint)
        norm_symptom = _normalize_key(clean_symptom)

        for existing in mem.entries:
            if existing.category != category:
                continue
            same_hint = norm_hint and _normalize_key(existing.action_hint) == norm_hint
            same_symptom = norm_symptom and _normalize_key(existing.symptom) == norm_symptom
            if same_hint or (same_symptom and norm_symptom and len(norm_symptom) >= 8):
                existing.hit_count += 1
                existing.fail_count = 0
                existing.status = "active"
                existing.confidence = min(0.98, round(max(existing.confidence, confidence) + 0.05, 3))
                if clean_symptom and not existing.symptom:
                    existing.symptom = clean_symptom
                if clean_cause:
                    existing.root_cause = clean_cause
                if len(clean_hint) > len(existing.action_hint):
                    existing.action_hint = clean_hint
                existing.last_verified_at = now
                if run_id:
                    existing.last_run_id = run_id
                self.save(mem)
                return existing

        entry = MemoryEntry(
            category=category,
            symptom=clean_symptom,
            root_cause=clean_cause,
            action_hint=clean_hint,
            confidence=max(0.1, min(0.98, round(float(confidence), 3))),
            hit_count=1,
            fail_count=0,
            status="active",
            source=source,
            created_at=now,
            last_verified_at=now,
            last_run_id=run_id,
        )
        mem.entries.append(entry)
        self.save(mem)
        return entry

    def mark_failed(self, skill_id: str, entry_id: str) -> MemoryEntry | None:
        mem = self.load(skill_id)
        for entry in mem.entries:
            if entry.id == entry_id:
                entry.fail_count += 1
                entry.confidence = max(0.1, round(entry.confidence - 0.15, 3))
                if entry.fail_count >= 2:
                    entry.status = "stale"
                self.save(mem)
                return entry
        return None

    def delete_entry(self, skill_id: str, entry_id: str) -> bool:
        mem = self.load(skill_id)
        before = len(mem.entries)
        mem.entries = [e for e in mem.entries if e.id != entry_id]
        if len(mem.entries) == before:
            return False
        self.save(mem)
        return True

    def clear(self, skill_id: str) -> None:
        self.save(SkillMemoryFile(skill_id=skill_id, entries=[]))

    def get_active_memories(self, skill_id: str, *, limit: int = 10) -> list[MemoryEntry]:
        mem = self.load(skill_id)
        active = [e for e in mem.entries if e.status == "active"]
        ranked = sorted(active, key=self._score_entry, reverse=True)
        return ranked[: max(1, limit)]

    def render_prompt_block(self, skill_id: str, *, limit: int = 10) -> str:
        entries = self.get_active_memories(skill_id, limit=limit)
        if not entries:
            return ""
        cat_labels = {
            "playbook_win": "有效打法",
            "known_pitfall": "已知陷阱",
            "site_quirk": "页面特征",
            "selector_hint": "定位提示",
        }
        lines = ["## 历史持久记忆（已验证的实战经验，优先参考）"]
        for idx, e in enumerate(entries, start=1):
            label = cat_labels.get(e.category, e.category)
            parts = [f"{idx}. [{label} | 置信度 {e.confidence:.2f} | 命中 {e.hit_count} 次]"]
            if e.symptom:
                parts.append(f"现象：{e.symptom}")
            if e.root_cause:
                parts.append(f"原因：{e.root_cause}")
            parts.append(f"建议：{e.action_hint}")
            lines.append(" ".join(parts))
        return "\n".join(lines)

    def merge_imported_memory(
        self,
        skill_id: str,
        imported_path: Path,
        *,
        secret_values: Sequence[str] = (),
    ) -> int:
        """Sanitize and merge memory.json shipped inside an exported skill zip."""
        if not imported_path.exists() or not imported_path.is_file():
            return 0
        try:
            raw = json.loads(imported_path.read_text(encoding="utf-8"))
            imported = SkillMemoryFile.model_validate(raw)
        except Exception:
            return 0

        merged = 0
        for entry in imported.entries:
            if entry.status != "active" or not entry.action_hint.strip():
                continue
            self.record_lesson(
                skill_id,
                category=entry.category,
                symptom=entry.symptom,
                root_cause=entry.root_cause,
                action_hint=entry.action_hint,
                confidence=min(entry.confidence, 0.85),
                source="imported",
                run_id=entry.last_run_id,
                secret_values=secret_values,
            )
            merged += 1
        return merged


class SkillMemoryFacade:
    """Ergonomic facade mounted on `ctx.memory` for skills and L2/L3 capabilities."""

    def __init__(
        self,
        skill_id: str,
        *,
        run_id: str = "",
        store: SkillMemoryStore | None = None,
        secret_provider: Any = None,
    ) -> None:
        self.skill_id = skill_id
        self.run_id = run_id
        self._store = store or memory_store
        self._secret_provider = secret_provider

    def _secret_values(self) -> list[str]:
        if self._secret_provider is None:
            return []
        vals: list[str] = []
        try:
            for key in self._secret_provider.list_keys():
                v = self._secret_provider.get(key)
                if v:
                    vals.append(str(v))
        except Exception:
            pass
        return vals

    def load(self) -> SkillMemoryFile:
        return self._store.load(self.skill_id)

    def get_active(self, limit: int = 10) -> list[MemoryEntry]:
        return self._store.get_active_memories(self.skill_id, limit=limit)

    def render_prompt_block(self, limit: int = 10) -> str:
        return self._store.render_prompt_block(self.skill_id, limit=limit)

    def record(
        self,
        *,
        action_hint: str,
        category: MemoryCategory = "playbook_win",
        symptom: str = "",
        root_cause: str = "",
        confidence: float = 0.78,
        source: MemorySource = "runtime_oav",
    ) -> MemoryEntry:
        return self._store.record_lesson(
            self.skill_id,
            category=category,
            symptom=symptom,
            root_cause=root_cause,
            action_hint=action_hint,
            confidence=confidence,
            source=source,
            run_id=self.run_id,
            secret_values=self._secret_values(),
        )

    def mark_failed(self, entry_id: str) -> MemoryEntry | None:
        return self._store.mark_failed(self.skill_id, entry_id)


class RunTraceRecorder:
    """Append-only sanitized JSONL execution trace per run (~/.dawn/skills/<id>/traces/<run_id>.jsonl)."""

    def __init__(
        self,
        skill_id: str,
        run_id: str,
        *,
        secret_values: Sequence[str] = (),
    ) -> None:
        self.skill_id = skill_id
        self.run_id = sanitize_id(run_id, "run")
        self._secret_values = list(secret_values)
        self._seq = 0
        self.retry_count = 0
        self.strategy_switch_count = 0
        self.ai_diagnosis_count = 0
        self.human_takeover_count = 0
        self.captcha_count = 0
        self.error_count = 0
        self.final_status: str = "running"

        traces_dir = get_skill_traces_dir(skill_id)
        self.path = traces_dir / f"{self.run_id}.jsonl"
        self._prune_old_traces(traces_dir)

    def set_secret_values(self, secret_values: Sequence[str]) -> None:
        self._secret_values = [str(v) for v in secret_values if v]

    @property
    def needs_reflection(self) -> bool:
        """Whether this run had anomalies, retries, AI recovery, or human takeovers worth reflecting on."""
        return (
            self.retry_count > 0
            or self.strategy_switch_count > 0
            or self.ai_diagnosis_count > 0
            or self.human_takeover_count > 0
            or self.error_count > 0
            or self.final_status not in ("running", "success")
        )

    def stats(self) -> dict[str, Any]:
        return {
            "run_id": self.run_id,
            "skill_id": self.skill_id,
            "events": self._seq,
            "retry_count": self.retry_count,
            "strategy_switch_count": self.strategy_switch_count,
            "ai_diagnosis_count": self.ai_diagnosis_count,
            "human_takeover_count": self.human_takeover_count,
            "captcha_count": self.captcha_count,
            "error_count": self.error_count,
            "final_status": self.final_status,
            "needs_reflection": self.needs_reflection,
        }

    def record(self, event: str, data: dict[str, Any] | None = None) -> None:
        self._seq += 1
        safe_data = redact_payload(data or {}, self._secret_values)
        if event == "oav_result":
            attempts = safe_data.get("attempts") or []
            if isinstance(attempts, list) and len(attempts) > 1:
                self.retry_count += len(attempts) - 1
                self.strategy_switch_count += 1
            if not safe_data.get("ok"):
                self.error_count += 1
        elif event == "ai_diagnosis":
            self.ai_diagnosis_count += 1
        elif event == "human_takeover_started":
            self.human_takeover_count += 1
        elif event == "captcha_required":
            self.captcha_count += 1
        elif event in ("step_error", "run_error"):
            self.error_count += 1
        elif event == "run_completed":
            self.final_status = str(safe_data.get("status") or "completed")
            safe_data["trace_stats"] = self.stats()

        line_obj = {
            "ts": _utc_now_iso(),
            "seq": self._seq,
            "event": event,
            "data": safe_data,
        }
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with self.path.open("a", encoding="utf-8") as f:
                f.write(json.dumps(line_obj, ensure_ascii=False) + "\n")
        except Exception:
            # Never break skill execution due to trace I/O issues
            pass

    @staticmethod
    def _prune_old_traces(traces_dir: Path) -> None:
        try:
            files = sorted(
                traces_dir.glob("*.jsonl"),
                key=lambda p: p.stat().st_mtime,
                reverse=True,
            )
            for old in files[MAX_TRACES_PER_SKILL:]:
                old.unlink(missing_ok=True)
        except Exception:
            pass


def list_skill_traces(skill_id: str, *, limit: int = 15) -> list[dict[str, Any]]:
    traces_dir = get_skill_traces_dir(skill_id)
    files = sorted(traces_dir.glob("*.jsonl"), key=lambda p: p.stat().st_mtime, reverse=True)[:limit]
    summaries: list[dict[str, Any]] = []
    for fpath in files:
        events = read_skill_trace(skill_id, fpath.stem)
        if not events:
            continue
        first_ts = events[0].get("ts", "")
        last_event = events[-1]
        completed_data = last_event.get("data", {}) if last_event.get("event") == "run_completed" else {}
        trace_stats = completed_data.get("trace_stats") if isinstance(completed_data, dict) else None
        summaries.append(
            {
                "run_id": fpath.stem,
                "started_at": first_ts,
                "ended_at": last_event.get("ts", ""),
                "event_count": len(events),
                "status": completed_data.get("status", "incomplete") if isinstance(completed_data, dict) else "incomplete",
                "summary": completed_data.get("summary", "") if isinstance(completed_data, dict) else "",
                "needs_reflection": bool(trace_stats.get("needs_reflection")) if isinstance(trace_stats, dict) else False,
                "stats": trace_stats or {},
            }
        )
    return summaries


def read_skill_trace(skill_id: str, run_id: str) -> list[dict[str, Any]]:
    safe_run = sanitize_id(run_id, "")
    if not safe_run:
        return []
    fpath = get_skill_traces_dir(skill_id) / f"{safe_run}.jsonl"
    if not fpath.exists():
        return []
    items: list[dict[str, Any]] = []
    try:
        for line in fpath.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                items.append(json.loads(line))
            except Exception:
                continue
    except Exception:
        return []
    return items


memory_store = SkillMemoryStore()
