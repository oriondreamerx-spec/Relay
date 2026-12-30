"""Dynamic Skill Plugin Registry (builtin + ~/.dawn/installed_skills/), generic config store, & drop matcher."""

from __future__ import annotations

import importlib.util
import inspect
import json
import os
import shutil
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml

from app.capabilities.l1_files import read_spreadsheet
from app.config import (
    SKILLS_DIR,
    get_installed_skills_dir,
    get_skill_state_dir,
)
from app.models import (
    SchemaField,
    SkillConfigResponse,
    SkillConfigUpdate,
    SkillFileSignature,
    SkillSafeguards,
    SkillSummary,
    SkillTriggers,
)
from app.sdk import BaseSkillExecutor
from app.security import vault


@dataclass
class LoadedSkill:
    skill_id: str
    skill_dir: Path
    manifest: dict[str, Any]
    source: str  # "builtin" | "installed"
    execution_mode: str  # "python" | "pipeline" | "playbook"
    instructions_text: str = ""


def _parse_schema_fields(raw_list: Any) -> list[SchemaField]:
    if not isinstance(raw_list, list):
        return []
    out: list[SchemaField] = []
    for item in raw_list:
        if isinstance(item, dict) and item.get("key"):
            try:
                out.append(SchemaField.model_validate(item))
            except Exception:
                pass
    return out


def _detect_execution_mode(skill_dir: Path, manifest: dict[str, Any]) -> str:
    if (skill_dir / "executor.py").exists():
        return "python"
    if isinstance(manifest.get("pipeline"), list) and len(manifest["pipeline"]) > 0:
        return "pipeline"
    return "playbook"


def _read_instructions(skill_dir: Path, manifest: dict[str, Any]) -> str:
    for fname in ("SKILL.md", "instructions.md", "README.md"):
        p = skill_dir / fname
        if p.exists() and p.is_file():
            try:
                return p.read_text(encoding="utf-8")
            except Exception:
                pass
    inline = manifest.get("instructions")
    return str(inline) if inline else ""


def _state_meta_file(skill_id: str) -> Path:
    return get_skill_state_dir(skill_id) / "meta.json"


def _read_state_meta(skill_id: str) -> dict[str, Any]:
    p = _state_meta_file(skill_id)
    if not p.exists():
        return {"enabled": True}
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {"enabled": True}
    except Exception:
        return {"enabled": True}


def _write_state_meta(skill_id: str, meta: dict[str, Any]) -> None:
    p = _state_meta_file(skill_id)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")


def discover_skills() -> dict[str, LoadedSkill]:
    """Scan built-in skills/ and user ~/.dawn/installed_skills/ dynamically."""
    found: dict[str, LoadedSkill] = {}

    scan_roots = [
        (SKILLS_DIR, "builtin"),
        (get_installed_skills_dir(), "installed"),
    ]
    for root, source in scan_roots:
        if not root.exists():
            continue
        for yaml_path in sorted(root.glob("*/skill.yaml")):
            try:
                raw = yaml.safe_load(yaml_path.read_text(encoding="utf-8"))
                if not isinstance(raw, dict) or not raw.get("id"):
                    continue
                skill_id = str(raw["id"]).strip()
                skill_dir = yaml_path.parent
                mode = _detect_execution_mode(skill_dir, raw)
                instr = _read_instructions(skill_dir, raw)
                found[skill_id] = LoadedSkill(
                    skill_id=skill_id,
                    skill_dir=skill_dir,
                    manifest=raw,
                    source=source,
                    execution_mode=mode,
                    instructions_text=instr,
                )
            except Exception as exc:
                print(f"[registry] Failed to load {yaml_path}: {exc}", flush=True)
    return found


def get_loaded_skill(skill_id: str) -> LoadedSkill | None:
    return discover_skills().get(skill_id)


def load_skill_executor(loaded: LoadedSkill) -> BaseSkillExecutor:
    """Dynamically load executor.py, or return Pipeline / GenericAgent executor for zero-code skills."""
    if loaded.execution_mode == "python":
        exec_file = loaded.skill_dir / "executor.py"
        if not exec_file.exists():
            raise FileNotFoundError(f"技能 {loaded.skill_id} 缺少 executor.py")

        module_name = f"dawn_dynamic_skill_{loaded.skill_id}_{int(exec_file.stat().st_mtime_ns)}"
        # Ensure skill_dir is temporarily importable for helper modules inside the package
        added_path = False
        skill_dir_str = str(loaded.skill_dir)
        if skill_dir_str not in sys.path:
            sys.path.insert(0, skill_dir_str)
            added_path = True
        try:
            spec = importlib.util.spec_from_file_location(module_name, str(exec_file))
            if spec is None or spec.loader is None:
                raise RuntimeError(f"无法加载技能模块：{exec_file}")
            mod = importlib.util.module_from_spec(spec)
            # Register in sys.modules before exec_module so @dataclass with
            # `from __future__ import annotations` can resolve cls.__module__.
            sys.modules[module_name] = mod
            try:
                spec.loader.exec_module(mod)
            except Exception:
                sys.modules.pop(module_name, None)
                raise

            for _, obj in inspect.getmembers(mod, inspect.isclass):
                if issubclass(obj, BaseSkillExecutor) and obj is not BaseSkillExecutor:
                    return obj()
            raise RuntimeError(
                f"技能 {loaded.skill_id}/executor.py 未定义继承自 BaseSkillExecutor 的执行器类"
            )
        finally:
            if added_path and skill_dir_str in sys.path:
                sys.path.remove(skill_dir_str)

    from app.generic_executor import GenericPlaybookExecutor, PipelineSkillExecutor

    if loaded.execution_mode == "pipeline":
        return PipelineSkillExecutor(loaded.manifest)
    return GenericPlaybookExecutor(loaded.manifest, loaded.instructions_text)


