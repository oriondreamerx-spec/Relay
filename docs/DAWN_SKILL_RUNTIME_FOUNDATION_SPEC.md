# Dawn（晨光）本地技能运行时完整底座规范（L1 + L2 + L3 封口版 v1.1）

> **文档定位**：本文档为面向 **Google Antigravity** 的**唯一权威底座规范**（取代此前所有 Phase 2 / Phase 3A 分散文档）。目标是：
> 1. **彻底审计并清理 Phase 2 中耦合过早的具体业务技能（`batch_download_grades` 及模拟教务靶场）**，让底座回归 100% 纯净、业务无关；
> 2. **一次性完整封齐 L1（本地确定性文件/公文/主数据/Diff）、L2（Playwright 持久会话/回读/验证码闭环）、L3（完整 macOS 原生 GUI 8 大原子桥接 + 50ms 物理急停 + Python 视觉定位封装）以及 `ctx.llm`（本地引擎直连云端文本/视觉模型）**；
> 3. **取消过度严苛的隔离锁**：不强加 `local_only` 云端拦截或 `blocked_columns` 敏感列熔断器，让所有技能默认顺畅调用云端文本模型与视觉模型（仅将账号密码、Cookie 与 API Key 安全存于本机）；
> 4. **升级前端为完全 Schema 驱动的通用技能交互协议 + 内置「底座能力自检台」**，确保未来接入任何真实技能只需新增独立插件目录，零修改底座代码。

---

## 1. 整体架构与设计铁律

```text
┌───────────────────────────────────────────────────────────────────────────┐
│  Layer 1：云端 Dawn 统一工作台（Next.js 15 + React 19 + Supabase）          │
│  ├── Phase 1 核心业务 100% 保持原样（多账户 RLS / 4 槽位模型 / 萌宠 V2 / 灵动岛）│
│  ├── 账户级技能授权：`GET /api/skills/authorized`（读取 user_skills RLS）   │
│  ├── `useLocalBridge`：无感探测 window.__DAWN_BRIDGE__ + 127.0.0.1:8765    │
│  ├── 通用 Schema 驱动抽屉（SkillDrawer.tsx）：零业务硬编码，支持动态表单、   │
│  │     验证码、一秒消歧、红线通关单、溯源高亮、Diff 对比、进度与急停         │
│  └── 内置「底座能力自检台」（FoundationDiagnosticsPanel.tsx）：             │
│        一键验证 L1 / L2 / L3 原子能力、云端文本&视觉模型、主数据与 Mac 权限  │
└───────────────────────────────▲───────────────────────────────────────────┘
                                │ 1. WKUserScript 注入 DAWN_BRIDGE_TOKEN
                                │ 2. HTTPS 网页直连 127.0.0.1:8765 (Bearer + PNA)
┌───────────────────────────────▼───────────────────────────────────────────┐
│  Layer 2：macOS 原生薄壳（desktop/macos/RelayApp.swift · Cocoa + WKWebView）│
│  ├── 保留既有：菜单栏托盘、SFSpeechRecognizer 原生语音、快捷键拦截           │
│  ├── LocalEngineSupervisor：生成 32B Token，托管 Python 引擎启停与日志      │
│  ├── DawnDragWebView：原生拦截 Finder 拖放，透传真实本地 POSIX 文件路径      │
│  ├── EmergencyStopMonitor：CGEventTap 50ms 物理急停（Esc / L3 物理鼠标移动） │
│  └── NativeGuiBridge（仅监听 127.0.0.1:<native_port> · 纯原子无业务逻辑）：   │
│        permissions / open-privacy-settings / activate-app / ax-tree /     │
│        ax-assert / ax-action / input-action(含剪贴板安全粘贴) / capture-window│
└───────────────────────────────▲───────────────────────────────────────────┘
                                │ Localhost REST + Bearer Token
┌───────────────────────────────▼───────────────────────────────────────────┐
│  Layer 3：本地 Python 技能运行时引擎（local-engine/ · Python 3.12 + FastAPI）│
│  ├── 统一安全核心：Bearer 鉴权 / Origin 白名单 / Fernet 本机凭证保险箱       │
│  ├── 统一运行容器（SkillRunner + SkillContext `ctx`）：                     │
│  │     ├── ctx.llm：直连用户配置的云端文本模型（DeepSeek / 千问 / Gemini）  │
│  │     ├── ctx.l1：Excel/CSV 读写 · docxtpl 模板注入与回读 · 反假下载校验   │
│  │     │           · Snapshot Diff · 本地主数据字典 (`truth_catalog/`)      │
│  │     ├── ctx.l2：Playwright 持久化浏览器 · pre_action_assert · 回读比对   │
│  │     │           · 图形验证码人机闭环 + 无缝切可见浏览器人工接管            │
│  │     ├── ctx.l3：macOS 8 大原生原子调用 · Vision Grounder 视觉定位封装    │
│  │     │           · smart_click (AX 语义优先 -> 视觉定位兜底) · 急停守卫    │
│  │     ├── ctx.ui：实时步骤进度 · 一秒消歧挂起 · 验证码挂起 · 红线过目挂起   │
│  │     └── ctx.secrets：本机加密键值存取（~/.dawn/secrets.enc）             │
│  ├── 技能插件注册器：动态扫描 local-engine/skills/<skill_id>/skill.yaml     │
│  └── 内置原子体检模块（diagnostics.py）：零业务依赖端到端验真 L1 / L2 / L3   │
└───────────────────────────────────────────────────────────────────────────┘
```

