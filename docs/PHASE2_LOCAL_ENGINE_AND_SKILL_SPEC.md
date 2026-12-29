# Dawn（晨光）Phase 2 全栈开发规范：macOS 本地高精度引擎 + 首发 L2 教务技能（批量下载成绩单）

> **文档定位**：本文档为面向 **Google Antigravity** 的 Phase 2 增量工程规范。在 **100% 保持 Phase 1 云端多账户隔离、4 槽位大模型路由、晨光手账视觉、萌宠 V2 与灵动岛连续队列不受破坏** 的前提下，打通「云端 Web 界面 ↔ macOS 原生薄壳（`RelayApp.swift`）↔ 本地 Python 高精度执行引擎（FastAPI + Playwright）」，并端到端交付第一个真实可用的 L2 教务技能：**自动登录教务系统批量下载成绩单（含图形验证码闭环）**。

---

## 1. 架构总览与安全铁律

### 1.1 三层协作链路（Mac 优先）
```text
┌─────────────────────────────────────────────────────────────────────────┐
│  云端 Dawn Web 应用（Next.js 15 + React 19 + Supabase）                   │
│  ├── 现有业务 100% 不动（看板 / 灵动岛 FIFO / 萌宠 V2 / 4 槽位模型设置）    │
│  ├── 新增 `useLocalBridge`：探测 window.__DAWN_BRIDGE__ + 127.0.0.1:8765  │
│  ├── 新增 `/api/skills/authorized`：按 user_skills RLS 返回当前账户可用技能 │
│  └── 新增右侧毛玻璃「技能执行与核对抽屉」（SkillDrawer.tsx）：               │
│        • 技能参数配置（密码直写本地引擎，绝不发往 Vercel/Supabase）          │
│        • 实时图形验证码弹窗（显示本地截取的验证码图 + 输入框 + 手动接管按钮） │
│        • 实时步骤进度条 + 紧急中止按钮（Abort）                             │
│        • 自动校验通关单（数量守恒 / 零假文件 / 本地闭环）+ 一键打开 Finder   │
└───────────────────────────────▲─────────────────────────────────────────┘
                                │ 1. WKUserScript 注入 LOCAL_BRIDGE_TOKEN
                                │ 2. HTTPS 网页直连 http/ws://127.0.0.1:8765
┌───────────────────────────────▼─────────────────────────────────────────┐
│  macOS 原生薄壳（desktop/macos/RelayApp.swift · Cocoa + WKWebView）       │
│  ├── 保留现有：托盘常驻、原生语音识别、快捷键拦截                           │
│  ├── 新增 Sidecar 托管：启动时生成随机 32 字节 DAWN_BRIDGE_TOKEN，拉起      │
│  │     本地 Python FastAPI 引擎；退出 App 时干净终止子进程                  │
│  ├── 新增安全注入：通过 WKUserScript 仅向白名单 Dawn 域名注入桥接令牌        │
│  └── 托盘菜单增强：显示本地引擎运行状态、重启引擎、一键打开下载目录           │
└───────────────────────────────▲─────────────────────────────────────────┘
                                │ 127.0.0.1:8765 (Bearer Token + CORS + PNA)
┌───────────────────────────────▼─────────────────────────────────────────┐
│  本地 Python 高精度引擎（local-engine/ · Python 3.12 + FastAPI + Playwright）│
│  ├── 仅绑定 127.0.0.1:8765，严格校验 Bearer Token 与 Origin 白名单          │
│  ├── 本地凭证保险箱：~/.dawn/secrets.enc（本地机器密钥加密，永不出本机）     │
│  ├── Playwright 持久化浏览器目录：~/.dawn/browser_profiles/<skill_id>/      │
│  ├── 首发 L2 技能执行器：batch_download_grades                            │
│  │     • Cookie 有效自动免登；失效则自动填账密                              │
│  │     • 发现图形验证码 -> 截验证码图推 WS 暂停等用户输入（支持刷新与人工接管）│
│  │     • pre_action_assert 前置断言 + expect_download 真下载等待            │
│  │     • 防伪装 HTML 检测 + openpyxl/pandas 本地验算 + 规范命名 + 断点续传   │
│  └── 内置测试靶场：mock_jwxt_server.py（127.0.0.1:18999，供全自动 E2E 验收）│
└─────────────────────────────────────────────────────────────────────────┘
```

