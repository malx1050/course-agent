import { PrismaClient } from "@prisma/client";
import * as fs from "fs";
import * as path from "path";

/**
 * 导入最终裁定标注 labels-final.jsonl。
 * 用法：npx ts-node -T prisma/import_annotations.ts
 * 可重复执行：按 submissionId upsert。
 */

interface FinalLabel {
  submissionId: string;
  codeLines: number;
  defects: Array<{ type: string; startLine: number; endLine: number; evidence: string; note: string }>;
  confidence: string;
  annotator: string;
  note: string;
}

async function main() {
  const file = path.resolve(__dirname, "../../data/annotation/labels-final.jsonl");
  const rows = fs
    .readFileSync(file, "utf-8")
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as FinalLabel);

  const prisma = new PrismaClient();
  try {
    let ok = 0;
    let missing: string[] = [];
    for (const r of rows) {
      const submission = await prisma.submission.findUnique({ where: { id: r.submissionId } });
      if (!submission) {
        missing.push(r.submissionId);
        continue;
      }
      await prisma.annotation.upsert({
        where: { submissionId: r.submissionId },
        create: {
          submissionId: r.submissionId,
          defectsJson: JSON.stringify(r.defects),
          confidence: r.confidence,
          annotator: r.annotator,
          note: r.note ?? "",
        },
        update: {
          defectsJson: JSON.stringify(r.defects),
          confidence: r.confidence,
          annotator: r.annotator,
          note: r.note ?? "",
        },
      });
      ok += 1;
    }
    console.log(`imported annotations=${ok} missingSubmissions=${missing.length}`);
    if (missing.length) console.log(missing.slice(0, 10));
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((error) => {
  console.error("import failed:", error);
  process.exit(1);
});
