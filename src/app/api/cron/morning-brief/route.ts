import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { calcDaysSince, getNowContext, isSameDayInTimezone } from "@/lib/date";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");

  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const supabase = getSupabaseAdmin();
    const now = getNowContext();

    const { data: activeTasks, error } = await supabase
      .from("tasks")
      .select("*")
      .in("status", ["todo", "waiting"]);

    if (error) throw new Error(error.message);

    const tasks = activeTasks ?? [];
    const todayScheduled = tasks.filter((t) =>
      isSameDayInTimezone(t.due_time, now.todayDateStr, now.timezone)
    );
    const overdueWaiting = tasks.filter((t) => {
      if (t.status !== "waiting") return false;
      const days = calcDaysSince(t.waiting_since);
      const dueFollowUp =
        t.follow_up_date && t.follow_up_date <= now.todayDateStr;
      return days >= 2 || Boolean(dueFollowUp);
    });
    const stagnantTodos = tasks.filter(
      (t) => t.status === "todo" && calcDaysSince(t.first_seen_date) >= 4
    );

    return NextResponse.json({
      ok: true,
      date: now.todayDateStr,
      timezone: now.timezone,
      summary: {
        scheduled_today: todayScheduled.length,
        ping_today: overdueWaiting.length,
        stagnant_todos: stagnantTodos.length,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "晨间巡检执行失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
