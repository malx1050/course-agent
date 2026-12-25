import type { Node } from "web-tree-sitter";
import { parseCpp } from "./parser";
import { getFunctionName } from "./cfg";

export type DefectType =
  | "syntax"
  | "boundary"
  | "loop_control"
  | "variable_use"
  | "approach_deviation"
  | "structural_redundancy"
  | "missing_statement";

export interface PredictedDefect {
  type: DefectType;
  startLine: number;
  endLine: number;
  evidence: string;
  note: string;
  rule: string;
}

export interface DetectionResult {
  parseError: boolean;
  defects: PredictedDefect[];
  functions: Array<{ name: string; startLine: number; endLine: number }>;
}

const TYPE_NODES = new Set([
  "primitive_type",
  "type_identifier",
  "qualified_identifier",
  "template_type",
  "sized_type_specifier",
  "struct_specifier",
  "class_specifier",
  "enum_specifier",
  "union_specifier",
  "type_qualifier",
  "storage_class_specifier",
  "virtual",
  "explicit",
  "access_specifier",
  "namespace_identifier",
]);

const CONTAINER_TYPES = /vector|string|queue|stack|map|set|pair|deque|bitset|array|struct|class/i;

interface DeclRecord {
  name: string;
  nameNode: Node;
  typeText: string;
  hasInit: boolean;
  initNode: Node | null;
  isArray: boolean;
  sizeText: string | null;
  declarationNode: Node;
  functionNode: Node | null;
}

function lineOf(node: Node, end = false): number {
  return (end ? node.endPosition.row : node.startPosition.row) + 1;
}

function walk(node: Node, fn: (n: Node) => void): void {
  fn(node);
  for (const child of node.namedChildren) walk(child, fn);
}

function clip(text: string, max = 120): string {
  return text.replace(/\s+/g, " ").trim().slice(0, max);
}

function stripParens(text: string): string {
  let s = text.trim();
  let changed = true;
  while (changed && s.startsWith("(") && s.endsWith(")")) {
    changed = false;
    let depth = 0;
    let wraps = true;
    for (let i = 0; i < s.length; i += 1) {
      if (s[i] === "(") depth += 1;
      else if (s[i] === ")") depth -= 1;
      if (depth === 0 && i < s.length - 1) {
        wraps = false;
        break;
      }
    }
    if (wraps) {
      s = s.slice(1, -1).trim();
      changed = true;
    }
  }
  return s;
}

function nearestFunction(node: Node): Node | null {
  let p: Node | null = node.parent;
  while (p) {
    if (p.type === "function_definition") return p;
    p = p.parent;
  }
  return null;
}

function isInsidePreproc(node: Node): boolean {
  let p: Node | null = node.parent;
  while (p) {
    if (p.type === "preproc_include" || p.type === "preproc_def" || p.type === "preproc_function_def") return true;
    p = p.parent;
  }
  return false;
}

interface DeclaratorInfo {
  nameNode: Node | null;
  isArray: boolean;
  sizeText: string | null;
  hasInit: boolean;
  initNode: Node | null;
  isFunction: boolean;
}

function inspectDeclarator(node: Node, acc: DeclaratorInfo): void {
  switch (node.type) {
    case "init_declarator": {
      const d = node.childForFieldName("declarator");
      const v = node.childForFieldName("value");
      if (v) {
        acc.hasInit = true;
        acc.initNode = v;
      }
      if (d) inspectDeclarator(d, acc);
      return;
    }
    case "identifier":
      acc.nameNode = node;
      return;
    case "array_declarator": {
      acc.isArray = true;
      const size = node.childForFieldName("size");
      if (size) acc.sizeText = size.text;
      const d = node.childForFieldName("declarator");
      if (d) inspectDeclarator(d, acc);
      return;
    }
    case "pointer_declarator":
    case "reference_declarator":
    case "parenthesized_declarator":
    case "attributed_declarator": {
      const d = node.childForFieldName("declarator");
      if (d) inspectDeclarator(d, acc);
      return;
    }
    case "function_declarator":
      acc.isFunction = true;
      return;
    case "structured_binding_declarator":
      return;
    default: {
      const d = node.childForFieldName("declarator");
      if (d) inspectDeclarator(d, acc);
    }
  }
}