### 1.2 不可逾越的 5 条硬性约束
1. **敏感数据零入云（`execution_scope: local_only`）**：教务系统 URL、账号、密码、Cookie、验证码、学生成绩单文件与校验明细**严禁发送到 Next.js 后端、Supabase 或任何云端大模型**；只能从浏览器前端直连本机 `127.0.0.1:8765`。
2. **绝不破坏现有 Dawn 体验**：
   - 严禁调用 `unslop` skill；严守 Dawn 晨光手账色彩 Token（暖象牙白 `#FAF6F0`、纯白浮雕卡 `#FFFFFF`、暖陶红 `#D46A43`、晨琥珀 `#E5A24B`、鼠尾草绿 `#6B7C6E`、炭墨黑 `#1F1C18`）。
   - 严禁破坏 `DynamicIsland.tsx` 的 FIFO 连续输入队列、快捷胶囊与 10 秒撤销。
   - 严禁破坏萌宠 V2 的 3 只透明底 PNG 伙伴与 Phase 1 多账户/4 槽位模型切换。
3. **非 Mac 桌面端 / 手机端优雅降级**：若当前环境未检测到本地引擎（手机 PWA 或纯网页端未启动本地引擎），主界面保持干净无报错；仅当该账户在 `user_skills` 有授权技能时，在「技能手札」中温和提示「请在 Mac 桌面端打开 Dawn 以启用本地技能引擎」。
4. **图形验证码绝不死磕易错黑盒 OCR**：采用「**持久化 Cookie 优先免登 + 抽屉内实时验证码图人工输入 + 一键切换可见浏览器手动接管**」三层闭环，确保对国内任意高校验证码 100% 稳定通关。
5. **严防假文件与半截文件**：每次下载必须校验非空、非伪装成 `.xls/.xlsx` 的 HTML 登录重定向页，并用 `openpyxl`/`pandas`（或基础校验器）验算有效行数，给出明确「自动校验通关单」。

---

## 2. 模块一：Supabase 技能授权与云端只读接口

### 2.1 数据库表
使用交付包中的 `supabase/phase2_user_skills.sql` 创建 `public.user_skills` 表并开启严格 RLS（普通用户仅可 `SELECT` 自己已启用且未过期的技能）。

### 2.2 新增云端 API Route：`GET /api/skills/authorized`
- 复用 Phase 1 的 `requireUser()`（`src/lib/supabase/server.ts`）。
- 查询当前用户有权限的 `user_skills` 记录（按 `display_order asc` 排序），返回：
  ```json
  {
    "skills": [
      {
        "skill_id": "batch_download_grades",
        "display_order": 10,
        "config_meta": {}
      }
    ]
  }
  ```
- **额外可选联动接口（非涉密摘要）**：当用户在抽屉中看到全部下载校验通过后，可选点击「记一条完成记录到今日看板」，复用现有 `POST /api/tasks` 或新增轻量 `POST /api/skills/log-completion`，仅写入脱敏摘要（如 `已完成 2026-2027-1 学期成绩单批量下载（共 8 份，已存本机）`），**绝不上传任何学生姓名、学号或分数**。

---

## 3. 模块二：本地 Python 高精度引擎（`local-engine/`）

### 3.1 目录结构
```text
local-engine/
├── requirements.txt
├── run.py                                      # 启动入口（读取 DAWN_BRIDGE_TOKEN 与 PORT）
├── app/
│   ├── __init__.py
│   ├── main.py                                 # FastAPI 主程序、CORS + PNA + Bearer Token 中间件
│   ├── config.py                               # ~/.dawn/ 路径管理、白名单域名校验
│   ├── security.py                             # 本地凭证加密存储（~/.dawn/secrets.enc）
│   ├── models.py                               # Pydantic 请求/响应/WS 事件强类型模型
│   ├── registry.py                             # 扫描 skills/*/skill.yaml 注册技能元数据
│   ├── runner.py                               # 任务生命周期管理、WS 实时广播、验证码挂起等待器、Abort 控制
│   └── verifier.py                             # 下载文件校验引擎（大小/反HTML伪装/Excel行数/数量守恒断言）
├── skills/
│   └── batch_download_grades/
│       ├── skill.yaml                          # 技能声明（已提供）
│       ├── site_profile.example.yaml           # 真实教务系统选择器模板（已提供）
│       ├── site_profile.mock.yaml              # 匹配内置模拟教务系统的即跑配置
│       └── executor.py                         # L2 Playwright 高精度批量下载执行器
└── scripts/
    ├── mock_jwxt_server.py                     # 本地模拟教务系统（带账号密码 + 动态图形验证码 + 5 份成绩单 + 1 个异常用例）
    └── calibrate_jwxt.py                       # 5 分钟校准真实学校教务系统 DOM 选择器的辅助 CLI
```

