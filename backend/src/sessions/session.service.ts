import { Injectable, BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import type { Verdict } from "@shared/types";

/** verdict 等级：用于最佳回答选取 */
const VERDICT_RANK: Record<Verdict, number> = {
  correct: 3,
  partial: 2,
  needs_improvement: 1,
};

@Injectable()
export class SessionService {
  constructor(private readonly prisma: PrismaService) {}

  // =====================================================================
  // 最佳回答选取
  // =====================================================================

  /** 从某题所有回答中选取最佳回答（判定等级最高，等级相同取最后一次） */
  computeBestAnswer(answers: Array<{ id: string; verdict: string; createdAt: Date }>) {
    if (answers.length === 0) return null;
    let best = answers[0];
    for (const cur of answers.slice(1)) {
      const curRank = VERDICT_RANK[cur.verdict as Verdict];
      const bestRank = VERDICT_RANK[best.verdict as Verdict];
      if (curRank > bestRank) best = cur;
      else if (curRank === bestRank && cur.createdAt >= best.createdAt) best = cur;
    }
    return best;
  }

  /** 重新计算某题所有回答的 isBest 标记并持久化 */
  async refreshBestAnswer(sessionId: string, questionId: string, client: Pick<PrismaService, "answer"> = this.prisma) {
    const answers = await client.answer.findMany({
      where: { sessionId, questionId },
      orderBy: { createdAt: "asc" },
    });
    // 全部置为 false
    await client.answer.updateMany({
      where: { sessionId, questionId },
      data: { isBest: false },
    });
    const best = this.computeBestAnswer(answers);
    if (best) {
      await client.answer.update({
        where: { id: best.id },
        data: { isBest: true },
      });
    }
    return best;
  }

  // =====================================================================
  // 会话创建（含幂等校验）
  // =====================================================================

  /** 为学生创建会话；同一 student + questionSet 且未 finalized 则复用 */
  async createSession(studentId: string, questionSetId: string) {
    const student = await this.prisma.user.findUnique({ where: { id: studentId } });
    if (!student || student.role !== "student") {
      throw new BadRequestException("指定用户不是有效的学生");
    }

    const existing = await this.prisma.session.findFirst({
      where: {
        studentId,
        questionSetId,
        status: "in_progress",
      },
    });
    if (existing) return existing;

    const qs = await this.prisma.questionSet.findUnique({
      where: { id: questionSetId },
      include: { questions: { orderBy: { order: "asc" } } },
    });
    if (!qs) throw new BadRequestException("题集不存在");
    if (qs.questions.length === 0) throw new BadRequestException("题集没有题目");

    return this.prisma.session.create({
      data: {
        studentId,
        questionSetId,
        currentIndex: 0,
      },
    });
  }

  // =====================================================================
  // 状态机操作
  // =====================================================================

  async assertOwnership(sessionId: string, studentId: string) {
    const session = await this.prisma.session.findUnique({ where: { id: sessionId } });
    if (!session) throw new NotFoundException("会话不存在");
    if (session.studentId !== studentId) throw new ForbiddenException("无权访问该会话");
    return session;
  }

  async assertNotFinalized(sessionId: string) {
    const session = await this.prisma.session.findUnique({ where: { id: sessionId } });
    if (!session) throw new NotFoundException("会话不存在");
    if (session.status === "finalized") throw new ConflictException("会话已完成，不可再修改");
    return session;
  }

  /** 推进 currentIndex（必须在 Evaluate 之后调用） */
  async advance(sessionId: string) {
    const session = await this.assertNotFinalized(sessionId);
    const questions = await this.prisma.question.findMany({
      where: { questionSetId: session.questionSetId },
      orderBy: { order: "asc" },
      select: { id: true },
    });
    const currentQuestion = questions[session.currentIndex];
    if (!currentQuestion) {
      throw new BadRequestException("当前题目不存在，请刷新页面后重试");
    }

    const answerCount = await this.prisma.answer.count({
      where: { sessionId, questionId: currentQuestion.id },
    });
    if (answerCount === 0) {
      throw new BadRequestException("请先提交当前题目的回答");
    }

    if (session.currentIndex >= questions.length - 1) {
      throw new BadRequestException("已是最后一道题，无法继续下一题。请点击'提交全部'。");
    }
    return this.prisma.session.update({
      where: { id: sessionId },
      data: { currentIndex: session.currentIndex + 1 },
    });
  }

  /** finalize 前置检查：所有题目至少有一轮回答 */
  async assertAllAnswered(sessionId: string) {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      include: { questionSet: { include: { questions: true } } },
    });
    if (!session) throw new BadRequestException("会话不存在");
    if (session.status === "finalized") throw new ConflictException("会话已完成");

    const answered = await this.prisma.answer.findMany({
      where: { sessionId },
      distinct: ["questionId"],
      select: { questionId: true },
    });
    const answeredIds = new Set(answered.map((answer) => answer.questionId));
    const unanswered = session.questionSet.questions.find((q) => !answeredIds.has(q.id));
    if (unanswered) {
      throw new BadRequestException(`还有未作答的题目：第 ${unanswered.order} 题`);
    }
    return session;
  }

  // =====================================================================
  // 视图组装
  // =====================================================================

  /** 组装学生视图（含题目骨架 + 历史回答，不含参考答案/评分要点/分数） */
  async buildStudentSessionView(sessionId: string) {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      include: {
        questionSet: {
          include: { questions: { orderBy: { order: "asc" } } },
        },
        answers: {
          orderBy: { createdAt: "asc" },
        },
      },
    });
    if (!session) return null;

    const answersByQuestion = new Map<string, typeof session.answers>();
    for (const a of session.answers) {
      if (!answersByQuestion.has(a.questionId)) answersByQuestion.set(a.questionId, []);
      answersByQuestion.get(a.questionId)!.push(a);
    }

    const questions = session.questionSet.questions.map((q) => {
      const answers = answersByQuestion.get(q.id) ?? [];
      return {
        id: q.id,
        order: q.order,
        body: q.body,
        type: q.type,
        answers: answers.map((a) => ({
          id: a.id,
          content: a.content,
          verdict: a.verdict as Verdict,
          feedback: a.feedback,
          followUpQuestion: a.followUpQuestion,
          isBest: a.isBest,
          createdAt: a.createdAt.toISOString(),
        })),
      };
    });

    const baseView = {
      id: session.id,
      status: session.status,
      currentIndex: session.currentIndex,
      questionSetId: session.questionSetId,
      questionSetTitle: session.questionSet.title,
      questions,
    };

    if (session.status === "finalized") {
      return {
        ...baseView,
        status: "finalized" as const,
        finalScore: session.finalScore,
        finalComment: session.finalComment,
        scores: parseFinalScores(session.finalScores),
      };
    }
    return baseView;
  }
}

export function parseFinalScores(value: string | null): Array<{ questionId: string; score: number; comment: string }> {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is { questionId: string; score: number; comment: string } => {
      if (!item || typeof item !== "object") return false;
      const candidate = item as Record<string, unknown>;
      return typeof candidate.questionId === "string"
        && typeof candidate.score === "number" && Number.isFinite(candidate.score)
        && typeof candidate.comment === "string";
    });
  } catch {
    return [];
  }
}
