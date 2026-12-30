"""Built-in Zero-Business-Dependency Diagnostics Engine for L1 / L2 / L3 / AI layers."""

from __future__ import annotations

import asyncio
import http.server
import io
import json
import shutil
import socketserver
import tempfile
import threading
import time
from pathlib import Path
from typing import Any

import openpyxl
from docx import Document

from app.capabilities.ai_client import (
    CloudAIClient,
    parse_structured_output,
    strip_think_tags,
)
from app.capabilities.l1_diff import SnapshotDiffService
from app.capabilities.l1_files import (
    read_spreadsheet,
    render_docx_template,
    verify_downloaded_file,
    write_spreadsheet,
)
from app.capabilities.l1_truth_catalog import TruthCatalogService
from app.capabilities.l2_browser import L2BrowserCapability, PreActionAssertError
from app.capabilities.l3_gui import EmergencyStopTriggeredError, L3GuiCapability
from app.capabilities.l3_vision_grounder import VisionLocateResult, evaluate_vision_result
from app.models import DiagnosticCheckItem, DiagnosticsResponse
from pydantic import BaseModel


class _UnitTestSchema(BaseModel):
    course: str
    score: int


def _ms(t0: float) -> int:
    return int((time.perf_counter() - t0) * 1000)


async def run_diagnostics(scope: str = "l1") -> DiagnosticsResponse:
    started = time.perf_counter()
    checks: list[DiagnosticCheckItem] = []

    if scope in ("all", "l1"):
        checks.extend(await _check_l1())
    if scope in ("all", "l2"):
        checks.extend(await _check_l2())
    if scope in ("all", "l3_readonly"):
        checks.extend(await _check_l3_readonly())
    if scope == "l3_interactive":
        checks.extend(await _check_l3_interactive())
    if scope in ("all", "ai"):
        checks.extend(await _check_ai())

    all_passed = all(c.passed or c.skipped for c in checks)
    return DiagnosticsResponse(
        scope=scope,
        all_passed=all_passed,
        total_duration_ms=_ms(started),
        checks=checks,
    )


