import { NextResponse } from "next/server";
import { calcDaysSince, getNowContext, isSameDayInTimezone } from "@/lib/date";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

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
      .select("id, user_id, status, due_time, waiting_since, follow_up_date, first_seen_date")
      .in("status", ["todo", "waiting"]);

    if (error) throw new Error(error.message);

    // Group strictly by user_id for tenant-isolated inspection
    const byUser = new Map<string, typeof activeTasks>();
    for (const t of activeTasks ?? []) {
      const uid = t.user_id as string;
      if (!uid) continue;
      const list = byUser.get(uid) ?? [];
      list.push(t);
      byUser.set(uid, list);
    }

    const perUserSummary: Array<{
      user_id: string;
      scheduled_today: number;
      ping_today: number;
      stagnant_todos: number;
    }> = [];

    let totalScheduled = 0;
    let totalPing = 0;
    let totalStagnant = 0;

    for (const [userId, tasks] of byUser.entries()) {
      const scheduledToday = tasks.filter((t) =>
        isSameDayInTimezone(t.due_time, now.todayDateStr, now.timezone)
      ).length;
      const overdueWaiting = tasks.filter((t) => {
        if (t.status !== "waiting") return false;
        const days = calcDaysSince(t.waiting_since);
        const dueFollowUp =
          t.follow_up_date && t.follow_up_date <= now.todayDateStr;
        return days >= 2 || Boolean(dueFollowUp);
      }).length;
      const stagnantTodos = tasks.filter(
        (t) => t.status === "todo" && calcDaysSince(t.first_seen_date) >= 4
      ).length;

      totalScheduled += scheduledToday;
      totalPing += overdueWaiting;
      totalStagnant += stagnantTodos;

      perUserSummary.push({
        user_id: userId,
        scheduled_today: scheduledToday,
        ping_today: overdueWaiting,
        stagnant_todos: stagnantTodos,
      });
    }

    return NextResponse.json({
      ok: true,
      date: now.todayDateStr,
      timezone: now.timezone,
      users_inspected: perUserSummary.length,
      summary: {
        scheduled_today: totalScheduled,
        ping_today: totalPing,
        stagnant_todos: totalStagnant,
      },
      per_user: perUserSummary,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "晨间巡检执行失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
