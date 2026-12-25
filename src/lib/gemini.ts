import { GoogleGenAI, type Schema } from "@google/genai";

let genaiClient: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI {
  if (genaiClient) return genaiClient;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Gemini API Key 未配置：请在 .env.local 中填写 GEMINI_API_KEY"
    );
  }
  genaiClient = new GoogleGenAI({ apiKey });
  return genaiClient;
}

export function getHeliumModel(): string {
  const model = process.env.GEMINI_HELIUM_MODEL?.trim();
  if (!model) {
    throw new Error(
      "GEMINI_HELIUM_MODEL 未配置：请在 .env.local 中指定 Helium 模型 ID"
    );
  }
  return model;
}

export function getNeonModel(): string {
  const model = process.env.GEMINI_NEON_MODEL?.trim();
  if (!model) {
    throw new Error(
      "GEMINI_NEON_MODEL 未配置：请在 .env.local 中指定 Neon 模型 ID"
    );
  }
  return model;
}

async function withTimeout<T>(promise: Promise<T>, ms = 35000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Gemini 请求超时（>${Math.round(ms / 1000)}s），请稍后重试`));
    }, ms);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function generateStructuredJson<T>(options: {
  model: string;
  systemInstruction: string;
  prompt: string;
  responseSchema: Schema;
  temperature?: number;
  timeoutMs?: number;
}): Promise<T> {
  const ai = getGeminiClient();
  const response = await withTimeout(
    ai.models.generateContent({
      model: options.model,
      contents: options.prompt,
      config: {
        systemInstruction: options.systemInstruction,
        responseMimeType: "application/json",
        responseSchema: options.responseSchema,
        temperature: options.temperature ?? 0.15,
      },
    }),
    options.timeoutMs ?? 35000
  );

  const text = response.text?.trim();
  if (!text) {
    throw new Error("Gemini 返回内容为空，请重试");
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error("Gemini 返回的结构化 JSON 无法解析，请重试");
  }
}

export async function generateText(options: {
  model: string;
  systemInstruction: string;
  prompt: string;
  temperature?: number;
  timeoutMs?: number;
}): Promise<string> {
  const ai = getGeminiClient();
  const response = await withTimeout(
    ai.models.generateContent({
      model: options.model,
      contents: options.prompt,
      config: {
        systemInstruction: options.systemInstruction,
        temperature: options.temperature ?? 0.4,
      },
    }),
    options.timeoutMs ?? 45000
  );

  const text = response.text?.trim();
  if (!text) {
    throw new Error("Gemini 返回内容为空，请重试");
  }
  return text;
}
