import { NextResponse } from "next/server";
import { undoStreamEvent } from "@/lib/patch-executor";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    if (!id) {
      return NextResponse.json({ error: "缺少事件 ID" }, { status: 400 });
    }

    const result = await undoStreamEvent(id);
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "撤销操作失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
