import { NextResponse } from "next/server";
import { handleRouteError, requireUser } from "@/lib/supabase/server";
import type { TaskStatus, WaitingType } from "@/types/relay";

interface TaskPatchBody {
  action?: "receive_progress";
  progress_note?: string;
  title?: string;
  status?: TaskStatus;
  waiting_type?: WaitingType | null;
  is_today_focus?: boolean;
  due_time?: string | null;
  due_time_label?: string | null;
  follow_up_date?: string | null;
  cancel_reason?: string | null;
  matter_id?: string | null;
  person_id?: string | null;
  note?: string | null;
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { user, supabase } = await requireUser();
    const { id } = await context.params;
    const body = (await request.json()) as TaskPatchBody;

    const { data: existing, error: fetchErr } = await supabase
      .from("tasks")
      .select("*")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (fetchErr || !existing) {
      return NextResponse.json({ error: "未找到该任务" }, { status: 404 });
    }

    const nowIso = new Date().toISOString();

    if (body.action === "receive_progress") {
      const { data: updated, error: updErr } = await supabase
        .from("tasks")
        .update({
          status: "todo",
          is_today_focus: true,
          waiting_since: null,
          waiting_type: null,
          completed_at: null,
        })
        .eq("id", id)
        .eq("user_id", user.id)
        .select("*")
        .single();

      if (updErr) {
        return NextResponse.json({ error: updErr.message }, { status: 500 });
      }

      const note = body.progress_note?.trim();
      const logContent = note
        ? `已收到对方推进（「${existing.title}」），转入我方待办：${note}`
        : `已收到对方推进（「${existing.title}」），转入我方待办`;

      await supabase.from("context_logs").insert({
        user_id: user.id,
        matter_id: existing.matter_id,
        person_id: existing.person_id,
        content: logContent,
      });

      return NextResponse.json({ task: updated });
    }

    const patch: Record<string, unknown> = {};

    if (typeof body.title === "string" && body.title.trim()) {
      patch.title = body.title.trim();
    }
    if (typeof body.is_today_focus === "boolean") {
      patch.is_today_focus = body.is_today_focus;
    }
    if (body.due_time !== undefined) patch.due_time = body.due_time;
    if (body.due_time_label !== undefined) {
      patch.due_time_label = body.due_time_label;
    }
    if (body.follow_up_date !== undefined) {
      patch.follow_up_date = body.follow_up_date;
    }
    if (body.matter_id !== undefined) patch.matter_id = body.matter_id;
    if (body.person_id !== undefined) patch.person_id = body.person_id;
    if (body.note !== undefined) {
      patch.note =
        typeof body.note === "string" && body.note.trim()
          ? body.note.trim()
          : null;
    }

    if (body.status) {
      patch.status = body.status;
      if (body.status === "waiting") {
        patch.waiting_type =
          body.waiting_type ?? existing.waiting_type ?? "external";
        if (existing.status !== "waiting" || !existing.waiting_since) {
          patch.waiting_since = nowIso;
        }
        patch.completed_at = null;
      } else if (body.status === "done") {
        patch.completed_at = nowIso;
        patch.waiting_since = null;
        patch.waiting_type = null;
      } else if (body.status === "archived") {
        patch.cancel_reason = body.cancel_reason || "已取消/无需跟进";
        patch.waiting_since = null;
        patch.waiting_type = null;
        patch.is_today_focus = false;
      } else if (body.status === "todo") {
        patch.waiting_since = null;
        patch.waiting_type = null;
        patch.completed_at = null;
      }
    } else if (body.waiting_type !== undefined) {
      patch.waiting_type = body.waiting_type;
    }

    const { data: updated, error: updErr } = await supabase
      .from("tasks")
      .update(patch)
      .eq("id", id)
      .eq("user_id", user.id)
      .select("*")
      .single();

    if (updErr) {
      return NextResponse.json({ error: updErr.message }, { status: 500 });
    }

    return NextResponse.json({ task: updated });
  } catch (err) {
    return handleRouteError(err, "更新任务失败");
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { user, supabase } = await requireUser();
    const { id } = await context.params;
    const { data, error } = await supabase
      .from("tasks")
      .delete()
      .eq("id", id)
      .eq("user_id", user.id)
      .select("id")
      .maybeSingle();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (!data) {
      return NextResponse.json({ error: "未找到该任务" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleRouteError(err, "删除任务失败");
  }
}
