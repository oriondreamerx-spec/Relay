import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = (await request.json()) as {
      title?: string;
      status?: "active" | "archived";
    };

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

    const supabase = getSupabaseAdmin();
    const { data: updated, error } = await supabase
      .from("matters")
      .update(patch)
      .eq("id", id)
      .select("*")
      .single();

    if (error || !updated) {
      return NextResponse.json(
        { error: error?.message || "更新事项失败" },
        { status: 500 }
      );
    }

    return NextResponse.json({ matter: updated });
  } catch (err) {
    const message = err instanceof Error ? err.message : "更新事项失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
