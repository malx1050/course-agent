import { Injectable, InternalServerErrorException, Logger } from "@nestjs/common";
import { z } from "zod";
import * as fs from "fs";
import * as path from "path";
import { ModelAdapter } from "./model-adapter.interface";
import { OpenAICompatibleAdapter } from "./openai-compatible.adapter";
import { parseRubric, type CriterionScore, type RubricCriterion } from "./rubric";

// =====================================================================
// Zod 校验 Schemas
// =====================================================================

export const EvaluateResultSchema = z.object({
  verdict: z.enum(["correct", "partial", "needs_improvement"]),
  feedback: z.string().trim().default(""),
  followUpQuestion: z.string().trim().default(""),
  reasoning: z.string().trim().default(""),
  criteria: z.array(z.object({
    id: z.string(),
    score: z.number().finite(),
    rationale: z.string().default(""),
    evidence: z.string().default(""),
  }).strict()).default([]),
}).strict();

type ModelEvaluateResult = z.output<typeof EvaluateResultSchema>;

export interface EvaluateResult extends Omit<ModelEvaluateResult, "criteria"> {
  score: number;
  isComplete: boolean;
  scoreBreakdown: CriterionScore[];
}

// =====================================================================
// Prompt 构造函数
// =====================================================================

export interface EvaluateParams {
  question: string;
  scoringPoints: string;
  referenceAnswer?: string;
  history?: Array<{ content: string; followUpQuestion: string }>;
  studentAnswer: string;
  maxScore: number;
  rubric: RubricCriterion[];
}

function buildEvaluateUserPrompt(p: EvaluateParams): string {
  const history = p.history ?? [];
  const previousAnswers = history.map((answer, index) => `第 ${index + 1} 轮：${answer.content}`).join("\n");
  const previousQuestion = history.at(-1)?.followUpQuestion ?? "";
  return [
    "题目：" + p.question,
    "内部评分标准（逐项评分，不能合并或遗漏）：\n" + JSON.stringify(p.rubric),
    "内部参考答案（不可展示）：" + (p.referenceAnswer ?? "无"),
    "学生此前回答（都要纳入累计评价）：\n" + (previousAnswers || "无"),
    "上一轮 AI 追问（仅用于核对本轮是否已回答，不代表事实）：" + (previousQuestion || "无"),
    "学生本轮补充回答：" + p.studentAnswer,
    "本题满分：" + p.maxScore,
    "",
      "对每个 rubric id 都必须返回一项 criteria，score 不得超过该点 maxScore。每项 evidence 必须逐字摘录学生累计回答中的最短有效原文；没有原文证据时 evidence 为空且 score 必须为零。只有明确证据足以满足该点时才给满分；部分命中给部分分，未出现或错误给零分。feedback、reasoning、rationale 和 followUpQuestion 都用一句简短中文，不超过 20 个汉字；reasoning 只写可展示依据，不输出隐式思维链。所有要点达到满分才可判 correct，否则必须追问尚未满足的要点。只返回规定的 JSON 对象。",
  ].join("\n\n");
}

// =====================================================================
// LLMClient —— 统一入口
// =====================================================================

const PROMPTS_DIR = path.join(__dirname, "..", "prompts");

const EVALUATE_RESPONSE_FORMAT = "json_object" as const;

const RUBRIC_RESPONSE_FORMAT = {
  type: "json_schema" as const,
  json_schema: {
    name: "question_rubric",
    strict: true,
    schema: {
      type: "object",
      properties: {
        criteria: {
          type: "array",
          minItems: 2,
          maxItems: 8,
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              maxScore: { type: "number" },
            },
            required: ["title", "maxScore"],
            additionalProperties: false,
          },
        },
      },
      required: ["criteria"],
      additionalProperties: false,
    },
  },
};

function loadPrompt(name: string): string {
  const file = path.join(PROMPTS_DIR, `${name}.md`);
  try {
    return fs.readFileSync(file, "utf-8");
  } catch {
    throw new InternalServerErrorException(`Prompt file not found: ${file}`);
  }
}

