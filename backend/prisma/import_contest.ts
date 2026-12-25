import { PrismaClient } from "@prisma/client";
import * as fs from "fs";
import * as path from "path";

/**
 * 把 data/parsed/contest-*.json 导入数据库。
 * 用法：npx ts-node -T prisma/import_contest.ts [json路径]
 * 可重复执行：按竞赛标题整场替换。
 */

interface ParsedSubmission {
  label: string;
  code: string;
  compiler: string;
  compilerOutput: string;
  accepted: boolean | null;
  statusStyle: string;
  tests: unknown[];
}

interface ParsedContestant {
  number: string;
  name: string;
  group?: string;
  sourceFile: string;
  passedCount: number;
  totalCount: number;
  durationMinutes: number;
  submissions: ParsedSubmission[];
}

interface ParsedData {
  contest: { title: string; startsAt: string | null; endsAt: string | null };
  problems: Array<{ label: string; title: string; statement: string; referenceCode: string }>;
  contestants: ParsedContestant[];
  stats: Array<{ file: string; sheet: string; rows: unknown[] }>;
}

async function main() {
  const file =
    process.argv[2] ??
    path.resolve(__dirname, "../../data/parsed/contest-2026-jixundui.json");
  const data = JSON.parse(fs.readFileSync(file, "utf-8")) as ParsedData;
  const prisma = new PrismaClient();
  const title = data.contest.title;

  try {
    await prisma.contest.deleteMany({ where: { title } });
    const contest = await prisma.contest.create({
      data: {
        title,
        source: path.basename(file),
        startsAt: data.contest.startsAt ? new Date(data.contest.startsAt) : null,
        endsAt: data.contest.endsAt ? new Date(data.contest.endsAt) : null,
      },
    });

    const problemIds = new Map<string, string>();
    for (let i = 0; i < data.problems.length; i += 1) {
      const p = data.problems[i];
      const created = await prisma.contestProblem.create({
        data: {
          contestId: contest.id,
          label: p.label,
          title: p.title,
          statement: p.statement,
          referenceCode: p.referenceCode,
          order: i + 1,
        },
      });
      problemIds.set(p.label, created.id);
    }

    let submissionCount = 0;
    for (const c of data.contestants) {
      await prisma.contestant.create({
        data: {
          contestId: contest.id,
          number: c.number,
          name: c.name,
          group: c.group ?? "",
          sourceFile: c.sourceFile,
          passedCount: c.passedCount,
          totalCount: c.totalCount,
          durationMinutes: c.durationMinutes,
          submissions: {
            create: c.submissions.map((s) => ({
              problemId: problemIds.get(s.label)!,
              code: s.code,
              compiler: s.compiler,
              compilerOutput: s.compilerOutput,
              accepted: s.accepted,
              statusStyle: s.statusStyle,
              testCasesJson: JSON.stringify(s.tests),
              testCount: s.tests.length,
            })),
          },
        },
      });
      submissionCount += c.submissions.length;
    }

    for (const stat of data.stats) {
      await prisma.contestStat.create({
        data: {
          contestId: contest.id,
          file: stat.file,
          sheet: stat.sheet,
          rowsJson: JSON.stringify(stat.rows),
        },
      });
    }

    console.log(
      `imported contest="${title}" problems=${data.problems.length} contestants=${data.contestants.length} submissions=${submissionCount} stats=${data.stats.length}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((error) => {
  console.error("import failed:", error);
  process.exit(1);
});
