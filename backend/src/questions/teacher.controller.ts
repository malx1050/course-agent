import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  UseGuards,
} from "@nestjs/common";
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsDateString, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Matches, MaxLength, Min } from "class-validator";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard, RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { CurrentUser, type CurrentUser as CU } from "../auth/decorators/current-user.decorator";
import { hashPassword } from "../auth/password";
import { LLMClient } from "../llm/llm.client";
import { normalizeRubric, parseRubric } from "../llm/rubric";

const QUESTION_TYPES = ["short_answer", "command_analysis", "single_choice", "multiple_choice", "true_false", "fill_blank", "code_analysis", "code_submission"] as const;

class CreateQuestionSetDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  @Matches(/\S/)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description = "";
}

class UpdateQuestionSetDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  @Matches(/\S/)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsDateString()
  openAt?: string | null;

  @IsOptional()
  @IsDateString()
  closeAt?: string | null;
}

class CreateQuestionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  questionSetId!: string;

  @IsInt()
  @Min(1)
  order!: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(20000)
  @Matches(/\S/)
  body!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(20000)
  @Matches(/\S/)
  referenceAnswer!: string;

  @IsString()
  @IsOptional()
  @MaxLength(10000)
  scoringPoints?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  options?: string;

  @IsString()
  @IsIn(QUESTION_TYPES)
  type!: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  maxScore!: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  codeProblemId?: string | null;
}

class UpdateQuestionDto {
  @IsOptional()
  @IsString()
  @MaxLength(20000)
  @Matches(/\S/)
  body?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  @Matches(/\S/)
  referenceAnswer?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  scoringPoints?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  options?: string;

  @IsOptional()
  @IsString()
  @IsIn(QUESTION_TYPES)
  type?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  maxScore?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  order?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  codeProblemId?: string | null;
}

class GenerateRubricDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(20000)
  body!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(20000)
  referenceAnswer!: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  maxScore!: number;

  @IsString()
  @IsIn(QUESTION_TYPES)
  type!: string;
}

class BulkCreateAccountsDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(200)
  users!: Array<{ username: string; name: string; role: string; password: string }>;
}

class BulkDeleteAccountsDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(200)
  ids!: string[];
}

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("teacher")
@Controller("teacher")
export class TeacherController {
  constructor(private readonly prisma: PrismaService, private readonly llm: LLMClient) {}

  @Get("accounts")
  async listAccounts(@CurrentUser() actor: CU) {
    return this.prisma.user.findMany({
      where: { createdById: actor.userId },
      select: { id: true, username: true, name: true, role: true, isActive: true, createdAt: true, _count: { select: { sessions: true } } },
      orderBy: [{ isActive: "desc" }, { role: "asc" }, { username: "asc" }],
    });
  }

  @Post("accounts/bulk")
  async bulkCreateAccounts(@CurrentUser() actor: CU, @Body() dto: BulkCreateAccountsDto) {
    const results: Array<{ username: string; ok: boolean; error?: string }> = [];
    for (const item of dto.users) {
      const username = typeof item?.username === "string" ? item.username.trim() : "";
      const name = typeof item?.name === "string" ? item.name.trim() : "";
      const role = item?.role;
      const password = item?.password;
      if (!/^[A-Za-z0-9_.-]{3,40}$/.test(username) || !name || name.length > 80
        || !["student", "teacher"].includes(role) || typeof password !== "string" || password.length < 6 || password.length > 128) {
        const error = !/^[A-Za-z0-9_.-]{3,40}$/.test(username)
          ? "用户名需为 3-40 位字母、数字、点、下划线或短横线"
          : !name || name.length > 80 ? "姓名不能为空且不能超过 80 个字符"
          : !["student", "teacher"].includes(role) ? "角色只能填写 student 或 teacher"
          : "初始密码需为 6-128 个字符";
        results.push({ username, ok: false, error });
        continue;
      }
      try {
        await this.prisma.user.create({ data: { username, name, role, createdById: actor.userId, passwordHash: hashPassword(password) } });
        results.push({ username, ok: true });
      } catch (error) {
        results.push({ username, ok: false, error: (error as { code?: string }).code === "P2002" ? "用户名已存在" : "创建失败" });
      }
    }
    return { results };
  }

  @Post("accounts/bulk-delete")
  async bulkDeleteAccounts(@CurrentUser() actor: CU, @Body() dto: BulkDeleteAccountsDto) {
    const results: Array<{ id: string; ok: boolean; action?: "deleted" | "deactivated"; error?: string }> = [];
    for (const id of [...new Set(dto.ids)]) {
      if (id === actor.userId) {
        results.push({ id, ok: false, error: "不能删除当前登录账号" });
        continue;
      }
      const account = await this.prisma.user.findFirst({ where: { id, createdById: actor.userId }, include: { _count: { select: { sessions: true, createdUsers: true } } } });
      if (!account) {
        results.push({ id, ok: false, error: "账号不存在或不属于当前教师" });
        continue;
      }
      if (account._count.sessions > 0 || account._count.createdUsers > 0) {
        await this.prisma.user.update({ where: { id }, data: { isActive: false } });
        results.push({ id, ok: true, action: "deactivated" });
      } else {
        await this.prisma.user.delete({ where: { id } });
        results.push({ id, ok: true, action: "deleted" });
      }
    }
    return { results };
  }

