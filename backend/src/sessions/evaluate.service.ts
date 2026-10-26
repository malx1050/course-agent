import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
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
    if (!question) throw new NotFoundException("题目不存在");
    const initialSession = await this.sessionService.assertNotFinalized(sessionId);
    const historyAnswers = await this.prisma.answer.findMany({
      where: { sessionId, questionId },
      orderBy: { createdAt: "asc" },
      select: { content: true, feedback: true, followUpQuestion: true },
    });

    let result: EvaluateResult;
    try {
      result = await this.llm.evaluate({
        question: question.body,
        scoringPoints: question.scoringPoints,
        referenceAnswer: question.referenceAnswer,
        history: historyAnswers.flatMap((item) => [
          { role: "student" as const, content: item.content },
          { role: "tutor" as const, content: `${item.feedback}${item.followUpQuestion ? `\n追问：${item.followUpQuestion}` : ""}` },
        ]),
        studentAnswer: content,
      });
    } catch (err) {
      // LLM 不可用时降级：仍存下回答，但 verdict 为 needs_improvement，feedback 提示稍后重试
      result = {
        verdict: "needs_improvement" as Verdict,
        feedback: "系统暂时无法完成评价，请稍后重试或修改回答后再提交。",
        followUpQuestion: "",
      };
    }

    // 2. 持久化回答 + 评价
    const answer = await this.prisma.$transaction(async (tx) => {
      const session = await tx.session.findUnique({ where: { id: sessionId } });
      if (!session || session.status !== "in_progress" || session.currentIndex !== initialSession.currentIndex) {
        throw new ConflictException("会话状态已变化，请刷新页面后重试");
      }
      const saved = await tx.answer.create({
        data: {
          sessionId,
          questionId,
          studentId,
          content: content.trim(),
          verdict: result.verdict,
          feedback: result.feedback,
          followUpQuestion: result.followUpQuestion ?? "",
        },
      });
      await this.sessionService.refreshBestAnswer(sessionId, questionId, tx);
      return saved;
    });

    return {
      answerId: answer.id,
      verdict: result.verdict,
      feedback: result.feedback,
      followUpQuestion: result.followUpQuestion ?? "",
      round: historyAnswers.length + 1,
      readyToAdvance: !(result.followUpQuestion ?? "").trim(),
    };
  }
}
