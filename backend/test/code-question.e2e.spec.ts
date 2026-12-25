import { Test, TestingModule } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { execSync } from "child_process";
import * as path from "path";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";
import { hashPassword } from "../src/auth/password";

const BACKEND_ROOT = path.resolve(__dirname, "..");
const TEST_DB_URL = process.env.DATABASE_URL!;
const TEST_DB_PATH = path.join(BACKEND_ROOT, "prisma", "test-e2e.db");

describe("C++ code question (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let httpServer: any;
  let teacherToken: string;
  let studentToken: string;
  let questionSetId: string;
  let studentId: string;
  let contestProblemId: string;
  let sessionId: string;

  beforeAll(async () => {
    execSync("npx prisma db push --skip-generate --accept-data-loss", {
      cwd: BACKEND_ROOT,
      env: { ...process.env, DATABASE_URL: TEST_DB_URL },
      stdio: "pipe",
    });
    const moduleRef: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api");
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    await app.init();
    httpServer = app.getHttpServer();
    prisma = app.get(PrismaService);

    await prisma.codeSubmission.deleteMany();
    await prisma.answer.deleteMany();
    await prisma.session.deleteMany();
    await prisma.question.deleteMany();
    await prisma.questionSet.deleteMany();
    await prisma.annotation.deleteMany();
    await prisma.submission.deleteMany();
    await prisma.contestant.deleteMany();
    await prisma.contestStat.deleteMany();
    await prisma.contestProblem.deleteMany();
    await prisma.contest.deleteMany();
    await prisma.user.deleteMany();

    const teacher = await prisma.user.create({
      data: { role: "teacher", name: "代码题教师", username: "code_teacher", passwordHash: hashPassword("Test@123") },
    });
    const student = await prisma.user.create({
      data: { role: "student", name: "代码题学生", username: "code_student", passwordHash: hashPassword("Test@123"), createdById: teacher.id },
    });
    studentId = student.id;
    const contest = await prisma.contest.create({ data: { title: "代码题测试竞赛", source: "test" } });
    const problem = await prisma.contestProblem.create({
      data: {
        contestId: contest.id,
        label: "C1",
        title: "输出零",
        statement: "输出一个整数 0。",
        referenceCode: "int main(){return 0;}",
        order: 1,
      },
    });
    contestProblemId = problem.id;
    const qs = await prisma.questionSet.create({
      data: { title: "C++ 代码题集", status: "draft", openAt: new Date(Date.now() - 3600_000), closeAt: new Date(Date.now() + 3600_000) },
    });
    questionSetId = qs.id;

    const login = async (username: string) => {
      const res = await request(httpServer).post("/api/auth/login").send({ username, password: "Test@123" });
      return res.body.token as string;
    };
    teacherToken = await login("code_teacher");
    studentToken = await login("code_student");
  }, 60000);

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
    try {
      const fs = await import("fs");
      fs.unlinkSync(TEST_DB_PATH);
    } catch {
      /* ignore */
    }
  });

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  it("教师把 C++ 代码题加入题集并发布", async () => {
    const created = await request(httpServer)
      .post("/api/teacher/questions")
      .set(auth(teacherToken))
      .send({
        questionSetId,
        order: 1,
        body: "输出一个整数 0。",
        referenceAnswer: "int main(){return 0;}",
        type: "code_submission",
        maxScore: 10,
        codeProblemId: contestProblemId,
      });
    expect(created.status).toBe(201);
    expect(created.body.type).toBe("code_submission");
    expect(created.body.codeProblemId).toBe(contestProblemId);

    const set = await prisma.questionSet.findUnique({ where: { id: questionSetId }, include: { questions: true } });
    expect(set?.questions).toHaveLength(1);
    // 直接发布，避免开放时间校验干扰
    await prisma.questionSet.update({ where: { id: questionSetId }, data: { status: "published" } });
  });

  it("分配会话后，学生提交 C++ 代码并得到引擎分析", async () => {
    const assign = await request(httpServer)
      .post("/api/teacher/sessions")
      .set(auth(teacherToken))
      .send({ studentIds: [studentId], questionSetId });
    expect(assign.status).toBe(201);
    sessionId = assign.body.sessions?.[0]?.id ?? assign.body[0]?.id;
    expect(sessionId).toBeTruthy();

    const code = `#include <bits/stdc++.h>
using namespace std;
int main(){ int n; if(!(cin>>n)) return 0; cout<<0; return 0; }`;
    const submitted = await request(httpServer)
      .post(`/api/student/sessions/${sessionId}/code-answers`)
      .set(auth(studentToken))
      .send({ content: code });
    expect(submitted.status).toBe(201);
    expect(submitted.body.evaluationStatus).toBe("completed");
    expect(submitted.body.isComplete).toBe(true);
    expect(submitted.body.score).toBeGreaterThanOrEqual(0);
    expect(submitted.body.maxScore).toBe(10);
    expect(submitted.body.reasoning).toContain("判题结果");
    expect(submitted.body.feedback).toContain("暂无运行测试数据");

    const view = await request(httpServer).get(`/api/student/sessions/${sessionId}`).set(auth(studentToken));
    expect(view.status).toBe(200);
    const answer = view.body.questions[0].answers[0];
    expect(answer.content).toContain("int main");
    expect(answer.evaluationStatus).toBe("completed");
    expect(answer.isComplete).toBe(true);
  });

  it("教师会话下拉列表与结果页可看到代码与分析", async () => {
    const list = await request(httpServer).get("/api/teacher/sessions").set(auth(teacherToken));
    expect(list.status).toBe(200);
    expect(list.body.some((s: { id: string }) => s.id === sessionId)).toBe(true);

    const results = await request(httpServer).get(`/api/teacher/sessions/${sessionId}/results`).set(auth(teacherToken));
    expect(results.status).toBe(200);
    const item = results.body.scores[0];
    expect(item.questionType).toBe("code_submission");
    expect(item.content).toContain("int main");
    expect(item.reasoning).toContain("判题结果");
  });
});
