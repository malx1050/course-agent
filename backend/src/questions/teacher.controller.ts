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
import { IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Matches, MaxLength, Min } from "class-validator";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard, RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";

class CreateQuestionSetDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  @Matches(/\S/)
  title!: string;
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
  @IsNotEmpty()
  @MaxLength(10000)
  @Matches(/\S/)
  scoringPoints!: string;

  @IsString()
  @IsIn(["short_answer", "command_analysis", "multiple_choice"])
  type!: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  maxScore!: number;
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
  @Matches(/\S/)
  scoringPoints?: string;

  @IsOptional()
  @IsString()
  @IsIn(["short_answer", "command_analysis", "multiple_choice"])
  type?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  maxScore?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  order?: number;
}

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("teacher")
@Controller("teacher")
export class TeacherController {
  constructor(private readonly prisma: PrismaService) {}

  // ---- 题集 ----

  @Post("question-sets")
  async createQuestionSet(@Body() dto: CreateQuestionSetDto) {
    return this.prisma.questionSet.create({
      data: { title: dto.title.trim() },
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
    return this.prisma.question.create({ data: dto });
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
    return this.prisma.question.update({ where: { id }, data: dto });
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
    const assigned = await this.prisma.session.count({ where: { questionSetId } });
    if (assigned > 0) throw new ConflictException("题集已分配，题目已锁定。请新建题集后修改。");
  }
}
