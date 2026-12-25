import { computeScore } from "../src/engine/score";

describe("partial scoring", () => {
  it("全通过无缺陷 → 100", () => {
    const s = computeScore({ verdict: "AC", compileOk: true, testsPassed: 60, testsTotal: 60, defects: [] });
    expect(s.available).toBe(true);
    expect(s.total).toBe(100);
    expect(s.staticMax).toBe(100);
  });

  it("WA 通过一半 + boundary 缺陷 → 部分分而不是 0", () => {
    const s = computeScore({
      verdict: "WA",
      compileOk: true,
      testsPassed: 12,
      testsTotal: 24,
      defects: [{ type: "boundary", rule: "loop-bound-array-size", confidence: "high" }],
    });
    // 10 编译 + 30 正确性 + 16 鲁棒性（20-4）+ 10 思路 - 10 整体完成度
    expect(s.total).toBe(56);
    expect(s.deductions).toEqual([
      { reason: "boundary: loop-bound-array-size", points: 4 },
      { reason: "verdict: WA（未通过全部测试）", points: 10 },
    ]);
  });

  it("CE：编译与正确性为 0，但仍保留结构/思路的静态部分", () => {
    const s = computeScore({ verdict: "CE", compileOk: false, testsPassed: 0, testsTotal: 60, defects: [] });
    expect(s.total).toBe(30);
    expect(s.dimensions.find((d) => d.key === "compile")?.earned).toBe(0);
    expect(s.dimensions.find((d) => d.key === "correctness")?.earned).toBe(0);
  });

  it("没有测试数据时不伪造总分，只给静态部分分", () => {
    const s = computeScore({ verdict: null, compileOk: true, testsPassed: null, testsTotal: null, defects: [] });
    expect(s.available).toBe(false);
    expect(s.total).toBeNull();
    expect(s.staticScore).toBe(40);
    expect(s.staticMax).toBe(40);
    expect(s.dimensions.find((d) => d.key === "correctness")?.earned).toBeNull();
  });

  it("approach 偏差扣掉思路分；low 置信度缺陷不扣分", () => {
    const approach = computeScore({
      verdict: "AC",
      compileOk: true,
      testsPassed: 10,
      testsTotal: 10,
      defects: [{ type: "approach_deviation", rule: "library-similarity" }],
    });
    expect(approach.total).toBe(90);
    const low = computeScore({
      verdict: "AC",
      compileOk: true,
      testsPassed: 10,
      testsTotal: 10,
      defects: [{ type: "boundary", rule: "x", confidence: "low" }],
    });
    expect(low.total).toBe(100);
  });

  it("TLE/RE 也能按通过率给出部分分", () => {
    const s = computeScore({ verdict: "TLE", compileOk: true, testsPassed: 5, testsTotal: 10, defects: [] });
    expect(s.total).toBe(60);
  });
});
