import { NextResponse } from "next/server";
import { transcribeAudioForUser } from "@/lib/llm/router";
import { handleRouteError, requireUser } from "@/lib/supabase/server";

export const maxDuration = 60;

const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10MB

export async function POST(request: Request) {
  try {
    const { user } = await requireUser();
    const formData = await request.formData();
    const audio = formData.get("audio");

    if (!(audio instanceof File)) {
      return NextResponse.json(
        { error: "请上传名为 audio 的音频文件" },
        { status: 400 }
      );
    }

    if (audio.size === 0) {
      return NextResponse.json({ error: "录音内容为空" }, { status: 400 });
    }

    if (audio.size > MAX_AUDIO_BYTES) {
      return NextResponse.json(
        { error: "音频文件超过 10MB 限制，请缩短录音时长" },
        { status: 413 }
      );
    }

    const result = await transcribeAudioForUser({ user, audioFile: audio });
    return NextResponse.json({
      text: result.text,
      model_used: result.modelUsed,
      provider: result.provider,
    });
  } catch (err) {
    return handleRouteError(err, "语音转写失败");
  }
}
