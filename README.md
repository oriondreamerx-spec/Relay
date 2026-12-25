# Dawn（晨光）· Personal AI Workspace

**Dawn（晨光）** 是一个 AI 原生个人工作台，融合「晨光手账 Pro」的温润纸感美学、7 态黑曜石灵动岛（Dynamic Island）、等待雷达、事项脉络与 Gemini 双模型（Helium / Neon）智能调度。

## 核心能力

- **晨光手账 Pro**：暖象牙白画布（`#FAF6F0`）、3 档自然天光（晨曦 / 午后 / 傍晚，自动按北京时间切换）、今日闭环进度环与无压感卡片。
- **7 态黑曜石灵动岛**：静默双岛、磁吸展开倾倒（`⌘K`）、Web Speech 语音聆听、Helium 流光思考、10 秒圆环撤销、歧义轻确认、岛内催办话术。
- **深度 AI 闭环**：Helium 实时自然语言解析与微信催办话术；Neon 周报沉淀（严格排除取消项）、SOP 模板抽离、今日焦点智能推荐。
- **多端同步与 PWA**：支持手机添加到主屏幕（PWA 副驾），基于 Supabase Realtime 实时同步，全站统一北京时间（`Asia/Shanghai`）。

## 品牌色板

| 颜色 | Hex | 用途 |
| :--- | :--- | :--- |
| Warm Terracotta | `#D46A43` | 主强调色、重点焦点、柔预警 |
| Dawn Amber | `#E5A24B` | 晨曦天光、等待提示、变更涟漪 |
| Sage Linen | `#6B7C6E` | 完成勾选、今日闭环进度环 |
| Warm Ivory | `#FAF6F0` | 主画布与 PWA 图标底色 |
| Charcoal Ink | `#1F1C18` | 衬线字标、主文字与灵动岛基色 |

## 本地开发与部署

1. 复制 `.env.local.example` 为 `.env.local`，填入 Supabase 与 Gemini 密钥（默认 `APP_TIMEZONE=Asia/Shanghai`）。
2. 在 Supabase SQL Editor 执行 `supabase/schema.sql`。
3. 运行 `npm install && npm run dev` 启动本地服务，或推送至 `main` 分支由 Vercel 自动构建部署。
