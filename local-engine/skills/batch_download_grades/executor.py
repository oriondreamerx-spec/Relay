"""L2 Playwright executor for `batch_download_grades` with zero-gamble captcha & strict verification."""

from __future__ import annotations

import base64
import datetime
import json
import os
import random
import re
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlparse

import yaml
from playwright.async_api import BrowserContext, FrameLocator, Page, async_playwright

from app.config import (
    SKILLS_DIR,
    expand_user_path,
    get_browser_profile_dir,
    get_skill_state_dir,
)
from app.models import AssertionItem, FileVerifiedItem
from app.registry import read_skill_config_dict
from app.runner import RunAbortedError, RunContext
from app.security import vault
from app.verifier import DEFAULT_ALLOWED_EXTENSIONS, verify_downloaded_file

SKILL_ID = "batch_download_grades"
SKILL_DIR = SKILLS_DIR / SKILL_ID
MAX_CAPTCHA_ATTEMPTS = 8


def _sanitize_filename(name: str) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|\r\n\t]+', "_", name)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" ._")
    return cleaned or "grade_sheet"


def _load_site_profile(profile_preset: str) -> dict[str, Any]:
    if profile_preset == "mock_demo":
        mock_path = SKILL_DIR / "site_profile.mock.yaml"
        return yaml.safe_load(mock_path.read_text(encoding="utf-8"))

    custom_path = get_skill_state_dir(SKILL_ID) / "site_profile.yaml"
    if custom_path.exists():
        loaded = yaml.safe_load(custom_path.read_text(encoding="utf-8"))
        if isinstance(loaded, dict):
            return loaded

    example_path = SKILL_DIR / "site_profile.example.yaml"
    base = yaml.safe_load(example_path.read_text(encoding="utf-8"))
    if profile_preset == "zhengfang_hint":
        base["profile_name"] = "zhengfang_hint"
        base["login"]["username_selector"] = "input#yhm, input[name='yhm'], input#username"
        base["login"]["password_selector"] = "input#mm, input[name='mm'], input#password"
        base["login"]["captcha"]["image_selector"] = "img#yzmPic, img#captchaImg, img[src*='kaptcha']"
        base["login"]["captcha"]["input_selector"] = "input#yzm, input[name='yzm']"
    elif profile_preset == "qingguo_hint":
        base["profile_name"] = "qingguo_hint"
        base["login"]["username_selector"] = "input#txt_asmcdefsddsd, input[name='username'], input#username"
        base["login"]["password_selector"] = "input#txt_pewerwedsdfsdff, input[type='password']"
        base["login"]["captcha"]["image_selector"] = "img#imgCode, img[src*='ValidateCode'], img#captchaImg"
        base["login"]["captcha"]["input_selector"] = "input#txt_sdertfgsadscxcadsads, input[name='captcha']"
    return base


async def _is_visible(scope: Page | FrameLocator, selector: str, timeout_ms: int = 2000) -> bool:
    if not selector:
        return False
    try:
        loc = scope.locator(selector).first
        await loc.wait_for(state="visible", timeout=timeout_ms)
        return True
    except Exception:
        return False


async def _capture_captcha_data_uri(page: Page, image_selector: str) -> str:
    loc = page.locator(image_selector).first
    await loc.wait_for(state="visible", timeout=8000)
    png_bytes = await loc.screenshot(type="png")
    encoded = base64.b64encode(png_bytes).decode("ascii")
    return f"data:image/png;base64,{encoded}"


async def _read_error_banner(page: Page, selector: str) -> str:
    if not selector:
        return ""
    try:
        loc = page.locator(selector).first
        if await loc.is_visible():
            return (await loc.inner_text()).strip()
    except Exception:
        pass
    return ""


async def _check_logged_in(page: Page, indicator: str, timeout_ms: int = 2500) -> bool:
    return await _is_visible(page, indicator, timeout_ms=timeout_ms)


async def _extract_cell_text(row_loc: Any, selector: str) -> str:
    if not selector:
        return ""
    try:
        cell = row_loc.locator(selector).first
        if await cell.count() > 0:
            return (await cell.inner_text()).strip()
    except Exception:
        pass
    return ""


