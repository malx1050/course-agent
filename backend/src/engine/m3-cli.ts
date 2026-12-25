import * as fs from "fs";
import * as path from "path";
import { analyzeSource } from "./analyzer";
import { normalizeAnalysis, matchNormalized, type MatchResult } from "./match";
import { wlFeatureMap, cosineFeatureMaps } from "./similarity";
import type { NormalizedFunction } from "./normalize";
import type { AnalysisResult } from "./types";

interface SubmissionRow {
  submissionId: string;
  contest: string;
  problemLabel: string;
  compiler: string;
  accepted: boolean | null;
  code: string;
}

interface ProblemRow {
  contest: string;
  problemLabel: string;
  statement: string;
  referenceCode: string;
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

function loadJsonl<T>(file: string): T[] {
  return fs
    .readFileSync(file, "utf-8")
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as T);
}

function keyOf(contest: string, label: string): string {
  return `${contest}|${label}`;
}

async function main(): Promise<void> {
  const root = findRepoRoot();
  const dataDir = path.join(root, "data", "annotation");
  const subs = loadJsonl<SubmissionRow>(path.join(dataDir, "submissions.jsonl"));
  const problems = JSON.parse(fs.readFileSync(path.join(dataDir, "problems.json"), "utf-8")) as ProblemRow[];
  const split = JSON.parse(fs.readFileSync(path.join(dataDir, "split.json"), "utf-8")) as {
    assignments: Record<string, string>;
  };

  // 参考解分析（每个题一次）
  const referenceAnalyses = new Map<string, AnalysisResult>();
  const referenceNormalized = new Map<string, ReturnType<typeof normalizeAnalysis>>();
  for (const p of problems) {
    const key = keyOf(p.contest, p.problemLabel);
    const analysis = await analyzeSource(p.referenceCode);
    referenceAnalyses.set(key, analysis);
    referenceNormalized.set(key, normalizeAnalysis(analysis));
  }
  console.log("reference analyses:", referenceAnalyses.size);

  const records: Array<Record<string, unknown>> = [];
  const normalizedBySubmission = new Map<string, NormalizedFunction[]>();
  for (let i = 0; i < subs.length; i += 1) {
    const s = subs[i];
    const key = keyOf(s.contest, s.problemLabel);
    const reference = referenceNormalized.get(key) ?? [];
    let parseError = false;
    let match: MatchResult | null = null;
    let studentFunctions = 0;
    let error: string | undefined;
    try {
      const analysis = await analyzeSource(s.code);
      parseError = analysis.hasParseError;
      studentFunctions = analysis.functions.length;
      if (!parseError) {
        const studentNormalized = normalizeAnalysis(analysis);
        normalizedBySubmission.set(s.submissionId, studentNormalized);
        match = matchNormalized(studentNormalized, reference);
      }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      parseError = true;
    }
    records.push({
      submissionId: s.submissionId,
      key,
      split: split.assignments[s.submissionId] ?? "",
      compiler: s.compiler,
      accepted: s.accepted,
      parseError,
      studentFunctions,
      referenceFunctions: reference.length,
      error,
      ...(match
        ? {
            mainSimilarity: match.mainSimilarity,
            bestSimilarity: match.bestSimilarity,
            meanBestSimilarity: match.meanBestSimilarity,
            mainStructuralSimilarity: match.mainStructuralSimilarity,
            bestStructuralSimilarity: match.bestStructuralSimilarity,
            meanBestStructuralSimilarity: match.meanBestStructuralSimilarity,
            mainCfgSimilarity: match.mainCfgSimilarity,
            bestCfgSimilarity: match.bestCfgSimilarity,
            sizeRatio: match.sizeRatio,
            matches: match.matches,
          }
        : {}),
    });
    if ((i + 1) % 50 === 0) console.log(`matched ${i + 1}/${subs.length}`);
  }

  // 等价写法库 = 同题校准集中已通过的提交 + 参考解（不混入测试集）
  const featureCache = new Map<string, Map<string, number>[]>();
  for (const [id, fns] of normalizedBySubmission) {
    featureCache.set(id, fns.map((fn) => wlFeatureMap(fn)));
  }
  const referenceFeatures = new Map<string, Map<string, number>[]>();
  for (const [k, fns] of referenceNormalized) {
    referenceFeatures.set(k, fns.map((fn) => wlFeatureMap(fn)));
  }
  const acceptedByKey = new Map<string, string[]>();
  for (const s of subs) {
    if (!s.accepted) continue;
    if (split.assignments[s.submissionId] !== "calibration") continue;
    if (!normalizedBySubmission.has(s.submissionId)) continue;
    const k = keyOf(s.contest, s.problemLabel);
    const list = acceptedByKey.get(k) ?? [];
    list.push(s.submissionId);
    acceptedByKey.set(k, list);
  }
  const maxPairSimilarity = (a: Map<string, number>[], b: Map<string, number>[]): number => {
    let best = -1;
    for (const sf of a) {
      for (const rf of b) {
        const sim = cosineFeatureMaps(sf, rf);
        if (sim > best) best = sim;
      }
    }
    return best;
  };
  for (const rec of records) {
    if (rec.parseError) continue;
    const id = rec.submissionId as string;
    const key = rec.key as string;
    const library = acceptedByKey.get(key) ?? [];
    const studentFeatures = featureCache.get(id);
    if (!studentFeatures) continue;
    let best: number | null = null;
    for (const refId of library) {
      if (refId === id) continue;
      const otherFeatures = featureCache.get(refId);
      if (!otherFeatures) continue;
      const sim = maxPairSimilarity(studentFeatures, otherFeatures);
      if (sim >= 0 && (best === null || sim > best)) best = sim;
    }
    const refFeatures = referenceFeatures.get(key);
    if (refFeatures) {
      const sim = maxPairSimilarity(studentFeatures, refFeatures);
      if (sim >= 0 && (best === null || sim > best)) best = sim;
    }
    rec.nearestLibrarySimilarity = best === null ? null : Number(best.toFixed(4));
  }

  const out = {
    generatedAt: new Date().toISOString(),
    method: "WL subtree kernel on normalized PDG (undirected, 3 iterations)",
    counts: {
      total: records.length,
      parseErrors: records.filter((r) => r.parseError).length,
      matched: records.filter((r) => !r.parseError).length,
      calibration: records.filter((r) => r.split === "calibration").length,
      test: records.filter((r) => r.split === "test").length,
    },
    records,
  };
  const engineDir = path.join(root, "data", "engine");
  fs.mkdirSync(engineDir, { recursive: true });
  fs.writeFileSync(path.join(engineDir, "m3-matching.json"), JSON.stringify(out, null, 2), "utf-8");
  console.log(JSON.stringify(out.counts, null, 2));
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
