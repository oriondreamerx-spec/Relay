"""Configuration, path management, and origin/token settings for Dawn Local Skill Runtime."""

from __future__ import annotations

import os
import secrets
from pathlib import Path

ENGINE_VERSION = "1.1.0"
ENGINE_ROOT = Path(__file__).resolve().parent.parent
SKILLS_DIR = ENGINE_ROOT / "skills"

_EPHEMERAL_TOKEN: str | None = None

DEFAULT_ALLOWED_ORIGINS = {
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:3199",
    "http://127.0.0.1:3199",
    "https://relay-two-alpha.vercel.app",
}


def sanitize_id(raw: str, fallback: str = "default") -> str:
    safe = "".join(c for c in raw if c.isalnum() or c in ("_", "-")).strip("_-")
    return safe or fallback


def get_dawn_home() -> Path:
    raw = os.environ.get("DAWN_HOME", "~/.dawn")
    path = Path(raw).expanduser().resolve()
    path.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(path, 0o700)
    except OSError:
        pass
    return path


def get_installed_skills_dir() -> Path:
    path = get_dawn_home() / "installed_skills"
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_skill_state_dir(skill_id: str) -> Path:
    safe_id = sanitize_id(skill_id, fallback="")
    if not safe_id:
        raise ValueError("Invalid skill_id")
    path = get_dawn_home() / "skills" / safe_id
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_browser_profile_dir(profile_name: str = "default") -> Path:
    safe_name = sanitize_id(profile_name, fallback="default")
    path = get_dawn_home() / "browser_profiles" / safe_name
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_truth_catalog_dir() -> Path:
    path = get_dawn_home() / "truth_catalog"
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_snapshots_dir() -> Path:
    path = get_dawn_home() / "snapshots"
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_staging_dir() -> Path:
    path = get_dawn_home() / "staged_files"
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_ai_config_path() -> Path:
    return get_dawn_home() / "ai_config.json"


def get_engine_port() -> int:
    raw = os.environ.get("DAWN_ENGINE_PORT", "8765").strip()
    try:
        port = int(raw)
        if 1024 <= port <= 65535:
            return port
    except ValueError:
        pass
    return 8765


def get_native_bridge_url() -> str | None:
    raw = os.environ.get("DAWN_NATIVE_BRIDGE_URL", "").strip().rstrip("/")
    return raw or None


def get_bridge_token() -> str:
    global _EPHEMERAL_TOKEN
    env_token = os.environ.get("DAWN_BRIDGE_TOKEN", "").strip()
    if env_token:
        return env_token
    if _EPHEMERAL_TOKEN is None:
        _EPHEMERAL_TOKEN = secrets.token_hex(32)
        print(
            f"[dawn-local-engine] DAWN_BRIDGE_TOKEN not set; generated ephemeral dev token: {_EPHEMERAL_TOKEN}",
            flush=True,
        )
    return _EPHEMERAL_TOKEN


def get_allowed_origins() -> set[str]:
    origins = set(DEFAULT_ALLOWED_ORIGINS)
    extra = os.environ.get("DAWN_ALLOWED_ORIGINS", "")
    for item in extra.split(","):
        cleaned = item.strip().rstrip("/")
        if cleaned:
            origins.add(cleaned)
    return origins


def is_origin_allowed(origin: str | None) -> bool:
    if not origin:
        return True
    cleaned = origin.strip().rstrip("/")
    return cleaned in get_allowed_origins()


def expand_user_path(raw: str) -> Path:
    return Path(raw).expanduser().resolve()