### 3.2 Python 依赖（`local-engine/requirements.txt`）
```text
fastapi>=0.115.0
uvicorn[standard]>=0.32.0
pydantic>=2.9.0
pyyaml>=6.0.2
playwright>=1.49.0
openpyxl>=3.1.5
cryptography>=43.0.0
pillow>=10.4.0
```
> 注：采用 `openpyxl` 读取校验 `.xlsx`、纯标准库检测 `.xls`/`.csv`/`.pdf` 魔数与 HTML 伪装页，避免把整套庞大的 `numpy/pandas` 编译依赖硬塞进首发安装环境（也兼容如本机已安装 `pandas` 时自动复用），大幅提升 Mac 安装成功率与启动速度。

### 3.3 本地 HTTP & WebSocket API 契约（监听 `127.0.0.1:8765`）

**安全中间件要求**：
- 所有 `/api/*` 请求（除 `GET /api/health` 仅返回 `{ ok: true, engineVersion, requiresAuth: true }` 外）必须校验 `Authorization: Bearer <DAWN_BRIDGE_TOKEN>`。
- WebSocket `/ws/execution` 必须校验 query 参数 `?token=<DAWN_BRIDGE_TOKEN>` 或子协议令牌；令牌不匹配立即 `close(code=4401)`。
- 必须对 `OPTIONS` 和普通响应附加：
  - `Access-Control-Allow-Origin`：仅放行配置中的白名单 Origin（默认包含 `http://localhost:3000`、`http://127.0.0.1:3000`、`https://relay-two-alpha.vercel.app` 及 `DAWN_ALLOWED_ORIGINS` 环境变量中的自定义域名）。
  - `Access-Control-Allow-Private-Network: true`（兼容 Chromium/WebKit 从 HTTPS 网页访问 `127.0.0.1` 的 PNA 预检）。

**核心端点清单**：

| 方法与路径 | 核心职责 |
| :--- | :--- |
| `GET /api/health` | 返回 `{ ok: true, version: "0.2.0", platform: "darwin", authValid: boolean }`（供前端探测本地引擎在线状态） |
| `GET /api/skills` | 返回本机已安装的技能列表（读取 `skills/*/skill.yaml`）及各自是否已完成本地配置（`isConfigured`） |
| `GET /api/skills/{skill_id}/config` | 返回当前技能的本机非敏感配置 + 密码是否已存掩码 `{ hasPassword: true }` + 当前 `site_profile` 路径 |
| `PUT /api/skills/{skill_id}/config` | 保存本机配置（`jwxt_login_url`、`username`、`output_dir`、`profile_preset`）；若 `password` 非空则用 `cryptography.fernet`（密钥存 `~/.dawn/.machine.key`，权限 `0600`）加密存入 `~/.dawn/secrets.enc`；留空不覆盖原密码 |
| `POST /api/skills/{skill_id}/run` | 启动一次技能执行（同一时刻最多运行 1 个 L2 浏览器任务，防冲突），返回 `{ run_id, status: "running" }` |
| `POST /api/runs/{run_id}/captcha` | 提交用户在抽屉输入的图形验证码 `{ code: "A7K2" }` 或 `{ action: "refresh" }`（重新截一张新验证码）或 `{ action: "manual_takeover" }`（切换显示浏览器由人工完成登录后继续） |
| `POST /api/runs/{run_id}/abort` | 立即置位取消事件（`asyncio.Event`），500ms 内中止当前下载循环并安全关闭/保存浏览器上下文 |
| `GET /api/runs/{run_id}` | 查询指定运行的最新状态、逐文件下载明细与校验通关单（断线重连兜底） |
| `POST /api/system/open-folder` | 校验路径在用户主目录/下载目录安全范围内后，调用 macOS `open <folder_path>` 在 Finder 中直接打开成绩单文件夹 |
| `WS /ws/execution?token=...` | 实时推送结构化事件给前端抽屉（见下表） |

