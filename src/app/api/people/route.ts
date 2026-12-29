import { NextResponse } from "next/server";
import { handleRouteError, requireUser } from "@/lib/supabase/server";

export async function GET() {
  try {
    const { user, supabase } = await requireUser();
    const { data, error } = await supabase
      .from("people")
      .select("*")
      .eq("user_id", user.id)
      .order("name", { ascending: true });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ people: data ?? [] });
  } catch (err) {
    return handleRouteError(err, "获取协作人列表失败");
  }
}

export async function POST(request: Request) {
  try {
    const { user, supabase } = await requireUser();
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

    const { data, error } = await supabase
      .from("people")
      .insert({
        user_id: user.id,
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
    return handleRouteError(err, "新增协作人失败");
  }
}

export async function PATCH(request: Request) {
  try {
    const { user, supabase } = await requireUser();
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

    const { data, error } = await supabase
      .from("people")
      .update(patch)
      .eq("id", body.id)
      .eq("user_id", user.id)
      .select("*")
      .maybeSingle();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (!data) {
      return NextResponse.json({ error: "未找到该协作人" }, { status: 404 });
    }
    return NextResponse.json({ person: data });
  } catch (err) {
    return handleRouteError(err, "更新协作人失败");
  }
}