async def _check_l1() -> list[DiagnosticCheckItem]:
    results: list[DiagnosticCheckItem] = []
    tmp_dir = Path(tempfile.mkdtemp(prefix="dawn_diag_l1_"))
    try:
        # 1. Smart header spreadsheet read + atomic write
        t0 = time.perf_counter()
        try:
            xlsx_path = tmp_dir / "banner_table.xlsx"
            wb = openpyxl.Workbook()
            ws = wb.active
            assert ws is not None
            ws.append(["2026 学年教学数据汇总表（顶部标题行）"])
            ws.append([])
            ws.append(["学号", "姓名", "平时成绩", "总评"])
            ws.append(["2026001", "林一", 92, 95])
            ws.append(["2026002", "陈二", 88, 90])
            wb.save(xlsx_path)
            wb.close()

            parsed = read_spreadsheet(xlsx_path, expected_headers=["学号", "姓名", "总评"])
            assert parsed.header_row_index == 3, f"expected header row 3, got {parsed.header_row_index}"
            assert len(parsed.rows) == 2
            assert parsed.rows[0].row_number == 4
            assert parsed.rows[0].data["姓名"] == "林一"

            out_xlsx = write_spreadsheet(["姓名", "总评"], [{"姓名": "林一", "总评": 95}], tmp_dir / "out.xlsx")
            ver = verify_downloaded_file(out_xlsx)
            assert ver.ok and ver.row_count == 1
            results.append(
                DiagnosticCheckItem(
                    id="l1_spreadsheet",
                    layer="L1",
                    name="Excel 智能跳行表头读写与行号溯源",
                    passed=True,
                    duration_ms=_ms(t0),
                    detail=f"自动跳过标题定位第 {parsed.header_row_index} 行表头，溯源行号准确，原子写出并通过 openpyxl 复核",
                )
            )
        except Exception as exc:
            results.append(
                DiagnosticCheckItem(
                    id="l1_spreadsheet",
                    layer="L1",
                    name="Excel 智能跳行表头读写与行号溯源",
                    passed=False,
                    duration_ms=_ms(t0),
                    detail=str(exc),
                )
            )

        # 2. docxtpl hard-field injection + python-docx readback verification
        t0 = time.perf_counter()
        try:
            tpl_path = tmp_dir / "notice_tpl.docx"
            doc = Document()
            doc.add_paragraph("通知编号：{{ doc_no }}")
            doc.add_paragraph("任课教师：{{ teacher_name }}，总人数：{{ total_count }}")
            doc.add_paragraph("补充说明：{{ soft_note }}")
            doc.save(str(tpl_path))

            out_docx = tmp_dir / "notice_out.docx"
            res = render_docx_template(
                tpl_path,
                out_docx,
                hard_fields={"doc_no": "DAWN-2026-088", "teacher_name": "周明远", "total_count": 42},
                soft_fields={"soft_note": "请于本周五前复核确认。"},
                verify_readback=True,
            )
            assert res.verified and not res.missing_hard_fields
            results.append(
                DiagnosticCheckItem(
                    id="l1_docx_readback",
                    layer="L1",
                    name="Word docxtpl 刚性注入与回读校验",
                    passed=True,
                    duration_ms=_ms(t0),
                    detail="全部刚性事实字段（编号/教师/人数）经 python-docx 回读 100% 一致",
                )
            )
        except Exception as exc:
            results.append(
                DiagnosticCheckItem(
                    id="l1_docx_readback",
                    layer="L1",
                    name="Word docxtpl 刚性注入与回读校验",
                    passed=False,
                    duration_ms=_ms(t0),
                    detail=str(exc),
                )
            )

        # 3. Anti-disguised-HTML verification
        t0 = time.perf_counter()
        try:
            fake_xlsx = tmp_dir / "fake_login_page.xlsx"
            fake_xlsx.write_bytes(
                b"<!DOCTYPE html><html><head><title>Login</title></head>"
                b"<body><h1>Session Expired - Please Sign In</h1>" + b" " * 300 + b"</body></html>"
            )
            ver_fake = verify_downloaded_file(fake_xlsx)
            assert not ver_fake.ok and ver_fake.is_html_disguised
            results.append(
                DiagnosticCheckItem(
                    id="l1_anti_fake_html",
                    layer="L1",
                    name="下载文件反伪装 HTML 拦截校验",
                    passed=True,
                    duration_ms=_ms(t0),
                    detail="成功识别并拦截伪装为 .xlsx 的 HTML 登录报错页",
                )
            )
        except Exception as exc:
            results.append(
                DiagnosticCheckItem(
                    id="l1_anti_fake_html",
                    layer="L1",
                    name="下载文件反伪装 HTML 拦截校验",
                    passed=False,
                    duration_ms=_ms(t0),
                    detail=str(exc),
                )
            )

        # 4. Truth Catalog homonym disambiguation & calendar week calculation
        t0 = time.perf_counter()
        try:
            cat_dir = tmp_dir / "catalog"
            cat_dir.mkdir()
            (cat_dir / "teachers.csv").write_text(
                "id,name,department,aliases\n"
                "T01,张伟,数学学院,老张\n"
                "T02,张伟,计算机学院,小张\n"
                "T03,林清,物理学院,林教授\n",
                encoding="utf-8",
            )
            (cat_dir / "school_calendar.json").write_text(
                json.dumps(
                    {
                        "semester": "2026-2027-1",
                        "term_start_date": "2026-09-07",
                        "holidays": {"2026-10-01": "国庆节"},
                    },
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )
            svc = TruthCatalogService(base_dir=cat_dir)
            amb = svc.resolve_entity("teachers.csv", "张伟")
            assert amb.status == "ambiguous" and len(amb.candidates) == 2
            exact = svc.resolve_entity("teachers.csv", "林教授")
            assert exact.status == "exact" and exact.match is not None and exact.match.value == "T03"
            cal = svc.resolve_calendar_date("2026-10-01")
            assert cal.teaching_week == 4 and cal.is_holiday and cal.holiday_name == "国庆节"
            results.append(
                DiagnosticCheckItem(
                    id="l1_truth_catalog",
                    layer="L1",
                    name="本地主数据重名消歧与校历换算",
                    passed=True,
                    duration_ms=_ms(t0),
                    detail="准确识别「张伟」2 条重名歧义、别名精准匹配、第 4 教学周及法定节假日换算",
                )
            )
        except Exception as exc:
            results.append(
                DiagnosticCheckItem(
                    id="l1_truth_catalog",
                    layer="L1",
                    name="本地主数据重名消歧与校历换算",
                    passed=False,
                    duration_ms=_ms(t0),
                    detail=str(exc),
                )
            )

        # 5. Snapshot Diff calculation
        t0 = time.perf_counter()
        try:
            diff_svc = SnapshotDiffService(base_dir=tmp_dir / "snaps")
            diff_svc.compare_and_save("diag", "item1", {"room": "A101", "count": 40}, commit=True)
            diffs = diff_svc.compare_and_save("diag", "item1", {"room": "B205", "count": 40, "note": "调课"})
            kinds = {d.field: d.kind for d in diffs}
            assert kinds == {"room": "modified", "note": "added"}
            results.append(
                DiagnosticCheckItem(
                    id="l1_snapshot_diff",
                    layer="L1",
                    name="本地快照对比（Snapshot Diff）",
                    passed=True,
                    duration_ms=_ms(t0),
                    detail="精准检出 modified(room: A101→B205) 与 added(note) 结构化差异",
                )
            )
        except Exception as exc:
            results.append(
                DiagnosticCheckItem(
                    id="l1_snapshot_diff",
                    layer="L1",
                    name="本地快照对比（Snapshot Diff）",
                    passed=False,
                    duration_ms=_ms(t0),
                    detail=str(exc),
                )
            )
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)
    return results