### 不可逾越的 6 条硬性约束
1. **彻底剥离 Phase 2 的早产业务技能**：删除 `local-engine/skills/batch_download_grades/`、`local-engine/scripts/mock_jwxt_server.py`、`local-engine/scripts/calibrate_jwxt.py`，清除 `SkillDrawer.tsx` 中所有硬编码的“教务系统/成绩单”专用字段与分支，确保代码库是**纯粹、通用的技能运行时底座**。
2. **Swift 壳严禁写业务逻辑**：`NativeGuiBridge.swift` 只暴露无状态、确定性的 8 个原子接口（读、截、激活、点、贴、停）；所有重试策略、视觉定位、前置断言编排、红线审核全部留在 Python 层（方便未来无缝平替为 Windows 壳）。
3. **默认畅通云端 AI + 务实安全底线**：
   - 不强制设置 `local_only` 物理阻断或 `blocked_columns` 敏感列扫描熔断，所有技能默认可自由调用 `ctx.llm`（云端文本模型）与 `ctx.l3.vision_locate`（云端视觉模型）。
   - 保持务实安全底线：用户第三方网站账号密码、API Key 仅加密存于本机 `~/.dawn/secrets.enc`（权限 `0600`），浏览器 Cookie 仅存本机 `~/.dawn/browser_profiles/`，绝不上传至 Supabase 或大模型 Prompt。
4. **物理急停拥有最高否决权**：当 `EmergencyStopMonitor` 被触发冻结（`frozen = true`）时，`NativeGuiBridge` 的所有写操作接口（`ax-action`、`input-action`、`activate-app`）必须在内核层直接返回 HTTP `423 Locked`，直到当前任务彻底中止并开启下一次运行才自动解冻。
5. **严禁破坏既有 Dawn 体验**：严禁调用 `unslop` skill；100% 保持 Dawn 晨光手账视觉（`#FAF6F0` / `#FFFFFF` / `#D46A43` / `#E5A24B` / `#6B7C6E` / `#1F1C18`）、萌宠 V2（3 只透明底 PNG 伙伴）、Phase 1 多账户与 4 槽位模型切换，以及 `DynamicIsland.tsx` 的 FIFO 连续输入队列和 10 秒撤销。
6. **优雅降级**：手机端/纯网页端无本地引擎时静默隐藏本地能力零报错；macOS 未授「辅助功能/屏幕录制」权限时严禁崩溃，L1 与 L2 照常 100% 可用，仅在 L3 体检和权限卡温和引导开启。

---

## 2. Step 0：Phase 2 历史代码审计与清理清单

Antigravity 动手改造前，必须先核查并清理以下 Phase 2 遗留内容：
1. **删除早产业务技能与测试靶场**：
   - 移除 `local-engine/skills/batch_download_grades/`（保留空的 `local-engine/skills/` 目录及 `.gitkeep`，供后续正式技能插件热插拔）；
   - 移除 `local-engine/scripts/mock_jwxt_server.py` 与 `local-engine/scripts/calibrate_jwxt.py`（如有可复用的通用工具逻辑，先抽离进 `local-engine/app/capabilities/` 再删除）；
   - 移除过期文档 `docs/PHASE2_*`、`docs/PHASE3A_*`（如存在），仅保留 `docs/DAWN_SKILL_RUNTIME_FOUNDATION_SPEC.md` 与 `docs/SKILL_AUTHORING_SDK_GUIDE.md`。
