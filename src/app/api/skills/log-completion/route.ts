import { NextResponse } from "next/server";
import { z } from "zod";
import { handleRouteError, requireUser } from "@/lib/supabase/server";

const LogCompletionSchema = z.object({
  skill_id: z.string().min(1).max(64),
  semester: z.string().min(1).max(32),
  verified_count: z.number().int().min(0).max(500),
  skipped_count: z.number().int().min(0).max(500).default(0),
  failed_count: z.number().int().min(0).max(500).default(0),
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

    const { skill_id, semester, verified_count, skipped_count, failed_count } =
      parsed.data;

    // Verify the current user is authorized for this skill
    const { data: grant, error: grantErr } = await supabase
      .from("user_skills")
      .select("skill_id")
      .eq("user_id", user.id)
      .eq("skill_id", skill_id)
      .eq("enabled", true)
      .maybeSingle();

    if (grantErr || !grant) {
      return NextResponse.json(
        { error: "当前账户未授权该技能" },
        { status: 403 }
      );
    }

    // Strictly sanitized de-identified summary: zero student names, IDs, or scores
    const safeSemester = semester.replace(/[^\w\u4e00-\u9fa5\-./ ]/g, "").trim();
    const totalSaved = verified_count + skipped_count;
    const title = `已完成 ${safeSemester} 学期成绩单批量下载（共 ${totalSaved} 份，已存本机）`;
    const note =
      failed_count > 0
        ? `本地技能引擎自动核对：新验算 ${verified_count} 份，跳过已有 ${skipped_count} 份，另有 ${failed_count} 份待重试（所有成绩文件仅存本机）。`
        : `本地技能引擎自动核对通过：新验算 ${verified_count} 份${
            skipped_count > 0 ? `，断点跳过 ${skipped_count} 份` : ""
          }（所有成绩文件仅存本机）。`;

    const { data: task, error } = await supabase
      .from("tasks")
      .insert({
        user_id: user.id,
        title,
        status: "done",
        is_today_focus: true,
        completed_at: new Date().toISOString(),
        note,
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