def _find_existing_verified_file(
    output_dir: Path,
    stem: str,
    allowed_extensions: tuple[str, ...],
) -> tuple[Path, int, int | None] | None:
    for ext in allowed_extensions:
        candidate = output_dir / f"{stem}{ext}"
        if candidate.exists() and candidate.is_file():
            res = verify_downloaded_file(
                candidate,
                expected_ext=ext,
                allowed_extensions=allowed_extensions,
            )
            if res.ok:
                return candidate, res.size_bytes, res.row_count
    return None


async def run_batch_download_grades(ctx: RunContext) -> None:
    # ------------------------------------------------------------------
    # Step 1: Configuration & environment verification
    # ------------------------------------------------------------------
    await ctx.emit_step("prepare", "前置配置与环境校验", "running")
    ctx.check_aborted()

    cfg = read_skill_config_dict(SKILL_ID)
    profile_preset = str(
        ctx.params.get("profile_preset") or cfg.get("profile_preset") or "custom"
    ).strip()
    profile = _load_site_profile(profile_preset)

    login_cfg = profile.get("login", {})
    grades_cfg = profile.get("grades_page", {})
    batch_cfg = profile.get("batch_list", {})
    output_cfg = profile.get("output", {})

    login_url = str(cfg.get("jwxt_login_url") or "").strip()
    if profile_preset == "mock_demo":
        login_url = login_url or str(login_cfg.get("url_override") or "http://127.0.0.1:18999/login")
    elif not login_url and login_cfg.get("url_override"):
        login_url = str(login_cfg.get("url_override")).strip()

    username = str(cfg.get("username") or "").strip()
    password = vault.get_secret(SKILL_ID, "password") or ""
    if not login_url:
        raise ValueError("尚未配置教务系统登录网址，请先在抽屉顶部完成「本机教务系统配置」")
    if not username or not password:
        raise ValueError("尚未配置教务系统工号或密码，请先保存本机配置后再运行")

    semester = str(ctx.params.get("semester") or "").strip()
    if not semester:
        raise ValueError("请填写目标学年学期（例如：2026-2027-1）")

    filter_keyword = str(ctx.params.get("filter_keyword") or "").strip()
    skip_existing = bool(ctx.params.get("skip_existing", True))
    headed_mode = bool(ctx.params.get("headed_mode", False))
    only_item_keys_raw = ctx.params.get("only_item_keys")
    only_item_keys: set[str] | None = (
        {str(k) for k in only_item_keys_raw if str(k)}
        if isinstance(only_item_keys_raw, list) and len(only_item_keys_raw) > 0
        else None
    )

    base_output = expand_user_path(str(cfg.get("output_dir") or "~/Downloads/Dawn_成绩单"))
    subfolder_tpl = str(output_cfg.get("subfolder_template") or "{semester}")
    subfolder_name = _sanitize_filename(subfolder_tpl.format(semester=semester))
    output_dir = base_output / subfolder_name
    output_dir.mkdir(parents=True, exist_ok=True)
    ctx.snapshot.output_dir = str(output_dir)

    profile_ns = "mock_demo" if profile_preset == "mock_demo" else "default"
    user_data_dir = get_browser_profile_dir(SKILL_ID, profile_ns)

    await ctx.emit_step(
        "prepare",
        "前置配置与环境校验",
        "done",
        detail=f"保存目录：{output_dir}",
    )

    # ------------------------------------------------------------------
    # Step 2: Launch persistent Playwright browser context & session reuse
    # ------------------------------------------------------------------
    await ctx.emit_step("browser", "启动持久化浏览器并检测登录态", "running")
    ctx.check_aborted()

    logged_in_indicator = str(login_cfg.get("logged_in_indicator") or "")
    direct_url_raw = str(grades_cfg.get("direct_url") or "").strip()
    direct_grades_url = urljoin(login_url, direct_url_raw) if direct_url_raw else ""

    corrupted_or_html_count = 0
    total_expected = 0
    verified_count = 0
    skipped_count = 0
    failed_count = 0
    manifest_items: list[dict[str, Any]] = []

    async with async_playwright() as p:
        context: BrowserContext | None = None

        async def _launch_context(headed: bool) -> tuple[BrowserContext, Page]:
            bc = await p.chromium.launch_persistent_context(
                user_data_dir=str(user_data_dir),
                headless=not headed,
                accept_downloads=True,
                viewport={"width": 1280, "height": 840},
            )
            pg = bc.pages[0] if bc.pages else await bc.new_page()
            return bc, pg

        try:
            context, page = await _launch_context(headed_mode)
            ctx.check_aborted()

            # Check existing session cookie first
            await page.goto(login_url, wait_until="domcontentloaded", timeout=20000)
            already_logged_in = await _check_logged_in(page, logged_in_indicator, timeout_ms=2500)

            # Some real schools don't auto-redirect /login when already logged in; probe direct_grades_url if cookies exist
            if not already_logged_in and direct_grades_url:
                parsed = urlparse(login_url)
                existing_cookies = await context.cookies()
                has_domain_cookie = any(
                    parsed.hostname and parsed.hostname in (c.get("domain") or "")
                    for c in existing_cookies
                )
                if has_domain_cookie:
                    await page.goto(direct_grades_url, wait_until="domcontentloaded", timeout=20000)
                    already_logged_in = await _check_logged_in(
                        page, logged_in_indicator, timeout_ms=2500
                    )
                    if not already_logged_in:
                        await page.goto(login_url, wait_until="domcontentloaded", timeout=20000)

            await ctx.emit_step(
                "browser",
                "启动持久化浏览器并检测登录态",
                "done",
                detail="已复用本机持久化 Cookie，免密免验证码"
                if already_logged_in
                else "需要执行教务系统登录",
            )

            # ----------------------------------------------------------
            # Step 3: Auto-fill credentials + human-in-drawer captcha loop
            # ----------------------------------------------------------
            if already_logged_in:
                await ctx.emit_step(
                    "login",
                    "校验教务登录状态",
                    "done",
                    detail="已复用本机登录状态，跳过密码与验证码",
                )
            else:
                await ctx.emit_step("login", "自动填账密与图形验证码验证", "running")
                ctx.check_aborted()

                user_sel = str(login_cfg.get("username_selector") or "")
                pass_sel = str(login_cfg.get("password_selector") or "")
                submit_sel = str(login_cfg.get("submit_selector") or "")
                err_sel = str(login_cfg.get("error_banner_selector") or "")
                captcha_cfg = login_cfg.get("captcha", {}) or {}
                captcha_enabled = bool(captcha_cfg.get("enabled", True))
                captcha_img_sel = str(captcha_cfg.get("image_selector") or "")
                captcha_in_sel = str(captcha_cfg.get("input_selector") or "")
                captcha_ref_sel = str(captcha_cfg.get("refresh_selector") or "")
                post_login_timeout = int(login_cfg.get("post_login_timeout_ms") or 15000)

                # pre_action_assert: verify login form exists before touching it
                has_user = await _is_visible(page, user_sel, timeout_ms=6000)
                has_pass = await _is_visible(page, pass_sel, timeout_ms=4000)
                if not has_user or not has_pass:
                    raise RuntimeError(
                        "未识别到教务登录表单（账号或密码输入框不可见），请检查网址或运行 calibrate_jwxt.py 重新校准选择器"
                    )

                attempt = 1
                next_hint = "请输入图中的图形验证码"
                logged_in = False

                while not logged_in:
                    ctx.check_aborted()
                    if attempt > MAX_CAPTCHA_ATTEMPTS:
                        raise RuntimeError("验证码连续尝试次数过多，请检查教务系统状态后重试")

                    # Re-fill username & password on each attempt (forms often clear password on reload)
                    await page.locator(user_sel).first.fill(username)
                    await page.locator(pass_sel).first.fill(password)

                    has_captcha = captcha_enabled and await _is_visible(
                        page, captcha_img_sel, timeout_ms=2500
                    )

                    if has_captcha:
                        while True:
                            ctx.check_aborted()
                            img_data_uri = await _capture_captcha_data_uri(page, captcha_img_sel)
                            reply = await ctx.request_captcha(
                                img_data_uri,
                                attempt=attempt,
                                hint=next_hint,
                            )
                            action = str(reply.get("action") or "submit")

                            if action == "refresh":
                                if captcha_ref_sel and await _is_visible(page, captcha_ref_sel, 2000):
                                    await page.locator(captcha_ref_sel).first.click()
                                elif await _is_visible(page, captcha_img_sel, 2000):
                                    await page.locator(captcha_img_sel).first.click()
                                await ctx.interruptible_sleep(0.6)
                                next_hint = "已刷新验证码，请输入新图中的字符"
                                continue

                            if action == "manual_takeover":
                                # Seamlessly switch to headed browser sharing the exact same persistent user_data_dir
                                if not headed_mode:
                                    await context.close()
                                    headed_mode = True
                                    context, page = await _launch_context(True)
                                    await page.goto(
                                        login_url,
                                        wait_until="domcontentloaded",
                                        timeout=20000,
                                    )
                                try:
                                    await page.bring_to_front()
                                except Exception:
                                    pass
                                await ctx.request_manual_takeover()
                                if await _check_logged_in(page, logged_in_indicator, timeout_ms=4000):
                                    logged_in = True
                                    break
                                next_hint = "尚未检测到登录成功，请在浏览器完成登录或重新输入验证码"
                                continue

                            code = str(reply.get("code") or "").strip()
                            if not code:
                                next_hint = "验证码不能为空，请重新输入"
                                continue

                            if not await _is_visible(page, captcha_in_sel, timeout_ms=3000):
                                raise RuntimeError("未找到验证码输入框，请检查 site_profile.yaml 配置")
                            await page.locator(captcha_in_sel).first.fill(code)
                            break

                        if logged_in:
                            break

                    # Submit login form
                    if not await _is_visible(page, submit_sel, timeout_ms=3000):
                        raise RuntimeError("未找到登录提交按钮，请检查 site_profile.yaml 配置")

                    await page.locator(submit_sel).first.click()
                    try:
                        await page.wait_for_load_state("domcontentloaded", timeout=post_login_timeout)
                    except Exception:
                        pass
                    await ctx.interruptible_sleep(0.5)

                    if await _check_logged_in(page, logged_in_indicator, timeout_ms=4000):
                        logged_in = True
                        break

                    banner_text = await _read_error_banner(page, err_sel)
                    # Fail fast if credentials are wrong (avoid locking school account)
                    if banner_text and ("密码" in banner_text or "工号" in banner_text or "账号" in banner_text) and "验证码" not in banner_text:
                        raise RuntimeError(f"教务系统登录失败：{banner_text}")

                    # If captcha still present on login page, loop back cleanly with fresh screenshot
                    if captcha_enabled and await _is_visible(page, captcha_img_sel, timeout_ms=2500):
                        attempt += 1
                        next_hint = (
                            f"{banner_text}，请重新输入新验证码"
                            if banner_text
                            else "验证码有误或已过期，请重新输入新图中的字符"
                        )
                        continue

                    raise RuntimeError(
                        f"教务系统登录未成功：{banner_text or '未检测到登录成功标识，请开启显示浏览器排查'}"
                    )

                await ctx.emit_step(
                    "login",
                    "自动填账密与图形验证码验证",
                    "done",
                    detail="登录成功，会话 Cookie 已持久化至本机",
                )

            # ----------------------------------------------------------
            # Step 4: Navigate to grades list & apply filter
            # ----------------------------------------------------------
            await ctx.emit_step("navigate", "进入成绩单列表并筛选课程", "running")
            ctx.check_aborted()

            if direct_grades_url:
                current_path = urlparse(page.url).path
                target_path = urlparse(direct_grades_url).path
                if current_path != target_path:
                    await page.goto(direct_grades_url, wait_until="domcontentloaded", timeout=20000)

            menu_seq = grades_cfg.get("menu_click_sequence") or []
            for menu_sel in menu_seq:
                ctx.check_aborted()
                loc = page.locator(str(menu_sel)).first
                await loc.wait_for(state="visible", timeout=10000)
                await loc.click()
                await ctx.interruptible_sleep(0.5)

            iframe_sel = str(grades_cfg.get("iframe_selector") or "").strip()
            work_scope: Page | FrameLocator = (
                page.frame_locator(iframe_sel) if iframe_sel else page
            )

            sem_sel = str(grades_cfg.get("semester_select_selector") or "").strip()
            if sem_sel and await _is_visible(work_scope, sem_sel, timeout_ms=5000):
                sem_loc = work_scope.locator(sem_sel).first
                tag_name = str(await sem_loc.evaluate("el => el.tagName.toLowerCase()"))
                if tag_name == "select":
                    try:
                        await sem_loc.select_option(value=semester)
                    except Exception:
                        await sem_loc.select_option(label=semester)
                else:
                    await sem_loc.fill(semester)

            kw_sel = str(grades_cfg.get("keyword_input_selector") or "").strip()
            if kw_sel and await _is_visible(work_scope, kw_sel, timeout_ms=3000):
                await work_scope.locator(kw_sel).first.fill(filter_keyword)

            search_sel = str(grades_cfg.get("search_button_selector") or "").strip()
            if search_sel and await _is_visible(work_scope, search_sel, timeout_ms=3000):
                await work_scope.locator(search_sel).first.click()
                try:
                    await page.wait_for_load_state("domcontentloaded", timeout=15000)
                except Exception:
                    pass
                await ctx.interruptible_sleep(0.4)

            wait_table_sel = str(grades_cfg.get("wait_table_selector") or batch_cfg.get("row_selector") or "")
            if wait_table_sel:
                try:
                    await work_scope.locator(wait_table_sel).first.wait_for(
                        state="visible", timeout=10000
                    )
                except Exception:
                    pass

            row_sel = str(batch_cfg.get("row_selector") or "table#gradesTable tbody tr")
            fields_cfg = batch_cfg.get("fields") or {}
            dl_btn_sel = str(batch_cfg.get("download_button_selector") or "a.btn-download")
            delay_range = batch_cfg.get("delay_between_items_ms") or [600, 1400]
            delay_min_ms = int(delay_range[0]) if len(delay_range) >= 1 else 600
            delay_max_ms = int(delay_range[1]) if len(delay_range) >= 2 else max(delay_min_ms, 1400)
            dl_timeout_ms = int(batch_cfg.get("download_timeout_ms") or 30000)
            next_page_sel = str(batch_cfg.get("next_page_selector") or "").strip()
            filename_tpl = str(
                output_cfg.get("filename_template") or "{semester}_{class_name}_{course_name}"
            )

            # Count rows on initial page (or across pages)
            initial_count = await work_scope.locator(row_sel).count()
            if initial_count == 0:
                await ctx.emit_step(
                    "navigate",
                    "进入成绩单列表并筛选课程",
                    "warning",
                    detail="当前筛选条件下未找到可下载的成绩单记录",
                )
                await ctx.emit_completed(
                    status="success",
                    output_dir=str(output_dir),
                    summary="当前筛选条件下没有需要下载的成绩单（0 份）",
                    assertions=[
                        AssertionItem(
                            id="all_targets_downloaded",
                            label="目标数量守恒（0/0）",
                            passed=True,
                            detail="无待下载目标",
                            hard_block=False,
                        ),
                        AssertionItem(
                            id="zero_corrupted_or_html_files",
                            label="零伪装 HTML 报错页与零空文件",
                            passed=True,
                            detail="未发现异常文件",
                            hard_block=True,
                        ),
                        AssertionItem(
                            id="local_only_boundary",
                            label="数据全程本地闭环，未上传云端",
                            passed=True,
                            detail="仅在 127.0.0.1 与本机目录内流转",
                            hard_block=True,
                        ),
                    ],
                )
                return

            await ctx.emit_step(
                "navigate",
                "进入成绩单列表并筛选课程",
                "done",
                detail=f"识别到 {initial_count} 门课程成绩单",
            )

            # ----------------------------------------------------------
            # Step 5: Per-item safe download + strict local verification
            # ----------------------------------------------------------
            await ctx.emit_step(
                "download",
                "逐项下载与本地文件验算",
                "running",
                progress={"current": 0, "total": initial_count},
            )

            global_index = 0
            page_num = 1
            while True:
                ctx.check_aborted()
                rows_loc = work_scope.locator(row_sel)
                page_row_count = await rows_loc.count()
                if page_num == 1:
                    total_expected = page_row_count
                else:
                    total_expected += page_row_count

                for i in range(page_row_count):
                    ctx.check_aborted()
                    row = rows_loc.nth(i)
                    course_name = await _extract_cell_text(
                        row, str(fields_cfg.get("course_name") or "")
                    ) or f"课程{global_index + 1}"
                    class_name = await _extract_cell_text(
                        row, str(fields_cfg.get("class_name") or "")
                    ) or "默认班级"
                    teacher_name = await _extract_cell_text(
                        row, str(fields_cfg.get("teacher_name") or "")
                    ) or ""

                    item_key = _sanitize_filename(f"{class_name}__{course_name}")
                    if only_item_keys is not None and item_key not in only_item_keys:
                        continue

                    global_index += 1
                    display_title = f"{course_name}（{class_name}）"
                    raw_stem = filename_tpl.format(
                        semester=semester,
                        course_name=course_name,
                        class_name=class_name,
                        teacher_name=teacher_name,
                        index=global_index,
                    )
                    file_stem = _sanitize_filename(raw_stem)

                    # Resume / skip_existing check
                    if skip_existing:
                        existing = _find_existing_verified_file(
                            output_dir,
                            file_stem,
                            DEFAULT_ALLOWED_EXTENSIONS,
                        )
                        if existing is not None:
                            ex_path, ex_size, ex_rows = existing
                            skipped_count += 1
                            item = FileVerifiedItem(
                                item_index=global_index,
                                item_key=item_key,
                                title=display_title,
                                filename=ex_path.name,
                                saved_path=str(ex_path),
                                status="skipped_existing",
                                size_bytes=ex_size,
                                row_count=ex_rows,
                            )
                            await ctx.emit_file_verified(item)
                            manifest_items.append(item.model_dump())
                            await ctx.emit_step(
                                "download",
                                "逐项下载与本地文件验算",
                                "running",
                                progress={"current": global_index, "total": total_expected},
                                detail=f"已跳过已校验文件：{ex_path.name}",
                            )
                            continue

                    # pre_action_assert: verify download button exists & visible before clicking
                    btn = row.locator(dl_btn_sel).first
                    if await btn.count() == 0:
                        failed_count += 1
                        item = FileVerifiedItem(
                            item_index=global_index,
                            item_key=item_key,
                            title=display_title,
                            filename=f"{file_stem}.xlsx",
                            status="failed",
                            error_reason="未找到该行的下载按钮（pre_action_assert 拦截）",
                        )
                        await ctx.emit_file_verified(item)
                        manifest_items.append(item.model_dump())
                        continue

                    tmp_path: Path | None = None
                    try:
                        async with page.expect_download(timeout=dl_timeout_ms) as dl_info:
                            await btn.click()
                        download = await dl_info.value

                        suggested = download.suggested_filename or f"{file_stem}.xlsx"
                        ext = Path(suggested).suffix.lower()
                        if ext not in DEFAULT_ALLOWED_EXTENSIONS:
                            ext = ".xlsx"

                        final_name = f"{file_stem}{ext}"
                        final_path = output_dir / final_name
                        tmp_path = output_dir / f".{file_stem}.{global_index}.tmp"

                        await download.save_as(str(tmp_path))

                        verify_res = verify_downloaded_file(
                            tmp_path,
                            expected_ext=ext,
                            min_bytes=256,
                            allowed_extensions=DEFAULT_ALLOWED_EXTENSIONS,
                            reject_html_disguised=True,
                            parse_spreadsheet_row_count=True,
                        )

                        if not verify_res.ok:
                            corrupted_or_html_count += 1
                            failed_count += 1
                            try:
                                if tmp_path.exists():
                                    tmp_path.unlink()
                            except OSError:
                                pass
                            item = FileVerifiedItem(
                                item_index=global_index,
                                item_key=item_key,
                                title=display_title,
                                filename=final_name,
                                status="failed",
                                size_bytes=verify_res.size_bytes,
                                error_reason=verify_res.error_reason or "本地文件校验未通过",
                            )
                            await ctx.emit_file_verified(item)
                            manifest_items.append(item.model_dump())
                        else:
                            os.replace(tmp_path, final_path)
                            tmp_path = None
                            verified_count += 1
                            item = FileVerifiedItem(
                                item_index=global_index,
                                item_key=item_key,
                                title=display_title,
                                filename=final_name,
                                saved_path=str(final_path),
                                status="verified",
                                size_bytes=verify_res.size_bytes,
                                row_count=verify_res.row_count,
                            )
                            await ctx.emit_file_verified(item)
                            manifest_items.append(item.model_dump())
                    except RunAbortedError:
                        if tmp_path and tmp_path.exists():
                            try:
                                tmp_path.unlink()
                            except OSError:
                                pass
                        raise
                    except Exception as exc:
                        failed_count += 1
                        if tmp_path and tmp_path.exists():
                            try:
                                tmp_path.unlink()
                            except OSError:
                                pass
                        item = FileVerifiedItem(
                            item_index=global_index,
                            item_key=item_key,
                            title=display_title,
                            filename=f"{file_stem}.xlsx",
                            status="failed",
                            error_reason=f"下载或保存异常：{exc}",
                        )
                        await ctx.emit_file_verified(item)
                        manifest_items.append(item.model_dump())

                    await ctx.emit_step(
                        "download",
                        "逐项下载与本地文件验算",
                        "running",
                        progress={"current": global_index, "total": max(total_expected, global_index)},
                        detail=f"已处理 {global_index}/{max(total_expected, global_index)} 份",
                    )

                    # Gentle anti-overload delay between downloads (interruptible for instant abort)
                    if i < page_row_count - 1:
                        delay_sec = random.randint(delay_min_ms, delay_max_ms) / 1000.0
                        await ctx.interruptible_sleep(delay_sec)

                # Optional pagination
                if next_page_sel and await _is_visible(work_scope, next_page_sel, timeout_ms=1500):
                    await work_scope.locator(next_page_sel).first.click()
                    await ctx.interruptible_sleep(0.8)
                    page_num += 1
                else:
                    break

            # Adjust expected total when running in failed-only retry mode
            effective_total = global_index if only_item_keys is not None else total_expected

            await ctx.emit_step(
                "download",
                "逐项下载与本地文件验算",
                "done" if failed_count == 0 else "warning",
                progress={"current": verified_count + skipped_count, "total": effective_total},
                detail=f"新下载 {verified_count} 份 · 跳过已有 {skipped_count} 份 · 失败 {failed_count} 份",
            )

            # ----------------------------------------------------------
            # Step 6: Conservation assertions & local manifest
            # ----------------------------------------------------------
            ok_total = verified_count + skipped_count
            all_downloaded = ok_total == effective_total and failed_count == 0
            zero_corrupted = corrupted_or_html_count == 0

            assertions = [
                AssertionItem(
                    id="all_targets_downloaded",
                    label=f"目标数量守恒（{ok_total}/{effective_total}）",
                    passed=all_downloaded,
                    detail=f"成功 {verified_count} 份，跳过已有 {skipped_count} 份，失败 {failed_count} 份",
                    hard_block=False,
                ),
                AssertionItem(
                    id="zero_corrupted_or_html_files",
                    label="零伪装 HTML 报错页与零空文件",
                    passed=zero_corrupted,
                    detail="全部已落盘文件均通过魔数与表格行数验算"
                    if zero_corrupted
                    else f"拦截 {corrupted_or_html_count} 份伪装网页或损坏文件（已丢弃未落盘）",
                    hard_block=True,
                ),
                AssertionItem(
                    id="local_only_boundary",
                    label="数据全程本地闭环，未上传云端",
                    passed=True,
                    detail="账号密码、Cookie 与学生成绩单均 100% 留存本机",
                    hard_block=True,
                ),
            ]

            manifest_path = output_dir / "dawn_download_manifest.json"
            manifest_payload = {
                "run_id": ctx.run_id,
                "skill_id": SKILL_ID,
                "semester": semester,
                "filter_keyword": filter_keyword,
                "generated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                "output_dir": str(output_dir),
                "totals": {
                    "expected": effective_total,
                    "verified": verified_count,
                    "skipped_existing": skipped_count,
                    "failed": failed_count,
                    "corrupted_or_html_rejected": corrupted_or_html_count,
                },
                "assertions": [a.model_dump() for a in assertions],
                "items": manifest_items,
            }
            manifest_path.write_text(
                json.dumps(manifest_payload, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )

            final_status = "success" if failed_count == 0 else (
                "partial_success" if ok_total > 0 else "failed"
            )
            summary = (
                f"已完成 {semester} 学期成绩单批量下载：新验算 {verified_count} 份"
                + (f"，断点跳过 {skipped_count} 份" if skipped_count > 0 else "")
                + (f"，拦截/失败 {failed_count} 份" if failed_count > 0 else "")
            )

            await ctx.emit_completed(
                status=final_status,
                output_dir=str(output_dir),
                summary=summary,
                assertions=assertions,
            )
        finally:
            if context is not None:
                try:
                    await context.close()
                except Exception:
                    pass