function collectDeclarations(root: Node): DeclRecord[] {
  const records: DeclRecord[] = [];
  for (const decl of root.descendantsOfType("declaration")) {
    const typeNode = decl.childForFieldName("type");
    const typeText = typeNode ? typeNode.text.replace(/\s+/g, " ") : "";
    const fn = nearestFunction(decl);
    for (const child of decl.namedChildren) {
      if (TYPE_NODES.has(child.type)) continue;
      const info: DeclaratorInfo = {
        nameNode: null,
        isArray: false,
        sizeText: null,
        hasInit: false,
        initNode: null,
        isFunction: false,
      };
      inspectDeclarator(child, info);
      if (!info.nameNode || info.isFunction) continue;
      records.push({
        name: info.nameNode.text,
        nameNode: info.nameNode,
        typeText,
        hasInit: info.hasInit,
        initNode: info.initNode,
        isArray: info.isArray,
        sizeText: info.sizeText,
        declarationNode: decl,
        functionNode: fn,
      });
    }
  }
  return records;
}

function identifierNodesIn(node: Node): Node[] {
  const result: Node[] = [];
  walk(node, (n) => {
    if (n.type === "identifier") result.push(n);
  });
  return result;
}

/** 判断某个标识符出现是否属于“写入”（赋值左值 / ++ / cin>> / scanf / getline）。 */
function isWriteUse(idNode: Node): boolean {
  let p: Node | null = idNode.parent;
  while (p) {
    if (p.type === "assignment_expression") {
      const left = p.childForFieldName("left");
      const right = p.childForFieldName("right");
      if (left && idNode.startIndex >= left.startIndex && idNode.endIndex <= left.endIndex) {
        const between = right
          ? p.text.slice(left.endIndex - p.startIndex, right.startIndex - p.startIndex)
          : p.text.slice(left.endIndex - p.startIndex);
        return between.trim() === "=";
      }
      return false;
    }
    if (p.type === "update_expression") return false;
    if (p.type === "call_expression") {
      const fn = p.childForFieldName("function");
      const fnText = fn ? fn.text.trim() : "";
      if (fnText === "scanf" || fnText === "fscanf" || fnText === "sscanf" || fnText.endsWith("cin")) return true;
      if (fnText.includes("getline")) return true;
      return false;
    }
    if (p.type === "binary_expression") {
      const left = p.childForFieldName("left");
      const right = p.childForFieldName("right");
      if (left && right) {
        const between = p.text.slice(left.endIndex - p.startIndex, right.startIndex - p.startIndex).trim();
        if (between === ">>" && idNode.startIndex >= right.startIndex) {
          let base: Node = p;
          while (base.type === "binary_expression") {
            const l = base.childForFieldName("left");
            if (!l) break;
            base = l;
          }
          const baseText = base.text.trim();
          if (baseText === "cin" || baseText === "std::cin" || baseText.endsWith("::cin")) return true;
        }
      }
    }
    if (p.type === "function_definition") break;
    p = p.parent;
  }
  return false;
}

function varModifiedIn(node: Node, name: string): boolean {
  let modified = false;
  const containsName = (n: Node): boolean => identifierNodesIn(n).some((id) => id.text === name);
  walk(node, (n) => {
    if (modified) return;
    if (n.type === "update_expression" && containsName(n)) {
      modified = true;
      return;
    }
    if (n.type === "assignment_expression") {
      const left = n.childForFieldName("left");
      if (left && containsName(left)) {
        modified = true;
        return;
      }
    }
    if (n.type === "call_expression") {
      const fn = n.childForFieldName("function");
      const t = fn ? fn.text.trim() : "";
      if ((t === "scanf" || t === "fscanf" || t === "sscanf" || t === "getline" || t.endsWith("getline")) && containsName(n)) {
        modified = true;
        return;
      }
    }
    if (n.type === "binary_expression") {
      const left = n.childForFieldName("left");
      const right = n.childForFieldName("right");
      if (left && right && containsName(right)) {
        const between = n.text.slice(left.endIndex - n.startIndex, right.startIndex - n.startIndex).trim();
        if (between === ">>") {
          let base: Node = n;
          while (base.type === "binary_expression") {
            const l = base.childForFieldName("left");
            if (!l) break;
            base = l;
          }
          const bt = base.text.trim();
          if (bt === "cin" || bt === "std::cin" || bt.endsWith("::cin")) {
            modified = true;
            return;
          }
        }
      }
    }
  });
  return modified;
}

