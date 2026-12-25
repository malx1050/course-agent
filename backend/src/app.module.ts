import "./config/env";
import { Module } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { PrismaModule } from "./prisma/prisma.module";
import { AuthModule } from "./auth/auth.module";
import { QuestionsModule } from "./questions/questions.module";
import { SessionsModule } from "./sessions/sessions.module";
import { ContestModule } from "./contest/contest.module";
import { LLMModule } from "./llm/llm.module";
import { HealthController } from "./health.controller";
import { HttpExceptionFilter } from "./common/http-exception.filter";

@Module({
  imports: [PrismaModule, AuthModule, LLMModule, QuestionsModule, SessionsModule, ContestModule],
  controllers: [HealthController],
  providers: [
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
  ],
})
export class AppModule {}
