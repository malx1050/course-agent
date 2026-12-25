import { Test, TestingModule } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { execSync } from "child_process";
import * as path from "path";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";
import { hashPassword } from "../src/auth/password";

const BACKEND_ROOT = path.resolve(__dirname, "..");
const TEST_DB_PATH = path.join(BACKEND_ROOT, "prisma", "test-e2e.db");
const TEST_DB_URL = process.env.DATABASE_URL!;

const REFERENCE = `#include <bits/stdc++.h>
using namespace std;
int main(){ int n; if(!(cin>>n)) return 0; cout<<n; return 0; }`;

describe("Contest API (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let httpServer: any;
  let teacherToken: string;
  let studentToken: string;
  let otherStudentToken: string;
  let problemId: string;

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
    await prisma.annotation.deleteMany();
    await prisma.submission.deleteMany();
    await prisma.contestant.deleteMany();
    await prisma.contestStat.deleteMany();
    await prisma.contestProblem.deleteMany();
    await prisma.contest.deleteMany();
    await prisma.answer.deleteMany();
    await prisma.session.deleteMany();
    await prisma.question.deleteMany();
    await prisma.questionSet.deleteMany();
    await prisma.user.deleteMany();

    const teacher = await prisma.user.create({
      data: { role: "teacher", name: "张老师", username: "contest_teacher", passwordHash: hashPassword("Test@123") },
    });
    await prisma.user.create({
      data: { role: "student", name: "学生甲", username: "contest_student", passwordHash: hashPassword("Test@123"), createdById: teacher.id },
    });
    await prisma.user.create({
      data: { role: "student", name: "学生乙", username: "contest_student2", passwordHash: hashPassword("Test@123"), createdById: teacher.id },
    });
    const contest = await prisma.contest.create({
      data: { title: "测试竞赛", source: "test" },
    });
    const problem = await prisma.contestProblem.create({
      data: {
        contestId: contest.id,
        label: "T1",
        title: "测试题",
        statement: "读入 n，输出 n。",
        referenceCode: REFERENCE,
        order: 1,
      },
    });
    problemId = problem.id;

    const login = async (username: string) => {
      const res = await request(httpServer).post("/api/auth/login").send({ username, password: "Test@123" });
      return res.body.token as string;
    };
    teacherToken = await login("contest_teacher");
    studentToken = await login("contest_student");
    otherStudentToken = await login("contest_student2");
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

  it("未登录访问题目列表 → 401", async () => {
    const res = await request(httpServer).get("/api/contest/problems");
    expect(res.status).toBe(401);
  });

  it("学生看到题目列表与题面，但看不到参考解", async () => {
    const list = await request(httpServer).get("/api/contest/problems").set(auth(studentToken));
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].label).toBe("T1");

    const detail = await request(httpServer).get(`/api/contest/problems/${problemId}`).set(auth(studentToken));
    expect(detail.status).toBe(200);
    expect(detail.body.referenceCode).toBeUndefined();
    expect(detail.body.statement).toContain("读入 n");
  });

  it("教师题目详情含参考解", async () => {
    const detail = await request(httpServer).get(`/api/contest/problems/${problemId}`).set(auth(teacherToken));
    expect(detail.status).toBe(200);
    expect(detail.body.referenceCode).toBe(REFERENCE);
  });

  it("学生提交编译失败代码 → syntax 缺陷，不返回其它类型", async () => {
    const res = await request(httpServer)
      .post(`/api/contest/problems/${problemId}/review`)
      .set(auth(studentToken))
      .send({ code: "int main(){ int x = ; return 0; }" });
    expect(res.status).toBe(201);
    expect(res.body.compileOk).toBe(false);
    expect(res.body.defects.map((d: { type: string }) => d.type)).toEqual(["syntax"]);
    expect(res.body.attemptCount).toBe(1);
    expect(res.body.recommendedLevel).toBe(1);
  });

  it("学生提交可编译代码 → 证据、三级提示与分级策略", async () => {
    const code = `#include <bits/stdc++.h>
using namespace std;
int main(){ int unused = 0; int n; if(!(cin>>n)) return 0; cout<<n; return 0; }`;
    const res = await request(httpServer)
      .post(`/api/contest/problems/${problemId}/review`)
      .set(auth(studentToken))
      .send({ code });
    expect(res.status).toBe(201);
    expect(res.body.compileOk).toBe(true);
    expect(res.body.attemptCount).toBe(2);
    // 第 2 次提交：至少给出方向层
    expect(res.body.recommendedLevel).toBeGreaterThanOrEqual(2);
    expect(res.body.feedback.summary).toBeTruthy();
    expect(res.body.feedback.items.length).toBeGreaterThan(0);
    for (const item of res.body.feedback.items) {
      // 学生端只返回推荐层级以内的提示
      expect(item.hints.length).toBeLessThanOrEqual(res.body.recommendedLevel);
      const labels = item.hints.map((h: { label: string }) => h.label);
      expect(labels).toEqual(["现象", "方向", "思路线索"].slice(0, item.hints.length));
    }
    const mine = await request(httpServer).get("/api/contest/my-submissions").set(auth(studentToken));
    expect(mine.status).toBe(200);
    expect(mine.body.length).toBe(2);
  });

  it("权限：教师看板/历史答卷仅教师；提交记录仅本人或教师", async () => {
    expect((await request(httpServer).get("/api/contest/teacher/overview").set(auth(studentToken))).status).toBe(403);
    expect((await request(httpServer).get(`/api/contest/problems/${problemId}/imported-submissions`).set(auth(studentToken))).status).toBe(403);
    const overview = await request(httpServer).get("/api/contest/teacher/overview").set(auth(teacherToken));
    expect(overview.status).toBe(200);
    expect(overview.body.totals.codeSubmissions).toBe(2);
    const imported = await request(httpServer).get(`/api/contest/problems/${problemId}/imported-submissions`).set(auth(teacherToken));
    expect(imported.status).toBe(200);
    expect(imported.body).toHaveLength(0);

    const mine = await request(httpServer).get("/api/contest/my-submissions").set(auth(studentToken));
    const submissionId = mine.body[0].id;
    const own = await request(httpServer).get(`/api/contest/submissions/${submissionId}`).set(auth(studentToken));
    expect(own.status).toBe(200);
    const teacherView = await request(httpServer).get(`/api/contest/submissions/${submissionId}`).set(auth(teacherToken));
    expect(teacherView.status).toBe(200);
    const studentHints = own.body.feedback.items[0]?.hints ?? [];
    const teacherHints = teacherView.body.feedback.items[0]?.hints ?? [];
    expect(studentHints.length).toBeLessThanOrEqual(own.body.recommendedLevel);
    expect(teacherHints.length).toBe(3);
    const other = await request(httpServer).get(`/api/contest/submissions/${submissionId}`).set(auth(otherStudentToken));
    expect(other.status).toBe(403);
  });
});
