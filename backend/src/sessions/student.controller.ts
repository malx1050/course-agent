import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { IsInt, IsString, IsNotEmpty, MaxLength, Matches } from "class-validator";
import { JwtAuthGuard, RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { CurrentUser, type CurrentUser as CU } from "../auth/decorators/current-user.decorator";
import { PrismaService } from "../prisma/prisma.service";
import { SessionService } from "./session.service";
import { EvaluateService } from "./evaluate.service";
import { FinalizeService } from "./finalize.service";

class SubmitAnswerBody {
  @IsString()
  @IsNotEmpty()
  @MaxLength(10000)
  @Matches(/\S/, { message: "回答不能只包含空白字符" })
  content!: string;
}

class SubmitCodeBody {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200000)
  @Matches(/\S/, { message: "代码不能只包含空白字符" })
  content!: string;
}

class NavigateBody {
  @IsInt()
  index!: number;
}

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("student")
@Controller("student")
export class StudentController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessionService: SessionService,
    private readonly evaluateService: EvaluateService,
    private readonly finalizeService: FinalizeService,
  ) {}

  @Get("sessions")
  async listSessions(@CurrentUser() user: CU) {
    const sessions = await this.prisma.session.findMany({
      where: { studentId: user.userId },
      include: { questionSet: { select: { title: true, _count: { select: { questions: true } } } } },
      orderBy: { createdAt: "desc" },
    });
    return sessions.map((session) => ({
      id: session.id,
      questionSetTitle: session.questionSet.title,
      status: session.status,
      currentIndex: session.currentIndex,
      questionCount: session.questionSet._count.questions,
      createdAt: session.createdAt.toISOString(),
      ...(session.status === "finalized" ? { finalScore: session.finalScore } : {}),
    }));
  }

  @Get("question-sets/open")
  async listOpenQuestionSets() {
    const now = new Date();
    return this.prisma.questionSet.findMany({
      where: {
        status: "published",
        AND: [
            { OR: [{ openAt: null }, { openAt: { lte: now } }] },
            { OR: [{ closeAt: null }, { closeAt: { gt: now } }] },
        ],
      },
      include: { _count: { select: { questions: true } } },
      orderBy: [{ closeAt: "asc" }, { createdAt: "desc" }],
    });
  }

  @Post("question-sets/:id/sessions")
  async joinQuestionSet(@CurrentUser() user: CU, @Param("id") questionSetId: string) {
    return this.sessionService.createStudentSession(user.userId, questionSetId);
  }

  /** 获取会话状态（未 finalized 时不含任何分数字段） */
  @Get("sessions/:id")
  async getSession(@CurrentUser() user: CU, @Param("id") id: string) {
    const ownedSession = await this.sessionService.assertOwnership(id, user.userId);
    if (ownedSession.status !== "finalized") {
      const session = await this.sessionService.assertCanAnswer(id);
      if (!session.startedAt) await this.sessionService.markStarted(id);
    }
    // 学生端视图：不含参考答案/评分要点
    const view = await this.sessionService.buildStudentSessionView(id);
    return view;
  }

  /** 提交回答 → LLM 评价 → 返回定性反馈 */
  @Post("sessions/:id/answers")
  async submitAnswer(
    @CurrentUser() user: CU,
    @Param("id") id: string,
    @Body() body: SubmitAnswerBody,
  ) {
    // 1. 确认归属 + 未 finalized
    const session = await this.sessionService.assertOwnership(id, user.userId);
    await this.sessionService.assertCanAnswer(id);

    // 2. 获取当前题目
    const questions = await this.getQuestionsForSession(session.questionSetId);
    const currentQ = questions[session.currentIndex];
    if (!currentQ) {
      throw new BadRequestException("当前没有可答的题目，请刷新页面后重试");
    }
    if (currentQ.type === "code_submission") {
      throw new BadRequestException("C++ 代码题请通过代码提交接口作答");
    }

    // 3. 提交并评价
    const result = await this.evaluateService.submitAndEvaluate(
      id,
      currentQ.id,
      user.userId,
      body.content,
    );

    return result;
  }

  /** C++ 代码题：提交代码并同步运行评阅引擎。 */
  @Post("sessions/:id/code-answers")
  async submitCodeAnswer(
    @CurrentUser() user: CU,
    @Param("id") id: string,
    @Body() body: SubmitCodeBody,
  ) {
    const session = await this.sessionService.assertOwnership(id, user.userId);
    await this.sessionService.assertCanAnswer(id);
    const questions = await this.getQuestionsForSession(session.questionSetId);
    const currentQ = questions[session.currentIndex];
    if (!currentQ) {
      throw new BadRequestException("当前没有可答的题目，请刷新页面后重试");
    }
    if (currentQ.type !== "code_submission") {
      throw new BadRequestException("当前题目不是 C++ 代码题");
    }
    return this.evaluateService.submitCodeAndEvaluate(id, currentQ.id, user.userId, body.content);
  }

  /** 继续下一题（必须由后端状态机确认推进） */
  @Post("sessions/:id/advance")
  async advance(@CurrentUser() user: CU, @Param("id") id: string) {
    await this.sessionService.assertOwnership(id, user.userId);
    const updated = await this.sessionService.advance(id);
    return { currentIndex: updated.currentIndex };
  }

  @Post("sessions/:id/navigate")
  async navigate(@CurrentUser() user: CU, @Param("id") id: string, @Body() body: NavigateBody) {
    await this.sessionService.assertOwnership(id, user.userId);
    const updated = await this.sessionService.navigate(id, body.index);
    return { currentIndex: updated.currentIndex };
  }

  /** 汇总已完成题目的实时评分。 */
  @Post("sessions/:id/finalize")
  async finalize(@CurrentUser() user: CU, @Param("id") id: string) {
    await this.sessionService.assertOwnership(id, user.userId);
    await this.sessionService.assertAllAnswered(id);
    const result = await this.finalizeService.finalize(id);
    return result;
  }

  // ---- helper ----
  private async getQuestionsForSession(questionSetId: string) {
    const qs = await this.prisma.questionSet.findUnique({
      where: { id: questionSetId },
      include: { questions: { orderBy: { order: "asc" } } },
    });
    return qs?.questions ?? [];
  }
}