2. **清理前端硬编码**：
   - 检查 `SkillDrawer.tsx`、`DynamicIsland.tsx` 和顶部导航栏，移除任何写死 `batch_download_grades`、`jwxt_login_url`、`教务系统` 字样的专用 JSX 分支，统一重构为**完全由 `skill.yaml` Schema + WS 通用事件驱动**的渲染器。
3. **保留并复用 Phase 2 的优秀底座成果**：
   - 保留 `public.user_skills` 表与 `GET /api/skills/authorized`；
   - 保留 `RelayApp.swift` 既有的 Sidecar 启停骨架与 `WKUserScript` 令牌注入思路，并按本规范第 3 节完善升级；
   - 保留 `useLocalBridge.ts` 探测链路并补齐拖放、一秒消歧、急停与自检接口封装。

---

## 3. macOS 原生薄壳完整封口规范（`desktop/macos/`）

建议在 `desktop/macos/` 下保持结构清晰（可拆分多 `.swift` 文件并同步更新构建脚本，确保一键编译通过），完整交付 4 大组件：

### 3.1 `LocalEngineSupervisor.swift`（Sidecar 托管与双令牌注入）
- App 启动时通过 `SecRandomCopyBytes` 生成 32 字节十六进制 `bridgeToken`（同时用于保护 Python 引擎 `8765` 与 Swift 原生桥接服务 `nativePort`）。
- 优先启动内嵌的 `NativeGuiBridge`（监听 `127.0.0.1` 自动分配空闲端口或固定 `18766`，记为 `nativePort`）。
- 再通过 `Foundation.Process` 启动 Python `local-engine/run.py`，注入环境变量：
  - `DAWN_BRIDGE_TOKEN=<bridgeToken>`
  - `DAWN_ENGINE_PORT=8765`
  - `DAWN_NATIVE_BRIDGE_URL=http://127.0.0.1:<nativePort>`
  - `DAWN_ALLOWED_ORIGINS`（包含 `http://localhost:3000`、`http://127.0.0.1:3000`、`https://relay-two-alpha.vercel.app` 及用户自定义域名）
- 退出 App（`applicationWillTerminate`）时干净终止 Python 子进程；菜单栏托盘保留显示引擎状态、重启引擎、查看日志（`~/Library/Logs/Dawn/local-engine.log`）。
- 通过 `WKUserScript` 仅向白名单域名注入只读 `window.__DAWN_BRIDGE__`（含 `baseUrl`、`wsUrl`、`token`、`platform: "macos"`、`nativeAvailable: true`）。

### 3.2 `DawnDragWebView.swift`（原生真实文件路径拖放）
- 继承 `WKWebView`，注册 `registerForDraggedTypes([.fileURL])`：
  - `draggingEntered` → 派发 `window.dispatchEvent(new CustomEvent('dawn:file-drag-enter', { detail: { count, extensions } }))`
  - `draggingExited` / `draggingEnded` → 派发 `dawn:file-drag-leave`
  - `performDragOperation` → 提取全部真实 POSIX 路径 `[String]`，派发 `dawn:file-drop`（`detail: { paths }`），返回 `true`。

### 3.3 `EmergencyStopMonitor.swift`（50ms 全局物理急停）
- 提供状态控制：`arm(mode: "l2" | "l3")`、`disarm()`、`isFrozen()`、`resetFreeze()`。
- **平时（`armed == false`）完全不拦截任何键鼠事件**；仅当 Python 引擎调用 `POST /native/estop/arm` 时开启 `CGEvent.tapCreate` 监听（无辅助功能权限时静默降级不崩溃）：
  - **条件 1（L2 & L3 生效）**：按下 `Esc` 键（keyCode `53`）；
  - **条件 2（仅 L3 生效）**：检测到非本进程注入的物理鼠标位移 `hypot(dx, dy) > 45.0`（利用 `CGEventField.eventSourceUserData` 给本进程合成事件打上专属魔数标签 `0x4441574E` `"DAWN"`，凡不带该标签的鼠标移动即视为人类物理接管！）。
- **50ms 触发动作**：
  1. 瞬间置位原子锁 `frozen = true`（立即阻断 `NativeGuiBridge` 所有写操作）；
  2. 立即向 `http://127.0.0.1:8765/api/runs/emergency-stop` 发送中止请求；
  3. 在主线程向 `WKWebView` 派发 `dawn:emergency-stop` 事件。

