import { Type, type Schema } from "@google/genai";
import { NextResponse } from "next/server";
import { generateStructuredForUser } from "@/lib/llm/router";
import { PET_DIARY_JSON_HINT, PetDiaryResultSchema } from "@/lib/llm/schemas";
import {
  DEFAULT_PET_NAMES,
  PET_PERSONALITY_PROMPTS,
  getBeijingIsoWeekInfo,
  isValidPetId,
  type PetId,
} from "@/lib/pet-config";
import { handleRouteError, requireUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export interface PetMemoryRow {
  id: string;
  user_id?: string;
  period_key: string;
  period_label: string;
  pet_id: string;
  pet_name: string;
  mood_tag: string;
  title: string;
  content: string;
  created_at: string;
}

const DIARY_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    title: {
      type: Type.STRING,
      description: "温润简洁的日记标题（6~14字，不带书名号或引号）",
    },
    mood_tag: {
      type: Type.STRING,
      description: "极简手账天气与心情标签（例：晴 · 暖融融 / 微风 · 稳稳收工）",
    },
    content: {
      type: Type.STRING,
      description: "80~120字的宠物第一人称晨光手账风秘密日记正文",
    },
  },
  required: ["title", "mood_tag", "content"],
};

export async function GET() {
  try {
    const { user, supabase } = await requireUser();
    const week = getBeijingIsoWeekInfo();

    const { data, error } = await supabase
      .from("pet_memories")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const diaries = (data ?? []) as PetMemoryRow[];
    const hasCurrentWeek = diaries.some(
      (d) => d.period_key === week.periodKey
    );

    return NextResponse.json({
      diaries,
      current_period_key: week.periodKey,
      current_period_label: week.periodLabel,
      current_week_title: week.weekTitle,
      has_current_week_diary: hasCurrentWeek,
    });
  } catch (err) {
    return handleRouteError(err, "加载秘密日记失败");
  }
}

export async function POST() {
  try {
    const { user, supabase } = await requireUser();
    const week = getBeijingIsoWeekInfo();

    // 1. Strict deduplication per user: 1 diary per (user_id, period_key)
    const { data: existing, error: existErr } = await supabase
      .from("pet_memories")
      .select("*")
      .eq("user_id", user.id)
      .eq("period_key", week.periodKey)
      .maybeSingle();

    if (existErr) {
      return NextResponse.json({ error: existErr.message }, { status: 500 });
    }

    if (existing) {
      return NextResponse.json({
        diary: existing as PetMemoryRow,
        already_existed: true,
      });
    }

    // 2. Fetch active pet persona & weekly done tasks + context logs for current user
    const [petRes, doneRes, mattersRes, logsRes] = await Promise.all([
      supabase
        .from("pet_state")
        .select("active_pet_id, pet_names, companion_days, snacks_balance")
        .eq("user_id", user.id)
        .eq("singleton_key", "default")
        .maybeSingle(),
      supabase
        .from("tasks")
        .select("id, title, matter_id, completed_at")
        .eq("user_id", user.id)
        .eq("status", "done")
        .gte("completed_at", week.startIso)
        .lte("completed_at", week.endIso)
        .order("completed_at", { ascending: true }),
      supabase
        .from("matters")
        .select("id, title")
        .eq("user_id", user.id)
        .eq("is_template", false)
        .neq("status", "archived"),
      supabase
        .from("context_logs")
        .select("content, matter_id, created_at")
        .eq("user_id", user.id)
        .gte("created_at", week.startIso)
        .lte("created_at", week.endIso)
        .order("created_at", { ascending: true })
        .limit(25),
    ]);

    const activePetId: PetId =
      petRes.data && isValidPetId(petRes.data.active_pet_id)
        ? petRes.data.active_pet_id
        : "shiba_mochi";
    const petNames = (petRes.data?.pet_names ?? {}) as Record<string, string>;
    const petName = petNames[activePetId] || DEFAULT_PET_NAMES[activePetId];

    const matterMap = new Map(
      (mattersRes.data ?? []).map((m) => [m.id, m.title])
    );

    const doneTasks = doneRes.data ?? [];
    const logs = logsRes.data ?? [];

    const doneLines = doneTasks.map((t) => {
      const mName = t.matter_id ? matterMap.get(t.matter_id) : null;
      return mName ? `- [${mName}] ${t.title}` : `- ${t.title}`;
    });

    const logLines = logs.map((l) => {
      const mName = l.matter_id ? matterMap.get(l.matter_id) : null;
      return mName ? `- [${mName}] ${l.content}` : `- ${l.content}`;
    });

    const systemInstruction = [
      `你是陪伴主人工作一整周的桌面萌宠「${petName}」，性格人设：${PET_PERSONALITY_PROMPTS[activePetId]}`,
      `请以你的第一人称视角，结合主人本周实质完成的事项与脉络记录，写一篇 80~120 字的晨光手账风「每周秘密日记」。`,
      `要求：`,
      `1. 自然提到 1~3 个真实推进的事项细节（若本周尚无完成记录，则温和写一篇“清闲休整周”的陪伴日记）；`,
      `2. 融入你在卡片边缘观察主人忙碌、打盹或领晨光零食的小视角；`,
      `3. 文风温暖、有画面感、克制不鸡汤，严禁编造不存在的任务。`,
    ].join("\n");

    const prompt = [
      `日记周期：${week.weekTitle}（${week.periodLabel}）`,
      `累计陪伴天数：第 ${petRes.data?.companion_days ?? 1} 天`,
      "",
      `【本周实质完成的任务（共 ${doneLines.length} 项，已严格排除取消归档项）】`,
      doneLines.length > 0
        ? doneLines.join("\n")
        : "（本周暂无已勾销任务，属于安静休整的一周）",
      "",
      `【本周重点脉络记录（共 ${logLines.length} 条）】`,
      logLines.length > 0 ? logLines.join("\n") : "（本周暂无脉络记录）",
    ].join("\n");

    const { data: generated, modelUsed } = await generateStructuredForUser({
      user,
      tier: "smart",
      systemInstruction,
      prompt,
      schema: PetDiaryResultSchema,
      schemaHint: PET_DIARY_JSON_HINT,
      geminiResponseSchema: DIARY_RESPONSE_SCHEMA,
      temperature: 0.55,
      timeoutMs: 45000,
    });

    const { data: saved, error: saveErr } = await supabase
      .from("pet_memories")
      .insert({
        user_id: user.id,
        period_key: week.periodKey,
        period_label: week.periodLabel,
        pet_id: activePetId,
        pet_name: petName,
        mood_tag: generated.mood_tag?.trim() || "晴 · 暖融融",
        title: generated.title?.trim() || `${week.periodLabel} · 陪伴小记`,
        content: generated.content?.trim() || "",
      })
      .select("*")
      .single();

    if (saveErr || !saved) {
      if (saveErr?.code === "23505") {
        const { data: raceRow } = await supabase
          .from("pet_memories")
          .select("*")
          .eq("user_id", user.id)
          .eq("period_key", week.periodKey)
          .maybeSingle();
        if (raceRow) {
          return NextResponse.json({
            diary: raceRow as PetMemoryRow,
            already_existed: true,
          });
        }
      }
      return NextResponse.json(
        { error: saveErr?.message || "保存秘密日记失败" },
        { status: 500 }
      );
    }

    return NextResponse.json({
      diary: saved as PetMemoryRow,
      already_existed: false,
      model_used: modelUsed,
    });
  } catch (err) {
    return handleRouteError(err, "撰写秘密日记失败");
  }
}