**WebSocket 事件协议（`WS /ws/execution`）**：
- `run_started`: `{ type, run_id, skill_id, timestamp }`
- `step_update`: `{ type, run_id, step_id, label, status: "running"|"done"|"warning"|"error", progress?: { current, total }, detail? }`
- `captcha_required`: `{ type, run_id, image_base64: "data:image/png;base64,...", attempt: 1, hint: "请输入图中的图形验证码" }`
- `manual_takeover_active`: `{ type, run_id, message: "已在桌面弹出教务系统浏览器窗口，请完成登录后点击下方「我已完成登录」" }`
- `file_verified`: `{ type, run_id, item_index, title, filename, saved_path, status: "verified"|"skipped_existing"|"failed", size_bytes, row_count?, error_reason? }`
- `run_completed`: `{ type, run_id, status: "success"|"partial_success"|"aborted"|"failed", output_dir, summary, assertions: [{ id, label, passed, detail, hard_block }], items: [...] }`

---

## 4. 模块三：首发 L2 技能 `batch_download_grades` 详细执行流程

执行器 `local-engine/skills/batch_download_grades/executor.py` 必须严格遵循以下 6 步零容错流水线：

1. **Step 1 · 前置配置与环境校验**
   - 读取 `~/.dawn/skills/batch_download_grades/config.json` 与解密后的密码，以及对应的 `site_profile.yaml`（当 `profile_preset == 'mock_demo'` 时自动加载内置 `site_profile.mock.yaml`）。
   - 确认输出目录存在（自动 `mkdir -p`），拼接子目录（如 `~/Downloads/Dawn_成绩单/2026-2027-1/`）。
2. **Step 2 · 启动持久化 Playwright 上下文**
   - 使用 `playwright.async_api.async_playwright()` + `chromium.launch_persistent_context(user_data_dir="~/.dawn/browser_profiles/batch_download_grades", headless=not headed_mode, accept_downloads=True)`。
   - **会话复用检测**：先访问目标登录页或成绩页，检查 `site_profile.login.logged_in_indicator` 是否在 3 秒内可见。**若已登录，直接广播 `已复用本机登录状态，跳过密码与验证码` 进入 Step 4！**
3. **Step 3 · 自动填账密 + 图形验证码人机闭环**
   - **前置断言（`pre_action_assert`）**：校验 `username_selector` 与 `password_selector` 可见后再填充；未找到则明确报错「未识别到教务登录表单，请检查网址或重新校准选择器」。
   - 检查 `captcha.enabled` 且 `captcha.image_selector` 是否在页面可见：
     - 若可见：调用 `await captcha_locator.screenshot(type="png")` 转为 base64，通过 WS 发送 `captcha_required`，然后挂起等待 `asyncio.Future`（超时 180 秒，期间响应 `abort` 事件）。
     - 若用户点「换一张」：点击 `refresh_selector`，等待 600ms 重新截图推送 `captcha_required`。
     - 若用户点「手动接管浏览器」：若当前是 headless 模式，无缝关闭 headless 上下文并以 `headless=False` 重新拉起同一份 `user_data_dir` 打开登录页，推 `manual_takeover_active`，等用户在抽屉点「我已完成登录」后检测 `logged_in_indicator` 继续执行！
     - 若用户输入验证码：填入 `captcha.input_selector` → 点击 `submit_selector` → 等待登录成功指标 `logged_in_indicator` 或错误提示 `error_banner_selector`。
     - 若检测到「验证码错误」，自动重新截一张新验证码再次推 `captcha_required`（并提示 `attempt: 2` + 教务系统原始错误提示），**绝不直接崩溃退出**。
4. **Step 4 · 导航至成绩单列表并执行筛选**
   - 按 `grades_page.direct_url` 跳转（或依次执行 `menu_click_sequence`），若配置了 `iframe_selector` 则切换至对应 `frame_locator`。
   - 填写/选择 `semester` 与可选 `filter_keyword` → 点击查询 → 等待 `wait_table_selector` 出现。
   - 扫描全部匹配行，提取每行的 `{ course_name, class_name, teacher_name }` 生成计划下载清单（记录 `total_expected`）。
