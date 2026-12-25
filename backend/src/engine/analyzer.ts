import { parseCpp } from "./parser";
import { buildFunctionAnalysis, collectFunctionDefs } from "./cfg";
import { collectGlobalDefs, collectParameterNames } from "./variables";
import type { AnalysisResult, FunctionAnalysis } from "./types";

/**
 * 对一份 C++ 源码做 M1 分析：AST 解析 + 每函数 CFG/PDG。
 * 解析失败不抛异常，返回 hasParseError 与已构建部分。
 */
export async function analyzeSource(code: string): Promise<AnalysisResult> {
  const parsed = await parseCpp(code);
  const root = parsed.root;
  const globalDefs = collectGlobalDefs(root);
  const fnNodes = collectFunctionDefs(root);
  const functions: FunctionAnalysis[] = [];

  fnNodes.forEach((fn, index) => {
    const params = collectParameterNames(fn);
    const entryDefs = [...new Set([...globalDefs, ...params])].sort();
    try {
      functions.push(buildFunctionAnalysis(fn, index, entryDefs));
    } catch (error) {
      // 单个函数构建失败不应影响其它函数
      // eslint-disable-next-line no-console
      console.error(`function analysis failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  });

  let cfgNodeCount = 0;
  let cfgEdgeCount = 0;
  let dataEdges = 0;
  let controlEdges = 0;
  for (const fn of functions) {
    cfgNodeCount += fn.cfg.nodes.length;
    cfgEdgeCount += fn.cfg.edges.length;
    for (const e of fn.pdg.edges) {
      if (e.kind === "data") dataEdges += 1;
      else controlEdges += 1;
    }
  }

  return {
    hasParseError: parsed.hasError,
    functions,
    diagnostics: {
      functionCount: functions.length,
      cfgNodeCount,
      cfgEdgeCount,
      dataEdges,
      controlEdges,
      errorNodeCount: parsed.errorNodeCount,
      macroCount: parsed.macroCount,
      expandedCount: parsed.expandedCount,
    },
  };
}
