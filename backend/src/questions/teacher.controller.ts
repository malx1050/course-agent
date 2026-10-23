import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from "@nestjs/common";
import { IsString, IsNotEmpty, IsNumber, IsOptional, Min } from "class-validator";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard, RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";

class CreateQuestionSetDto {
  @IsString()
  @IsNotEmpty()
  title!: string;
}

class CreateQuestionDto {
  @IsString()
  @IsNotEmpty()
  questionSetId!: string;

  @IsNumber()
  @Min(1)
  order!: number;

  @IsString()
  @IsNotEmpty()
  body!: string;

  @IsString()
  @IsNotEmpty()
  referenceAnswer!: string;

  @IsString()
  @IsNotEmpty()
  scoringPoints!: string;

  @IsString()
  @IsNotEmpty()
  type!: string;

  @IsNumber()
  @Min(0)
  maxScore!: number;
}

class UpdateQuestionDto {
  @IsOptional()
  @IsString()
  body?: string;

  @IsOptional()
  @IsString()
  referenceAnswer?: string;

  @IsOptional()
  @IsString()
  scoringPoints?: string;

  @IsOptional()
  @IsString()
  type?: string;

  @IsOptional()
  @IsNumber()
  maxScore?: number;

  @IsOptional()
  @IsNumber()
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
      data: { title: dto.title },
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
    return this.prisma.questionSet.findUnique({
      where: { id },
      include: { questions: { orderBy: { order: "asc" } } },
    });
  }

  @Delete("question-sets/:id")
  async deleteQuestionSet(@Param("id") id: string) {
    return this.prisma.questionSet.delete({ where: { id } });
  }

  // ---- 题目 ----

  @Post("questions")
  async createQuestion(@Body() dto: CreateQuestionDto) {
    return this.prisma.question.create({ data: dto });
  }

  @Put("questions/:id")
  async updateQuestion(@Param("id") id: string, @Body() dto: UpdateQuestionDto) {
    return this.prisma.question.update({ where: { id }, data: dto });
  }

  @Delete("questions/:id")
  async deleteQuestion(@Param("id") id: string) {
    return this.prisma.question.delete({ where: { id } });
  }
}
