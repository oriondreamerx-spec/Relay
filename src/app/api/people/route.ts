import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

export async function GET() {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("people")
      .select("*")
      .order("name", { ascending: true });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ people: data ?? [] });
  } catch (err) {
    const message = err instanceof Error ? err.message : "获取协作人列表失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      name?: string;
      aliases?: string[];
      role_note?: string | null;
    };
    const name = (body.name || "").trim();
    if (!name) {
      return NextResponse.json({ error: "协作人姓名不能为空" }, { status: 400 });
    }

    const aliases = Array.isArray(body.aliases)
      ? Array.from(new Set(body.aliases.map((a) => a.trim()).filter(Boolean)))
      : [];

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("people")
      .insert({
        name,
        aliases,
        role_note: body.role_note?.trim() || null,
      })
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ person: data });
  } catch (err) {
    const message = err instanceof Error ? err.message : "新增协作人失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const body = (await request.json()) as {
      id?: string;
      name?: string;
      aliases?: string[];
      role_note?: string | null;
    };

    if (!body.id) {
      return NextResponse.json({ error: "缺少协作人 ID" }, { status: 400 });
    }

    const patch: Record<string, unknown> = {};
    if (typeof body.name === "string" && body.name.trim()) {
      patch.name = body.name.trim();
    }
    if (Array.isArray(body.aliases)) {
      patch.aliases = Array.from(
        new Set(body.aliases.map((a) => a.trim()).filter(Boolean))
      );
    }
    if (body.role_note !== undefined) {
      patch.role_note = body.role_note?.trim() || null;
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("people")
      .update(patch)
      .eq("id", body.id)
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ person: data });
  } catch (err) {
    const message = err instanceof Error ? err.message : "更新协作人失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
