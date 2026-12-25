import {
  buildDefectHints,
  buildFeedback,
  buildRuntimeHints,
  checkHintLeakage,
  chooseLevel,
  type EvidenceDefect,
} from "../src/engine/feedback";

describe("M5 three-level feedback", () => {
  const boundary: EvidenceDefect = {
    type: "boundary",
    location: { startLine: 12, endLine: 12 },
    evidence: "i <= n",
    note: "循环使用 <= n，可能越界",
    rule: "loop-bound-array-size",
  };

  it("每类缺陷生成现象/方向/思路线索三级提示", () => {
    const { hints, rejected } = buildDefectHints(boundary);
    expect(rejected).toHaveLength(0);
    expect(hints.map((h) => h.label)).toEqual(["现象", "方向", "思路线索"]);
    expect(new Set(hints.map((h) => h.text)).size).toBe(3);
    expect(hints[0].text).toContain("12");
    expect(hints[1].text).not.toEqual(hints[2].text);
  });

  it("泄漏过滤：拒绝代码块/完整答案，允许正常提示", () => {
    expect(checkHintLeakage("请检查第 12 行的循环边界。").ok).toBe(true);
    expect(checkHintLeakage("完整代码：\n#include <bits/stdc++.h>").ok).toBe(false);
    expect(checkHintLeakage("for (int i = 0; i <= n; i++) a[i]++;").ok).toBe(false);
    expect(checkHintLeakage("标准答案是 n*(n+1)/2").ok).toBe(false);
  });

  it("六类缺陷模板全覆盖", () => {
    const types = ["syntax", "boundary", "loop_control", "variable_use", "approach_deviation", "structural_redundancy"];
    for (const type of types) {
      const d: EvidenceDefect = {
        type,
        location: { startLine: 3, endLine: 3 },
        evidence: "x",
        note: "测试",
        rule: type === "syntax" ? "compile-error" : "x",
      };
      const { hints, rejected } = buildDefectHints(d);
      expect(hints).toHaveLength(3);
      expect(rejected).toHaveLength(0);
    }
  });

  it("提示分级策略：首次只给现象，重复/多次尝试才升级", () => {
    expect(chooseLevel(1, 0)).toBe(1);
    expect(chooseLevel(2, 0)).toBe(2);
    expect(chooseLevel(1, 1)).toBe(2);
    expect(chooseLevel(3, 0)).toBe(3);
    expect(chooseLevel(1, 2)).toBe(3);
  });

  it("无缺陷时给出不误导的汇总", () => {
    const fb = buildFeedback([]);
    expect(fb.items).toHaveLength(0);
    expect(fb.summary).toContain("未发现");
  });

  it("运行级提示：WA 三级，反例出现在方向层", () => {
    const hints = buildRuntimeHints({
      verdict: "WA",
      passedTests: 5,
      totalTests: 10,
      firstFailure: { testId: "T-3", input: "1 2\n", expectedOutput: "3\n", actualOutput: "2\n" },
    });
    expect(hints.map((h) => h.label)).toEqual(["现象", "方向", "思路线索"]);
    expect(hints[0].text).toContain("5/10");
    expect(hints[1].text).toContain("T-3");
    expect(hints.every((h) => checkHintLeakage(h.text).ok)).toBe(true);
  });

  it("运行级提示：CE/RE/TLE/MLE 都有三级模板", () => {
    for (const verdict of ["CE", "RE", "TLE", "MLE"]) {
      const hints = buildRuntimeHints({ verdict, passedTests: 0, totalTests: 10, compileMessage: "error: expected ';'" });
      expect(hints).toHaveLength(3);
      expect(hints.map((h) => h.label)).toEqual(["现象", "方向", "思路线索"]);
    }
  });
});
