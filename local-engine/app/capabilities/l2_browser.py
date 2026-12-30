"""L2 Browser Automation Capability Layer (Playwright persistent context + OAV Observe/Verify + Shared Vision)."""

from __future__ import annotations

import asyncio
import base64
import datetime
import inspect
import os
import tempfile
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, AsyncIterator, Awaitable, Callable, Sequence

from playwright.async_api import BrowserContext, Page, Playwright, async_playwright

from app.capabilities.l1_files import (
    DEFAULT_ALLOWED_EXTENSIONS,
    VerificationResult,
    verify_downloaded_file,
)
from app.capabilities.vision_brain import (
    AgentBrain,
    DiagnosisResult,
    VisionGrounderError,
    VisionLocateResult,
)
from app.config import get_browser_profile_dir


class PreActionAssertError(RuntimeError):
    """Raised when a page fails pre_action_assert checks before acting."""


class ReadbackMismatchError(RuntimeError):
    """Raised when fill_and_readback detects a discrepancy between written and read values."""


@dataclass
class PageObservation:
    """Structured snapshot captured before/after an action for OAV verification & AI diagnosis."""

    url: str = ""
    title: str = ""
    tabs: list[dict[str, Any]] = field(default_factory=list)
    dialogs: list[str] = field(default_factory=list)
    text_excerpt: str = ""
    metrics: dict[str, Any] = field(default_factory=dict)
    screenshot_b64: str | None = None
    captured_at: str = field(
        default_factory=lambda: datetime.datetime.now(datetime.timezone.utc).isoformat()
    )

    def to_dict(self, *, include_screenshot: bool = False) -> dict[str, Any]:
        data: dict[str, Any] = {
            "url": self.url,
            "title": self.title,
            "tabs": self.tabs,
            "dialogs": self.dialogs,
            "text_excerpt": self.text_excerpt,
            "metrics": self.metrics,
            "captured_at": self.captured_at,
        }
        if include_screenshot and self.screenshot_b64:
            data["screenshot_b64"] = self.screenshot_b64
        return data


@dataclass
class ActionStrategy:
    """One concrete action tactic tried inside `act_and_verify`."""

    name: str
    fn: Callable[[], Awaitable[Any]]


@dataclass
class AnomalyRule:
    """Declarative Symptom -> Diagnosis -> Action entry (zero-token fast path)."""

    name: str
    diagnosis: str
    handler: Callable[[Page, PageObservation], Awaitable[bool]]
    symptom_keywords: Sequence[str] = ()
    matcher: Callable[[PageObservation], bool] | None = None

    def matches(self, obs: PageObservation) -> bool:
        if self.matcher is not None:
            try:
                if self.matcher(obs):
                    return True
            except Exception:
                pass
        if self.symptom_keywords:
            haystack = " ".join([*obs.dialogs, obs.text_excerpt[:800]]).lower()
            return any(kw.lower() in haystack for kw in self.symptom_keywords if kw)
        return False


@dataclass
class ActionVerifyResult:
    """Outcome of an Observe -> Act -> Verify cycle (with optional AI recovery)."""

    ok: bool
    used_strategy: str
    before: PageObservation
    after: PageObservation
    attempts: list[dict[str, Any]] = field(default_factory=list)
    diagnosis: DiagnosisResult | None = None
    need_human: bool = False
    human_reason: str = ""
    error: str = ""


