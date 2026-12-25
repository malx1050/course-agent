import { analyzeSource } from "../src/engine/analyzer";
import { normalizeAnalysis } from "../src/engine/match";
import { wlSimilarity } from "../src/engine/similarity";

async function loopShapes(code: string): Promise<string[]> {
  const result = await analyzeSource(code);
  const fn = result.functions.find((f) => f.name === "f") ?? result.functions[0];
  const normalized = normalizeAnalysis({ ...result, functions: [fn] })[0];
  return normalized.nodes.filter((n) => n.kind === "loop").map((n) => n.shape);
}

describe("M2 normalize + M3 matching", () => {
  it("行程数归一化：i<n 与 i<=n-1 等价，i<n-1 保留差异", async () => {
    const a = await loopShapes("int f(int n){ int s=0; for(int i=0;i<n;i++) s+=i; return s; }");
    const b = await loopShapes("int f(int n){ int s=0; for(int i=0;i<=n-1;i++) s+=i; return s; }");
    const c = await loopShapes("int f(int n){ int s=0; for(int i=0;i<n-1;i++) s+=i; return s; }");
    expect(a.length).toBeGreaterThan(0);
    expect(a[0]).toBe(b[0]);
    expect(a[0]).not.toBe(c[0]);
    expect(a[0]).toContain("trip:v1");
    expect(c[0]).toContain("trip:v1-1");
  });

  it("变量 α-重命名：换变量名后归一化图一致", async () => {
    const codeA = "int f(int n){ int s=0; for(int i=0;i<n;i++){ if(i%2==0) s+=i; } return s; }";
    const codeB = "int f(int m){ int t=0; for(int j=0;j<m;j++){ if(j%2==0) t+=j; } return t; }";
    const ra = await analyzeSource(codeA);
    const rb = await analyzeSource(codeB);
    const na = normalizeAnalysis(ra)[0];
    const nb = normalizeAnalysis(rb)[0];
    expect(na.nodes.map((n) => n.shape)).toEqual(nb.nodes.map((n) => n.shape));
    expect(Object.keys(na.renaming)).toContain("n");
    expect(Object.values(na.renaming)).toContain("v1");
    expect(wlSimilarity(na, nb)).toBeCloseTo(1, 5);
  });

  it("不同控制结构相似度低于等价写法", async () => {
    const codeA = "int f(int n){ int s=0; for(int i=0;i<n;i++) s+=i; return s; }";
    const codeB = "int f(int n){ int s=0; for(int i=0;i<n;i++){ for(int j=0;j<n;j++) s+=i*j; } return s; }";
    const ra = await analyzeSource(codeA);
    const rb = await analyzeSource(codeB);
    const na = normalizeAnalysis(ra)[0];
    const nb = normalizeAnalysis(rb)[0];
    expect(wlSimilarity(na, na)).toBeCloseTo(1, 5);
    expect(wlSimilarity(na, nb)).toBeLessThan(0.99);
  });
});
