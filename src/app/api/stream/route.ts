import { NextResponse } from "next/server";
import {
  assembleActiveContext,
  formatContextForPrompt,
} from "@/lib/context-assembler";
import { generateStructuredJson, getHeliumModel } from "@/lib/gemini";
import {
  buildDispatcherSystemPrompt,
  DISPATCHER_RESPONSE_SCHEMA,
} from "@/lib/prompts";
import { executePatchWithSnapshot } from "@/lib/patch-executor";
import type { ActiveStreamContext, DispatcherResult } from "@/types/relay";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      raw_input?: string;
      clarification_override?: { selected_task_id?: string };
      active_context?: ActiveStreamContext | null;
    };

    const rawInput = (body.raw_input || "").trim();
    if (!rawInput) {
      return NextResponse.json({ error: "输入内容不能为空" }, { status: 400 });
    }

    const ctx = await assembleActiveContext();
    const model = getHeliumModel();
    const systemInstruction = buildDispatcherSystemPrompt({
      currentDatetime: ctx.now.currentDatetime,
      weekday: ctx.now.weekday,
      timezone: ctx.now.timezone,
    });
    const prompt = formatContextForPrompt(
      ctx,
      rawInput,
      body.clarification_override,
      body.active_context
    );

    const result = await generateStructuredJson<DispatcherResult>({
      model,
      systemInstruction,
      prompt,
      responseSchema: DISPATCHER_RESPONSE_SCHEMA,
      temperature: 0.1,
    });

    if (
      result.needs_clarification &&
      !body.clarification_override?.selected_task_id &&
      Array.isArray(result.clarification_options) &&
      result.clarification_options.length > 0
    ) {
      return NextResponse.json({
        needs_clarification: true,
        clarification_question:
          result.clarification_question || "检测到多个相似任务，请确认目标项：",
        clarification_options: result.clarification_options,
        summary: result.summary || "需要确认具体任务",
      });
    }

    const execution = await executePatchWithSnapshot({
      rawInput,
      modelUsed: model,
      result,
    });

    return NextResponse.json({
      needs_clarification: false,
      ...execution,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Omni-Stream 调度解析失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
