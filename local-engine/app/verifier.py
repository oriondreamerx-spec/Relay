"""Local file verifier: rejects empty files, HTML login-page disguises, and validates spreadsheets."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Sequence

import openpyxl

DEFAULT_ALLOWED_EXTENSIONS = (".xls", ".xlsx", ".csv", ".pdf")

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
class VerificationResult:
    ok: bool
    size_bytes: int = 0
    row_count: int | None = None
    sheet_count: int | None = None
    is_html_disguised: bool = False
    error_reason: str | None = None


def _looks_like_html(head_bytes: bytes) -> bool:
    sample = head_bytes.lstrip().lower()
    for sig in HTML_SIGNATURES:
        if sig in sample:
            return True
    return False


def verify_downloaded_file(
    file_path: Path,
    *,
    expected_ext: str | None = None,
    min_bytes: int = 256,
    allowed_extensions: Sequence[str] = DEFAULT_ALLOWED_EXTENSIONS,
    reject_html_disguised: bool = True,
    parse_spreadsheet_row_count: bool = True,
) -> VerificationResult:
    if not file_path.exists() or not file_path.is_file():
        return VerificationResult(ok=False, error_reason="文件不存在或未完成写入")

    size = file_path.stat().st_size
    if size < min_bytes:
        return VerificationResult(
            ok=False,
            size_bytes=size,
            error_reason=f"文件体积过小（{size} B < {min_bytes} B），疑似空文件或下载中断",
        )

    ext = (expected_ext or file_path.suffix).lower()
    normalized_allowed = tuple(e.lower() for e in allowed_extensions)
    if ext not in normalized_allowed:
        return VerificationResult(
            ok=False,
            size_bytes=size,
            error_reason=f"不支持的文件类型（{ext or '无后缀'}）",
        )

    with file_path.open("rb") as f:
        head = f.read(1024)

    if reject_html_disguised and _looks_like_html(head):
        return VerificationResult(
            ok=False,
            size_bytes=size,
            is_html_disguised=True,
            error_reason="下载内容为网页报错页而非成绩单，可能登录已失效",
        )

    if ext == ".xlsx":
        if not head.startswith(b"PK\x03\x04"):
            return VerificationResult(
                ok=False,
                size_bytes=size,
                error_reason="文件头不是有效的 .xlsx（ZIP）格式，疑似损坏或格式错误",
            )
        if parse_spreadsheet_row_count:
            wb = None
            try:
                with file_path.open("rb") as fh:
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
                            error_reason="Excel 成绩单内容为空（0 行有效数据）",
                        )
                    # Exclude header row when there are header + data rows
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

    if ext == ".xls":
        if not head.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
            return VerificationResult(
                ok=False,
                size_bytes=size,
                error_reason="文件头不是有效的 .xls（OLE2）格式，疑似伪装或损坏文件",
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
        raw_bytes = file_path.read_bytes()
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
                error_reason="CSV 文件编码无法解析",
            )
        lines = [line for line in text.splitlines() if line.strip()]
        if not lines:
            return VerificationResult(
                ok=False,
                size_bytes=size,
                row_count=0,
                error_reason="CSV 文件为空",
            )
        data_rows = len(lines) - 1 if len(lines) > 1 else len(lines)
        return VerificationResult(ok=True, size_bytes=size, row_count=data_rows)

    return VerificationResult(ok=True, size_bytes=size)
