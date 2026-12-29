import { NextResponse } from "next/server";
import {
  BEIJING_TIMEZONE,
  calcDaysSince,
  formatTimeHM,
  getBeijingDateStr,
  isSameDayInTimezone,
} from "@/lib/date";
import { generateTextForUser } from "@/lib/llm/router";
import {
  DEFAULT_PET_NAMES,
  LOCAL_FALLBACK_GREETINGS,
  PET_PERSONALITY_PROMPTS,
  getYesterdayBeijingDateStr,
  isValidPetId,
  type PetId,
} from "@/lib/pet-config";
import { requireUser, UnauthorizedError } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type TimeSlot = "morning" | "afternoon" | "evening";

const SLOT_LABELS: Record<TimeSlot, string> = {
  morning: "晨曦（上午）",
  afternoon: "午后（下午）",
  evening: "傍晚（晚间）",
};

function pickFallback(petId: PetId, slot: TimeSlot): string {
  const list = LOCAL_FALLBACK_GREETINGS[petId][slot];
  return list[Math.floor(Math.random() * list.length)];
}

export async function POST(request: Request) {
  let slot: TimeSlot = "morning";
  let activePetId: PetId = "shiba_mochi";

  try {
    const { user, supabase } = await requireUser();

    const body = (await request.json().catch(() => ({}))) as {
      slot?: TimeSlot;
      force?: boolean;
    };
    if (
      body.slot === "morning" ||
      body.slot === "afternoon" ||
      body.slot === "evening"
    ) {
      slot = body.slot;
    }
    const force = Boolean(body.force);
    const today = getBeijingDateStr();
    const yesterday = getYesterdayBeijingDateStr();

    // 1. Read user's pet_state and check cache hit (0 tokens!)
    const { data: petRow, error: petErr } = await supabase
      .from("pet_state")
      .select("active_pet_id, pet_names, cached_greeting")
      .eq("user_id", user.id)
      .eq("singleton_key", "default")
      .maybeSingle();

    if (petErr) {
      return NextResponse.json({
        text: pickFallback(activePetId, slot),
        cached: false,
        fallback: true,
        slot,
        pet_id: activePetId,
      });
    }

    if (petRow && isValidPetId(petRow.active_pet_id)) {
      activePetId = petRow.active_pet_id;
    }

    const petNames = (petRow?.pet_names ?? {}) as Record<string, string>;
    const petName = petNames[activePetId] || DEFAULT_PET_NAMES[activePetId];

    const cached = petRow?.cached_greeting as {
      date?: string;
      slot?: string;
      pet_id?: string;
      text?: string;
    } | null;

    if (
      !force &&
      cached &&
      cached.date === today &&
      cached.slot === slot &&
      cached.pet_id === activePetId &&
      typeof cached.text === "string" &&
      cached.text.trim().length > 0
    ) {
      return NextResponse.json({
        text: cached.text.trim(),
        cached: true,
        fallback: false,
        slot,
        pet_id: activePetId,
      });
    }

    // 2. Assemble ultra-compact work summary from current user's tasks
    const { data: tasksData } = await supabase
      .from("tasks")
      .select(
        "id, title, status, due_time, due_time_label, waiting_since, first_seen_date, completed_at, is_today_focus"
      )
      .eq("user_id", user.id)
      .neq("status", "archived");

    const tasks = tasksData ?? [];
    const scheduledToday = tasks
      .filter(
        (t) =>
          t.status !== "done" &&
          t.due_time &&
          isSameDayInTimezone(t.due_time, today, BEIJING_TIMEZONE)
      )
      .sort((a, b) => (a.due_time || "").localeCompare(b.due_time || ""));

    const waitingSorted = tasks
      .filter((t) => t.status === "waiting")
      .map((t) => ({
        title: t.title,
        days: calcDaysSince(t.waiting_since || t.first_seen_date),
      }))
      .sort((a, b) => b.days - a.days);

    const yesterdayDoneCount = tasks.filter(
      (t) =>
        t.status === "done" &&
        isSameDayInTimezone(t.completed_at, yesterday, BEIJING_TIMEZONE)
    ).length;

    const openTodoCount = tasks.filter((t) => t.status === "todo").length;

    const nextMeetingText = scheduledToday[0]
      ? `${scheduledToday[0].due_time_label || formatTimeHM(scheduledToday[0].due_time, BEIJING_TIMEZONE)}「${scheduledToday[0].title}」`
      : "暂无固定时间日程";

    const longestWaitingText = waitingSorted[0]
      ? `「${waitingSorted[0].title}」（已等 ${waitingSorted[0].days} 天）`
      : "暂无等待卡点";

    const systemInstruction = [
      `你现在是住在用户个人工作台「Dawn（晨光）」右上角卡片边缘的桌面萌宠「${petName}」。`,
      `性格人设：${PET_PERSONALITY_PROMPTS[activePetId]}`,
      `请结合当前时段（${SLOT_LABELS[slot]}）与用户真实工作摘要，说一句 15~28 字的中文轻问候。`,
      `要求：自然贴合你的宠物人设，巧妙点出 1 个具体工作线索（如某场日程、等待最久的事项或昨天的战果），不要机械报流水账，不要说教，不要加引号或多余前后缀，直接输出那一句话。`,
    ].join("\n");

    const prompt = [
      `当前日期：${today}（${SLOT_LABELS[slot]}）`,
      `今日定死时间日程：共 ${scheduledToday.length} 场，最近一场：${nextMeetingText}`,
      `等待最久的外部协作/审批：${longestWaitingText}`,
      `昨日已完成任务数：${yesterdayDoneCount} 项`,
      `当前未完成待办总数：${openTodoCount} 项`,
    ].join("\n");

    const { text: rawText, modelUsed } = await generateTextForUser({
      user,
      tier: "fast",
      systemInstruction,
      prompt,
      temperature: 0.65,
      timeoutMs: 12000,
    });

    const cleaned = rawText
      .replace(/^["'“”「」\s]+|["'“”「」\s]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();

    const finalText = cleaned || pickFallback(activePetId, slot);

    // 3. Persist cached_greeting back to current user's pet_state
    await supabase
      .from("pet_state")
      .update({
        cached_greeting: {
          date: today,
          slot,
          pet_id: activePetId,
          text: finalText,
        },
      })
      .eq("user_id", user.id)
      .eq("singleton_key", "default");

    return NextResponse.json({
      text: finalText,
      cached: false,
      fallback: false,
      slot,
      pet_id: activePetId,
      model_used: modelUsed,
    });
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: 401 }
      );
    }
    // Graceful silent degradation to local personality lines (e.g., LLM_KEY_MISSING or timeout)
    return NextResponse.json({
      text: pickFallback(activePetId, slot),
      cached: false,
      fallback: true,
      slot,
      pet_id: activePetId,
    });
  }
}