# --- Schema-Driven Generic Config Store ---

def _config_file(skill_id: str) -> Path:
    return get_skill_state_dir(skill_id) / "config.json"


def _secret_ns(skill_id: str) -> str:
    return f"skill:{skill_id}"


def _secret_field_keys(schema: list[SchemaField]) -> set[str]:
    return {f.key for f in schema if f.secret or f.type == "password"}


def read_skill_config_values(loaded: LoadedSkill) -> tuple[dict[str, Any], list[str]]:
    schema = _parse_schema_fields(loaded.manifest.get("local_config_schema", []))
    secret_keys = _secret_field_keys(schema)

    values: dict[str, Any] = {}
    for field in schema:
        if field.key not in secret_keys and field.default is not None:
            values[field.key] = field.default

    cfg_path = _config_file(loaded.skill_id)
    if cfg_path.exists():
        try:
            saved = json.loads(cfg_path.read_text(encoding="utf-8"))
            if isinstance(saved, dict):
                for k, v in saved.items():
                    if k not in secret_keys:
                        values[k] = v
        except Exception:
            pass

    secrets_set = [k for k in sorted(secret_keys) if vault.has_secret(_secret_ns(loaded.skill_id), k)]
    return values, secrets_set


def is_skill_configured(loaded: LoadedSkill) -> bool:
    schema = _parse_schema_fields(loaded.manifest.get("local_config_schema", []))
    if not schema:
        return True
    values, secrets_set = read_skill_config_values(loaded)
    secret_keys = _secret_field_keys(schema)
    for field in schema:
        if not field.required:
            continue
        if field.key in secret_keys:
            if field.key not in secrets_set:
                return False
        else:
            val = values.get(field.key)
            if val is None or (isinstance(val, str) and not val.strip()):
                return False
    return True


def get_skill_config_response(loaded: LoadedSkill) -> SkillConfigResponse:
    schema = _parse_schema_fields(loaded.manifest.get("local_config_schema", []))
    values, secrets_set = read_skill_config_values(loaded)
    return SkillConfigResponse(
        skill_id=loaded.skill_id,
        values=values,
        secret_keys_set=secrets_set,
        isConfigured=is_skill_configured(loaded),
        local_config_schema=schema,
    )


def save_skill_config(loaded: LoadedSkill, update: SkillConfigUpdate) -> SkillConfigResponse:
    schema = _parse_schema_fields(loaded.manifest.get("local_config_schema", []))
    secret_keys = _secret_field_keys(schema)
    current_values, _ = read_skill_config_values(loaded)

    merged = dict(current_values)
    for k, v in update.values.items():
        if k in secret_keys:
            # Automatically reroute accidental secret values into encrypted vault
            if isinstance(v, str) and v.strip():
                vault.set_secret(_secret_ns(loaded.skill_id), k, v)
        else:
            merged[k] = v

    state_dir = get_skill_state_dir(loaded.skill_id)
    target = _config_file(loaded.skill_id)
    fd, tmp_name = tempfile.mkstemp(prefix=".cfg.", suffix=".tmp", dir=str(state_dir))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(merged, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_name, target)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise

    for key in update.clear_secrets:
        vault.delete_secret(_secret_ns(loaded.skill_id), key)
    for key, val in update.secrets.items():
        if val is not None and str(val).strip() != "":
            vault.set_secret(_secret_ns(loaded.skill_id), key, str(val))

    return get_skill_config_response(loaded)


def set_skill_enabled(skill_id: str, enabled: bool) -> bool:
    loaded = get_loaded_skill(skill_id)
    if loaded is None:
        return False
    meta = _read_state_meta(skill_id)
    meta["enabled"] = bool(enabled)
    _write_state_meta(skill_id, meta)
    return True


