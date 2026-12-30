import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { getBeijingDateStr } from "@/lib/date";
import {
  ACCESSORY_PRICES,
  DEFAULT_EQUIPPED_ACCESSORIES,
  DEFAULT_PET_NAMES,
  PET_UNLOCK_PRICES,
  isValidAccessoryId,
  isValidPetId,
  type PetAccessoryId,
  type PetId,
} from "@/lib/pet-config";
import { handleRouteError, requireUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export interface PetStateRow {
  id: string;
  user_id?: string;
  singleton_key: string;
  active_pet_id: PetId;
  pet_names: Record<string, string>;
  snacks_balance: number;
  total_snacks_earned: number;
  unlocked_pets: string[];
  unlocked_accessories: string[];
  equipped_accessories: Record<string, string>;
  companion_days: number;
  last_active_date: string;
  snooze_mode: boolean;
  cached_greeting: {
    date: string;
    slot: "morning" | "afternoon" | "evening";
    pet_id: string;
    text: string;
  } | null;
  created_at: string;
  updated_at: string;
}

function normalizeStateRow(row: PetStateRow): PetStateRow {
  return {
    ...row,
    active_pet_id: isValidPetId(row.active_pet_id)
      ? row.active_pet_id
      : "shiba_mochi",
    pet_names: { ...DEFAULT_PET_NAMES, ...(row.pet_names ?? {}) },
    unlocked_pets:
      Array.isArray(row.unlocked_pets) && row.unlocked_pets.length > 0
        ? row.unlocked_pets
        : ["shiba_mochi"],
    unlocked_accessories:
      Array.isArray(row.unlocked_accessories) &&
      row.unlocked_accessories.length > 0
        ? row.unlocked_accessories
        : ["none", "sprout", "sunglasses", "scarf"],
    equipped_accessories: {
      ...DEFAULT_EQUIPPED_ACCESSORIES,
      ...(row.equipped_accessories ?? {}),
    },
    snacks_balance: Math.max(0, Number(row.snacks_balance ?? 0)),
    total_snacks_earned: Math.max(0, Number(row.total_snacks_earned ?? 0)),
    companion_days: Math.max(1, Number(row.companion_days ?? 1)),
    snooze_mode: Boolean(row.snooze_mode),
  };
}

async function ensurePetStateRow(
  supabase: SupabaseClient,
  userId: string
): Promise<PetStateRow> {
  const today = getBeijingDateStr();

  const { data: existing, error: fetchErr } = await supabase
    .from("pet_state")
    .select("*")
    .eq("user_id", userId)
    .eq("singleton_key", "default")
    .maybeSingle();

  if (fetchErr) {
    throw new Error(fetchErr.message);
  }

  if (existing) {
    return normalizeStateRow(existing as PetStateRow);
  }

  const { data: inserted, error: insertErr } = await supabase
    .from("pet_state")
    .insert({
      user_id: userId,
      singleton_key: "default",
      last_active_date: today,
    })
    .select("*")
    .single();

  if (insertErr || !inserted) {
    if (insertErr?.code === "23505") {
      const { data: raceRow } = await supabase
        .from("pet_state")
        .select("*")
        .eq("user_id", userId)
        .eq("singleton_key", "default")
        .maybeSingle();
      if (raceRow) return normalizeStateRow(raceRow as PetStateRow);
    }
    throw new Error(insertErr?.message || "初始化宠物状态失败");
  }

  return normalizeStateRow(inserted as PetStateRow);
}

export async function GET() {
  try {
    const { user, supabase } = await requireUser();
    const today = getBeijingDateStr();
    let state = await ensurePetStateRow(supabase, user.id);

    if (!state.last_active_date || state.last_active_date < today) {
      const { data: updated, error: updErr } = await supabase
        .from("pet_state")
        .update({
          companion_days: state.companion_days + 1,
          last_active_date: today,
        })
        .eq("user_id", user.id)
        .eq("singleton_key", "default")
        .lt("last_active_date", today)
        .select("*")
        .maybeSingle();

      if (!updErr && updated) {
        state = normalizeStateRow(updated as PetStateRow);
      }
    }

    return NextResponse.json({ state, serverDate: today });
  } catch (err) {
    return handleRouteError(err, "加载宠物状态失败");
  }
}

interface PatchBody {
  action?:
    | "award_snacks"
    | "unlock_pet"
    | "switch_pet"
    | "rename_pet"
    | "unlock_accessory"
    | "equip_accessory"
    | "toggle_snooze";
  payload?: Record<string, unknown>;
}

export async function PATCH(request: Request) {
  try {
    const { user, supabase } = await requireUser();
    const body = (await request.json()) as PatchBody;
    const action = body.action;
    const payload = body.payload ?? {};

    if (!action) {
      return NextResponse.json({ error: "缺少 action 参数" }, { status: 400 });
    }

    const current = await ensurePetStateRow(supabase, user.id);

    let patch: Record<string, unknown> = {};

    switch (action) {
      case "award_snacks": {
        const rawAmount = Number(payload.amount);
        if (!Number.isFinite(rawAmount) || rawAmount <= 0 || rawAmount > 50) {
          return NextResponse.json(
            { error: "零食奖励数量不合法" },
            { status: 400 }
          );
        }
        const amount = Math.floor(rawAmount);
        patch = {
          snacks_balance: current.snacks_balance + amount,
          total_snacks_earned: current.total_snacks_earned + amount,
        };
        break;
      }

      case "unlock_pet": {
        const petId = payload.pet_id;
        if (!isValidPetId(petId)) {
          return NextResponse.json({ error: "无效的伙伴 ID" }, { status: 400 });
        }
        if (current.unlocked_pets.includes(petId)) {
          return NextResponse.json({
            state: current,
            message: "该伙伴已在小窝中",
          });
        }
        const price = PET_UNLOCK_PRICES[petId];
        if (current.snacks_balance < price) {
          return NextResponse.json(
            {
              error: `晨星零食不足，还需要 ${price - current.snacks_balance} 颗零食`,
            },
            { status: 400 }
          );
        }
        const autoSwitch = payload.auto_switch !== false;
        patch = {
          snacks_balance: current.snacks_balance - price,
          unlocked_pets: [...current.unlocked_pets, petId],
          ...(autoSwitch ? { active_pet_id: petId } : {}),
        };
        break;
      }

      case "switch_pet": {
        const petId = payload.pet_id;
        if (!isValidPetId(petId)) {
          return NextResponse.json({ error: "无效的伙伴 ID" }, { status: 400 });
        }
        if (!current.unlocked_pets.includes(petId)) {
          return NextResponse.json(
            { error: "请先用晨星零食领养该伙伴" },
            { status: 400 }
          );
        }
        patch = { active_pet_id: petId };
        break;
      }

      case "rename_pet": {
        const petId = payload.pet_id;
        const rawName =
          typeof payload.name === "string" ? payload.name.trim() : "";
        if (!isValidPetId(petId)) {
          return NextResponse.json({ error: "无效的伙伴 ID" }, { status: 400 });
        }
        const chars = Array.from(rawName);
        if (chars.length < 1 || chars.length > 12) {
          return NextResponse.json(
            { error: "昵称长度需为 1~12 个字" },
            { status: 400 }
          );
        }
        patch = {
          pet_names: {
            ...current.pet_names,
            [petId]: rawName,
          },
        };
        break;
      }

      case "unlock_accessory": {
        const accId = payload.accessory_id;
        if (!isValidAccessoryId(accId)) {
          return NextResponse.json({ error: "无效的饰品 ID" }, { status: 400 });
        }
        if (current.unlocked_accessories.includes(accId)) {
          return NextResponse.json({ state: current });
        }
        const price = ACCESSORY_PRICES[accId];
        if (current.snacks_balance < price) {
          return NextResponse.json(
            {
              error: `晨星零食不足，还需要 ${price - current.snacks_balance} 颗零食`,
            },
            { status: 400 }
          );
        }
        const equipPetId = isValidPetId(payload.pet_id)
          ? payload.pet_id
          : current.active_pet_id;
        patch = {
          snacks_balance: current.snacks_balance - price,
          unlocked_accessories: [...current.unlocked_accessories, accId],
          equipped_accessories: {
            ...current.equipped_accessories,
            [equipPetId]: accId,
          },
        };
        break;
      }

      case "equip_accessory": {
        const petId = isValidPetId(payload.pet_id)
          ? payload.pet_id
          : current.active_pet_id;
        const accId = payload.accessory_id as PetAccessoryId;
        if (!isValidAccessoryId(accId)) {
          return NextResponse.json({ error: "无效的饰品 ID" }, { status: 400 });
        }
        if (!current.unlocked_accessories.includes(accId)) {
          return NextResponse.json(
            { error: "请先用零食兑换该小饰品" },
            { status: 400 }
          );
        }
        patch = {
          equipped_accessories: {
            ...current.equipped_accessories,
            [petId]: accId,
          },
        };
        break;
      }

      case "toggle_snooze": {
        const snoozeMode = Boolean(payload.snooze_mode);
        patch = { snooze_mode: snoozeMode };
        break;
      }

      default:
        return NextResponse.json(
          { error: `不支持的操作：${String(action)}` },
          { status: 400 }
        );
    }

    const { data: updated, error: updErr } = await supabase
      .from("pet_state")
      .update(patch)
      .eq("user_id", user.id)
      .eq("singleton_key", "default")
      .select("*")
      .single();

    if (updErr || !updated) {
      return NextResponse.json(
        { error: updErr?.message || "更新宠物状态失败" },
        { status: 500 }
      );
    }

    return NextResponse.json({
      state: normalizeStateRow(updated as PetStateRow),
    });
  } catch (err) {
    return handleRouteError(err, "更新宠物状态失败");
  }
}
