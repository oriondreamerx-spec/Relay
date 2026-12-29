"""Configuration, path management, and origin/token settings for Dawn Local Engine."""

from __future__ import annotations

import os
import secrets
from pathlib import Path

ENGINE_VERSION = "0.2.0"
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


def get_dawn_home() -> Path:
    raw = os.environ.get("DAWN_HOME", "~/.dawn")
    path = Path(raw).expanduser().resolve()
    path.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(path, 0o700)
    except OSError:
        pass
    return path


def get_skill_state_dir(skill_id: str) -> Path:
    safe_id = "".join(c for c in skill_id if c.isalnum() or c in ("_", "-"))
    if not safe_id:
        raise ValueError("Invalid skill_id")
    path = get_dawn_home() / "skills" / safe_id
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_browser_profile_dir(skill_id: str, profile_namespace: str = "default") -> Path:
    safe_id = "".join(c for c in skill_id if c.isalnum() or c in ("_", "-"))
    safe_ns = "".join(c for c in profile_namespace if c.isalnum() or c in ("_", "-")) or "default"
    path = get_dawn_home() / "browser_profiles" / safe_id / safe_ns
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_engine_port() -> int:
    raw = os.environ.get("DAWN_ENGINE_PORT", "8765").strip()
    try:
        port = int(raw)
        if 1024 <= port <= 65535:
            return port
    except ValueError:
        pass
    return 8765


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
