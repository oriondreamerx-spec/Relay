import { NextResponse } from "next/server";
import { handleRouteError, requireUser } from "@/lib/supabase/server";

export async function POST(request: Request) {
  try {
    const { user, supabase } = await requireUser();
    const body = (await request.json()) as {
      title?: string;
      matter_id?: string | null;
      person_id?: string | null;
      is_today_focus?: boolean;
      note?: string | null;
    };

    const title = (body.title || "").trim();
    if (!title) {
      return NextResponse.json({ error: "任务标题不能为空" }, { status: 400 });
    }

    const { data: task, error } = await supabase
      .from("tasks")
      .insert({
        user_id: user.id,
        title,
        matter_id: body.matter_id || null,
        person_id: body.person_id || null,
        status: "todo",
        is_today_focus: Boolean(body.is_today_focus),
        note:
          typeof body.note === "string" && body.note.trim()
            ? body.note.trim()
            : null,
      })
      .select("*")
      .single();

    if (error || !task) {
      return NextResponse.json(
        { error: error?.message || "创建任务失败" },
        { status: 500 }
      );
    }

    if (task.matter_id) {
      await supabase.from("context_logs").insert({
        user_id: user.id,
        matter_id: task.matter_id,
        person_id: task.person_id,
        content: `新增子任务：${title}`,
      });
    }

    return NextResponse.json({ task });
  } catch (err) {
    return handleRouteError(err, "创建任务失败");
  }
}
