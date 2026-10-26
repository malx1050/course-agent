import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { IsString, IsNotEmpty, MaxLength, Matches } from "class-validator";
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

  /** 获取会话状态（未 finalized 时不含任何分数字段） */
  @Get("sessions/:id")
  async getSession(@CurrentUser() user: CU, @Param("id") id: string) {
    await this.sessionService.assertOwnership(id, user.userId);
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
    await this.sessionService.assertNotFinalized(id);

    // 2. 获取当前题目
    const questions = await this.getQuestionsForSession(session.questionSetId);
    const currentQ = questions[session.currentIndex];
    if (!currentQ) {
      throw new BadRequestException("当前没有可答的题目，请刷新页面后重试");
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

  /** 继续下一题（必须由后端状态机确认推进） */
  @Post("sessions/:id/advance")
  async advance(@CurrentUser() user: CU, @Param("id") id: string) {
    await this.sessionService.assertOwnership(id, user.userId);
    const updated = await this.sessionService.advance(id);
    return { currentIndex: updated.currentIndex };
  }

  /** 提交全部 → 触发最终评分 */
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
