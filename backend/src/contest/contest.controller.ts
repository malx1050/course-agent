import { Body, Controller, Get, Param, Post, UseGuards } from "@nestjs/common";
import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from "class-validator";
import { JwtAuthGuard, RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { CurrentUser, type CurrentUser as CU } from "../auth/decorators/current-user.decorator";
import { ContestService } from "./contest.service";

class ReviewCodeBody {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200000)
  code!: string;

  @IsOptional()
  @IsIn(["GXX"])
  compiler?: string;
}

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller("contest")
export class ContestController {
  constructor(private readonly contest: ContestService) {}

  @Get("problems")
  listProblems() {
    return this.contest.listProblems();
  }

  @Get("problems/:id/imported-submissions")
  @Roles("teacher")
  listImportedSubmissions(@Param("id") id: string) {
    return this.contest.listImportedSubmissions(id);
  }

  @Get("problems/:id")
  getProblem(@CurrentUser() actor: CU, @Param("id") id: string) {
    return this.contest.getProblem(actor, id);
  }

  @Post("problems/:id/review")
  review(@CurrentUser() actor: CU, @Param("id") id: string, @Body() body: ReviewCodeBody) {
    return this.contest.review(actor, id, body.code, body.compiler ?? "GXX");
  }

  @Get("my-submissions")
  mySubmissions(@CurrentUser() actor: CU) {
    return this.contest.mySubmissions(actor);
  }

  @Get("submissions/:id")
  getSubmission(@CurrentUser() actor: CU, @Param("id") id: string) {
    return this.contest.getSubmission(actor, id);
  }

  @Get("teacher/overview")
  @Roles("teacher")
  overview() {
    return this.contest.teacherOverview();
  }
}
