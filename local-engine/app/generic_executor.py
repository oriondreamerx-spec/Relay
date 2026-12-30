"""Zero-Code Skill Executors: PipelineSkillExecutor (YAML steps) & GenericPlaybookExecutor (SKILL.md agent)."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from app.capabilities.ai_client import extract_json_text
from app.capabilities.l1_files import verify_downloaded_file
from app.capabilities.l2_browser import BrowserSession
from app.config import expand_user_path, get_dawn_home
from app.models import (
    AssertionItem,
    OutputFileItem,
    PreviewBlock,
    SkillResult,
)
from app.sdk import BaseSkillExecutor, SkillContext


def _lookup_path(context: dict[str, Any], expr: str) -> Any:
    cur: Any = context
    for part in expr.strip().split("."):
        if isinstance(cur, dict) and part in cur:
            cur = cur[part]
        elif isinstance(cur, list) and part.isdigit() and int(part) < len(cur):
            cur = cur[int(part)]
        else:
            return ""
    return cur


def _render_value(val: Any, context: dict[str, Any]) -> Any:
    if isinstance(val, str):
        exact = re.fullmatch(r"\{\{\s*([a-zA-Z0-9_.\-]+)\s*\}\}", val.strip())
        if exact:
            return _lookup_path(context, exact.group(1))
        return re.sub(
            r"\{\{\s*([a-zA-Z0-9_.\-]+)\s*\}\}",
            lambda m: str(_lookup_path(context, m.group(1))),
            val,
        )
    if isinstance(val, list):
        return [_render_value(x, context) for x in val]
    if isinstance(val, dict):
        return {k: _render_value(v, context) for k, v in val.items()}
    return val


class PipelineSkillExecutor(BaseSkillExecutor):
    """Executes deterministic declarative `pipeline:` steps from skill.yaml with zero Python code."""

    def __init__(self, manifest: dict[str, Any]) -> None:
        self.manifest = manifest

    async def run(self, ctx: SkillContext, params: dict[str, Any]) -> SkillResult:
        pipeline = self.manifest.get("pipeline") or []
        state: dict[str, Any] = {
            "params": params,
            "config": ctx.config,
            "skill_dir": str(ctx.skill_dir),
            "steps": {},
        }
        output_files: list[OutputFileItem] = []
        preview_blocks: list[PreviewBlock] = []
        assertions: list[AssertionItem] = []
        diffs = []
        output_dir = str(params.get("output_dir") or ctx.config.get("output_dir") or "")

        for idx, raw_step in enumerate(pipeline, start=1):
            ctx.check_aborted()
            step_id = str(raw_step.get("id") or f"step_{idx}")
            label = str(raw_step.get("label") or step_id)
            action = str(raw_step.get("action") or "").strip()
            args = _render_value(raw_step.get("args") or {}, state)

            await ctx.ui.step(step_id, label, "running", progress={"current": idx, "total": len(pipeline)})

            if action == "l1.read_spreadsheet":
                path = args.get("path")
                if isinstance(path, list):
                    path = path[0] if path else ""
                sheet = ctx.l1.files.read_spreadsheet(
                    path,
                    expected_headers=args.get("expected_headers"),
                )
                state["steps"][step_id] = {
                    **sheet.to_dict(),
                    "row_count": len(sheet.rows),
                    "first_row": sheet.rows[0].data if sheet.rows else {},
                }
                assertions.append(
                    AssertionItem(
                        id=f"{step_id}_rows",
                        label=f"已解析表格（{len(sheet.rows)} 行有效记录）",
                        passed=len(sheet.rows) > 0,
                        detail=f"表头位于第 {sheet.header_row_index} 行：{', '.join(sheet.headers[:6])}",
                        hard_block=True,
                    )
                )

            elif action == "l1.write_spreadsheet":
                out_path = ctx.l1.files.write_spreadsheet(
                    headers=args.get("headers") or [],
                    rows=args.get("rows") or [],
                    output_path=args["output_path"],
                )
                ver = verify_downloaded_file(out_path)
                item = OutputFileItem(
                    item_index=len(output_files) + 1,
                    item_key=step_id,
                    title=label,
                    filename=out_path.name,
                    saved_path=str(out_path),
                    status="verified" if ver.ok else "failed",
                    size_bytes=ver.size_bytes,
                    row_count=ver.row_count,
                    error_reason=ver.error_reason,
                )
                output_files.append(item)
                await ctx.ui.emit_output_file(item)
                output_dir = str(out_path.parent)
                state["steps"][step_id] = {"output_path": str(out_path)}

            elif action == "l1.render_docx_template":
                tpl = str(args["template_path"])
                if not Path(tpl).is_absolute():
                    tpl = str((ctx.skill_dir / tpl).resolve())
                res = ctx.l1.files.render_docx_template(
                    template_path=tpl,
                    output_path=args["output_path"],
                    hard_fields=args.get("hard_fields") or {},
                    soft_fields=args.get("soft_fields") or {},
                    verify_readback=bool(args.get("verify_readback", True)),
                )
                p = Path(res.output_path)
                item = OutputFileItem(
                    item_index=len(output_files) + 1,
                    item_key=step_id,
                    title=label,
                    filename=p.name,
                    saved_path=str(p),
                    status="verified" if res.verified else "failed",
                    size_bytes=p.stat().st_size if p.exists() else 0,
                    error_reason=(
                        f"缺失刚性字段：{', '.join(res.missing_hard_fields)}"
                        if res.missing_hard_fields
                        else None
                    ),
                )
                output_files.append(item)
                await ctx.ui.emit_output_file(item)
                output_dir = str(p.parent)
                assertions.append(
                    AssertionItem(
                        id=f"{step_id}_docx_readback",
                        label="Word 模板刚性字段回读校验",
                        passed=res.verified,
                        detail="全部刚性事实字段已核对写入" if res.verified else str(res.missing_hard_fields),
                        hard_block=True,
                    )
                )
                state["steps"][step_id] = {"output_path": res.output_path, "verified": res.verified}

            elif action == "l1.resolve_entity":
                res = ctx.l1.catalog.resolve_entity(
                    args["csv_filename"],
                    str(args.get("query", "")),
                    name_col=str(args.get("name_col", "name")),
                    aliases_col=str(args.get("aliases_col", "aliases")),
                )
                if res.status == "ambiguous":
                    picked = await ctx.ui.disambiguate(
                        field=step_id,
                        question=str(args.get("question") or f"请选择匹配「{args.get('query')}」的条目："),
                        options=res.candidates[:3],
                    )
                    state["steps"][step_id] = {
                        "status": "resolved",
                        "value": picked.selected_value,
                        "label": picked.selected_label or picked.selected_value,
                    }
                elif res.match:
                    state["steps"][step_id] = {
                        "status": "exact",
                        "value": res.match.value,
                        "label": res.match.label,
                        "record": res.match.record,
                    }
                else:
                    state["steps"][step_id] = {"status": "not_found", "value": str(args.get("query", ""))}

            elif action == "l1.diff":
                found_diffs = ctx.l1.diff.compare_and_save(
                    namespace=str(args.get("namespace") or ctx.skill_id),
                    key=str(args.get("key") or "default"),
                    current_payload=dict(args.get("payload") or {}),
                    commit=bool(args.get("commit", False)),
                )
                diffs.extend(found_diffs)
                state["steps"][step_id] = {"diff_count": len(found_diffs)}

            elif action == "llm.generate_text":
                text = await ctx.llm.generate_text(
                    system_prompt=str(args.get("system_prompt") or "你是专业高效的职场助理。"),
                    user_prompt=str(args.get("user_prompt") or ""),
                    tier=str(args.get("tier") or "fast"),
                )
                state["steps"][step_id] = {"text": text}
                preview_blocks.append(PreviewBlock(label=label, value=text))

            elif action == "ui.review":
                blocks = [
                    PreviewBlock(label=str(b.get("label", "")), value=str(b.get("value", "")))
                    for b in (args.get("preview_blocks") or [])
                ] or preview_blocks
                rev = await ctx.ui.request_human_review(
                    assertions=assertions,
                    preview_blocks=blocks,
                    diffs=diffs,
                )
                state["steps"][step_id] = {
                    "committed": rev.committed,
                    "edited_soft_fields": rev.edited_soft_fields,
                }
                if not rev.committed:
                    return SkillResult(
                        status="aborted",
                        summary="用户取消了本次提交",
                        output_dir=output_dir,
                        output_files=output_files,
                        assertions=assertions,
                        preview_blocks=blocks,
                        diffs=diffs,
                    )

            elif action == "file.write_text":
                dest = expand_user_path(str(args["output_path"]))
                dest.parent.mkdir(parents=True, exist_ok=True)
                content = str(args.get("content") or "")
                dest.write_text(content, encoding="utf-8")
                item = OutputFileItem(
                    item_index=len(output_files) + 1,
                    item_key=step_id,
                    title=label,
                    filename=dest.name,
                    saved_path=str(dest),
                    status="created",
                    size_bytes=dest.stat().st_size,
                )
                output_files.append(item)
                await ctx.ui.emit_output_file(item)
                output_dir = str(dest.parent)
                state["steps"][step_id] = {"output_path": str(dest)}

            else:
                raise RuntimeError(f"流水线步骤 '{step_id}' 使用了未知动作：{action}")

            await ctx.ui.step(step_id, label, "done", progress={"current": idx, "total": len(pipeline)})

        return SkillResult(
            status="success",
            summary=f"流水线技能「{self.manifest.get('name', ctx.skill_id)}」已完成（共 {len(pipeline)} 步）",
            output_dir=output_dir,
            output_files=output_files,
            assertions=assertions,
            preview_blocks=preview_blocks,
            diffs=diffs,
        )


PLAYBOOK_SYSTEM_PROMPT = """你是运行在「Dawn 本地技能运行时」中的智能技能执行代理。
你的任务是严格遵循下方《技能说明书（SKILL.md）》，调用基座提供的确定性工具（L1 文件/表格/Word/主数据/Diff、L2 Playwright 持久化浏览器、L3 macOS 原生 GUI、UI 消歧与红线过目）完成用户任务。

