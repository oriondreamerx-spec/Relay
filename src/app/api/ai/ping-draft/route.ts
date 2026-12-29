import { NextResponse } from "next/server";
import { calcDaysSince } from "@/lib/date";
import { generateTextForUser } from "@/lib/llm/router";
import { PING_DRAFT_SYSTEM_PROMPT } from "@/lib/prompts";
import { handleRouteError, requireUser } from "@/lib/supabase/server";

export async function POST(request: Request) {
  try {
    const { user, supabase } = await requireUser();
    const body = (await request.json()) as {
      task_id?: string;
      tone?: "polite" | "direct";
    };

    if (!body.task_id) {
      return NextResponse.json({ error: "缺少 task_id" }, { status: 400 });
    }

    const { data: task, error: taskErr } = await supabase
      .from("tasks")
      .select("*")
      .eq("id", body.task_id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (taskErr || !task) {
      return NextResponse.json({ error: "未找到对应任务" }, { status: 404 });
    }

    const [personRes, matterRes, logsRes] = await Promise.all([
      task.person_id
        ? supabase
            .from("people")
            .select("name, role_note")
            .eq("id", task.person_id)
            .eq("user_id", user.id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      task.matter_id
        ? supabase
            .from("matters")
            .select("title")
            .eq("id", task.matter_id)
            .eq("user_id", user.id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      task.matter_id
        ? supabase
            .from("context_logs")
            .select("content, created_at")
            .eq("matter_id", task.matter_id)
            .eq("user_id", user.id)
            .order("created_at", { ascending: false })
            .limit(5)
        : Promise.resolve({ data: [] }),
    ]);

    const personName = personRes.data?.name || "对方";
    const matterTitle = matterRes.data?.title || "日常事务";
    const daysWaiting = calcDaysSince(task.waiting_since || task.first_seen_date);
    const logs = (logsRes.data ?? [])
      .map((l) => `- ${l.content}`)
      .join("\n");

    const toneNote =
      body.tone === "direct"
        ? "偏好风格：简洁直接、明确询问进度与预计时间。"
        : "偏好风格：温和礼貌、不卑不亢。";

    const prompt = [
      `【待催办事项】${task.title}`,
      `【所属项目/脉络】${matterTitle}`,
      `【协作人】${personName}${personRes.data?.role_note ? `（${personRes.data.role_note}）` : ""}`,
      `【等待类型】${task.waiting_type === "approval" ? "内部审批" : "外部协作"}`,
      `【已等待天数】${daysWaiting} 天`,
      task.follow_up_date ? `【约定跟进日期】${task.follow_up_date}` : "",
      logs ? `【历史对接脉络】\n${logs}` : "【历史对接脉络】无",
      toneNote,
    ]
      .filter(Boolean)
      .join("\n");

    const { text: draft, modelUsed } = await generateTextForUser({
      user,
      tier: "fast",
      systemInstruction: PING_DRAFT_SYSTEM_PROMPT,
      prompt,
      temperature: 0.45,
    });

    return NextResponse.json({
      draft,
      model_used: modelUsed,
      person_name: personName,
      days_waiting: daysWaiting,
    });
  } catch (err) {
    return handleRouteError(err, "生成催办话术失败");
  }
}
