import { NextResponse } from "next/server";
import {
  AUTH_COOKIE_MAX_AGE,
  AUTH_COOKIE_NAME,
  createSessionToken,
  verifyAccessPin,
} from "@/lib/auth";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { pin?: string };
    const pin = typeof body.pin === "string" ? body.pin : "";

    if (!pin.trim()) {
      return NextResponse.json({ error: "请输入访问 PIN 码" }, { status: 400 });
    }

    if (!verifyAccessPin(pin)) {
      return NextResponse.json({ error: "PIN 码不正确" }, { status: 401 });
    }

    const token = await createSessionToken();
    const res = NextResponse.json({ ok: true });
    res.cookies.set(AUTH_COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: AUTH_COOKIE_MAX_AGE,
    });
    return res;
  } catch (err) {
    const message = err instanceof Error ? err.message : "登录鉴权失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
