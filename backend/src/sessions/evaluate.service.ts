import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleInit } from "@nestjs/common";
import type { Question } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { LLMClient, type EvaluateResult } from "../llm/llm.client";
import { parseRubric, type RubricCriterion } from "../llm/rubric";
import { SessionService } from "./session.service";
import { ContestService } from "../contest/contest.service";

const CODE_VERDICT_LABELS: Record<string, string> = {
  AC: "通过",
  CE: "编译错误",
  WA: "答案错误",
  RE: "运行错误",
  TLE: "运行超时",
  MLE: "内存超限",
};

@Injectable()
export class EvaluateService implements OnModuleInit {
  private readonly logger = new Logger(EvaluateService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LLMClient,
    private readonly sessionService: SessionService,
    private readonly contestService: ContestService,
  ) {}

  async onModuleInit() {
    const pending = await this.prisma.answer.findMany({
      where: { evaluationStatus: "processing" },
      include: { question: true },
    });
    for (const answer of pending) {
      const answerHistory = await this.prisma.answer.findMany({
        where: { sessionId: answer.sessionId, questionId: answer.questionId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, content: true, followUpQuestion: true },
      });
      const historyIndex = answerHistory.findIndex((item) => item.id === answer.id);
      const historyAnswers = (historyIndex >= 0 ? answerHistory.slice(0, historyIndex) : [])
        .map(({ content, followUpQuestion }) => ({ content, followUpQuestion }));
      void this.evaluatePendingAnswer({
        answerId: answer.id,
        sessionId: answer.sessionId,
        questionId: answer.questionId,
        content: answer.content,
        question: answer.question,
        historyAnswers,
        rubric: parseRubric(answer.question.scoringPoints, answer.question.maxScore),
      });
    }
  }

  /**
   * 每轮提交都调用模型评分、反馈并追问；模型失败时不写入回答。
   */
  async submitAndEvaluate(sessionId: string, questionId: string, studentId: string, content: string) {
    const question = await this.prisma.question.findUnique({ where: { id: questionId } });
    if (!question) throw new NotFoundException("题目不存在");
    const initialSession = await this.sessionService.assertCanAnswer(sessionId);
    const questions = await this.prisma.question.findMany({
      where: { questionSetId: initialSession.questionSetId },
      orderBy: { order: "asc" },
      select: { id: true },
    });
    if (questions[initialSession.currentIndex]?.id !== questionId) {
      throw new ConflictException("当前题目已变化，请刷新页面后重试");
    }
    const historyAnswers = await this.prisma.answer.findMany({
      where: { sessionId, questionId },
      orderBy: { createdAt: "asc" },
      select: { content: true, followUpQuestion: true },
    });
    const rubric = parseRubric(question.scoringPoints, question.maxScore);
    const answer = await this.prisma.$transaction(async (tx) => {
      const session = await tx.session.findUnique({ where: { id: sessionId } });
      const currentAnswerCount = await tx.answer.count({ where: { sessionId, questionId } });
      if (!session || session.status !== "in_progress"
        || session.currentIndex !== initialSession.currentIndex
        || currentAnswerCount !== historyAnswers.length) {
        throw new ConflictException("会话状态已变化，请刷新页面后重试");
      }
      const qset = await tx.questionSet.findUnique({ where: { id: session.questionSetId } });
      const now = new Date();
      if (!qset || qset.status !== "published" || (qset.openAt && now < qset.openAt)
        || (qset.closeAt && now >= qset.closeAt
          && (!session.startedAt || session.startedAt > qset.closeAt))) {
        throw new ConflictException("答题开放时间已结束或尚未开始");
      }
      const pending = await tx.answer.findFirst({ where: { sessionId, questionId, evaluationStatus: "processing" } });
      if (pending) throw new ConflictException("本题上一条回答仍在评价，请稍候");
      const saved = await tx.answer.create({
        data: {
          sessionId,
          questionId,
          studentId,
          content: content.trim(),
          verdict: "needs_improvement",
          evaluationStatus: "processing",
          feedback: "回答已提交，正在评价。",
          score: 0,
          maxScore: question.maxScore,
          isComplete: false,
          followUpQuestion: "",
          reasoning: "",
          scoreBreakdown: "[]",
        },
      });
      if (!session.startedAt) {
        await tx.session.update({ where: { id: sessionId }, data: { startedAt: now } });
      }
      return saved;
    });

    void this.evaluatePendingAnswer({
      answerId: answer.id,
      sessionId,
      questionId,
      content: content.trim(),
      question,
      historyAnswers,
      rubric,
    });

    return {
      answerId: answer.id,
      verdict: "needs_improvement" as const,
      evaluationStatus: "processing" as const,
      feedback: "回答已提交，正在评价。",
      followUpQuestion: "",
      score: 0,
      maxScore: question.maxScore,
      isComplete: false,
      reasoning: "",
      scoreBreakdown: [],
      round: historyAnswers.length + 1,
      readyToAdvance: false,
    };
  }