class BrowserSession:
    """Wrapper around Playwright persistent BrowserContext with zero-gamble OAV helpers."""

    def __init__(
        self,
        *,
        profile_dir: Path,
        headed: bool = False,
        ui_bridge: Any = None,
        check_aborted: Callable[[], None] | None = None,
        run_ctx: Any = None,
        brain: AgentBrain | None = None,
        memory: Any = None,
        trace: Any = None,
    ) -> None:
        self.profile_dir = profile_dir
        self._run_ctx = run_ctx
        self.headed = True if (run_ctx is not None and getattr(run_ctx, "force_headed", False)) else headed
        self._ui = ui_bridge
        self._check_aborted = check_aborted or (lambda: None)
        self._brain = brain
        self._memory = memory
        self._trace = trace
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

    async def _wait_if_paused(self) -> None:
        self._check_aborted()
        if self._run_ctx is not None and hasattr(self._run_ctx, "wait_if_paused"):
            await self._run_ctx.wait_if_paused()

    async def _interruptible_wait(self, seconds: float) -> None:
        if seconds <= 0:
            return
        if self._run_ctx is not None and hasattr(self._run_ctx, "interruptible_sleep"):
            await self._run_ctx.interruptible_sleep(seconds)
            return
        remaining = float(seconds)
        while remaining > 0:
            self._check_aborted()
            step = min(0.25, remaining)
            await asyncio.sleep(step)
            remaining -= step

    def _active_page(self, page: Page | None = None) -> Page:
        p = page or self.page
        if p is None or p.is_closed():
            if self.context and self.context.pages:
                for cand in self.context.pages:
                    if not cand.is_closed():
                        self.page = cand
                        return cand
            raise RuntimeError("当前浏览器会话没有可用的活动页面")
        return p

    async def observe(
        self,
        page: Page | None = None,
        *,
        include_screenshot: bool = False,
        probe_js: str | None = None,
        max_text_chars: int = 1800,
    ) -> PageObservation:
        """Capture lightweight real page state (URL, all tabs, visible dialogs, custom probe, optional screenshot)."""
        await self._wait_if_paused()
        p = self._active_page(page)

        tabs: list[dict[str, Any]] = []
        if self.context is not None:
            for idx, tab in enumerate(self.context.pages):
                if tab.is_closed():
                    continue
                try:
                    t_title = await tab.title()
                except Exception:
                    t_title = ""
                tabs.append(
                    {
                        "index": idx,
                        "url": tab.url or "",
                        "title": t_title[:120],
                        "is_active": tab == p,
                    }
                )

        dom_js = """
        (maxChars) => {
          const isVisible = (el) => {
            if (!el) return false;
            const style = window.getComputedStyle(el);
            if (!style || style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity || '1') === 0) {
              return false;
            }
            const rect = el.getBoundingClientRect();
            return rect.width > 8 && rect.height > 8;
          };

          const dialogSelectors = [
            '[role="dialog"]',
            '[role="alertdialog"]',
            '.el-dialog__wrapper',
            '.el-message-box__wrapper',
            '.ant-modal-wrap',
            '.layui-layer',
            '.swal2-popup',
            '.van-dialog',
            '.modal.show',
            '.modal.in',
            '.dialog',
            '.popup',
            '.toast',
          ];
          const seen = new Set();
          const dialogs = [];
          for (const sel of dialogSelectors) {
            for (const el of document.querySelectorAll(sel)) {
              if (!isVisible(el)) continue;
              const txt = (el.innerText || '').replace(/\\s+/g, ' ').trim();
              if (txt && txt.length >= 2 && !seen.has(txt)) {
                seen.add(txt);
                dialogs.push(txt.slice(0, 240));
              }
            }
          }

          // Also catch custom fixed/absolute high z-index modal overlays
          if (dialogs.length < 4) {
            for (const el of document.querySelectorAll('div, section')) {
              if (dialogs.length >= 6) break;
              const style = window.getComputedStyle(el);
              if (!style) continue;
              if (style.position !== 'fixed') continue;
              const z = parseInt(style.zIndex || '0', 10);
              if (!(z >= 999)) continue;
              if (!isVisible(el)) continue;
              const rect = el.getBoundingClientRect();
              if (rect.width > window.innerWidth * 0.96 && rect.height > window.innerHeight * 0.96) continue;
              const txt = (el.innerText || '').replace(/\\s+/g, ' ').trim();
              if (txt && txt.length >= 4 && txt.length <= 300 && !seen.has(txt)) {
                seen.add(txt);
                dialogs.push(txt.slice(0, 240));
              }
            }
          }

          const bodyText = ((document.body && document.body.innerText) || '')
            .replace(/\\n{3,}/g, '\\n\\n')
            .trim()
            .slice(0, maxChars);

          return {
            url: window.location.href || '',
            title: document.title || '',
            dialogs,
            text_excerpt: bodyText,
          };
        }
        """

        dom_info: dict[str, Any] = {"url": p.url or "", "title": "", "dialogs": [], "text_excerpt": ""}
        try:
            res = await p.evaluate(dom_js, int(max_text_chars))
            if isinstance(res, dict):
                dom_info = res
        except Exception:
            try:
                dom_info["title"] = await p.title()
            except Exception:
                pass

        metrics: dict[str, Any] = {}
        if probe_js:
            try:
                probed = await p.evaluate(probe_js)
                if isinstance(probed, dict):
                    metrics = probed
                else:
                    metrics = {"value": probed}
            except Exception as exc:
                metrics = {"_probe_error": str(exc)}

        screenshot_b64: str | None = None
        if include_screenshot:
            try:
                raw = await p.screenshot(type="jpeg", quality=62, timeout=4000)
                screenshot_b64 = base64.b64encode(raw).decode("ascii")
            except Exception:
                screenshot_b64 = None

        return PageObservation(
            url=str(dom_info.get("url") or p.url or ""),
            title=str(dom_info.get("title") or ""),
            tabs=tabs,
            dialogs=[str(x) for x in (dom_info.get("dialogs") or [])],
            text_excerpt=str(dom_info.get("text_excerpt") or ""),
            metrics=metrics,
            screenshot_b64=screenshot_b64,
        )

    async def vision_click(
        self,
        target_description: str,
        *,
        page: Page | None = None,
        min_confidence: float = 0.80,
        click_delay_ms: int = 40,
    ) -> VisionLocateResult:
        """Locate a UI element visually inside the browser viewport and click it via Playwright (never hijacks OS mouse)."""
        await self._wait_if_paused()
        if self._brain is None:
            raise VisionGrounderError("当前 L2 会话未绑定共享视觉大脑（AgentBrain）")

        p = self._active_page(page)
        raw = await p.screenshot(type="jpeg", quality=75, timeout=5000)
        b64 = base64.b64encode(raw).decode("ascii")

        loc = await self._brain.vision_locate(
            b64,
            target_description,
            min_confidence=min_confidence,
            mime_type="image/jpeg",
        )
        if not loc.found:
            raise VisionGrounderError(loc.reason or f"浏览器视觉定位未找到目标：{target_description}")

        await self._click_normalized(p, loc.rx, loc.ry, click_delay_ms=click_delay_ms)
        return loc

    async def _click_normalized(
        self,
        page: Page,
        rx: float,
        ry: float,
        *,
        click_delay_ms: int = 40,
    ) -> tuple[float, float]:
        vp = page.viewport_size
        if not vp or not vp.get("width") or not vp.get("height"):
            dims = await page.evaluate("() => ({ width: window.innerWidth, height: window.innerHeight })")
            w = float(dims.get("width") or 1280)
            h = float(dims.get("height") or 840)
        else:
            w = float(vp["width"])
            h = float(vp["height"])
        x = max(1.0, min(w - 1.0, float(rx) * w))
        y = max(1.0, min(h - 1.0, float(ry) * h))
        await page.mouse.click(x, y, delay=click_delay_ms)
        return x, y

    async def match_and_handle_anomalies(
        self,
        obs: PageObservation,
        rules: Sequence[AnomalyRule],
        *,
        page: Page | None = None,
    ) -> tuple[bool, str]:
        """Run declarative Symptom -> Diagnosis -> Action table before escalating to AI."""
        p = self._active_page(page)
        for rule in rules:
            if rule.matches(obs):
                handled = await rule.handler(p, obs)
                return bool(handled), rule.name
        return False, ""

    async def execute_diagnosis_action(
        self,
        diagnosis: DiagnosisResult,
        *,
        page: Page | None = None,
    ) -> bool:
        """Execute a single whitelisted safe recovery action proposed by AgentBrain."""
        await self._wait_if_paused()
        if diagnosis.need_human:
            return False

        p = self._active_page(page)
        spec = diagnosis.recommended_action
        kind = spec.action

        if kind in ("noop", "escalate_human"):
            return False

        if kind == "wait":
            await self._interruptible_wait(min(max(float(spec.wait_seconds), 0.5), 10.0))
            return True

        if kind == "reload":
            await p.reload(wait_until="domcontentloaded")
            return True

        if kind == "press_key":
            key = (spec.key or "Escape").strip()
            await p.keyboard.press(key)
            return True

        if kind == "scroll":
            delta_y = max(-2000, min(2000, int(spec.scroll_delta_y or 400)))
            await p.mouse.wheel(0, delta_y)
            return True

        if kind == "click_selector":
            if not spec.selector.strip():
                return False
            loc = p.locator(spec.selector).first
            await loc.wait_for(state="visible", timeout=4000)
            await loc.click(timeout=4000)
            return True

        if kind == "click_vision":
            if spec.rx is not None and spec.ry is not None and diagnosis.confidence >= 0.80:
                await self._click_normalized(p, spec.rx, spec.ry)
                return True
            if spec.vision_target.strip():
                await self.vision_click(spec.vision_target.strip(), page=p, min_confidence=0.80)
                return True
            return False

        if kind == "close_tab":
            if self.context is None:
                return False
            open_pages = [t for t in self.context.pages if not t.is_closed()]
            if len(open_pages) <= 1:
                return False
            target_idx = spec.tab_index
            if target_idx is None or not (0 <= target_idx < len(self.context.pages)):
                # Default: close the oldest non-active tab
                non_active = [t for t in open_pages if t != p]
                if not non_active:
                    return False
                await non_active[0].close()
                return True
            target_tab = self.context.pages[target_idx]
            if target_tab.is_closed():
                return False
            await target_tab.close()
            if target_tab == self.page:
                remaining = [t for t in self.context.pages if not t.is_closed()]
                if remaining:
                    self.page = remaining[0]
                    await self.page.bring_to_front()
            return True

        if kind == "switch_tab":
            if self.context is None or spec.tab_index is None:
                return False
            if 0 <= spec.tab_index < len(self.context.pages):
                target_tab = self.context.pages[spec.tab_index]
                if not target_tab.is_closed():
                    self.page = target_tab
                    await target_tab.bring_to_front()
                    return True
            return False

        return False

    async def act_and_verify(
        self,
        strategies: Sequence[ActionStrategy],
        verify_fn: Callable[[PageObservation, PageObservation], bool | Awaitable[bool]],
        *,
        page: Page | None = None,
        goal: str = "",
        settle_seconds: float = 1.5,
        probe_js: str | None = None,
        anomaly_rules: Sequence[AnomalyRule] | None = None,
        skill_rules: str = "",
        allow_ai_recovery: bool = False,
        recent_history: list[dict[str, Any]] | None = None,
        min_ai_confidence: float = 0.65,
    ) -> ActionVerifyResult:
        """Full Observe -> Act -> Verify loop with strategy switching and optional AI exception recovery."""
        await self._wait_if_paused()
        p = self._active_page(page)
        attempts: list[dict[str, Any]] = []

        async def _eval_verify(b: PageObservation, a: PageObservation) -> bool:
            res = verify_fn(b, a)
            if inspect.isawaitable(res):
                return bool(await res)
            return bool(res)

        before = await self.observe(p, include_screenshot=False, probe_js=probe_js)

        # 0. Zero-token declarative anomaly table check
        if anomaly_rules:
            handled, rule_name = await self.match_and_handle_anomalies(before, anomaly_rules, page=p)
            if handled:
                attempts.append({"strategy": f"anomaly_rule:{rule_name}", "handled": True})
                await self._interruptible_wait(settle_seconds)
                after_rule = await self.observe(self._active_page(page), include_screenshot=False, probe_js=probe_js)
                if await _eval_verify(before, after_rule):
                    return ActionVerifyResult(
                        ok=True,
                        used_strategy=f"anomaly_rule:{rule_name}",
                        before=before,
                        after=after_rule,
                        attempts=attempts,
                    )
                before = after_rule

        latest = before
        # 1. Try deterministic strategies in order — verify after every single action, switch tactic if ineffective
        for strat in strategies:
            await self._wait_if_paused()
            try:
                await strat.fn()
                err_msg = ""
            except Exception as exc:
                err_msg = str(exc)

            await self._interruptible_wait(settle_seconds)
            p = self._active_page(page)
            latest = await self.observe(p, include_screenshot=False, probe_js=probe_js)
            verified = (not err_msg) and await _eval_verify(before, latest)
            attempts.append(
                {
                    "strategy": strat.name,
                    "ok": verified,
                    "error": err_msg,
                    "after_url": latest.url,
                    "after_dialogs": latest.dialogs[:3],
                    "after_metrics": latest.metrics,
                }
            )
            if verified:
                if self._trace is not None:
                    self._trace.record(
                        "oav_result",
                        {
                            "goal": goal,
                            "ok": True,
                            "used_strategy": strat.name,
                            "attempts": attempts,
                        },
                    )
                # If a fallback strategy succeeded after earlier strategy failed, persist the winning tactic
                if len(attempts) > 1 and self._memory is not None:
                    failed_names = [a["strategy"] for a in attempts[:-1] if not a.get("ok")]
                    try:
                        self._memory.record(
                            category="playbook_win",
                            symptom=f"执行目标「{goal or '页面操作'}」时，策略 {', '.join(failed_names)} 未生效",
                            root_cause="默认打法未引起预期页面状态变化",
                            action_hint=f"优先改用已验证有效的策略「{strat.name}」",
                            confidence=0.78,
                            source="runtime_oav",
                        )
                    except Exception:
                        pass
                return ActionVerifyResult(
                    ok=True,
                    used_strategy=strat.name,
                    before=before,
                    after=latest,
                    attempts=attempts,
                )

        # 2. Exception-driven AI escalation: capture screenshot + full state, diagnose root cause, act & verify again
        if allow_ai_recovery and self._brain is not None and self._brain.can_diagnose():
            p = self._active_page(page)
            snap_with_img = await self.observe(p, include_screenshot=True, probe_js=probe_js)
            combined_history = [*(recent_history or []), *attempts]
            memory_block = ""
            if self._memory is not None:
                try:
                    memory_block = str(self._memory.render_prompt_block(limit=10) or "")
                except Exception:
                    memory_block = ""
            try:
                diagnosis = await self._brain.diagnose(
                    snap_with_img.to_dict(include_screenshot=False),
                    goal=goal or "让当前操作产生预期效果并解除页面阻断",
                    recent_history=combined_history,
                    skill_rules=skill_rules,
                    memory_block=memory_block,
                    screenshot_base64=snap_with_img.screenshot_b64,
                    mime_type="image/jpeg",
                    min_confidence=min_ai_confidence,
                )
            except Exception as exc:
                if self._trace is not None:
                    self._trace.record(
                        "oav_result",
                        {
                            "goal": goal,
                            "ok": False,
                            "used_strategy": "",
                            "attempts": attempts,
                            "error": str(exc),
                        },
                    )
                return ActionVerifyResult(
                    ok=False,
                    used_strategy="",
                    before=before,
                    after=snap_with_img,
                    attempts=attempts,
                    error=f"预设策略均未验证生效，且 AI 诊断调用失败：{exc}",
                )

            if self._trace is not None:
                self._trace.record(
                    "ai_diagnosis",
                    {
                        "goal": goal,
                        "page_state": diagnosis.page_state,
                        "root_cause": diagnosis.root_cause,
                        "recommended_action": diagnosis.recommended_action.model_dump(),
                        "confidence": diagnosis.confidence,
                        "need_human": diagnosis.need_human,
                        "lesson_learned": diagnosis.lesson_learned,
                    },
                )

            if diagnosis.need_human:
                attempts.append(
                    {
                        "strategy": "ai_diagnosis",
                        "action": "escalate_human",
                        "root_cause": diagnosis.root_cause,
                        "confidence": diagnosis.confidence,
                    }
                )
                if self._trace is not None:
                    self._trace.record(
                        "oav_result",
                        {
                            "goal": goal,
                            "ok": False,
                            "used_strategy": "ai_escalate_human",
                            "need_human": True,
                            "attempts": attempts,
                        },
                    )
                return ActionVerifyResult(
                    ok=False,
                    used_strategy="ai_escalate_human",
                    before=before,
                    after=snap_with_img,
                    attempts=attempts,
                    diagnosis=diagnosis,
                    need_human=True,
                    human_reason=diagnosis.human_reason or diagnosis.root_cause,
                )

            try:
                acted = await self.execute_diagnosis_action(diagnosis, page=p)
                ai_err = ""
            except Exception as exc:
                acted = False
                ai_err = str(exc)

            await self._interruptible_wait(settle_seconds)
            p = self._active_page(page)
            after_ai = await self.observe(p, include_screenshot=False, probe_js=probe_js)
            verified_ai = acted and await _eval_verify(before, after_ai)
            attempts.append(
                {
                    "strategy": f"ai_recovery:{diagnosis.recommended_action.action}",
                    "ok": verified_ai,
                    "root_cause": diagnosis.root_cause,
                    "reason": diagnosis.recommended_action.reason,
                    "error": ai_err,
                    "after_metrics": after_ai.metrics,
                }
            )
            if self._trace is not None:
                self._trace.record(
                    "oav_result",
                    {
                        "goal": goal,
                        "ok": verified_ai,
                        "used_strategy": f"ai_recovery:{diagnosis.recommended_action.action}" if verified_ai else "",
                        "attempts": attempts,
                        "error": ai_err,
                    },
                )
            if verified_ai and self._memory is not None:
                lesson = diagnosis.lesson_learned.strip() or diagnosis.recommended_action.reason.strip()
                if lesson:
                    try:
                        self._memory.record(
                            category="known_pitfall" if diagnosis.is_blocked_by_popup else "playbook_win",
                            symptom=diagnosis.page_state or ("; ".join(snap_with_img.dialogs[:2])),
                            root_cause=diagnosis.root_cause,
                            action_hint=lesson,
                            confidence=max(0.75, min(0.92, diagnosis.confidence)),
                            source="ai_diagnosis",
                        )
                    except Exception:
                        pass
            return ActionVerifyResult(
                ok=verified_ai,
                used_strategy=f"ai_recovery:{diagnosis.recommended_action.action}" if verified_ai else "",
                before=before,
                after=after_ai,
                attempts=attempts,
                diagnosis=diagnosis,
                need_human=not verified_ai,
                human_reason="" if verified_ai else f"AI 恢复动作（{diagnosis.recommended_action.action}）执行后仍未验证生效：{diagnosis.root_cause}",
                error=ai_err,
            )

        if self._trace is not None:
            self._trace.record(
                "oav_result",
                {
                    "goal": goal,
                    "ok": False,
                    "used_strategy": "",
                    "attempts": attempts,
                    "error": "所有预设策略均未通过效果验证",
                },
            )
        return ActionVerifyResult(
            ok=False,
            used_strategy="",
            before=before,
            after=latest,
            attempts=attempts,
            error="所有预设策略均未通过效果验证",
        )


class L2BrowserCapability:
    """Facade attached to `ctx.l2`."""

    def __init__(
        self,
        *,
        ui_bridge: Any = None,
        check_aborted: Callable[[], None] | None = None,
        run_ctx: Any = None,
        brain: AgentBrain | None = None,
        memory: Any = None,
        trace: Any = None,
    ) -> None:
        self._ui = ui_bridge
        self._check_aborted = check_aborted
        self._run_ctx = run_ctx
        self._brain = brain
        self._memory = memory
        self._trace = trace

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
            brain=self._brain,
            memory=self._memory,
            trace=self._trace,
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
