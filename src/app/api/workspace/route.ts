import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { getNowContext } from "@/lib/date";
import type { WorkspaceSnapshot } from "@/types/relay";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const supabase = getSupabaseAdmin();
    const now = getNowContext();

    const [tasksRes, mattersRes, peopleRes, logsRes, eventsRes] =
      await Promise.all([
        supabase
          .from("tasks")
          .select("*")
          .order("sort_order", { ascending: true, nullsFirst: false })
          .order("created_at", { ascending: false }),
        supabase
          .from("matters")
          .select("*")
          .order("updated_at", { ascending: false }),
        supabase
          .from("people")
          .select("*")
          .order("name", { ascending: true }),
        supabase
          .from("context_logs")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(300),
        supabase
          .from("stream_events")
          .select("*", { count: "exact" })
          .order("created_at", { ascending: false })
          .limit(40),
      ]);

    if (tasksRes.error) throw new Error(tasksRes.error.message);
    if (mattersRes.error) throw new Error(mattersRes.error.message);
    if (peopleRes.error) throw new Error(peopleRes.error.message);
    if (logsRes.error) throw new Error(logsRes.error.message);
    if (eventsRes.error) throw new Error(eventsRes.error.message);

    const allMatters = mattersRes.data ?? [];
    const matters = allMatters.filter((m) => !m.is_template);
    const templates = allMatters.filter((m) => m.is_template);

    const payload: WorkspaceSnapshot = {
      tasks: tasksRes.data ?? [],
      matters,
      templates,
      people: peopleRes.data ?? [],
      contextLogs: logsRes.data ?? [],
      streamEvents: eventsRes.data ?? [],
      streamEventCount: eventsRes.count ?? (eventsRes.data?.length ?? 0),
      serverDate: now.todayDateStr,
      timezone: now.timezone,
    };

    return NextResponse.json(payload);
  } catch (err) {
    const message = err instanceof Error ? err.message : "加载工作台数据失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
