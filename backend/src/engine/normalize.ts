import type { CfgEdge, CfgNode, ControlFlowGraph, ProgramDependencyGraph } from "./types";

/**
 * M2 归一化：
 * - 变量 α-重命名（按函数内首次出现顺序）
 * - 语句形状标签（数值→#、字符串→"S"，用于 WL 图核）
 * - 循环行程数符号归一化（i<n 与 i<=n-1 等价；保留 off-by-one 差异）
 */

export interface NormalizedNode {
  id: string;
  kind: string;
  /** α-重命名后的文本（保留常量，供证据/调试） */
  label: string;
  /** 归一化后的形状标签（WL 图核用） */
  shape: string;
  startLine: number;
  endLine: number;
  defs: string[];
  uses: string[];
  tripKey?: string;
}

export interface NormalizedFunction {
  name: string;
  nodes: NormalizedNode[];
  cfgEdges: CfgEdge[];
  pdgEdges: ProgramDependencyGraph["edges"];
  renaming: Record<string, string>;
  tripSignatures: Record<string, string>;
}

const IDENT_START = /[A-Za-z_]/;
const IDENT_CHAR = /[A-Za-z0-9_]/;

/** 替换文本中的标识符（跳过字符串/字符/注释）。 */
export function renameIdentifiers(text: string, map: Record<string, string>): string {
  let out = "";
  let i = 0;
  let state: "normal" | "line" | "block" | "string" | "char" = "normal";
  while (i < text.length) {
    const ch = text[i];
    if (state === "line") {
      out += ch;
      i += 1;
      if (ch === "\n") state = "normal";
      continue;
    }
    if (state === "block") {
      out += ch;
      i += 1;
      if (ch === "*" && text[i] === "/") {
        out += "/";
        i += 1;
        state = "normal";
      }
      continue;
    }
    if (state === "string" || state === "char") {
      out += ch;
      i += 1;
      if (ch === "\\" && i < text.length) {
        out += text[i];
        i += 1;
      } else if ((state === "string" && ch === '"') || (state === "char" && ch === "'")) {
        state = "normal";
      }
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      out += "//";
      i += 2;
      state = "line";
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      out += "/*";
      i += 2;
      state = "block";
      continue;
    }
    if (ch === '"') {
      out += ch;
      i += 1;
      state = "string";
      continue;
    }
    if (ch === "'") {
      out += ch;
      i += 1;
      state = "char";
      continue;
    }
    if (IDENT_START.test(ch)) {
      let j = i + 1;
      while (j < text.length && IDENT_CHAR.test(text[j])) j += 1;
      const token = text.slice(i, j);
      out += map[token] ?? token;
      i = j;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/** 形状标签：数字→#，字符串/字符字面量→占位符，压缩空白。 */
export function generalizeLabel(label: string): string {
  let out = "";
  let i = 0;
  while (i < label.length) {
    const ch = label[i];
    if (ch === '"') {
      // 字符串
      let j = i + 1;
      while (j < label.length) {
        if (label[j] === "\\") {
          j += 2;
          continue;
        }
        if (label[j] === '"') {
          j += 1;
          break;
        }
        j += 1;
      }
      out += '"S"';
      i = j;
      continue;
    }
    if (ch === "'") {
      let j = i + 1;
      while (j < label.length) {
        if (label[j] === "\\") {
          j += 2;
          continue;
        }
        if (label[j] === "'") {
          j += 1;
          break;
        }
        j += 1;
      }
      out += "'C'";
      i = j;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let j = i + 1;
      while (j < label.length && /[A-Za-z0-9_.']/.test(label[j])) j += 1;
      out += "#";
      i = j;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out.replace(/\s+/g, " ").trim();
}

function stripOuterParens(text: string): string {
  let s = text.trim();
  let changed = true;
  while (changed && s.startsWith("(") && s.endsWith(")")) {
    changed = false;
    let depth = 0;
    let wrapsAll = true;
    for (let i = 0; i < s.length; i += 1) {
      if (s[i] === "(") depth += 1;
      else if (s[i] === ")") depth -= 1;
      if (depth === 0 && i < s.length - 1) {
        wrapsAll = false;
        break;
      }
    }
    if (wrapsAll) {
      s = s.slice(1, -1).trim();
      changed = true;
    }
  }
  return s;
}

function splitTopLevel(text: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
    if (ch === sep && depth === 0) {
      parts.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  parts.push(cur);
  return parts;
}

interface ExprForm {
  text: string;
  offset: number;
}

function parseBoundExpr(exprRaw: string): ExprForm {
  const expr = stripOuterParens(exprRaw).replace(/\s+/g, "");
  const idWithOffset = /^([A-Za-z_]\w*)(?:([+-])(\d+))?$/.exec(expr);
  if (idWithOffset) {
    const offset = idWithOffset[3] ? Number(idWithOffset[3]) * (idWithOffset[2] === "-" ? -1 : 1) : 0;
    return { text: idWithOffset[1], offset };
  }
  if (/^\d+$/.test(expr)) return { text: "", offset: Number(expr) };
  return { text: expr, offset: 0 };
}

function formatTrip(form: ExprForm): string {
  if (!form.text) return String(form.offset);
  if (form.offset === 0) return form.text;
  return form.offset > 0 ? `${form.text}+${form.offset}` : `${form.text}${form.offset}`;
}

function parseStep(varName: string, updateRaw: string): number | null {
  const u = updateRaw.replace(/\s+/g, "");
  const v = varName.replace(/\s+/g, "");
  if (u === `${v}++` || u === `++${v}`) return 1;
  if (u === `${v}--` || u === `--${v}`) return -1;
  let m = new RegExp(`^${v}\\+=(\\d+)$`).exec(u);
  if (m) return Number(m[1]);
  m = new RegExp(`^${v}-=(\\d+)$`).exec(u);
  if (m) return -Number(m[1]);
  m = new RegExp(`^${v}=${v}\\+(\\d+)$`).exec(u);
  if (m) return Number(m[1]);
  m = new RegExp(`^${v}=${v}-(\\d+)$`).exec(u);
  if (m) return -Number(m[1]);
  return null;
}

/**
 * 从循环头文本推导行程数（trip count）的符号规范形式。
 * 返回如 "n"（i<n 与 i<=n-1 都归约到 n）、"n-1"（i<n-1）、"n+1"（i<=n）等。
 */
export function deriveTripSignature(rawLabel: string): string | null {
  const label = rawLabel.replace(/\s+/g, " ").trim();
  let inner = "";
  let isFor = false;
  if (label.startsWith("for") && label.includes("(")) {
    isFor = true;
    const start = label.indexOf("(");
    const end = label.lastIndexOf(")");
    if (end <= start) return null;
    inner = label.slice(start + 1, end).trim();
    if (!inner.includes(";")) return null;
  } else if (label.startsWith("while") && label.includes("(")) {
    const start = label.indexOf("(");
    const end = label.lastIndexOf(")");
    if (end <= start) return null;
    inner = label.slice(start + 1, end).trim();
  } else {
    return null;
  }

  let init = "";
  let cond = inner;
  let update = "";
  if (isFor) {
    // tree-sitter 的声明节点文本可能自带结尾分号，过滤空段
    const parts = splitTopLevel(inner, ";")
      .map((p) => p.trim())
      .filter((p) => p.length > 0);
    if (parts.length < 2) return null;
    init = parts[0] ?? "";
    cond = parts[1] ?? "";
    update = parts[2] ?? "";
    if (!init) return null;
  }

  // 初始化：var = start
  let varName: string | null = null;
  let startExpr = "";
  if (isFor) {
    const initMatch = /^(?:[A-Za-z_]\w*\s+)*([A-Za-z_]\w*)\s*=\s*([^,]+)$/.exec(init);
    if (!initMatch) return null;
    varName = initMatch[1];
    startExpr = stripOuterParens(initMatch[2]);
    if (!/^\d+$/.test(startExpr.replace(/\s+/g, ""))) {
      // 起点非常量：暂不归一化
      return null;
    }
  }

  // 条件：var op bound 或 bound op var
  const condClean = cond.replace(/\s+/g, " ");
  let op: string | null = null;
  let bound = "";
  const fwd = /^([A-Za-z_]\w*)\s*(<=|>=|<|>|!=)\s*(.+)$/.exec(condClean);
  const rev = /^(.+?)\s*(<=|>=|<|>|!=)\s*([A-Za-z_]\w*)$/.exec(condClean);
  if (fwd && (!varName || fwd[1] === varName)) {
    varName = varName ?? fwd[1];
    op = fwd[2];
    bound = fwd[3];
  } else if (rev && (!varName || rev[3] === varName)) {
    varName = varName ?? rev[3];
    const invert: Record<string, string> = { "<": ">", "<=": ">=", ">": "<", ">=": "<=", "!=": "!=" };
    op = invert[rev[2]];
    bound = rev[1];
  } else {
    return null;
  }

  let step: number;
  if (isFor) {
    const parsedStep = parseStep(varName, update);
    if (parsedStep === null) return null;
    step = parsedStep;
  } else {
    // while：从标签无法看到更新语句，默认以步长 1 的递增循环建模
    step = 1;
  }
  if (step === 0) return null;
  if (op === "!=") op = step > 0 ? "<" : ">";

  const startNumber = Number(startExpr.replace(/\s+/g, ""));
  const boundForm = parseBoundExpr(bound);
  const delta = step > 0
    ? (op === "<=" ? 1 : 0)
    : (op === ">=" ? 1 : 0);
  // 行程数 = (bound - start + delta) 或 (start - bound + delta)
  let offset: number;
  if (step > 0) offset = boundForm.offset + delta - startNumber;
  else offset = -boundForm.offset + delta + startNumber;
  return formatTrip({ text: boundForm.text, offset });
}

/** 把 CFG/PDG 归一化为可比较的函数表示。 */
export function normalizeFunction(cfg: ControlFlowGraph, pdg: ProgramDependencyGraph): NormalizedFunction {
  const renaming: Record<string, string> = {};
  let counter = 0;
  const getRenamed = (name: string): string => {
    if (!(name in renaming)) {
      counter += 1;
      renaming[name] = `v${counter}`;
    }
    return renaming[name];
  };
  for (const node of cfg.nodes) {
    for (const name of node.defs) getRenamed(name);
    for (const name of node.uses) getRenamed(name);
  }

  const tripSignatures: Record<string, string> = {};
  const nodes: NormalizedNode[] = cfg.nodes.map((node: CfgNode) => {
    const renamedLabel = renameIdentifiers(node.label, renaming);
    const tripKey = deriveTripSignature(renamedLabel) ?? undefined;
    let shape: string;
    if (tripKey !== undefined && /^(for|while)\b/.test(node.label)) {
      shape = `${node.label.startsWith("for") ? "for" : "while"}#trip:${tripKey}`;
      tripSignatures[node.id] = tripKey;
    } else {
      shape = generalizeLabel(renamedLabel);
    }
    return {
      id: node.id,
      kind: node.kind,
      label: renamedLabel,
      shape,
      startLine: node.startLine,
      endLine: node.endLine,
      defs: node.defs.map(getRenamed).sort(),
      uses: node.uses.map(getRenamed).sort(),
      tripKey,
    };
  });

  return {
    name: cfg.functionName,
    nodes,
    cfgEdges: cfg.edges,
    pdgEdges: pdg.edges,
    renaming,
    tripSignatures,
  };
}
