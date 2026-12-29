import { NextResponse } from "next/server";
import { calcDaysSince } from "@/lib/date";
import { generateTextForUser } from "@/lib/llm/router";
import { WEEKLY_REVIEW_SYSTEM_PROMPT } from "@/lib/prompts";
import { handleRouteError, requireUser } from "@/lib/supabase/server";

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const { user, supabase } = await requireUser();
    const body = (await request.json()) as {
      start_date?: string;
      end_date?: string;
    };

    if (!body.start_date || !body.end_date) {
      return NextResponse.json(
        { error: "请提供 start_date 和 end_date" },
        { status: 400 }
      );
    }

    const startIso = `${body.start_date}T00:00:00.000+08:00`;
    const endIso = `${body.end_date}T23:59:59.999+08:00`;

    // Strictly fetch only status = 'done' (never 'archived') within completed_at range for current user
    const [doneRes, waitingRes, mattersRes, peopleRes, logsRes] =
      await Promise.all([
        supabase
          .from("tasks")
          .select("id, title, matter_id, person_id, completed_at")
          .eq("user_id", user.id)
          .eq("status", "done")
          .gte("completed_at", startIso)
          .lte("completed_at", endIso)
          .order("completed_at", { ascending: true }),
        supabase
          .from("tasks")
          .select(
            "id, title, matter_id, person_id, waiting_type, waiting_since, follow_up_date"
          )
          .eq("user_id", user.id)
          .eq("status", "waiting")
          .order("waiting_since", { ascending: true }),
        supabase
          .from("matters")
          .select("id, title, status")
          .eq("user_id", user.id)
          .eq("is_template", false),
        supabase
          .from("people")
          .select("id, name")
          .eq("user_id", user.id),
        supabase
          .from("context_logs")
          .select("content, matter_id, created_at")
          .eq("user_id", user.id)
          .gte("created_at", startIso)
          .lte("created_at", endIso)
          .order("created_at", { ascending: true }),
      ]);

    if (doneRes.error) throw new Error(doneRes.error.message);
    if (waitingRes.error) throw new Error(waitingRes.error.message);

    const matterMap = new Map(
      (mattersRes.data ?? []).map((m) => [m.id, m.title])
    );
    const personMap = new Map(
      (peopleRes.data ?? []).map((p) => [p.id, p.name])
    );

    const doneLines = (doneRes.data ?? []).map((t) => {
      const m = t.matter_id ? matterMap.get(t.matter_id) || "未归类" : "未归类";
      return `- [${m}] ${t.title}`;
    });

    const logLines = (logsRes.data ?? []).map((l) => {
      const m = l.matter_id ? matterMap.get(l.matter_id) || "常规" : "常规";
      return `- [${m}] ${l.content}`;
    });

    const waitingLines = (waitingRes.data ?? []).map((t) => {
      const m = t.matter_id ? matterMap.get(t.matter_id) || "未归类" : "未归类";
      const p = t.person_id ? personMap.get(t.person_id) || "相关方" : "相关方";
      const days = calcDaysSince(t.waiting_since);
      const kind = t.waiting_type === "approval" ? "内部审批" : "外部协作";
      return `- [${m}] ${t.title}（${kind} / 卡在 ${p} / 已等 ${days} 天）`;
    });

    const prompt = [
      `统计周期：${body.start_date} 至 ${body.end_date}`,
      "",
      `【实质已完成的任务列表（共 ${doneLines.length} 项，已严格排除取消归档项）】`,
      doneLines.length > 0 ? doneLines.join("\n") : "（本周期暂无已办结任务）",
      "",
      `【重点事项脉络日志（共 ${logLines.length} 条）】`,
      logLines.length > 0 ? logLines.join("\n") : "（本周期暂无脉络日志）",
      "",
      `【当前仍在等待的卡点（共 ${waitingLines.length} 项）】`,
      waitingLines.length > 0 ? waitingLines.join("\n") : "（当前无挂起等待项）",
    ].join("\n");

    const { text: markdown, modelUsed } = await generateTextForUser({
      user,
      tier: "smart",
      systemInstruction: WEEKLY_REVIEW_SYSTEM_PROMPT,
      prompt,
      temperature: 0.3,
      timeoutMs: 60000,
    });

    return NextResponse.json({
      markdown,
      model_used: modelUsed,
      stats: {
        done_count: doneLines.length,
        logs_count: logLines.length,
        waiting_count: waitingLines.length,
      },
    });
  } catch (err) {
    return handleRouteError(err, "生成周报失败");
  }
}
