# Dawn 技能开发标准 SDK 契约（底座封口后的极速扩展指南）

当本地技能运行时底座（L1 + L2 + L3 + 云端 AI 通道）封口验收后，以后每新增一个真实业务技能，**不需要改一行 Swift 代码，也不需要改一行前端 React 代码**，只需在 `local-engine/skills/<skill_id>/` 放入 2 个核心文件并按账户授权即可上线：

```text
local-engine/skills/<skill_id>/
├── skill.yaml         # 声明名称、本机配置表单、运行参数表单与触发词
├── executor.py        # 继承 BaseSkillExecutor，直接调用 ctx.llm / ctx.l1 / ctx.l2 / ctx.l3 / ctx.ui
└── templates/         # 可选：该技能专属的 .docx / .xlsx 模板
```

---

## `executor.py` 极简编排示例（L1 + L2 + L3 + 云端 AI 自由组合）

```python
from app.sdk import BaseSkillExecutor, SkillContext, SkillResult, AssertionItem

class ExampleSkillExecutor(BaseSkillExecutor):
    async def run(self, ctx: SkillContext, params: dict) -> SkillResult:
        # 1. 调用 L1：读取拖入的表格，保留精确行号用于溯源
        ctx.ui.step("parse", "正在本地解析表格与数据验算", "running")
        table = ctx.l1.files.read_spreadsheet(params["input_paths"][0])

        # 2. 若遇到主数据重名，一键唤醒底部灵动岛「一秒消歧」
        res = ctx.l1.catalog.resolve_entity("teachers.csv", params.get("teacher", ""))
        if res.status == "ambiguous":
            picked = await ctx.ui.disambiguate(
                field="teacher",
                question="您指的是哪位老师？",
                options=res.candidates[:3],
            )
            teacher = picked.selected_value
        else:
            teacher = res.match.value if res.match else params.get("teacher", "")

        # 3. 畅通调用云端文本模型润色/总结（DeepSeek / 千问 / Gemini）
        summary_note = await ctx.llm.generate_text(
            system_prompt="你是得体的职场行政助理，请用两句话写一段简洁通知提示。",
            user_prompt=f"任课教师：{teacher}，共处理 {len(table.rows)} 条记录。",
            tier="fast",
        )

        # 4. 如需操作网页：直接用 ctx.l2（自动复用 Cookie + 验证码抽屉闭环）
        # async with ctx.l2.session(profile_name="my_site") as browser:
        #     ...

        # 5. 如需操作微信/桌面客户端：直接用 ctx.l3（AX 语义优先 -> 云端视觉定位兜底 + 50ms 急停）
        # await ctx.l3.smart_click(
        #     "WeChat",
        #     ax_match={"role": "AXTextField", "title_contains": "搜索"},
        #     vision_desc="微信顶部搜索输入框",
        # )
        # await ctx.l3.paste_text(summary_note)

        # 6. 提交前挂起等待右侧毛玻璃抽屉人工过目放行
        assertions = [
            AssertionItem(id="row_check", label=f"已校验 {len(table.rows)} 行数据", passed=True, hard_block=True)
        ]
        review = await ctx.ui.request_human_review(
            assertions=assertions,
            preview_blocks=[{"label": "任课教师", "value": teacher}, {"label": "通知草稿", "value": summary_note}],
            diffs=[],
        )
        if not review.committed:
            return SkillResult(status="aborted", summary="用户已取消导出")

        return SkillResult(status="success", summary="执行完成", output_files=[])
```

以后你每带来一个真实业务示例，我们直接按这份契约封装成干净独立的技能文件夹放进 `local-engine/skills/` 即可秒级挂载上线。
