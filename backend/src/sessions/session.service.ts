import { Injectable, BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import type { CriterionScore, Verdict } from "@shared/types";

@Injectable()
export class SessionService {
  constructor(private readonly prisma: PrismaService) {}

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
    if (qs.status === "published" && qs.closeAt && new Date() >= qs.closeAt) {
      throw new ConflictException("题目集已截止，不能创建新会话");
    }
    if (qs.questions.length === 0) throw new BadRequestException("题集没有题目");

    return this.prisma.session.create({
      data: {
        studentId,
        questionSetId,
        currentIndex: 0,
      },
    });
  }

  async createStudentSession(studentId: string, questionSetId: string) {
    const questionSet = await this.prisma.questionSet.findUnique({ where: { id: questionSetId } });
    if (!questionSet || questionSet.status !== "published") {
      throw new BadRequestException("题目集尚未发布");
    }
    const now = new Date();
    if (questionSet.openAt && now < questionSet.openAt) throw new BadRequestException("题目集尚未开放");
    if (questionSet.closeAt && now >= questionSet.closeAt) throw new ConflictException("题目集已截止");
    return this.createSession(studentId, questionSetId);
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

  /** 截止后仅允许在截止前已开始的答题会话继续。 */
  async assertCanAnswer(sessionId: string) {
    const session = await this.assertNotFinalized(sessionId);
    const questionSet = await this.prisma.questionSet.findUnique({ where: { id: session.questionSetId } });
    if (!questionSet || questionSet.status !== "published") {
      throw new BadRequestException("题目集尚未发布");
    }
    const now = new Date();
    if (questionSet.openAt && now < questionSet.openAt) {
      throw new BadRequestException("题目集尚未开放");
    }
    if (questionSet.closeAt && now > questionSet.closeAt
      && (!session.startedAt || session.startedAt > questionSet.closeAt)) {
      throw new ConflictException("题目集已截止，不能开始答题");
    }
    return session;
  }

  async markStarted(sessionId: string) {
    const session = await this.assertCanAnswer(sessionId);
    if (session.startedAt) return session;
    return this.prisma.session.update({
      where: { id: sessionId },
      data: { startedAt: new Date() },
    });
  }

  /** 推进 currentIndex（必须在 Evaluate 之后调用） */
  async advance(sessionId: string) {
    const session = await this.assertCanAnswer(sessionId);
    const questions = await this.prisma.question.findMany({
      where: { questionSetId: session.questionSetId },
      orderBy: { order: "asc" },
      select: { id: true },
    });
    const currentQuestion = questions[session.currentIndex];
    if (!currentQuestion) {
      throw new BadRequestException("当前题目不存在，请刷新页面后重试");
    }

    const latestAnswer = await this.prisma.answer.findFirst({
      where: { sessionId, questionId: currentQuestion.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { isComplete: true },
    });
    if (!latestAnswer) {
      throw new BadRequestException("请先提交当前题目的回答");
    }
    if (!latestAnswer.isComplete) {
      throw new BadRequestException("请先回答 AI 的追问，完成本题后再继续");
    }

    if (session.currentIndex >= questions.length - 1) {
      throw new BadRequestException("已是最后一道题，无法继续下一题。请点击'提交全部'。");
    }
    return this.prisma.session.update({
      where: { id: sessionId },
      data: { currentIndex: session.currentIndex + 1 },
    });
  }

  async navigate(sessionId: string, targetIndex: number) {
    const session = await this.assertCanAnswer(sessionId);
    const count = await this.prisma.question.count({ where: { questionSetId: session.questionSetId } });
    if (!Number.isInteger(targetIndex) || targetIndex < 0 || targetIndex >= count) {
      throw new BadRequestException("题目页码无效");
    }
    return this.prisma.session.update({ where: { id: sessionId }, data: { currentIndex: targetIndex } });
  }

  /** finalize 前置检查：所有题目至少有一轮回答 */
  async assertAllAnswered(sessionId: string) {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      include: { questionSet: { include: { questions: { orderBy: { order: "asc" } } } } },
    });
    if (!session) throw new BadRequestException("会话不存在");
    if (session.status === "finalized") throw new ConflictException("会话已完成");

    await this.assertCanAnswer(sessionId);
    const answers = await this.prisma.answer.findMany({
      where: { sessionId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { questionId: true, isComplete: true },
    });
    const latestByQuestion = new Map<string, boolean>();
    for (const answer of answers) {
      if (!latestByQuestion.has(answer.questionId)) latestByQuestion.set(answer.questionId, answer.isComplete);
    }
    const unanswered = session.questionSet.questions.find((q) => !latestByQuestion.has(q.id));
    if (unanswered) {
      throw new BadRequestException(`还有未作答的题目：第 ${unanswered.order} 题`);
    }
    const incomplete = session.questionSet.questions.find((q) => !latestByQuestion.get(q.id));
    if (incomplete) {
      throw new BadRequestException(`第 ${incomplete.order} 题仍需回答 AI 追问`);
    }
    return session;
  }

  // =====================================================================
  // 视图组装
  // =====================================================================

  /** 学生视图只返回本轮实时评分，不返回参考答案和评分要点。 */
  async buildStudentSessionView(sessionId: string) {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      include: {
        questionSet: {
          include: { questions: { orderBy: { order: "asc" } } },
        },
        answers: {
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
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
        maxScore: q.maxScore,
        options: parsePublicOptions(q.options),
        answers: answers.map((a) => ({
          id: a.id,
          content: a.content,
          verdict: a.verdict as Verdict,
          feedback: a.feedback,
          followUpQuestion: a.followUpQuestion,
          score: a.score,
          maxScore: a.maxScore,
          isComplete: a.isComplete,
          evaluationStatus: a.evaluationStatus as "processing" | "completed" | "failed",
          reasoning: a.reasoning,
          scoreBreakdown: parseScoreBreakdown(a.scoreBreakdown),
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

function parsePublicOptions(value: string): Array<{ id: string; text: string }> {
  try {
    const options: unknown = JSON.parse(value);
    if (!Array.isArray(options)) return [];
    return options.flatMap((option) => option && typeof option.id === "string" && typeof option.text === "string"
      ? [{ id: option.id, text: option.text }]
      : []);
  } catch {
    return [];
  }
}

export function parseScoreBreakdown(value: string): CriterionScore[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is CriterionScore => {
      if (!item || typeof item !== "object") return false;
      const candidate = item as Record<string, unknown>;
      return typeof candidate.id === "string" && typeof candidate.title === "string"
        && typeof candidate.maxScore === "number" && typeof candidate.score === "number"
        && typeof candidate.covered === "boolean" && typeof candidate.rationale === "string"
        && typeof candidate.evidence === "string";
    });
  } catch {
    return [];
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
