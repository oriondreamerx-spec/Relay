# Dawn（晨光）Skill 封装规范与外部 AI 协作指引（v1.1）

> **这份文档怎么用？**  
> 以后你需要封装任何新业务技能时，直接把**整份文档**发给任意 AI（ChatGPT / Claude / DeepSeek / Gemini / Antigravity），再附上你的业务场景和样例文件，让它按本文规范输出 `.zip` 技能包（或单个 `SKILL.md` / `skill.yaml`）。  
> 拿到包后，打开 Mac 版 **Dawn 桌面端 → 顶部「技能手札」→「上传适配 Skill」**，上传即可自动阅读、校验、热加载并直接使用，**无需改动 Dawn 一行前端或 Swift 代码**。

---

## 一、给其他 AI 的标准开场指令（直接复制使用）

```text
请严格按照下方《Dawn（晨光）Skill 封装规范 v1.1》为我封装一个可直接上传到 Dawn 本地技能运行时使用的 Skill 包。

【我的业务需求】：
（在这里描述你的具体场景，例如：把拖入的考勤表按部门汇总并套用 Word 模板生成通知，或在某网站登录后批量下载报表）

【交付要求】：
1. 根据任务复杂度选择最合适的形态：
   - 若以文档整理、表格分析、公文生成、轻量网页查询/填表/单次导出、或轻量桌面操作为主 → 选「形态 1：纯 SKILL.md（免代码）」，可直接调用 L1 文件 + L2 浏览器 + L3 桌面 + UI 全套工具；
   - 若为固定步骤的表格/模板/主数据流水线 → 选「形态 2：YAML pipeline（免代码确定性流水线）」；
   - 若涉及高频批量网页操作（如循环翻页下载几十份文件）、多层复杂 iframe、复杂数值核对或要求 0 token 毫秒级确定性执行 → 选「形态 3：skill.yaml + executor.py（高精度代码技能）」。
2. 输出完整目录树与每个文件的完整代码（不要省略或写 TODO）。
3. 严禁硬编码任何账号密码、API Key 或绝对个人路径；密码/密钥类配置必须通过 `local_config_schema` 声明 `type: password, secret: true`，形态 3 运行时用 `ctx.secrets.get(key)` 读取，形态 1（纯 `SKILL.md`）在 `l2_fill` 中使用占位符 `{{secret:key}}` 由本地引擎静默注入（密码永不进入大模型上下文）。
4. 若涉及生成重要文件或不可逆提交，必须调用 `ctx.ui.request_human_review(...)` 让用户在右侧抽屉过目放行。
5. 最终说明如何打包为 `<skill_id>.zip` 并提供一份验证步骤。
```

---

## 二、Dawn 基座支持的 3 种 Skill 封装形态

上传 `.zip`（或单文件）到 Dawn 后，基座会自动识别属于哪一种形态并立即热加载至 `~/.dawn/installed_skills/<skill_id>/`：

| 形态 | 包内必需文件 | 是否需要写 Python | 适用场景 | 执行引擎 |
| :--- | :--- | :---: | :--- | :--- |
| **形态 1：纯说明书（Playbook）** | `SKILL.md`（可选 `skill.yaml`、`templates/`） | 否 | 文档整理、表格解读、公文润色、**轻量/探索型网页操作（L2 查数据/填表/单次导出）**、轻量桌面操作 | 上传时自动生成 `skill.yaml`；运行时由 `GenericPlaybookExecutor` 驱动云端大模型调用 **L1 / L2 / L3 / UI** 全套工具完成（最多 16 轮） |
| **形态 2：声明式流水线（Pipeline）** | `skill.yaml`（含 `pipeline:` 字段，可选 `templates/`） | 否 | 固定步骤的读表 → 查主数据 → 填 Word 模板 → LLM 总结 → 人工过目 → 落盘 | `PipelineSkillExecutor` 确定性串行执行，零幻觉 |
| **形态 3：高精度代码技能（Python）** | `skill.yaml` + `executor.py`（可选 `templates/`、辅助 `.py`） | 是 | **高频批量浏览器自动化（如循环翻页下几十份文件/复杂 iframe/断点续传）**、复杂规则校验、L3 桌面客户端深度编排 | 动态 `importlib` 热加载 `BaseSkillExecutor` 子类 |

