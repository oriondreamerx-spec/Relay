import { NextResponse } from "next/server";
import { encryptSecret, validateSafeBaseUrl } from "@/lib/crypto";
import { getDefaultBaseUrl } from "@/lib/llm/presets";
import {
  getSanitizedUserSettings,
  getUserSettingsRow,
} from "@/lib/llm/router";
import {
  VALID_PROVIDERS,
  isValidProviderId,
  type ProviderId,
  type SlotConfig,
} from "@/lib/llm/types";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { handleRouteError, requireUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function sanitizeSlot(
  raw: unknown,
  allowNull: boolean
): { ok: true; value: SlotConfig | null } | { ok: false; error: string } {
  if (raw === null || raw === undefined) {
    if (allowNull) return { ok: true, value: null };
    return { ok: false, error: "必填模型槽位不能为空" };
  }
  if (typeof raw !== "object") {
    return { ok: false, error: "模型槽位格式不正确" };
  }

  const obj = raw as Record<string, unknown>;
  if (!isValidProviderId(obj.provider)) {
    return { ok: false, error: "不支持的模型提供商类型" };
  }

  const provider = obj.provider;
  const model = typeof obj.model === "string" ? obj.model.trim() : "";
  const rawBaseUrl =
    typeof obj.base_url === "string" ? obj.base_url.trim() : "";

  if (provider !== "gemini") {
    const effectiveUrl = rawBaseUrl || getDefaultBaseUrl(provider);
    if (effectiveUrl) {
      const checked = validateSafeBaseUrl(effectiveUrl);
      if (!checked.ok) {
        return { ok: false, error: checked.error };
      }
      return {
        ok: true,
        value: { provider, model, base_url: checked.normalized },
      };
    }
    if (provider === "custom_openai" && !allowNull) {
      return { ok: false, error: "自定义 OpenAI 接口必须填写 https:// Base URL" };
    }
    return { ok: true, value: { provider, model, base_url: "" } };
  }

  return { ok: true, value: { provider: "gemini", model, base_url: "" } };
}

export async function GET() {
  try {
    const { user } = await requireUser();
    const settings = await getSanitizedUserSettings(user);
    return NextResponse.json({ settings });
  } catch (err) {
    return handleRouteError(err, "加载账户设置失败");
  }
}

interface PatchSettingsBody {
  display_name?: string | null;
  timezone?: string;
  provider_preset?: ProviderId;
  fast_model?: SlotConfig;
  smart_model?: SlotConfig;
  vision_model?: SlotConfig | null;
  asr_model?: SlotConfig | null;
  api_keys?: Partial<Record<ProviderId, string>>;
  clearProviders?: ProviderId[];
  skill_bridge_enabled?: boolean;
}

export async function PATCH(request: Request) {
  try {
    const { user } = await requireUser();
    const body = (await request.json().catch(() => ({}))) as PatchSettingsBody;

    const current = await getUserSettingsRow(user);
    const nextPreset: ProviderId =
      body.provider_preset !== undefined
        ? isValidProviderId(body.provider_preset)
          ? body.provider_preset
          : (() => {
              throw { status: 400, message: "无效的模型预设类型" };
            })()
        : current.provider_preset;

    let nextFast = current.fast_model;
    if (body.fast_model !== undefined) {
      const res = sanitizeSlot(body.fast_model, false);
      if (!res.ok) {
        return NextResponse.json({ error: res.error }, { status: 400 });
      }
      nextFast = res.value!;
    }

    let nextSmart = current.smart_model;
    if (body.smart_model !== undefined) {
      const res = sanitizeSlot(body.smart_model, false);
      if (!res.ok) {
        return NextResponse.json({ error: res.error }, { status: 400 });
      }
      nextSmart = res.value!;
    }

    let nextVision = current.vision_model;
    if (body.vision_model !== undefined) {
      const res = sanitizeSlot(body.vision_model, true);
      if (!res.ok) {
        return NextResponse.json({ error: res.error }, { status: 400 });
      }
      nextVision = res.value;
    }

    let nextAsr = current.asr_model;
    if (body.asr_model !== undefined) {
      const res = sanitizeSlot(body.asr_model, true);
      if (!res.ok) {
        return NextResponse.json({ error: res.error }, { status: 400 });
      }
      nextAsr = res.value;
    }

    // Merge encrypted API keys: empty string preserves existing ciphertext; only clearProviders removes
    const nextKeys: Partial<Record<ProviderId, string>> = {
      ...(current.api_keys_encrypted ?? {}),
    };

    if (Array.isArray(body.clearProviders)) {
      for (const p of body.clearProviders) {
        if (isValidProviderId(p)) {
          delete nextKeys[p];
        }
      }
    }

    if (body.api_keys && typeof body.api_keys === "object") {
      for (const p of VALID_PROVIDERS) {
        const rawKey = body.api_keys[p];
        if (typeof rawKey === "string" && rawKey.trim().length > 0) {
          nextKeys[p] = encryptSecret(rawKey.trim());
        }
      }
    }

    const nextDisplayName =
      body.display_name !== undefined
        ? typeof body.display_name === "string" && body.display_name.trim()
          ? body.display_name.trim().slice(0, 32)
          : null
        : current.display_name;

    const nextTimezone =
      typeof body.timezone === "string" && body.timezone.trim()
        ? body.timezone.trim()
        : current.timezone || "Asia/Shanghai";

    const admin = getSupabaseAdmin();
    const { error: upsertErr } = await admin.from("user_settings").upsert(
      {
        user_id: user.id,
        display_name: nextDisplayName,
        timezone: nextTimezone,
        provider_preset: nextPreset,
        fast_model: nextFast,
        smart_model: nextSmart,
        vision_model: nextVision,
        asr_model: nextAsr,
        api_keys_encrypted: nextKeys,
        skill_bridge_enabled:
          typeof body.skill_bridge_enabled === "boolean"
            ? body.skill_bridge_enabled
            : current.skill_bridge_enabled,
      },
      { onConflict: "user_id" }
    );

    if (upsertErr) {
      throw new Error(`保存设置失败：${upsertErr.message}`);
    }

    const settings = await getSanitizedUserSettings(user);
    return NextResponse.json({ ok: true, settings });
  } catch (err) {
    return handleRouteError(err, "保存账户设置失败");
  }
}
