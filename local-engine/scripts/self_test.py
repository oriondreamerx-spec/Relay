"""CLI Self-Test Suite for Dawn Local Skill Runtime Foundation (L1 / L2 / L3 / AI / Security / Importer)."""

from __future__ import annotations

import argparse
import asyncio
import io
import json
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import AsyncMock

import openpyxl

ENGINE_ROOT = Path(__file__).resolve().parent.parent
if str(ENGINE_ROOT) not in sys.path:
    sys.path.insert(0, str(ENGINE_ROOT))

from app.capabilities.l3_gui import L3GuiCapability
from app.capabilities.l3_vision_grounder import VisionLocateResult
from app.diagnostics import run_diagnostics
from app.generic_executor import GenericPlaybookExecutor
from app.importer import commit_skill_import, preview_skill_import
from app.registry import get_loaded_skill, load_skill_executor, uninstall_skill
from app.runner import run_manager
from app.security import LocalSecretVault, vault


async def _test_vault_encryption() -> bool:
    with tempfile.TemporaryDirectory(prefix="dawn_vault_test_") as td:
        v = LocalSecretVault(base_dir=Path(td))
        secret_val = "SuperSecret_Dawn_2026_!@#"
        v.set_secret("ai_slots", "text_fast", secret_val)
        raw_disk = v.vault_path.read_bytes()
        assert secret_val.encode("utf-8") not in raw_disk, "Plaintext leaked in secrets.enc!"
        assert (v.vault_path.stat().st_mode & 0o777) == 0o600, "secrets.enc mode != 0600"
        assert v.get_secret("ai_slots", "text_fast") == secret_val
        print("  [PASS] Security: Fernet secrets.enc mode 0600 + zero plaintext on disk")
        return True


async def _test_smart_click_fallback() -> bool:
    l3 = L3GuiCapability(native_url="http://127.0.0.1:19999", bridge_token="test")
    l3.activate_app = AsyncMock(return_value={"ok": True, "pid": 1234})  # type: ignore[method-assign]
    l3.ax_action = AsyncMock(side_effect=RuntimeError("AX node not found"))  # type: ignore[method-assign]
    l3.capture_window = AsyncMock(return_value={"ok": True, "image_base64": "ZmFrZQ=="})  # type: ignore[method-assign]
    l3.vision_locate = AsyncMock(  # type: ignore[method-assign]
        return_value=VisionLocateResult(found=True, rx=0.45, ry=0.22, confidence=0.93, reason="mock")
    )
    l3.click_relative = AsyncMock(return_value={"ok": True})  # type: ignore[method-assign]

    res = await l3.smart_click(
        "MockApp",
        ax_match={"role": "AXTextField", "title": "Search"},
        vision_desc="顶部搜索框",
    )
    assert res["ok"] and res["strategy"] == "vision_grounding"
    l3.click_relative.assert_awaited_once_with(0.45, 0.22, use_front_window=True)
    print("  [PASS] L3 smart_click: AX semantic miss -> Vision grounding fallback -> click_relative")
    return True


async def _test_zero_code_skill_import_and_run() -> bool:
    sample_md = """---
name: 临时自检简报助手
description: 读取文本并输出标准化简报（自测用，测完即卸载）
---
# 临时自检简报助手
读取用户提供的输入说明，输出清晰简报。
"""
    preview = await preview_skill_import(filename="temp_selftest_skill.md", raw_text=sample_md)
    assert preview.detected_mode == "playbook"
    assert preview.auto_generated_manifest is True
    assert preview.manifest["id"]

    # Force a deterministic pipeline in yaml to also verify zero-code PipelineSkillExecutor end-to-end
    with tempfile.TemporaryDirectory(prefix="dawn_pipe_out_") as td:
        out_txt = str(Path(td) / "brief.txt")
        override_yaml = f"""id: temp_selftest_pipeline
version: "1.0.0"
name: 临时流水线自检技能
short_desc: 验证上传即热加载与免代码执行
required_layers: ["L1"]
run_params_schema:
  - key: note
    label: 测试备注
    type: string
pipeline:
  - id: write_out
    label: 写入交付文件
    action: file.write_text
    args:
      output_path: "{out_txt}"
      content: "自检成功：{{{{params.note}}}}"
"""
        installed = commit_skill_import(staging_id=preview.staging_id, manifest_yaml=override_yaml)
        try:
            loaded = get_loaded_skill(installed.id)
            assert loaded is not None and loaded.execution_mode == "pipeline"
            executor = load_skill_executor(loaded)
            run_ctx = await run_manager.start_run(
                skill_id=loaded.skill_id,
                skill_name=installed.name,
                skill_dir=loaded.skill_dir,
                manifest=loaded.manifest,
                config={},
                params={"note": "Dawn2026"},
                executor=executor,
            )
            for _ in range(50):
                if run_ctx.snapshot.status != "running":
                    break
                await asyncio.sleep(0.05)
            assert run_ctx.snapshot.status == "success", f"Unexpected status: {run_ctx.snapshot}"
            assert Path(out_txt).read_text(encoding="utf-8") == "自检成功：Dawn2026"
            print("  [PASS] Zero-Code Skill Import + Hot-Load + Pipeline Execution + Cleanup")
        finally:
            ok, _ = uninstall_skill(installed.id)
            assert ok
    return True