5. **Step 5 · 逐项防风控下载 + 即时校验 + 断点续传**
   - 遍历每一行（每次循环开头检查 `abort_event.is_set()`）：
     - 先按规范清洗文件名（移除 `/ \ : * ? " < > |`），拼出目标路径；
     - 若 `skip_existing == true` 且目标文件已存在且通过本地校验器，标记为 `skipped_existing` 并推送 `file_verified`，零浪费直接跳过；
     - 否则使用 `async with page.expect_download(timeout=download_timeout_ms) as dl_info:` 点击该行下载按钮；
     - 保存至临时文件 `.tmp` → 调用 `verifier.py` 验算：
       1. 文件大小 `>= 256` 字节；
       2. **反 HTML 伪装检测**：读取前 512 字节，若包含 `<!doctype html` / `<html` / `<script`（极常见于教务系统会话失效后返回 200 登录页却命名为 `.xlsx`），立即判定失败并标注原因「下载内容为网页报错页而非成绩单，可能登录已失效」；
       3. `.xlsx` 魔数（ZIP `PK`）校验并用 `openpyxl` 读取工作表数量与非空数据行数（`row_count`）；`.xls` 校验 OLE2 魔数（`D0 CF 11 E0`）；`.pdf` 校验 `%PDF-` 魔数；
     - 校验通过后原子重命名为正式文件，实时推送 `file_verified`；随机休眠 `delay_between_items_ms`（如 0.6~1.4 秒）防刷挂学校服务器。
     - 单项失败不中断整批，记录失败原因并在最终汇总页提供「仅重试失败项」一键重跑。
6. **Step 6 · 生成「自动校验通关单」与本地审计清单**
   - 计算 3 项硬/软守恒断言：
     1. `all_targets_downloaded`：`成功数 + 跳过已有数 == 计划总数`；
     2. `zero_corrupted_or_html_files`：`损坏或伪装 HTML 文件数 == 0`（硬断言）；
     3. `local_only_boundary`：`所有凭证与成绩单仅存本地，未上传云端`（硬断言）。
   - 在输出目录写入一份轻量 `dawn_download_manifest.json`（含下载时间、学期、文件名与行数明细），通过 WS 广播 `run_completed`。

---

## 5. 模块四：升级 macOS 原生薄壳（`desktop/macos/RelayApp.swift`）

> **注意**：动手前请先通读仓库中现有的 `desktop/macos/RelayApp.swift` 与构建脚本，以增量方式升级，**100% 保留现有的菜单栏托盘、原生语音识别（`SFSpeechRecognizer + AVAudioEngine`）和快捷键逻辑**。

需要新增的 4 项轻量桥接能力：
1. **一次性安全令牌生成**：App 启动时通过 `SecRandomCopyBytes` 生成 32 字节十六进制 `bridgeToken`。
2. **本地 Python Sidecar 生命周期托管（`LocalEngineSupervisor.swift` 或内联模块）**：
   - 自动按优先级查找本地 Python 可执行文件：
     1. 环境变量 `DAWN_ENGINE_PYTHON`（方便开发调试）；
     2. 项目开发路径 `<repo>/local-engine/.venv/bin/python`；
     3. 用户安装路径 `~/Library/Application Support/Dawn/engine/.venv/bin/python`。
   - 找到后通过 `Foundation.Process` 启动 `run.py`，注入环境变量：
     - `DAWN_BRIDGE_TOKEN=<bridgeToken>`
     - `DAWN_ENGINE_PORT=8765`
     - `DAWN_ALLOWED_ORIGINS=https://relay-two-alpha.vercel.app,http://localhost:3000,<用户自定义域名>`
   - 将子进程标准输出/错误重定向至 `~/Library/Logs/Dawn/local-engine.log`（便于排查）。
   - 监听 `applicationWillTerminate` 确保退出 Mac App 时同步 `terminate()` 本地 Python 进程，不留僵尸进程。
   - 若用户尚未安装本地 Python 环境，不崩溃、不弹窗打扰，正常加载云端 Dawn 网页，并在托盘菜单标注「本地技能引擎：未安装」。
3. **安全注入桥接信息至 `WKWebView`**：
   - 使用 `WKUserScript`（`atDocumentStart`、`forMainFrameOnly: true`）在匹配白名单域名的页面注入只读对象：
     ```js
     window.__DAWN_BRIDGE__ = Object.freeze({
       baseUrl: "http://127.0.0.1:8765",
       wsUrl: "ws://127.0.0.1:8765/ws/execution",
       token: "<bridgeToken>",
       platform: "macos"
     });
     ```
