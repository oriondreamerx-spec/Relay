import { NextResponse } from "next/server";
import { z } from "zod";
import { handleRouteError, requireUser } from "@/lib/supabase/server";

const LogCompletionSchema = z.object({
  skill_id: z.string().min(1).max(80),
  skill_name: z.string().min(1).max(80),
  summary_title: z.string().min(1).max(140),
  summary_note: z.string().max(400).optional().default(""),
});

export async function POST(request: Request) {
  try {
    const { user, supabase } = await requireUser();
    const raw = await request.json().catch(() => null);
    const parsed = LogCompletionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "参数格式不正确，仅允许记录脱敏完成摘要" },
        { status: 400 }
      );
    }

    const { skill_name, summary_title, summary_note } = parsed.data;
    const safeTitle = summary_title.replace(/[\r\n]+/g, " ").trim().slice(0, 140);
    const safeNote = (
      summary_note.trim() ||
      `通过本地技能运行时完成「${skill_name.trim()}」执行。`
    ).slice(0, 400);

    const { data: task, error } = await supabase
      .from("tasks")
      .insert({
        user_id: user.id,
        title: safeTitle,
        status: "done",
        is_today_focus: true,
        completed_at: new Date().toISOString(),
        note: safeNote,
      })
      .select("*")
      .single();

    if (error || !task) {
      return NextResponse.json(
        { error: error?.message || "写入完成记录失败" },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, task });
  } catch (err) {
    return handleRouteError(err, "写入完成记录失败");
  }
}
