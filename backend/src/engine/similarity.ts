import { createHash } from "crypto";
import type { NormalizedFunction } from "./normalize";

type NodeLabelFn = (n: NormalizedFunction["nodes"][number]) => string;
type EdgeSourceFn = (fn: NormalizedFunction) => Array<{ from: string; to: string }>;

function hashText(text: string): string {
  return createHash("sha1").update(text).digest("hex").slice(0, 16);
}

/**
 * Weisfeiler-Lehman 子树图核（节点标签 + 无向邻接，迭代 h 轮）。
 * 相似度 = 各轮标签计数向量的点积 / 范数乘积（余弦形式）。
 * 缺省标签为归一化语句形状、边为 PDG 边。
 */
export function wlSimilarity(a: NormalizedFunction, b: NormalizedFunction, iterations = 3): number {
  return wlSimilarityWith(a, b, iterations, (n) => n.shape, (fn) => fn.pdgEdges);
}

/** 返回 WL 特征向量（语句形状 + PDG），便于多参考解/模式库的批量比较。 */
export function wlFeatureMap(fn: NormalizedFunction, iterations = 3): Map<string, number> {
  return wlFeaturesWith(fn, iterations, (n) => n.shape, (f) => f.pdgEdges);
}

/** 两个已提取特征向量的余弦相似度。 */
export function cosineFeatureMaps(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const [key, count] of small) {
    const other = large.get(key);
    if (other) dot += count * other;
  }
  if (dot === 0) return 0;
  let na = 0;
  let nb = 0;
  for (const v of a.values()) na += v * v;
  for (const v of b.values()) nb += v * v;
  if (na === 0 || nb === 0) return 0;
  return dot / Math.sqrt(na * nb);
}

/** 只使用节点 kind 的粗粒度图核（控制结构相似度），可指定 PDG 或 CFG 边。 */
export function wlStructuralSimilarity(
  a: NormalizedFunction,
  b: NormalizedFunction,
  iterations = 3,
  source: "pdg" | "cfg" = "pdg",
): number {
  return wlSimilarityWith(
    a,
    b,
    iterations,
    (n) => n.kind,
    (fn) => (source === "pdg" ? fn.pdgEdges : fn.cfgEdges),
  );
}

export function wlSimilarityWith(
  a: NormalizedFunction,
  b: NormalizedFunction,
  iterations: number,
  labelOf: NodeLabelFn,
  edgesOf: EdgeSourceFn,
): number {
  const ka = wlFeaturesWith(a, iterations, labelOf, edgesOf);
  const kb = wlFeaturesWith(b, iterations, labelOf, edgesOf);
  let dot = 0;
  for (const [key, count] of ka) {
    const other = kb.get(key);
    if (other) dot += count * other;
  }
  if (dot === 0) return 0;
  const na = Math.sqrt([...ka.values()].reduce((s, v) => s + v * v, 0));
  const nb = Math.sqrt([...kb.values()].reduce((s, v) => s + v * v, 0));
  if (na === 0 || nb === 0) return 0;
  return dot / (na * nb);
}

function wlFeaturesWith(
  fn: NormalizedFunction,
  iterations: number,
  labelOf: NodeLabelFn,
  edgesOf: EdgeSourceFn,
): Map<string, number> {
  const labels = new Map<string, string>();
  for (const n of fn.nodes) labels.set(n.id, labelOf(n));
  const adjacency = new Map<string, string[]>();
  for (const n of fn.nodes) adjacency.set(n.id, []);
  const addEdge = (from: string, to: string): void => {
    if (!adjacency.has(from) || !adjacency.has(to)) return;
    adjacency.get(from)!.push(to);
    adjacency.get(to)!.push(from);
  };
  for (const e of edgesOf(fn)) addEdge(e.from, e.to);

  const features = new Map<string, number>();
  const addCounts = (round: number): void => {
    for (const value of labels.values()) {
      const key = `${round}|${value}`;
      features.set(key, (features.get(key) ?? 0) + 1);
    }
  };

  addCounts(0);
  for (let round = 1; round <= iterations; round += 1) {
    const next = new Map<string, string>();
    for (const n of fn.nodes) {
      const neigh = (adjacency.get(n.id) ?? [])
        .map((id) => labels.get(id) ?? "")
        .sort();
      next.set(n.id, hashText(`${labels.get(n.id)}|${neigh.join(",")}`));
    }
    for (const [id, value] of next) labels.set(id, value);
    addCounts(round);
  }
  return features;
}
