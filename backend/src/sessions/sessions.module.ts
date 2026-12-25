import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { LLMModule } from "../llm/llm.module";
import { ContestModule } from "../contest/contest.module";
import { SessionService } from "./session.service";
import { EvaluateService } from "./evaluate.service";
import { FinalizeService } from "./finalize.service";
import { StudentController } from "./student.controller";
import { TeacherSessionController } from "./teacher-session.controller";

@Module({
  imports: [AuthModule, LLMModule, ContestModule],
  controllers: [StudentController, TeacherSessionController],
  providers: [SessionService, EvaluateService, FinalizeService],
  exports: [SessionService],
})
export class SessionsModule {}
