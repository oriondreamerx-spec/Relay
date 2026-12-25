# Relay（中枢）技术需求文档与接口规范 (TRD & API Spec)

## 1. 技术栈选型

- **全栈框架**: Next.js 15 (App Router) + React 19 + TypeScript (Strict Mode)
- **样式系统**: Tailwind CSS v4（严格遵守 `reference/design-tokens.css` 的 UNSLOP 极简桌面规范）
- **图标库**: `lucide-react`（统一 `1.5px` 细线描边，严禁在业务 UI 中使用 Emoji）
- **数据库与实时同步**: Supabase (PostgreSQL + Supabase Realtime)
- **AI SDK**: `@google/genai`（官方新版 Google Gen AI SDK，支持 Structured Outputs）
- **部署与定时任务**: Vercel（免费版自带 HTTPS 与 Cron Jobs）

---

## 2. 推荐项目目录结构

```text
src/
├── app/
│   ├── layout.tsx                      # 全局字体、ThemeProvider、PWA meta
│   ├── page.tsx                        # 主工作台入口（桌面四视图 / 手机双 Tab）
│   ├── login/page.tsx                  # 极简 PIN 码登录页
│   └── api/
│       ├── auth/pin/route.ts           # PIN 鉴权与 HttpOnly Cookie 签发
│       ├── auth/logout/route.ts        # 退出登录
│       ├── stream/route.ts             # 核心：Omni-Stream 调度解析与入库
│       ├── stream/[id]/undo/route.ts   # 核心：事务级一键撤销
│       ├── tasks/[id]/route.ts         # 任务手动微调（勾选、收到推进、设焦点等）
│       ├── tasks/[id]/ics/route.ts     # 生成标准 RFC 5545 .ics 日历文件下载
│       ├── matters/route.ts            # 事项列表与新建（支持从模板展开）
│       ├── people/route.ts             # 协作人列表与别名编辑
│       ├── ai/ping-draft/route.ts      # Gemini Helium 生成微信催办话术
│       ├── ai/weekly-review/route.ts   # Gemini 4 Neon 生成结构化周报
│       ├── ai/extract-template/route.ts# Gemini 4 Neon 抽离 SOP 模板
│       ├── ai/focus-suggest/route.ts   # Gemini 4 Neon 推荐今日焦点
│       └── cron/morning-brief/route.ts # 每日 08:30 巡检任务
├── components/
│   ├── layout/                         # Sidebar, Topbar, MobileNav, ThemeToggle
│   ├── views/                          # TodayView, WaitingView, MattersView, PeopleView
│   ├── stream/                         # OmniStreamBar, ClarificationPopover, UndoToast
│   └── modals/                         # WeeklyReviewModal, TemplateModal, EventHistoryDrawer
├── lib/
│   ├── gemini.ts                       # @google/genai 封装（Helium / Neon 路由）
│   ├── context-assembler.ts            # 活跃上下文装配器
│   ├── patch-executor.ts               # 确定性 Patch 执行与快照/回滚引擎
│   ├── supabase/                       # client.ts (浏览器 Realtime) & admin.ts (服务端写入)
│   ├── auth.ts                         # HMAC Cookie 签发与校验工具
│   └── ics.ts                          # .ics 文件生成器
└── types/
    └── relay.ts                        # 全量 TypeScript 类型定义
```

---

## 3. 安全鉴权设计（单人隐私保护）

- 所有 `/api/*`（除 `/api/auth/pin` 和带 `CRON_SECRET` 的 `/api/cron/*`）以及主页面 `/` 均通过 Next.js `middleware.ts` 拦截。
- 用户在 `/login` 输入 `ACCESS_PIN` 后，服务端校验并通过 `AUTH_COOKIE_SECRET` 签发 HMAC-SHA256 签名的 `HttpOnly; Secure; SameSite=Lax` Cookie（有效期 30 天）。
- Supabase 端采用服务端 `service_role` 在 Next.js API Route 中执行写操作；前端仅使用 `anon` key 配合安全的受控渠道或通过 API Route 拉取数据，并在检测到 Realtime 变更事件时重新拉取当前视图数据（兼顾实时性与安全性）。

---

## 4. 核心 API 契约与实现细节

### 4.1 `POST /api/stream`（核心调度引擎）
- **Request Body**:
  ```json
  {
    "raw_input": "郭老师说接待不用跟进了，另外PPT要加一页教授简历",
    "clarification_override": {
      "selected_task_id": "可选：用户从歧义确认条中点选的 task_id"
    }
  }
  ```
