"""L1 Deterministic File & Document Capability Layer.

Covers:
- Smart spreadsheet reading (auto-skipping title rows, preserving 1-based row numbers for provenance)
- Atomic styled spreadsheet writing
- Word docxtpl hard-field injection with python-docx full readback verification
- Anti-disguised-HTML download verification with magic-byte + openpyxl row validation
- Atomic file rename
"""

from __future__ import annotations

import csv
import io
import os
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Sequence

import openpyxl
from docx import Document
from docxtpl import DocxTemplate
from openpyxl.styles import Font, PatternFill

DEFAULT_ALLOWED_EXTENSIONS = (".xls", ".xlsx", ".csv", ".pdf", ".docx")

HTML_SIGNATURES = (
    b"<!doctype html",
    b"<html",
    b"<head",
    b"<body",
    b"<script",
    b"<title>",
    b"window.location",
)


@dataclass
class SpreadsheetRow:
    row_number: int
    data: dict[str, Any]


@dataclass
class SpreadsheetData:
    path: str
    sheet_name: str
    header_row_index: int
    headers: list[str]
    rows: list[SpreadsheetRow] = field(default_factory=list)
    title_lines: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "path": self.path,
            "sheet_name": self.sheet_name,
            "header_row_index": self.header_row_index,
            "headers": self.headers,
            "title_lines": self.title_lines,
            "rows": [{"row_number": r.row_number, "data": r.data} for r in self.rows],
        }


@dataclass
class DocxRenderResult:
    output_path: str
    verified: bool
    missing_hard_fields: list[str] = field(default_factory=list)
    readback_excerpt: str = ""


@dataclass
class VerificationResult:
    ok: bool
    size_bytes: int = 0
    row_count: int | None = None
    sheet_count: int | None = None
    is_html_disguised: bool = False
    error_reason: str | None = None


def _looks_like_html(head_bytes: bytes) -> bool:
    sample = head_bytes.lstrip().lower()
    return any(sig in sample for sig in HTML_SIGNATURES)


def atomic_rename(src: str | Path, dst: str | Path) -> Path:
    src_p = Path(src)
    dst_p = Path(dst).expanduser().resolve()
    dst_p.parent.mkdir(parents=True, exist_ok=True)
    os.replace(str(src_p), str(dst_p))
    return dst_p


