import * as fs from "fs";
import * as path from "path";
import { detectDefects, type PredictedDefect } from "./defects";

interface SubmissionRow {
  submissionId: string;
  contest: string;
  problemLabel: string;
  compiler: string;
  accepted: boolean | null;
  code: string;
}

interface M3Record {
  submissionId: string;
  nearestLibrarySimilarity?: number | null;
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

async function main(): Promise<void> {
  const root = findRepoRoot();
  const dataDir = path.join(root, "data", "annotation");
  const engineDir = path.join(root, "data", "engine");
  const subs = loadJsonl<SubmissionRow>(path.join(dataDir, "submissions.jsonl"));
  const split = JSON.parse(fs.readFileSync(path.join(dataDir, "split.json"), "utf-8")) as {
    assignments: Record<string, string>;
  };
  const m3 = JSON.parse(fs.readFileSync(path.join(engineDir, "m3-matching.json"), "utf-8")) as {
    records: M3Record[];
  };
  const m3ById = new Map(m3.records.map((r) => [r.submissionId, r]));

  interface CompileRecord {
    ok: boolean;
    firstErrorLine: number | null;
    message: string;
  }
  let compileById = new Map<string, CompileRecord>();
  const compilePath = path.join(engineDir, "compile-results.json");
  if (fs.existsSync(compilePath)) {
    const cr = JSON.parse(fs.readFileSync(compilePath, "utf-8")) as { records: Record<string, CompileRecord> };
    compileById = new Map(Object.entries(cr.records));
  }

  let threshold = 0.4136;
  const evalPath = path.join(engineDir, "m3-eval.json");
  if (fs.existsSync(evalPath)) {
    const ev = JSON.parse(fs.readFileSync(evalPath, "utf-8")) as {
      calibration?: { features?: Record<string, { best?: { threshold?: number } }> };
    };
    const t = ev.calibration?.features?.nearestLibrarySimilarity?.best?.threshold;
    if (typeof t === "number") threshold = t;
  }
  console.log(`approach threshold (calibration): ${threshold}`);

  const records: Array<Record<string, unknown>> = [];
  for (let i = 0; i < subs.length; i += 1) {
    const s = subs[i];
    const det = await detectDefects(s.code);
    let defects: PredictedDefect[] = [...det.defects];
    // 有编译结果时以编译为准判定 syntax（解析器 ERROR 可能只是语法覆盖不足）
    const comp = compileById.get(s.submissionId);
    if (comp) {
      if (!comp.ok) {
        const line = comp.firstErrorLine ?? 1;
        defects = [
          {
            type: "syntax",
            startLine: line,
            endLine: line,
            evidence: comp.message.slice(0, 120),
            note: `编译失败：${comp.message}`,
            rule: "compile-error",
          },
        ];
      } else {
        defects = defects.filter((d) => d.type !== "syntax");
      }
    } else if (det.parseError) {
      // 无编译结果（非 C++）时解析失败只保留 syntax
      defects = defects.filter((d) => d.type === "syntax");
    }
    const m3rec = m3ById.get(s.submissionId);
    if (!det.parseError && m3rec && typeof m3rec.nearestLibrarySimilarity === "number" && m3rec.nearestLibrarySimilarity < threshold) {
      const fn = det.functions.find((f) => f.name === "main") ?? det.functions[0];
      defects.push({
        type: "approach_deviation",
        startLine: fn ? fn.startLine : 1,
        endLine: fn ? fn.endLine : s.code.split("\n").length,
        evidence: `nearestLibrarySimilarity=${m3rec.nearestLibrarySimilarity}`,
        note: "与等价写法库最近邻相似度低于校准阈值",
        rule: "library-similarity",
      });
    }
    records.push({
      submissionId: s.submissionId,
      contest: s.contest,
      problemLabel: s.problemLabel,
      split: split.assignments[s.submissionId] ?? "",
      compiler: s.compiler,
      accepted: s.accepted,
      parseError: det.parseError,
      defects,
    });
    if ((i + 1) % 50 === 0) console.log(`detected ${i + 1}/${subs.length}`);
  }

  const byType: Record<string, number> = {};
  for (const r of records) {
    for (const d of r.defects as PredictedDefect[]) byType[d.type] = (byType[d.type] ?? 0) + 1;
  }
  const out = {
    generatedAt: new Date().toISOString(),
    method: "rule-based local defect detector + M3 library similarity for approach deviation",
    approachThreshold: threshold,
    counts: { submissions: records.length, byType },
    records,
  };
  fs.writeFileSync(path.join(engineDir, "m4-defects.json"), JSON.stringify(out, null, 2), "utf-8");
  console.log(JSON.stringify({ submissions: records.length, byType }, null, 2));
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