- **执行流程**:
  1. 调用 `assembleActiveContext()` 从 Supabase 查询：
     - 所有 `status in ('todo', 'waiting')` 的 `tasks`（仅提取 `id, title, status, matter_id, person_id, due_time_label, waiting_since, first_seen_date`）
     - 所有 `status = 'active'` 的 `matters`（`id, title`）
     - 所有 `people`（`id, name, aliases`）
  2. 将上下文与 `raw_input` 组装后，调用 **Gemini Helium**（`process.env.GEMINI_HELIUM_MODEL`），通过 `responseMimeType: "application/json"` + `responseSchema` 强制输出结构化 JSON（Schema 见 `prompts/dispatcher-system-prompt.md`）。
  3. 若返回 `needs_clarification === true`，直接返回 HTTP 200 及 `clarification_question` + `clarification_options`，**不修改数据库**。
  4. 若无歧义，进入 `executePatchWithSnapshot()`：
     - **先读后写**：把所有待 `update_task` 的现有行完整读取并存入 `rollback_snapshot.updated_tasks_before`。
     - 执行 `create_matter` / `create_person`（按名称/别名去重）、`create_task`、`update_task`、`append_log`。
     - 将所有本次新插入记录的 ID 分别存入 `rollback_snapshot.created_task_ids`、`created_log_ids`、`created_matter_ids`、`created_person_ids`。
     - 写入一条 `stream_events` 记录并返回 `{ event_id, summary, operations_count, affected_views }`。

### 4.2 `POST /api/stream/[id]/undo`（事务级撤销）
- 读取 `stream_events` 中对应的 `rollback_snapshot`（若 `is_reverted === true` 则幂等返回）。
- 严格按依赖逆序回滚：
  1. 删除 `created_log_ids` 中的 `context_logs`。
  2. 删除 `created_task_ids` 中的 `tasks`。
  3. 将 `updated_tasks_before` 中的旧行数据逐条覆盖还原回 `tasks`。
  4. 若 `created_matter_ids` / `created_person_ids` 下已无其他关联任务，则一并清理。
  5. 更新 `stream_events.is_reverted = true`。

### 4.3 `POST /api/ai/ping-draft`（催办话术）
- **模型**: `GEMINI_HELIUM_MODEL`
- **输入**: `{ task_id, tone?: "polite" | "direct" }`
- **逻辑**: 拉取该任务、关联协作人、所属事项最近 5 条 `context_logs` 以及已等待天数，生成 1~2 句自然、不生硬、可直接发微信的中文催办消息。

### 4.4 `POST /api/ai/weekly-review`（周报生成）
- **模型**: `GEMINI_NEON_MODEL`
- **输入**: `{ start_date, end_date }`
- **逻辑**: 仅拉取 `status = 'done'` 且 `completed_at` 落在区间内的任务（**严格排除 `archived`**），同时拉取活跃事项下周期内的 `context_logs` 和仍处于 `waiting` 的关键卡点，生成结构化 Markdown 周报（包含：核心成果、重点项目进展、下周待推进与风险阻塞）。

### 4.5 `POST /api/ai/extract-template`（SOP 模板沉淀）
- **模型**: `GEMINI_NEON_MODEL`
- **输入**: `{ matter_id }`
- **逻辑**: 读取该事项下所有历史任务（含 `done` 与 `todo`，排除 `archived`），剥离具体人名、具体日期和一次性细节，抽象出通用步骤清单，存为 `matters` 中 `is_template = true` 的模板及其标准子任务。

### 4.6 `GET /api/tasks/[id]/ics`（日历导出）
- 根据任务的 `title`、`due_time`（默认时长 30 分钟）和关联 `matter.title`，生成标准 `text/calendar; charset=utf-8` 响应头与 `.ics` 文件内容，供 macOS/iOS/Windows 日历一键导入。

---

## 5. 视觉与交互规范（UNSLOP 桌面美学）

必须严格遵循 `reference/design-tokens.css`：
- **零 AI 味**：禁止任何渐变背景、霓虹发光阴影、大面积彩色徽章或业务 Emoji。
- **高信息密度**：列表行高紧凑（`36px ~ 44px`），所有数字（等待天数、进度比、时间点）强制应用 `font-variant-numeric: tabular-nums`。
- **双主题切换**：默认哑光石墨暗色（`dark`），右上角一键切换纸张暖浅色（`light`），偏好存入 `localStorage`。
- **键盘优先**：全局支持 `Cmd/Ctrl + K` 聚焦底部 Omni-Stream 输入框，`Cmd/Ctrl + Enter` 提交，`1/2/3/4`（非输入状态下）快速切换四个核心视图。
