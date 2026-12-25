import { Test, TestingModule } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { execSync } from "child_process";
import * as path from "path";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { LLMClient } from "../src/llm/llm.client";
import { PrismaService } from "../src/prisma/prisma.service";
import { hashPassword } from "../src/auth/password";

const BACKEND_ROOT = path.resolve(__dirname, "..");
const TEST_DB_PATH = path.join(BACKEND_ROOT, "prisma", "test-e2e.db");
const TEST_DB_URL = process.env.DATABASE_URL!; // set by test/setup.ts

describe("Session state machine (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let httpServer: any;

  // 测试夹具 id
  let teacherId: string;
  let studentAId: string;
  let studentBId: string;
  let questionSetId: string;
  let questionIds: string[];

  let tokenA: string;
  let tokenB: string;
  let teacherToken: string;
  let evaluateMock: jest.Mock;

  // ------------------------------------------------------------------
  // setup
  // ------------------------------------------------------------------

  beforeAll(async () => {
    // 1. 同步 schema 到测试库
    execSync(
      `npx prisma db push --skip-generate --accept-data-loss`,
      {
        cwd: BACKEND_ROOT,
        env: { ...process.env, DATABASE_URL: TEST_DB_URL },
        stdio: "pipe",
      },
    );

    // 2. 构建测试模块，mock LLMClient
    evaluateMock = jest.fn(async () => ({
      verdict: "correct",
      feedback: "回答正确，逻辑清晰。",
      followUpQuestion: "",
      score: 10,
      isComplete: true,
    }));
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(LLMClient)
      .useValue({
        evaluate: evaluateMock,
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api");
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
    httpServer = app.getHttpServer();

    prisma = app.get(PrismaService);

    // 3. 清空并播种数据
    await prisma.answer.deleteMany();
    await prisma.session.deleteMany();
    await prisma.question.deleteMany();
    await prisma.questionSet.deleteMany();
    await prisma.user.deleteMany();

    const teacher = await prisma.user.create({
      data: { role: "teacher", name: "测试教师", username: "teacher_test", passwordHash: hashPassword("Test@123") },
    });
    const studentA = await prisma.user.create({
      data: { role: "student", name: "学生A", username: "studentA_test", passwordHash: hashPassword("Test@123"), createdById: teacher.id },
    });
    const studentB = await prisma.user.create({
      data: { role: "student", name: "学生B", username: "studentB_test", passwordHash: hashPassword("Test@123"), createdById: teacher.id },
    });
    teacherId = teacher.id;
    studentAId = studentA.id;
    studentBId = studentB.id;

    const qs = await prisma.questionSet.create({
      data: { title: "测试题集", status: "published" },
    });
    questionSetId = qs.id;

    const q1 = await prisma.question.create({
      data: { questionSetId, order: 1, body: "题目1", referenceAnswer: "答案1", scoringPoints: "要点1", type: "short_answer", maxScore: 10 },
    });
    const q2 = await prisma.question.create({
      data: { questionSetId, order: 2, body: "题目2", referenceAnswer: "答案2", scoringPoints: "要点2", type: "short_answer", maxScore: 10 },
    });
    const q3 = await prisma.question.create({
      data: { questionSetId, order: 3, body: "题目3", referenceAnswer: "答案3", scoringPoints: "要点3", type: "short_answer", maxScore: 10 },
    });
    questionIds = [q1.id, q2.id, q3.id];

    // 4. 登录获取 token
    const loginA = await request(httpServer).post("/api/auth/login").send({ username: "studentA_test", password: "Test@123" });
    if (loginA.status !== 201) throw new Error(`studentA login failed: ${loginA.status} ${JSON.stringify(loginA.body)}`);
    tokenA = loginA.body.token;
    const loginB = await request(httpServer).post("/api/auth/login").send({ username: "studentB_test", password: "Test@123" });
    if (loginB.status !== 201) throw new Error(`studentB login failed: ${loginB.status} ${JSON.stringify(loginB.body)}`);
    tokenB = loginB.body.token;
    const loginT = await request(httpServer).post("/api/auth/login").send({ username: "teacher_test", password: "Test@123" });
    if (loginT.status !== 201) throw new Error(`teacher login failed: ${loginT.status} ${JSON.stringify(loginT.body)}`);
    teacherToken = loginT.body.token;
  }, 60000);

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
    // 清理测试数据库文件
    try {
      const fs = await import("fs");
      fs.unlinkSync(TEST_DB_PATH);
    } catch { /* ignore */ }
  });

  // ------------------------------------------------------------------
  // helpers
  // ------------------------------------------------------------------

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  /** 评价是异步后台任务，轮询会话直到该题最新回答完成。 */
  async function waitForLatestAnswer(sessionId: string, questionId: string, token: string) {
    for (let i = 0; i < 100; i += 1) {
      const res = await request(httpServer)
        .get(`/api/student/sessions/${sessionId}`)
        .set(auth(token));
      const question = res.body?.questions?.find((item: { id: string }) => item.id === questionId);
      const answers = question?.answers ?? [];
      const latest = answers[answers.length - 1];
      if (latest && latest.evaluationStatus !== "processing") return latest;
      await sleep(50);
    }
    throw new Error("等待评价超时");
  }

  // ------------------------------------------------------------------
  // tests
  // ------------------------------------------------------------------

  it("S-A-04: 未带 JWT 访问受保护端点 → 401", async () => {
    const res = await request(httpServer).get("/api/student/sessions/fake-id");
    expect(res.status).toBe(401);
  });

  it("教师为学生A创建会话", async () => {
    const res = await request(httpServer)
      .post("/api/teacher/sessions")
      .set(auth(teacherToken))
      .send({ studentIds: [studentAId], questionSetId });
    expect(res.status).toBe(201);
    expect(res.body.sessions).toHaveLength(1);
    expect(res.body.sessions[0].status).toBe("in_progress");
  });

  it("S-T-03: 重复创建会话（未 finalized）→ 幂等复用同一 session", async () => {
    const first = await request(httpServer)
      .post("/api/teacher/sessions")
      .set(auth(teacherToken))
      .send({ studentIds: [studentAId], questionSetId });
    const firstId = first.body.sessions[0].id;

    const second = await request(httpServer)
      .post("/api/teacher/sessions")
      .set(auth(teacherToken))
      .send({ studentIds: [studentAId], questionSetId });
    expect(second.body.sessions[0].id).toBe(firstId);
  });

  it("学生A获取会话，未答题时没有伪造的实时得分", async () => {
    const sessions = await prisma.session.findMany({ where: { studentId: studentAId } });
    const sessionId = sessions[0].id;

    const res = await request(httpServer)
      .get(`/api/student/sessions/${sessionId}`)
      .set(auth(tokenA));
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("in_progress");
    // 不应包含 finalScore / finalComment
    expect(res.body.finalScore).toBeUndefined();
    expect(res.body.finalComment).toBeUndefined();
    // 题目中不应有 referenceAnswer / scoringPoints / maxScore
    for (const q of res.body.questions) {
      expect(q.referenceAnswer).toBeUndefined();
      expect(q.scoringPoints).toBeUndefined();
      expect(q.maxScore).toBe(10);
    }
  });

  it("S-A-01: 学生B访问学生A的 session → 403", async () => {
    const sessions = await prisma.session.findMany({ where: { studentId: studentAId } });
    const sessionId = sessions[0].id;

    const res = await request(httpServer)
      .get(`/api/student/sessions/${sessionId}`)
      .set(auth(tokenB));
    expect(res.status).toBe(403);
  });

  it("未提交当前题目时不能直接推进", async () => {
    const sessions = await prisma.session.findMany({ where: { studentId: studentAId } });
    const sessionId = sessions[0].id;

    const res = await request(httpServer)
      .post(`/api/student/sessions/${sessionId}/advance`)
      .set(auth(tokenA));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/先提交当前题目/);
  });

  it("学生A提交回答获得实时分数，追问未完成时后端禁止推进", async () => {
    const sessions = await prisma.session.findMany({ where: { studentId: studentAId } });
    const sessionId = sessions[0].id;

    evaluateMock.mockResolvedValueOnce({
      verdict: "partial",
      feedback: "已说明部分过程，还需要补充关键目的。",
      followUpQuestion: "这一步如何确认双方的通信能力？",
      score: 4,
      isComplete: false,
    });
    const res = await request(httpServer)
      .post(`/api/student/sessions/${sessionId}/answers`)
      .set(auth(tokenA))
      .send({ content: "我的回答1" });
    expect(res.status).toBe(201);
    expect(res.body.evaluationStatus).toBe("processing");
    const evaluated = await waitForLatestAnswer(sessionId, questionIds[0], tokenA);
    expect(evaluated.score).toBe(4);
    expect(evaluated.maxScore).toBe(10);
    expect(evaluated.isComplete).toBe(false);
    expect(evaluated.followUpQuestion).toContain("通信能力");

    const advance = await request(httpServer)
      .post(`/api/student/sessions/${sessionId}/advance`)
      .set(auth(tokenA));
    expect(advance.status).toBe(400);
    expect(advance.body.message).toMatch(/AI 的追问/);

    const followUp = await request(httpServer)
      .post(`/api/student/sessions/${sessionId}/answers`)
      .set(auth(tokenA))
      .send({ content: "通过双方确认收发能力和初始序列号。" });
    expect(followUp.status).toBe(201);
    const evaluatedFollowUp = await waitForLatestAnswer(sessionId, questionIds[0], tokenA);
    expect(evaluatedFollowUp.isComplete).toBe(true);
    expect(evaluatedFollowUp.followUpQuestion).toBe("");
  });

  it("学生A推进到第2题 → 提交第2题 → 推进到第3题 → 提交第3题", async () => {
    const sessions = await prisma.session.findMany({ where: { studentId: studentAId } });
    const sessionId = sessions[0].id;

    // advance → q2
    let r = await request(httpServer).post(`/api/student/sessions/${sessionId}/advance`).set(auth(tokenA));
    expect(r.status).toBe(201);
    expect(r.body.currentIndex).toBe(1);

    r = await request(httpServer).post(`/api/student/sessions/${sessionId}/answers`).set(auth(tokenA)).send({ content: "回答2" });
    expect(r.status).toBe(201);
    await waitForLatestAnswer(sessionId, questionIds[1], tokenA);

    // advance → q3
    r = await request(httpServer).post(`/api/student/sessions/${sessionId}/advance`).set(auth(tokenA));
    expect(r.body.currentIndex).toBe(2);

    r = await request(httpServer).post(`/api/student/sessions/${sessionId}/answers`).set(auth(tokenA)).send({ content: "回答3" });
    expect(r.status).toBe(201);
    await waitForLatestAnswer(sessionId, questionIds[2], tokenA);
  });

  it("S-T-01: 新会话未答完时 finalize → 400", async () => {
    // 为学生B创建一个新会话，不回答直接 finalize
    await request(httpServer)
      .post("/api/teacher/sessions")
      .set(auth(teacherToken))
      .send({ studentIds: [studentBId], questionSetId });
    const sessions = await prisma.session.findMany({ where: { studentId: studentBId } });
    const sessionId = sessions[0].id;

    const res = await request(httpServer)
      .post(`/api/student/sessions/${sessionId}/finalize`)
      .set(auth(tokenB));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/未作答/);
  });

  it("学生A全部答完后 finalize → 获得总分，状态变为 finalized", async () => {
    const sessions = await prisma.session.findMany({ where: { studentId: studentAId } });
    const sessionId = sessions[0].id;

    const res = await request(httpServer)
      .post(`/api/student/sessions/${sessionId}/finalize`)
      .set(auth(tokenA));
    expect(res.status).toBe(201);
    expect(res.body.finalScore).toBe(30); // 3 题 × 10 分
    expect(res.body.scores).toHaveLength(3);
    // 验证数据库中状态已变为 finalized
    const updated = await prisma.session.findUnique({ where: { id: sessionId } });
    expect(updated?.status).toBe("finalized");
  });

  it("S-FN-01a: finalized 后 POST answers → 409", async () => {
    const sessions = await prisma.session.findMany({ where: { studentId: studentAId, status: "finalized" } });
    const sessionId = sessions[0].id;

    const res = await request(httpServer)
      .post(`/api/student/sessions/${sessionId}/answers`)
      .set(auth(tokenA))
      .send({ content: "再答一次" });
    expect(res.status).toBe(409);
  });

  it("S-FN-01b: finalized 后 POST advance → 409", async () => {
    const sessions = await prisma.session.findMany({ where: { studentId: studentAId, status: "finalized" } });
    const sessionId = sessions[0].id;

    const res = await request(httpServer)
      .post(`/api/student/sessions/${sessionId}/advance`)
      .set(auth(tokenA));
    expect(res.status).toBe(409);
  });

  it("finalized 后 GET session 包含 finalScore", async () => {
    const sessions = await prisma.session.findMany({ where: { studentId: studentAId, status: "finalized" } });
    const sessionId = sessions[0].id;

    const res = await request(httpServer)
      .get(`/api/student/sessions/${sessionId}`)
      .set(auth(tokenA));
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("finalized");
    expect(res.body.finalScore).toBe(30);
    expect(res.body.scores).toHaveLength(3);
  });

  it("教师查看学生A会话成绩", async () => {
    const sessions = await prisma.session.findMany({ where: { studentId: studentAId, status: "finalized" } });
    const sessionId = sessions[0].id;

    const res = await request(httpServer)
      .get(`/api/teacher/sessions/${sessionId}/results`)
      .set(auth(teacherToken));
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("finalized");
    expect(res.body.finalScore).toBe(30);
    expect(res.body.scores).toHaveLength(3);
  });
});
