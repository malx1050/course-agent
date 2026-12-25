import type { NormalizedFunction } from "./normalize";

/** 一条归一化语句（来自 M2 的 CFG 节点）。 */
export interface SeqNode {
  key: string;
  kind: string;
  label: string;
  shape: string;
  startLine: number;
  endLine: number;
}

export interface MissingItem {
  node: SeqNode;
  anchorLine: number;
}

export interface MissingResult {
  similarity: number;
  missing: MissingItem[];
  matched: number;
  referenceLength: number;
  studentLength: number;
}

/** 取 main 函数的语句序列（没有 main 时取第一个函数）。 */
export function mainSequence(functions: NormalizedFunction[]): SeqNode[] {
  const fn = functions.find((f) => f.name === "main") ?? functions[0];
  if (!fn) return [];
  return fn.nodes
    .filter((n) => n.kind !== "entry" && n.kind !== "exit" && n.kind !== "merge")
    .map((n) => ({
      key: `${n.kind}|${n.shape}`,
      kind: n.kind,
      label: n.label,
      shape: n.shape,
      startLine: n.startLine,
      endLine: n.endLine,
    }));
}

/**
 * 参考序列与学号序列做 LCS 对齐：返回最相近的参考中“学生没有的节点”。
 * 只是候选证据，调用方必须再用相似度阈值、运行失败等条件过滤。
 */
export function alignMissing(reference: SeqNode[], student: SeqNode[]): MissingResult {
  const n = reference.length;
  const m = student.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i][j] = reference[i].key === student[j].key ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const missing: MissingItem[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (reference[i].key === student[j].key) {
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      const anchor = student[Math.min(j, m - 1)];
      missing.push({ node: reference[i], anchorLine: anchor ? anchor.startLine : reference[i].startLine });
      i += 1;
    } else {
      j += 1;
    }
  }
  while (i < n) {
    const anchor = student[m - 1];
    missing.push({ node: reference[i], anchorLine: anchor ? anchor.endLine : reference[i].startLine });
    i += 1;
  }
  const similarity = n + m === 0 ? 1 : (2 * dp[0][0]) / (n + m);
  return { similarity, missing, matched: dp[0][0], referenceLength: n, studentLength: m };
}

/** 在多个等价写法中选与学号序列最相近的一个。 */
export function chooseBestMissing(student: SeqNode[], references: SeqNode[][]): MissingResult | null {
  let best: MissingResult | null = null;
  for (const ref of references) {
    if (!ref.length) continue;
    const r = alignMissing(ref, student);
    if (!best || r.similarity > best.similarity) best = r;
  }
  return best;
}

const DECLARATION_RE = /^(int|long|short|char|bool|double|float|string|vector|map|set|unordered_|pair|auto|const|static|using|typedef|struct|class)\b/;

/** 排除声明、I/O 同步、return 0 等不属于“缺少关键行为”的节点。 */
export function isNoiseNode(node: SeqNode): boolean {
  const s = node.label.trim();
  if (node.kind === "statement" && DECLARATION_RE.test(s)) return true;
  if (/ios::|sync_with_stdio|cin\.tie|cout\.tie|freopen|#include/.test(s)) return true;
  if (node.kind === "return" && /^return\s*(0)?\s*;?$/.test(s)) return true;
  return false;
}

export function categorize(node: SeqNode): string {
  const s = node.label;
  if (/\b(scanf|cin|getline|getchar|fgets|fread|gets)\b|>>/.test(s)) return "输入读取";
  if (/\b(printf|cout|puts|putchar|print)\b|<<|std::cout/.test(s)) return "输出";
  if (node.kind === "condition") return "条件判断";
  if (node.kind === "loop") return "循环";
  if (node.kind === "return") return "返回";
  if (/--|\+\+|-=|\+=|\*=|%=|\/=| = /.test(s)) return "变量更新/赋值";
  return "关键";
}