可用工具列表（每轮必须严格输出一个纯 JSON 对象，不要包含额外解释）：
1. 读取本地表格（Excel/CSV，保留行号）：
   {{"tool": "read_spreadsheet", "args": {{"path": "/abs/path.xlsx", "expected_headers": []}}}}
2. 写出本地 Excel 表格：
   {{"tool": "write_spreadsheet", "args": {{"headers": ["列1","列2"], "rows": [{{"列1":"a","列2":"b"}}], "output_path": "~/Downloads/out.xlsx"}}}}
3. 渲染 Word 模板（刚性注入+回读校验）：
   {{"tool": "render_docx_template", "args": {{"template_path": "templates/tpl.docx", "output_path": "~/Downloads/out.docx", "hard_fields": {{}}, "soft_fields": {{}}}}}}
4. 读取本地文本/Markdown/JSON 文件：
   {{"tool": "read_text_file", "args": {{"path": "/abs/path.txt"}}}}
5. 写入本地文本/Markdown 交付文件：
   {{"tool": "write_text_file", "args": {{"output_path": "~/Downloads/result.md", "content": "..."}}}}
6. 列出当前技能包附带的模板与文件：
   {{"tool": "list_skill_files", "args": {{}}}}
7. 查询本地主数据字典（~/.dawn/truth_catalog/）：
   {{"tool": "resolve_entity", "args": {{"csv_filename": "teachers.csv", "query": "张伟"}}}}
