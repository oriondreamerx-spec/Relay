"""L1 Local Truth Catalog (~/.dawn/truth_catalog/) for entity/alias disambiguation & school calendar."""

from __future__ import annotations

import csv
import datetime
import io
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from app.config import get_truth_catalog_dir
from app.models import DisambiguateOption


@dataclass
class EntityResolution:
    status: str  # "exact" | "ambiguous" | "not_found"
    match: DisambiguateOption | None = None
    candidates: list[DisambiguateOption] = field(default_factory=list)


@dataclass
class CalendarDateInfo:
    date: str
    weekday_cn: str
    teaching_week: int | None
    semester: str
    is_holiday: bool
    holiday_name: str | None = None


CN_WEEKDAYS = ("周一", "周二", "周三", "周四", "周五", "周六", "周日")


class TruthCatalogService:
    def __init__(self, base_dir: Path | None = None) -> None:
        self._base_dir = base_dir
        self._csv_cache: dict[str, list[dict[str, str]]] = {}
        self._json_cache: dict[str, Any] = {}

    @property
    def catalog_dir(self) -> Path:
        if self._base_dir is not None:
            self._base_dir.mkdir(parents=True, exist_ok=True)
            return self._base_dir
        return get_truth_catalog_dir()

    def reload(self) -> dict[str, Any]:
        self._csv_cache.clear()
        self._json_cache.clear()
        return self.summary()

    def summary(self) -> dict[str, Any]:
        root = self.catalog_dir
        files: list[dict[str, Any]] = []
        for p in sorted(root.iterdir()):
            if not p.is_file() or p.name.startswith("."):
                continue
            ext = p.suffix.lower()
            if ext not in (".csv", ".json"):
                continue
            entry_count = 0
            try:
                if ext == ".csv":
                    entry_count = len(self.load_csv(p.name))
                else:
                    data = self.load_json(p.name)
                    if isinstance(data, list):
                        entry_count = len(data)
                    elif isinstance(data, dict):
                        entry_count = len(data)
            except Exception:
                entry_count = 0
            files.append(
                {
                    "filename": p.name,
                    "type": ext.lstrip("."),
                    "size_bytes": p.stat().st_size,
                    "entries": entry_count,
                }
            )
        return {
            "catalog_dir": str(root),
            "file_count": len(files),
            "files": files,
        }

    def load_csv(self, filename: str) -> list[dict[str, str]]:
        if filename in self._csv_cache:
            return self._csv_cache[filename]
        target = (self.catalog_dir / filename).resolve()
        target.relative_to(self.catalog_dir.resolve())
        if not target.exists():
            return []
        raw_bytes = target.read_bytes()
        text = None
        for enc in ("utf-8-sig", "utf-8", "gb18030"):
            try:
                text = raw_bytes.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        if text is None:
            return []
        rows: list[dict[str, str]] = []
        reader = csv.DictReader(io.StringIO(text))
        for row in reader:
            cleaned = {str(k).strip(): str(v).strip() for k, v in row.items() if k is not None}
            if any(cleaned.values()):
                rows.append(cleaned)
        self._csv_cache[filename] = rows
        return rows

    def load_json(self, filename: str) -> Any:
        if filename in self._json_cache:
            return self._json_cache[filename]
        target = (self.catalog_dir / filename).resolve()
        target.relative_to(self.catalog_dir.resolve())
        if not target.exists():
            return {}
        data = json.loads(target.read_text(encoding="utf-8"))
        self._json_cache[filename] = data
        return data

    def resolve_entity(
        self,
        csv_filename: str,
        query: str,
        *,
        name_col: str = "name",
        aliases_col: str = "aliases",
        value_col: str | None = None,
        subtitle_cols: tuple[str, ...] = ("department", "dept", "college", "title", "id", "code"),
    ) -> EntityResolution:
        q = query.strip()
        if not q:
            return EntityResolution(status="not_found", candidates=[])
        q_lower = q.lower()
        rows = self.load_csv(csv_filename)
        if not rows:
            return EntityResolution(status="not_found", candidates=[])

        exact_hits: list[DisambiguateOption] = []
        partial_hits: list[DisambiguateOption] = []

        for row in rows:
            name_val = row.get(name_col, "").strip()
            if not name_val:
                continue
            aliases_raw = row.get(aliases_col, "")
            aliases = [
                a.strip()
                for a in aliases_raw.replace("；", ";").replace("，", ",").replace("|", ",").split(",")
                for sub in a.split(";")
                if sub.strip()
            ]
            # Normalize split
            flat_aliases: list[str] = []
            for part in aliases_raw.replace("；", ",").replace(";", ",").replace("，", ",").replace("|", ",").split(","):
                if part.strip():
                    flat_aliases.append(part.strip())

            subtitles = [row[c] for c in subtitle_cols if c in row and row[c]]
            subtitle_str = " · ".join(subtitles[:2]) if subtitles else None
            label = f"{name_val}（{subtitle_str}）" if subtitle_str else name_val
            val = row.get(value_col, "") if value_col else ""
            if not val:
                val = row.get("id") or row.get("code") or name_val

            opt = DisambiguateOption(
                label=label,
                value=val,
                subtitle=subtitle_str,
                record=dict(row),
            )

            all_names_lower = [name_val.lower(), *[a.lower() for a in flat_aliases]]
            if q_lower in all_names_lower:
                exact_hits.append(opt)
            elif any(q_lower in n or n in q_lower for n in all_names_lower):
                partial_hits.append(opt)

        if len(exact_hits) == 1:
            return EntityResolution(status="exact", match=exact_hits[0], candidates=exact_hits)
        if len(exact_hits) > 1:
            return EntityResolution(status="ambiguous", candidates=exact_hits)
        if len(partial_hits) == 1:
            return EntityResolution(status="exact", match=partial_hits[0], candidates=partial_hits)
        if len(partial_hits) > 1:
            return EntityResolution(status="ambiguous", candidates=partial_hits)
        return EntityResolution(status="not_found", candidates=[])

    def resolve_calendar_date(
        self,
        date_str: str,
        *,
        calendar_file: str = "school_calendar.json",
    ) -> CalendarDateInfo:
        dt = datetime.date.fromisoformat(date_str.strip()[:10])
        weekday_cn = CN_WEEKDAYS[dt.weekday()]
        cal = self.load_json(calendar_file) if (self.catalog_dir / calendar_file).exists() else {}

        semester = str(cal.get("semester", ""))
        teaching_week: int | None = None
        start_raw = cal.get("term_start_date") or cal.get("semester_start")
        if start_raw:
            start_dt = datetime.date.fromisoformat(str(start_raw)[:10])
            delta_days = (dt - start_dt).days
            if delta_days >= 0:
                teaching_week = delta_days // 7 + 1

        holidays = cal.get("holidays", {})
        is_holiday = False
        holiday_name: str | None = None
        iso = dt.isoformat()
        if isinstance(holidays, dict) and iso in holidays:
            is_holiday = True
            holiday_name = str(holidays[iso])
        elif isinstance(holidays, list):
            for item in holidays:
                if isinstance(item, str) and item == iso:
                    is_holiday = True
                    holiday_name = "法定节假日"
                    break
                if isinstance(item, dict) and item.get("date") == iso:
                    is_holiday = True
                    holiday_name = str(item.get("name", "法定节假日"))
                    break

        return CalendarDateInfo(
            date=iso,
            weekday_cn=weekday_cn,
            teaching_week=teaching_week,
            semester=semester,
            is_holiday=is_holiday,
            holiday_name=holiday_name,
        )


truth_catalog = TruthCatalogService()
