#!/usr/bin/env python3
"""High-fidelity local Mock University JWXT Server (127.0.0.1:18999) for E2E testing."""

from __future__ import annotations

import io
import os
import random
import secrets
import time
from urllib.parse import parse_qs, quote

import openpyxl
import uvicorn
from fastapi import Cookie, FastAPI, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse, Response
from PIL import Image, ImageDraw, ImageFont

app = FastAPI(title="Mock University JWXT Server", docs_url=None, redoc_url=None)

VALID_USERNAME = os.environ.get("MOCK_JWXT_USER", "teacher01")
VALID_PASSWORD = os.environ.get("MOCK_JWXT_PASS", "dawn2026")
DEBUG_CAPTCHA = os.environ.get("MOCK_JWXT_DEBUG_CAPTCHA", "0") == "1"

# In-memory sessions & captcha tokens
SESSIONS: dict[str, dict[str, str]] = {}
CAPTCHAS: dict[str, str] = {}
LAST_CAPTCHA_CODE: str = ""

CAPTCHA_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

COURSES = [
    {"id": "c1", "course": "高等数学（上）", "class_name": "计科2401班", "teacher": "张教授", "students": 38},
    {"id": "c2", "course": "大学英语（三）", "class_name": "软工2402班", "teacher": "李老师", "students": 42},
    {"id": "c3", "course": "线性代数", "class_name": "数据2401班", "teacher": "王教授", "students": 35},
    {"id": "c4", "course": "数据结构与算法", "class_name": "计科2402班", "teacher": "陈老师", "students": 44},
    {"id": "c5", "course": "大学物理（下）", "class_name": "电信2401班", "teacher": "赵教授", "students": 31},
]

SURNAMES = ["陈", "林", "王", "张", "李", "刘", "周", "吴", "徐", "孙", "胡", "朱", "高", "郭", "何"]
GIVEN_NAMES = ["晨曦", "知行", "明远", "思齐", "嘉禾", "子墨", "清晏", "语桐", "景行", "安然", "星河", "沐阳"]


def _generate_captcha_code() -> str:
    return "".join(random.choice(CAPTCHA_ALPHABET) for _ in range(4))


def _render_captcha_png(code: str) -> bytes:
    width, height = 152, 52
    img = Image.new("RGB", (width, height), (250, 246, 240))
    draw = ImageDraw.Draw(img)

    # Subtle background noise lines & dots
    for _ in range(5):
        x1, y1 = random.randint(0, width), random.randint(0, height)
        x2, y2 = random.randint(0, width), random.randint(0, height)
        draw.line([(x1, y1), (x2, y2)], fill=(216, 206, 192), width=1)
    for _ in range(45):
        px, py = random.randint(0, width - 1), random.randint(0, height - 1)
        draw.point((px, py), fill=(195, 185, 172))

    font = None
    for font_candidate in (
        "/System/Library/Fonts/Menlo.ttc",
        "/System/Library/Fonts/Helvetica.ttc",
        "/Library/Fonts/Arial.ttf",
    ):
        if os.path.exists(font_candidate):
            try:
                font = ImageFont.truetype(font_candidate, 28)
                break
            except Exception:
                pass
    if font is None:
        font = ImageFont.load_default()

    colors = [(31, 28, 24), (180, 74, 42), (62, 92, 74), (146, 94, 28)]
    for idx, ch in enumerate(code):
        x = 16 + idx * 31 + random.randint(-2, 2)
        y = 10 + random.randint(-3, 4)
        draw.text((x, y), ch, fill=colors[idx % len(colors)], font=font)

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _build_grade_xlsx(course: dict[str, object], semester: str) -> bytes:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "成绩单"
    ws.append(["学号", "姓名", "班级", "课程名称", "学期", "平时成绩", "期末成绩", "总评成绩", "绩点"])

    rng = random.Random(f"{semester}:{course['id']}")
    count = int(course["students"])
    for idx in range(1, count + 1):
        sid = f"2024{str(course['id'])[1:]}{idx:03d}"
        name = rng.choice(SURNAMES) + rng.choice(GIVEN_NAMES)
        usual = rng.randint(75, 98)
        final_exam = rng.randint(62, 99)
        total = round(usual * 0.3 + final_exam * 0.7, 1)
        gpa = round(max(1.0, (total - 50) / 10.0), 2)
        ws.append([sid, name, course["class_name"], course["course"], semester, usual, final_exam, total, gpa])

    buf = io.BytesIO()
    wb.save(buf)
    wb.close()
    return buf.getvalue()