def read_spreadsheet(
    path: str | Path,
    *,
    expected_headers: Sequence[str] | None = None,
    max_header_scan: int = 10,
    sheet_name: str | None = None,
) -> SpreadsheetData:
    file_path = Path(path).expanduser().resolve()
    if not file_path.exists():
        raise FileNotFoundError(f"表格文件不存在：{file_path}")

    ext = file_path.suffix.lower()
    raw_rows: list[tuple[int, list[Any]]] = []
    active_sheet_name = sheet_name or "CSV"

    if ext == ".csv":
        raw_bytes = file_path.read_bytes()
        decoded = None
        for enc in ("utf-8-sig", "utf-8", "gb18030"):
            try:
                decoded = raw_bytes.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        if decoded is None:
            raise ValueError("无法识别 CSV 文件编码")
        reader = csv.reader(io.StringIO(decoded))
        for idx, row in enumerate(reader, start=1):
            raw_rows.append((idx, list(row)))
    else:
        wb = None
        try:
            with file_path.open("rb") as fh:
                wb = openpyxl.load_workbook(fh, read_only=True, data_only=True)
                ws = wb[sheet_name] if (sheet_name and sheet_name in wb.sheetnames) else wb.active
                if ws is None:
                    raise ValueError("Excel 工作簿不含有效工作表")
                active_sheet_name = ws.title
                for idx, row in enumerate(ws.iter_rows(values_only=True), start=1):
                    raw_rows.append((idx, list(row)))
        finally:
            if wb is not None:
                try:
                    wb.close()
                except Exception:
                    pass

    # Locate the real header row within the top `max_header_scan` rows
    scan_limit = min(len(raw_rows), max_header_scan)
    best_idx = 0
    best_score = -1
    expected_norm = [h.strip().lower() for h in (expected_headers or []) if h.strip()]

    for i in range(scan_limit):
        _, cells = raw_rows[i]
        non_empty = [str(c).strip() for c in cells if c is not None and str(c).strip() != ""]
        if not non_empty:
            continue
        if expected_norm:
            joined = [c.lower() for c in non_empty]
            hits = sum(1 for exp in expected_norm if any(exp in cell for cell in joined))
            score = hits * 100 + len(non_empty)
        else:
            # Prefer the first row with >= 2 distinct string cells (skipping single-cell merged titles)
            str_cells = [c for c in non_empty if not _is_pure_number(c)]
            score = (len(str_cells) * 10) if len(non_empty) >= 2 else len(non_empty)
        if score > best_score:
            best_score = score
            best_idx = i

    if not raw_rows:
        return SpreadsheetData(
            path=str(file_path),
            sheet_name=active_sheet_name,
            header_row_index=1,
            headers=[],
            rows=[],
            title_lines=[],
        )

    title_lines: list[str] = []
    for i in range(best_idx):
        _, cells = raw_rows[i]
        parts = [str(c).strip() for c in cells if c is not None and str(c).strip()]
        if parts:
            title_lines.append(" ".join(parts))

    header_row_number, header_cells = raw_rows[best_idx]
    headers: list[str] = []
    seen: dict[str, int] = {}
    for col_idx, cell in enumerate(header_cells):
        raw_name = str(cell).strip() if cell is not None else ""
        if not raw_name:
            raw_name = f"col_{col_idx + 1}"
        count = seen.get(raw_name, 0)
        seen[raw_name] = count + 1
        headers.append(raw_name if count == 0 else f"{raw_name}_{count + 1}")

    # Trim trailing auto-generated empty columns that have no data below
    last_real_col = len(headers) - 1
    while last_real_col >= 0 and headers[last_real_col].startswith("col_"):
        col_has_val = any(
            last_real_col < len(cells) and cells[last_real_col] is not None and str(cells[last_real_col]).strip() != ""
            for _, cells in raw_rows[best_idx + 1 :]
        )
        if col_has_val:
            break
        last_real_col -= 1
    headers = headers[: last_real_col + 1]

    parsed_rows: list[SpreadsheetRow] = []
    for row_num, cells in raw_rows[best_idx + 1 :]:
        row_dict: dict[str, Any] = {}
        has_any = False
        for col_idx, col_name in enumerate(headers):
            val = cells[col_idx] if col_idx < len(cells) else None
            if isinstance(val, str):
                val = val.strip()
            if val is not None and val != "":
                has_any = True
            row_dict[col_name] = val
        if has_any:
            parsed_rows.append(SpreadsheetRow(row_number=row_num, data=row_dict))

    return SpreadsheetData(
        path=str(file_path),
        sheet_name=active_sheet_name,
        header_row_index=header_row_number,
        headers=headers,
        rows=parsed_rows,
        title_lines=title_lines,
    )


def _is_pure_number(val: str) -> bool:
    try:
        float(val.replace(",", ""))
        return True
    except ValueError:
        return False


