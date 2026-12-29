import { Type, type Schema } from "@google/genai";
import { NextResponse } from "next/server";
import { validateSafeBaseUrl } from "@/lib/crypto";
import {
  generateStructuredForUser,
  generateTextForUser,
} from "@/lib/llm/router";
import { TestModelJsonSchema } from "@/lib/llm/schemas";
import {
  isValidProviderId,
  type ModelTier,
  type SlotConfig,
} from "@/lib/llm/types";
import { handleRouteError, requireUser } from "@/lib/supabase/server";

export const maxDuration = 60;

const TEST_GEMINI_SCHEMA: Schema = {
  type: Type.OBJECT,
  required: ["ok", "echo"],
  properties: {
    ok: { type: Type.BOOLEAN },
    echo: { type: Type.STRING },
  },
};

export async function POST(request: Request) {
  try {
    const { user } = await requireUser();
    const body = (await request.json().catch(() => ({}))) as {
      tier?: ModelTier;
      slot?: SlotConfig | null;
      apiKey?: string;
    };

    const tier: ModelTier =
      body.tier === "smart" ||
      body.tier === "vision" ||
      body.tier === "asr"
        ? body.tier
        : "fast";

    let overrideSlot: SlotConfig | null | undefined = undefined;
    if (body.slot) {
      if (!isValidProviderId(body.slot.provider)) {
        return NextResponse.json(
          { ok: false, errorHint: "不支持的模型提供商类型" },
          { status: 400 }
        );
      }
      if (body.slot.provider !== "gemini" && body.slot.base_url?.trim()) {
        const checked = validateSafeBaseUrl(body.slot.base_url);
        if (!checked.ok) {
          return NextResponse.json(
            { ok: false, errorHint: checked.error },
            { status: 400 }
          );
        }
      }
      overrideSlot = body.slot;
    }

    const startMs = Date.now();
    let textOk = false;
    let jsonOk = false;
    let provider = body.slot?.provider || "gemini";
    let model = body.slot?.model || "";
    let errorHint: string | undefined;

    try {
      const textRes = await generateTextForUser({
        user,
        tier,
        systemInstruction: "你是 Dawn 工作台连通性测试助手，请用不超过 10 个字的简短中文回复“连接成功”。",
        prompt: "请回复连接成功",
        temperature: 0.1,
        timeoutMs: 20000,
        overrideSlot,
        overrideApiKey: body.apiKey,
      });
      textOk = Boolean(textRes.text.trim());
      provider = textRes.provider;
      model = textRes.modelUsed;
    } catch (err) {
      const latencyMs = Date.now() - startMs;
      return NextResponse.json({
        ok: false,
        latencyMs,
        textOk: false,
        jsonOk: false,
        provider,
        model,
        errorHint: err instanceof Error ? err.message : "文本连通测试失败",
      });
    }

    try {
      const jsonRes = await generateStructuredForUser({
        user,
        tier,
        systemInstruction:
          '请严格输出合法 JSON 对象：{"ok": true, "echo": "dawn"}，不要包含其他文字。',
        prompt: '返回 {"ok": true, "echo": "dawn"}',
        schema: TestModelJsonSchema,
        schemaHint: '{ "ok": true, "echo": "dawn" }',
        geminiResponseSchema: TEST_GEMINI_SCHEMA,
        temperature: 0,
        timeoutMs: 20000,
        overrideSlot,
        overrideApiKey: body.apiKey,
      });
      jsonOk = Boolean(jsonRes.data.ok && jsonRes.data.echo.toLowerCase().includes("dawn"));
      provider = jsonRes.provider;
      model = jsonRes.modelUsed;
    } catch (err) {
      errorHint =
        err instanceof Error
          ? `文本已通，但 JSON 结构化探测未通过：${err.message}`
          : "JSON 结构化探测未通过";
    }

    const latencyMs = Date.now() - startMs;

    return NextResponse.json({
      ok: textOk && jsonOk,
      latencyMs,
      textOk,
      jsonOk,
      provider,
      model,
      ...(errorHint ? { errorHint } : {}),
    });
  } catch (err) {
    return handleRouteError(err, "模型连通性测试失败");
  }
}
