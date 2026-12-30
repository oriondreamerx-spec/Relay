"""CLI Self-Test Suite for Dawn Local Skill Runtime Foundation (L1 / L2 / L3 / AI / Security / Importer)."""

from __future__ import annotations

import argparse
import asyncio
import sys
import tempfile
from pathlib import Path
from unittest.mock import AsyncMock

ENGINE_ROOT = Path(__file__).resolve().parent.parent
if str(ENGINE_ROOT) not in sys.path:
    sys.path.insert(0, str(ENGINE_ROOT))

from app.capabilities.l3_gui import L3GuiCapability
from app.capabilities.l3_vision_grounder import VisionLocateResult
from app.diagnostics import run_diagnostics
from app.importer import commit_skill_import, preview_skill_import
from app.registry import get_loaded_skill, load_skill_executor, uninstall_skill
from app.runner import run_manager
from app.security import LocalSecretVault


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
