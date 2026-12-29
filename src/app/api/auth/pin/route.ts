import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json(
    {
      error: "PIN_AUTH_DEPRECATED",
      message: "单密码 PIN 登录已停用，请使用邮箱与密码登录。",
    },
    { status: 410 }
  );
}

export async function GET() {
  return NextResponse.json(
    {
      error: "PIN_AUTH_DEPRECATED",
      message: "单密码 PIN 登录已停用，请使用邮箱与密码登录。",
    },
    { status: 410 }
  );
}
