import { NextResponse } from "next/server";
import { handleRouteError, requireUser } from "@/lib/supabase/server";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { user, supabase } = await requireUser();
    const { id } = await context.params;
    const body = (await request.json()) as {
      title?: string;
      status?: "active" | "archived";
      record_log?: boolean;
    };

    const { data: before, error: fetchErr } = await supabase
      .from("matters")
      .select("id, title, status")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (fetchErr || !before) {
      return NextResponse.json(
        { error: "未找到该事项" },
        { status: 404 }
      );
    }

    const patch: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (typeof body.title === "string") {
      const trimmed = body.title.trim();
      if (!trimmed) {
        return NextResponse.json(
          { error: "事项名称不能为空" },
          { status: 400 }
        );
      }
      patch.title = trimmed;
    }

    if (body.status === "active" || body.status === "archived") {
      patch.status = body.status;
    }

    const { data: updated, error } = await supabase
      .from("matters")
      .update(patch)
      .eq("id", id)
      .eq("user_id", user.id)
      .select("*")
      .single();

    if (error || !updated) {
      return NextResponse.json(
        { error: error?.message || "更新事项失败" },
        { status: 500 }
      );
    }

    const shouldRecordLog = body.record_log !== false;
    if (body.status === "archived" && before.status !== "archived") {
      await supabase
        .from("tasks")
        .update({ is_today_focus: false })
        .eq("user_id", user.id)
        .eq("matter_id", id)
        .eq("is_today_focus", true)
        .in("status", ["todo", "waiting"]);

      if (shouldRecordLog) {
        await supabase.from("context_logs").insert({
          user_id: user.id,
          matter_id: id,
          content: "已归档该事项",
        });
      }
    } else if (body.status === "active" && before.status === "archived") {
      if (shouldRecordLog) {
        await supabase.from("context_logs").insert({
          user_id: user.id,
          matter_id: id,
          content: "已从归档恢复至进行中",
        });
      }
    }

    return NextResponse.json({ matter: updated });
  } catch (err) {
    return handleRouteError(err, "更新事项失败");
  }
}
