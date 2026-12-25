import * as fs from "fs";
import * as path from "path";
import { Language, Node, Parser } from "web-tree-sitter";
import { preprocessContestMacros } from "./macros";

let parserPromise: Promise<Parser> | null = null;

function resolveCppWasm(): string {
  try {
    return require.resolve("tree-sitter-cpp/tree-sitter-cpp.wasm");
  } catch {
    // ignore
  }
  const candidates = [
    path.join(process.cwd(), "node_modules", "tree-sitter-cpp", "tree-sitter-cpp.wasm"),
    path.join(__dirname, "..", "..", "..", "node_modules", "tree-sitter-cpp", "tree-sitter-cpp.wasm"),
    path.join(__dirname, "..", "..", "..", "..", "node_modules", "tree-sitter-cpp", "tree-sitter-cpp.wasm"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`找不到 tree-sitter-cpp.wasm，已尝试：${candidates.join("; ")}`);
}

export async function getCppParser(): Promise<Parser> {
  if (!parserPromise) {
    parserPromise = (async () => {
      await Parser.init();
      // 用 loadSync + WebAssembly.compile 避免 Jest 下的动态 import 限制
      const wasmBytes = fs.readFileSync(resolveCppWasm());
      const wasmApi = (globalThis as unknown as { WebAssembly: { compile(bytes: Uint8Array): Promise<unknown> } }).WebAssembly;
      const wasmModule = await wasmApi.compile(new Uint8Array(wasmBytes));
      const language = Language.loadSync(wasmModule as never);
      const parser = new Parser();
      parser.setLanguage(language);
      return parser;
    })();
  }
  return parserPromise;
}

export interface ParsedProgram {
  root: Node;
  /** 是否存在真正的语法/结构错误（忽略 #include 等预处理节点上的 MISSING）。 */
  hasError: boolean;
  /** 真实错误/缺失节点数量。 */
  errorNodeCount: number;
  /** 被忽略的预处理相关 MISSING 数量。 */
  benignMissingCount: number;
  macroCount: number;
  expandedCount: number;
}

function countErrorInfo(root: Node): { real: number; benign: number } {
  let real = 0;
  let benign = 0;
  const walk = (n: Node): void => {
    if (n.isError || n.isMissing) {
      let p: Node | null = n.parent;
      let inPreproc = false;
      while (p) {
        if (p.type === "preproc_include" || p.type === "preproc_def" || p.type === "preproc_function_def") {
          inPreproc = true;
          break;
        }
        p = p.parent;
      }
      if (inPreproc) benign += 1;
      else real += 1;
    }
    for (const c of n.children) walk(c);
  };
  walk(root);
  return { real, benign };
}

export async function parseCpp(code: string): Promise<ParsedProgram> {
  const parser = await getCppParser();
  const expansion = preprocessContestMacros(code);
  const tree = parser.parse(expansion.code);
  if (!tree) throw new Error("tree-sitter 解析返回空树");
  const root = tree.rootNode;
  const { real, benign } = countErrorInfo(root);
  return {
    root,
    hasError: real > 0,
    errorNodeCount: real,
    benignMissingCount: benign,
    macroCount: expansion.macroCount,
    expandedCount: expansion.expandedCount,
  };
}
