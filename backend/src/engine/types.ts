/** M1 表示层的公共类型：语句级 CFG 与 PDG。 */

export interface SourceSpan {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

export type CfgNodeKind =
  | "entry"
  | "exit"
  | "statement"
  | "condition"
  | "loop"
  | "switch"
  | "case"
  | "merge"
  | "return"
  | "break"
  | "continue";

export interface CfgNode {
  id: string;
  kind: CfgNodeKind;
  /** 源片段（压缩空白后截断），用于证据展示。 */
  label: string;
  startLine: number;
  endLine: number;
  defs: string[];
  uses: string[];
}

export type CfgEdgeKind =
  | "seq"
  | "true"
  | "false"
  | "loop"
  | "break"
  | "continue"
  | "return"
  | "switch"
  | "fallthrough"
  | "entry"
  | "exit";

export interface CfgEdge {
  from: string;
  to: string;
  kind: CfgEdgeKind;
}

export interface ControlFlowGraph {
  functionName: string;
  nodes: CfgNode[];
  edges: CfgEdge[];
  entry: string;
  exit: string;
}

export interface PdgEdge {
  from: string;
  to: string;
  kind: "control" | "data";
  variable?: string;
}

export interface ProgramDependencyGraph {
  nodes: string[];
  edges: PdgEdge[];
}

export interface FunctionAnalysis {
  name: string;
  span: SourceSpan;
  cfg: ControlFlowGraph;
  pdg: ProgramDependencyGraph;
}

export interface AnalysisDiagnostics {
  functionCount: number;
  cfgNodeCount: number;
  cfgEdgeCount: number;
  dataEdges: number;
  controlEdges: number;
  /** tree-sitter 报错节点数量（除根 hasError 之外的粗略计数）。 */
  errorNodeCount: number;
  macroCount: number;
  expandedCount: number;
}

export interface AnalysisResult {
  hasParseError: boolean;
  functions: FunctionAnalysis[];
  diagnostics: AnalysisDiagnostics;
}
