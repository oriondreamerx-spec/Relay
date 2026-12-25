# Relay（中枢）— Google Antigravity 工程交付包

本交付包包含个人 AI 原生事务中枢 **Relay（中枢）** 的完整产品需求、智能体架构、技术规范、数据库建表脚本、提示词与设计 Token。解压后即可直接交给 **Google Antigravity** 进行分阶段开发。

## 目录结构

```text
relay-antigravity-pack/
├── README.md                           # 本说明文档
├── ANTIGRAVITY_PROMPT.md               # 直接发给 Antigravity 的分阶段启动指令
├── .env.local.example                  # 环境变量模板（含 Gemini Helium / Neon 模型配置）
├── docs/
│   ├── PRD_AND_AGENT_ARCH.md           # 产品需求文档 + 双轨混合智能体架构
│   └── TRD_AND_API_SPEC.md             # 技术架构、API 契约、事务回滚与前端规范
├── prompts/
│   └── dispatcher-system-prompt.md     # 核心调度 Agent、催办话术与周报沉淀 Prompt + JSON Schema
├── supabase/
│   └── schema.sql                      # Supabase (PostgreSQL) 完整建表与 Realtime 脚本
└── reference/
    └── design-tokens.css               # UNSLOP 极简桌面视觉规范（暗色/浅色双主题 Token）
```

## 开工前 3 分钟准备

1. **Supabase 初始化**：
   - 登录 [Supabase](https://supabase.com/) 创建免费项目。
   - 打开 `SQL Editor`，将 `supabase/schema.sql` 完整粘贴并点击 **Run**。
   - 在 `Project Settings -> API` 获取 `Project URL`、`anon key` 和 `service_role key`。
2. **准备 Gemini API Key**：
   - 准备好你的 Gemini API Key，并在 `.env.local` 中配置 `GEMINI_HELIUM_MODEL` 和 `GEMINI_NEON_MODEL`（如 Google AI Studio 中显示的具体 API Model ID 有后缀，只需改环境变量，无需改代码）。
3. **导入 Google Antigravity**：
   - 将整个 `relay-antigravity-pack` 目录作为工作区（或将其中的文件放入你的新建项目根目录），如你之前保存了确认好的高保真原型 HTML，建议一并放入 `reference/` 目录。
   - 打开 `ANTIGRAVITY_PROMPT.md`，按 **Phase 1 → Phase 2 → Phase 3** 依次发送指令即可。
