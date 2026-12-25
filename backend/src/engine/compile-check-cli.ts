import * as fs from "fs";
import * as path from "path";
import { compileCheck, mapWithConcurrency, type CompileResult } from "./compile";

const CPP = new Set(["GXX", "GCC", "CLANGXX", "MODERN_GCC"]);

interface SubmissionRow {
  submissionId: string;
  compiler: string;
  accepted: boolean | null;
  code: string;
}

function findRepoRoot(): string {
  let dir = __dirname;
  for (let i = 0; i < 8; i += 1) {
    if (fs.existsSync(path.join(dir, "data", "annotation", "submissions.jsonl"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error("找不到项目根目录");
}

async function main(): Promise<void> {
  const root = findRepoRoot();
  const dataDir = path.join(root, "data", "annotation");
  const engineDir = path.join(root, "data", "engine");
  const rows = fs
    .readFileSync(path.join(dataDir, "submissions.jsonl"), "utf-8")
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as SubmissionRow);

  const targets = rows.filter((r) => CPP.has(r.compiler));
  const records: Record<string, CompileResult> = {};
  let done = 0;
  await mapWithConcurrency(targets, 8, async (row) => {
    const result = await compileCheck(row.code, { compiler: row.compiler, timeoutMs: 15000 });
    records[row.submissionId] = result;
    done += 1;
    if (done % 50 === 0) console.log(`compiled ${done}/${targets.length}`);
  });

  const failed = Object.values(records).filter((r) => !r.ok);
  const out = {
    generatedAt: new Date().toISOString(),
    method: "g++/gcc -fsyntax-only -w (C++ gnu++17 / C gnu11), 15s timeout, concurrency 8",
    totalTargets: targets.length,
    compiledOk: targets.length - failed.length,
    failed: failed.length,
    records,
  };
  fs.writeFileSync(path.join(engineDir, "compile-results.json"), JSON.stringify(out, null, 2), "utf-8");
  console.log(JSON.stringify({ total: targets.length, ok: out.compiledOk, failed: failed.length }, null, 2));
  for (const r of failed.slice(0, 20)) {
    console.log(`  FAIL ${r.compiler} ${r.message.slice(0, 100)}`);
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