### 3.4 `NativeGuiBridge.swift`（完整 8 大 L3 原子接口 · `127.0.0.1:<nativePort>`）
基于 `Network.framework`（`NWListener` 绑定 `.ipv4(.loopback)`）实现极轻量 HTTP JSON 服务，**所有请求强制校验 `Authorization: Bearer <bridgeToken>`**，严格只做原子能力：

| 端点 | 方法 | 入参 & 返回契约 | 安全与实现要点 |
| :--- | :--- | :--- | :--- |
| `/native/permissions` | `GET` | 返回 `{ accessibility: bool, screen_recording: bool, estop_armed: bool, estop_frozen: bool }` | 调用 `AXIsProcessTrusted()` 与 `CGPreflightScreenCaptureAccess()` |
| `/native/open-privacy-settings` | `POST` | `{ target: "accessibility" \| "screen_recording" }` | 打开 macOS 系统设置的辅助功能或屏幕录制隐私授权页 |
| `/native/estop/arm` & `/native/estop/disarm` | `POST` | `{ mode: "l2" \| "l3" }` / `{}` | 运行开始前 arm 并 resetFreeze；结束时 disarm |
| `/native/activate-app` | `POST` | `{ bundle_id?: string, app_name?: string, wait_ms?: int }` → `{ ok, app_name, bundle_id, pid, window_title, bounds: { x, y, width, height } }` | 通过 `NSRunningApplication` 激活置顶；若 `estop_frozen` 返回 `423` |
| `/native/ax-tree` | `POST` | `{ pid?: int, max_depth?: int(默认4), max_nodes?: int(默认120), roles?: [string] }` → `{ app_name, window_title, bounds, nodes: [{ node_id, role, subrole, title, description, value, enabled, focused, frame, actions }] }` | 读取当前前台或指定 PID 应用主窗口的 `AXUIElement` 树，过滤零尺寸隐藏节点，分配可寻址 `node_id` 路径 |
| `/native/ax-assert` | `POST` | `{ app_name_contains?: string, window_title_contains?: string, must_exist?: [{ role?, title_contains?, value_contains? }] }` → `{ passed: bool, actual_app, actual_window_title, matched_count, failures: [string] }` | 供技能在执行不可逆操作前做语义前置断言 |
| `/native/ax-action` | `POST` | `{ pid?: int, node_path?: string, match?: { role?, title?, title_contains?, index? }, action: "press" \| "set_value" \| "focus" \| "read_value", value?: string, readback_verify?: bool }` → `{ ok, action, readback_value?, readback_matched? }` | 若 `estop_frozen` 返回 `423`；执行 `AXPress` 或 `AXSetValue`；若 `readback_verify=true` 立即回读校验 |
| `/native/input-action` | `POST` | 支持 4 种原子 `action`：<br>1. `click` / `double_click` / `right_click`: `{ rx, ry, use_front_window: true }`（窗口内归一化相对坐标 `0.0~1.0`，自动结合实时窗口 `bounds` 换算屏幕绝对坐标）<br>2. `scroll`: `{ rx, ry, dx, dy }`<br>3. `hotkey`: `{ keys: ["cmd", "f"] }`<br>4. `paste_text`: `{ text: string, restore_clipboard?: bool(默认true) }` | 若 `estop_frozen` 返回 `423`；所有合成 `CGEvent` 均打上魔数标签 `0x4441574E` 避免误触急停；**`paste_text` 必须先备份 `NSPasteboard.general` 原内容 → 写入文本 → 模拟 `⌘V` → 延时 120ms → 恢复原剪贴板**，确保中文输入 100% 稳定且不破坏用户剪贴板 |
| `/native/capture-window` | `POST` | `{ pid?: int, app_name?: string, max_width?: int(默认1440) }` → `{ ok, app_name, window_title, bounds: { x, y, width, height }, image_width, image_height, image_base64 }` | 使用 macOS 12.3+ `ScreenCaptureKit` 仅截取指定单个目标窗口；无录屏权限时返回 `403 { code: "SCREEN_RECORDING_PERMISSION_REQUIRED" }` |

---

## 4. 本地 Python 技能运行时完整底座规范（`local-engine/`）

