import * as fs from "fs";
import * as path from "path";
import { analyzeSource } from "./analyzer";

interface SubmissionRow {
  submissionId: string;
  contest: string;
  problemLabel: string;
  compiler: string;
  accepted: boolean | null;
  code: string;
}

const CPP_COMPILERS = new Set(["GXX", "GCC", "CLANGXX", "MODERN_GCC"]);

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
  throw new Error("找不到包含 data/annotation/submissions.jsonl 的项目根目录，请从 course-agent/backend 运行");
}

function readSubmissions(root: string): SubmissionRow[] {
  const file = path.join(root, "data", "annotation", "submissions.jsonl");
  return fs
    .readFileSync(file, "utf-8")
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as SubmissionRow);
}

interface PerSubmission {
  submissionId: string;
  compiler: string;
  accepted: boolean | null;
  parseError: boolean;
  errorNodeCount: number;
  functionCount: number;
  cfgNodes: number;
  cfgEdges: number;
  pdgEdges: number;
  dataEdges: number;
  controlEdges: number;
  error?: string;
}

async function main(): Promise<void> {
  const root = findRepoRoot();
  const subs = readSubmissions(root);
  const outDir = path.join(root, "data", "engine");
  fs.mkdirSync(outDir, { recursive: true });

  const rows: PerSubmission[] = [];
  for (let i = 0; i < subs.length; i += 1) {
    const s = subs[i];
    try {
      const result = await analyzeSource(s.code);
      const pdgEdges = result.diagnostics.dataEdges + result.diagnostics.controlEdges;
      rows.push({
        submissionId: s.submissionId,
        compiler: s.compiler,
        accepted: s.accepted,
        parseError: result.hasParseError,
        errorNodeCount: result.diagnostics.errorNodeCount,
        functionCount: result.diagnostics.functionCount,
        cfgNodes: result.diagnostics.cfgNodeCount,
        cfgEdges: result.diagnostics.cfgEdgeCount,
        pdgEdges,
        dataEdges: result.diagnostics.dataEdges,
        controlEdges: result.diagnostics.controlEdges,
      });
    } catch (error) {
      rows.push({
        submissionId: s.submissionId,
        compiler: s.compiler,
        accepted: s.accepted,
        parseError: true,
        errorNodeCount: 0,
        functionCount: 0,
        cfgNodes: 0,
        cfgEdges: 0,
        pdgEdges: 0,
        dataEdges: 0,
        controlEdges: 0,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    if ((i + 1) % 50 === 0) console.log(`analyzed ${i + 1}/${subs.length}`);
  }

  const cpp = rows.filter((r) => CPP_COMPILERS.has(r.compiler));
  const nonCpp = rows.filter((r) => !CPP_COMPILERS.has(r.compiler));
  const cppOk = cpp.filter((r) => !r.parseError);
  const failed = cpp.filter((r) => r.parseError);

  const sum = (arr: number[]) => arr.reduce((a, b) => a + b, 0);
  const avg = (arr: number[]) => (arr.length ? sum(arr) / arr.length : 0);
  const summary = {
    generatedAt: new Date().toISOString(),
    total: rows.length,
    cppTotal: cpp.length,
    cppParsedOk: cpp.filter((r) => !r.parseError).length,
    cppParseFailed: cpp.filter((r) => r.parseError).length,
    nonCppTotal: nonCpp.length,
    nonCppParsedOk: nonCpp.filter((r) => !r.parseError).length,
    cppAverages: {
      functions: avg(cppOk.map((r) => r.functionCount)),
      cfgNodes: avg(cppOk.map((r) => r.cfgNodes)),
      cfgEdges: avg(cppOk.map((r) => r.cfgEdges)),
      pdgEdges: avg(cppOk.map((r) => r.pdgEdges)),
      dataEdges: avg(cppOk.map((r) => r.dataEdges)),
      controlEdges: avg(cppOk.map((r) => r.controlEdges)),
    },
  };

  fs.writeFileSync(
    path.join(outDir, "m1-stats.json"),
    JSON.stringify({ summary, perSubmission: rows }, null, 2),
    "utf-8",
  );

  const lines: string[] = [];
  lines.push("# M1 表示层验证报告（AST / CFG / PDG）\n");
  lines.push(`生成时间：${summary.generatedAt}\n`);
  lines.push(`- 提交总数：${rows.length}`);
  lines.push(`- C/C++（GXX/GCC/CLANGXX/MODERN_GCC）：${cpp.length}，解析成功 ${cppOk.length}，失败 ${summary.cppParseFailed}`);
  lines.push(`- 非 C++（PYTHON3/JAVAC）：${nonCpp.length}`);
  lines.push("");
  lines.push("## C/C++ 解析成功样本的平均值\n");
  lines.push("| 指标 | 平均 |\n|---|---:|\n");
  lines.push(`| 函数个数 | ${summary.cppAverages.functions.toFixed(2)} |`);
  lines.push(`| CFG 节点数 | ${summary.cppAverages.cfgNodes.toFixed(1)} |`);
  lines.push(`| CFG 边数 | ${summary.cppAverages.cfgEdges.toFixed(1)} |`);
  lines.push(`| PDG 边数 | ${summary.cppAverages.pdgEdges.toFixed(1)} |`);
  lines.push(`| 数据依赖边 | ${summary.cppAverages.dataEdges.toFixed(1)} |`);
  lines.push(`| 控制依赖边 | ${summary.cppAverages.controlEdges.toFixed(1)} |`);
  lines.push("");
  if (failed.length) {
    lines.push("## C/C++ 解析失败（均为人工标注 syntax）\n");
    lines.push("| submissionId | compiler | accepted | errorNodes | error |\n|---|---|---|---:|---|");
    for (const f of failed.slice(0, 60)) {
      lines.push(`| ${f.submissionId} | ${f.compiler} | ${f.accepted} | ${f.errorNodeCount} | ${(f.error ?? "").slice(0, 80)} |`);
    }
    if (failed.length > 60) lines.push(`\n（仅显示前 60 条，共 ${failed.length} 条）`);
  }
  fs.writeFileSync(path.join(outDir, "m1-report.md"), lines.join("\n"), "utf-8");

  // 保存一个样例（简单、解析成功的 C++ 提交）的完整图
  let sampleSaved = false;
  for (let i = 0; i < subs.length; i += 1) {
    const s = subs[i];
    if (!CPP_COMPILERS.has(s.compiler)) continue;
    const row = rows[i];
    if (row.parseError || row.cfgNodes < 5 || row.cfgNodes > 200) continue;
    const result = await analyzeSource(s.code);
    fs.writeFileSync(
      path.join(outDir, "sample-analysis.json"),
      JSON.stringify(
        {
          submissionId: s.submissionId,
          contest: s.contest,
          problemLabel: s.problemLabel,
          compiler: s.compiler,
          accepted: s.accepted,
          code: s.code,
          analysis: result,
        },
        null,
        2,
      ),
      "utf-8",
    );
    sampleSaved = true;
    console.log(`sample saved: ${s.submissionId}`);
    break;
  }
  if (!sampleSaved) console.log("no sample saved");

  console.log(JSON.stringify(summary, null, 2));
  if (failed.length) {
    console.log("failed (first 10):");
    for (const f of failed.slice(0, 10)) console.log(`  ${f.compiler} ${f.submissionId} ${f.error ?? ""}`);
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
