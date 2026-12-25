import type { Node } from "web-tree-sitter";
import type {
  CfgEdge,
  CfgEdgeKind,
  CfgNode,
  CfgNodeKind,
  ControlFlowGraph,
  FunctionAnalysis,
  ProgramDependencyGraph,
} from "./types";
import { collectDeclaredNames, collectDefUse } from "./variables";
import { buildPdg } from "./pdg";

interface FlowEdge {
  from: string;
  kind: CfgEdgeKind;
}

type Incoming = FlowEdge[];

interface LoopContext {
  breakTo: string | null;
  continueTo: string | null;
}

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function row(node: Node, end = false): number {
  return (end ? node.endPosition.row : node.startPosition.row) + 1;
}

export function getFunctionName(fn: Node): string {
  const declarator = fn.childForFieldName("declarator");
  if (!declarator) return "<anonymous>";
  const found: string[] = [];
  const walk = (n: Node): void => {
    if (n.type === "identifier" || n.type === "field_identifier" || n.type === "operator_name" || n.type === "destructor_name") {
      found.push(n.text);
    }
    for (const ch of n.namedChildren) {
      if (ch.type === "parameter_list" || ch.type === "template_argument_list") continue;
      walk(ch);
    }
  };
  walk(declarator);
  return found.length ? found[found.length - 1] : "<anonymous>";
}

export function collectFunctionDefs(root: Node): Node[] {
  const result: Node[] = [];
  const walk = (n: Node): void => {
    if (n.type === "function_definition") result.push(n);
    for (const ch of n.namedChildren) walk(ch);
  };
  walk(root);
  return result;
}

interface BuiltCfg {
  cfg: ControlFlowGraph;
}

