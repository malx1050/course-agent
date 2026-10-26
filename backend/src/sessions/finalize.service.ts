import { ConflictException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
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
        _count: { select: { answers: true } },
      },
    });
    if (!session) throw new NotFoundException("会话不存在");
    if (session.status === "finalized") {
      throw new ConflictException("会话已完成");
    }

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
      throw new ServiceUnavailableException("评分暂不可用，回答已保存，请稍后重试。");
    }

    // 同一会话可能收到两个 finalize 请求。把结果写入和状态转换放在
    // 一个事务中，并用 status 条件保证只有第一个请求能成功提交。
    await this.prisma.$transaction(async (tx) => {
      const answerCount = await tx.answer.count({ where: { sessionId } });
      if (answerCount !== session._count.answers) {
        throw new ConflictException("评分期间回答发生变化，请重新提交全部。");
      }

      const updated = await tx.session.updateMany({
        where: { id: sessionId, status: "in_progress" },
        data: {
          status: "finalized",
          finalScore: result.totalScore,
          finalScores: JSON.stringify(result.scores),
          finalComment: result.overallComment,
          finalizedAt: new Date(),
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException("会话已完成");
      }
    });

    return { ...result, finalScore: result.totalScore };
  }
}
