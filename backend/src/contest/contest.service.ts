import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { analyzeSource } from "../engine/analyzer";
import { normalizeAnalysis } from "../engine/match";
import { cosineFeatureMaps, wlFeatureMap } from "../engine/similarity";
import { detectDefects, type PredictedDefect } from "../engine/defects";
import { compileCheck } from "../engine/compile";
import { buildFeedback, chooseLevel, type EvidenceDefect } from "../engine/feedback";
import { APPROACH_LIBRARY_THRESHOLD } from "../engine/constants";

type FeatureList = Map<string, number>[];
type Actor = { userId: string; role: string; name: string };

const CONFIDENCE_BY_RULE: Record<string, string> = {
  "compile-error": "high",
  "parse-error": "high",
  "assignment-in-condition": "high",
  "scanf-format-mismatch": "high",
  "unreachable-code": "high",
  "infinite-loop": "high",
  "constant-index-oob": "high",
  "negative-index": "high",
  "library-similarity": "medium",
};

@Injectable()
export class ContestService {
  private readonly libraryCache = new Map<string, Array<{ submissionId: string; features: FeatureList }>>();
  private readonly referenceFeatures = new Map<string, FeatureList>();

  constructor(private readonly prisma: PrismaService) {}

  async listProblems() {
    const problems = await this.prisma.contestProblem.findMany({
      include: {
        contest: { select: { title: true } },
        _count: { select: { submissions: true, codeSubmissions: true } },
      },
      orderBy: [{ contestId: "asc" }, { order: "asc" }],
    });
    const acceptedGroups = await this.prisma.submission.groupBy({
      by: ["problemId"],
      where: { accepted: true },
      _count: { _all: true },
    });
    const acceptedMap = new Map(acceptedGroups.map((g) => [g.problemId, g._count._all]));
    return problems.map((p) => ({
      id: p.id,
      contest: p.contest.title,
      label: p.label,
      title: p.title,
      order: p.order,
      statementPreview: p.statement.slice(0, 140),
      importedSubmissions: p._count.submissions,
      importedAccepted: acceptedMap.get(p.id) ?? 0,
      webSubmissions: p._count.codeSubmissions,
    }));
  }

  async getProblem(actor: Actor, id: string) {
    const p = await this.prisma.contestProblem.findUnique({
      where: { id },
      include: {
        contest: { select: { title: true } },
        _count: { select: { submissions: true, codeSubmissions: true } },
      },
    });
    if (!p) throw new NotFoundException("题目不存在");
    const accepted = await this.prisma.submission.count({ where: { problemId: id, accepted: true } });
    return {
      id: p.id,
      contest: p.contest.title,
      label: p.label,
      title: p.title,
      order: p.order,
      statement: p.statement,
      referenceCode: actor.role === "teacher" ? p.referenceCode : undefined,
      importedSubmissions: p._count.submissions,
      importedAccepted: accepted,
      webSubmissions: p._count.codeSubmissions,
    };
  }

  async listImportedSubmissions(problemId: string) {
    const problem = await this.prisma.contestProblem.findUnique({ where: { id: problemId } });
    if (!problem) throw new NotFoundException("题目不存在");
    const rows = await this.prisma.submission.findMany({
      where: { problemId },
      include: { contestant: { select: { name: true, number: true } }, annotation: true },
      orderBy: [{ accepted: "asc" }, { id: "asc" }],
    });
    return rows.map((r) => ({
      id: r.id,
      contestantName: r.contestant.name,
      contestantNumber: r.contestant.number,
      accepted: r.accepted,
      compiler: r.compiler,
      testCount: r.testCount,
      code: r.code,
      defects: this.parseJson(r.annotation?.defectsJson ?? "[]", []),
    }));
  }

  async getSubmission(actor: Actor, id: string) {
    const row = await this.prisma.codeSubmission.findUnique({
      where: { id },
      include: { user: { select: { name: true } }, problem: { include: { contest: { select: { title: true } } } } },
    });
    if (!row) throw new NotFoundException("提交不存在");
    if (row.userId !== actor.userId && actor.role !== "teacher") throw new ForbiddenException("无权查看该提交");
    return this.toReviewResponse(row, actor.role);
  }