def _make_sample_xlsx_bytes() -> bytes:
    wb = openpyxl.Workbook()
    ws = wb.active
    assert ws is not None
    ws.append(["项目", "数值"])
    ws.append(["验证行1", 100])
    ws.append(["验证行2", 98])
    buf = io.BytesIO()
    wb.save(buf)
    wb.close()
    return buf.getvalue()


async def _check_l2() -> list[DiagnosticCheckItem]:
    """Spin up an ephemeral 127.0.0.1 loopback HTTP server and verify L2 Playwright end-to-end."""
    results: list[DiagnosticCheckItem] = []
    tmp_dir = Path(tempfile.mkdtemp(prefix="dawn_diag_l2_"))
    valid_xlsx_bytes = _make_sample_xlsx_bytes()

    class _LoopbackHandler(http.server.BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def do_GET(self) -> None:
            cookie = self.headers.get("Cookie", "")
            logged_in = "dawn_diag_auth=ok" in cookie

            if self.path == "/login":
                if logged_in:
                    self.send_response(302)
                    self.send_header("Location", "/portal")
                    self.end_headers()
                    return
                body = (
                    "<html><body><h1>Diag Login</h1>"
                    "<form method='POST' action='/do-login'>"
                    "<input id='user' name='user'/>"
                    "<button id='btn-login' type='submit'>Login</button>"
                    "</form></body></html>"
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.end_headers()
                self.wfile.write(body)
                return

            if self.path == "/portal":
                if not logged_in:
                    self.send_response(302)
                    self.send_header("Location", "/login")
                    self.end_headers()
                    return
                body = (
                    "<html><body>"
                    "<div id='logged-in-badge'>Portal Ready</div>"
                    "<input id='note-input' value=''/>"
                    "<a id='dl-valid' href='/download/valid.xlsx'>Download Valid</a>"
                    "<a id='dl-fake' href='/download/fake.xlsx'>Download Fake</a>"
                    "</body></html>"
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.end_headers()
                self.wfile.write(body)
                return

            if self.path == "/download/valid.xlsx":
                self.send_response(200)
                self.send_header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
                self.send_header("Content-Disposition", 'attachment; filename="valid.xlsx"')
                self.end_headers()
                self.wfile.write(valid_xlsx_bytes)
                return

            if self.path == "/download/fake.xlsx":
                html = b"<!DOCTYPE html><html><body>Login expired! " + b"x" * 300 + b"</body></html>"
                self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Content-Disposition", 'attachment; filename="fake.xlsx"')
                self.end_headers()
                self.wfile.write(html)
                return

            self.send_response(404)
            self.end_headers()

        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length", "0"))
            _ = self.rfile.read(length)
            if self.path == "/do-login":
                self.send_response(302)
                self.send_header("Set-Cookie", "dawn_diag_auth=ok; Path=/; Max-Age=3600")
                self.send_header("Location", "/portal")
                self.end_headers()
                return
            self.send_response(404)
            self.end_headers()

    class _ReusableTCPServer(socketserver.TCPServer):
        allow_reuse_address = True

    server = _ReusableTCPServer(("127.0.0.1", 0), _LoopbackHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    profile_dir = tmp_dir / "pw_profile"
    dl_dir = tmp_dir / "downloads"
    l2 = L2BrowserCapability()
    base_url = f"http://127.0.0.1:{port}"

    try:
        # 1. Login + pre_action_assert + fill_and_readback + real download + fake HTML rejection
        t0 = time.perf_counter()
        try:
            async with l2.session(profile_dir=profile_dir, headed=False) as browser:
                assert browser.page is not None
                page = browser.page
                await page.goto(f"{base_url}/login", wait_until="domcontentloaded")
                await browser.pre_action_assert(page, url_contains="/login", visible_selectors=["#user", "#btn-login"])
                await browser.fill_and_readback(page, {"#user": "dawn_tester"})
                await page.click("#btn-login")
                await browser.pre_action_assert(page, url_contains="/portal", visible_selectors=["#logged-in-badge"])
                await browser.fill_and_readback(page, {"#note-input": "晨光回读核对2026"})

                # Confirm pre_action_assert catches missing selectors cleanly
                assert_caught = False
                try:
                    await browser.pre_action_assert(page, visible_selectors=["#non-existent-btn"], timeout_ms=400)
                except PreActionAssertError:
                    assert_caught = True
                assert assert_caught, "pre_action_assert did not raise on missing selector"

                # Real verified download
                saved_path, ver_ok = await browser.download_and_verify(
                    page,
                    lambda: page.click("#dl-valid"),
                    dl_dir,
                    "valid.xlsx",
                )
                assert saved_path is not None and saved_path.exists() and ver_ok.ok and ver_ok.row_count == 2

                # Fake HTML disguised as xlsx must be rejected and NOT saved
                fake_path, ver_fake = await browser.download_and_verify(
                    page,
                    lambda: page.click("#dl-fake"),
                    dl_dir,
                    "fake.xlsx",
                )
                assert fake_path is None and not ver_fake.ok and ver_fake.is_html_disguised
                assert not (dl_dir / "fake.xlsx").exists()

            results.append(
                DiagnosticCheckItem(
                    id="l2_dom_and_download",
                    layer="L2",
                    name="Playwright 前置断言 / 写入回读 / 真下载与反假 HTML 拦截",
                    passed=True,
                    duration_ms=_ms(t0),
                    detail="pre_action_assert、fill_and_readback、valid.xlsx 验算(2行) 及伪装 HTML 拦截全通过",
                )
            )
        except Exception as exc:
            results.append(
                DiagnosticCheckItem(
                    id="l2_dom_and_download",
                    layer="L2",
                    name="Playwright 前置断言 / 写入回读 / 真下载与反假 HTML 拦截",
                    passed=False,
                    duration_ms=_ms(t0),
                    detail=str(exc),
                )
            )

        # 2. Persistent Cookie auto-login on second browser session
        t0 = time.perf_counter()
        try:
            async with l2.session(profile_dir=profile_dir, headed=False) as browser2:
                assert browser2.page is not None
                await browser2.page.goto(f"{base_url}/login", wait_until="domcontentloaded")
                await browser2.pre_action_assert(
                    browser2.page,
                    url_contains="/portal",
                    visible_selectors=["#logged-in-badge"],
                )
            results.append(
                DiagnosticCheckItem(
                    id="l2_persistent_cookie",
                    layer="L2",
                    name="Playwright 持久化 Cookie 二次免登复用",
                    passed=True,
                    duration_ms=_ms(t0),
                    detail="重新启动浏览器访问 /login 自动复用 Cookie 跳转至 /portal",
                )
            )
        except Exception as exc:
            results.append(
                DiagnosticCheckItem(
                    id="l2_persistent_cookie",
                    layer="L2",
                    name="Playwright 持久化 Cookie 二次免登复用",
                    passed=False,
                    duration_ms=_ms(t0),
                    detail=str(exc),
                )
            )
    finally:
        server.shutdown()
        server.server_close()
        shutil.rmtree(tmp_dir, ignore_errors=True)

    return results


async def _check_l3_readonly() -> list[DiagnosticCheckItem]:
    results: list[DiagnosticCheckItem] = []
    l3 = L3GuiCapability()

    # 1. Native bridge permissions check
    t0 = time.perf_counter()
    perms = await l3.get_permissions()
    if not perms.get("available"):
        results.append(
            DiagnosticCheckItem(
                id="l3_bridge",
                layer="L3",
                name="macOS 原生 GUI 桥接与权限探测",
                passed=False,
                skipped=True,
                duration_ms=_ms(t0),
                detail="未检测到 Swift NativeGuiBridge（当前可能以纯 CLI 模式启动，非 Dawn.app 托管）",
                suggestion="请通过 /Applications/Dawn.app 启动以激活 macOS L3 原生桥接服务",
            )
        )
        return results

    has_ax = bool(perms.get("accessibility"))
    has_screen = bool(perms.get("screen_recording"))
    results.append(
        DiagnosticCheckItem(
            id="l3_permissions",
            layer="L3",
            name="macOS 权限探测（辅助功能 / 屏幕录制）",
            passed=True,
            duration_ms=_ms(t0),
            detail=f"辅助功能={'已授权' if has_ax else '未授权'} · 屏幕录制={'已授权' if has_screen else '未授权'}",
            suggestion="" if (has_ax and has_screen) else "可在上方权限卡片一键打开系统设置授权",
        )
    )

    # 2. AX Tree & AX Assert (only if accessibility granted)
    t0 = time.perf_counter()
    if not has_ax:
        results.append(
            DiagnosticCheckItem(
                id="l3_ax_tree",
                layer="L3",
                name="AXUIElement 语义树读取与前置断言",
                passed=False,
                skipped=True,
                duration_ms=_ms(t0),
                detail="尚未授予 macOS「辅助功能」权限，已优雅跳过",
                suggestion="前往 系统设置 → 隐私与安全性 → 辅助功能 允许 Dawn",
            )
        )
    else:
        try:
            tree = await l3.ax_tree(max_depth=3, max_nodes=40)
            nodes = tree.get("nodes") or []
            app_name = str(tree.get("app_name") or "")
            assert_res = await l3.ax_assert(app_name_contains=app_name[:4] if app_name else None)
            results.append(
                DiagnosticCheckItem(
                    id="l3_ax_tree",
                    layer="L3",
                    name="AXUIElement 语义树读取与前置断言",
                    passed=bool(assert_res.get("passed")),
                    duration_ms=_ms(t0),
                    detail=f"前台应用「{app_name}」，读取到 {len(nodes)} 个语义节点，ax-assert={'通过' if assert_res.get('passed') else '失败'}",
                )
            )
        except Exception as exc:
            results.append(
                DiagnosticCheckItem(
                    id="l3_ax_tree",
                    layer="L3",
                    name="AXUIElement 语义树读取与前置断言",
                    passed=False,
                    duration_ms=_ms(t0),
                    detail=str(exc),
                )
            )

    # 3. Single-window ScreenCaptureKit capture
    t0 = time.perf_counter()
    if not has_screen:
        results.append(
            DiagnosticCheckItem(
                id="l3_capture_window",
                layer="L3",
                name="ScreenCaptureKit 单窗口截图",
                passed=False,
                skipped=True,
                duration_ms=_ms(t0),
                detail="尚未授予 macOS「屏幕录制」权限，已优雅跳过",
                suggestion="前往 系统设置 → 隐私与安全性 → 屏幕录制 允许 Dawn",
            )
        )
    else:
        try:
            cap = await l3.capture_window(max_width=960)
            b64 = str(cap.get("image_base64") or "")
            assert cap.get("ok") and len(b64) > 200
            results.append(
                DiagnosticCheckItem(
                    id="l3_capture_window",
                    layer="L3",
                    name="ScreenCaptureKit 单窗口截图",
                    passed=True,
                    duration_ms=_ms(t0),
                    detail=f"已截取窗口「{cap.get('app_name')}/{cap.get('window_title')}」({cap.get('image_width')}×{cap.get('image_height')})",
                )
            )
        except Exception as exc:
            results.append(
                DiagnosticCheckItem(
                    id="l3_capture_window",
                    layer="L3",
                    name="ScreenCaptureKit 单窗口截图",
                    passed=False,
                    duration_ms=_ms(t0),
                    detail=str(exc),
                )
            )

    # 4. E-Stop 423 Locked kernel guard verification
    t0 = time.perf_counter()
    try:
        await l3.arm_estop("l3")
        await l3.trigger_estop_freeze()
        locked_423 = False
        try:
            await l3.activate_app(app_name="Finder", wait_ms=50)
        except EmergencyStopTriggeredError:
            locked_423 = True
        finally:
            await l3.disarm_estop()
        results.append(
            DiagnosticCheckItem(
                id="l3_estop_423",
                layer="L3",
                name="50ms 物理急停与写操作 423 Locked 内核锁定",
                passed=locked_423,
                duration_ms=_ms(t0),
                detail="触发急停后所有原生写操作立即返回 HTTP 423 Locked，解冻恢复正常" if locked_423 else "未观测到 423 Locked 拦截",
            )
        )
    except Exception as exc:
        try:
            await l3.disarm_estop()
        except Exception:
            pass
        results.append(
            DiagnosticCheckItem(
                id="l3_estop_423",
                layer="L3",
                name="50ms 物理急停与写操作 423 Locked 内核锁定",
                passed=False,
                duration_ms=_ms(t0),
                detail=str(exc),
            )
        )

    return results


async def _check_l3_interactive() -> list[DiagnosticCheckItem]:
    """Optional interactive test: launch TextEdit, test safe Chinese paste_text + clipboard restore."""
    results: list[DiagnosticCheckItem] = []
    l3 = L3GuiCapability()
    t0 = time.perf_counter()
    perms = await l3.get_permissions()
    if not perms.get("available") or not perms.get("accessibility"):
        results.append(
            DiagnosticCheckItem(
                id="l3_interactive_paste",
                layer="L3",
                name="L3 交互自检（中文剪贴板安全粘贴与恢复）",
                passed=False,
                skipped=True,
                duration_ms=_ms(t0),
                detail="需要通过 Dawn.app 运行并授予 macOS 辅助功能权限",
            )
        )
        return results

    try:
        import subprocess

        # Set a sentinel in user's clipboard to confirm restore_clipboard preserves it!
        sentinel = f"DAWN_CLIPBOARD_SENTINEL_{int(time.time())}"
        subprocess.run(["pbcopy"], input=sentinel.encode("utf-8"), check=True)

        await l3.arm_estop("l3")
        await l3.activate_app(bundle_id="com.apple.TextEdit", app_name="TextEdit", wait_ms=600)
        await l3.hotkey(["cmd", "n"])
        await asyncio.sleep(0.45)
        await l3.paste_text("Dawn 晨光 L3 中文剪贴板安全粘贴校验", restore_clipboard=True)
        await asyncio.sleep(0.25)

        restored = subprocess.run(["pbpaste"], capture_output=True, text=True, check=True).stdout
        clipboard_intact = restored == sentinel
        await l3.disarm_estop()

        results.append(
            DiagnosticCheckItem(
                id="l3_interactive_paste",
                layer="L3",
                name="L3 交互自检（中文剪贴板安全粘贴与恢复）",
                passed=clipboard_intact,
                duration_ms=_ms(t0),
                detail=(
                    "已在 TextEdit 注入中文文本并 100% 恢复原剪贴板内容"
                    if clipboard_intact
                    else f"粘贴已执行但剪贴板未完整恢复（期望 {sentinel}，实际 {restored[:40]}）"
                ),
            )
        )
    except Exception as exc:
        try:
            await l3.disarm_estop()
        except Exception:
            pass
        results.append(
            DiagnosticCheckItem(
                id="l3_interactive_paste",
                layer="L3",
                name="L3 交互自检（中文剪贴板安全粘贴与恢复）",
                passed=False,
                duration_ms=_ms(t0),
                detail=str(exc),
            )
        )
    return results


async def _check_ai() -> list[DiagnosticCheckItem]:
    """Unit-verify AI parser/vision grounder safeguards + live test configured slots."""
    results: list[DiagnosticCheckItem] = []

    # 1. Deterministic unit tests for <think> stripping, structured parse, and vision confidence guard
    t0 = time.perf_counter()
    try:
        raw_deepseek = (
            "<think>\n让我先推理一下...\n</think>\n"
            "```json\n{\"course\": \"高等数学\", \"score\": 96}\n```"
        )
        assert "<think>" not in strip_think_tags(raw_deepseek)
        parsed = parse_structured_output(raw_deepseek, _UnitTestSchema)
        assert parsed.course == "高等数学" and parsed.score == 96

        # Vision confidence < 0.80 must be rejected (no blind click!)
        low_conf = evaluate_vision_result(
            VisionLocateResult(found=True, rx=0.5, ry=0.5, confidence=0.62, reason="不确定"),
            min_confidence=0.80,
        )
        assert not low_conf.found and low_conf.rejected_low_confidence

        high_conf = evaluate_vision_result(
            VisionLocateResult(found=True, rx=0.48, ry=0.14, confidence=0.94, box=[0.4, 0.1, 0.56, 0.18]),
            min_confidence=0.80,
        )
        assert high_conf.found and high_conf.rx == 0.48

        # Out-of-bounds coordinate must fail Pydantic validation
        oob_caught = False
        try:
            VisionLocateResult(found=True, rx=1.4, ry=0.5, confidence=0.95)
        except Exception:
            oob_caught = True
        assert oob_caught

        results.append(
            DiagnosticCheckItem(
                id="ai_parser_and_vision_guard",
                layer="AI",
                name="DeepSeek <think> 清洗 + 视觉定位 [0,1] 边界与 <0.80 防盲点保护",
                passed=True,
                duration_ms=_ms(t0),
                detail="结构化解析、低置信度拒绝盲点及越界坐标拦截全部通过",
            )
        )
    except Exception as exc:
        results.append(
            DiagnosticCheckItem(
                id="ai_parser_and_vision_guard",
                layer="AI",
                name="DeepSeek <think> 清洗 + 视觉定位 [0,1] 边界与 <0.80 防盲点保护",
                passed=False,
                duration_ms=_ms(t0),
                detail=str(exc),
            )
        )

    # 2. Live connectivity checks for configured slots (gracefully skipped if user hasn't entered API key yet)
    ai = CloudAIClient(allow_cloud_ai=True)
    for slot, label in (
        ("text_fast", "云端文本槽位（text_fast）连通测试"),
        ("vision", "云端视觉槽位（vision）连通测试"),
    ):
        t0 = time.perf_counter()
        if not ai.is_slot_configured(slot):
            results.append(
                DiagnosticCheckItem(
                    id=f"ai_live_{slot}",
                    layer="AI",
                    name=label,
                    passed=False,
                    skipped=True,
                    duration_ms=_ms(t0),
                    detail="尚未填入该槽位 API Key（已跳过线上调用）",
                    suggestion="在上方「本机 AI 通道配置」填入 API Key 后即可实测连通",
                )
            )
        else:
            res = await ai.test_slot(slot)
            results.append(
                DiagnosticCheckItem(
                    id=f"ai_live_{slot}",
                    layer="AI",
                    name=label,
                    passed=bool(res.get("ok")),
                    duration_ms=int(res.get("duration_ms") or _ms(t0)),
                    detail=(
                        f"{res.get('provider')}/{res.get('model')} 响应：{res.get('preview')}"
                        if res.get("ok")
                        else str(res.get("error") or "调用失败")
                    ),
                )
            )

    return results