### 4.1 清晰的底座目录结构（业务无关、极简精炼）
```text
local-engine/
├── requirements.txt
├── run.py                                      # 启动入口（读 DAWN_BRIDGE_TOKEN / PORT / NATIVE_URL）
├── app/
│   ├── __init__.py
│   ├── main.py                                 # FastAPI 主程序、CORS + PNA + Bearer 鉴权、WS 广播
│   ├── config.py                               # ~/.dawn/ 目录结构、白名单 Origin
│   ├── security.py                             # Fernet 本地凭证保险箱（~/.dawn/secrets.enc）
│   ├── models.py                               # 全套 Pydantic 强类型模型（Skill / Run / WS / Assertion / Diff）
│   ├── registry.py                             # 动态扫描 skills/*/skill.yaml 注册插件
│   ├── runner.py                               # 通用技能调度器：并发锁、Abort/E-Stop、WS 推送、人机挂起 Future
│   ├── sdk.py                                  # BaseSkillExecutor 与 SkillContext（注入 ctx.llm/l1/l2/l3/ui/secrets）
│   ├── diagnostics.py                          # 内置 L1 / L2 / L3 & AI 原子能力体检引擎（零业务依赖自测）
│   └── capabilities/
│       ├── __init__.py
│       ├── ai_client.py                        # 统一云端文本 & 视觉模型客户端（DeepSeek / Qwen / Gemini / 自定义）
│       ├── l1_files.py                         # Excel 智能表头读写、docxtpl 硬注入与回读、反假下载校验、原子重命名
│       ├── l1_truth_catalog.py                 # ~/.dawn/truth_catalog/ 通用 CSV/JSON 字典加载、别名与重名消歧、教学历换算
│       ├── l1_diff.py                          # 本地快照存取与结构化 Diff 计算（old -> new）
│       ├── l2_browser.py                       # Playwright 持久化上下文、pre_action_assert、readback_verify、验证码与人工接管闭环
│       ├── l3_gui.py                           # 调用 Swift NativeGuiBridge 全部 8 个原子接口的异步客户端 + smart_click
│       └── l3_vision_grounder.py               # Python 视觉定位封装（基于 ai_client 的 vision 槽位）
├── skills/
│   └── .gitkeep                                # 纯净技能插件目录（底座封口阶段不预埋具体业务技能）
├── templates/
│   └── skill_blueprint/
│       └── skill.yaml                          # 蓝图参考
└── scripts/
    └── self_test.py                            # 命令行一键跑通 L1 / L2 / L3 底座体检脚本
```

### 4.2 云端文本 & 视觉模型统一客户端（`ctx.llm` · `app/capabilities/ai_client.py`）
- **配置存储**：本机 AI 槽位配置存 `~/.dawn/ai_config.json`（含 `text_fast`、`text_smart`、`vision` 三个槽位的 `{ provider, model, base_url }`），各厂商 API Key 加密存于 `~/.dawn/secrets.enc`。
- **兼容厂商**：与 Phase 1 保持同源协议——支持 **DeepSeek**、**阿里云百炼（通义千问 `qwen-plus` / `qwen-max` / `qwen-vl-max`）**、**Gemini（原生 `google-genai`）** 与 **自定义 OpenAI 兼容接口**。
- **核心方法**：
  - `await ctx.llm.generate_text(system_prompt, user_prompt, tier="fast"|"smart")`
  - `await ctx.llm.generate_structured(system_prompt, user_prompt, response_model: type[BaseModel], tier="fast"|"smart")`：内置剥离 DeepSeek `<think>` 标签 + Markdown 围栏清洗 + Pydantic 强校验 + 失败静默重试 1 次。
  - `await ctx.llm.analyze_image(image_base64, prompt, response_model=None)`：调用 `vision` 槽位进行截图理解或信息提取。
- **零摩擦原则**：只要 `skill.yaml` 未显式设置 `allow_cloud_ai: false`，技能在任何阶段均可自由调用 `ctx.llm` 与 `ctx.l3.vision_locate`。

### 4.3 L1 原子能力层（`ctx.l1`）详细契约
1. **`l1_files.py`**：
   - `read_spreadsheet(path, expected_headers=None, max_header_scan=10)`：自动跳过顶部标题行定位真实表头，返回 `{ header_row_index, headers, rows: [{ row_number, data }], title_lines }`（自带精确行号 `row_number` 便于溯源高亮）。
   - `write_spreadsheet(headers, rows, output_path, highlight_rules=None)`：原子写入 `.tmp` 后重命名，带清晰表头样式。
   - `render_docx_template(template_path, output_path, hard_fields, soft_fields=None, verify_readback=True)`：用 `docxtpl` 注入刚性事实字段（并可配合 `ctx.llm` 生成的柔性表述段）；当 `verify_readback=True` 时，用 `python-docx` 回读生成文件确认全部刚性值真实写入。
   - `verify_downloaded_file(path, allowed_extensions, min_bytes=256, reject_html=True)`：校验体积、拦截伪装成表格/PDF 的 HTML 报错页、校验文件头魔数（`.xlsx` ZIP / `.xls` OLE2 / `.pdf` `%PDF-`）并在 `.xlsx` 时统计工作表与非空行数。
