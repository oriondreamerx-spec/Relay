import { NextResponse } from "next/server";
import { getNowContext } from "@/lib/date";
import { getUserSettingsRow } from "@/lib/llm/router";
import { handleRouteError, requireUser } from "@/lib/supabase/server";
import type { WorkspaceSnapshot } from "@/types/relay";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { user, supabase } = await requireUser();
    const now = getNowContext();

    const [tasksRes, mattersRes, peopleRes, logsRes, eventsRes, settingsRow] =
      await Promise.all([
        supabase
          .from("tasks")
          .select("*")
          .eq("user_id", user.id)
          .order("sort_order", { ascending: true, nullsFirst: false })
          .order("created_at", { ascending: false }),
        supabase
          .from("matters")
          .select("*")
          .eq("user_id", user.id)
          .order("updated_at", { ascending: false }),
        supabase
          .from("people")
          .select("*")
          .eq("user_id", user.id)
          .order("name", { ascending: true }),
        supabase
          .from("context_logs")
          .select("*")
          .eq("user_id", user.id)
          .order("created_at", { ascending: false })
          .limit(300),
        supabase
          .from("stream_events")
          .select("*", { count: "exact" })
          .eq("user_id", user.id)
          .order("created_at", { ascending: false })
          .limit(40),
        getUserSettingsRow(user).catch(() => null),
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
      timezone: settingsRow?.timezone || now.timezone,
      userId: user.id,
      userEmail: user.email || "",
      displayName: settingsRow?.display_name ?? null,
      hasAsrModel: Boolean(settingsRow?.asr_model?.provider),
    };

    return NextResponse.json(payload);
  } catch (err) {
    return handleRouteError(err, "加载工作台数据失败");
  }
}
