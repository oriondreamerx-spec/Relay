"""L1 Local Snapshot & Structured Diff Capability (~/.dawn/snapshots/)."""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path
from typing import Any

from app.config import get_snapshots_dir, sanitize_id
from app.models import DiffItem


class SnapshotDiffService:
    def __init__(self, base_dir: Path | None = None) -> None:
        self._base_dir = base_dir

    @property
    def root_dir(self) -> Path:
        if self._base_dir is not None:
            self._base_dir.mkdir(parents=True, exist_ok=True)
            return self._base_dir
        return get_snapshots_dir()

    def _snapshot_path(self, namespace: str, key: str) -> Path:
        ns_dir = self.root_dir / sanitize_id(namespace, "default")
        ns_dir.mkdir(parents=True, exist_ok=True)
        return ns_dir / f"{sanitize_id(key, 'snapshot')}.json"

    def load_snapshot(self, namespace: str, key: str) -> dict[str, Any] | None:
        p = self._snapshot_path(namespace, key)
        if not p.exists():
            return None
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else None
        except Exception:
            return None

    def save_snapshot(self, namespace: str, key: str, payload: dict[str, Any]) -> Path:
        p = self._snapshot_path(namespace, key)
        fd, tmp_name = tempfile.mkstemp(prefix=".snap.", suffix=".tmp", dir=str(p.parent))
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(payload, f, ensure_ascii=False, indent=2)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp_name, p)
        except Exception:
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
            raise
        return p

    def compare_and_save(
        self,
        namespace: str,
        key: str,
        current_payload: dict[str, Any],
        *,
        commit: bool = False,
        field_labels: dict[str, str] | None = None,
    ) -> list[DiffItem]:
        previous = self.load_snapshot(namespace, key) or {}
        labels = field_labels or {}
        all_keys = list(dict.fromkeys([*previous.keys(), *current_payload.keys()]))
        diffs: list[DiffItem] = []

        for field_key in all_keys:
            in_old = field_key in previous
            in_new = field_key in current_payload
            old_val = previous.get(field_key)
            new_val = current_payload.get(field_key)
            label = labels.get(field_key, field_key)

            if not in_old and in_new:
                diffs.append(
                    DiffItem(
                        field=field_key,
                        label=label,
                        old_value=None,
                        new_value=new_val,
                        kind="added",
                    )
                )
            elif in_old and not in_new:
                diffs.append(
                    DiffItem(
                        field=field_key,
                        label=label,
                        old_value=old_val,
                        new_value=None,
                        kind="removed",
                    )
                )
            elif old_val != new_val:
                diffs.append(
                    DiffItem(
                        field=field_key,
                        label=label,
                        old_value=old_val,
                        new_value=new_val,
                        kind="modified",
                    )
                )

        if commit:
            self.save_snapshot(namespace, key, current_payload)
        return diffs


snapshot_diff = SnapshotDiffService()