def write_spreadsheet(
    headers: Sequence[str],
    rows: Sequence[dict[str, Any] | Sequence[Any]],
    output_path: str | Path,
    *,
    sheet_name: str = "Sheet1",
    highlight_rules: dict[str, Any] | None = None,
) -> Path:
    dest = Path(output_path).expanduser().resolve()
    dest.parent.mkdir(parents=True, exist_ok=True)

    wb = openpyxl.Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = sheet_name[:31]

    header_fill = PatternFill(start_color="F5EDE1", end_color="F5EDE1", fill_type="solid")
    header_font = Font(bold=True, color="1F1C18")
    warn_fill = PatternFill(start_color="FDEEE8", end_color="FDEEE8", fill_type="solid")

    header_list = list(headers)
    ws.append(header_list)
    for col_idx in range(1, len(header_list) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font

    for r_idx, row in enumerate(rows, start=2):
        if isinstance(row, dict):
            values = [row.get(h, "") for h in header_list]
        else:
            values = list(row)
        ws.append(values)
        if highlight_rules:
            for col_idx, h in enumerate(header_list, start=1):
                rule = highlight_rules.get(h)
                if rule is not None and values[col_idx - 1] == rule:
                    ws.cell(row=r_idx, column=col_idx).fill = warn_fill

    fd, tmp_name = tempfile.mkstemp(prefix=".xlsx.", suffix=".tmp", dir=str(dest.parent))
    os.close(fd)
    try:
        wb.save(tmp_name)
        os.replace(tmp_name, dest)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise
    finally:
        wb.close()

    return dest


def render_docx_template(
    template_path: str | Path,
    output_path: str | Path,
    hard_fields: dict[str, Any],
    *,
    soft_fields: dict[str, Any] | None = None,
    verify_readback: bool = True,
) -> DocxRenderResult:
    tpl_path = Path(template_path).expanduser().resolve()
    if not tpl_path.exists():
        raise FileNotFoundError(f"Word 模板不存在：{tpl_path}")

    dest = Path(output_path).expanduser().resolve()
    dest.parent.mkdir(parents=True, exist_ok=True)

    context = {**(soft_fields or {}), **hard_fields}

    fd, tmp_name = tempfile.mkstemp(prefix=".docx.", suffix=".tmp", dir=str(dest.parent))
    os.close(fd)
    try:
        doc = DocxTemplate(str(tpl_path))
        doc.render(context)
        doc.save(tmp_name)

        missing: list[str] = []
        full_text = ""
        if verify_readback:
            readback_doc = Document(tmp_name)
            chunks: list[str] = [p.text for p in readback_doc.paragraphs if p.text]
            for table in readback_doc.tables:
                for row in table.rows:
                    for cell in row.cells:
                        if cell.text:
                            chunks.append(cell.text)
            for section in readback_doc.sections:
                for p in section.header.paragraphs:
                    if p.text:
                        chunks.append(p.text)
                for p in section.footer.paragraphs:
                    if p.text:
                        chunks.append(p.text)
            full_text = "\n".join(chunks)

            for key, val in hard_fields.items():
                if val is None:
                    continue
                if isinstance(val, (str, int, float)):
                    expected_str = str(val).strip()
                    if expected_str and expected_str not in full_text:
                        missing.append(f"{key}={expected_str}")

        os.replace(tmp_name, dest)
        return DocxRenderResult(
            output_path=str(dest),
            verified=len(missing) == 0,
            missing_hard_fields=missing,
            readback_excerpt=full_text[:300],
        )
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def verify_downloaded_file(
    file_path: str | Path,
    *,
    expected_ext: str | None = None,
    min_bytes: int = 256,
    allowed_extensions: Sequence[str] = DEFAULT_ALLOWED_EXTENSIONS,
    reject_html: bool = True,
    parse_spreadsheet_row_count: bool = True,
) -> VerificationResult:
    p = Path(file_path).expanduser().resolve()
    if not p.exists() or not p.is_file():
        return VerificationResult(ok=False, error_reason="文件不存在或未完成写入")

    size = p.stat().st_size
    if size < min_bytes:
        return VerificationResult(
            ok=False,
            size_bytes=size,
            error_reason=f"文件体积过小（{size} B < {min_bytes} B），疑似空文件或下载中断",
        )

    ext = (expected_ext or p.suffix).lower()
    normalized_allowed = tuple(e.lower() for e in allowed_extensions)
    if ext not in normalized_allowed:
        return VerificationResult(
            ok=False,
            size_bytes=size,
            error_reason=f"不支持的文件类型（{ext or '无后缀'}）",
        )

    with p.open("rb") as f:
        head = f.read(1024)

    if reject_html and _looks_like_html(head):
        return VerificationResult(
            ok=False,
            size_bytes=size,
            is_html_disguised=True,
            error_reason="文件内容为 HTML 网页/报错页而非目标文件（可能登录已失效）",
        )

    if ext == ".xlsx":
        if not head.startswith(b"PK\x03\x04"):
            return VerificationResult(
                ok=False,
                size_bytes=size,
                error_reason="文件头不是有效的 .xlsx（ZIP）格式",
            )
        if parse_spreadsheet_row_count:
            wb = None
            try:
                with p.open("rb") as fh:
                    wb = openpyxl.load_workbook(fh, read_only=True, data_only=True)
                    sheet_count = len(wb.sheetnames)
                    if sheet_count == 0:
                        return VerificationResult(
                            ok=False,
                            size_bytes=size,
                            sheet_count=0,
                            error_reason="Excel 工作簿不含任何工作表",
                        )
                    ws = wb.active
                    non_empty_rows = 0
                    if ws is not None:
                        for row in ws.iter_rows(values_only=True):
                            if any(cell is not None and str(cell).strip() != "" for cell in row):
                                non_empty_rows += 1
                    if non_empty_rows == 0:
                        return VerificationResult(
                            ok=False,
                            size_bytes=size,
                            sheet_count=sheet_count,
                            row_count=0,
                            error_reason="Excel 内容为空（0 行有效数据）",
                        )
                    data_rows = non_empty_rows - 1 if non_empty_rows > 1 else non_empty_rows
                    return VerificationResult(
                        ok=True,
                        size_bytes=size,
                        row_count=data_rows,
                        sheet_count=sheet_count,
                    )
            except Exception as exc:
                return VerificationResult(
                    ok=False,
                    size_bytes=size,
                    error_reason=f"openpyxl 解析 .xlsx 失败：{exc}",
                )
            finally:
                if wb is not None:
                    try:
                        wb.close()
                    except Exception:
                        pass
        return VerificationResult(ok=True, size_bytes=size)

    if ext == ".docx":
        if not head.startswith(b"PK\x03\x04"):
            return VerificationResult(
                ok=False,
                size_bytes=size,
                error_reason="文件头不是有效的 .docx（ZIP）格式",
            )
        return VerificationResult(ok=True, size_bytes=size)

    if ext == ".xls":
        if not head.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
            return VerificationResult(
                ok=False,
                size_bytes=size,
                error_reason="文件头不是有效的 .xls（OLE2）格式",
            )
        return VerificationResult(ok=True, size_bytes=size)

    if ext == ".pdf":
        if not head.lstrip().startswith(b"%PDF-"):
            return VerificationResult(
                ok=False,
                size_bytes=size,
                error_reason="文件头不是有效的 PDF 文档",
            )
        return VerificationResult(ok=True, size_bytes=size)

    if ext == ".csv":
        raw_bytes = p.read_bytes()
        text = None
        for enc in ("utf-8-sig", "utf-8", "gb18030"):
            try:
                text = raw_bytes.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        if text is None:
            return VerificationResult(
                ok=False,
                size_bytes=size,
                error_reason="CSV 编码无法解析",
            )
        lines = [line for line in text.splitlines() if line.strip()]
        if not lines:
            return VerificationResult(
                ok=False,
                size_bytes=size,
                row_count=0,
                error_reason="CSV 内容为空",
            )
        data_rows = len(lines) - 1 if len(lines) > 1 else len(lines)
        return VerificationResult(ok=True, size_bytes=size, row_count=data_rows)

    return VerificationResult(ok=True, size_bytes=size)


class L1FilesCapability:
    """Facade attached to `ctx.l1.files`."""

    read_spreadsheet = staticmethod(read_spreadsheet)
    write_spreadsheet = staticmethod(write_spreadsheet)
    render_docx_template = staticmethod(render_docx_template)
    verify_downloaded_file = staticmethod(verify_downloaded_file)
    atomic_rename = staticmethod(atomic_rename)
