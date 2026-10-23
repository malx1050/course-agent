import { Injectable, InternalServerErrorException, Logger } from "@nestjs/common";
import { z } from "zod";
import * as fs from "fs";
import * as path from "path";
import { ModelAdapter } from "./model-adapter.interface";
import { OpenAICompatibleAdapter } from "./openai-compatible.adapter";

// =====================================================================
// Zod 校验 Schemas
// =====================================================================

export const EvaluateResultSchema = z.object({
  verdict: z.enum(["correct", "partial", "needs_improvement"]),
  feedback: z.string().min(1),
});

export const ScoreItemSchema = z.object({
  questionId: z.string(),
  score: z.number(),
  comment: z.string(),
});

export const ScoreBatchResultSchema = z.object({
  scores: z.array(ScoreItemSchema),
  totalScore: z.number(),
  overallComment: z.string(),
});

export type EvaluateResult = z.infer<typeof EvaluateResultSchema>;
export type ScoreItem = z.infer<typeof ScoreItemSchema>;
export type ScoreBatchResult = z.infer<typeof ScoreBatchResultSchema>;

// =====================================================================
// Prompt 构造函数
// =====================================================================

export interface EvaluateParams {
  question: string;
  scoringPoints: string;
  studentAnswer: string;
}

export interface ScoreBatchParams {
  questions: Array<{
    questionId: string;
    body: string;
    referenceAnswer: string;
    scoringPoints: string;
    maxScore: number;
    studentBestAnswer: string;
  }>;
  maxTotalScore: number;
}

function buildEvaluateUserPrompt(p: EvaluateParams): string {
  return JSON.stringify({
    question: p.question,
    scoring_points: p.scoringPoints,
    student_answer: p.studentAnswer,
  }, null, 2);
}

function buildScoreBatchUserPrompt(p: ScoreBatchParams): string {
  return JSON.stringify(p, null, 2);
}

// =====================================================================
// LLMClient —— 统一入口
// =====================================================================

const PROMPTS_DIR = path.join(__dirname, "..", "prompts");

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

function safeParse<T>(text: string, schema: z.ZodType<T>): T {
  const jsonStr = extractJson(text);
  const json = JSON.parse(jsonStr);
  return schema.parse(json);
}

@Injectable()
export class LLMClient {
  private readonly logger = new Logger(LLMClient.name);
  private readonly adapter: ModelAdapter;

  constructor() {
    const baseUrl = process.env.LLM_BASE_URL ?? "http://localhost:8000/v1";
    const model = process.env.LLM_MODEL ?? "deepseek-coder-7b";
    const apiKey = process.env.LLM_API_KEY;
    this.adapter = new OpenAICompatibleAdapter({ baseUrl, model, apiKey });
    this.logger.log(`LLM adapter: ${this.adapter.name} @ ${baseUrl}`);
  }

  /** 逐题评价：结构化输出 { verdict, feedback } */
  async evaluate(params: EvaluateParams): Promise<EvaluateResult> {
    const systemPrompt = loadPrompt("evaluate.per-question");
    const userPrompt = buildEvaluateUserPrompt(params);
    const raw = await this.callWithRetry(systemPrompt, userPrompt);
    return safeParse(raw, EvaluateResultSchema);
  }

  /** 最终评分（批量）：单次调用覆盖所有题目 */
  async scoreBatch(params: ScoreBatchParams): Promise<ScoreBatchResult> {
    const systemPrompt = loadPrompt("score.final");
    const userPrompt = buildScoreBatchUserPrompt(params);
    const raw = await this.callWithRetry(systemPrompt, userPrompt);
    const parsed = safeParse(raw, ScoreBatchResultSchema);
    // 二次校验：分数范围 + 总分一致性
    return this.postValidateScores(parsed, params);
  }

  // ---- 内部 ----

  private async callWithRetry(system: string, user: string): Promise<string> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        return await this.adapter.chatCompletion({
          systemPrompt: system,
          userPrompt: user,
          responseFormat: "json_object",
        });
      } catch (err) {
        lastError = err;
        this.logger.warn(`LLM call attempt ${attempt} failed: ${(err as Error).message}`);
      }
    }
    // 降级：逐题评价 → 固定 needs_improvement；评分 → 全 0 分
    throw new InternalServerErrorException(
      `LLM 连续调用失败，无法完成评价: ${(lastError as Error).message}`,
    );
  }

  private postValidateScores(result: ScoreBatchResult, params: ScoreBatchParams): ScoreBatchResult {
    // 1. 每题分数截断到 [0, maxScore]
    const clamped = result.scores.map((s) => {
      const q = params.questions.find((q) => q.questionId === s.questionId);
      const maxScore = q?.maxScore ?? 10;
      const clampedScore = Math.max(0, Math.min(maxScore, s.score));
      return { ...s, score: clampedScore };
    });
    // 2. 总分重新计算（不直接用 LLM 给的 totalScore）
    const recalcTotal = clamped.reduce((sum, s) => sum + s.score, 0);
    // 3. 检查是否超过设定总分
    let overallComment = result.overallComment;
    const maxTotal = params.maxTotalScore;
    let finalTotal = recalcTotal;
    if (recalcTotal > maxTotal) {
      const scale = maxTotal / recalcTotal;
      clamped.forEach((s) => {
        s.score = Math.round(s.score * scale * 100) / 100;
      });
      finalTotal = clamped.reduce((sum, s) => sum + s.score, 0);
      overallComment = `${overallComment}\n\n⚠️ 注：原始评分总分 ${recalcTotal.toFixed(1)} 超出设定总分 ${maxTotal}，已按比例缩放。`;
    }
    return {
      scores: clamped,
      totalScore: Math.round(finalTotal * 100) / 100,
      overallComment,
    };
  }
}
