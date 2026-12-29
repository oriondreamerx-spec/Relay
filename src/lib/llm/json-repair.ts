/**
 * Cleans raw LLM output that may contain chain-of-thought tags (<think>...</think>),
 * Markdown code fences, or leading/trailing prose, then extracts and parses the JSON object.
 */
export function stripThinkAndFences(raw: string): string {
  let text = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();

  // Remove markdown fenced code blocks ```json ... ``` or ``` ... ```
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    text = fenceMatch[1].trim();
  } else {
    text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  }

  return text;
}

export function extractAndParseJson(raw: string): unknown {
  const cleaned = stripThinkAndFences(raw);
  if (!cleaned) {
    throw new Error("模型返回内容为空");
  }

  // Try direct parse first
  try {
    return JSON.parse(cleaned);
  } catch {
    // Fallback: slice from first '{' to last '}'
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      const candidate = cleaned.slice(firstBrace, lastBrace + 1);
      return JSON.parse(candidate);
    }

    // Fallback for array if ever returned
    const firstBracket = cleaned.indexOf("[");
    const lastBracket = cleaned.lastIndexOf("]");
    if (firstBracket >= 0 && lastBracket > firstBracket) {
      const candidate = cleaned.slice(firstBracket, lastBracket + 1);
      return JSON.parse(candidate);
    }

    throw new Error("未能从模型输出中提取有效 JSON 对象");
  }
}
