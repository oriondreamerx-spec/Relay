import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function POST() {
  try {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();

    const response = NextResponse.json({ ok: true });
    // Clear legacy PIN cookie if any exists in old browsers
    response.cookies.set("relay_session", "", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 0,
    });
    return response;
  } catch (err) {
    const message = err instanceof Error ? err.message : "退出登录失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