4. **菜单栏托盘状态项增强**：
   - 在现有状态栏菜单中增加 3 个轻量项：
     - 状态只读项：`本地技能引擎：运行中 (127.0.0.1:8765)` / `未启动`
     - `重启本地技能引擎`
     - `查看引擎日志`（用 Console/Finder 打开 `~/Library/Logs/Dawn/local-engine.log`）

---

## 6. 模块五：云端前端最小增量改造（严守晨光手账风格）

### 6.1 新增本地桥接 Hook（`src/hooks/useLocalBridge.ts`）
- 优先读取 `window.__DAWN_BRIDGE__`（由 Mac 原生壳注入）。
- **开发调试友好模式**：在 `localhost` 开发环境下，若未通过 Mac 壳打开，支持在设置抽屉的「本地技能桥接」中手动填入开发期 `LOCAL_BRIDGE_TOKEN` 进行纯浏览器联调（生产域名默认由 Mac 壳自动注入，无需用户手填）。
- 启动时与聚焦窗口时轻量探测 `GET http://127.0.0.1:8765/api/health`，暴露 `{ connected, platform, skills, fetchLocal, connectWs }`。
- 连接失败时**完全静默**（绝不弹出刺眼报错），确保纯网页和手机端 0 干扰。

### 6.2 技能入口（克制融入，不破坏现有首页布局）
- 仅当 `GET /api/skills/authorized` 返回至少 1 个已授权技能时显示入口（未授权账户完全无感）：
  1. **顶部导航栏**：在现有导航右侧（设置齿轮左侧）增加一枚轻量胶囊入口 `技能手札`（带一颗极小状态露珠：本地引擎在线时呈鼠尾草绿 `#6B7C6E`，离线时呈暖灰 `#7D746B`）。
  2. **灵动岛自然语言唤起（非侵入）**：在 `DynamicIsland.tsx` 中，当用户快捷输入命中已授权本地技能触发词（如「下载成绩单」）且本地引擎在线时，可在展开态单行快捷胶囊中浮现一枚本地技能胶囊 `⚡ 批量下载成绩单`，点击直接滑出右侧「技能执行与核对抽屉」（不打断原有 FIFO 队列逻辑）。

### 6.3 右侧毛玻璃「技能执行与核对抽屉」（`src/components/skills/SkillDrawer.tsx`）
复用 Dawn 现有的右侧毛玻璃滑出抽屉视觉语言（暖白半透明 + `backdrop-blur-md` + 衬线体标题 + 纯白 18px 圆角浮雕内卡），包含 3 个清晰状态视图：

1. **配置与启动态**：
   - 顶部标注鼠尾草绿隐私徽章：`🔒 纯本地执行 · 密码与成绩单不出本机`。
   - 若本地引擎离线：展示温和引导卡「当前在浏览器模式，请打开 Mac 版 Dawn 桌面端以运行本地技能」。
   - 若在线：折叠/展开「本机教务系统配置」（网址、工号、密码掩码、保存目录、适配模板下拉含 `mock_demo` / `custom`）+ 本次运行参数表单（学年学期、课程/班级关键词、跳过已有文件勾选、显示浏览器窗口勾选）+ 底部炭墨黑主按钮「开始批量下载」。
2. **执行与验证码交互态**：
   - 顶部实时步骤条（启动浏览器 → 校验登录 → 获取清单 → 逐项下载与验算）+ 右上角暖陶红「紧急中止」按钮（调用 `/api/runs/{run_id}/abort`）。
   - **图形验证码弹窗卡（收到 `captcha_required` 时弹出）**：
     - 居中清晰展示本地截取的验证码 PNG 图片 + 「换一张」图标按钮；
     - 4~6 位等宽数字/字母输入框（自动聚焦、支持直接按 Enter 提交）；
     - 底部辅助逃生按钮：「验证码太复杂？切到浏览器手动登录」（触发 `manual_takeover`）。
   - **手动接管等待卡（收到 `manual_takeover_active` 时显示）**：提示用户已在桌面弹出浏览器，点「我已完成登录，继续下载」恢复自动化。
   - 下方实时滚动显示已下载并验算的成绩单条目（每行展示文件名、数据行数如 `42 行`、大小与鼠尾草绿 `✓` 或暖陶红失败原因）。
