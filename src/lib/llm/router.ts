import { GoogleGenAI, type Schema } from "@google/genai";
import OpenAI from "openai";
import type { User } from "@supabase/supabase-js";
import type { ZodType } from "zod";
import { decryptSecret, maskApiKey, validateSafeBaseUrl } from "@/lib/crypto";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { isOwnerEmail } from "@/lib/supabase/server";
import { extractAndParseJson, stripThinkAndFences } from "./json-repair";
import { getDefaultBaseUrl, PROVIDER_PRESETS } from "./presets";
import {
  LLMError,
  VALID_PROVIDERS,
  isValidProviderId,
  type MaskedProviderKeyInfo,
  type ModelTier,
  type ProviderId,
  type SanitizedUserSettings,
  type SlotConfig,
  type UserSettingsRow,
} from "./types";

function getDefaultGeminiModel(tier: ModelTier): string {
  if (tier === "smart") {
    return (
      process.env.GEMINI_NEON_MODEL?.trim() ||
      process.env.GEMINI_HELIUM_MODEL?.trim() ||
      "gemini-2.5-pro"
    );
  }
  return (
    process.env.GEMINI_HELIUM_MODEL?.trim() ||
    process.env.GEMINI_NEON_MODEL?.trim() ||
    "gemini-2.5-flash"
  );
}

function buildDefaultSettings(user: User): UserSettingsRow {
  const owner = isOwnerEmail(user.email);
  const preset: ProviderId = owner ? "gemini" : "deepseek";
  const def = PROVIDER_PRESETS[preset];
  return {
    user_id: user.id,
    display_name: null,
    timezone: process.env.APP_TIMEZONE || "Asia/Shanghai",
    provider_preset: preset,
    fast_model: { ...def.fast_model },
    smart_model: { ...def.smart_model },
    vision_model: def.vision_model ? { ...def.vision_model } : null,
    asr_model: def.asr_model ? { ...def.asr_model } : null,
    api_keys_encrypted: {},
    skill_bridge_enabled: false,
  };
}

export async function getUserSettingsRow(user: User): Promise<UserSettingsRow> {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("user_settings")
    .select("*")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    throw new Error(`读取用户模型配置失败：${error.message}`);
  }

  if (!data) {
    return buildDefaultSettings(user);
  }

  const defaults = buildDefaultSettings(user);
  return {
    user_id: user.id,
    display_name: data.display_name ?? null,
    timezone: data.timezone || defaults.timezone,
    provider_preset: isValidProviderId(data.provider_preset)
      ? data.provider_preset
      : defaults.provider_preset,
    fast_model: (data.fast_model as SlotConfig) || defaults.fast_model,
    smart_model: (data.smart_model as SlotConfig) || defaults.smart_model,
    vision_model: (data.vision_model as SlotConfig | null) ?? null,
    asr_model: (data.asr_model as SlotConfig | null) ?? null,
    api_keys_encrypted:
      (data.api_keys_encrypted as Partial<Record<ProviderId, string>>) ?? {},
    skill_bridge_enabled: Boolean(data.skill_bridge_enabled),
    created_at: data.created_at,
    updated_at: data.updated_at,
  };
}

export async function getSanitizedUserSettings(
  user: User
): Promise<SanitizedUserSettings> {
  const row = await getUserSettingsRow(user);
  const owner = isOwnerEmail(user.email);
  const apiKeys = {} as Record<ProviderId, MaskedProviderKeyInfo>;

  for (const p of VALID_PROVIDERS) {
    const enc = row.api_keys_encrypted?.[p];
    if (enc) {
      try {
        const plain = decryptSecret(enc);
        apiKeys[p] = { hasKey: true, maskedKey: maskApiKey(plain) };
      } catch {
        apiKeys[p] = { hasKey: false, maskedKey: "" };
      }
    } else {
      apiKeys[p] = { hasKey: false, maskedKey: "" };
    }
  }

  return {
    email: user.email || "",
    is_owner: owner,
    has_owner_gemini_fallback: owner && Boolean(process.env.GEMINI_API_KEY?.trim()),
    display_name: row.display_name || "",
    timezone: row.timezone || "Asia/Shanghai",
    provider_preset: row.provider_preset,
    fast_model: row.fast_model,
    smart_model: row.smart_model,
    vision_model: row.vision_model,
    asr_model: row.asr_model,
    api_keys: apiKeys,
    skill_bridge_enabled: row.skill_bridge_enabled,
  };
}

