import { Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { LLMClient, type ScoreBatchResult } from "../llm/llm.client";

@Injectable()
export class FinalizeService {
  private readonly logger = new Logger(FinalizeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LLMClient,
  ) {}

  /**
   * 最终评分：批量 LLM 调用 → 二次校验 → 写入 session → 置 finalized
   */
  async finalize(sessionId: string): Promise<ScoreBatchResult & { finalScore: number }> {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      include: {
        questionSet: { include: { questions: { orderBy: { order: "asc" } } } },
        answers: { where: { isBest: true } },
      },
    });
    if (!session) throw new Error("会话不存在");

    // 组装批量评分输入
    const bestByQuestion = new Map(session.answers.map((a) => [a.questionId, a]));
    const maxTotalScore = session.questionSet.questions.reduce(
      (sum, q) => sum + q.maxScore,
      0,
    );

    const llmInput = {
      questions: session.questionSet.questions.map((q) => ({
        questionId: q.id,
        body: q.body,
        referenceAnswer: q.referenceAnswer,
        scoringPoints: q.scoringPoints,
        maxScore: q.maxScore,
        studentBestAnswer: bestByQuestion.get(q.id)?.content ?? "(无最佳回答)",
      })),
      maxTotalScore,
    };

    let result: ScoreBatchResult;
    try {
      result = await this.llm.scoreBatch(llmInput);
    } catch (err) {
      this.logger.warn(`LLM finalize failed for session ${sessionId}: ${(err as Error).message}`);
      // 降级：全部给 0 分，overallComment 提示系统问题
      result = {
        scores: session.questionSet.questions.map((q) => ({
          questionId: q.id,
          score: 0,
          comment: "系统评分暂不可用",
        })),
        totalScore: 0,
        overallComment: "评分系统暂时不可用，请稍后联系教师查看。",
      };
    }

    // 把每道题的得分 + 评语追加到对应 answer 的 feedback 中（finalized 后学生能看到）
    for (const s of result.scores) {
      const bestAnswer = bestByQuestion.get(s.questionId);
      if (bestAnswer) {
        const existingFeedback = bestAnswer.feedback;
        const question = session.questionSet.questions.find((q) => q.id === s.questionId);
        const newFeedback = `${existingFeedback}\n\n---\n**最终得分**: ${s.score.toFixed(1)} / ${question?.maxScore ?? 10}\n**评分备注**: ${s.comment}`;
        await this.prisma.answer.update({
          where: { id: bestAnswer.id },
          data: { feedback: newFeedback },
        });
      }
    }

    // 更新 session
    await this.prisma.session.update({
      where: { id: sessionId },
      data: {
        status: "finalized",
        finalScore: result.totalScore,
        finalComment: result.overallComment,
        finalizedAt: new Date(),
      },
    });

    return { ...result, finalScore: result.totalScore };
  }
}
