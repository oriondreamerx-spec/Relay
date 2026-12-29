import { NextResponse } from "next/server";
import { undoStreamEvent } from "@/lib/patch-executor";
import { handleRouteError, requireUser } from "@/lib/supabase/server";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { user, supabase } = await requireUser();
    const { id } = await context.params;
    if (!id) {
      return NextResponse.json({ error: "缺少事件 ID" }, { status: 400 });
    }

    const result = await undoStreamEvent(supabase, user.id, id);
    return NextResponse.json(result);
  } catch (err) {
    return handleRouteError(err, "撤销操作失败");
  }
}