2. **`l1_truth_catalog.py`**：
   - 管理 `~/.dawn/truth_catalog/` 下任意 `.csv` / `.json` 文件，支持热重载与 Finder 打开。
   - `resolve_entity(csv_filename, query, name_col="name", aliases_col="aliases")`：返回 `{ status: "exact" | "ambiguous" | "not_found", match?, candidates: [{ label, value, record }] }`。
   - `resolve_calendar_date(date_str, calendar_file="school_calendar.json")`：精确换算教学周次、中文星期与节假日状态。
3. **`l1_diff.py`**：
   - `compare_and_save(namespace, key, current_payload, commit=False)`：对比上次已提交快照，输出 `[{ field, label, old_value, new_value, kind }]`。

### 4.4 L2 原子能力层（`ctx.l2`）详细契约
封装在 `app/capabilities/l2_browser.py` 中，提供 `async with ctx.l2.session(profile_name, headed=False) as browser:`：
1. **持久化登录态**：数据保存在 `~/.dawn/browser_profiles/<profile_name>/`，自动复用 Cookie。
2. **`pre_action_assert(page, url_contains=None, visible_selectors=None)`**：动作前校验页面与目标控件就绪，未命中抛清晰 `PreActionAssertError`。
3. **`fill_and_readback(page, selector_to_value: dict)`**：逐字段填充后强制读取 `input_value()` / `text_content()` 与源数据逐字比对，100% 匹配才通过。
4. **`download_and_verify(page, trigger_coro, dest_dir, filename, allowed_extensions=None)`**：封装 `page.expect_download()` + `.tmp` 落盘 + `ctx.l1.verify_downloaded_file` + 原子重命名。
5. **`handle_captcha_or_takeover(page, image_selector, input_selector, submit_selector, logged_in_selector, refresh_selector=None, error_selector=None)`**：
   - 自动判断 `logged_in_selector`（已登录直接跳过）；
   - 截验证码图推 `ctx.ui.request_captcha(image_base64)` → 支持换一张、输错重问、以及**一键无缝切换可见浏览器人工接管（关闭 headless、同 `user_data_dir` 重开 `headless=False`、等用户点「我已完成登录」后校验 `logged_in_selector` 续跑）**！

### 4.5 L3 原子能力层 + Python 视觉定位封装（`ctx.l3`）详细契约
1. **原生原子客户端（`app/capabilities/l3_gui.py`）**：
   - 完整异步封装 Swift `NativeGuiBridge` 的 8 个接口：`get_permissions()`、`open_privacy_settings(target)`、`activate_app(...)`、`ax_tree(...)`、`ax_assert(...)`、`ax_action(...)`、`click_relative(rx, ry)`、`double_click_relative(rx, ry)`、`scroll(rx, ry, dx, dy)`、`hotkey(keys)`、`paste_text(text)`、`capture_window(...)`。
   - 任何写操作收到 Swift 返回 `423 Locked` 时，立即抛出 `EmergencyStopTriggeredError` 干净中止技能，绝不重试抢鼠标。
2. **Python 视觉定位封装（`app/capabilities/l3_vision_grounder.py`）**：
   - 直接调用 `ai_client.py` 的 `vision` 槽位（`qwen-vl-max` / `gemini` / 自定义视觉模型）。
   - **`vision_locate(image_base64, target_description, min_confidence=0.80)`**：
     - 发送高精准定位 Prompt，强制返回 JSON：
       ```json
       {
         "found": true,
         "rx": 0.482,
         "ry": 0.135,
         "confidence": 0.94,
         "box": [0.44, 0.11, 0.52, 0.16],
         "reason": "顶部搜索输入框，内有灰色占位字“搜索”"
       }
       ```
     - 经过 JSON 清洗与 Pydantic 校验（校验 `0.0 <= rx, ry <= 1.0`）；若 `found == false` 或 `confidence < min_confidence`，拒绝盲点并返回定位失败原因。
   - **统一高阶原语 `ctx.l3.smart_click(app_name, ax_match=None, vision_desc=None, min_confidence=0.80)`**：
     1. 先调用 `activate_app(app_name)` 并校验窗口就绪；
     2. 若提供 `ax_match`，优先走 `ax_action(action="press")`（零像素依赖、最快最稳）；
     3. 若 AX 未命中或控件不响应，且提供 `vision_desc`，自动 `capture_window` → `vision_locate` → 置信度达标后调 `click_relative(rx, ry)`。

