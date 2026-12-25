import * as fs from "fs";
import * as path from "path";
import {
  buildFeedback,
  checkHintLeakage,
  chooseLevel,
  type EvidenceDefect,
  type FeedbackHint,
  type FeedbackItem,
} from "./feedback";
import { refineHintWithLLM } from "./llm-feedback";

interface EvidenceRecord {
  submissionId: string;
  problemKey: string;
  contest: string;
  problemLabel: string;
  split: string;
  defects: EvidenceDefect[];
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

async function main(): Promise<void> {
  const root = findRepoRoot();
  const engineDir = path.join(root, "data", "engine");
  const evidence = JSON.parse(fs.readFileSync(path.join(engineDir, "evidence-v1.json"), "utf-8")) as {
    records: EvidenceRecord[];
  };
  const useLLM = process.env.FEEDBACK_LLM === "1";
  let llmUsed = 0;
  let llmFallback = 0;

  const records: Array<{
    submissionId: string;
    problemKey: string;
    split: string;
    summary: string;
    items: FeedbackItem[];
    defaultLevel: number;
  }> = [];
  let totalDefects = 0;
  let totalHints = 0;
  const coverage = new Map<string, { defects: number; levels: Set<number> }>();
  let rejected = 0;
  const levelCounts: Record<number, number> = { 1: 0, 2: 0, 3: 0 };

  for (const rec of evidence.records) {
    const feedback = buildFeedback(rec.defects);
    totalDefects += rec.defects.length;
    for (const item of feedback.items) {
      const typeKey = item.type;
      const cv = coverage.get(typeKey) ?? { defects: 0, levels: new Set<number>() };
      cv.defects += 1;
      for (const hint of item.hints) cv.levels.add(hint.level);
      coverage.set(typeKey, cv);
      if (useLLM) {
        for (let h = 0; h < item.hints.length; h += 1) {
          const hint = item.hints[h];
          const refined = await refineHintWithLLM(rec.defects[item.defectIndex], hint.level, hint.text);
          if (refined.source === "llm") {
            llmUsed += 1;
            item.hints[h] = { ...hint, text: refined.text };
          } else {
            llmFallback += 1;
          }
        }
      }
      for (const hint of item.hints) {
        totalHints += 1;
        levelCounts[hint.level] += 1;
        if (!checkHintLeakage(hint.text).ok) rejected += 1;
      }
      rejected += item.rejectedHints.length;
    }
    records.push({
      submissionId: rec.submissionId,
      problemKey: rec.problemKey,
      split: rec.split,
      summary: feedback.summary,
      items: feedback.items,
      // 示例：依据最多尝试次数/重复错误选择的层级策略
      defaultLevel: chooseLevel(1, 0),
    });
  }

  const out = {
    schemaVersion: "1.0",
    generatedAt: new Date().toISOString(),
    method: useLLM ? "templates-first + evidence-constrained LLM refinement + leakage filter" : "templates + leakage filter",
    stats: {
      submissions: records.length,
      submissionsWithDefects: records.filter((r) => r.items.length > 0).length,
      totalDefects,
      totalHints,
      levelCounts,
      rejectedHints: rejected,
      llmUsed,
      llmFallback,
    },
    coverage: [...coverage.entries()].map(([type, v]) => ({
      type,
      defects: v.defects,
      levels: [...v.levels].sort(),
    })),
    records,
  };
  fs.writeFileSync(path.join(engineDir, "feedback-v1.json"), JSON.stringify(out, null, 2), "utf-8");

  const lines: string[] = [];
  lines.push("# M5 三级提示生成报告\n");
  lines.push(`- 方法：${out.method}`);
  lines.push(`- 提交数：${out.stats.submissions}，有缺陷：${out.stats.submissionsWithDefects}`);
  lines.push(`- 缺陷数：${totalDefects}，生成提示数：${totalHints}`);
  lines.push(`- 层级分布：现象 ${levelCounts[1]}、方向 ${levelCounts[2]}、思路线索 ${levelCounts[3]}`);
  lines.push(`- 泄漏过滤拒绝：${rejected}`);
  lines.push("");
  lines.push("## 模板覆盖\n");
  lines.push("| 缺陷类型 | 缺陷数 | 覆盖层级 |\n|---|---:|---|\n");
  for (const c of out.coverage) lines.push(`| ${c.type} | ${c.defects} | ${c.levels.join("/")} |\n`);
  lines.push("\n说明：模板为全部六类缺陷提供三级提示；泄漏过滤拒绝代码块、完整代码、标准答案/参考解措辞与代码语句。");
  if (useLLM) lines.push(`\nLLM 改写：${llmUsed} 条采用，${llmFallback} 条回退模板。`);
  fs.writeFileSync(path.join(engineDir, "m5-report.md"), lines.join(""), "utf-8");
  console.log(JSON.stringify(out.stats, null, 2));
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