export interface ResolvedLLMConfig {
  provider: ProviderId;
  model: string;
  baseUrl: string;
  apiKey: string;
  modelLabel: string;
}

export async function resolveUserLLMConfig(params: {
  user: User;
  tier: ModelTier;
  overrideSlot?: SlotConfig | null;
  overrideApiKey?: string;
}): Promise<ResolvedLLMConfig> {
  const settings = await getUserSettingsRow(params.user);
  const rawSlot =
    params.overrideSlot !== undefined
      ? params.overrideSlot
      : params.tier === "fast"
        ? settings.fast_model
        : params.tier === "smart"
          ? settings.smart_model
          : params.tier === "vision"
            ? settings.vision_model
            : settings.asr_model;

  if (!rawSlot || !isValidProviderId(rawSlot.provider)) {
    if (params.tier === "asr") {
      throw new LLMError(
        "ASR_NOT_CONFIGURED",
        "尚未配置语音转写模型，可直接打字或使用系统听写",
        422
      );
    }
    throw new LLMError(
      "LLM_SLOT_NOT_CONFIGURED",
      `尚未配置 ${params.tier} 模型槽位，请前往右上角「设置」完成配置。`,
      422
    );
  }

  const provider = rawSlot.provider;
  const model =
    rawSlot.model?.trim() ||
    (provider === "gemini"
      ? getDefaultGeminiModel(params.tier)
      : PROVIDER_PRESETS[provider]?.fast_model.model || "");

  if (!model) {
    throw new LLMError(
      "LLM_MODEL_MISSING",
      `当前 ${provider} 槽位尚未填写 Model ID，请在「设置」中补充。`,
      422
    );
  }

  const rawBaseUrl = rawSlot.base_url?.trim() || getDefaultBaseUrl(provider);
  let baseUrl = "";
  if (provider !== "gemini") {
    if (!rawBaseUrl) {
      throw new LLMError(
        "LLM_BASE_URL_MISSING",
        `当前 ${provider} 槽位尚未填写 Base URL，请在「设置」中补充。`,
        422
      );
    }
    const checked = validateSafeBaseUrl(rawBaseUrl);
    if (!checked.ok) {
      throw new LLMError("INVALID_BASE_URL", checked.error, 400);
    }
    baseUrl = checked.normalized;
  }

  // Resolve API key: draft override -> encrypted DB key -> STRICT owner-only Gemini fallback
  let apiKey = params.overrideApiKey?.trim() || "";
  if (!apiKey) {
    const enc = settings.api_keys_encrypted?.[provider];
    if (enc) {
      try {
        apiKey = decryptSecret(enc).trim();
      } catch {
        apiKey = "";
      }
    }
  }

  if (!apiKey && provider === "gemini" && isOwnerEmail(params.user.email)) {
    apiKey = process.env.GEMINI_API_KEY?.trim() || "";
  }

  if (!apiKey) {
    throw new LLMError(
      "LLM_KEY_MISSING",
      "尚未配置当前模型的 API Key，请点击右上角「设置」完成配置。",
      422
    );
  }

  return {
    provider,
    model,
    baseUrl,
    apiKey,
    modelLabel: `${provider}:${model}`,
  };
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(
        new LLMError(
          "LLM_TIMEOUT",
          `模型响应超时（>${Math.round(ms / 1000)}s），请稍后重试`,
          504
        )
      );
    }, ms);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function normalizeProviderError(err: unknown, provider: ProviderId): LLMError {
  if (err instanceof LLMError) return err;
  const status =
    typeof err === "object" && err !== null && "status" in err
      ? Number((err as { status: unknown }).status)
      : undefined;
  const rawMsg = err instanceof Error ? err.message : String(err);
  const lower = rawMsg.toLowerCase();

  if (status === 401 || lower.includes("api key") || lower.includes("unauthorized") || lower.includes("authentication")) {
    return new LLMError(
      "LLM_AUTH_FAILED",
      `${provider} API Key 无效或已过期，请在右上角「设置」中核对。`,
      401
    );
  }
  if (status === 402 || lower.includes("insufficient") || lower.includes("balance") || lower.includes("quota")) {
    return new LLMError(
      "LLM_QUOTA_EXCEEDED",
      `${provider} 账户余额或额度不足，请检查厂商后台额度。`,
      402
    );
  }
  if (status === 404 || lower.includes("model_not_found") || lower.includes("not found")) {
    return new LLMError(
      "LLM_MODEL_NOT_FOUND",
      `${provider} 模型名称不存在或无权访问，请在「设置」中检查 Model ID。`,
      400
    );
  }
  if (status === 429 || lower.includes("rate limit")) {
    return new LLMError(
      "LLM_RATE_LIMITED",
      `${provider} 请求触发限流，请稍后再试。`,
      429
    );
  }
  return new LLMError("LLM_REQUEST_FAILED", `${provider} 调用失败：${rawMsg}`, 502);
}