### 4.6 通用人机协作上下文（`ctx.ui`）与本地 REST / WS 契约
- `ctx.ui.step(step_id, label, status, progress?, detail?)` → 推送 `step_update`
- `await ctx.ui.disambiguate(field, question, options)` → 推送 `disambiguate_required` 唤醒底部灵动岛单行消歧胶囊（最多 3 项），挂起等待 `POST /api/runs/{run_id}/disambiguate`
- `await ctx.ui.request_captcha(image_base64, attempt, hint)` → 推送 `captcha_required` 唤醒抽屉验证码卡片，挂起等待 `POST /api/runs/{run_id}/captcha`
- `await ctx.ui.request_human_review(assertions, preview_blocks, diffs, editable_soft_fields)` → 推送 `review_ready`，将任务置为 `awaiting_review`，等待 `POST /api/runs/{run_id}/commit`（后端强制校验全部 `hard_block` 断言通过，否则返 `409 Conflict`）
- **核心本地端点**（监听 `127.0.0.1:8765`，全量 Bearer Token + CORS + `Access-Control-Allow-Private-Network: true`）：
  - `GET /api/health`
  - `GET /api/skills`、`GET/PUT /api/skills/{id}/config`、`POST /api/skills/{id}/run`
  - `POST /api/runs/{run_id}/captcha`、`POST /api/runs/{run_id}/disambiguate`、`POST /api/runs/{run_id}/commit`、`POST /api/runs/{run_id}/abort`、`POST /api/runs/emergency-stop`、`GET /api/runs/{run_id}`
  - `POST /api/island/match-drop` & `POST /api/files/stage-local`
  - `GET /api/truth-catalog/summary`、`POST /api/truth-catalog/reload`、`POST /api/truth-catalog/open-folder`
  - `GET/PUT /api/ai/config`、`POST /api/ai/test`（配置并测试本地引擎直连的文本与视觉模型，支持 `text_fast` / `text_smart` / `vision`）
  - `GET /api/native/permissions`、`POST /api/native/open-privacy-settings`
  - `POST /api/diagnostics/run`（支持 `{ scope: "all" | "l1" | "l2" | "l3_readonly" | "l3_interactive" | "ai" }`）
  - `POST /api/system/open-folder`
  - `WS /ws/execution?token=...`

---

## 5. 云端前端通用化改造（零业务硬编码 · 严守 Dawn 晨光手账风格）

1. **顶部入口与空状态**：
   - 当本机引擎在线或 `user_skills` 有授权技能时，在导航栏右侧展示克制的 `技能手札` 入口（带状态露珠）；若当前账户尚未安装任何具体业务技能，抽屉展示纯净优雅的空状态：「底座引擎已就绪（L1 / L2 / L3 在线）· 尚未挂载专属技能」，并提供快捷入口打开「底座能力体检台」。
2. **完全 Schema 驱动的 `SkillDrawer.tsx`**：
   - **严禁出现任何特定行业/教务硬编码**；所有配置表单与运行参数表单统一通过 `SchemaFormRenderer` 根据 `skill.yaml` 的 `local_config_schema` / `run_params_schema` 动态生成。
   - 统一渲染 WS 推送的通用阶段：实时步骤条 + 紧急中止按钮、图形验证码卡片（含刷新与手动接管）、**通用红线过目视图（顶部自动校验通关单 + 硬断言失败锁死提交按钮 + 衬线体溯源高亮预览 + Diff 对比卡 + 可编辑柔性段落）**、以及完成后的交付文件列表与 Finder 打开按钮。
3. **灵动岛增量兼容（`DynamicIsland.tsx` — 不动 FIFO 队列）**：
   - 保留现有全部交互与连续输入队列；
   - 仅保留 3 个底座级通用联动：① 文件拖放暖琥珀投放态（`dawn:file-drag-enter` / `dawn:file-drop` → 调 `/api/island/match-drop`）；② 通用一秒消歧态（收到 WS `disambiguate_required` 展开单行最多 3 枚胶囊）；③ 物理急停轻提示条（收到 `dawn:emergency-stop` / WS `emergency_stopped`）。