8. L2 持久化浏览器操控（自动复用本机 Cookie，支持图形验证码抽屉闭环、一键人工接管与下载防假校验）：
   - 打开网页（仅允许 http/https，默认无头模式，可设 headed: true 显示窗口）：
     {{"tool": "l2_open", "args": {{"url": "https://example.com", "headed": false}}}}
   - 查看当前页面可见正文、可交互元素及推荐 CSS 选择器（也可传 frame_selector 查看 iframe 内部）：
     {{"tool": "l2_inspect_page", "args": {{"max_elements": 50, "include_text": true}}}}
   - 填写输入框并强制回读校验（如需填入本机加密保存的密码，请写占位符 "{{{{secret:密钥名}}}}"，严禁向用户索要明文密码）：
     {{"tool": "l2_fill", "args": {{"fields": {{"#username": "alice", "#password": "{{{{secret:password}}}}"}}, "url_contains": null}}}}
   - 前置断言并点击元素（可选 url_contains 防止点错页面）：
     {{"tool": "l2_click", "args": {{"selector": "#submit-btn", "url_contains": null, "wait_ms": 600}}}}
   - 处理登录图形验证码（自动截图推送右侧抽屉由用户输入，支持换一张或一键切出浏览器人工接管）：
     {{"tool": "l2_captcha_or_takeover", "args": {{"image_selector": "#captcha-img", "input_selector": "#captcha-input", "submit_selector": "#login-btn", "logged_in_selector": "#dashboard", "refresh_selector": null}}}}
   - 直接弹出可见浏览器窗口由用户人工登录/扫码/过复杂验证（完成后自动继续）：
     {{"tool": "l2_manual_takeover", "args": {{"message": "请在浏览器窗口中完成登录，完成后点击「我已完成登录」继续", "logged_in_selector": null}}}}
   - 点击触发浏览器真下载 + 防伪装 HTML 校验 + 原子落盘：
     {{"tool": "l2_download", "args": {{"trigger_selector": "#export-btn", "filename": "report.xlsx", "dest_dir": "~/Downloads/Dawn_Outputs", "url_contains": null, "reject_html": true}}}}
9. 唤起底部灵动岛「一秒消歧」让用户选择（最多 3 项）：
   {{"tool": "ui_disambiguate", "args": {{"field": "target", "question": "请选择：", "options": [{{"label": "选项A", "value": "a"}}]}}}}
10. 唤起右侧抽屉「人工过目放行」（写重要文件或不可逆动作前使用）：
   {{"tool": "ui_request_review", "args": {{"assertions": [{{"id": "c1", "label": "校验项", "passed": true, "hard_block": true}}], "preview_blocks": [{{"label": "摘要", "value": "..."}}]}}}}
11. L3 激活桌面应用 / 读取 AX 树 / 智能点击 / 安全粘贴：
   {{"tool": "l3_activate_app", "args": {{"app_name": "Notes"}}}}
   {{"tool": "l3_ax_tree", "args": {{"max_depth": 3}}}}
   {{"tool": "l3_smart_click", "args": {{"app_name": "Notes", "ax_match": {{}}, "vision_desc": "..."}}}}
   {{"tool": "l3_paste_text", "args": {{"text": "中文文本"}}}}
