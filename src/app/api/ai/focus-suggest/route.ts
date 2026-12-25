import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { generateStructuredJson, getNeonModel } from "@/lib/gemini";
import {
  FOCUS_SUGGEST_SCHEMA,
  FOCUS_SUGGEST_SYSTEM_PROMPT,
} from "@/lib/prompts";
import { calcDaysSince, getNowContext } from "@/lib/date";

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      apply?: boolean;
    };

    const supabase = getSupabaseAdmin();
    const now = getNowContext();

    const [tasksRes, mattersRes] = await Promise.all([
      supabase
        .from("tasks")
        .select("id, title, matter_id, first_seen_date, due_time, due_time_label")
        .eq("status", "todo")
        .order("first_seen_date", { ascending: true }),
      supabase
        .from("matters")
        .select("id, title")
        .eq("is_template", false),
    ]);

    if (tasksRes.error) throw new Error(tasksRes.error.message);

    const todos = tasksRes.data ?? [];
    if (todos.length === 0) {
      return NextResponse.json({
        recommendations: [],
        message: "当前没有可推荐的待办任务",
      });
    }

    const matterMap = new Map(
      (mattersRes.data ?? []).map((m) => [m.id, m.title])
    );

    const candidateList = todos.map((t) => ({
      task_id: t.id,
      title: t.title,
      matter: t.matter_id ? matterMap.get(t.matter_id) || "未归类" : "未归类",
      first_seen_date: t.first_seen_date,
      stagnant_days: calcDaysSince(t.first_seen_date),
      due_time_label: t.due_time_label,
    }));

    const model = getNeonModel();
    const prompt = [
      `当前日期：${now.todayDateStr}（星期${now.weekday}）`,
      "【当前活跃待办列表】",
      JSON.stringify(candidateList, null, 2),
    ].join("\n");

    const aiRes = await generateStructuredJson<{
      recommendations: Array<{ task_id: string; reason: string }>;
    }>({
      model,
      systemInstruction: FOCUS_SUGGEST_SYSTEM_PROMPT,
      prompt,
      responseSchema: FOCUS_SUGGEST_SCHEMA,
      temperature: 0.2,
      timeoutMs: 45000,
    });

    const validIds = new Set(todos.map((t) => t.id));
    const picked = (aiRes.recommendations ?? [])
      .filter((r) => validIds.has(r.task_id))
      .slice(0, 3);

    if (body.apply && picked.length > 0) {
      await supabase
        .from("tasks")
        .update({ is_today_focus: true })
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
      model_used: model,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "推荐今日焦点失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
