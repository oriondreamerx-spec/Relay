#!/usr/bin/env python3
"""Entry point for Dawn Local High-Precision Engine (127.0.0.1:8765)."""

from __future__ import annotations

import os
import sys
from pathlib import Path

# Ensure local-engine root is importable regardless of cwd
ENGINE_ROOT = Path(__file__).resolve().parent
if str(ENGINE_ROOT) not in sys.path:
    sys.path.insert(0, str(ENGINE_ROOT))

import uvicorn  # noqa: E402
from app.config import get_bridge_token, get_engine_port  # noqa: E402


def main() -> None:
    port = get_engine_port()
    token = get_bridge_token()
    host = "127.0.0.1"

    print(
        f"[dawn-local-engine] Starting on http://{host}:{port} "
        f"(token_len={len(token)}, pid={os.getpid()})",
        flush=True,
    )
    uvicorn.run(
        "app.main:app",
        host=host,
        port=port,
        log_level=os.environ.get("DAWN_ENGINE_LOG_LEVEL", "info"),
        access_log=True,
    )


if __name__ == "__main__":
    main()
