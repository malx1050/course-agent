import * as fs from "fs";
import * as path from "path";

interface M4Defect {
  type: string;
  startLine: number;
  endLine: number;
  evidence: string;
  note: string;
  rule: string;
}

interface M4Record {
  submissionId: string;
  contest: string;
  problemLabel: string;
  split: string;
  compiler: string;
  accepted: boolean | null;
  parseError: boolean;
  defects: M4Defect[];
}

interface M3Record {
  submissionId: string;
  mainSimilarity?: number | null;
  bestSimilarity?: number;
  meanBestSimilarity?: number;
  mainStructuralSimilarity?: number | null;
  bestStructuralSimilarity?: number;
  mainCfgSimilarity?: number | null;
  bestCfgSimilarity?: number;
  sizeRatio?: number;
  nearestLibrarySimilarity?: number | null;
  matches?: unknown[];
}

interface CompileRecord {
  ok: boolean;
  firstErrorLine: number | null;
  message: string;
  timedOut: boolean;
  compiler: string;
}

function findRepoRoot(): string {
  let dir = __dirname;
  for (let i = 0; i < 8; i += 1) {
    if (fs.existsSync(path.join(dir, "data", "annotation", "submissions.jsonl"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const candidates = [process.cwd(), path.resolve(process.cwd(), "..")];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, "data", "annotation", "submissions.jsonl"))) return c;
  }
  throw new Error("找不到项目根目录");
}

const CONFIDENCE_BY_RULE: Record<string, string> = {
  "compile-error": "high",
  "parse-error": "high",
  "assignment-in-condition": "high",
  "scanf-format-mismatch": "high",
  "unreachable-code": "high",
  "infinite-loop": "high",
  "constant-index-oob": "high",
  "negative-index": "high",
  "unused-variable": "medium",
  "uninitialized-use": "medium",
  "loop-var-not-updated": "medium",
  "loop-bound-array-size": "medium",
  "loop-direction": "medium",
  "duplicate-branch": "medium",
  "library-similarity": "medium",
};

function main(): void {
  const root = findRepoRoot();
  const engineDir = path.join(root, "data", "engine");
  const m4 = JSON.parse(fs.readFileSync(path.join(engineDir, "m4-defects.json"), "utf-8")) as {
    records: M4Record[];
  };
  const m3 = JSON.parse(fs.readFileSync(path.join(engineDir, "m3-matching.json"), "utf-8")) as {
    records: M3Record[];
  };
  const compilePath = path.join(engineDir, "compile-results.json");
  const compileRecords: Record<string, CompileRecord> = fs.existsSync(compilePath)
    ? (JSON.parse(fs.readFileSync(compilePath, "utf-8")) as { records: Record<string, CompileRecord> }).records
    : {};
  const m3ById = new Map(m3.records.map((r) => [r.submissionId, r]));
  const verdictPath = path.join(root, "data", "runtime", "verdicts.json");
  const runtimeFile = fs.existsSync(verdictPath)
    ? (JSON.parse(fs.readFileSync(verdictPath, "utf-8")) as {
        source: string;
        problems: Record<string, { results: Array<{ submissionId: string; verdict: string; passedTests: number; totalTests: number; testsRun?: number; accepted: boolean; firstFailure?: unknown }> }>;
      })
    : null;
  const runtimeById = new Map<string, { source: string; verdict: string; passedTests: number; totalTests: number; testsRun?: number; accepted: boolean; firstFailure?: unknown }>();
  if (runtimeFile) {
    for (const p of Object.values(runtimeFile.problems)) {
      for (const r of p.results) {
        runtimeById.set(r.submissionId, { ...r, source: runtimeFile.source });
      }
    }
  }

  const records = m4.records.map((r) => {
    const m3rec = m3ById.get(r.submissionId);
    const comp = compileRecords[r.submissionId] ?? null;
    const rt = runtimeById.get(r.submissionId);
    return {
      submissionId: r.submissionId,
      problemKey: `${r.contest}|${r.problemLabel}`,
      contest: r.contest,
      problemLabel: r.problemLabel,
      split: r.split,
      compiler: r.compiler,
      accepted: r.accepted,
      source: "contest-dataset",
      parse: { hasError: r.parseError },
      compile: comp
        ? { ok: comp.ok, firstErrorLine: comp.firstErrorLine, message: comp.message, compiler: comp.compiler }
        : null,
      runtime: rt
        ? {
            source: rt.source,
            verdict: rt.verdict,
            passedTests: rt.passedTests,
            totalTests: rt.totalTests,
            testsRun: rt.testsRun ?? null,
            firstFailure: rt.firstFailure ?? null,
            labelConflict: (rt.verdict === "AC") !== rt.accepted,
          }
        : null,
      similarity: m3rec
        ? {
            nearestLibrary: m3rec.nearestLibrarySimilarity ?? null,
            main: m3rec.mainSimilarity ?? null,
            best: m3rec.bestSimilarity ?? null,
            meanBest: m3rec.meanBestSimilarity ?? null,
            mainStructural: m3rec.mainStructuralSimilarity ?? null,
            bestStructural: m3rec.bestStructuralSimilarity ?? null,
            mainCfg: m3rec.mainCfgSimilarity ?? null,
            bestCfg: m3rec.bestCfgSimilarity ?? null,
            sizeRatio: m3rec.sizeRatio ?? null,
            functionMatches: m3rec.matches ?? [],
          }
        : null,
      defects: r.defects.map((d) => ({
        type: d.type,
        location: { startLine: d.startLine, endLine: d.endLine },
        evidence: d.evidence,
        note: d.note,
        rule: d.rule,
        confidence: CONFIDENCE_BY_RULE[d.rule] ?? "medium",
      })),
    };
  });

  const out = {
    schemaVersion: "1.0",
    generatedAt: new Date().toISOString(),
    description: "AI 代码评阅引擎的提交级结构化证据（C++）",
    counts: {
      submissions: records.length,
      withRuntimeVerdict: records.filter((r) => r.runtime).length,
    },
    records,
  };
  fs.writeFileSync(path.join(engineDir, "evidence-v1.json"), JSON.stringify(out, null, 2), "utf-8");
  console.log(`evidence records: ${records.length}`);
  console.log(`output: ${path.join(engineDir, "evidence-v1.json")}`);
}

main();
