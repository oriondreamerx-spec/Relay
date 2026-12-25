import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      orderedIds?: string[];
    };

    const orderedIds = Array.isArray(body.orderedIds)
      ? body.orderedIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      : [];

    if (orderedIds.length === 0) {
      return NextResponse.json(
        { error: "缺少待排序的任务 ID 列表" },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();
    const results = await Promise.all(
      orderedIds.map((id, idx) =>
        supabase
          .from("tasks")
          .update({ sort_order: idx })
          .eq("id", id)
      )
    );

    const failed = results.find((r) => r.error);
    if (failed?.error) {
      return NextResponse.json(
        { error: failed.error.message },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, count: orderedIds.length });
  } catch (err) {
    const message = err instanceof Error ? err.message : "保存排序失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