  async mySubmissions(actor: Actor) {
    const rows = await this.prisma.codeSubmission.findMany({
      where: { userId: actor.userId },
      include: { problem: { include: { contest: { select: { title: true } } } } },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return rows.map((r) => {
      const defects = this.parseJson(r.defectsJson, []) as unknown[];
      return {
        id: r.id,
        problemId: r.problemId,
        contest: r.problem.contest.title,
        label: r.problem.label,
        createdAt: r.createdAt.toISOString(),
        compileOk: r.compileOk,
        recommendedLevel: r.recommendedLevel,
        attemptCount: r.attemptCount,
        defectCount: Array.isArray(defects) ? defects.length : 0,
      };
    });
  }

  async teacherOverview() {
    const [problems, imported, importedAccepted, annotations, codeSubmissionCount, recent, recentDefects] = await Promise.all([
      this.prisma.contestProblem.findMany({
        include: {
          contest: { select: { title: true } },
          _count: { select: { submissions: true, codeSubmissions: true } },
        },
        orderBy: [{ contestId: "asc" }, { order: "asc" }],
      }),
      this.prisma.submission.count(),
      this.prisma.submission.count({ where: { accepted: true } }),
      this.prisma.annotation.findMany({ select: { defectsJson: true } }),
      this.prisma.codeSubmission.count(),
      this.prisma.codeSubmission.findMany({
        include: { user: { select: { name: true, username: true } }, problem: { include: { contest: { select: { title: true } } } } },
        orderBy: { createdAt: "desc" },
        take: 10,
      }),
      this.prisma.codeSubmission.findMany({ select: { defectsJson: true }, take: 500, orderBy: { createdAt: "desc" } }),
    ]);

    const defectCounts: Record<string, number> = {};
    for (const a of annotations) {
      const list = this.parseJson(a.defectsJson, []) as Array<{ type?: string }>;
      for (const d of list) if (d.type) defectCounts[d.type] = (defectCounts[d.type] ?? 0) + 1;
    }
    const webDefectCounts: Record<string, number> = {};
    for (const r of recentDefects) {
      const list = this.parseJson(r.defectsJson, []) as Array<{ type?: string }>;
      for (const d of list) if (d.type) webDefectCounts[d.type] = (webDefectCounts[d.type] ?? 0) + 1;
    }
    const acceptedByProblem = new Map(
      (
        await this.prisma.submission.groupBy({
          by: ["problemId"],
          where: { accepted: true },
          _count: { _all: true },
        })
      ).map((g) => [g.problemId, g._count._all]),
    );

    return {
      totals: {
        problems: problems.length,
        importedSubmissions: imported,
        importedAccepted,
        annotatedSubmissions: annotations.length,
        codeSubmissions: codeSubmissionCount,
      },
      datasetDefectCounts: defectCounts,
      webDefectCounts,
      problems: problems.map((p) => ({
        id: p.id,
        contest: p.contest.title,
        label: p.label,
        importedSubmissions: p._count.submissions,
        importedAccepted: acceptedByProblem.get(p.id) ?? 0,
        webSubmissions: p._count.codeSubmissions,
      })),
      recentSubmissions: recent.map((r) => ({
        id: r.id,
        student: r.user.name,
        problem: `${r.problem.contest.title} ${r.problem.label}`,
        createdAt: r.createdAt.toISOString(),
        recommendedLevel: r.recommendedLevel,
        attemptCount: r.attemptCount,
        compileOk: r.compileOk,
        defects: this.parseJson(r.defectsJson, []),
      })),
    };
  }

  async review(actor: Actor, problemId: string, code: string, compiler = "GXX") {
    if (!code || !code.trim()) throw new BadRequestException("代码不能为空");
    if (code.length > 200000) throw new BadRequestException("代码过长");
    const problem = await this.prisma.contestProblem.findUnique({
      where: { id: problemId },
      include: { contest: { select: { title: true } } },
    });
    if (!problem) throw new NotFoundException("题目不存在");

    const started = Date.now();
    const analysis = await analyzeSource(code);
    const detection = await detectDefects(code);
    let defects: PredictedDefect[] = [...detection.defects];
    const compile = await compileCheck(code, { compiler, timeoutMs: 10000 });
    // 编译结果优先判定 syntax：编译失败时只保留 syntax（与标注规范一致）
    if (!compile.ok) {
      const line = compile.firstErrorLine ?? 1;
      defects = [
        {
          type: "syntax",
          startLine: line,
          endLine: line,
          evidence: compile.message.slice(0, 120),
          note: `编译失败：${compile.message}`,
          rule: "compile-error",
        },
      ];
    } else {
      defects = defects.filter((d) => d.type !== "syntax");
    }

    let nearestLibrary: number | null = null;
    let referenceBest: number | null = null;
    if (compile.ok) {
      const library = await this.ensureLibrary(problemId, problem.referenceCode);
      const reference = this.referenceFeatures.get(problemId) ?? [];
      const studentFeatures = normalizeAnalysis(analysis).map((fn) => wlFeatureMap(fn));
      referenceBest = this.bestSim(studentFeatures, reference);
      nearestLibrary = this.bestSim(studentFeatures, [...library.flatMap((e) => e.features), ...reference]);
      if (nearestLibrary !== null && nearestLibrary < APPROACH_LIBRARY_THRESHOLD) {
        const mainFn = analysis.functions.find((f) => f.name === "main") ?? analysis.functions[0];
        defects.push({
          type: "approach_deviation",
          startLine: mainFn ? mainFn.span.startLine : 1,
          endLine: mainFn ? mainFn.span.endLine : 1,
          evidence: `nearestLibrarySimilarity=${nearestLibrary.toFixed(4)}`,
          note: "与等价写法库最近邻相似度低于校准阈值",
          rule: "library-similarity",
        });
      }
    }

    const prior = await this.prisma.codeSubmission.findMany({
      where: { userId: actor.userId, problemId },
      select: { defectsJson: true },
      orderBy: { createdAt: "desc" },
    });
    const attemptCount = prior.length + 1;
    const currentTypes = new Set<string>(defects.map((d) => d.type));
    let sameErrorRepeated = 0;
    for (const p of prior) {
      const prev = this.parseJson(p.defectsJson, []) as Array<{ type?: string }>;
      if (prev.some((d) => d.type && currentTypes.has(d.type))) sameErrorRepeated += 1;
    }
    const recommendedLevel = chooseLevel(attemptCount, sameErrorRepeated);

    const evidenceDefects: EvidenceDefect[] = defects.map((d) => ({
      type: d.type,
      location: { startLine: d.startLine, endLine: d.endLine },
      evidence: d.evidence,
      note: d.note,
      rule: d.rule,
      confidence: CONFIDENCE_BY_RULE[d.rule] ?? "medium",
    }));
    const feedback = buildFeedback(evidenceDefects);
    const evidence = {
      schemaVersion: "1.0",
      problemId,
      problemKey: `${problem.contest.title}|${problem.label}`,
      analyzedAt: new Date().toISOString(),
      durationMs: Date.now() - started,
      parse: { hasError: analysis.hasParseError },
      compile: { ok: compile.ok, firstErrorLine: compile.firstErrorLine, message: compile.message },
      similarity: { nearestLibrary, referenceBest },
      defects: evidenceDefects,
      attemptCount,
      sameErrorRepeated,
      recommendedLevel,
    };

    const saved = await this.prisma.codeSubmission.create({
      data: {
        userId: actor.userId,
        problemId,
        code,
        compiler,
        parseError: analysis.hasParseError,
        compileOk: compile.ok,
        defectsJson: JSON.stringify(evidenceDefects),
        feedbackJson: JSON.stringify(feedback),
        evidenceJson: JSON.stringify(evidence),
        recommendedLevel,
        attemptCount,
      },
    });
    return { ...this.toReviewResponse(saved, actor.role), problemLabel: problem.label, contest: problem.contest.title };
  }

  private async ensureLibrary(problemId: string, referenceCode: string): Promise<Array<{ submissionId: string; features: FeatureList }>> {
    const cached = this.libraryCache.get(problemId);
    if (cached) return cached;
    const entries: Array<{ submissionId: string; features: FeatureList }> = [];
    const subs = await this.prisma.submission.findMany({
      where: { problemId, accepted: true },
      select: { id: true, code: true },
    });
    for (const s of subs) {
      try {
        const analysis = await analyzeSource(s.code);
        if (analysis.hasParseError) continue;
        const fns = normalizeAnalysis(analysis);
        if (!fns.length) continue;
        entries.push({ submissionId: s.id, features: fns.map((fn) => wlFeatureMap(fn)) });
      } catch {
        // 单条语料失败不影响模式库
      }
    }
    let refFeatures: FeatureList = [];
    if (referenceCode) {
      try {
        const analysis = await analyzeSource(referenceCode);
        refFeatures = normalizeAnalysis(analysis).map((fn) => wlFeatureMap(fn));
      } catch {
        // ignore
      }
    }
    this.referenceFeatures.set(problemId, refFeatures);
    this.libraryCache.set(problemId, entries);
    return entries;
  }

  private bestSim(student: FeatureList, others: FeatureList): number | null {
    let best: number | null = null;
    for (const a of student) {
      for (const b of others) {
        const sim = cosineFeatureMaps(a, b);
        if (best === null || sim > best) best = sim;
      }
    }
    return best === null ? null : Number(best.toFixed(4));
  }

  private parseJson<T>(text: string, fallback: T): T {
    try {
      return JSON.parse(text) as T;
    } catch {
      return fallback;
    }
  }

  private toReviewResponse(
    row: {
      id: string;
      problemId: string;
      userId?: string;
      createdAt: Date;
      compileOk: boolean | null;
      parseError: boolean;
      recommendedLevel: number;
      attemptCount: number;
      defectsJson: string;
      feedbackJson: string;
      evidenceJson: string;
      user?: { name: string };
      problem?: { label: string; contest: { title: string } };
    },
    viewerRole = "student",
  ) {
    const fullFeedback = this.parseJson(row.feedbackJson, { summary: "", items: [] }) as {
      summary: string;
      items: Array<{ hints: Array<{ level: number }>; rejectedHints?: unknown[] }>;
    };
    const visibleFeedback =
      viewerRole === "teacher"
        ? fullFeedback
        : {
            ...fullFeedback,
            items: (fullFeedback.items ?? []).map((item) => ({
              ...item,
              hints: (item.hints ?? []).filter((h) => h.level <= row.recommendedLevel),
              rejectedHints: [],
            })),
          };
    return {
      id: row.id,
      problemId: row.problemId,
      createdAt: row.createdAt.toISOString(),
      parseError: row.parseError,
      compileOk: row.compileOk,
      recommendedLevel: row.recommendedLevel,
      attemptCount: row.attemptCount,
      defects: this.parseJson(row.defectsJson, []),
      feedback: visibleFeedback,
      evidence: this.parseJson(row.evidenceJson, {}),
      student: row.user?.name,
      problemLabel: row.problem?.label,
      contest: row.problem?.contest.title,
    };
  }
}
