import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { generateStructuredJson, getNeonModel } from "@/lib/gemini";
import {
  EXTRACT_TEMPLATE_SCHEMA,
  EXTRACT_TEMPLATE_SYSTEM_PROMPT,
} from "@/lib/prompts";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { matter_id?: string };
    if (!body.matter_id) {
      return NextResponse.json({ error: "缺少 matter_id" }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const { data: matter, error: mErr } = await supabase
      .from("matters")
      .select("*")
      .eq("id", body.matter_id)
      .single();

    if (mErr || !matter) {
      return NextResponse.json({ error: "未找到对应事项" }, { status: 404 });
    }

    // Fetch all tasks under this matter except archived
    const { data: tasks, error: tErr } = await supabase
      .from("tasks")
      .select("title, status, created_at")
      .eq("matter_id", body.matter_id)
      .neq("status", "archived")
      .order("created_at", { ascending: true });

    if (tErr) throw new Error(tErr.message);

    if (!tasks || tasks.length === 0) {
      return NextResponse.json(
        { error: "该事项下暂无可提炼的子任务" },
        { status: 400 }
      );
    }

    const prompt = [
      `【原事项名称】${matter.title}`,
      "【历史子任务清单】",
      ...tasks.map((t, idx) => `${idx + 1}. ${t.title}（状态：${t.status}）`),
    ].join("\n");

    const model = getNeonModel();
    const extracted = await generateStructuredJson<{
      template_title: string;
      steps: string[];
    }>({
      model,
      systemInstruction: EXTRACT_TEMPLATE_SYSTEM_PROMPT,
      prompt,
      responseSchema: EXTRACT_TEMPLATE_SCHEMA,
      temperature: 0.25,
      timeoutMs: 50000,
    });

    const cleanSteps = (extracted.steps ?? [])
      .map((s) => s.trim())
      .filter(Boolean);

    const { data: savedTemplate, error: saveErr } = await supabase
      .from("matters")
      .insert({
        title: extracted.template_title?.trim() || `${matter.title} 标准模板`,
        status: "active",
        is_template: true,
        template_steps: cleanSteps,
      })
      .select("*")
      .single();

    if (saveErr || !savedTemplate) {
      throw new Error(saveErr?.message || "保存 SOP 模板失败");
    }

    return NextResponse.json({
      template: savedTemplate,
      model_used: model,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "抽离 SOP 模板失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