  /**
   * C++ 代码题：调用运行级评阅引擎（编译/测试/缺陷/提示/部分分），同步写入 Answer。
   * 与问答题不同，不走 LLM 评分。
   */
  async submitCodeAndEvaluate(sessionId: string, questionId: string, studentId: string, content: string) {
    const question = await this.prisma.question.findUnique({ where: { id: questionId } });
    if (!question) throw new NotFoundException("题目不存在");
    if (question.type !== "code_submission" || !question.codeProblemId) {
      throw new BadRequestException("该题未配置 C++ 题库题目");
    }
    const initialSession = await this.sessionService.assertCanAnswer(sessionId);
    const questions = await this.prisma.question.findMany({
      where: { questionSetId: initialSession.questionSetId },
      orderBy: { order: "asc" },
      select: { id: true },
    });
    if (questions[initialSession.currentIndex]?.id !== questionId) {
      throw new ConflictException("当前题目已变化，请刷新页面后重试");
    }
    const historyCount = await this.prisma.answer.count({ where: { sessionId, questionId } });

    const review: any = await this.contestService.review(
      { userId: studentId, role: "student", name: "" },
      question.codeProblemId,
      content,
    );

    const engine = review.score;
    let percent = 0;
    let usedStatic = false;
    if (engine && engine.total !== null && engine.total !== undefined) {
      percent = engine.total / 100;
    } else if (engine && engine.staticMax > 0) {
      percent = engine.staticScore / engine.staticMax;
      usedStatic = true;
    }
    const score = Math.round(Math.max(0, Math.min(1, percent)) * question.maxScore * 100) / 100;
    const verdict = review.verdict === "AC" ? "correct" : percent >= 0.6 ? "partial" : "needs_improvement";
    const label = review.verdict ? CODE_VERDICT_LABELS[review.verdict] ?? review.verdict : "未判定";
    const testsNote = review.testsTotal ? `通过 ${review.testsPassed ?? 0}/${review.testsTotal} 个测试点` : "暂无运行测试数据";
    const feedback = `${label}${review.verdict ? `（${review.verdict}）` : ""}，${testsNote}，引擎评分 ${engine?.total ?? "-"}/100${usedStatic ? "（按静态分析折算）" : ""}。${review.feedback?.summary ?? ""}`;

    const lines: string[] = [];
    lines.push(`判题结果：${label}；${testsNote}。`);
    lines.push(`引擎评分：${engine?.total ?? "—"}/100${usedStatic ? "（暂无运行测试数据，按静态分析折算）" : ""}；本题折算 ${score}/${question.maxScore}。`);
    const dimensions = (engine?.dimensions ?? [])
      .map((d) => `${d.label} ${d.earned === null ? "—" : d.earned}/${d.max}${d.note ? `（${d.note}）` : ""}`)
      .join("；");
    if (dimensions) lines.push(`评分维度：${dimensions}`);
    const deductions = (engine?.deductions ?? []).map((d) => `${d.reason} -${d.points}`).join("；");
    if (deductions) lines.push(`扣分：${deductions}`);
    if (review.defects?.length) {
      lines.push("缺陷证据：");
      for (const d of review.defects) {
        lines.push(`- ${d.type} 第 ${d.location.startLine}–${d.location.endLine} 行：${d.note}`);
      }
    }
    if (review.feedback?.items?.length) {
      lines.push("静态提示：");
      for (const item of review.feedback.items) {
        for (const hint of item.hints) lines.push(`- ${hint.label}：${hint.text}`);
      }
    }
    if (review.runtimeHints?.length) {
      lines.push("运行级提示：");
      for (const hint of review.runtimeHints) lines.push(`- ${hint.label}：${hint.text}`);
    }
    const reasoning = lines.join("\n");
    const scoreBreakdown = [
      {
        id: "cpp-review",
        title: "C++ 评阅综合得分",
        maxScore: question.maxScore,
        score,
        covered: percent >= 0.6,
        rationale: review.feedback?.summary ?? "",
        evidence: `verdict=${review.verdict ?? "-"}; tests=${review.testsPassed ?? 0}/${review.testsTotal ?? 0}`,
      },
    ];

    const answer = await this.prisma.answer.create({
      data: {
        sessionId,
        questionId,
        studentId,
        content: content.trim(),
        verdict,
        evaluationStatus: "completed",
        feedback,
        score,
        maxScore: question.maxScore,
        isComplete: true,
        followUpQuestion: "",
        reasoning,
        scoreBreakdown: JSON.stringify(scoreBreakdown),
      },
    });
    if (!initialSession.startedAt) {
      await this.prisma.session.update({ where: { id: sessionId }, data: { startedAt: new Date() } });
    }
    return {
      answerId: answer.id,
      verdict,
      evaluationStatus: "completed",
      feedback,
      followUpQuestion: "",
      score,
      maxScore: question.maxScore,
      isComplete: true,
      reasoning,
      scoreBreakdown,
      round: historyCount + 1,
      readyToAdvance: true,
    };
  }

