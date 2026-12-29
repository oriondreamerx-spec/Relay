import { NextResponse } from "next/server";
import { buildTaskIcs } from "@/lib/ics";
import { handleRouteError, requireUser } from "@/lib/supabase/server";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { user, supabase } = await requireUser();
    const { id } = await context.params;

    const { data: task, error } = await supabase
      .from("tasks")
      .select("*")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (error || !task) {
      return NextResponse.json({ error: "未找到该任务" }, { status: 404 });
    }

    if (!task.due_time) {
      return NextResponse.json(
        { error: "该任务未设置具体时间，无法导出日历文件" },
        { status: 400 }
      );
    }

    let matterTitle: string | null = null;
    let personName: string | null = null;

    if (task.matter_id) {
      const { data: m } = await supabase
        .from("matters")
        .select("title")
        .eq("id", task.matter_id)
        .eq("user_id", user.id)
        .maybeSingle();
      matterTitle = m?.title ?? null;
    }

    if (task.person_id) {
      const { data: p } = await supabase
        .from("people")
        .select("name")
        .eq("id", task.person_id)
        .eq("user_id", user.id)
        .maybeSingle();
      personName = p?.name ?? null;
    }

    const icsContent = buildTaskIcs({
      id: task.id,
      title: task.title,
      dueTime: task.due_time,
      matterTitle,
      personName,
    });

    const safeFileName = encodeURIComponent(`${task.title.slice(0, 30)}.ics`);

    return new NextResponse(icsContent, {
      status: 200,
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": `attachment; filename*=UTF-8''${safeFileName}`,
      },
    });
  } catch (err) {
    return handleRouteError(err, "导出 .ics 失败");
  }
}
