import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import type { FinalizedScoreResult } from "@shared/types";

@Injectable()
export class FinalizeService {
  constructor(private readonly prisma: PrismaService) {}

  /** 汇总每题最后一轮已经完成的实时评分，不再额外等待模型二次评分。 */
  async finalize(sessionId: string): Promise<FinalizedScoreResult & { finalScore: number }> {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      include: {
        questionSet: { include: { questions: { orderBy: { order: "asc" } } } },
        answers: { orderBy: [{ createdAt: "desc" }, { id: "desc" }] },
      },
    });
    if (!session) throw new NotFoundException("会话不存在");
    if (session.status === "finalized") throw new ConflictException("会话已完成");

    const latestByQuestion = new Map<string, (typeof session.answers)[number]>();
    for (const answer of session.answers) {
      if (!latestByQuestion.has(answer.questionId)) latestByQuestion.set(answer.questionId, answer);
    }
    const scores = session.questionSet.questions.map((question) => {
      const answer = latestByQuestion.get(question.id);
      if (!answer?.isComplete) {
        throw new ConflictException(`第 ${question.order} 题尚未完成 AI 追问`);
      }
      return {
        questionId: question.id,
        score: Math.round(Math.max(0, Math.min(question.maxScore, answer.score)) * 100) / 100,
        comment: answer.feedback,
      };
    });
    const totalScore = Math.round(scores.reduce((sum, item) => sum + item.score, 0) * 100) / 100;
    const result = {
      scores,
      totalScore,
      overallComment: "总分由各题完成时的实时评分汇总。你可以在题目明细中查看每题反馈。",
    };

    await this.prisma.$transaction(async (tx) => {
      const answerCount = await tx.answer.count({ where: { sessionId } });
      if (answerCount !== session.answers.length) {
        throw new ConflictException("提交期间回答发生变化，请刷新后重试。");
      }
      const updated = await tx.session.updateMany({
        where: { id: sessionId, status: "in_progress" },
        data: {
          status: "finalized",
          finalScore: totalScore,
          finalScores: JSON.stringify(scores),
          finalComment: result.overallComment,
          finalizedAt: new Date(),
        },
      });
      if (updated.count !== 1) throw new ConflictException("会话已完成");
    });

    return { ...result, finalScore: totalScore };
  }
}