4. **内置「底座能力体检台」（`FoundationDiagnosticsPanel.tsx`，挂载于设置抽屉或技能抽屉的「引擎与体检」Tab）**：
   - **权限与安全状态区**：实时展示 Mac 本地引擎连通状态、辅助功能权限（50ms 急停 & L3 操控）、屏幕录制权限（L3 单窗口截图），未授权时提供一键「前往 macOS 系统设置」按钮。
   - **本地引擎 AI 通道配置区**：配置本地技能调用的文本模型（如 DeepSeek / 千问 / Gemini）与视觉模型（如 `qwen-vl-max` / Gemini），支持填入 Key 并一键「测试文本与视觉模型」。
   - **本地主数据字典区**：显示 `~/.dawn/truth_catalog/` 文件数量，提供「打开目录」与「热重载」。
   - **一键分层自检按钮**：
     - `体检 L1（表格/Word硬注入/主数据/Diff）`
     - `体检 L2（Playwright 持久会话/断言/回读/反HTML假文件）`
     - `体检 L3 只读（权限/窗口激活/AX树/前置断言/单窗口截图/急停锁）`
     - `体检 L3 交互（可选：在临时 TextEdit 窗口实测安全剪贴板粘贴与回读）`
     - `体检 AI 通道（文本结构化输出 + 视觉定位模型连通）`
     - 逐项输出耗时与鼠尾草绿 `✓` / 暖陶红排查建议，不留任何临时垃圾文件。

---

## 6. 交付前 9 项完整底座封口验收矩阵

1. **彻底去业务化核查**：确认旧的 `batch_download_grades` 硬编码和模拟教务靶场已彻底清除；`npm run build`、Swift 编译与 Python 启动全部零报错。
2. **基础安全握手验证**：无 Bearer Token 访问 `127.0.0.1:8765` 与 Swift `NativeGuiBridge` 均返回 `401`；确认 `~/.dawn/secrets.enc` 磁盘密文不含明文密码/Key。
3. **L1 全自动体检通过**：通过 `/api/diagnostics/run (scope="l1")` 与 `scripts/self_test.py` 验证：Excel 智能跳行表头读取、`docxtpl` 刚性硬注入 + `python-docx` 回读一致、防 HTML 假文件检测、`truth_catalog` 重名歧义返回、以及 Snapshot Diff 计算全部通过且自动清理临时文件。
4. **L2 全自动体检通过**：通过内置临时回环测试页验证 Playwright 持久化 Cookie 二次免登、`pre_action_assert`、`fill_and_readback` 逐字回读、真下载校验与反伪装 HTML 拦截全部通过。
5. **L3 完整原子能力体检通过（只读 + 操控）**：
   - 验证 `/native/permissions`、`activate-app`、`ax-tree`（返回清晰结构化控件列表）、`ax-assert` 与 `capture-window`（单窗口非全屏 PNG）；
   - 验证 `ax-action` 与 `input-action`（含 `paste_text` 粘贴中文并自动恢复原剪贴板内容）。
6. **50ms 物理急停与 423 锁定验证**：激活 `estop/arm` → 触发急停（按 `Esc` 或模拟急停端点）→ 验证 `NativeGuiBridge` 立即对所有写操作返回 `423 Locked`、Python 正在运行的模拟循环在 200ms 内中止、前端灵动岛浮现急停提示。
7. **云端文本 (`ctx.llm`) 与 L3 视觉定位封装验证**：验证 `ai_client.py` 的 DeepSeek `<think>` 标签剥离与 Pydantic 结构化解析、`l3_vision_grounder.py` 的坐标 `[0, 1]` 校验与低置信度（`< 0.80`）拒绝盲点保护，以及 `smart_click`（AX 优先 → 视觉兜底）畅通降级逻辑单元测试全部通过。
8. **通用 UI 与拖放验证**：验证 Finder 拖放真实路径透传至前端灵动岛（暖琥珀投放态）；验证非 Mac 浏览器/离线本地引擎时 Dawn 主看板 0 报错优雅降级。
9. **Phase 1 零退化回归**：在 1440px 与 390px 检查首页、晨光手账视觉、萌宠 V2、灵动岛 FIFO 连续输入队列及 Phase 1 多账户/4 槽位模型切换全部零退化。
