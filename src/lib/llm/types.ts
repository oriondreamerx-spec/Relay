export type ProviderId = "gemini" | "deepseek" | "qwen" | "custom_openai";

export type ModelTier = "fast" | "smart" | "vision" | "asr";

export interface SlotConfig {
  provider: ProviderId;
  model: string;
  base_url?: string;
}

export interface UserSettingsRow {
  user_id: string;
  display_name: string | null;
  timezone: string;
  provider_preset: ProviderId;
  fast_model: SlotConfig;
  smart_model: SlotConfig;
  vision_model: SlotConfig | null;
  asr_model: SlotConfig | null;
  api_keys_encrypted: Partial<Record<ProviderId, string>>;
  skill_bridge_enabled: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface MaskedProviderKeyInfo {
  hasKey: boolean;
  maskedKey: string;
}

export interface SanitizedUserSettings {
  email: string;
  is_owner: boolean;
  has_owner_gemini_fallback: boolean;
  display_name: string;
  timezone: string;
  provider_preset: ProviderId;
  fast_model: SlotConfig;
  smart_model: SlotConfig;
  vision_model: SlotConfig | null;
  asr_model: SlotConfig | null;
  api_keys: Record<ProviderId, MaskedProviderKeyInfo>;
  skill_bridge_enabled: boolean;
}

export class LLMError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 500) {
    super(message);
    this.name = "LLMError";
    this.code = code;
    this.status = status;
  }
}

export const VALID_PROVIDERS: readonly ProviderId[] = [
  "gemini",
  "deepseek",
  "qwen",
  "custom_openai",
];

export function isValidProviderId(v: unknown): v is ProviderId {
  return typeof v === "string" && (VALID_PROVIDERS as readonly string[]).includes(v);
}