  private async evaluatePendingAnswer(params: {
    answerId: string;
    sessionId: string;
    questionId: string;
    content: string;
    question: Question;
    historyAnswers: Array<{ content: string; followUpQuestion: string }>;
    rubric: RubricCriterion[];
  }) {
    try {
      let result: EvaluateResult;
      if (["single_choice", "multiple_choice", "true_false"].includes(params.question.type)) {
        result = this.gradeChoice(params.question.type, params.question.options, params.content, params.rubric, params.question.maxScore);
      } else {
        result = await this.llm.evaluate({
          question: params.question.body,
          scoringPoints: params.question.scoringPoints,
          rubric: params.rubric,
          referenceAnswer: params.question.referenceAnswer,
          history: params.historyAnswers,
          studentAnswer: params.content,
          maxScore: params.question.maxScore,
        });
      }
      await this.prisma.answer.update({
        where: { id: params.answerId },
        data: {
          evaluationStatus: "completed",
          verdict: result.verdict,
          feedback: result.feedback,
          followUpQuestion: result.followUpQuestion,
          score: result.score,
          isComplete: result.isComplete,
          reasoning: result.reasoning,
          scoreBreakdown: JSON.stringify(result.scoreBreakdown),
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "评价服务暂时不可用";
      this.logger.error(`后台评价失败，answerId=${params.answerId}: ${message}`);
      await this.prisma.answer.update({
        where: { id: params.answerId },
        data: {
          evaluationStatus: "failed",
          feedback: "AI 评价暂时失败，请检查模型服务后重试。",
          followUpQuestion: "请补充或重新提交回答。",
        },
      }).catch(() => undefined);
    }
  }

  private gradeChoice(type: string, rawOptions: string, content: string, rubric: RubricCriterion[], maxScore: number): EvaluateResult {
    const options = JSON.parse(rawOptions) as Array<{ id: string; text: string; isCorrect: boolean }>;
    let selected: string[];
    try {
      const parsed: unknown = JSON.parse(content);
      selected = Array.isArray(parsed) ? parsed.map(String) : [String(parsed)];
    } catch {
      selected = [content.trim()];
    }
    const expected = options.filter((option) => option.isCorrect).map((option) => option.id).sort();
    const actual = [...new Set(selected)].sort();
    const correct = expected.length > 0 && expected.length === actual.length && expected.every((id, index) => id === actual[index]);
    const scoreBreakdown = rubric.map((criterion) => ({
      ...criterion,
      score: correct ? criterion.maxScore : 0,
      covered: correct,
      rationale: correct ? "所选答案与标准答案一致。" : "所选答案与标准答案不完全匹配。",
      evidence: selected.map((id) => options.find((option) => option.id === id)?.text).filter(Boolean).join("、"),
    }));
    const followUpQuestion = correct ? "" : type === "multiple_choice"
      ? "请重新检查题目中的条件，选择所有符合要求的选项。"
      : "请重新检查题目条件后再选择。";
    return {
      verdict: correct ? "correct" : "needs_improvement",
      feedback: correct ? "选择与题目要求一致。" : "当前选择与题目要求不一致，请重新判断。",
      followUpQuestion,
      score: correct ? maxScore : 0,
      isComplete: correct,
      reasoning: correct ? "逐项比对后，所选选项与标准答案完全一致。" : "逐项比对后，所选选项未与标准答案完全匹配。",
      scoreBreakdown,
    };
  }
}
