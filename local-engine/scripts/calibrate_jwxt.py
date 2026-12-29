#!/usr/bin/env python3
"""Interactive 5-minute DOM selector calibration helper for real university JWXT systems."""

from __future__ import annotations

import argparse
import asyncio
from pathlib import Path
from typing import Any

import yaml
from playwright.async_api import Page, async_playwright

PICKER_JS = r"""
() => new Promise((resolve) => {
  const prevOutline = new Map();
  let lastEl = null;

  const badge = document.createElement('div');
  badge.id = '__dawn_picker_badge__';
  badge.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#1F1C18;color:#FAF6F0;padding:8px 16px;border-radius:999px;font:13px/1.4 -apple-system,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,0.28);pointer-events:none;';
  badge.textContent = 'Dawn 校准模式：请点击页面目标元素（按 Esc 跳过）';
  document.body.appendChild(badge);

  function buildSelector(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el.id) return `${el.tagName.toLowerCase()}#${CSS.escape(el.id)}`;
    const name = el.getAttribute('name');
    if (name) return `${el.tagName.toLowerCase()}[name='${name.replace(/'/g, "\\'")}']`;
    const dataCol = el.getAttribute('data-col');
    if (dataCol) return `${el.tagName.toLowerCase()}[data-col='${dataCol}']`;
    const cls = Array.from(el.classList || []).filter(c => c && !c.startsWith('__dawn')).slice(0, 2);
    if (cls.length) return `${el.tagName.toLowerCase()}.${cls.map(c => CSS.escape(c)).join('.')}`;
    const parent = el.parentElement;
    if (parent) {
      const idx = Array.from(parent.children).indexOf(el) + 1;
      return `${buildSelector(parent)} > ${el.tagName.toLowerCase()}:nth-child(${idx})`;
    }
    return el.tagName.toLowerCase();
  }

  function cleanup() {
    if (lastEl && prevOutline.has(lastEl)) {
      lastEl.style.outline = prevOutline.get(lastEl);
    }
    badge.remove();
    document.removeEventListener('mousemove', onMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey, true);
  }

  function onMove(e) {
    const el = e.target;
    if (el === badge) return;
    if (lastEl && lastEl !== el && prevOutline.has(lastEl)) {
      lastEl.style.outline = prevOutline.get(lastEl);
    }
    if (!prevOutline.has(el)) prevOutline.set(el, el.style.outline || '');
    el.style.outline = '2px solid #D46A43';
    lastEl = el;
  }

  function onClick(e) {
    e.preventDefault();
    e.stopPropagation();
    const sel = buildSelector(e.target);
    cleanup();
    resolve(sel);
  }

  function onKey(e) {
    if (e.key === 'Escape') {
      cleanup();
      resolve('');
    }
  }

  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKey, true);
})
"""


async def pick_selector(page: Page, prompt: str, default: str = "") -> str:
    print(f"\n👉 {prompt}")
    print("   请在弹出的浏览器中直接点击目标元素（或按 Esc 跳过使用默认值）...")
    try:
        sel = str(await page.evaluate(PICKER_JS) or "").strip()
    except Exception:
        sel = ""
    if sel:
        print(f"   ✅ 已捕获选择器: {sel}")
        return sel
    print(f"   ⏭️  使用默认/留空: {default or '(空)'}")
    return default


async def run_calibration(url: str, output_path: Path) -> None:
    print("=" * 64)
    print("Dawn 教务系统 5 分钟 DOM 选择器校准工具")
    print(f"目标网址: {url}")
    print(f"输出配置: {output_path}")
    print("=" * 64)

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=False)
        context = await browser.new_context(viewport={"width": 1280, "height": 840})
        page = await context.new_page()
        await page.goto(url, wait_until="domcontentloaded")

        username_sel = await pick_selector(page, "1/9 请点击【工号/用户名输入框】")
        password_sel = await pick_selector(page, "2/9 请点击【密码输入框】")
        captcha_img_sel = await pick_selector(page, "3/9 请点击【图形验证码图片】（如无验证码按 Esc）")
        captcha_in_sel = (
            await pick_selector(page, "4/9 请点击【验证码输入框】") if captcha_img_sel else ""
        )
        captcha_ref_sel = (
            await pick_selector(page, "5/9 请点击【换一张 / 验证码刷新按钮】", default=captcha_img_sel)
            if captcha_img_sel
            else ""
        )
        submit_sel = await pick_selector(page, "6/9 请点击【登录提交按钮】")

        print("\n⏳ 现在请在浏览器中手动完成登录，并进入【成绩单查询/下载列表页面】。")
        input("   到达成绩单列表页后，请回到此终端按 Enter 继续...")

        grades_url = page.url
        logged_in_sel = await pick_selector(
            page, "7/9 请点击顶部导航栏的【退出/用户名等已登录标识】"
        )
        semester_sel = await pick_selector(
            page, "8/9 请点击【学年学期下拉框或输入框】（如不需要筛选按 Esc）"
        )
        dl_btn_sel = await pick_selector(
            page, "9/9 请点击任意一行的【下载/导出成绩单按钮】"
        )

        profile: dict[str, Any] = {
            "profile_name": "custom",
            "description": f"由 calibrate_jwxt.py 自动校准生成 ({url})",
            "login": {
                "url_override": "",
                "logged_in_indicator": logged_in_sel or ".user-nav, a:has-text('退出')",
                "username_selector": username_sel or "input[type='text']",
                "password_selector": password_sel or "input[type='password']",
                "captcha": {
                    "enabled": bool(captcha_img_sel),
                    "image_selector": captcha_img_sel,
                    "input_selector": captcha_in_sel,
                    "refresh_selector": captcha_ref_sel or captcha_img_sel,
                },
                "submit_selector": submit_sel or "button[type='submit']",
                "error_banner_selector": ".login-error, .alert-danger, #tips, .error-msg",
                "post_login_timeout_ms": 15000,
            },
            "grades_page": {
                "direct_url": grades_url,
                "menu_click_sequence": [],
                "iframe_selector": "",
                "semester_select_selector": semester_sel,
                "keyword_input_selector": "",
                "search_button_selector": "button:has-text('查询')",
                "wait_table_selector": "table tbody tr",
            },
            "batch_list": {
                "row_selector": "table tbody tr",
                "fields": {
                    "course_name": "td:nth-child(2)",
                    "class_name": "td:nth-child(3)",
                    "teacher_name": "td:nth-child(4)",
                },
                "download_button_selector": dl_btn_sel or "a:has-text('下载'), button:has-text('导出')",
                "delay_between_items_ms": [800, 1600],
                "download_timeout_ms": 30000,
                "next_page_selector": "",
            },
            "output": {
                "subfolder_template": "{semester}",
                "filename_template": "{semester}_{class_name}_{course_name}",
            },
        }

        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(
            yaml.safe_dump(profile, allow_unicode=True, sort_keys=False),
            encoding="utf-8",
        )
        print(f"\n🎉 校准完成！已写入配置：{output_path}")
        print("可在 Dawn 抽屉中选择「custom」模板并开启「显示浏览器窗口」首次试跑验证。")
        await browser.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Dawn 教务系统 DOM 选择器校准脚本")
    parser.add_argument("--url", required=True, help="学校教务系统登录网址")
    parser.add_argument(
        "--output",
        default="~/.dawn/skills/batch_download_grades/site_profile.yaml",
        help="输出的 site_profile.yaml 路径",
    )
    args = parser.parse_args()
    asyncio.run(run_calibration(args.url, Path(args.output).expanduser().resolve()))


if __name__ == "__main__":
    main()
