import { Module } from "@nestjs/common";
import { TeacherController } from "./teacher.controller";
import { LLMModule } from "../llm/llm.module";

@Module({
  imports: [LLMModule],
  controllers: [TeacherController],
})
export class QuestionsModule {}