> **网页技能选型原则（形态 1 vs 形态 3）**：
> - **轻量 / 偶尔用 / 探索型网页任务**（例如：打开某网站抓取公告或列表、填写简单表单、登录并导出 1~2 份报表、扫码/人工接管后采集页面信息）→ 可直接用 **形态 1（纯 `SKILL.md`）**，零代码上传即可运行，支持 Cookie 持久化、`{{secret:key}}` 密码防泄露本地注入、图形验证码弹窗、一键切可见浏览器人工接管与下载防假 HTML 校验。
> - **高频批量 / 强校验 / 老旧复杂内网系统**（例如：教务系统批量翻页下载 30 份成绩单、多层嵌套 iframe、严格命名与对账校验）→ 优先封装为 **形态 3（`skill.yaml` + `executor.py`）**，0 token、毫秒级翻页、100% 按确定性规则执行。

---

## 三、`skill.yaml` 标准清单契约（前端表单 100% 由它自动渲染）

```yaml
id: my_skill_id                         # 必填：仅允许字母/数字/下划线/连字符，全局唯一
version: "1.0.0"                        # 建议语义化版本
name: 技能中文名称                       # 必填：展示在技能胶囊与抽屉标题
short_desc: 一句话说明能替用户省什么活。  # 必填：展示在技能卡片副标题
category: general                       # general | exam_grades | schedule | docs | communication | finance
dewdrop_color: "#D46A43"                # 技能露珠主色（推荐 Dawn 暖色系：#D46A43 / #E5A24B / #6B7C6E / #5B7FA6）

# 默认 true：允许自由调用用户本机配置的云端文本模型（ctx.llm）与视觉定位模型（ctx.l3.vision_locate）
allow_cloud_ai: true

# 声明依赖的能力层：L1（本地文件/Word/主数据/Diff）、L2（Playwright 浏览器）、L3（macOS 原生桌面 GUI）
required_layers: ["L1"]
requires_macos_accessibility: false     # 使用 L3 或 50ms 物理急停时填 true
requires_macos_screen_recording: false  # 使用 L3 单窗口截图/视觉定位时填 true

# 触发词与 Finder 拖放文件自动匹配规则
triggers:
  intents: ["触发词1", "触发词2"]        # 用户在灵动岛输入含关键词时自动浮出快捷胶囊
  file_signatures:
    extensions: [".xlsx", ".csv"]       # Finder 拖入匹配扩展名时自动推荐该技能
    header_keywords: ["学号", "姓名"]    # 可选：自动扫描表格表头精准匹配

# 本机持久化配置表单（存 ~/.dawn/skills/<id>/config.json；password/secret 自动加密存 ~/.dawn/secrets.enc）
local_config_schema:
  - key: portal_url
    label: 系统登录网址
    type: url
    required: true
    placeholder: "https://example.edu.cn/login"
  - key: username
    label: 登录账号
    type: string
    required: true
  - key: password
    label: 登录密码
    type: password
    secret: true
    required: true
    help: "仅加密存于本机 ~/.dawn/secrets.enc，绝不上传云端"

# 每次运行时展示的参数表单
run_params_schema:
  - key: input_paths
    label: 输入文件（支持从 Finder 直接拖入）
    type: path_list
    required: true
  - key: output_dir
    label: 输出目录
    type: directory
    default: "~/Downloads/Dawn_Outputs"
  - key: mode
    label: 处理模式
    type: select
    default: standard
    options:
      - { label: "标准模式", value: "standard" }
      - { label: "严格复核模式", value: "strict" }
  - key: only_verify
    label: 仅核对不覆盖旧文件
    type: boolean
    default: true

# 安全护栏
safeguards:
  require_human_review_before_commit: true
  conservation_assertions:
    - "所有刚性数值回读一致"
```

