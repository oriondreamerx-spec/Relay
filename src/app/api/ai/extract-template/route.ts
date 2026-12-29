import { NextResponse } from "next/server";
import { generateStructuredForUser } from "@/lib/llm/router";
import {
  EXTRACT_TEMPLATE_JSON_HINT,
  ExtractTemplateResultSchema,
} from "@/lib/llm/schemas";
import {
  EXTRACT_TEMPLATE_SCHEMA,
  EXTRACT_TEMPLATE_SYSTEM_PROMPT,
} from "@/lib/prompts";
import { handleRouteError, requireUser } from "@/lib/supabase/server";

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const { user, supabase } = await requireUser();
    const body = (await request.json()) as { matter_id?: string };
    if (!body.matter_id) {
      return NextResponse.json({ error: "缺少 matter_id" }, { status: 400 });
    }

    const { data: matter, error: mErr } = await supabase
      .from("matters")
      .select("*")
      .eq("id", body.matter_id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (mErr || !matter) {
      return NextResponse.json({ error: "未找到对应事项" }, { status: 404 });
    }

    const { data: tasks, error: tErr } = await supabase
      .from("tasks")
      .select("title, status, created_at")
      .eq("user_id", user.id)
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

    const { data: extracted, modelUsed } = await generateStructuredForUser({
      user,
      tier: "smart",
      systemInstruction: EXTRACT_TEMPLATE_SYSTEM_PROMPT,
      prompt,
      schema: ExtractTemplateResultSchema,
      schemaHint: EXTRACT_TEMPLATE_JSON_HINT,
      geminiResponseSchema: EXTRACT_TEMPLATE_SCHEMA,
      temperature: 0.25,
      timeoutMs: 50000,
    });

    const cleanSteps = (extracted.steps ?? [])
      .map((s) => s.trim())
      .filter(Boolean);

    const { data: savedTemplate, error: saveErr } = await supabase
      .from("matters")
      .insert({
        user_id: user.id,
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
      model_used: modelUsed,
    });
  } catch (err) {
    return handleRouteError(err, "抽离 SOP 模板失败");
  }
}
