import { detectDefects } from "../src/engine/defects";

async function rules(code: string): Promise<string[]> {
  const result = await detectDefects(code);
  return result.defects.map((d) => `${d.type}:${d.rule}`);
}

describe("M4 rule-based defect detector", () => {
  it("条件中赋值 → variable_use", async () => {
    const r = await rules("int f(int x){ int y=0; if (x = 1) y=2; return y; }");
    expect(r).toContain("variable_use:assignment-in-condition");
  });

  it("scanf 类型不匹配 → variable_use", async () => {
    const r = await rules('#include <stdio.h>\nint f(){ long long n; scanf("%d", &n); return 0; }');
    expect(r).toContain("variable_use:scanf-format-mismatch");
  });

  it("未初始化读取 → variable_use", async () => {
    const r = await rules("int f(){ int x; return x; }");
    expect(r).toContain("variable_use:uninitialized-use");
  });

  it("未使用变量与 return 后不可达代码 → structural_redundancy", async () => {
    const r = await rules("int f(){ int unused = 0; return 1; int dead = 2; }");
    expect(r).toContain("structural_redundancy:unused-variable");
    expect(r).toContain("structural_redundancy:unreachable-code");
  });

  it("循环变量未更新与恒真循环 → loop_control", async () => {
    const a = await rules("int f(int n){ int i=0; while(i<n){ n--; } return i; }");
    expect(a).toContain("loop_control:loop-var-not-updated");
    const b = await rules("int f(){ while(true){} return 0; }");
    expect(b).toContain("loop_control:infinite-loop");
  });

  it("常量下标越界与 <= 循环上界 → boundary", async () => {
    const a = await rules("int f(){ int a[10]; a[10]=1; return a[0]; }");
    expect(a).toContain("boundary:constant-index-oob");
    const b = await rules("int f(int n){ int a[n]; int s=0; for(int i=0;i<=n;i++) s+=a[i]; return s; }");
    expect(b).toContain("boundary:loop-bound-array-size");
  });

  it("语法错误 → syntax", async () => {
    const result = await detectDefects("int main(){ int x = ; return x; }");
    expect(result.parseError).toBe(true);
    expect(result.defects.some((d) => d.type === "syntax" && d.rule === "parse-error")).toBe(true);
  });
});