### 支持的 10 种表单控件类型（`type`）
- `string`：单行文本
- `textarea`：多行文本
- `password`：密码框（自动加密进入本机 `~/.dawn/secrets.enc`，建议同时写 `secret: true`）
- `url`：网址输入框
- `directory`：本地目录路径（支持 `~/` 展开）
- `number`：数字输入
- `boolean`：勾选开关
- `select`：下拉单选（`options` 支持字符串数组或 `{ label, value }` 数组）
- `date`：日期选择器
- `path_list`：本地文件路径列表（用户从 Finder 拖文件进 Dawn 时会自动填入该字段！）

---

## 四、形态 1 规范：纯 `SKILL.md`（免代码智能驱动）

最轻量的方式：只需要一个 `SKILL.md`（或打包进 `.zip` 并附带 `templates/`）。建议顶部带标准 YAML Frontmatter：

```markdown
---
name: 教研通知一键整理
description: 读取拖入的 Excel 排期表，自动整理成得体的通知稿并经人工过目后保存。
category: docs
---

# 教研通知一键整理

## 目标
根据用户拖入的表格文件与补充要求，提取关键时间、地点与负责人信息，撰写简洁清晰的通知稿。

## 执行步骤
1. 调用 `read_spreadsheet` 读取输入表格，核对表头与有效行数。
2. 如涉及人员重名或部门简称，优先查 `resolve_entity`，若有歧义调用 `ui_disambiguate` 让用户一秒点选。
3. 起草通知文本，并调用 `ui_request_review` 展示核心摘要与校验项，等待用户人工确认。
4. 确认后调用 `write_text_file`（或 `render_docx_template`）将成稿落盘至用户指定目录，最后调用 `finish` 返回总结。
```

### 纯 `SKILL.md` 内置可调用工具清单（L1 + L2 + L3 + UI 全链路）
- **文件与文档（L1）**：`read_spreadsheet`、`write_spreadsheet`、`render_docx_template`、`read_text_file`、`write_text_file`、`list_skill_files`
- **主数据（L1）**：`resolve_entity`
- **持久化浏览器（L2）**：
  - `l2_open`：打开 `http(s)` 网页（复用本机 `~/.dawn/browser_profiles/<skill_id>` Cookie；可传 `headed: true` 显示窗口）
  - `l2_inspect_page`：抓取当前页面（或指定 `frame_selector` iframe）正文摘要、可见可交互元素列表与推荐 CSS 选择器（自动屏蔽密码框明文）
  - `l2_fill`：填写表单并强制回读校验；支持 `"{{secret:密钥名}}"` 占位符由本地引擎直接从 `~/.dawn/secrets.enc` 注入，**密码永不进入云端大模型**
  - `l2_click`：前置断言（`url_contains` + 元素可见）后点击元素
  - `l2_captcha_or_takeover`：截取图形验证码推送至右侧抽屉由用户输入（支持换一张 & 一键切可见浏览器人工接管）
  - `l2_manual_takeover`：直接弹出可见浏览器窗口由用户扫码/SSO/过复杂验证，点击「我已完成登录」后自动继续
  - `l2_download`：点击触发真下载 + 防伪装 HTML 拦截 + `openpyxl` 实测行数 + 原子落盘并推送至结果清单
- **桌面操控（L3）**：`l3_activate_app`、`l3_ax_tree`、`l3_smart_click`、`l3_paste_text`
- **人机交互（UI）**：`ui_disambiguate`、`ui_request_review`、`finish`

#### 纯 `SKILL.md` 网页任务示例（零代码调用 L2 浏览器）

