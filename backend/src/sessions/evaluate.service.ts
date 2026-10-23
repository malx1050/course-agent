import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { LLMClient, type EvaluateResult } from "../llm/llm.client";
import { SessionService } from "./session.service";
import type { Verdict } from "@shared/types";

@Injectable()
export class EvaluateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LLMClient,
    private readonly sessionService: SessionService,
  ) {}

  /**
   * 提交学生回答 → 调用 LLM 评价 → 存储回答 → 更新最佳回答标记
   */
  async submitAndEvaluate(sessionId: string, questionId: string, studentId: string, content: string) {
    // 1. 调用 LLM 逐题评价
    const question = await this.prisma.question.findUnique({ where: { id: questionId } });
    if (!question) throw new Error("题目不存在");

    let result: EvaluateResult;
    try {
      result = await this.llm.evaluate({
        question: question.body,
        scoringPoints: question.scoringPoints,
        studentAnswer: content,
      });
    } catch (err) {
      // LLM 不可用时降级：仍存下回答，但 verdict 为 needs_improvement，feedback 提示稍后重试
      result = {
        verdict: "needs_improvement" as Verdict,
        feedback: "系统暂时无法完成评价，请稍后重试或修改回答后再提交。",
      };
    }

    // 2. 持久化回答 + 评价
    const answer = await this.prisma.answer.create({
      data: {
        sessionId,
        questionId,
        studentId,
        content,
        verdict: result.verdict,
        feedback: result.feedback,
        isBest: false,
      },
    });

    // 3. 刷新该题所有回答的 isBest 标记
    await this.sessionService.refreshBestAnswer(sessionId, questionId);

    return {
      answerId: answer.id,
      verdict: result.verdict,
      feedback: result.feedback,
    };
  }
}