12. 任务完成并交付结果：
   {{"tool": "finish", "args": {{"summary": "简明扼要的完成总结", "preview_blocks": [{{"label": "标题", "value": "核心结果"}}], "assertions": [{{"id": "done", "label": "已完成核心核对", "passed": true, "hard_block": false}}]}}}}

安全与执行规则：
- 仅在用户主目录（~）或当前技能目录内读写文件；浏览器仅允许访问 http/https 网址。
- 操作网页时，先 `l2_open` 再 `l2_inspect_page` 获取真实选择器，切勿盲猜不存在的 selector；遇到图形验证码用 `l2_captcha_or_takeover`，遇到扫码/滑块/复杂验证立即用 `l2_manual_takeover` 交给用户接管。
- 严格遵循《技能说明书》的步骤和校验标准；若无需工具即可直接得出可靠结果，也可整理清晰内容后直接调用 `finish`。
- 每轮只输出一个合法 JSON 对象。"""


_SECRET_TOKEN_RE = re.compile(r"\{\{\s*secret:([a-zA-Z0-9_.\-]+)\s*\}\}")


class GenericPlaybookExecutor(BaseSkillExecutor):
    """Universal agentic executor that reads any uploaded SKILL.md and executes it using L1/L2/L3 tools."""

    def __init__(self, manifest: dict[str, Any], instructions_text: str) -> None:
        self.manifest = manifest
        self.instructions_text = instructions_text

    async def run(self, ctx: SkillContext, params: dict[str, Any]) -> SkillResult:
        skill_name = str(self.manifest.get("name") or ctx.skill_id)
        await ctx.ui.step("init", f"已加载说明书技能「{skill_name}」", "done")

        # If cloud AI is not configured, fall back gracefully with clear guidance (or deterministic file inspection)
        if not ctx.llm.allow_cloud_ai or not (
            ctx.llm.is_slot_configured("text_smart") or ctx.llm.is_slot_configured("text_fast")
        ):
            return await self._offline_fallback(ctx, params)

        skill_files = self._list_skill_files(ctx.skill_dir)
        secret_keys = ctx.secrets.list_keys()
        memory_block = ctx.memory.render_prompt_block(limit=10) if hasattr(ctx, "memory") else ""
        memory_section = f"{memory_block}\n\n" if memory_block else ""
        user_brief = (
            f"## 技能说明书（SKILL.md）\n{self.instructions_text[:12000]}\n\n"
            f"{memory_section}"
            f"## 当前技能目录附带文件\n{json.dumps(skill_files, ensure_ascii=False)}\n\n"
            f"## 本机配置参数\n{json.dumps(ctx.config, ensure_ascii=False)}\n\n"
            f"## 本机已加密保存的密钥键名（仅名称，填表时可用 {{{{secret:键名}}}} 引用）\n"
            f"{json.dumps(secret_keys, ensure_ascii=False)}\n\n"
            f"## 用户本次运行输入参数\n{json.dumps(params, ensure_ascii=False)}\n\n"
            "请开始按说明书逐步执行，每次输出一个工具调用 JSON。"
        )

        messages: list[dict[str, str]] = [
            {"role": "system", "content": PLAYBOOK_SYSTEM_PROMPT},
            {"role": "user", "content": user_brief},
        ]

        output_files: list[OutputFileItem] = []
        assertions: list[AssertionItem] = []
        preview_blocks: list[PreviewBlock] = []
        output_dir = str(params.get("output_dir") or ctx.config.get("output_dir") or "")
        reviewed_already = False
        browser_holder: dict[str, BrowserSession | None] = {"session": None}

        max_turns = 16
        try:
            for turn in range(1, max_turns + 1):
                ctx.check_aborted()
                step_id = f"turn_{turn}"
                await ctx.ui.step(step_id, f"智能编排第 {turn} 步规划中...", "running")

                raw = await ctx.llm.chat_json_turn(messages, tier="smart")
                try:
                    action_obj = json.loads(extract_json_text(raw))
                    tool_name = str(action_obj.get("tool") or "").strip()
                    args = action_obj.get("args") or {}
                except Exception:
                    # Model replied in plain text; treat as final answer
                    preview_blocks.append(PreviewBlock(label="执行结果", value=raw.strip()))
                    await ctx.ui.step(step_id, "已生成最终结果", "done")
                    return SkillResult(
                        status="success",
                        summary=f"技能「{skill_name}」已完成",
                        output_dir=output_dir,
                        output_files=output_files,
                        assertions=assertions,
                        preview_blocks=preview_blocks,
                    )

                if tool_name == "finish":
                    for b in args.get("preview_blocks") or []:
                        if isinstance(b, dict):
                            preview_blocks.append(
                                PreviewBlock(
                                    label=str(b.get("label", "结果")),
                                    value=str(b.get("value", "")),
                                )
                            )
                    for a in args.get("assertions") or []:
                        if isinstance(a, dict):
                            assertions.append(AssertionItem.model_validate(a))

                    require_review = bool(
                        (self.manifest.get("safeguards") or {}).get("require_human_review_before_commit")
                    )
                    if require_review and not reviewed_already:
                        rev = await ctx.ui.request_human_review(
                            assertions=assertions
                            or [
                                AssertionItem(
                                    id="playbook_ready",
                                    label="已完成技能说明书全部核对步骤",
                                    passed=True,
                                    hard_block=True,
                                )
                            ],
                            preview_blocks=preview_blocks,
                        )
                        if not rev.committed:
                            await ctx.ui.step(step_id, "用户取消了最终确认", "warning")
                            return SkillResult(
                                status="aborted",
                                summary="用户已取消本次技能交付",
                                output_dir=output_dir,
                                output_files=output_files,
                                assertions=assertions,
                                preview_blocks=preview_blocks,
                            )

                    await ctx.ui.step(step_id, "全部步骤执行完成", "done")
                    return SkillResult(
                        status="success",
                        summary=str(args.get("summary") or f"技能「{skill_name}」执行完成"),
                        output_dir=output_dir,
                        output_files=output_files,
                        assertions=assertions,
                        preview_blocks=preview_blocks,
                    )

                # Dispatch tool execution safely
                await ctx.ui.step(step_id, f"执行工具：{tool_name}", "running")
                tool_obs, new_file, did_review = await self._execute_tool(
                    ctx,
                    tool_name,
                    args,
                    browser_holder=browser_holder,
                )
                if new_file is not None:
                    output_files.append(new_file)
                    output_dir = str(Path(new_file.saved_path).parent)
                    await ctx.ui.emit_output_file(new_file)
                if did_review:
                    reviewed_already = True

                await ctx.ui.step(step_id, f"工具完成：{tool_name}", "done", detail=tool_obs[:160])
                messages.append({"role": "assistant", "content": json.dumps(action_obj, ensure_ascii=False)})
                messages.append(
                    {
                        "role": "user",
                        "content": f"工具 `{tool_name}` 返回结果：\n{tool_obs[:6000]}\n请继续下一步，若已完成请调用 `finish`。",
                    }
                )

            return SkillResult(
                status="partial_success",
                summary=f"已达到最大编排轮数（{max_turns} 轮），请查看已生成内容",
                output_dir=output_dir,
                output_files=output_files,
                assertions=assertions,
                preview_blocks=preview_blocks,
            )
        finally:
            sess = browser_holder.get("session")
            if sess is not None:
                await sess.close()
                browser_holder["session"] = None

    async def _ensure_browser(
        self,
        ctx: SkillContext,
        browser_holder: dict[str, BrowserSession | None],
        *,
        headed: bool = False,
        profile_name: str | None = None,
    ) -> BrowserSession:
        sess = browser_holder.get("session")
        if sess is None:
            sess = ctx.l2.create_session(
                profile_name=str(profile_name or ctx.skill_id),
                headed=headed,
            )
            await sess.start()
            browser_holder["session"] = sess
        elif headed and not sess.headed:
            await sess.reopen_headed()
        return sess

    @staticmethod
    def _require_http_url(url: str) -> str:
        clean = str(url or "").strip()
        if not (clean.startswith("http://") or clean.startswith("https://")):
            raise ValueError(f"安全限制：浏览器仅允许访问 http:// 或 https:// 网址，收到：{clean}")
        return clean

    @staticmethod
    def _resolve_secret_placeholders(ctx: SkillContext, value: str) -> tuple[str, list[str]]:
        """Replace {{secret:key}} locally without exposing plaintext to the LLM."""
        used_secrets: list[str] = []

        def _repl(match: re.Match[str]) -> str:
            key = match.group(1)
            val = ctx.secrets.get(key)
            if val is None:
                raise RuntimeError(f"本机保险箱未配置密钥 '{key}'，请先在技能配置中保存后再运行")
            used_secrets.append(val)
            return val

        resolved = _SECRET_TOKEN_RE.sub(_repl, value)
        return resolved, used_secrets

    @staticmethod
    def _redact_secrets(text: str, secret_values: list[str]) -> str:
        redacted = text
        for sv in secret_values:
            if sv:
                redacted = redacted.replace(sv, "***")
        return redacted

    async def _execute_tool(
        self,
        ctx: SkillContext,
        tool_name: str,
        args: dict[str, Any],
        *,
        browser_holder: dict[str, BrowserSession | None] | None = None,
    ) -> tuple[str, OutputFileItem | None, bool]:
        home = Path.home().resolve()
        holder = browser_holder if browser_holder is not None else {"session": None}
        active_secrets: list[str] = []
        try:
            if tool_name == "list_skill_files":
                return json.dumps(self._list_skill_files(ctx.skill_dir), ensure_ascii=False), None, False

            if tool_name == "read_spreadsheet":
                p = self._resolve_safe_path(str(args["path"]), ctx.skill_dir, home)
                sheet = ctx.l1.files.read_spreadsheet(p, expected_headers=args.get("expected_headers"))
                preview = {
                    "header_row_index": sheet.header_row_index,
                    "headers": sheet.headers,
                    "title_lines": sheet.title_lines,
                    "total_rows": len(sheet.rows),
                    "sample_rows": [
                        {"row_number": r.row_number, "data": r.data} for r in sheet.rows[:30]
                    ],
                }
                return json.dumps(preview, ensure_ascii=False), None, False

            if tool_name == "write_spreadsheet":
                dest = self._resolve_safe_path(
                    str(args.get("output_path") or get_dawn_home() / "outputs" / f"{ctx.skill_id}.xlsx"),
                    ctx.skill_dir,
                    home,
                )
                out_p = ctx.l1.files.write_spreadsheet(
                    headers=args.get("headers") or [],
                    rows=args.get("rows") or [],
                    output_path=dest,
                )
                ver = verify_downloaded_file(out_p)
                item = OutputFileItem(
                    item_key=tool_name,
                    title=out_p.name,
                    filename=out_p.name,
                    saved_path=str(out_p),
                    status="verified" if ver.ok else "failed",
                    size_bytes=ver.size_bytes,
                    row_count=ver.row_count,
                )
                return json.dumps({"ok": True, "output_path": str(out_p), "rows": ver.row_count}, ensure_ascii=False), item, False

            if tool_name == "render_docx_template":
                tpl = self._resolve_safe_path(str(args["template_path"]), ctx.skill_dir, home)
                dest = self._resolve_safe_path(str(args["output_path"]), ctx.skill_dir, home)
                res = ctx.l1.files.render_docx_template(
                    template_path=tpl,
                    output_path=dest,
                    hard_fields=args.get("hard_fields") or {},
                    soft_fields=args.get("soft_fields") or {},
                    verify_readback=True,
                )
                p = Path(res.output_path)
                item = OutputFileItem(
                    item_key=tool_name,
                    title=p.name,
                    filename=p.name,
                    saved_path=str(p),
                    status="verified" if res.verified else "failed",
                    size_bytes=p.stat().st_size if p.exists() else 0,
                )
                return json.dumps({"ok": res.verified, "output_path": str(p), "missing": res.missing_hard_fields}, ensure_ascii=False), item, False

            if tool_name == "read_text_file":
                p = self._resolve_safe_path(str(args["path"]), ctx.skill_dir, home)
                return p.read_text(encoding="utf-8", errors="replace")[:8000], None, False

            if tool_name == "write_text_file":
                dest = self._resolve_safe_path(str(args["output_path"]), ctx.skill_dir, home)
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_text(str(args.get("content") or ""), encoding="utf-8")
                item = OutputFileItem(
                    item_key=tool_name,
                    title=dest.name,
                    filename=dest.name,
                    saved_path=str(dest),
                    status="created",
                    size_bytes=dest.stat().st_size,
                )
                return json.dumps({"ok": True, "output_path": str(dest)}, ensure_ascii=False), item, False

            if tool_name == "resolve_entity":
                res = ctx.l1.catalog.resolve_entity(str(args["csv_filename"]), str(args["query"]))
                return json.dumps(
                    {
                        "status": res.status,
                        "match": res.match.model_dump() if res.match else None,
                        "candidates": [c.model_dump() for c in res.candidates[:5]],
                    },
                    ensure_ascii=False,
                ), None, False

            # --- L2 Persistent Browser Tools ---
            if tool_name == "l2_open":
                url = self._require_http_url(str(args["url"]))
                headed = bool(args.get("headed", False))
                profile_name = args.get("profile_name")
                wait_until = str(args.get("wait_until") or "domcontentloaded")
                if wait_until not in ("load", "domcontentloaded", "networkidle", "commit"):
                    wait_until = "domcontentloaded"
                sess = await self._ensure_browser(
                    ctx,
                    holder,
                    headed=headed,
                    profile_name=str(profile_name) if profile_name else None,
                )
                assert sess.page is not None
                await sess.page.goto(url, wait_until=wait_until, timeout=30000)
                return json.dumps(
                    {
                        "ok": True,
                        "url": sess.page.url,
                        "title": await sess.page.title(),
                        "headed": sess.headed,
                    },
                    ensure_ascii=False,
                ), None, False

            if tool_name == "l2_inspect_page":
                sess = holder.get("session")
                if sess is None or sess.page is None:
                    return "工具执行失败：尚未打开网页，请先调用 l2_open 打开目标网址。", None, False
                snap = await sess.inspect_page(
                    sess.page,
                    max_elements=int(args.get("max_elements", 50)),
                    include_text=bool(args.get("include_text", True)),
                    frame_selector=args.get("frame_selector"),
                )
                return json.dumps(snap, ensure_ascii=False)[:6000], None, False

            if tool_name == "l2_fill":
                sess = holder.get("session")
                if sess is None or sess.page is None:
                    return "工具执行失败：尚未打开网页，请先调用 l2_open 打开目标网址。", None, False
                raw_fields = args.get("fields") or {}
                if not isinstance(raw_fields, dict) or not raw_fields:
                    return "工具执行失败：l2_fill 需要提供非空的 fields 字典。", None, False
                url_contains = args.get("url_contains")
                if url_contains:
                    await sess.pre_action_assert(sess.page, url_contains=str(url_contains))
                resolved_fields: dict[str, str] = {}
                masked_selectors: set[str] = set()
                for sel, raw_val in raw_fields.items():
                    resolved_val, secrets_used = self._resolve_secret_placeholders(ctx, str(raw_val))
                    if secrets_used:
                        active_secrets.extend(secrets_used)
                        masked_selectors.add(str(sel))
                    resolved_fields[str(sel)] = resolved_val
                verified = await sess.fill_and_readback(sess.page, resolved_fields)
                safe_verified = {
                    sel: ("***" if sel in masked_selectors else val)
                    for sel, val in verified.items()
                }
                return json.dumps(
                    {"ok": True, "filled_selectors": list(verified.keys()), "verified": safe_verified},
                    ensure_ascii=False,
                ), None, False

            if tool_name == "l2_click":
                sess = holder.get("session")
                if sess is None or sess.page is None:
                    return "工具执行失败：尚未打开网页，请先调用 l2_open 打开目标网址。", None, False
                selector = str(args["selector"])
                url_contains = args.get("url_contains")
                await sess.pre_action_assert(
                    sess.page,
                    url_contains=str(url_contains) if url_contains else None,
                    visible_selectors=[selector],
                )
                await sess.page.locator(selector).first.click()
                wait_ms = max(0, min(int(args.get("wait_ms", 600)), 5000))
                if wait_ms > 0:
                    await sess.page.wait_for_timeout(wait_ms)
                return json.dumps(
                    {
                        "ok": True,
                        "url": sess.page.url,
                        "title": await sess.page.title(),
                    },
                    ensure_ascii=False,
                ), None, False

            if tool_name == "l2_captcha_or_takeover":
                sess = holder.get("session")
                if sess is None or sess.page is None:
                    return "工具执行失败：尚未打开网页，请先调用 l2_open 打开目标网址。", None, False
                page = await sess.handle_captcha_or_takeover(
                    sess.page,
                    image_selector=str(args["image_selector"]),
                    input_selector=str(args["input_selector"]),
                    submit_selector=str(args["submit_selector"]),
                    logged_in_selector=str(args["logged_in_selector"]),
                    refresh_selector=str(args["refresh_selector"]) if args.get("refresh_selector") else None,
                    error_selector=str(args["error_selector"]) if args.get("error_selector") else None,
                    max_attempts=max(1, min(int(args.get("max_attempts", 5)), 8)),
                )
                return json.dumps(
                    {
                        "ok": True,
                        "url": page.url,
                        "title": await page.title(),
                        "headed": sess.headed,
                    },
                    ensure_ascii=False,
                ), None, False

            if tool_name == "l2_manual_takeover":
                sess = holder.get("session")
                if sess is None or sess.page is None:
                    return "工具执行失败：尚未打开网页，请先调用 l2_open 打开目标网址。", None, False
                page = await sess.reopen_headed(sess.page.url)
                message = str(
                    args.get("message")
                    or "已在桌面打开可见浏览器窗口，请完成登录或人机验证后点击「我已完成登录」继续执行"
                )
                await ctx.ui.request_manual_takeover(message)
                logged_in_sel = args.get("logged_in_selector")
                if logged_in_sel:
                    await sess.pre_action_assert(page, visible_selectors=[str(logged_in_sel)], timeout_ms=5000)
                return json.dumps(
                    {
                        "ok": True,
                        "url": page.url,
                        "title": await page.title(),
                    },
                    ensure_ascii=False,
                ), None, False

            if tool_name == "l2_download":
                sess = holder.get("session")
                if sess is None or sess.page is None:
                    return "工具执行失败：尚未打开网页，请先调用 l2_open 打开目标网址。", None, False
                trigger_selector = str(args["trigger_selector"])
                filename = Path(str(args["filename"])).name
                dest_dir = self._resolve_safe_path(
                    str(args.get("dest_dir") or get_dawn_home() / "outputs" / ctx.skill_id),
                    ctx.skill_dir,
                    home,
                )
                url_contains = args.get("url_contains")
                await sess.pre_action_assert(
                    sess.page,
                    url_contains=str(url_contains) if url_contains else None,
                    visible_selectors=[trigger_selector],
                )
                saved_path, ver = await sess.download_and_verify(
                    sess.page,
                    lambda: sess.page.locator(trigger_selector).first.click(),  # type: ignore[union-attr]
                    dest_dir=dest_dir,
                    filename=filename,
                    reject_html=bool(args.get("reject_html", True)),
                )
                if saved_path and ver.ok:
                    item = OutputFileItem(
                        item_key=filename,
                        title=filename,
                        filename=saved_path.name,
                        saved_path=str(saved_path),
                        status="verified",
                        size_bytes=ver.size_bytes,
                        row_count=ver.row_count,
                    )
                    return json.dumps(
                        {
                            "ok": True,
                            "saved_path": str(saved_path),
                            "size_bytes": ver.size_bytes,
                            "row_count": ver.row_count,
                        },
                        ensure_ascii=False,
                    ), item, False
                return json.dumps(
                    {
                        "ok": False,
                        "error_reason": ver.error_reason or "下载文件未通过校验",
                        "size_bytes": ver.size_bytes,
                    },
                    ensure_ascii=False,
                ), None, False

            if tool_name == "ui_disambiguate":
                picked = await ctx.ui.disambiguate(
                    field=str(args.get("field") or "choice"),
                    question=str(args.get("question") or "请选择："),
                    options=list(args.get("options") or [])[:3],
                )
                return json.dumps(
                    {"selected_value": picked.selected_value, "selected_label": picked.selected_label},
                    ensure_ascii=False,
                ), None, False

            if tool_name == "ui_request_review":
                rev = await ctx.ui.request_human_review(
                    assertions=list(args.get("assertions") or []),
                    preview_blocks=list(args.get("preview_blocks") or []),
                    diffs=list(args.get("diffs") or []),
                    editable_soft_fields=list(args.get("editable_soft_fields") or []),
                )
                return json.dumps(
                    {"committed": rev.committed, "edited_soft_fields": rev.edited_soft_fields},
                    ensure_ascii=False,
                ), None, True

            if tool_name == "l3_activate_app":
                res = await ctx.l3.activate_app(
                    app_name=args.get("app_name"),
                    bundle_id=args.get("bundle_id"),
                )
                return json.dumps(res, ensure_ascii=False), None, False

            if tool_name == "l3_ax_tree":
                res = await ctx.l3.ax_tree(
                    max_depth=int(args.get("max_depth", 3)),
                    max_nodes=int(args.get("max_nodes", 60)),
                )
                return json.dumps(res, ensure_ascii=False)[:6000], None, False

            if tool_name == "l3_smart_click":
                res = await ctx.l3.smart_click(
                    str(args["app_name"]),
                    ax_match=args.get("ax_match"),
                    vision_desc=args.get("vision_desc"),
                )
                return json.dumps(res, ensure_ascii=False), None, False

            if tool_name == "l3_paste_text":
                res = await ctx.l3.paste_text(str(args["text"]))
                return json.dumps(res, ensure_ascii=False), None, False

            return f"未知工具：{tool_name}", None, False
        except Exception as exc:
            safe_err = self._redact_secrets(str(exc), active_secrets)
            return f"工具执行失败：{safe_err}", None, False

    async def _offline_fallback(self, ctx: SkillContext, params: dict[str, Any]) -> SkillResult:
        """Helpful deterministic preview if user runs a pure SKILL.md playbook before configuring an AI API key."""
        blocks = [
            PreviewBlock(
                label="技能说明书已识别",
                value=(self.instructions_text.strip()[:500] or "（无正文说明）"),
            ),
            PreviewBlock(
                label="本次输入参数",
                value=json.dumps(params, ensure_ascii=False, indent=2),
            ),
        ]
        # If user passed a spreadsheet path, still parse and preview it deterministically via L1!
        for v in params.values():
            candidate = v[0] if isinstance(v, list) and v else v
            if isinstance(candidate, str) and candidate.lower().endswith((".xlsx", ".csv")):
                p = Path(candidate).expanduser()
                if p.exists():
                    sheet = ctx.l1.files.read_spreadsheet(p)
                    blocks.append(
                        PreviewBlock(
                            label=f"L1 表格预读：{p.name}",
                            value=f"识别表头（第 {sheet.header_row_index} 行）：{', '.join(sheet.headers)}；共 {len(sheet.rows)} 行数据",
                        )
                    )
        return SkillResult(
            status="partial_success",
            summary="该技能为纯说明书（SKILL.md）智能驱动形态，请在「底座体检台 → 本机 AI 通道」填入文本模型 API Key 后即可全自动编排执行。",
            preview_blocks=blocks,
            assertions=[
                AssertionItem(
                    id="ai_key_needed",
                    label="本机云端 AI 槽位尚未配置 API Key",
                    passed=False,
                    detail="请在「引擎与体检」Tab 配置 DeepSeek / 千问 / Gemini API Key 后重试",
                    hard_block=False,
                )
            ],
        )

    @staticmethod
    def _list_skill_files(skill_dir: Path) -> list[str]:
        items: list[str] = []
        for p in sorted(skill_dir.rglob("*")):
            if p.is_file() and "__pycache__" not in p.parts and not p.name.startswith("."):
                items.append(str(p.relative_to(skill_dir)))
        return items[:50]

    @staticmethod
    def _resolve_safe_path(raw: str, skill_dir: Path, home: Path) -> Path:
        p = Path(raw).expanduser()
        if not p.is_absolute():
            candidate = (skill_dir / p).resolve()
            if candidate.exists():
                return candidate
            p = (home / p).resolve()
        else:
            p = p.resolve()
        for allowed in (home, skill_dir.resolve()):
            try:
                p.relative_to(allowed)
                return p
            except ValueError:
                continue
        raise PermissionError(f"安全限制：仅允许访问用户主目录或技能目录内路径：{raw}")