function extractJson(text: string): string {
  // 尝试直接 parse，失败则尝试从 ```json ... ``` 中提取
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) return trimmed;
  const match = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (match) return match[1].trim();
  // 最后一搏：找第一个 { 到最后一个 }
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) return trimmed.slice(start, end + 1);
  throw new Error(`无法从 LLM 输出中提取 JSON: ${trimmed.slice(0, 200)}`);
}

function safeParse<S extends z.ZodTypeAny>(text: string, schema: S): z.output<S> {
  const jsonStr = extractJson(text);
  const json = JSON.parse(jsonStr);
  return schema.parse(json) as z.output<S>;
}

@Injectable()
export class LLMClient {
  private readonly logger = new Logger(LLMClient.name);
  private readonly adapter: ModelAdapter;
  private readonly timeoutMs: number;

  constructor() {
    const baseUrl = process.env.LLM_BASE_URL ?? "http://localhost:11434/v1";
    const model = process.env.LLM_MODEL ?? "qwen2.5:3b";
    const apiKey = process.env.LLM_API_KEY;
    const configuredTimeout = Number(process.env.LLM_TIMEOUT_MS);
    this.timeoutMs = Number.isFinite(configuredTimeout) && configuredTimeout >= 10_000
      ? configuredTimeout
      : 240_000;
    this.adapter = new OpenAICompatibleAdapter({ baseUrl, model, apiKey, timeoutMs: this.timeoutMs });
    this.logger.log(`LLM adapter: ${this.adapter.name} @ ${baseUrl}`);
  }

  /** 单轮反馈、实时得分和追问状态。 */
  async evaluate(params: EvaluateParams): Promise<EvaluateResult> {
    const systemPrompt = loadPrompt("evaluate.per-question");
    const userPrompt = buildEvaluateUserPrompt(params);
    const parsed = await this.callWithRepair(systemPrompt, userPrompt);
    const evidenceSource = [...(params.history ?? []).map((item) => item.content), params.studentAnswer].join("\n");
    return this.sanitizeEvaluateResult(parsed, params.rubric, params.maxScore, evidenceSource);
  }

  async generateRubric(params: { question: string; referenceAnswer: string; maxScore: number; type: string }): Promise<RubricCriterion[]> {
    const raw = await this.adapter.chatCompletion({
      systemPrompt: "你是严谨的课程命题助理。按题目和参考答案生成可客观核对、彼此不重复的评分小点。所有分值为正数，合计等于指定满分。只返回 JSON。",
      userPrompt: JSON.stringify(params),
      responseFormat: RUBRIC_RESPONSE_FORMAT,
    });
    const parsed = z.object({
      criteria: z.array(z.object({ title: z.string().trim().min(1), maxScore: z.number().finite().positive() })).min(2).max(8),
    }).parse(JSON.parse(extractJson(raw)));
    return parseRubric(JSON.stringify(parsed.criteria.map((item, index) => ({
      id: `criterion-${index + 1}`,
      title: item.title,
      maxScore: item.maxScore,
    }))), params.maxScore);
  }

  // ---- 内部 ----