async def _test_playbook_l2_browser_tools() -> bool:
    """Verify GenericPlaybookExecutor L2 browser tools end-to-end with real Playwright & local HTTP server."""
    import shutil
    from app.config import get_browser_profile_dir, get_dawn_home
    from app.sdk import SkillContext

    wb = openpyxl.Workbook()
    ws = wb.active
    assert ws is not None
    ws.append(["学号", "姓名", "成绩"])
    ws.append(["2026001", "林晨", 96])
    ws.append(["2026002", "苏晴", 92])
    xlsx_buf = io.BytesIO()
    wb.save(xlsx_buf)
    xlsx_bytes = xlsx_buf.getvalue()

    class _Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: object) -> None:
            return

        def do_GET(self) -> None:
            if self.path == "/" or self.path.startswith("/login"):
                html = (
                    "<!doctype html><html><head><title>Playbook L2 Login</title></head><body>"
                    "<h1>门户登录</h1>"
                    '<input id="username" name="username" placeholder="工号" />'
                    '<input id="password" name="password" type="password" placeholder="密码" />'
                    '<button id="login-btn" onclick="if(document.getElementById(\'password\').value===\'SecretPass_98765!\')'
                    '{document.cookie=\'sid=ok; path=/\'; window.location.href=\'/portal\';}">登录</button>'
                    "</body></html>"
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.end_headers()
                self.wfile.write(html)
            elif self.path == "/portal":
                cookie = self.headers.get("Cookie", "")
                if "sid=ok" not in cookie:
                    self.send_response(302)
                    self.send_header("Location", "/login")
                    self.end_headers()
                    return
                html = (
                    "<!doctype html><html><head><title>Playbook L2 Portal</title></head><body>"
                    "<h1>教务数据导出</h1>"
                    '<a id="export-btn" href="/download/real.xlsx">导出真实表格</a>'
                    '<a id="fake-btn" href="/download/fake.xlsx">导出异常假文件</a>'
                    "</body></html>"
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.end_headers()
                self.wfile.write(html)
            elif self.path == "/download/real.xlsx":
                self.send_response(200)
                self.send_header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
                self.send_header("Content-Disposition", 'attachment; filename="grades.xlsx"')
                self.end_headers()
                self.wfile.write(xlsx_bytes)
            elif self.path == "/download/fake.xlsx":
                fake = b"<!DOCTYPE html><html><body>Session expired login page</body></html>" * 10
                self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Content-Disposition", 'attachment; filename="fake.xlsx"')
                self.end_headers()
                self.wfile.write(fake)
            else:
                self.send_response(404)
                self.end_headers()

    server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    skill_id = "temp_selftest_playbook_l2"
    secret_pw = "SecretPass_98765!"
    out_dir = get_dawn_home() / "tmp_selftest_playbook_l2_out"
    skill_dir = get_dawn_home() / "tmp_selftest_playbook_l2_skill"
    profile_dir = get_browser_profile_dir(skill_id)
    out_dir.mkdir(parents=True, exist_ok=True)
    skill_dir.mkdir(parents=True, exist_ok=True)
    vault.set_secret(f"skill:{skill_id}", "password", secret_pw)

    try:
        manifest = {
            "id": skill_id,
            "name": "临时 L2 Playbook 自检",
            "allow_cloud_ai": True,
            "required_layers": ["L1", "L2"],
            "safeguards": {"require_human_review_before_commit": False},
        }
        executor = GenericPlaybookExecutor(
            manifest=manifest,
            instructions_text="# 临时 L2 测试\n登录门户并下载成绩单。",
        )

        # Scripted deterministic LLM responses exercising every L2 playbook tool + secret masking + anti-HTML guard
        scripted_actions = [
            {"tool": "l2_open", "args": {"url": "file:///etc/passwd"}},  # must be blocked by http(s) guard
            {"tool": "l2_open", "args": {"url": f"http://127.0.0.1:{port}/login"}},
            {"tool": "l2_inspect_page", "args": {"max_elements": 30}},
            {
                "tool": "l2_fill",
                "args": {
                    "fields": {"#username": "teacher01", "#password": "{{secret:password}}"},
                    "url_contains": "/login",
                },
            },
            {"tool": "l2_click", "args": {"selector": "#login-btn", "wait_ms": 400}},
            {"tool": "l2_inspect_page", "args": {"max_elements": 30}},
            {
                "tool": "l2_download",
                "args": {
                    "trigger_selector": "#fake-btn",
                    "filename": "fake.xlsx",
                    "dest_dir": str(out_dir),
                    "url_contains": "/portal",
                },
            },
            {
                "tool": "l2_download",
                "args": {
                    "trigger_selector": "#export-btn",
                    "filename": "real.xlsx",
                    "dest_dir": str(out_dir),
                    "url_contains": "/portal",
                },
            },
            {
                "tool": "finish",
                "args": {
                    "summary": "L2 Playbook 浏览器全链路自检完成",
                    "preview_blocks": [{"label": "状态", "value": "登录 + 防假拦截 + 真下载全部通过"}],
                },
            },
        ]

        seen_messages: list[list[dict[str, str]]] = []
        call_idx = {"i": 0}

        class _DummyRunCtx:
            run_id = "selftest_l2_run"

            def check_aborted(self) -> None:
                return None

            async def emit_step(self, *a: object, **kw: object) -> None:
                return None

            async def emit_file_verified(self, *a: object, **kw: object) -> None:
                return None

        ctx = SkillContext(
            run_ctx=_DummyRunCtx(),
            skill_id=skill_id,
            skill_dir=skill_dir,
            manifest=manifest,
            config={"portal_url": f"http://127.0.0.1:{port}/login"},
        )
        ctx.llm.is_slot_configured = lambda slot: True  # type: ignore[method-assign]

        async def _fake_chat(messages: list[dict[str, str]], tier: str = "smart") -> str:
            seen_messages.append(list(messages))
            idx = call_idx["i"]
            call_idx["i"] += 1
            return json.dumps(scripted_actions[idx], ensure_ascii=False)

        ctx.llm.chat_json_turn = _fake_chat  # type: ignore[method-assign]

        result = await executor.run(ctx, {"output_dir": str(out_dir)})
        assert result.status == "success", f"Unexpected playbook status: {result}"
        assert len(result.output_files) == 1, f"Expected 1 verified file, got: {result.output_files}"
        assert result.output_files[0].filename == "real.xlsx"
        assert result.output_files[0].status == "verified"
        assert result.output_files[0].row_count == 2, f"Expected 2 data rows, got: {result.output_files[0].row_count}"
        assert (out_dir / "real.xlsx").exists()
        assert not (out_dir / "fake.xlsx").exists(), "Fake HTML file must not be saved!"

        # Verify zero secret leakage into ANY LLM prompt/observation message
        all_llm_text = "\n".join(m["content"] for turn_msgs in seen_messages for m in turn_msgs)
        assert secret_pw not in all_llm_text, "Plaintext secret leaked to LLM messages!"
        assert "仅允许访问 http:// 或 https://" in all_llm_text, "file:// URL guard did not trigger!"
        assert '"ok": false' in all_llm_text, "Anti-fake-HTML verifier did not reject fake.xlsx!"
        assert '"#password": "***"' in all_llm_text, "Password field was not masked in l2_fill observation!"
        assert "#export-btn" in all_llm_text, "l2_inspect_page did not surface #export-btn selector!"

        print("  [PASS] Playbook L2 Browser Tools: open/inspect/secret-safe fill/click/anti-HTML/download")
        return True
    finally:
        server.shutdown()
        server.server_close()
        vault.delete_namespace(f"skill:{skill_id}")
        shutil.rmtree(out_dir, ignore_errors=True)
        shutil.rmtree(skill_dir, ignore_errors=True)
        shutil.rmtree(profile_dir, ignore_errors=True)


async def main() -> int:
    parser = argparse.ArgumentParser(description="Dawn Local Skill Runtime Foundation Self-Test")
    parser.add_argument(
        "--scope",
        default="all",
        choices=["all", "l1", "l2", "l3_readonly", "l3_interactive", "ai"],
    )
    args = parser.parse_args()

    print(f"=== Dawn Local Skill Runtime Self-Test (scope={args.scope}) ===")
    all_ok = True

    if args.scope == "all":
        all_ok = (await _test_vault_encryption()) and all_ok
        all_ok = (await _test_smart_click_fallback()) and all_ok
        all_ok = (await _test_zero_code_skill_import_and_run()) and all_ok
        all_ok = (await _test_playbook_l2_browser_tools()) and all_ok

    diag = await run_diagnostics(args.scope)
    for item in diag.checks:
        tag = "SKIP" if item.skipped else ("PASS" if item.passed else "FAIL")
        print(f"  [{tag}] [{item.layer}] {item.name} ({item.duration_ms}ms) — {item.detail}")
        if not item.passed and not item.skipped:
            all_ok = False

    print(f"=== Done in {diag.total_duration_ms}ms | Result: {'ALL PASSED' if all_ok else 'FAILED'} ===")
    return 0 if all_ok else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