3. **自动校验通关单与收尾态（收到 `run_completed` 时展示）**：
   - **顶部「自动校验通关单」**：展示 3 枚徽章（通过呈鼠尾草绿 `#6B7C6E`，未通过呈暖陶红 `#D46A43`）：
     - `✓ 目标数量守恒（5/5）`
     - `✓ 零损坏与零伪装 HTML 文件`
     - `✓ 全程本机闭环，未上传云端`
   - 主操作按钮：「在 Finder 中打开成绩单目录」（调 `POST /api/system/open-folder`）；
   - 若存在部分失败项，显示「仅重试失败项」按钮；
   - 可选轻按钮：「记一条完成记录到今日看板」（仅同步脱敏摘要，不传成绩数据）。

---

## 7. 本地模拟教务系统靶场（`local-engine/scripts/mock_jwxt_server.py`）

为了确保 Antigravity 在没有真实学校内网的情况下也能完成 **100% 真实浏览器端到端验收**，必须实现一个零外部依赖的本地模拟教务 Web 服务（FastAPI，运行于 `127.0.0.1:18999`）：
1. **登录页 `/login`**：包含工号框、密码框（默认 `teacher01` / `dawn2026`）、使用 `Pillow` 动态生成的带噪点 4 位字母数字 PNG 图形验证码 `/captcha.png`（点击可刷新）及登录提交按钮。
2. **会话校验**：密码或验证码错误返回清晰红字提示；校验通过种下 `jwxt_session` Cookie 并跳转 `/grades`（用于验证 Playwright 持久化 Cookie 二次免登！）。
3. **成绩单列表页 `/grades`**：支持按学期（如 `2026-2027-1`）和关键词筛选，展示 5 个模拟班级课程（高等数学、大学英语、线性代数、数据结构、大学物理），点击下载返回使用 `openpyxl` 实时生成的真实多行 `.xlsx` 成绩单文件（含模拟表头与 30~45 行假学生成绩）。
4. **反伪装 HTML 异常测试模式**：提供开关（如学期输入 `TEST-CORRUPT`）让其中 1 门课程返回伪装成 `.xlsx` 的 HTML 登录失效页面，专门用于验收 `verifier.py` 的红线拦截与「仅重试失败项」逻辑！

---

## 8. 交付前 8 项端到端验收矩阵

1. **构建检查**：前端 `npm run build` 零错误；`desktop/macos/RelayApp.swift` 编译无报错；`local-engine` Python 依赖清晰无冲突。
2. **多账户技能隔离**：授权账户登录 → 可见「技能手札」及 `batch_download_grades`；未授权账户登录 → 不可见该技能；未授权账户直接查 `user_skills` 返回空数组。
3. **优雅降级**：停止本地 Python 引擎后刷新 Dawn 网页 → 主看板、灵动岛、萌宠 V2 全部 0 报错正常运行，技能抽屉温和提示需启动桌面端。
4. **安全握手校验**：不带 `Bearer Token` 直接请求 `http://127.0.0.1:8765/api/skills` 必须返回 `401`；带正确 Token 正常放行；确认 `secrets.enc` 磁盘文件内不含明文密码。
5. **图形验证码全链路 E2E（对接 `mock_jwxt_server.py`）**：
   - 在抽屉选择 `mock_demo` 并填入 `teacher01` / `dawn2026` → 点「开始批量下载」；
   - 抽屉实时弹出清晰验证码图片 → 故意输错 1 次确认自动刷新重问 → 输入正确验证码成功登录；
   - 自动下载全部 5 份 `.xlsx` 成绩单，抽屉展示每份有效行数与「自动校验通关单」全绿，点「在 Finder 中打开」成功呼出目录。
6. **持久化 Cookie 免登 & 断点续传**：
   - 立刻再次运行同一学期 → 自动跳过账号密码与验证码阶段，且 5 份已存在文件秒级标记 `skipped_existing`。
7. **反伪装 HTML 拦截 & 紧急中止**：
   - 使用 `TEST-CORRUPT` 触发 1 份伪装 HTML 下载 → 确认 `verifier.py` 准确拦截报错、不写入损坏文件、通关单对应断言变暖陶红；
   - 下载中途点击「紧急中止」→ 1 秒内停止下载并安全收尾。
8. **视觉与回归自检**：内置浏览器核查 1440px 与 390px 界面，确认晨光手账风格、萌宠 V2、灵动岛连续输入队列与 Phase 1 模型设置抽屉全部零退化。