export function buildFunctionCfg(fn: Node, index: number, globalDefs: string[]): BuiltCfg {
  const name = getFunctionName(fn);
  const nodes: CfgNode[] = [];
  const edges: CfgEdge[] = [];
  let counter = 0;
  const nextId = (): string => `f${index}_n${counter++}`;

  const addNode = (
    kind: CfgNodeKind,
    label: string,
    startLine: number,
    endLine: number,
    defs: string[] = [],
    uses: string[] = [],
  ): string => {
    const id = nextId();
    nodes.push({
      id,
      kind,
      label: collapse(label).slice(0, 180),
      startLine,
      endLine,
      defs,
      uses,
    });
    return id;
  };
  const addEdge = (from: string, to: string, kind: CfgEdgeKind): void => {
    edges.push({ from, to, kind });
  };
  const link = (incoming: Incoming, to: string): void => {
    for (const inc of incoming) addEdge(inc.from, to, inc.kind);
  };
  const out = (id: string): Incoming => [{ from: id, kind: "seq" }];

  const entryId = addNode("entry", `<entry ${name}>`, row(fn), row(fn), globalDefs, []);
  const exitId = addNode("exit", "<exit>", row(fn, true), row(fn, true), [], []);

  const simple = (node: Node, kind: CfgNodeKind, label?: string): string => {
    const du = collectDefUse(node);
    return addNode(kind, label ?? node.text, row(node), row(node, true), du.defs, du.uses);
  };

  const buildBranch = (node: Node | null, incoming: Incoming, ctx: LoopContext): Incoming =>
    node ? buildStatement(node, incoming, ctx) : incoming;

  function buildIf(node: Node, incoming: Incoming, ctx: LoopContext): Incoming {
    const cond = node.childForFieldName("condition");
    const du = cond ? collectDefUse(cond) : { defs: [], uses: [] };
    const condId = addNode(
      "condition",
      cond ? `if (${collapse(cond.text)})` : "if",
      row(node),
      cond ? row(cond, true) : row(node),
      du.defs,
      du.uses,
    );
    link(incoming, condId);
    const consequence = node.childForFieldName("consequence");
    const thenOut = buildBranch(consequence, [{ from: condId, kind: "true" }], ctx);
    const alternative = node.childForFieldName("alternative");
    let elseOut: Incoming;
    if (alternative) {
      const inner = alternative.namedChildren.find((c) => c.type !== "comment") ?? null;
      elseOut = buildBranch(inner, [{ from: condId, kind: "false" }], ctx);
    } else {
      elseOut = [{ from: condId, kind: "false" }];
    }
    return [...thenOut, ...elseOut];
  }

  function buildLoop(
    node: Node,
    incoming: Incoming,
    ctx: LoopContext,
    kind: "condition" | "loop",
    label: string,
    defs: string[],
    uses: string[],
    endLine: number,
  ): Incoming {
    const headerId = addNode(kind, label, row(node), endLine, defs, uses);
    const exitId = addNode("merge", "<loop-exit>", row(node), row(node), [], []);
    link(incoming, headerId);
    addEdge(headerId, exitId, "false");
    const body = node.childForFieldName("body");
    const innerCtx: LoopContext = { breakTo: exitId, continueTo: headerId };
    const bodyOut = buildBranch(body, [{ from: headerId, kind: "true" }], innerCtx);
    for (const o of bodyOut) addEdge(o.from, headerId, "loop");
    return [{ from: exitId, kind: "seq" }];
  }

  function buildFor(node: Node, incoming: Incoming, ctx: LoopContext): Incoming {
    const init = node.childForFieldName("initializer");
    const cond = node.childForFieldName("condition");
    const update = node.childForFieldName("update");
    const parts = [init, cond, update].filter((x): x is Node => Boolean(x));
    const defs = new Set<string>();
    const uses = new Set<string>();
    for (const part of parts) {
      const du = collectDefUse(part);
      du.defs.forEach((d) => defs.add(d));
      du.uses.forEach((u) => uses.add(u));
    }
    const label = `for (${parts.map((p) => collapse(p.text)).join("; ")})`;
    const endLine = cond ? row(cond, true) : row(node);
    return buildLoop(node, incoming, ctx, "loop", label, [...defs].sort(), [...uses].sort(), endLine);
  }

  function buildForRange(node: Node, incoming: Incoming, ctx: LoopContext): Incoming {
    const declarator = node.childForFieldName("declarator");
    const right = node.childForFieldName("right");
    const defs = declarator ? collectDeclaredNames(declarator) : [];
    const du = right ? collectDefUse(right) : { defs: [], uses: [] };
    const label = `for (${declarator ? collapse(declarator.text) : ""} : ${right ? collapse(right.text) : ""})`;
    return buildLoop(node, incoming, ctx, "loop", label, defs, du.uses, row(node));
  }

  function buildWhile(node: Node, incoming: Incoming, ctx: LoopContext): Incoming {
    const cond = node.childForFieldName("condition");
    const du = cond ? collectDefUse(cond) : { defs: [], uses: [] };
    const label = `while (${cond ? collapse(cond.text) : ""})`;
    return buildLoop(node, incoming, ctx, "condition", label, du.defs, du.uses, cond ? row(cond, true) : row(node));
  }

  function buildDo(node: Node, incoming: Incoming, ctx: LoopContext): Incoming {
    const cond = node.childForFieldName("condition");
    const body = node.childForFieldName("body");
    const du = cond ? collectDefUse(cond) : { defs: [], uses: [] };
    const condId = addNode(
      "condition",
      `while (${cond ? collapse(cond.text) : ""})`,
      row(node),
      cond ? row(cond, true) : row(node),
      du.defs,
      du.uses,
    );
    const exitId = addNode("merge", "<loop-exit>", row(node), row(node), [], []);
    addEdge(condId, exitId, "false");
    const innerCtx: LoopContext = { breakTo: exitId, continueTo: condId };
    const bodyIn: Incoming = [...incoming, { from: condId, kind: "true" }];
    const bodyOut = buildBranch(body, bodyIn, innerCtx);
    for (const o of bodyOut) addEdge(o.from, condId, "loop");
    return [{ from: exitId, kind: "seq" }];
  }

  function buildSwitch(node: Node, incoming: Incoming, ctx: LoopContext): Incoming {
    const cond = node.childForFieldName("condition");
    const du = cond ? collectDefUse(cond) : { defs: [], uses: [] };
    const headerId = addNode(
      "switch",
      `switch (${cond ? collapse(cond.text) : ""})`,
      row(node),
      cond ? row(cond, true) : row(node),
      du.defs,
      du.uses,
    );
    const exitId = addNode("merge", "<switch-exit>", row(node), row(node), [], []);
    link(incoming, headerId);
    addEdge(headerId, exitId, "false");
    const body = node.childForFieldName("body");
    const cases = body ? body.namedChildren.filter((c) => c.type === "case_statement") : [];
    const innerCtx: LoopContext = { breakTo: exitId, continueTo: ctx.continueTo };
    let fallThrough: Incoming = [];
    for (const caseNode of cases) {
      const value = caseNode.childForFieldName("value");
      const valueDu = value ? collectDefUse(value) : { defs: [], uses: [] };
      const caseId = addNode(
        "case",
        value ? `case ${collapse(value.text)}:` : "default:",
        row(caseNode),
        row(caseNode),
        [],
        valueDu.uses,
      );
      addEdge(headerId, caseId, "switch");
      for (const inc of fallThrough) addEdge(inc.from, caseId, "fallthrough");
      const stmts = caseNode.namedChildren.filter((c) => c !== value);
      let flow: Incoming = [{ from: caseId, kind: "seq" }];
      for (const st of stmts) {
        if (st.type === "comment") continue;
        flow = buildStatement(st, flow, innerCtx);
      }
      fallThrough = flow;
    }
    for (const inc of fallThrough) addEdge(inc.from, exitId, "seq");
    return [{ from: exitId, kind: "seq" }];
  }

  function buildStatement(node: Node, incoming: Incoming, ctx: LoopContext): Incoming {
    switch (node.type) {
      case "compound_statement": {
        let cur = incoming;
        for (const ch of node.namedChildren) {
          if (ch.type === "comment") continue;
          cur = buildStatement(ch, cur, ctx);
        }
        return cur;
      }
      case "empty_statement":
        return incoming;
      case "expression_statement":
      case "declaration":
      case "using_declaration":
      case "type_definition":
      case "alias_declaration":
      case "labeled_statement":
      case "goto_statement": {
        const id = simple(node, "statement");
        link(incoming, id);
        return out(id);
      }
      case "return_statement": {
        const id = simple(node, "return");
        link(incoming, id);
        addEdge(id, exitId, "return");
        return [];
      }
      case "break_statement": {
        const id = simple(node, "break");
        link(incoming, id);
        if (ctx.breakTo) addEdge(id, ctx.breakTo, "break");
        return [];
      }
      case "continue_statement": {
        const id = simple(node, "continue");
        link(incoming, id);
        if (ctx.continueTo) addEdge(id, ctx.continueTo, "continue");
        return [];
      }
      case "if_statement":
        return buildIf(node, incoming, ctx);
      case "for_statement":
        return buildFor(node, incoming, ctx);
      case "for_range_loop":
        return buildForRange(node, incoming, ctx);
      case "while_statement":
        return buildWhile(node, incoming, ctx);
      case "do_statement":
        return buildDo(node, incoming, ctx);
      case "switch_statement":
        return buildSwitch(node, incoming, ctx);
      case "function_definition":
        return incoming;
      default: {
        const id = simple(node, "statement");
        link(incoming, id);
        return out(id);
      }
    }
  }

  const body = fn.childForFieldName("body");
  const startIn: Incoming = [{ from: entryId, kind: "entry" }];
  const bodyOut = body ? buildStatement(body, startIn, { breakTo: null, continueTo: null }) : startIn;
  if (bodyOut.length === 0) {
    // 所有路径都在 return 处结束；仍补一条 entry->exit 使图连通（仅用于图算法）
  }
  for (const o of bodyOut) addEdge(o.from, exitId, "exit");

  const cfg: ControlFlowGraph = {
    functionName: name,
    nodes,
    edges,
    entry: entryId,
    exit: exitId,
  };
  return { cfg };
}

export function buildFunctionAnalysis(fn: Node, index: number, globalDefs: string[]): FunctionAnalysis {
  const { cfg } = buildFunctionCfg(fn, index, globalDefs);
  const pdg: ProgramDependencyGraph = buildPdg(cfg);
  return {
    name: cfg.functionName,
    span: {
      startLine: row(fn),
      startColumn: fn.startPosition.column,
      endLine: row(fn, true),
      endColumn: fn.endPosition.column,
    },
    cfg,
    pdg,
  };
}