```markdown
---
name: 门户公告与报表快采
description: 打开指定内部门户，自动复用登录态或走验证码/人工接管，采集最新公告并导出表格。
category: general
---

# 门户公告与报表快采

## 执行步骤
1. 调用 `l2_open` 打开本机配置中的 `portal_url`，再调用 `l2_inspect_page` 查看页面状态。
2. 若当前处于登录页：
   - 先调用 `l2_fill` 填入账号与 `"{{secret:password}}"`；
   - 若有图形验证码则调用 `l2_captcha_or_takeover`，若为扫码或复杂登录则直接调用 `l2_manual_takeover` 交给用户完成登录。
3. 登录后调用 `l2_inspect_page` 定位导出按钮，调用 `l2_download` 下载文件至 `output_dir` 并完成防假校验。
4. 调用 `ui_request_review` 展示采集摘要与校验结果，用户确认后调用 `finish`。
```

---

## 五、形态 2 规范：声明式 YAML `pipeline`（免代码确定性流水线）

无需写 `executor.py`，在 `skill.yaml` 底部直接加 `pipeline:` 数组即可按顺序确定性执行，支持 `{{params.xxx}}`、`{{config.xxx}}`、`{{skill_dir}}`、`{{steps.<step_id>.<field>}}` 模板变量：

```yaml
pipeline:
  - id: read_in
    label: 解析输入表格
    action: l1.read_spreadsheet
    args:
      path: "{{params.input_paths}}"
      expected_headers: ["姓名", "分数"]

  - id: draft_note
    label: 生成中文汇总说明
    action: llm.generate_text
    args:
      tier: fast
      system_prompt: "你是得体的行政助理，用两句话总结数据概况。"
      user_prompt: "共解析 {{steps.read_in.row_count}} 条记录，首条为 {{steps.read_in.first_row}}。"

  - id: gate
    label: 人工过目放行
    action: ui.review
    args:
      preview_blocks:
        - label: 自动生成说明
          value: "{{steps.draft_note.text}}"

  - id: save_md
    label: 导出汇总文本
    action: file.write_text
    args:
      output_path: "{{params.output_dir}}/summary.md"
      content: "{{steps.draft_note.text}}"
```

### `pipeline` 支持的全部内置 `action`
- `l1.read_spreadsheet`（参数：`path`, `expected_headers?` → 产出 `row_count`, `headers`, `rows`, `first_row`）
- `l1.write_spreadsheet`（参数：`headers`, `rows`, `output_path` → 产出 `output_path`）
- `l1.render_docx_template`（参数：`template_path`, `output_path`, `hard_fields`, `soft_fields?`, `verify_readback?` → 产出 `output_path`, `verified`）
- `l1.resolve_entity`（参数：`csv_filename`, `query`, `name_col?`, `aliases_col?`, `question?` → 遇到重名自动弹灵动岛一秒消歧！）
- `l1.diff`（参数：`namespace?`, `key?`, `payload`, `commit?`）
- `llm.generate_text`（参数：`system_prompt`, `user_prompt`, `tier?: fast|smart` → 产出 `text`）
- `ui.review`（参数：`preview_blocks?` → 挂起等待右侧抽屉人工过目放行）
- `file.write_text`（参数：`output_path`, `content` → 产出 `output_path`）

---

## 六、形态 3 规范：高精度代码技能（`skill.yaml` + `executor.py`）

当你需要**操作浏览器（L2）、处理图形验证码、批量下载校验、复杂数据逻辑或 L3 桌面深度联动**时，编写 `executor.py` 并继承 `BaseSkillExecutor`：