async function callOpenAICompatibleChat(params: {
  config: ResolvedLLMConfig;
  systemInstruction: string;
  prompt: string;
  temperature: number;
  timeoutMs: number;
  jsonMode: boolean;
}): Promise<string> {
  const client = new OpenAI({
    apiKey: params.config.apiKey,
    baseURL: params.config.baseUrl,
    timeout: params.timeoutMs,
    maxRetries: 0,
  });

  const makeRequest = async (useJsonFormat: boolean) => {
    const resp = await client.chat.completions.create({
      model: params.config.model,
      messages: [
        { role: "system", content: params.systemInstruction },
        { role: "user", content: params.prompt },
      ],
      temperature: params.temperature,
      ...(useJsonFormat ? { response_format: { type: "json_object" as const } } : {}),
    });
    return resp.choices?.[0]?.message?.content?.trim() || "";
  };

  try {
    return await withTimeout(makeRequest(params.jsonMode), params.timeoutMs);
  } catch (err) {
    // Graceful downgrade if reasoning model rejects response_format with HTTP 400
    const status =
      typeof err === "object" && err !== null && "status" in err
        ? Number((err as { status: unknown }).status)
        : undefined;
    const msg = err instanceof Error ? err.message.toLowerCase() : "";
    if (
      params.jsonMode &&
      status === 400 &&
      (msg.includes("response_format") || msg.includes("json_object"))
    ) {
      try {
        return await withTimeout(makeRequest(false), params.timeoutMs);
      } catch (retryErr) {
        throw normalizeProviderError(retryErr, params.config.provider);
      }
    }
    throw normalizeProviderError(err, params.config.provider);
  }
}

export async function generateTextForUser(options: {
  user: User;
  tier: ModelTier;
  systemInstruction: string;
  prompt: string;
  temperature?: number;
  timeoutMs?: number;
  overrideSlot?: SlotConfig | null;
  overrideApiKey?: string;
}): Promise<{ text: string; modelUsed: string; provider: ProviderId }> {
  const config = await resolveUserLLMConfig({
    user: options.user,
    tier: options.tier,
    overrideSlot: options.overrideSlot,
    overrideApiKey: options.overrideApiKey,
  });

  const timeoutMs = options.timeoutMs ?? 45000;
  const temperature = options.temperature ?? 0.4;

  if (config.provider === "gemini") {
    try {
      const ai = new GoogleGenAI({ apiKey: config.apiKey });
      const response = await withTimeout(
        ai.models.generateContent({
          model: config.model,
          contents: options.prompt,
          config: {
            systemInstruction: options.systemInstruction,
            temperature,
          },
        }),
        timeoutMs
      );
      const text = response.text?.trim() || "";
      if (!text) {
        throw new LLMError("LLM_EMPTY_RESPONSE", "Gemini 返回内容为空，请重试", 502);
      }
      return { text, modelUsed: config.modelLabel, provider: config.provider };
    } catch (err) {
      throw normalizeProviderError(err, config.provider);
    }
  }

  const rawText = await callOpenAICompatibleChat({
    config,
    systemInstruction: options.systemInstruction,
    prompt: options.prompt,
    temperature,
    timeoutMs,
    jsonMode: false,
  });

  const cleaned = stripThinkAndFences(rawText);
  if (!cleaned) {
    throw new LLMError("LLM_EMPTY_RESPONSE", `${config.provider} 返回内容为空，请重试`, 502);
  }
  return { text: cleaned, modelUsed: config.modelLabel, provider: config.provider };
}

