import { NextResponse } from "next/server";
import { handleRouteError, requireUser } from "@/lib/supabase/server";

export async function GET() {
  try {
    const { user, supabase } = await requireUser();
    const { data, error } = await supabase
      .from("matters")
      .select("*")
      .eq("user_id", user.id)
      .order("updated_at", { ascending: false });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ matters: data ?? [] });
  } catch (err) {
    return handleRouteError(err, "获取事项列表失败");
  }
}

export async function POST(request: Request) {
  try {
    const { user, supabase } = await requireUser();
    const body = (await request.json()) as {
      title?: string;
      template_id?: string;
    };
    const title = (body.title || "").trim();
    if (!title) {
      return NextResponse.json({ error: "事项名称不能为空" }, { status: 400 });
    }

    const { data: matter, error: mErr } = await supabase
      .from("matters")
      .insert({
        user_id: user.id,
        title,
        status: "active",
        is_template: false,
      })
      .select("*")
      .single();

    if (mErr || !matter) {
      return NextResponse.json(
        { error: mErr?.message || "创建事项失败" },
        { status: 500 }
      );
    }

    let createdTasksCount = 0;

    if (body.template_id) {
      const { data: template } = await supabase
        .from("matters")
        .select("title, template_steps")
        .eq("id", body.template_id)
        .eq("user_id", user.id)
        .eq("is_template", true)
        .maybeSingle();

      const steps = Array.isArray(template?.template_steps)
        ? (template.template_steps as string[]).filter(
            (s) => typeof s === "string" && s.trim()
          )
        : [];

      if (steps.length > 0) {
        const taskRows = steps.map((step) => ({
          user_id: user.id,
          title: step.trim(),
          matter_id: matter.id,
          status: "todo",
          is_today_focus: false,
        }));
        const { error: tErr } = await supabase.from("tasks").insert(taskRows);
        if (tErr) {
          return NextResponse.json({ error: tErr.message }, { status: 500 });
        }
        createdTasksCount = steps.length;

        await supabase.from("context_logs").insert({
          user_id: user.id,
          matter_id: matter.id,
          content: `套用模板「${template?.title || "SOP"}」创建事项，自动展开 ${steps.length} 项标准子任务`,
        });
      }
    }

    return NextResponse.json({
      matter,
      created_tasks_count: createdTasksCount,
    });
  } catch (err) {
    return handleRouteError(err, "创建事项失败");
  }
}