```python
from pathlib import Path
from typing import Any

from app.sdk import (
    AssertionItem,
    BaseSkillExecutor,
    OutputFileItem,
    PreviewBlock,
    SkillContext,
    SkillResult,
)


class MySkillExecutor(BaseSkillExecutor):
    async def run(self, ctx: SkillContext, params: dict[str, Any]) -> SkillResult:
        # 1. 读取本机普通配置与加密凭证（绝不硬编码）
        login_url = str(ctx.config.get("portal_url", "")).strip()
        username = str(ctx.config.get("username", "")).strip()
        password = ctx.secrets.get("password") or ""
        out_dir = Path(str(params.get("output_dir") or "~/Downloads/Dawn_Outputs")).expanduser()

        # 2. L2 持久化浏览器 + 图形验证码抽屉闭环 + 真实下载反假校验
        await ctx.ui.step("browser", "启动本机持久化浏览器会话", "running")
        output_files: list[OutputFileItem] = []

        async with ctx.l2.session(profile_name=ctx.skill_id, headed=False) as browser:
            page = browser.page
            assert page is not None
            await page.goto(login_url, wait_until="domcontentloaded")

            # 若未登录则填账密 + 走图形验证码闭环（支持换一张 & 一键切可见浏览器人工接管）
            await browser.fill_and_readback(page, {"#username": username, "#password": password})
            page = await browser.handle_captcha_or_takeover(
                page,
                image_selector="#captcha-img",
                input_selector="#captcha-input",
                submit_selector="#login-btn",
                logged_in_selector="#dashboard-ready",
                refresh_selector="#captcha-refresh",
            )

            # 动作前前置断言
            await browser.pre_action_assert(page, url_contains="/portal", visible_selectors=["#export-btn"])

            # 触发真下载 + 自动拦截伪装 HTML + openpyxl 实测行数 + 原子落盘
            saved_path, ver = await browser.download_and_verify(
                page,
                lambda: page.click("#export-btn"),
                dest_dir=out_dir,
                filename="report.xlsx",
            )
            if saved_path and ver.ok:
                item = OutputFileItem(
                    item_index=1,
                    item_key="report",
                    title="导出报表",
                    filename=saved_path.name,
                    saved_path=str(saved_path),
                    status="verified",
                    size_bytes=ver.size_bytes,
                    row_count=ver.row_count,
                )
                output_files.append(item)
                await ctx.ui.emit_output_file(item)

        await ctx.ui.step("browser", "浏览器采集与防假校验完成", "done")

        # 3. 人工红线过目放行（hard_block=True 且 passed=False 时后端强制 409 锁死提交）
        assertions = [
            AssertionItem(
                id="files_ok",
                label=f"已验算 {len(output_files)} 份有效文件",
                passed=len(output_files) > 0,
                detail="已通过文件头与防伪装 HTML 校验",
                hard_block=True,
            )
        ]
        review = await ctx.ui.request_human_review(
            assertions=assertions,
            preview_blocks=[PreviewBlock(label="落盘目录", value=str(out_dir))],
            diffs=[],
        )
        if not review.committed:
            return SkillResult(status="aborted", summary="用户已取消确认", output_dir=str(out_dir))

        return SkillResult(
            status="success",
            summary=f"成功下载并验算 {len(output_files)} 份文件",
            output_dir=str(out_dir),
            output_files=output_files,
            assertions=assertions,
        )
```

### `SkillContext (ctx)` 完整能力速查表

