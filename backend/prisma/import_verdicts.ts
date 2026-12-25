import { PrismaClient } from "@prisma/client";
import * as fs from "fs";
import * as path from "path";

/**
 * 导入合成测试的运行级判定（data/runtime/verdicts.json）。
 * 用法：npx ts-node -T prisma/import_verdicts.ts
 * 可重复执行：按 submissionId 覆盖 verdict 字段。
 */
interface VerdictRow {
  submissionId: string;
  verdict: string;
  passedTests: number;
  totalTests: number;
  accepted: boolean;
}
interface VerdictFile {
  source: string;
  problems: Record<string, { source?: string; results: VerdictRow[] }>;
}

async function main() {
  const file = path.resolve(__dirname, "../../data/runtime/verdicts.json");
  const data = JSON.parse(fs.readFileSync(file, "utf-8")) as VerdictFile;
  const prisma = new PrismaClient();
  try {
    let updated = 0;
    let missing = 0;
    const conflicts: string[] = [];
    for (const [problemKey, problem] of Object.entries(data.problems)) {
      for (const r of problem.results) {
        const sub = await prisma.submission.findUnique({ where: { id: r.submissionId }, select: { id: true } });
        if (!sub) {
          missing += 1;
          continue;
        }
        await prisma.submission.update({
          where: { id: r.submissionId },
          data: {
            verdict: r.verdict,
            testsPassed: r.passedTests,
            testsTotal: r.totalTests,
            verdictSource: data.source,
          },
        });
        updated += 1;
        if ((r.verdict === "AC") !== r.accepted) conflicts.push(`${problemKey} ${r.submissionId} accepted=${r.accepted} verdict=${r.verdict}`);
      }
    }
    console.log(`imported verdicts=${updated} missing=${missing} conflicts=${conflicts.length}`);
    if (conflicts.length) console.log(conflicts.slice(0, 20).join("\n"));
  } finally {
    await prisma.$disconnect();
  }
}

void main();
