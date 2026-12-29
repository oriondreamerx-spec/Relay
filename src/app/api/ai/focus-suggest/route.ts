import { NextResponse } from "next/server";
import { calcDaysSince, getNowContext } from "@/lib/date";
import { generateStructuredForUser } from "@/lib/llm/router";
import {
  FOCUS_SUGGEST_JSON_HINT,
  FocusSuggestResultSchema,
} from "@/lib/llm/schemas";
import {
  FOCUS_SUGGEST_SCHEMA,
  FOCUS_SUGGEST_SYSTEM_PROMPT,
} from "@/lib/prompts";
import { handleRouteError, requireUser } from "@/lib/supabase/server";

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const { user, supabase } = await requireUser();
    const body = (await request.json().catch(() => ({}))) as {
      apply?: boolean;
    };

    const now = getNowContext();

    const [tasksRes, mattersRes] = await Promise.all([
      supabase
        .from("tasks")
        .select(
          "id, title, matter_id, first_seen_date, waiting_since, due_time, due_time_label, follow_up_date"
        )
        .eq("user_id", user.id)
        .eq("status", "todo")
        .order("first_seen_date", { ascending: true }),
      supabase
        .from("matters")
        .select("id, title")
        .eq("user_id", user.id)
        .eq("is_template", false)
        .neq("status", "archived"),
    ]);

    if (tasksRes.error) throw new Error(tasksRes.error.message);

    const matterMap = new Map(
      (mattersRes.data ?? []).map((m) => [m.id, m.title])
    );

    const todos = (tasksRes.data ?? []).filter(
      (t) => !t.matter_id || matterMap.has(t.matter_id)
    );
    if (todos.length === 0) {
      return NextResponse.json({
        recommendations: [],
        message: "当前没有可推荐的待办任务",
      });
    }

    const candidateList = todos.map((t) => ({
      task_id: t.id,
      title: t.title,
      project: t.matter_id ? matterMap.get(t.matter_id) || "未归类" : "未归类",
      deadline: t.due_time_label || t.due_time || t.follow_up_date || null,
      waitingDays: calcDaysSince(t.waiting_since || t.first_seen_date),
    }));

    const prompt = `当前日期：${now.todayDateStr}（星期${now.weekday}）\n未完成待办：${JSON.stringify(candidateList)}`;

    const { data: aiRes, modelUsed } = await generateStructuredForUser({
      user,
      tier: "smart",
      systemInstruction: FOCUS_SUGGEST_SYSTEM_PROMPT,
      prompt,
      schema: FocusSuggestResultSchema,
      schemaHint: FOCUS_SUGGEST_JSON_HINT,
      geminiResponseSchema: FOCUS_SUGGEST_SCHEMA,
      temperature: 0.2,
      timeoutMs: 30000,
    });

    const validIds = new Set(todos.map((t) => t.id));
    const picked = (aiRes.recommendations ?? [])
      .filter((r) => validIds.has(r.task_id))
      .slice(0, 3);

    if (body.apply && picked.length > 0) {
      await supabase
        .from("tasks")
        .update({ is_today_focus: true })
        .eq("user_id", user.id)
        .in(
          "id",
          picked.map((p) => p.task_id)
        );
    }

    return NextResponse.json({
      recommendations: picked.map((p) => ({
        ...p,
        title: todos.find((t) => t.id === p.task_id)?.title || "",
      })),
      applied: Boolean(body.apply),
      model_used: modelUsed,
    });
  } catch (err) {
    return handleRouteError(err, "推荐今日焦点失败");
  }
}
