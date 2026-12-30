"""Local-only encrypted credential vault (~/.dawn/secrets.enc) using Fernet."""

from __future__ import annotations

import json
import os
import tempfile
import threading
from pathlib import Path
from typing import Any

from cryptography.fernet import Fernet, InvalidToken

from app.config import get_dawn_home

_LOCK = threading.Lock()


class LocalSecretVault:
    def __init__(self, base_dir: Path | None = None) -> None:
        self._base_dir = base_dir

    @property
    def base_dir(self) -> Path:
        return self._base_dir if self._base_dir is not None else get_dawn_home()

    @property
    def key_path(self) -> Path:
        return self.base_dir / ".machine.key"

    @property
    def vault_path(self) -> Path:
        return self.base_dir / "secrets.enc"

    def _ensure_fernet(self) -> Fernet:
        self.base_dir.mkdir(parents=True, exist_ok=True)
        if self.key_path.exists():
            key = self.key_path.read_bytes().strip()
        else:
            key = Fernet.generate_key()
            fd = os.open(
                str(self.key_path),
                os.O_WRONLY | os.O_CREAT | os.O_TRUNC,
                0o600,
            )
            try:
                os.write(fd, key)
            finally:
                os.close(fd)
        try:
            os.chmod(self.key_path, 0o600)
        except OSError:
            pass
        return Fernet(key)

    def _read_all_unlocked(self) -> dict[str, dict[str, Any]]:
        if not self.vault_path.exists():
            return {}
        fernet = self._ensure_fernet()
        raw = self.vault_path.read_bytes()
        if not raw:
            return {}
        try:
            decrypted = fernet.decrypt(raw)
            data = json.loads(decrypted.decode("utf-8"))
            return data if isinstance(data, dict) else {}
        except (InvalidToken, ValueError, json.JSONDecodeError):
            return {}

    def _write_all_unlocked(self, data: dict[str, dict[str, Any]]) -> None:
        fernet = self._ensure_fernet()
        payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
        encrypted = fernet.encrypt(payload)

        fd, tmp_name = tempfile.mkstemp(
            prefix=".secrets.",
            suffix=".tmp",
            dir=str(self.base_dir),
        )
        try:
            os.chmod(tmp_name, 0o600)
            with os.fdopen(fd, "wb") as f:
                f.write(encrypted)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp_name, self.vault_path)
            try:
                os.chmod(self.vault_path, 0o600)
            except OSError:
                pass
        except Exception:
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
            raise

    def set_secret(self, namespace: str, key: str, value: str) -> None:
        with _LOCK:
            data = self._read_all_unlocked()
            bucket = data.setdefault(namespace, {})
            bucket[key] = value
            self._write_all_unlocked(data)

    def get_secret(self, namespace: str, key: str) -> str | None:
        with _LOCK:
            data = self._read_all_unlocked()
            val = data.get(namespace, {}).get(key)
            return str(val) if val is not None and str(val) != "" else None

    def has_secret(self, namespace: str, key: str) -> bool:
        return self.get_secret(namespace, key) is not None

    def list_keys(self, namespace: str) -> list[str]:
        with _LOCK:
            data = self._read_all_unlocked()
            bucket = data.get(namespace, {})
            if not isinstance(bucket, dict):
                return []
            return [str(k) for k, v in bucket.items() if v is not None and str(v) != ""]

    def delete_secret(self, namespace: str, key: str) -> None:
        with _LOCK:
            data = self._read_all_unlocked()
            if namespace in data and key in data[namespace]:
                del data[namespace][key]
                self._write_all_unlocked(data)

    def delete_namespace(self, namespace: str) -> None:
        with _LOCK:
            data = self._read_all_unlocked()
            if namespace in data:
                del data[namespace]
                self._write_all_unlocked(data)


vault = LocalSecretVault()