function firstErrorLine(root: Node): number | null {
  let found: number | null = null;
  walk(root, (n) => {
    if (found !== null) return;
    if ((n.isError || n.isMissing) && !isInsidePreproc(n)) found = lineOf(n);
  });
  return found;
}

function containsIdentifier(node: Node, name: string): boolean {
  return identifierNodesIn(node).some((id) => id.text === name);
}

function parseLoopCondition(condText: string): { variable: string; op: string; bound: string } | null {
  const text = stripParens(condText).replace(/\s+/g, " ");
  const m = /^([A-Za-z_]\w*)\s*(<=|>=|<|>|!=)\s*(.+)$/.exec(text);
  if (!m) return null;
  return { variable: m[1], op: m[2], bound: m[3].trim() };
}

export async function detectDefects(source: string): Promise<DetectionResult> {
  const parsed = await parseCpp(source);
  const root = parsed.root;
  const defects: PredictedDefect[] = [];
  const push = (d: PredictedDefect): void => {
    const dup = defects.some(
      (x) => x.type === d.type && x.startLine === d.startLine && x.endLine === d.endLine && x.rule === d.rule,
    );
    if (!dup) defects.push(d);
  };

  const fnNodes = root.descendantsOfType("function_definition");
  const functions = fnNodes.map((fn) => ({
    name: getFunctionName(fn),
    startLine: lineOf(fn),
    endLine: lineOf(fn, true),
  }));

  // ---- syntax ----
  if (parsed.hasError) {
    const errLine = firstErrorLine(root) ?? 1;
    push({
      type: "syntax",
      startLine: errLine,
      endLine: errLine,
      evidence: "",
      note: "解析发现语法/结构错误",
      rule: "parse-error",
    });
  }

  const declarations = collectDeclarations(root);

  // 类型/数组表（按名字，简化作用域）
  const typeByName = new Map<string, string>();
  const arraysByName = new Map<string, { sizeText: string | null }>();
  for (const d of declarations) {
    if (!typeByName.has(d.name)) typeByName.set(d.name, d.typeText);
    if (d.isArray) arraysByName.set(d.name, { sizeText: d.sizeText });
  }

  // ---- 变量使用规则（unused / uninitialized）逐个函数 ----
  for (const fn of fnNodes) {
    const body = fn.childForFieldName("body");
    if (!body) continue;
    const ids = identifierNodesIn(body);
    const fnDecls = declarations.filter((d) => d.functionNode !== null && d.functionNode.id === fn.id);
    const declaredIdsHere = new Set(fnDecls.map((d) => d.nameNode.id));
    for (const decl of fnDecls) {
      const usages = ids
        .filter((id) => id.text === decl.name && !declaredIdsHere.has(id.id) && !isInsideNestedFunction(id, body))
        .sort((a, b) => a.startIndex - b.startIndex);
      if (usages.length === 0) {
        push({
          type: "structural_redundancy",
          startLine: lineOf(decl.declarationNode),
          endLine: lineOf(decl.declarationNode),
          evidence: clip(decl.declarationNode.text, 100),
          note: `变量 ${decl.name} 声明后未使用`,
          rule: "unused-variable",
        });
        continue;
      }
      const container = CONTAINER_TYPES.test(decl.typeText);
      if (!decl.hasInit && !decl.isArray && !container) {
        const firstUse = usages[0];
        if (!isWriteUse(firstUse)) {
          push({
            type: "variable_use",
            startLine: lineOf(decl.declarationNode),
            endLine: lineOf(firstUse),
            evidence: clip(decl.declarationNode.text, 80),
            note: `变量 ${decl.name} 未初始化即被读取`,
            rule: "uninitialized-use",
          });
        }
      }
    }
  }

  // ---- 条件中赋值 ----
  for (const assign of root.descendantsOfType("assignment_expression")) {
    let p: Node | null = assign.parent;
    let hit: Node | null = null;
    while (p) {
      if (p.type === "condition_clause") {
        hit = p;
        break;
      }
      if (["if_statement", "while_statement", "for_statement", "do_statement"].includes(p.type)) {
        const cond = p.childForFieldName("condition");
        if (cond && assign.startIndex >= cond.startIndex && assign.endIndex <= cond.endIndex) hit = cond;
        break;
      }
      p = p.parent;
    }
    if (hit) {
      push({
        type: "variable_use",
        startLine: lineOf(assign),
        endLine: lineOf(assign),
        evidence: clip(assign.text, 100),
        note: "条件中使用了赋值（=）而非比较（==）",
        rule: "assignment-in-condition",
      });
    }
  }

  // ---- scanf 格式与参数类型不一致 ----
  for (const call of root.descendantsOfType("call_expression")) {
    const fnNode = call.childForFieldName("function");
    if (!fnNode || fnNode.text.trim() !== "scanf") continue;
    const argsNode = call.childForFieldName("arguments");
    if (!argsNode) continue;
    const args = argsNode.namedChildren.filter((c) => c.type !== "comment");
    if (args.length < 2) continue;
    const formatNode = args[0];
    if (formatNode.type !== "string_literal") continue;
    const fmt = formatNode.text.replace(/^["']|["']$/g, "");
    const specs = fmt.match(/%[-+ 0#*]*\d*(?:\.\d+)?(?:hh|h|ll|l|L|z|j|t)?[diuoxXfFeEgGaAcspn]/g) ?? [];
    const valueArgs = args.slice(1);
    const n = Math.min(specs.length, valueArgs.length);
    for (let i = 0; i < n; i += 1) {
      const spec = specs[i];
      const argText = valueArgs[i].text.trim();
      const conv = spec[spec.length - 1];
      const isLongSpec = spec.includes("ll") || (spec.includes("l") && !spec.includes("ll"));
      let name = "";
      const cleaned = argText.replace(/^&/, "").trim();
      const idMatch = /^([A-Za-z_]\w*)/.exec(cleaned);
      if (idMatch) name = idMatch[1];
      if (!name) continue;
      const typeText = typeByName.get(name) ?? "";
      if (!typeText) continue;
      const typeIsInt = /(^|\s)(int|short|char|unsigned|signed|long long|long)(\s|$)/.test(typeText) || /\b(int|short|char)\b/.test(typeText);
      let mismatch = false;
      let note = "";
      if (conv === "d" || conv === "i" || conv === "u" || conv === "o" || conv === "x" || conv === "X") {
        if (/long long/.test(typeText) && !spec.includes("ll")) {
          mismatch = true;
          note = "%d 读入 long long";
        } else if (/(^|\s)long(\s|$)/.test(typeText) && !/long long/.test(typeText) && !spec.includes("l")) {
          mismatch = true;
          note = "%d 读入 long";
        } else if (/(^|\s)(int|short|char)(\s|$)/.test(typeText) && spec.includes("ll")) {
          mismatch = true;
          note = "%lld 读入 int";
        } else if (/double|float/.test(typeText)) {
          mismatch = true;
          note = "整型格式读入浮点变量";
        }
      } else if (conv === "f" || conv === "e" || conv === "g" || conv === "E" || conv === "G") {
        if (/double/.test(typeText) && !spec.includes("l")) {
          mismatch = true;
          note = "%f 读入 double（scanf 应为 %lf）";
        }
      } else if (conv === "s") {
        if (!/char/.test(typeText)) {
          mismatch = true;
          note = "%s 读入非 char 变量";
        }
      } else if (conv === "c") {
        if (!/char/.test(typeText)) {
          mismatch = true;
          note = "%c 读入非 char 变量";
        }
      }
      if (mismatch && typeIsInt) {
        push({
          type: "variable_use",
          startLine: lineOf(call),
          endLine: lineOf(call),
          evidence: clip(call.text, 100),
          note: `scanf 格式与变量类型不匹配：${note}`,
          rule: "scanf-format-mismatch",
        });
      }
    }
  }

  // ---- 循环控制 ----
  for (const node of root.descendantsOfType(["while_statement", "for_statement"])) {
    const body = node.childForFieldName("body");
    if (!body) continue;
    const cond = node.childForFieldName("condition");
    const condText = cond ? stripParens(cond.text) : "";
    // 无限循环：条件恒真且无 break/return
    const isTrueLoop = node.type === "while_statement"
      ? /^(true|1)$/.test(condText)
      : node.type === "for_statement" && (!cond || /^(true|1)$/.test(condText));
    if (isTrueLoop) {
      const hasExit = body.descendantsOfType("break_statement").length > 0 || body.descendantsOfType("return_statement").length > 0;
      if (!hasExit) {
        push({
          type: "loop_control",
          startLine: lineOf(node),
          endLine: lineOf(node),
          evidence: clip(node.text.slice(0, node.text.indexOf("{") >= 0 ? node.text.indexOf("{") : 80), 100),
          note: "恒真循环体中无 break/return，可能死循环",
          rule: "infinite-loop",
        });
      }
      continue;
    }
    if (!cond) continue;
    const parsedCond = parseLoopCondition(condText);
    if (!parsedCond) continue;
    const { variable } = parsedCond;
    const updatedInBody = varModifiedIn(body, variable);
    if (node.type === "while_statement") {
      if (!updatedInBody) {
        push({
          type: "loop_control",
          startLine: lineOf(node),
          endLine: lineOf(node),
          evidence: clip(cond?.text ?? "", 100),
          note: `while 条件变量 ${variable} 在循环体中未更新，可能死循环`,
          rule: "loop-var-not-updated",
        });
      }
    } else {
      const update = node.childForFieldName("update");
      const updateText = update ? update.text : "";
      const updatedInUpdate = new RegExp(`\\b${variable}\\b`).test(updateText);
      if (!updatedInBody && !updatedInUpdate) {
        push({
          type: "loop_control",
          startLine: lineOf(node),
          endLine: lineOf(node),
          evidence: clip(cond?.text ?? "", 100),
          note: `for 条件变量 ${variable} 既不在更新表达式也不在循环体中修改`,
          rule: "loop-var-not-updated",
        });
      }
      // 方向不一致：向小比较却递减 / 向大比较却递增
      const t = updateText.replace(/\s+/g, "");
      if (updatedInUpdate) {
        const down = new RegExp(`(^|[^+])${variable}--|--${variable}|${variable}-=|${variable}=${variable}-`).test(t);
        const up = new RegExp(`(^|[^-])${variable}\\+\\+|\\+\\+${variable}|${variable}\\+\\+|${variable}\\+=|${variable}=${variable}\\+`).test(t);
        if ((parsedCond.op === "<" || parsedCond.op === "<=") && down) {
          push({
            type: "loop_control",
            startLine: lineOf(node),
            endLine: lineOf(node),
            evidence: clip(updateText, 100),
            note: `循环条件向小比较，但 ${variable} 在递减，可能死循环`,
            rule: "loop-direction",
          });
        } else if ((parsedCond.op === ">" || parsedCond.op === ">=") && up) {
          push({
            type: "loop_control",
            startLine: lineOf(node),
            endLine: lineOf(node),
            evidence: clip(updateText, 100),
            note: `循环条件向大比较，但 ${variable} 在递增，可能死循环`,
            rule: "loop-direction",
          });
        }
      }
    }
  }

  // ---- if/else 两个分支文本完全相同 ----
  for (const ifNode of root.descendantsOfType("if_statement")) {
    const cons = ifNode.childForFieldName("consequence");
    const alt = ifNode.childForFieldName("alternative");
    if (!cons || !alt) continue;
    const altInner = alt.namedChildren.find((c) => c.type !== "comment");
    if (!altInner) continue;
    const a = cons.text.replace(/\s+/g, " ").trim();
    const b = altInner.text.replace(/\s+/g, " ").trim();
    if (a === b && a.length > 10) {
      push({
        type: "structural_redundancy",
        startLine: lineOf(cons),
        endLine: lineOf(altInner, true),
        evidence: clip(a, 100),
        note: "if 与 else 分支代码完全相同",
        rule: "duplicate-branch",
      });
    }
  }

  // ---- 不可达代码 ----
  for (const compound of root.descendantsOfType("compound_statement")) {
    const children = compound.namedChildren.filter((c) => c.type !== "comment");
    for (let i = 0; i < children.length; i += 1) {
      const t = children[i].type;
      if (t === "return_statement" || t === "break_statement" || t === "continue_statement") {
        const rest = children.slice(i + 1);
        if (rest.length > 0) {
          push({
            type: "structural_redundancy",
            startLine: lineOf(rest[0]),
            endLine: lineOf(rest[rest.length - 1], true),
            evidence: clip(rest[0].text, 100),
            note: `${t.replace("_statement", "")} 之后存在不可达代码`,
            rule: "unreachable-code",
          });
        }
        break;
      }
    }
  }

  // ---- 边界：常量下标越界 / 循环 <= 数组长度 ----
  const arrayInfo = new Map<string, string | null>();
  for (const d of declarations) {
    if (d.isArray) {
      arrayInfo.set(d.name, d.sizeText);
    } else if (/vector/i.test(d.typeText) && d.initNode && d.initNode.type === "argument_list") {
      const firstArg = d.initNode.namedChildren.find((c) => c.type !== "comment");
      if (firstArg) arrayInfo.set(d.name, firstArg.text);
    }
  }
  for (const sub of root.descendantsOfType("subscript_expression")) {
    const arg = sub.childForFieldName("argument");
    const indices = sub.childForFieldName("indices");
    if (!arg || !indices) continue;
    if (arg.type !== "identifier") continue;
    const arrName = arg.text;
    if (!arrayInfo.has(arrName)) continue;
    const sizeText = arrayInfo.get(arrName);
    if (!sizeText) continue;
    const idxRaw = indices.text.trim().replace(/^\[/, "").replace(/\]$/, "").trim();
    const idxClean = stripParens(idxRaw);
    if (/^-?\d+$/.test(idxClean)) {
      const k = Number(idxClean);
      if (k < 0) {
        push({
          type: "boundary",
          startLine: lineOf(sub),
          endLine: lineOf(sub),
          evidence: clip(sub.text, 100),
          note: `数组 ${arrName} 使用负下标 ${k}`,
          rule: "negative-index",
        });
      } else if (/^\d+$/.test(sizeText.trim()) && k >= Number(sizeText.trim())) {
        push({
          type: "boundary",
          startLine: lineOf(sub),
          endLine: lineOf(sub),
          evidence: clip(sub.text, 100),
          note: `数组 ${arrName}[${sizeText}] 访问下标 ${k} 越界`,
          rule: "constant-index-oob",
        });
      }
    }
  }

  for (const node of root.descendantsOfType(["for_statement", "while_statement"])) {
    const cond = node.childForFieldName("condition");
    const body = node.childForFieldName("body");
    if (!cond || !body) continue;
    const text = stripParens(cond.text).replace(/\s+/g, " ");
    const m = /^([A-Za-z_]\w*)\s*<=\s*(.+)$/.exec(text);
    if (!m) continue;
    const loopVar = m[1];
    const bound = m[2].trim();
    // 找与 bound 同名的数组（数组大小等于循环上界）
    const arr = [...arrayInfo.entries()].find(([, size]) => size && size.trim() === bound);
    if (!arr) continue;
    const [arrName] = arr;
    for (const sub of body.descendantsOfType("subscript_expression")) {
      const arg = sub.childForFieldName("argument");
      const indices = sub.childForFieldName("indices");
      if (!arg || !indices) continue;
      if (arg.type === "identifier" && arg.text === arrName && containsIdentifier(indices, loopVar)) {
        push({
          type: "boundary",
          startLine: lineOf(node),
          endLine: lineOf(sub),
          evidence: clip(`loop to ${bound} / ${sub.text}`, 100),
          note: `循环使用 <= ${bound}，可能越界访问 ${arrName}`,
          rule: "loop-bound-array-size",
        });
        break;
      }
    }
  }

  defects.sort((a, b) => a.startLine - b.startLine || a.type.localeCompare(b.type));
  return { parseError: parsed.hasError, defects, functions };
}

function isInsideNestedFunction(node: Node, outerBody: Node): boolean {
  let p: Node | null = node.parent;
  while (p) {
    if (p.id === outerBody.id) return false;
    if (p.type === "function_definition" || p.type === "lambda_expression") return true;
    p = p.parent;
  }
  return false;
}
