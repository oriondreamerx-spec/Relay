"""L2 Deterministic Browser DOM Automation Capability Layer (Playwright persistent context)."""

from __future__ import annotations

import asyncio
import base64
import os
import tempfile
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator, Awaitable, Callable, Sequence

from playwright.async_api import BrowserContext, Page, Playwright, async_playwright

from app.capabilities.l1_files import (
    DEFAULT_ALLOWED_EXTENSIONS,
    VerificationResult,
    verify_downloaded_file,
)
from app.config import get_browser_profile_dir


class PreActionAssertError(RuntimeError):
    """Raised when a page fails pre_action_assert checks before acting."""


class ReadbackMismatchError(RuntimeError):
    """Raised when fill_and_readback detects a discrepancy between written and read values."""


class BrowserSession:
    """Wrapper around Playwright persistent BrowserContext with zero-gamble helpers."""

    def __init__(
        self,
        *,
        profile_dir: Path,
        headed: bool = False,
        ui_bridge: Any = None,
        check_aborted: Callable[[], None] | None = None,
        run_ctx: Any = None,
    ) -> None:
        self.profile_dir = profile_dir
        self._run_ctx = run_ctx
        self.headed = True if (run_ctx is not None and getattr(run_ctx, "force_headed", False)) else headed
        self._ui = ui_bridge
        self._check_aborted = check_aborted or (lambda: None)
        self._pw: Playwright | None = None
        self.context: BrowserContext | None = None
        self.page: Page | None = None
        self._preview_task: asyncio.Task[None] | None = None

    async def _preview_loop(self) -> None:
        """Periodically capture a lightweight JPEG frame of the active browser page for live monitoring."""
        while True:
            try:
                await asyncio.sleep(1.8)
                run_ctx = self._run_ctx
                if run_ctx is None or not getattr(run_ctx, "live_watch_enabled", False):
                    continue
                if getattr(run_ctx, "abort_event", None) and run_ctx.abort_event.is_set():
                    break
                page = self.page
                if page is None or page.is_closed():
                    continue
                raw = await page.screenshot(type="jpeg", quality=55, timeout=2500)
                b64 = base64.b64encode(raw).decode("ascii")
                url = page.url or ""
                try:
                    title = await page.title()
                except Exception:
                    title = ""
                await run_ctx.emit_live_preview(b64, url=url, title=title)
            except asyncio.CancelledError:
                break
            except Exception:
                # Ignore transient errors during page navigation or modal transitions
                continue

    def _start_preview_loop(self) -> None:
        if self._run_ctx is None:
            return
        if self._preview_task is not None and not self._preview_task.done():
            return
        self._preview_task = asyncio.create_task(self._preview_loop())

    async def _stop_preview_loop(self) -> None:
        if self._preview_task is not None:
            self._preview_task.cancel()
            try:
                await self._preview_task
            except BaseException:
                pass
            self._preview_task = None

    async def start(self) -> Page:
        self._pw = await async_playwright().start()
        self.context = await self._pw.chromium.launch_persistent_context(
            user_data_dir=str(self.profile_dir),
            headless=not self.headed,
            accept_downloads=True,
            viewport={"width": 1280, "height": 840},
        )
        self.page = self.context.pages[0] if self.context.pages else await self.context.new_page()
        self._start_preview_loop()
        return self.page

    async def close(self) -> None:
        await self._stop_preview_loop()
        if self.context is not None:
            try:
                await self.context.close()
            except Exception:
                pass
            self.context = None
            self.page = None
        if self._pw is not None:
            try:
                await self._pw.stop()
            except Exception:
                pass
            self._pw = None

    async def reopen_headed(self, target_url: str | None = None) -> Page:
        """Close headless context and reopen the SAME persistent user_data_dir in visible headed mode."""
        current_url = target_url or (self.page.url if self.page else None)
        if self.context is not None:
            await self.context.close()
            self.context = None
            self.page = None
        assert self._pw is not None
        self.headed = True
        self.context = await self._pw.chromium.launch_persistent_context(
            user_data_dir=str(self.profile_dir),
            headless=False,
            accept_downloads=True,
            viewport={"width": 1280, "height": 840},
        )
        self.page = self.context.pages[0] if self.context.pages else await self.context.new_page()
        if current_url and current_url.startswith("http"):
            await self.page.goto(current_url, wait_until="domcontentloaded")
        return self.page

    async def pre_action_assert(
        self,
        page: Page,
        *,
        url_contains: str | None = None,
        visible_selectors: Sequence[str] | None = None,
        timeout_ms: int = 5000,
    ) -> None:
        self._check_aborted()
        if url_contains and url_contains not in page.url:
            raise PreActionAssertError(
                f"前置断言失败：当前页面 URL ({page.url}) 不包含预期片段 '{url_contains}'"
            )
        for sel in visible_selectors or ():
            loc = page.locator(sel).first
            try:
                await loc.wait_for(state="visible", timeout=timeout_ms)
            except Exception as exc:
                raise PreActionAssertError(
                    f"前置断言失败：目标控件 '{sel}' 未在 {timeout_ms}ms 内可见"
                ) from exc

    async def fill_and_readback(
        self,
        page: Page,
        selector_to_value: dict[str, str],
    ) -> dict[str, str]:
        self._check_aborted()
        verified: dict[str, str] = {}
        for selector, expected in selector_to_value.items():
            loc = page.locator(selector).first
            await loc.wait_for(state="visible", timeout=8000)
            await loc.fill(expected)
            actual = await loc.input_value()
            if actual != expected:
                raise ReadbackMismatchError(
                    f"字段 '{selector}' 写入回读不一致：期望 '{expected}'，实际 '{actual}'"
                )
            verified[selector] = actual
        return verified

    async def download_and_verify(
        self,
        page: Page,
        trigger_coro: Callable[[], Awaitable[Any]],
        dest_dir: str | Path,
        filename: str,
        *,
        allowed_extensions: Sequence[str] = DEFAULT_ALLOWED_EXTENSIONS,
        min_bytes: int = 256,
        reject_html: bool = True,
        timeout_ms: int = 30000,
    ) -> tuple[Path | None, VerificationResult]:
        self._check_aborted()
        target_dir = Path(dest_dir).expanduser().resolve()
        target_dir.mkdir(parents=True, exist_ok=True)
        final_path = target_dir / filename

        async with page.expect_download(timeout=timeout_ms) as dl_info:
            await trigger_coro()
        download = await dl_info.value

        fd, tmp_name = tempfile.mkstemp(prefix=".dl.", suffix=".tmp", dir=str(target_dir))
        os.close(fd)
        tmp_path = Path(tmp_name)
        try:
            await download.save_as(str(tmp_path))
            expected_ext = Path(filename).suffix.lower() or Path(download.suggested_filename).suffix.lower()
            ver = verify_downloaded_file(
                tmp_path,
                expected_ext=expected_ext,
                min_bytes=min_bytes,
                allowed_extensions=allowed_extensions,
                reject_html=reject_html,
            )
            if not ver.ok:
                tmp_path.unlink(missing_ok=True)
                return None, ver
            os.replace(tmp_path, final_path)
            return final_path, ver
        except Exception:
            tmp_path.unlink(missing_ok=True)
            raise

    async def handle_captcha_or_takeover(
        self,
        page: Page,
        *,
        image_selector: str,
        input_selector: str,
        submit_selector: str,
        logged_in_selector: str,
        refresh_selector: str | None = None,
        error_selector: str | None = None,
        max_attempts: int = 5,
    ) -> Page:
        self._check_aborted()
        # Already authenticated via persistent Cookie? Skip immediately!
        if await self._is_visible(page, logged_in_selector, timeout_ms=1200):
            return page

        if self._ui is None:
            raise RuntimeError("当前执行上下文未绑定 UI 桥接，无法请求图形验证码")

        attempt = 1
        hint = "请输入图中的图形验证码"
        while attempt <= max_attempts:
            self._check_aborted()
            img_loc = page.locator(image_selector).first
            await img_loc.wait_for(state="visible", timeout=8000)
            png_bytes = await img_loc.screenshot()
            b64 = base64.b64encode(png_bytes).decode("ascii")

            reply = await self._ui.request_captcha(b64, attempt=attempt, hint=hint)
            action = str(reply.get("action", "submit"))

            if action == "refresh":
                if refresh_selector and await self._is_visible(page, refresh_selector, timeout_ms=1500):
                    await page.locator(refresh_selector).first.click()
                else:
                    await img_loc.click()
                await page.wait_for_timeout(450)
                hint = "已刷新验证码，请输入新字符"
                continue

            if action == "manual_takeover":
                page = await self.reopen_headed(page.url)
                await self._ui.request_manual_takeover(
                    "已在桌面打开可见浏览器窗口，请完成登录后点击「我已完成登录」继续执行"
                )
                if await self._is_visible(page, logged_in_selector, timeout_ms=5000):
                    return page
                raise RuntimeError("手动接管后仍未检测到已登录态，请重试")

            code = str(reply.get("code", "")).strip()
            await page.locator(input_selector).first.fill(code)
            await page.locator(submit_selector).first.click()
            await page.wait_for_timeout(700)

            if await self._is_visible(page, logged_in_selector, timeout_ms=3500):
                return page

            attempt += 1
            err_msg = ""
            if error_selector and await self._is_visible(page, error_selector, timeout_ms=800):
                err_msg = (await page.locator(error_selector).first.inner_text()).strip()
            hint = f"{err_msg or '验证码校验未通过'}，请重新输入（第 {attempt} 次）"

        raise RuntimeError(f"图形验证码连续尝试 {max_attempts} 次未通过，已停止保护账号安全")

    async def inspect_page(
        self,
        page: Page,
        *,
        max_elements: int = 50,
        include_text: bool = True,
        frame_selector: str | None = None,
    ) -> dict[str, Any]:
        """Return a compact, selector-friendly snapshot of the current page or iframe."""
        self._check_aborted()
        target: Any = page
        if frame_selector:
            frame_el = await page.locator(frame_selector).first.element_handle(timeout=5000)
            frame_obj = await frame_el.content_frame() if frame_el else None
            if frame_obj is None:
                raise RuntimeError(f"未找到匹配的 iframe：{frame_selector}")
            target = frame_obj

        safe_max = max(5, min(int(max_elements), 100))
        js = """
        (opts) => {
          const isVisible = (el) => {
            if (!el) return false;
            const style = window.getComputedStyle(el);
            if (!style || style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity || '1') === 0) {
              return false;
            }
            const rect = el.getBoundingClientRect();
            return rect.width > 1 && rect.height > 1;
          };
          const cssEscape = (s) => String(s).replace(/([#.;:?+*~'^$\\[\\]()=>|/@])/g, '\\\\$1');
          const suggestSelector = (el) => {
            const tag = el.tagName.toLowerCase();
            if (el.id) return '#' + cssEscape(el.id);
            const name = el.getAttribute('name');
            if (name) return `${tag}[name="${name.replace(/"/g, '\\\\"')}"]`;
            const testId = el.getAttribute('data-testid');
            if (testId) return `[data-testid="${testId.replace(/"/g, '\\\\"')}"]`;
            const aria = el.getAttribute('aria-label');
            if (aria) return `${tag}[aria-label="${aria.replace(/"/g, '\\\\"')}"]`;
            const placeholder = el.getAttribute('placeholder');
            if (placeholder) return `${tag}[placeholder="${placeholder.replace(/"/g, '\\\\"')}"]`;
            const href = tag === 'a' ? el.getAttribute('href') : null;
            if (href && href.length < 80 && !href.startsWith('javascript:')) {
              return `a[href="${href.replace(/"/g, '\\\\"')}"]`;
            }
            const txt = (el.innerText || el.value || '').trim().replace(/\\s+/g, ' ');
            if (txt && txt.length <= 28 && ['button', 'a'].includes(tag)) {
              return `${tag}:has-text("${txt.replace(/"/g, '\\\\"')}")`;
            }
            if (el.classList && el.classList.length > 0) {
              return `${tag}.${cssEscape(el.classList[0])}`;
            }
            return tag;
          };

          const selectorQuery = 'a, button, input, select, textarea, [role="button"], img';
          const nodes = Array.from(document.querySelectorAll(selectorQuery));
          const elements = [];
          for (const el of nodes) {
            if (elements.length >= opts.maxElements) break;
            if (!isVisible(el)) continue;
            const tag = el.tagName.toLowerCase();
            if (tag === 'img') {
              const meta = `${el.id || ''} ${el.alt || ''} ${el.src || ''} ${el.className || ''}`.toLowerCase();
              if (!/(captcha|verify|code|vcode|yzm|校验|验证)/.test(meta)) continue;
            }
            const inputType = tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : null;
            if (inputType === 'hidden') continue;
            const rawText = (el.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 60);
            const rawVal = (tag === 'input' || tag === 'textarea' || tag === 'select')
              ? (inputType === 'password' ? (el.value ? '***' : '') : String(el.value || '').slice(0, 60))
              : '';
            const item = {
              tag,
              selector: suggestSelector(el),
            };
            if (inputType) item.type = inputType;
            if (rawText) item.text = rawText;
            if (el.getAttribute('placeholder')) item.placeholder = el.getAttribute('placeholder').slice(0, 50);
            if (el.getAttribute('aria-label')) item.aria_label = el.getAttribute('aria-label').slice(0, 50);
            if (el.getAttribute('alt')) item.alt = el.getAttribute('alt').slice(0, 50);
            if (rawVal) item.value = rawVal;
            elements.push(item);
          }

          const iframes = Array.from(document.querySelectorAll('iframe'))
            .filter(isVisible)
            .slice(0, 10)
            .map((f) => ({
              id: f.id || '',
              name: f.getAttribute('name') || '',
              src: (f.getAttribute('src') || '').slice(0, 120),
              selector: suggestSelector(f),
            }));

          const textExcerpt = opts.includeText
            ? ((document.body && document.body.innerText) || '').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, 2500)
            : '';

          return {
            url: window.location.href,
            title: document.title || '',
            text_excerpt: textExcerpt,
            interactive_elements: elements,
            iframes,
          };
        }
        """
        return await target.evaluate(js, {"maxElements": safe_max, "includeText": bool(include_text)})

    @staticmethod
    async def _is_visible(page: Page, selector: str, timeout_ms: int = 1200) -> bool:
        try:
            await page.locator(selector).first.wait_for(state="visible", timeout=timeout_ms)
            return True
        except Exception:
            return False


class L2BrowserCapability:
    """Facade attached to `ctx.l2`."""

    def __init__(
        self,
        *,
        ui_bridge: Any = None,
        check_aborted: Callable[[], None] | None = None,
        run_ctx: Any = None,
    ) -> None:
        self._ui = ui_bridge
        self._check_aborted = check_aborted
        self._run_ctx = run_ctx

    def create_session(
        self,
        profile_name: str = "default",
        *,
        headed: bool = False,
        profile_dir: Path | None = None,
    ) -> BrowserSession:
        target_dir = profile_dir if profile_dir is not None else get_browser_profile_dir(profile_name)
        return BrowserSession(
            profile_dir=target_dir,
            headed=headed,
            ui_bridge=self._ui,
            check_aborted=self._check_aborted,
            run_ctx=self._run_ctx,
        )

    @asynccontextmanager
    async def session(
        self,
        profile_name: str = "default",
        *,
        headed: bool = False,
        profile_dir: Path | None = None,
    ) -> AsyncIterator[BrowserSession]:
        sess = self.create_session(profile_name=profile_name, headed=headed, profile_dir=profile_dir)
        await sess.start()
        try:
            yield sess
        finally:
            await sess.close()
