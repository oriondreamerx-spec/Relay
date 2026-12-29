import { z } from "zod";

export const ClarificationOptionSchema = z.object({
  task_id: z.string(),
  title: z.string(),
  matter_name: z.string().nullish().transform((v) => v ?? null),
});

export const DispatcherOperationSchema = z.object({
  action: z.enum(["create_task", "update_task", "append_log", "update_matter"]),
  task_id: z.string().nullish().transform((v) => v ?? null),
  matter_id: z.string().nullish().transform((v) => v ?? null),
  title: z.string().nullish().transform((v) => v ?? null),
  matter_name: z.string().nullish().transform((v) => v ?? null),
  matter_status: z
    .enum(["active", "completed", "archived"])
    .nullish()
    .transform((v) => v ?? null),
  person_name: z.string().nullish().transform((v) => v ?? null),
  status: z
    .enum(["todo", "waiting", "done", "archived"])
    .nullish()
    .transform((v) => v ?? null),
  waiting_type: z
    .enum(["external", "approval"])
    .nullish()
    .transform((v) => v ?? null),
  is_today_focus: z
    .boolean()
    .nullish()
    .transform((v) => v ?? null),
  due_time: z.string().nullish().transform((v) => v ?? null),
  due_time_label: z.string().nullish().transform((v) => v ?? null),
  follow_up_date: z.string().nullish().transform((v) => v ?? null),
  first_seen_date: z.string().nullish().transform((v) => v ?? null),
  cancel_reason: z.string().nullish().transform((v) => v ?? null),
  note: z.string().nullish().transform((v) => v ?? null),
  log_content: z.string().nullish().transform((v) => v ?? null),
});

export const DispatcherResultSchema = z.object({
  needs_clarification: z
    .boolean()
    .nullish()
    .transform((v) => Boolean(v)),
  clarification_question: z.string().nullish().transform((v) => v ?? null),
  clarification_options: z
    .array(ClarificationOptionSchema)
    .nullish()
    .transform((v) => v ?? []),
  summary: z
    .string()
    .nullish()
    .transform((v) => v?.trim() || "已处理本次输入"),
  operations: z
    .array(DispatcherOperationSchema)
    .nullish()
    .transform((v) => v ?? []),
});

export const FocusSuggestResultSchema = z.object({
  recommendations: z
    .array(
      z.object({
        task_id: z.string(),
        reason: z
          .string()
          .nullish()
          .transform((v) => v?.trim() || "建议优先推进"),
      })
    )
    .nullish()
    .transform((v) => v ?? []),
});

export const ExtractTemplateResultSchema = z.object({
  template_title: z
    .string()
    .nullish()
    .transform((v) => v?.trim() || ""),
  steps: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
});

export const PetDiaryResultSchema = z.object({
  title: z
    .string()
    .nullish()
    .transform((v) => v?.trim() || "晨光陪伴小记"),
  mood_tag: z
    .string()
    .nullish()
    .transform((v) => v?.trim() || "晴 · 暖融融"),
  content: z.string().min(1, "日记正文不能为空"),
});

export const TestModelJsonSchema = z.object({
  ok: z.boolean(),
  echo: z.string(),
});

export const DISPATCHER_JSON_HINT = `输出 JSON 结构如下：
{
  "needs_clarification": false,
  "clarification_question": null,
  "clarification_options": [{ "task_id": "...", "title": "...", "matter_name": null }],
  "summary": "极简中文摘要（<=35字，不含Emoji）",
  "operations": [
    {
      "action": "create_task | update_task | append_log | update_matter",
      "task_id": null,
      "matter_id": null,
      "title": null,
      "matter_name": null,
      "matter_status": "active | completed | archived | null",
      "person_name": null,
      "status": "todo | waiting | done | archived | null",
      "waiting_type": "external | approval | null",
      "is_today_focus": null,
      "due_time": "ISO 8601 或 null",
      "due_time_label": null,
      "follow_up_date": "YYYY-MM-DD 或 null",
      "first_seen_date": "YYYY-MM-DD 或 null",
      "cancel_reason": null,
      "note": null,
      "log_content": null
    }
  ]
}`;

export const FOCUS_SUGGEST_JSON_HINT = `输出 JSON 结构如下：
{
  "recommendations": [
    { "task_id": "必须来自候选列表的精确 task_id", "reason": "不超过25字的推荐理由" }
  ]
}`;

export const EXTRACT_TEMPLATE_JSON_HINT = `输出 JSON 结构如下：
{
  "template_title": "标准 SOP 模板名称",
  "steps": ["步骤1", "步骤2"]
}`;

export const PET_DIARY_JSON_HINT = `输出 JSON 结构如下：
{
  "title": "6~14字温润日记标题",
  "mood_tag": "晴 · 暖融融",
  "content": "80~120字第一人称秘密日记正文"
}`;
