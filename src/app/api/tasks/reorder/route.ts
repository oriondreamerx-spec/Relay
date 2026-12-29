import { NextResponse } from "next/server";
import { handleRouteError, requireUser } from "@/lib/supabase/server";

export async function POST(request: Request) {
  try {
    const { user, supabase } = await requireUser();
    const body = (await request.json()) as {
      orderedIds?: string[];
    };

    const orderedIds = Array.isArray(body.orderedIds)
      ? body.orderedIds.filter(
          (id): id is string => typeof id === "string" && id.trim().length > 0
        )
      : [];

    if (orderedIds.length === 0) {
      return NextResponse.json(
        { error: "缺少待排序的任务 ID 列表" },
        { status: 400 }
      );
    }

    const results = await Promise.all(
      orderedIds.map((id, idx) =>
        supabase
          .from("tasks")
          .update({ sort_order: idx })
          .eq("id", id)
          .eq("user_id", user.id)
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
    return handleRouteError(err, "保存排序失败");
  }
}