def _login_html(error_msg: str = "", username: str = "") -> str:
    err_block = (
        f'<div class="login-error" style="color:#c53030;background:#fff5f5;border:1px solid #feb2b2;padding:8px 12px;border-radius:8px;margin-bottom:14px;font-size:13px;">{error_msg}</div>'
        if error_msg
        else ""
    )
    ts = int(time.time() * 1000)
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>模拟高校教务管理系统 · 登录</title>
  <style>
    body {{ font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; background: #f4f5f7; margin: 0; display: flex; align-items: center; justify-content: center; min-height: 100vh; color: #1f2937; }}
    .card {{ width: 380px; background: #fff; padding: 28px; border-radius: 14px; box-shadow: 0 12px 32px rgba(0,0,0,0.08); }}
    h1 {{ margin: 0 0 6px; font-size: 19px; }}
    .sub {{ margin: 0 0 18px; color: #6b7280; font-size: 12.5px; }}
    label {{ display: block; font-size: 12.5px; margin: 10px 0 4px; color: #374151; }}
    input {{ width: 100%; box-sizing: border-box; height: 38px; padding: 0 12px; border: 1px solid #d1d5db; border-radius: 8px; font-size: 14px; }}
    .captcha-row {{ display: flex; gap: 10px; align-items: center; }}
    .captcha-row input {{ flex: 1; }}
    img#captchaImg {{ width: 152px; height: 52px; border: 1px solid #e5e7eb; border-radius: 8px; cursor: pointer; }}
    button#loginSubmit {{ margin-top: 18px; width: 100%; height: 40px; border: none; border-radius: 8px; background: #1f2937; color: #fff; font-size: 14px; font-weight: 600; cursor: pointer; }}
    a#refreshCaptcha {{ font-size: 12px; color: #2563eb; text-decoration: none; display: inline-block; margin-top: 4px; }}
  </style>
</head>
<body>
  <div class="card">
    <h1>晨光大学教务管理系统（模拟靶场）</h1>
    <p class="sub">测试工号：teacher01 / 密码：dawn2026</p>
    {err_block}
    <form method="post" action="/login">
      <label for="username">教师工号</label>
      <input id="username" name="username" type="text" value="{username}" required />
      <label for="password">登录密码</label>
      <input id="password" name="password" type="password" required />
      <label for="captcha">图形验证码</label>
      <div class="captcha-row">
        <input id="captcha" name="captcha" type="text" maxlength="6" autocomplete="off" required />
        <img id="captchaImg" src="/captcha.png?t={ts}" alt="图形验证码" onclick="refreshImg()" />
      </div>
      <a id="refreshCaptcha" href="javascript:void(0)" onclick="refreshImg()">看不清？换一张</a>
      <button id="loginSubmit" type="submit">登录教务系统</button>
    </form>
  </div>
  <script>
    function refreshImg() {{
      document.getElementById('captchaImg').src = '/captcha.png?t=' + Date.now();
    }}
  </script>
</body>
</html>"""


@app.get("/")
async def root() -> RedirectResponse:
    return RedirectResponse("/login", status_code=302)


@app.get("/login")
async def get_login(jwxt_session: str | None = Cookie(default=None)) -> Response:
    if jwxt_session and jwxt_session in SESSIONS:
        return RedirectResponse("/grades", status_code=302)
    return HTMLResponse(_login_html())


@app.get("/captcha.png")
async def get_captcha(captcha_token: str | None = Cookie(default=None)) -> Response:
    global LAST_CAPTCHA_CODE
    token = captcha_token or secrets.token_hex(16)
    code = _generate_captcha_code()
    CAPTCHAS[token] = code
    LAST_CAPTCHA_CODE = code
    png = _render_captcha_png(code)
    resp = Response(
        content=png,
        media_type="image/png",
        headers={"Cache-Control": "no-store, no-cache, must-revalidate"},
    )
    resp.set_cookie("captcha_token", token, httponly=True, samesite="lax")
    return resp


@app.get("/debug/last-captcha")
async def debug_last_captcha() -> Response:
    if not DEBUG_CAPTCHA:
        return JSONResponse(status_code=404, content={"error": "not found"})
    return JSONResponse({"code": LAST_CAPTCHA_CODE})


@app.post("/login")
async def post_login(
    request: Request,
    captcha_token: str | None = Cookie(default=None),
) -> Response:
    raw_body = (await request.body()).decode("utf-8", errors="replace")
    parsed = parse_qs(raw_body, keep_blank_values=True)
    username = (parsed.get("username") or [""])[0]
    password = (parsed.get("password") or [""])[0]
    captcha = (parsed.get("captcha") or [""])[0]
    expected = CAPTCHAS.pop(captcha_token, None) if captcha_token else None
    if not expected or captcha.strip().upper() != expected.upper():
        return HTMLResponse(
            _login_html("图形验证码错误或已过期", username=username),
            status_code=200,
        )

    if username.strip() != VALID_USERNAME or password != VALID_PASSWORD:
        return HTMLResponse(
            _login_html("教师工号或密码错误", username=username),
            status_code=200,
        )

    session_id = secrets.token_hex(24)
    SESSIONS[session_id] = {"username": username.strip()}
    resp = RedirectResponse("/grades", status_code=303)
    resp.set_cookie("jwxt_session", session_id, max_age=86400, httponly=True, samesite="lax")
    return resp


@app.get("/logout")
async def logout(jwxt_session: str | None = Cookie(default=None)) -> RedirectResponse:
    if jwxt_session:
        SESSIONS.pop(jwxt_session, None)
    resp = RedirectResponse("/login", status_code=302)
    resp.delete_cookie("jwxt_session")
    return resp


@app.get("/grades")
async def get_grades(
    semester: str = "2026-2027-1",
    keyword: str = "",
    jwxt_session: str | None = Cookie(default=None),
) -> Response:
    if not jwxt_session or jwxt_session not in SESSIONS:
        return RedirectResponse("/login", status_code=302)

    user = SESSIONS[jwxt_session]["username"]
    kw = keyword.strip().lower()
    filtered = [
        c
        for c in COURSES
        if not kw or kw in str(c["course"]).lower() or kw in str(c["class_name"]).lower()
    ]

    rows_html = []
    for idx, c in enumerate(filtered, start=1):
        dl_url = f"/grades/download/{c['id']}?semester={quote(semester)}"
        rows_html.append(
            f"""<tr>
              <td>{idx}</td>
              <td data-col="course">{c['course']}</td>
              <td data-col="class">{c['class_name']}</td>
              <td data-col="teacher">{c['teacher']}</td>
              <td>{c['students']} 人</td>
              <td><a class="btn-download" href="{dl_url}">下载成绩单 (.xlsx)</a></td>
            </tr>"""
        )

    html = f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>班级成绩单批量打印与下载 · 模拟教务系统</title>
  <style>
    body {{ font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; background: #f8f9fa; margin: 0; color: #1f2937; }}
    .topbar {{ background: #1f2937; color: #fff; padding: 14px 28px; display: flex; justify-content: space-between; align-items: center; }}
    .user-nav a {{ color: #fbbf24; text-decoration: none; margin-left: 14px; }}
    .container {{ max-width: 980px; margin: 28px auto; background: #fff; padding: 24px; border-radius: 12px; box-shadow: 0 4px 18px rgba(0,0,0,0.05); }}
    .filter-form {{ display: flex; gap: 10px; margin-bottom: 18px; align-items: center; flex-wrap: wrap; }}
    input {{ height: 36px; padding: 0 10px; border: 1px solid #d1d5db; border-radius: 8px; font-size: 13.5px; }}
    button#searchBtn {{ height: 36px; padding: 0 18px; border: none; border-radius: 8px; background: #1f2937; color: #fff; cursor: pointer; }}
    table {{ width: 100%; border-collapse: collapse; font-size: 13.5px; }}
    th, td {{ padding: 11px 12px; border-bottom: 1px solid #e5e7eb; text-align: left; }}
    th {{ background: #f3f4f6; font-weight: 600; }}
    a.btn-download {{ display: inline-block; padding: 5px 12px; border-radius: 6px; background: #2563eb; color: #fff; text-decoration: none; font-size: 12.5px; }}
  </style>
</head>
<body>
  <div class="topbar">
    <div><strong>晨光大学教务系统</strong> · 成绩单下载中心</div>
    <div class="user-nav">当前教师：{user} <a id="logoutBtn" href="/logout">退出登录</a></div>
  </div>
  <div class="container">
    <form class="filter-form" method="get" action="/grades">
      <label>学年学期：<input id="semester" name="semester" value="{semester}" /></label>
      <label>关键词：<input id="keyword" name="keyword" value="{keyword}" placeholder="课程或班级" /></label>
      <button id="searchBtn" type="submit">查询</button>
    </form>
    <table id="gradesTable">
      <thead>
        <tr><th>序号</th><th>课程名称</th><th>授课班级</th><th>任课教师</th><th>人数</th><th>操作</th></tr>
      </thead>
      <tbody>
        {"".join(rows_html)}
      </tbody>
    </table>
  </div>
</body>
</html>"""
    return HTMLResponse(html)


@app.get("/grades/download/{course_id}")
async def download_grade(
    course_id: str,
    semester: str = "2026-2027-1",
    jwxt_session: str | None = Cookie(default=None),
) -> Response:
    course = next((c for c in COURSES if c["id"] == course_id), None)
    if not course:
        return JSONResponse(status_code=404, content={"error": "course not found"})

    filename = f"{semester}_{course['class_name']}_{course['course']}.xlsx"
    encoded_name = quote(filename)

    # Disguised HTML failure case: either unauthenticated OR TEST-CORRUPT on c3
    if not jwxt_session or jwxt_session not in SESSIONS or (
        semester.upper() == "TEST-CORRUPT" and course_id == "c3"
    ):
        fake_html = (
            "<!DOCTYPE html><html lang='zh-CN'><head><meta charset='utf-8'>"
            "<title>会话已超时 - 请重新登录</title></head><body>"
            "<h1>教务系统会话已失效（模拟 200 HTML 伪装成 .xlsx 报错页）</h1>"
            "<p>请重新登录后再导出班级成绩单。</p>"
            "</body></html>"
        ).encode("utf-8")
        return Response(
            content=fake_html,
            status_code=200,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={
                "Content-Disposition": f"attachment; filename=\"grade.xlsx\"; filename*=UTF-8''{encoded_name}"
            },
        )

    xlsx_bytes = _build_grade_xlsx(course, semester)
    return Response(
        content=xlsx_bytes,
        status_code=200,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f"attachment; filename=\"grade.xlsx\"; filename*=UTF-8''{encoded_name}"
        },
    )


def main() -> None:
    port = int(os.environ.get("MOCK_JWXT_PORT", "18999"))
    print(
        f"[mock-jwxt] Starting simulated university JWXT on http://127.0.0.1:{port} "
        f"(user={VALID_USERNAME}, debug_captcha={DEBUG_CAPTCHA})",
        flush=True,
    )
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="info")


if __name__ == "__main__":
    main()