def uninstall_skill(skill_id: str) -> tuple[bool, str]:
    loaded = get_loaded_skill(skill_id)
    if loaded is None:
        return False, f"未找到技能：{skill_id}"
    if loaded.source != "installed":
        return False, "内置技能不支持卸载，可通过停用开关隐藏"
    shutil.rmtree(loaded.skill_dir, ignore_errors=True)
    vault.delete_namespace(_secret_ns(skill_id))
    return True, f"已卸载本地技能：{skill_id}"


def build_skill_summary(loaded: LoadedSkill) -> SkillSummary:
    m = loaded.manifest
    triggers_raw = m.get("triggers") or {}
    if isinstance(triggers_raw, dict):
        fs_raw = triggers_raw.get("file_signatures") or {}
        triggers = SkillTriggers(
            intents=[str(x) for x in (triggers_raw.get("intents") or [])],
            file_signatures=SkillFileSignature(
                extensions=[str(x).lower() for x in (fs_raw.get("extensions") or [])],
                header_keywords=[str(x) for x in (fs_raw.get("header_keywords") or [])],
            ),
        )
    else:
        triggers = SkillTriggers()

    sg_raw = m.get("safeguards") or {}
    safeguards = SkillSafeguards(
        require_human_review_before_commit=bool(
            sg_raw.get("require_human_review_before_commit", False)
        ),
        conservation_assertions=[str(x) for x in (sg_raw.get("conservation_assertions") or [])],
    )

    meta = _read_state_meta(loaded.skill_id)
    return SkillSummary(
        id=loaded.skill_id,
        version=str(m.get("version", "1.0.0")),
        name=str(m.get("name", loaded.skill_id)),
        short_desc=str(m.get("short_desc", "")),
        category=str(m.get("category", "general")),
        dewdrop_color=str(m.get("dewdrop_color", "#D46A43")),
        allow_cloud_ai=bool(m.get("allow_cloud_ai", True)),
        required_layers=[str(x) for x in (m.get("required_layers") or ["L1"])],
        requires_macos_accessibility=bool(m.get("requires_macos_accessibility", False)),
        requires_macos_screen_recording=bool(m.get("requires_macos_screen_recording", False)),
        execution_mode=loaded.execution_mode,  # type: ignore[arg-type]
        source=loaded.source,  # type: ignore[arg-type]
        enabled=bool(meta.get("enabled", True)),
        isConfigured=is_skill_configured(loaded),
        triggers=triggers,
        local_config_schema=_parse_schema_fields(m.get("local_config_schema", [])),
        run_params_schema=_parse_schema_fields(m.get("run_params_schema", [])),
        safeguards=safeguards,
        has_instructions=bool(loaded.instructions_text.strip()),
        installed_at=meta.get("installed_at"),
    )


def list_skill_summaries() -> list[SkillSummary]:
    return [build_skill_summary(loaded) for loaded in discover_skills().values()]


def match_dropped_files(paths: list[str]) -> list[dict[str, Any]]:
    """Match Finder-dropped POSIX file paths against enabled skills' file_signatures."""
    exts = {Path(p).suffix.lower() for p in paths if p}
    header_samples: set[str] = set()
    for raw_p in paths[:3]:
        p = Path(raw_p).expanduser()
        if p.exists() and p.is_file() and p.suffix.lower() in (".xlsx", ".csv"):
            try:
                sheet = read_spreadsheet(p, max_header_scan=6)
                for h in sheet.headers:
                    header_samples.add(h.lower())
                for line in sheet.title_lines:
                    header_samples.add(line.lower())
            except Exception:
                pass

    matches: list[dict[str, Any]] = []
    for summary in list_skill_summaries():
        if not summary.enabled:
            continue
        sig = summary.triggers.file_signatures
        score = 0
        matched_reasons: list[str] = []

        if sig.extensions:
            overlap = exts.intersection({e.lower() for e in sig.extensions})
            if overlap:
                score += 10 * len(overlap)
                matched_reasons.append(f"文件类型匹配 ({', '.join(sorted(overlap))})")

        if sig.header_keywords and header_samples:
            hits = [
                kw
                for kw in sig.header_keywords
                if any(kw.lower() in h for h in header_samples)
            ]
            if hits:
                score += 25 * len(hits)
                matched_reasons.append(f"表头关键字匹配 ({', '.join(hits[:3])})")

        # Also offer skills that declare a path_list input parameter as low-priority fallback
        has_path_param = any(f.type == "path_list" for f in summary.run_params_schema)
        if score == 0 and has_path_param and paths:
            score = 1
            matched_reasons.append("支持文件输入参数")

        if score > 0:
            matches.append(
                {
                    "skill_id": summary.id,
                    "name": summary.name,
                    "short_desc": summary.short_desc,
                    "dewdrop_color": summary.dewdrop_color,
                    "score": score,
                    "reasons": matched_reasons,
                }
            )

    matches.sort(key=lambda m: m["score"], reverse=True)
    return matches[:5]
