import { NextResponse } from "next/server";
import {
  assembleActiveContext,
  formatContextForPrompt,
} from "@/lib/context-assembler";
import { generateStructuredForUser } from "@/lib/llm/router";
import {
  DISPATCHER_JSON_HINT,
  DispatcherResultSchema,
} from "@/lib/llm/schemas";
import { executePatchWithSnapshot } from "@/lib/patch-executor";
import {
  buildDispatcherSystemPrompt,
  DISPATCHER_RESPONSE_SCHEMA,
} from "@/lib/prompts";
import { handleRouteError, requireUser } from "@/lib/supabase/server";
import type { ActiveStreamContext, DispatcherResult } from "@/types/relay";

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const { user, supabase } = await requireUser();

    const body = (await request.json()) as {
      raw_input?: string;
      clarification_override?: { selected_task_id?: string };
      active_context?: ActiveStreamContext | null;
    };

    const rawInput = (body.raw_input || "").trim();
    if (!rawInput) {
      return NextResponse.json({ error: "输入内容不能为空" }, { status: 400 });
    }

    const ctx = await assembleActiveContext(supabase, user.id);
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

    const { data: result, modelUsed } =
      await generateStructuredForUser<DispatcherResult>({
        user,
        tier: "fast",
        systemInstruction,
        prompt,
        schema: DispatcherResultSchema,
        schemaHint: DISPATCHER_JSON_HINT,
        geminiResponseSchema: DISPATCHER_RESPONSE_SCHEMA,
        temperature: 0.1,
        timeoutMs: 35000,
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
      supabase,
      userId: user.id,
      rawInput,
      modelUsed,
      result,
    });

    return NextResponse.json({
      needs_clarification: false,
      ...execution,
    });
  } catch (err) {
    return handleRouteError(err, "Omni-Stream 调度解析失败");
  }
}
