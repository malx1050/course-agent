import type { CfgNode, ControlFlowGraph, PdgEdge, ProgramDependencyGraph } from "./types";

const KEY_SEP = "\u0000";

/**
 * 由语句级 CFG 构建 PDG：
 * - 控制依赖：后支配树，Y 属于 pdom(S)\pdom(X) 且 S 为 X 的后继 → Y cdep X；
 * - 数据依赖：基于按变量的到达定义（may）分析，定义点 → 使用点。
 */
export function buildPdg(cfg: ControlFlowGraph): ProgramDependencyGraph {
  const nodeMap = new Map<string, CfgNode>();
  for (const n of cfg.nodes) nodeMap.set(n.id, n);

  const succ = new Map<string, Set<string>>();
  const pred = new Map<string, Set<string>>();
  for (const n of cfg.nodes) {
    succ.set(n.id, new Set());
    pred.set(n.id, new Set());
  }
  for (const e of cfg.edges) {
    if (!nodeMap.has(e.from) || !nodeMap.has(e.to)) continue;
    succ.get(e.from)!.add(e.to);
    pred.get(e.to)!.add(e.from);
  }

  // 可达节点
  const reachable = new Set<string>();
  const stack = [cfg.entry];
  while (stack.length) {
    const id = stack.pop()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    for (const s of succ.get(id)!) if (!reachable.has(s)) stack.push(s);
  }

  // 后支配集合（只对可达节点计算）
  const reachIds = [...reachable];
  const pdom = new Map<string, Set<string>>();
  for (const id of reachIds) pdom.set(id, new Set(reachIds));
  pdom.set(cfg.exit, new Set([cfg.exit]));

  let changed = true;
  let guard = 0;
  while (changed && guard < 1000) {
    changed = false;
    guard += 1;
    for (const id of reachIds) {
      if (id === cfg.exit) continue;
      const successors = [...succ.get(id)!].filter((s) => reachable.has(s));
      let next: Set<string>;
      if (successors.length === 0) {
        next = new Set([id]);
      } else {
        next = new Set(pdom.get(successors[0])!);
        for (let i = 1; i < successors.length; i += 1) {
          const other = pdom.get(successors[i])!;
          for (const x of [...next]) if (!other.has(x)) next.delete(x);
        }
        next.add(id);
      }
      const current = pdom.get(id)!;
      if (next.size !== current.size || [...next].some((x) => !current.has(x))) {
        pdom.set(id, next);
        changed = true;
      }
    }
  }

  const edges: PdgEdge[] = [];
  const seen = new Set<string>();
  const addPdgEdge = (from: string, to: string, kind: "control" | "data", variable?: string): void => {
    if (from === to) return;
    const key = `${from}|${to}|${kind}|${variable ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push(variable ? { from, to, kind, variable } : { from, to, kind });
  };

  // 控制依赖
  for (const x of reachIds) {
    const pdomX = pdom.get(x)!;
    for (const s of succ.get(x)!) {
      if (!reachable.has(s)) continue;
      for (const y of pdom.get(s)!) {
        if (y === x) continue;
        if (!pdomX.has(y)) addPdgEdge(x, y, "control");
      }
    }
  }

  // 到达定义（IN/OUT 用 "节点ID\0变量" 字符串集合表示）
  const inSets = new Map<string, Set<string>>();
  const outSets = new Map<string, Set<string>>();
  for (const id of reachIds) {
    inSets.set(id, new Set());
    outSets.set(id, new Set());
  }

  const applyOut = (id: string, input: Set<string>): Set<string> => {
    const node = nodeMap.get(id)!;
    const defined = new Set(node.defs);
    const result = new Set<string>();
    for (const item of input) {
      const sep = item.indexOf(KEY_SEP);
      const variable = sep >= 0 ? item.slice(sep + 1) : item;
      if (!defined.has(variable)) result.add(item);
    }
    for (const d of node.defs) result.add(`${id}${KEY_SEP}${d}`);
    return result;
  };

  let dfChanged = true;
  guard = 0;
  while (dfChanged && guard < 2000) {
    dfChanged = false;
    guard += 1;
    for (const id of reachIds) {
      const input = new Set<string>();
      for (const p of pred.get(id)!) {
        if (!reachable.has(p)) continue;
        for (const item of outSets.get(p)!) input.add(item);
      }
      const currentIn = inSets.get(id)!;
      if (input.size !== currentIn.size || [...input].some((x) => !currentIn.has(x))) {
        inSets.set(id, input);
        dfChanged = true;
      }
      const nextOut = applyOut(id, inSets.get(id)!);
      const currentOut = outSets.get(id)!;
      if (nextOut.size !== currentOut.size || [...nextOut].some((x) => !currentOut.has(x))) {
        outSets.set(id, nextOut);
        dfChanged = true;
      }
    }
  }

  // 数据依赖：使用点的每个到达定义
  for (const id of reachIds) {
    const node = nodeMap.get(id)!;
    for (const variable of node.uses) {
      for (const item of inSets.get(id)!) {
        const sep = item.indexOf(KEY_SEP);
        const defNode = item.slice(0, sep);
        const defVar = item.slice(sep + 1);
        if (defVar === variable && defNode !== id && nodeMap.has(defNode)) {
          addPdgEdge(defNode, id, "data", variable);
        }
      }
    }
  }

  return {
    nodes: cfg.nodes.map((n) => n.id),
    edges,
  };
}
