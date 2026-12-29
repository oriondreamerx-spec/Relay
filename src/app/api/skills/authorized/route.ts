import { NextResponse } from "next/server";
import { handleRouteError, requireUser } from "@/lib/supabase/server";

export async function GET() {
  try {
    const { user, supabase } = await requireUser();

    const { data, error } = await supabase
      .from("user_skills")
      .select("skill_id, display_order, config_meta")
      .eq("user_id", user.id)
      .eq("enabled", true)
      .order("display_order", { ascending: true });

    if (error) {
      return NextResponse.json(
        { error: error.message || "查询授权技能失败" },
        { status: 500 }
      );
    }

    return NextResponse.json({
      skills: (data ?? []).map((row) => ({
        skill_id: String(row.skill_id),
        display_order: Number(row.display_order ?? 100),
        config_meta:
          row.config_meta && typeof row.config_meta === "object"
            ? (row.config_meta as Record<string, unknown>)
            : {},
      })),
    });
  } catch (err) {
    return handleRouteError(err, "查询授权技能失败");
  }
}