| 命名空间 | 常用方法 | 说明 |
| :--- | :--- | :--- |
| **`ctx.llm`** | `await ctx.llm.generate_text(sys, user, tier="fast"\|"smart")`<br>`await ctx.llm.generate_structured(sys, user, PydanticModel, tier)`<br>`await ctx.llm.analyze_image(img_b64, prompt, response_model?)` | 畅通调用用户本机配置的 DeepSeek / 千问 / Gemini / 自定义模型（内置 `<think>` 清洗与重试） |
| **`ctx.l1.files`** | `read_spreadsheet(path, expected_headers?)`<br>`write_spreadsheet(headers, rows, output_path)`<br>`render_docx_template(tpl, out, hard_fields, soft_fields?, verify_readback=True)`<br>`verify_downloaded_file(path)` | 表格智能跳行表头（保留真实 `row_number` 溯源）、Word 刚性硬注入回读、反伪装 HTML 拦截 |
| **`ctx.l1.catalog`** | `resolve_entity(csv_file, query)`<br>`resolve_calendar_date(date_str)` | 读取 `~/.dawn/truth_catalog/` 做别名与重名消歧、教学周与节假日换算 |
| **`ctx.l1.diff`** | `compare_and_save(namespace, key, payload, commit=False)` | 对比上次快照生成结构化 `DiffItem`（old → new） |
| **`ctx.l2`** | `async with ctx.l2.session(profile_name, headed=False) as b:`<br>`b.pre_action_assert(...)` / `b.fill_and_readback(...)`<br>`b.download_and_verify(...)` / `b.handle_captcha_or_takeover(...)` | Playwright 持久化浏览器（Cookie 存本机 `~/.dawn/browser_profiles/`），验证码抽屉闭环与一键可见浏览器人工接管 |
| **`ctx.l3`** | `activate_app(...)` / `ax_tree(...)` / `ax_assert(...)` / `ax_action(...)`<br>`click_relative(rx, ry)` / `hotkey(keys)` / `paste_text(text)`<br>`capture_window(...)` / `vision_locate(img_b64, desc, min_confidence=0.8)`<br>`smart_click(app_name, ax_match?, vision_desc?)` | macOS 原生 GUI 操控 + 剪贴板备份恢复中文粘贴 + 单窗口视觉定位 + 50ms 物理急停自动熔断（`423 Locked`） |
| **`ctx.ui`** | `await ctx.ui.step(id, label, status, progress?, detail?)`<br>`await ctx.ui.disambiguate(field, question, options)`<br>`await ctx.ui.request_captcha(img_b64, attempt, hint)`<br>`await ctx.ui.request_human_review(assertions, preview_blocks, diffs, editable_soft_fields)`<br>`await ctx.ui.emit_output_file(item)` | 实时推送步骤、灵动岛一秒消歧、抽屉验证码卡片、红线通关单与结果文件 |
| **`ctx.secrets` / `ctx.config`** | `ctx.secrets.get(key)` / `ctx.config.get(key)` / `ctx.check_aborted()` | 读取本机加密凭证、普通配置、响应中止/急停信号 |

---

## 七、`.zip` 打包结构与交付自检清单

标准 `.zip` 结构（外层有无单层根目录均可，Dawn 导入器会自动剥离）：
```text
my_skill_id.zip
├── skill.yaml          # 形态 2/3 必填；形态 1 可省略由 Dawn 自动生成
├── SKILL.md            # 形态 1 必填；形态 2/3 建议保留作为技能说明书
├── executor.py         # 仅形态 3 必填，必须定义 BaseSkillExecutor 子类
└── templates/          # 可选：技能专属 .docx / .xlsx 模板（代码中用 ctx.skill_dir / "templates/..." 引用）
```

**外部 AI 交付前必须自检 5 条**：
1. **零硬编码凭证**：无明文密码/API Key，密码字段在 `skill.yaml` 标记 `type: password` 与 `secret: true`。
2. **仅使用底座已有依赖**（`fastapi`, `pydantic`, `pyyaml`, `httpx`, `openpyxl`, `docxtpl`, `python-docx`, `pillow`, `playwright`, `openai`, `google-genai`）；若引入额外库需单独列出 `requirements.txt`。
3. **路径安全**：所有产出文件只写入用户主目录（`~`）内，且优先尊重 `params["output_dir"]`；引用内置模板使用相对路径 `ctx.skill_dir / "templates/..."`。
4. **长循环响应急停**：在 `executor.py` 的循环中每次迭代调用 `ctx.check_aborted()` 或 `await ctx.interruptible_sleep(...)`，确保用户按 `Esc` / 动鼠标 / 点中止时瞬间停止。
5. **无绝对路径越权与目录穿越**：压缩包内不含 `../` 或系统隐藏文件（`__MACOSX/` 导入器会自动忽略）。