  private async callWithRepair(system: string, user: string): Promise<ModelEvaluateResult> {
    let raw: string;
    try {
      raw = await this.requestEvaluation(system, user);
    } catch (firstError) {
      if (firstError instanceof Error && /timeout|aborted/i.test(firstError.message)) {
        throw new InternalServerErrorException(`LLM 请求超时（${this.timeoutMs} ms），未重复发送本轮评价。`, { cause: firstError });
      }
      this.logger.warn(`LLM 请求失败，重试一次: ${(firstError as Error).message}`);
      try {
        raw = await this.requestEvaluation(system, user);
      } catch (retryError) {
        throw new InternalServerErrorException(
          `LLM 连续调用失败，无法完成评价: ${(retryError as Error).message}`,
        );
      }
    }

    try {
      return safeParse(raw, EvaluateResultSchema);
    } catch (firstParseError) {
      const formatError = (firstParseError as Error).message;
      this.logger.warn(`LLM 输出未通过评价格式校验，触发修复重试: ${formatError}`);
      try {
        const repaired = await this.requestEvaluation(
          `${system}\n\n严格按要求只输出 JSON。每个评分点都必须逐项评分并提供可在学生答案中核验的原文 evidence。`,
          `${user}\n\n上次输出未通过校验，问题：${formatError}。请重新评价，并只返回符合结构要求的 JSON。`,
        );
        return safeParse(repaired, EvaluateResultSchema);
      } catch (repairError) {
        this.logger.error(`LLM 格式修复失败: ${(repairError as Error).message}`);
        throw new InternalServerErrorException(
          `LLM 连续调用失败，无法完成评价: ${(repairError as Error).message}`,
        );
      }
    }
  }

  private requestEvaluation(systemPrompt: string, userPrompt: string): Promise<string> {
    return this.adapter.chatCompletion({
      systemPrompt,
      userPrompt,
      responseFormat: EVALUATE_RESPONSE_FORMAT,
    });
  }

  /** 防止模型偶尔把数字分数带回逐题反馈，破坏前端的时序约束。 */
  private sanitizeEvaluateResult(result: ModelEvaluateResult, rubric: RubricCriterion[], maxScore: number, evidenceSource: string): EvaluateResult {
    const leakage = /(?:\d+(?:\.\d+)?\s*(?:分|点|points?)|得分|满分|扣分|score\s*[:=])/i;
    const reported = new Map(result.criteria.map((criterion) => [criterion.id, criterion]));
    const normalizeEvidence = (value: string) => value.toLocaleLowerCase().replace(/[\s，。；：、,. ;:!?！？'"“”‘’（）()\[\]]/g, "");
    const normalizedSource = normalizeEvidence(evidenceSource);
    const scoreBreakdown: CriterionScore[] = rubric.map((criterion) => {
      const evaluation = reported.get(criterion.id);
      const evidence = evaluation?.evidence.trim() ?? "";
      const verifiedEvidence = Boolean(evidence && normalizedSource.includes(normalizeEvidence(evidence)));
      const score = verifiedEvidence
        ? Math.round(Math.max(0, Math.min(criterion.maxScore, evaluation?.score ?? 0)) * 100) / 100
        : 0;
      return {
        ...criterion,
        score,
        covered: score >= criterion.maxScore,
        rationale: verifiedEvidence ? evaluation?.rationale.trim() || "依据所引用的作答内容评分。" : "没有可在作答记录中核验的原文证据。",
        evidence: verifiedEvidence ? evidence : "",
      };
    });
    const score = Math.round(Math.min(maxScore, scoreBreakdown.reduce((sum, item) => sum + item.score, 0)) * 100) / 100;
    const allCovered = scoreBreakdown.every((criterion) => criterion.covered);
    const isComplete = result.verdict === "correct" && allCovered;
    const verdict = isComplete ? "correct" : result.verdict === "correct" ? "partial" : result.verdict;
    const rawFeedback = !result.feedback.trim() || leakage.test(result.feedback)
      ? "反馈暂不可用，请根据追问补充你的思路。"
      : result.feedback.trim();
    const reasoning = !result.reasoning.trim() || leakage.test(result.reasoning) ? rawFeedback : result.reasoning.trim();
    const firstMissed = scoreBreakdown.find((criterion) => !criterion.covered);
    const followUpQuestion = isComplete
      ? ""
      : result.followUpQuestion.trim() || (firstMissed ? `请补充说明“${firstMissed.title}”的依据。` : rawFeedback);
    return {
      verdict,
      feedback: rawFeedback,
      followUpQuestion,
      score,
      isComplete,
      reasoning,
      scoreBreakdown,
    };
  }
}
