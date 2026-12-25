import * as fs from "fs";
import * as path from "path";
import { analyzeSource } from "../src/engine/analyzer";
import { preprocessContestMacros } from "../src/engine/macros";
import { collectDefUse } from "../src/engine/variables";
import { parseCpp } from "../src/engine/parser";

describe("M1 engine: AST/CFG/PDG", () => {
  it("解析并构建 CFG/PDG：序列、分支、循环与数据/控制依赖", async () => {
    const code = `#include <bits/stdc++.h>
using namespace std;
int f(int n) {
  int s = 0;
  for (int i = 0; i < n; i++) {
    if (i % 2 == 0) s += i;
  }
  return s;
}`;
    const result = await analyzeSource(code);
    expect(result.hasParseError).toBe(false);
    expect(result.functions).toHaveLength(1);
    const fn = result.functions[0];
    expect(fn.name).toBe("f");

    const kinds = fn.cfg.nodes.map((n) => n.kind);
    expect(kinds).toContain("entry");
    expect(kinds).toContain("exit");
    expect(kinds).toContain("loop");
    expect(kinds).toContain("condition");
    expect(kinds).toContain("return");

    const edgeKinds = fn.cfg.edges.map((e) => e.kind);
    expect(edgeKinds).toContain("loop");
    expect(edgeKinds).toContain("true");
    expect(edgeKinds).toContain("false");
    expect(edgeKinds).toContain("return");

    const pdgKinds = fn.pdg.edges.map((e) => e.kind);
    expect(pdgKinds).toContain("data");
    expect(pdgKinds).toContain("control");

    // 数据依赖应包含 s 或 i / n 相关变量
    expect(fn.pdg.edges.some((e) => e.kind === "data" && ["s", "i", "n"].includes(e.variable ?? ""))).toBe(true);
  });

  it("参数与全局变量作为入口定义，使用点能连到定义点", async () => {
    const code = `int g = 1;
int f(int a) {
  int b = a + g;
  return b;
}`;
    const result = await analyzeSource(code);
    expect(result.hasParseError).toBe(false);
    const fn = result.functions[0];
    const entry = fn.cfg.nodes.find((n) => n.kind === "entry")!;
    expect(entry.defs).toEqual(expect.arrayContaining(["a", "g"]));
    expect(fn.pdg.edges.some((e) => e.kind === "data" && e.variable === "a")).toBe(true);
    expect(fn.pdg.edges.some((e) => e.kind === "data" && e.variable === "b")).toBe(true);
  });

  it("识别语法错误", async () => {
    const result = await analyzeSource("int main() { int x = ; return x; }");
    expect(result.hasParseError).toBe(true);
  });

  it("展开竞赛宏（rep / elif / #define int long long）后正常解析", async () => {
    const code = `#define int long long
#define pii pair<int,int>
#define rep(i,a,b) for(int i=(a);i<=(b);i++)
#define elif else if
signed main(){
  int n = 3, s = 0;
  rep(i, 1, n) s += i;
  if (s < 0) s = 0;
  elif(s > 100) s = 100;
  return 0;
}`;
    const expansion = preprocessContestMacros(code);
    expect(expansion.macroCount).toBe(4);
    expect(expansion.expandedCount).toBeGreaterThan(0);
    const parsed = await parseCpp(code);
    expect(parsed.hasError).toBe(false);
    const result = await analyzeSource(code);
    expect(result.functions.length).toBeGreaterThan(0);
    expect(result.functions.some((f) => f.cfg.nodes.some((n) => n.kind === "loop"))).toBe(true);
  });

  it("处理 #ifdef/#endif 条件编译（未定义宏时移除分支）", async () => {
    const code = `#include <bits/stdc++.h>
using namespace std;
void Solve() {}
signed main(){
  ios::sync_with_stdio(false);
#ifdef MULTI_CASES
  int T; cin >> T;
  while (T--)
#endif
    Solve();
}`;
    const parsed = await parseCpp(code);
    expect(parsed.hasError).toBe(false);
    const result = await analyzeSource(code);
    expect(result.hasParseError).toBe(false);
    // 未定义 MULTI_CASES，不应出现读取 T 的循环头
    const labels = result.functions.flatMap((f) => f.cfg.nodes.map((n) => n.label));
    expect(labels.some((l) => l.includes("cin >> T"))).toBe(false);
  });

  it("变量定义/使用提取：声明、赋值、自增、下标赋值", async () => {
    const parsed = await parseCpp(`void f(){ int a=0; int c[10]; a += 1; a++; c[2]=a; }`);
    const declarations = parsed.root.descendantsOfType("declaration");
    expect(declarations.length).toBeGreaterThanOrEqual(2);
    const first = collectDefUse(declarations[0]);
    expect(first.defs).toContain("a");
    expect(first.uses).not.toContain("a");

    const statements = parsed.root.descendantsOfType("expression_statement");
    const compound = statements.find((s) => s.text.includes("+="));
    expect(compound).toBeDefined();
    const du = collectDefUse(compound!);
    expect(du.defs).toContain("a");
    expect(du.uses).toContain("a");

    const subscriptAssign = statements.find((s) => s.text.includes("c[2]"));
    expect(subscriptAssign).toBeDefined();
    const du2 = collectDefUse(subscriptAssign!);
    expect(du2.defs).toContain("c");
    expect(du2.uses).toContain("a");
  });

  it("对语料中的真实提交（好写法/宏写法）能解析", async () => {
    const corpus = path.resolve(__dirname, "..", "..", "data", "annotation", "submissions.jsonl");
    if (!fs.existsSync(corpus)) return;
    const rows = fs
      .readFileSync(corpus, "utf-8")
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { submissionId: string; code: string; compiler: string });
    const picks = [
      "cmxt3gnxe002czso6c52oihet", // rep / #define int long long
      "cmxt3gosc002y3xi56inzta8j", // #ifdef MULTI_CASES + 多个宏
      "cmxt3gorv00203xi5bq26r0jx", // ll 宏 + 1ll 字面量
    ];
    for (const id of picks) {
      const row = rows.find((r) => r.submissionId === id);
      if (!row) continue;
      const result = await analyzeSource(row.code);
      expect(result.hasParseError).toBe(false);
      expect(result.functions.length).toBeGreaterThan(0);
    }
  });
});