  @Post("questions/decompose-rubric")
  async decomposeRubric(@Body() dto: GenerateRubricDto) {
    const rubric = await this.llm.generateRubric({ question: dto.body, referenceAnswer: dto.referenceAnswer, maxScore: dto.maxScore, type: dto.type });
    return { criteria: normalizeRubric(rubric, dto.maxScore) };
  }

  // ---- 题集 ----

  @Post("question-sets")
  async createQuestionSet(@Body() dto: CreateQuestionSetDto) {
    return this.prisma.questionSet.create({
      data: { title: dto.title.trim(), description: dto.description?.trim() ?? "" },
    });
  }

  @Get("question-sets")
  async listQuestionSets() {
    return this.prisma.questionSet.findMany({
      include: { _count: { select: { questions: true } } },
      orderBy: { createdAt: "desc" },
    });
  }

  @Get("question-sets/:id")
  async getQuestionSet(@Param("id") id: string) {
    const questionSet = await this.prisma.questionSet.findUnique({
      where: { id },
      include: { questions: { orderBy: { order: "asc" } } },
    });
    if (!questionSet) throw new NotFoundException("题集不存在");
    return questionSet;
  }

  @Put("question-sets/:id")
  async updateQuestionSet(@Param("id") id: string, @Body() dto: UpdateQuestionSetDto) {
    const current = await this.prisma.questionSet.findUnique({ where: { id } });
    if (!current) throw new NotFoundException("题集不存在");
    if (current.status === "archived") throw new ConflictException("归档题集不能修改");
    const openAt = dto.openAt === undefined ? current.openAt : dto.openAt ? new Date(dto.openAt) : null;
    const closeAt = dto.closeAt === undefined ? current.closeAt : dto.closeAt ? new Date(dto.closeAt) : null;
    if (openAt && closeAt && openAt >= closeAt) {
      throw new BadRequestException("截止时间必须晚于开放时间");
    }
    return this.prisma.questionSet.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description.trim() } : {}),
        ...(dto.openAt !== undefined ? { openAt } : {}),
        ...(dto.closeAt !== undefined ? { closeAt } : {}),
      },
    });
  }

  @Post("question-sets/:id/publish")
  async publishQuestionSet(@Param("id") id: string) {
    const set = await this.prisma.questionSet.findUnique({
      where: { id },
      include: { _count: { select: { questions: true } } },
    });
    if (!set) throw new NotFoundException("题集不存在");
    if (set.status === "archived") throw new ConflictException("归档题集不能发布");
    if (!set._count.questions) throw new BadRequestException("题集至少需要一道题才能发布");
    if (!set.openAt || !set.closeAt) throw new BadRequestException("发布前请设置开放和截止时间");
    if (set.openAt && set.closeAt && set.openAt >= set.closeAt) {
      throw new BadRequestException("截止时间必须晚于开放时间");
    }
    return this.prisma.questionSet.update({ where: { id }, data: { status: "published" } });
  }

  @Post("question-sets/:id/archive")
  async archiveQuestionSet(@Param("id") id: string) {
    const set = await this.prisma.questionSet.findUnique({ where: { id } });
    if (!set) throw new NotFoundException("题集不存在");
    return this.prisma.questionSet.update({ where: { id }, data: { status: "archived" } });
  }

  @Post("question-sets/:id/duplicate")
  async duplicateQuestionSet(@Param("id") id: string) {
    const set = await this.prisma.questionSet.findUnique({
      where: { id },
      include: { questions: { orderBy: { order: "asc" } } },
    });
    if (!set) throw new NotFoundException("题集不存在");
    return this.prisma.questionSet.create({
      data: {
        title: `${set.title}（副本）`,
        description: set.description,
        status: "draft",
        questions: {
          create: set.questions.map(({ id: _id, questionSetId: _setId, ...question }) => question),
        },
      },
      include: { questions: { orderBy: { order: "asc" } } },
    });
  }

  @Delete("question-sets/:id")
  async deleteQuestionSet(@Param("id") id: string) {
    const questionSet = await this.prisma.questionSet.findUnique({
      where: { id },
      include: { _count: { select: { sessions: true } } },
    });
    if (!questionSet) throw new NotFoundException("题集不存在");
    if (questionSet._count.sessions > 0) {
      throw new ConflictException("题集已有答题会话，不能删除");
    }
    return this.prisma.questionSet.delete({ where: { id } });
  }

  // ---- 题目 ----

  @Post("questions")
  async createQuestion(@Body() dto: CreateQuestionDto) {
    const questionSet = await this.prisma.questionSet.findUnique({ where: { id: dto.questionSetId } });
    if (!questionSet) throw new BadRequestException("题集不存在");
    await this.assertEditable(dto.questionSetId);
    const duplicate = await this.prisma.question.findFirst({
      where: { questionSetId: dto.questionSetId, order: dto.order },
    });
    if (duplicate) throw new ConflictException("题目序号已存在");
    const rubric = dto.scoringPoints?.trim()
      ? parseRubric(dto.scoringPoints, dto.maxScore)
      : parseRubric("", dto.maxScore);
    const options = this.normalizeOptions(dto.type, dto.options, dto.referenceAnswer);
    const codeProblemId = await this.resolveCodeProblemId(dto.type, dto.codeProblemId ?? null);
    return this.prisma.question.create({
      data: { ...dto, codeProblemId, scoringPoints: JSON.stringify(rubric), options: JSON.stringify(options) },
    });
  }

  @Put("questions/:id")
  async updateQuestion(@Param("id") id: string, @Body() dto: UpdateQuestionDto) {
    const question = await this.prisma.question.findUnique({ where: { id } });
    if (!question) throw new NotFoundException("题目不存在");
    await this.assertEditable(question.questionSetId);
    if (dto.order !== undefined && dto.order !== question.order) {
      const duplicate = await this.prisma.question.findFirst({
        where: { questionSetId: question.questionSetId, order: dto.order, id: { not: id } },
      });
      if (duplicate) throw new ConflictException("题目序号已存在");
    }
    const maxScore = dto.maxScore ?? question.maxScore;
    const scoringPoints = dto.scoringPoints !== undefined
      ? JSON.stringify(parseRubric(dto.scoringPoints, maxScore))
      : dto.maxScore !== undefined ? JSON.stringify(parseRubric(question.scoringPoints, maxScore)) : undefined;
    const type = dto.type ?? question.type;
    const referenceAnswer = dto.referenceAnswer ?? question.referenceAnswer;
    const options = dto.options !== undefined || type === "true_false"
      ? JSON.stringify(this.normalizeOptions(type, dto.options ?? question.options, referenceAnswer))
      : undefined;
    const codeProblemId = await this.resolveCodeProblemId(type, dto.codeProblemId !== undefined ? dto.codeProblemId : question.codeProblemId);
    return this.prisma.question.update({ where: { id }, data: { ...dto, codeProblemId, scoringPoints, options } });
  }

  @Delete("questions/:id")
  async deleteQuestion(@Param("id") id: string) {
    const question = await this.prisma.question.findUnique({
      where: { id },
      include: { _count: { select: { answers: true } } },
    });
    if (!question) throw new NotFoundException("题目不存在");
    await this.assertEditable(question.questionSetId);
    if (question._count.answers > 0) {
      throw new ConflictException("题目已有学生回答，不能删除");
    }
    return this.prisma.question.delete({ where: { id } });
  }

  private async assertEditable(questionSetId: string) {
    const set = await this.prisma.questionSet.findUnique({ where: { id: questionSetId } });
    if (set?.status !== "draft") throw new ConflictException("只有草稿题集可以修改题目");
    const assigned = await this.prisma.session.count({ where: { questionSetId } });
    if (assigned > 0) throw new ConflictException("题集已分配，题目已锁定。请新建题集后修改。");
  }

  private async resolveCodeProblemId(type: string, codeProblemId?: string | null) {
    if (type !== "code_submission") return null;
    const id = codeProblemId?.trim();
    if (!id) throw new BadRequestException("C++ 代码题需要选择题库题目");
    const problem = await this.prisma.contestProblem.findUnique({ where: { id }, select: { id: true } });
    if (!problem) throw new BadRequestException("关联的题库题目不存在");
    return id;
  }

  private normalizeOptions(type: string, raw: string | undefined, referenceAnswer: string) {
    if (type === "true_false") {
      const answer = /^(true|是|正确|对)$/i.test(referenceAnswer.trim());
      return [
        { id: "true", text: "正确", isCorrect: answer },
        { id: "false", text: "错误", isCorrect: !answer },
      ];
    }
    if (!["single_choice", "multiple_choice"].includes(type)) return [];
    let parsed: unknown;
    try { parsed = JSON.parse(raw ?? "[]"); } catch { throw new BadRequestException("选项数据格式无效"); }
    if (!Array.isArray(parsed) || parsed.length < 2 || parsed.length > 12
      || parsed.some((item) => !item || typeof item.id !== "string" || typeof item.text !== "string" || !item.text.trim() || typeof item.isCorrect !== "boolean")) {
      throw new BadRequestException("选择题至少需要两项完整选项，并标记正确答案");
    }
    const correctCount = parsed.filter((item) => item.isCorrect).length;
    if ((type === "single_choice" && correctCount !== 1) || (type === "multiple_choice" && correctCount < 1)) {
      throw new BadRequestException("请按题型标记正确选项");
    }
    return parsed.map((item, index) => ({ id: item.id || `option-${index + 1}`, text: item.text.trim(), isCorrect: item.isCorrect }));
  }
}
