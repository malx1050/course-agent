import { BadRequestException, Body, Controller, Get, NotFoundException, Post, Param, UseGuards, Res } from "@nestjs/common";
import { Response } from "express";
import { IsString, IsNotEmpty, IsArray, ArrayMinSize, ArrayMaxSize } from "class-validator";
import { JwtAuthGuard, RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { PrismaService } from "../prisma/prisma.service";
import { parseFinalScores, SessionService } from "./session.service";

class CreateSessionBody {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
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

  @Get("question-sets/:id/sessions")
  async listSessions(@Param("id") questionSetId: string) {
    const sessions = await this.prisma.session.findMany({
      where: { questionSetId },
      include: {
        student: { select: { id: true, name: true, username: true } },
        questionSet: { select: { title: true, _count: { select: { questions: true } } } },
      },
      orderBy: { createdAt: "desc" },
    });
    return sessions.map((session) => ({
      id: session.id,
      student: session.student,
      questionSetTitle: session.questionSet.title,
      status: session.status,
      currentIndex: session.currentIndex,
      questionCount: session.questionSet._count.questions,
      createdAt: session.createdAt.toISOString(),
      ...(session.status === "finalized" ? { finalScore: session.finalScore } : {}),
    }));
  }

  /** 为一组学生创建会话（幂等：已有 in_progress 则复用） */
  @Post("sessions")
  async createSessions(@Body() body: CreateSessionBody) {
    const results: Awaited<ReturnType<SessionService["createSession"]>>[] = [];
    const identifiers = [...new Set(body.studentIds.map((id) => id.trim()).filter(Boolean))];
    const studentIds = new Set<string>();
    for (const identifier of identifiers) {
      // The UI accepts usernames for convenience, while API clients may send
      // stable user ids. Resolve both forms before creating the session.
      const student = await this.prisma.user.findFirst({
        where: {
          role: "student",
          OR: [{ id: identifier }, { username: identifier }],
        },
        select: { id: true },
      });
      if (!student) throw new BadRequestException(`学生不存在：${identifier}`);
      if (studentIds.has(student.id)) continue;
      studentIds.add(student.id);
    }
    if (studentIds.size === 0) throw new BadRequestException("请选择至少一名学生");
    for (const studentId of studentIds) {
      const s = await this.sessionService.createSession(studentId, body.questionSetId);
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
        questionSet: { include: { questions: { orderBy: { order: "asc" } } } },
        answers: { where: { isBest: true } },
      },
    });
    if (!session) throw new NotFoundException("会话不存在");
    const finalScores = parseFinalScores(session.finalScores);
    return {
      sessionId: session.id,
      student: { id: session.student.id, name: session.student.name },
      status: session.status,
      finalScore: session.finalScore,
      finalComment: session.finalComment,
      finalizedAt: session.finalizedAt,
      scores: session.questionSet.questions.map((q) => {
        const best = session.answers.find((a) => a.questionId === q.id);
        const result = finalScores.find((item) => item.questionId === q.id);
        return {
          questionId: q.id,
          order: q.order,
          body: q.body,
          verdict: best?.verdict ?? null,
          feedback: best?.feedback ?? null,
          maxScore: q.maxScore,
          score: result?.score ?? null,
          comment: result?.comment ?? null,
        };
      }),
    };
  }

  /** 导出 CSV（所有学生的 finalized 会话） */
  @Get("question-sets/:id/export")
  async exportCsv(@Param("id") qsId: string, @Res() res: Response) {
    const questionSet = await this.prisma.questionSet.findUnique({ where: { id: qsId } });
    if (!questionSet) throw new NotFoundException("题集不存在");

    const sessions = await this.prisma.session.findMany({
      where: { questionSetId: qsId, status: "finalized" },
      include: { student: true },
      orderBy: { finalizedAt: "asc" },
    });

    const rows = ["学生,状态,最终得分,完成时间"];
    for (const s of sessions) {
      rows.push(
        [s.student.name, s.status, s.finalScore ?? "", s.finalizedAt?.toISOString() ?? ""]
          .map(csvCell)
          .join(","),
      );
    }
    const csv = rows.join("\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="results-${qsId}.csv"`);
    res.send("\ufeff" + csv); // BOM for Excel Chinese compatibility
  }
}

function csvCell(value: string | number) {
  const text = String(value);
  // Quote commas/newlines and neutralize spreadsheet formulas beginning with
  // =, +, -, or @ when the exported file is opened in Excel.
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
