import { Body, Controller, Get, Post, Param, UseGuards, Res } from "@nestjs/common";
import { Response } from "express";
import { IsString, IsNotEmpty, IsArray, ArrayMinSize } from "class-validator";
import { JwtAuthGuard, RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { PrismaService } from "../prisma/prisma.service";
import { SessionService } from "./session.service";

class CreateSessionBody {
  @IsArray()
  @ArrayMinSize(1)
  studentIds!: string[];

  @IsString()
  @IsNotEmpty()
  questionSetId!: string;
}

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("teacher")
@Controller("teacher")
export class TeacherSessionController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessionService: SessionService,
  ) {}

  /** 为一组学生创建会话（幂等：已有 in_progress 则复用） */
  @Post("sessions")
  async createSessions(@Body() body: CreateSessionBody) {
    const results: Awaited<ReturnType<SessionService["createSession"]>>[] = [];
    for (const sid of body.studentIds) {
      const s = await this.sessionService.createSession(sid, body.questionSetId);
      results.push(s);
    }
    return { count: results.length, sessions: results };
  }

  /** 查看某会话成绩 */
  @Get("sessions/:id/results")
  async getSessionResult(@Param("id") id: string) {
    const session = await this.prisma.session.findUnique({
      where: { id },
      include: {
        student: true,
        questionSet: { include: { questions: true } },
        answers: { where: { isBest: true } },
      },
    });
    if (!session) return null;
    return {
      sessionId: session.id,
      student: { id: session.student.id, name: session.student.name },
      status: session.status,
      finalScore: session.finalScore,
      finalComment: session.finalComment,
      finalizedAt: session.finalizedAt,
      scores: session.questionSet.questions.map((q) => {
        const best = session.answers.find((a) => a.questionId === q.id);
        return {
          questionId: q.id,
          order: q.order,
          body: q.body,
          verdict: best?.verdict ?? null,
          feedback: best?.feedback ?? null,
          maxScore: q.maxScore,
        };
      }),
    };
  }

  /** 导出 CSV（所有学生的 finalized 会话） */
  @Get("question-sets/:id/export")
  async exportCsv(@Param("id") qsId: string, @Res() res: Response) {
    const sessions = await this.prisma.session.findMany({
      where: { questionSetId: qsId, status: "finalized" },
      include: { student: true, questionSet: { include: { questions: true } } },
    });

    const rows = ["学生,状态,最终得分,完成时间"];
    for (const s of sessions) {
      rows.push(
        `${s.student.name},${s.status},${s.finalScore ?? ""},${s.finalizedAt?.toISOString() ?? ""}`,
      );
    }
    const csv = rows.join("\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="results-${qsId}.csv"`);
    res.send("\ufeff" + csv); // BOM for Excel Chinese compatibility
  }
}
