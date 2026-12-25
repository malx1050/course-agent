import { OpenAICompatibleAdapter } from "../llm/openai-compatible.adapter";
import { checkHintLeakage, type EvidenceDefect, type FeedbackLevel } from "./feedback";

export interface HintRefineResult {
  text: string;
  source: "template" | "llm";
  reason?: string;
}

/**
 * 模板之外的受约束改写：把证据与模板提示交给 LLM 做措辞改写，
 * 结果必须保留行号、通过泄漏过滤，否则回退模板。
 * 仅在 FEEDBACK_LLM=1 时调用；失败一律回退，不阻塞。
 */
export async function refineHintWithLLM(
  defect: EvidenceDefect,
  level: FeedbackLevel,
  baseHint: string,
): Promise<HintRefineResult> {
  if (process.env.FEEDBACK_LLM !== "1") {
    return { text: baseHint, source: "template" };
  }
  const baseUrl = process.env.LLM_BASE_URL ?? "http://localhost:11434/v1";
  const model = process.env.LLM_MODEL ?? "qwen2.5:3b";
  const apiKey = process.env.LLM_API_KEY;
  try {
    const adapter = new OpenAICompatibleAdapter({ baseUrl, model, apiKey, timeoutMs: 60000 });
    const systemPrompt =
      "你是 C++ 课程的教学提示改写助手。根据给定证据与模板提示改写为一句中文提示，保持同一层级的信息量；" +
      "不得给出完整代码、完整答案或参考解，不得新增证据中没有的事实。只输出 JSON：{\"hint\":\"...\"}";
    const userPrompt = JSON.stringify({
      level: level === 1 ? "现象" : level === 2 ? "方向" : "思路线索",
      defect: {
        type: defect.type,
        startLine: defect.location.startLine,
        endLine: defect.location.endLine,
        evidence: defect.evidence,
        note: defect.note,
        rule: defect.rule,
      },
      template: baseHint,
      constraints: ["不超过 80 个汉字", "保留行号", "不要包含代码语句", "不要出现完整答案"],
    });
    const raw = await adapter.chatCompletion({ systemPrompt, userPrompt, responseFormat: "json_object" });
    const parsed = JSON.parse(raw) as { hint?: unknown };
    const text = typeof parsed.hint === "string" ? parsed.hint.trim() : "";
    if (!text) return { text: baseHint, source: "template", reason: "LLM 空输出" };
    const leak = checkHintLeakage(text);
    if (!leak.ok) return { text: baseHint, source: "template", reason: leak.reason };
    if (level === 1 && !text.includes(String(defect.location.startLine))) {
      return { text: baseHint, source: "template", reason: "未保留行号" };
    }
    return { text, source: "llm" };
  } catch (error) {
    return { text: baseHint, source: "template", reason: error instanceof Error ? error.message : "LLM 失败" };
  }
}
