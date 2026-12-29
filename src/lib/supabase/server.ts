import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

export class UnauthorizedError extends Error {
  readonly status = 401;
  readonly code = "UNAUTHORIZED";
  constructor(message = "未登录或会话已失效，请重新登录") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

export async function createSupabaseServerClient(): Promise<SupabaseClient> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error(
      "Supabase 未配置：请在环境变量中填写 NEXT_PUBLIC_SUPABASE_URL 和 NEXT_PUBLIC_SUPABASE_ANON_KEY"
    );
  }

  const cookieStore = await cookies();

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Called from a Server Component where cookie mutation is not allowed
        }
      },
    },
  });
}

/**
 * Strictly validates the current authenticated user via supabase.auth.getUser().
 * Never trusts unverified getSession() alone.
 */
export async function requireUser(): Promise<{
  user: User;
  supabase: SupabaseClient;
}> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();

  if (error || !data?.user) {
    throw new UnauthorizedError();
  }

  return { user: data.user, supabase };
}

export function isOwnerEmail(email?: string | null): boolean {
  const owner = process.env.OWNER_EMAIL?.trim().toLowerCase();
  if (!owner || !email) return false;
  return email.trim().toLowerCase() === owner;
}

export function handleRouteError(
  err: unknown,
  fallbackMessage: string
): NextResponse {
  if (err instanceof UnauthorizedError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: 401 }
    );
  }

  if (
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    typeof (err as { status: unknown }).status === "number"
  ) {
    const typed = err as { status: number; code?: string; message?: string };
    return NextResponse.json(
      {
        error: typed.message || fallbackMessage,
        ...(typed.code ? { code: typed.code } : {}),
      },
      { status: typed.status }
    );
  }

  const message = err instanceof Error ? err.message : fallbackMessage;
  return NextResponse.json({ error: message }, { status: 500 });
}
