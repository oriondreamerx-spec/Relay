import type { ProviderId, SlotConfig } from "./types";

export interface ProviderPresetDefinition {
  id: ProviderId;
  label: string;
  badge: string;
  description: string;
  defaultBaseUrl: string;
  fast_model: SlotConfig;
  smart_model: SlotConfig;
  vision_model: SlotConfig | null;
  asr_model: SlotConfig | null;
}

export const PROVIDER_PRESETS: Record<ProviderId, ProviderPresetDefinition> = {
  gemini: {
    id: "gemini",
    label: "Gemini",
    badge: "原生 SDK",
    description: "Google 原生 @google/genai 协议，支持高速调度与深度总结",
    defaultBaseUrl: "",
    fast_model: {
      provider: "gemini",
      model: "",
      base_url: "",
    },
    smart_model: {
      provider: "gemini",
      model: "",
      base_url: "",
    },
    vision_model: {
      provider: "gemini",
      model: "",
      base_url: "",
    },
    asr_model: {
      provider: "gemini",
      model: "",
      base_url: "",
    },
  },
  deepseek: {
    id: "deepseek",
    label: "DeepSeek",
    badge: "国内直连",
    description: "直连 DeepSeek 官方接口，日常调度与周报性价比极高",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    fast_model: {
      provider: "deepseek",
      model: "deepseek-chat",
      base_url: "https://api.deepseek.com/v1",
    },
    smart_model: {
      provider: "deepseek",
      model: "deepseek-chat",
      base_url: "https://api.deepseek.com/v1",
    },
    vision_model: null,
    asr_model: null,
  },
  qwen: {
    id: "qwen",
    label: "通义千问",
    badge: "阿里云百炼",
    description: "阿里云百炼 OpenAI 兼容接口，兼顾文本与多模态视觉能力",
    defaultBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    fast_model: {
      provider: "qwen",
      model: "qwen-plus",
      base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    },
    smart_model: {
      provider: "qwen",
      model: "qwen-max",
      base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    },
    vision_model: {
      provider: "qwen",
      model: "qwen-vl-max",
      base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    },
    asr_model: null,
  },
  custom_openai: {
    id: "custom_openai",
    label: "自定义",
    badge: "OpenAI 兼容",
    description: "任意支持 OpenAI Chat Completions 协议的 HTTPS 端点",
    defaultBaseUrl: "",
    fast_model: {
      provider: "custom_openai",
      model: "",
      base_url: "",
    },
    smart_model: {
      provider: "custom_openai",
      model: "",
      base_url: "",
    },
    vision_model: null,
    asr_model: null,
  },
};

export function getDefaultBaseUrl(provider: ProviderId): string {
  return PROVIDER_PRESETS[provider]?.defaultBaseUrl ?? "";
}
