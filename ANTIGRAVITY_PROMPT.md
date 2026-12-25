# Google Antigravity 分阶段开发启动指令

请将本文件夹完整导入 Google Antigravity 工作区后，**按 Phase 1 -> Phase 2 -> Phase 3 顺序**依次发送给 Antigravity。每完成一个 Phase，先本地 `npm run dev` 验收通过，再进入下一个 Phase。

---

## Phase 1：项目骨架、数据库对接、PIN 鉴权与双模型核心大脑

> 直接复制以下内容发给 Antigravity：

```text
请先通读当前工作区内的全部规范文档：
- `docs/PRD_AND_AGENT_ARCH.md`
- `docs/TRD_AND_API_SPEC.md`
- `prompts/dispatcher-system-prompt.md`
- `supabase/schema.sql`
- `.env.local.example`

现在开始执行 **Phase 1（工程底座与核心智能体引擎）**，请完成以下任务：
1. 初始化 Next.js 15 (App Router) + TypeScript + Tailwind CSS 项目，安装 `@google/genai`、`@supabase/supabase-js`、`lucide-react`。
2. 实现 `src/lib/gemini.ts`：封装官方 `@google/genai` SDK，严格使用环境变量 `GEMINI_HELIUM_MODEL`（高频调度与话术）和 `GEMINI_NEON_MODEL`（深度总结与模板抽离），严禁硬编码旧版模型名称。
3. 实现单人极简 PIN 登录页（`/login`）、`/api/auth/pin` 及 `middleware.ts` 路由保护。
4. 实现核心上下文装配器 `src/lib/context-assembler.ts`、核心调度接口 `POST /api/stream`（强制使用 `prompts/dispatcher-system-prompt.md` 中的 System Prompt 与 JSON Schema）以及确定性快照执行与回滚引擎 `src/lib/patch-executor.ts` + `POST /api/stream/[id]/undo`。
5. 实现基础任务 CRUD 接口 `PATCH /api/tasks/[id]`（支持切换状态、收到推进、加入/移出今日焦点）与 `GET /api/tasks/[id]/ics`。
6. 编写一个临时验证脚本或最小调试页，确认：
   - 登录 PIN 校验通过；
   - 发送一句话（例如“郭老师说接待不用跟进了，另外PPT要加一页教授简历，开发票等财务下周回复”）能正确调用 Gemini Helium 返回 JSON Patch 并更新 Supabase；
   - 点击撤销调用 `/api/stream/[id]/undo` 能完整无损回滚数据库状态。

请先列出你的实现计划，然后直接开始编码并验证 `npm run build` 无 TypeScript 错误。
```

---

## Phase 2：UNSLOP 桌面端四大视图 + 手机端 PWA 副驾 + Realtime 同步

> Phase 1 验收通过后，复制以下内容发给 Antigravity：

```text
Phase 1 已跑通。现在进入 **Phase 2（前端工作台与移动端 PWA 完整还原）**。

请严格遵守 `reference/design-tokens.css` 的 UNSLOP 极简桌面视觉规范（零渐变、零霓虹阴影、零业务 Emoji、1px 细线边框、等宽数字对齐、支持暗色石墨/浅色纸张一键切换）。如果 `reference/` 目录下有我提供的原型 HTML 文件，请将其作为布局与信息密度的视觉参考。

请完成以下开发：
1. **桌面端主布局**：左侧极窄导航栏切换 4 大视图（`Today 今日作战台`、`Waiting 等待雷达`、`Matters 事项脉络`、`People 协作人`），底部常驻全局 `Omni-Stream` 输入框（支持 `Cmd/Ctrl + K` 聚焦、`Cmd/Ctrl + Enter` 提交、歧义轻确认弹出条以及带 10 秒倒计时的 `[撤销]` Toast）。
2. **四大视图完整交互**：
   - `Today`：时间锚点（含 `.ics` 下载按钮）、今日焦点（建议上限 5 项）、今日该催（筛选等待 >= 2 天或到期的任务）。
   - `Waiting`：支持 `全部 / 外部协作 / 内部审批` 筛选，按等待天数降序及 0-1/2-3/>=4 天三档色彩预警，每条支持「收到推进」按钮。
   - `Matters`：左侧事项列表与完成进度，右侧上方子任务清单 + 下方按时间倒序的 `Context Log` 脉络时间线。
   - `People`：支持维护人名别名（Aliases），右侧清晰划分「他欠我的 / 我欠他的 / 历史对接记录」。
3. **手机端 PWA 副驾**：
   - 配置好 `public/manifest.json`、图标与移动端 viewport。
   - 移动端断点自动切换为底部双 Tab：`速记流`（类微信极简输入框）与 `今日与催办`。
4. **Realtime 跨端同步**：接入 Supabase Realtime，确保手机端发完速记后，电脑端无需刷新页面即可在 1 秒内同步更新视图。

完成后请确保响应式布局在桌面端（1440px）和手机端（390px）均无错位，并运行 `npm run build` 验证。
```

---

## Phase 3：AI 增值能力（Helium 催办话术 + Neon 周报/模板/焦点推荐）与部署就绪

> Phase 2 验收通过后，复制以下内容发给 Antigravity：

```text
Phase 2 已验收。现在进入 **Phase 3（AI 增值能力与 Vercel 上线准备）**。

请按 `docs/TRD_AND_API_SPEC.md` 和 `prompts/dispatcher-system-prompt.md` 完成以下功能：
1. `POST /api/ai/ping-draft`（调用 `GEMINI_HELIUM_MODEL`）：在 `Today` 和 `Waiting` 视图接入「催办话术」按钮，弹窗/气泡展示生成的微信催办话术并支持一键复制。
2. `POST /api/ai/weekly-review`（调用 `GEMINI_NEON_MODEL`）：顶部新增「周报沉淀」弹窗，支持选择日期区间生成 Markdown 周报（严格排除 `archived` 任务），支持一键复制。
3. `POST /api/ai/extract-template`（调用 `GEMINI_NEON_MODEL`）：在 `Matters` 视图新增「存为 SOP 模板」按钮，并支持在新建事项时从已有模板一键展开全部子任务。
4. `POST /api/ai/focus-suggest`（调用 `GEMINI_NEON_MODEL`）：在 `Today` 视图今日焦点为空时提供「AI 推荐今日 3 项焦点」按钮。
5. `GET /api/cron/morning-brief` 与 `vercel.json` Cron 配置（每日定时巡检），确保校验 `CRON_SECRET`。
6. 检查所有错误兜底（如 Gemini API 超时提示、网络断开提示），执行最终 `npm run build` 检查并输出一份极简的 Vercel 部署清单。
```