export async function generateStructuredForUser<T>(options: {
  user: User;
  tier: ModelTier;
  systemInstruction: string;
  prompt: string;
  schema: ZodType<T>;
  schemaHint?: string;
  geminiResponseSchema?: Schema;
  temperature?: number;
  timeoutMs?: number;
  overrideSlot?: SlotConfig | null;
  overrideApiKey?: string;
}): Promise<{ data: T; modelUsed: string; provider: ProviderId }> {
  const config = await resolveUserLLMConfig({
    user: options.user,
    tier: options.tier,
    overrideSlot: options.overrideSlot,
    overrideApiKey: options.overrideApiKey,
  });

  const timeoutMs = options.timeoutMs ?? 35000;
  const temperature = options.temperature ?? 0.15;

  const openAISystem = [
    options.systemInstruction,
    options.schemaHint ? `\n### 输出结构契约\n${options.schemaHint}` : "",
    "\n请仅输出一个合法 JSON 对象，严禁输出任何解释性文字、注释或 Markdown 代码块。",
  ]
    .filter(Boolean)
    .join("\n");

  const runOnce = async (promptText: string): Promise<string> => {
    if (config.provider === "gemini") {
      try {
        const ai = new GoogleGenAI({ apiKey: config.apiKey });
        const response = await withTimeout(
          ai.models.generateContent({
            model: config.model,
            contents: promptText,
            config: {
              systemInstruction: options.systemInstruction,
              responseMimeType: "application/json",
              ...(options.geminiResponseSchema
                ? { responseSchema: options.geminiResponseSchema }
                : {}),
              temperature,
            },
          }),
          timeoutMs
        );
        return response.text?.trim() || "";
      } catch (err) {
        throw normalizeProviderError(err, config.provider);
      }
    }

    return callOpenAICompatibleChat({
      config,
      systemInstruction: openAISystem,
      prompt: promptText,
      temperature,
      timeoutMs,
      jsonMode: true,
    });
  };

  let lastErrorSummary = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const promptForAttempt =
      attempt === 0
        ? options.prompt
        : `${options.prompt}\n\n【格式修正提醒】你上一次的输出无法通过 JSON 结构校验（原因：${lastErrorSummary}）。请严格按照字段契约，仅返回一个合法 JSON 对象。`;

    const rawText = await runOnce(promptForAttempt);

    try {
      const parsed = extractAndParseJson(rawText);
      const checked = options.schema.safeParse(parsed);
      if (checked.success) {
        return {
          data: checked.data,
          modelUsed: config.modelLabel,
          provider: config.provider,
        };
      }
      lastErrorSummary = checked.error.issues
        .slice(0, 4)
        .map((i) => `${i.path.join(".") || "root"}: ${i.message}`)
        .join("; ");
    } catch (parseErr) {
      lastErrorSummary =
        parseErr instanceof Error ? parseErr.message : "JSON 解析失败";
    }
  }

  throw new LLMError(
    "LLM_STRUCTURED_PARSE_FAILED",
    `模型返回的结构化结果格式异常（${lastErrorSummary}），请重试或切换模型。`,
    502
  );
}

export async function transcribeAudioForUser(options: {
  user: User;
  audioFile: File;
}): Promise<{ text: string; modelUsed: string; provider: ProviderId }> {
  const config = await resolveUserLLMConfig({
    user: options.user,
    tier: "asr",
  });

  if (config.provider === "gemini") {
    try {
      const arrayBuf = await options.audioFile.arrayBuffer();
      const base64Audio = Buffer.from(arrayBuf).toString("base64");
      const mimeType = options.audioFile.type || "audio/webm";
      const ai = new GoogleGenAI({ apiKey: config.apiKey });

      const response = await withTimeout(
        ai.models.generateContent({
          model: config.model,
          contents: [
            {
              role: "user",
              parts: [
                {
                  inlineData: {
                    mimeType,
                    data: base64Audio,
                  },
                },
                {
                  text: "请将这段语音准确转写为简体中文纯文本，保留自然标点，严禁添加任何解释、前缀或多余内容。若音频无有效人声请返回空字符串。",
                },
              ],
            },
          ],
          config: { temperature: 0.05 },
        }),
        35000
      );

      const text = response.text?.trim() || "";
      return { text, modelUsed: config.modelLabel, provider: config.provider };
    } catch (err) {
      throw normalizeProviderError(err, config.provider);
    }
  }

  try {
    const client = new OpenAI({
      apiKey: config.apiKey,
      baseURL: config.baseUrl,
      timeout: 35000,
      maxRetries: 0,
    });
    const result = await withTimeout(
      client.audio.transcriptions.create({
        file: options.audioFile,
        model: config.model,
        language: "zh",
      }),
      35000
    );
    return {
      text: result.text?.trim() || "",
      modelUsed: config.modelLabel,
      provider: config.provider,
    };
  } catch (err) {
    throw normalizeProviderError(err, config.provider);
  }
}
