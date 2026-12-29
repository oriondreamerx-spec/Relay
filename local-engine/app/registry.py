"""Skill manifest registry & local skill configuration store."""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path
from typing import Any

import yaml

from app.config import SKILLS_DIR, get_skill_state_dir
from app.models import SkillConfigResponse, SkillConfigUpdate, SkillSummary
from app.security import vault


def load_skill_manifests() -> dict[str, dict[str, Any]]:
    manifests: dict[str, dict[str, Any]] = {}
    if not SKILLS_DIR.exists():
        return manifests

    for yaml_path in sorted(SKILLS_DIR.glob("*/skill.yaml")):
        try:
            raw = yaml.safe_load(yaml_path.read_text(encoding="utf-8"))
            if isinstance(raw, dict) and raw.get("id"):
                raw["_dir"] = str(yaml_path.parent)
                manifests[str(raw["id"])] = raw
        except Exception as exc:
            print(f"[registry] Failed to load {yaml_path}: {exc}", flush=True)
    return manifests


def _config_file(skill_id: str) -> Path:
    return get_skill_state_dir(skill_id) / "config.json"


def _custom_profile_file(skill_id: str) -> Path:
    return get_skill_state_dir(skill_id) / "site_profile.yaml"


def read_skill_config_dict(skill_id: str) -> dict[str, Any]:
    path = _config_file(skill_id)
    defaults = {
        "jwxt_login_url": "",
        "username": "",
        "output_dir": "~/Downloads/Dawn_成绩单",
        "profile_preset": "custom",
    }
    if not path.exists():
        return defaults
    try:
        parsed = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(parsed, dict):
            # Strip any accidental secret field from plain JSON config
            parsed.pop("password", None)
            return {**defaults, **parsed}
    except Exception:
        pass
    return defaults


def is_skill_configured(skill_id: str) -> bool:
    cfg = read_skill_config_dict(skill_id)
    has_pw = vault.has_secret(skill_id, "password")
    url = str(cfg.get("jwxt_login_url", "")).strip()
    username = str(cfg.get("username", "")).strip()
    preset = str(cfg.get("profile_preset", "custom")).strip()
    if preset == "mock_demo" and not url:
        url = "http://127.0.0.1:18999/login"
    return bool(url and username and has_pw)


def get_skill_config_response(skill_id: str) -> SkillConfigResponse:
    cfg = read_skill_config_dict(skill_id)
    has_pw = vault.has_secret(skill_id, "password")
    profile_path = _custom_profile_file(skill_id)
    return SkillConfigResponse(
        skill_id=skill_id,
        config=cfg,
        hasPassword=has_pw,
        siteProfilePath=str(profile_path),
        hasCustomSiteProfile=profile_path.exists(),
        isConfigured=is_skill_configured(skill_id),
    )


def save_skill_config(skill_id: str, update: SkillConfigUpdate) -> SkillConfigResponse:
    state_dir = get_skill_state_dir(skill_id)
    clean_url = update.jwxt_login_url.strip()
    clean_username = update.username.strip()
    clean_output = update.output_dir.strip() or "~/Downloads/Dawn_成绩单"
    clean_preset = update.profile_preset.strip() or "custom"

    if clean_preset == "mock_demo" and not clean_url:
        clean_url = "http://127.0.0.1:18999/login"

    payload = {
        "jwxt_login_url": clean_url,
        "username": clean_username,
        "output_dir": clean_output,
        "profile_preset": clean_preset,
    }

    target = _config_file(skill_id)
    fd, tmp_name = tempfile.mkstemp(prefix=".cfg.", suffix=".tmp", dir=str(state_dir))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_name, target)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise

    if update.clear_password:
        vault.delete_secret(skill_id, "password")
    elif update.password is not None and update.password.strip() != "":
        vault.set_secret(skill_id, "password", update.password)

    return get_skill_config_response(skill_id)


def list_skill_summaries() -> list[SkillSummary]:
    manifests = load_skill_manifests()
    result: list[SkillSummary] = []
    for skill_id, m in manifests.items():
        triggers = m.get("triggers", {})
        intents = triggers.get("intents", []) if isinstance(triggers, dict) else []
        result.append(
            SkillSummary(
                id=skill_id,
                version=str(m.get("version", "1.0.0")),
                name=str(m.get("name", skill_id)),
                short_desc=str(m.get("short_desc", "")),
                category=str(m.get("category", "general")),
                dewdrop_color=str(m.get("dewdrop_color", "#FF7A59")),
                execution_scope=str(m.get("execution_scope", "local_only")),
                executor_layer=str(m.get("executor_layer", "L2_playwright")),
                isConfigured=is_skill_configured(skill_id),
                triggers=[str(x) for x in intents],
                local_config_schema=list(m.get("local_config_schema", [])),
                run_params_schema=list(m.get("run_params_schema", [])),
            )
        )
    return result
