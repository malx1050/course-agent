import { getJudgeTestMeta, toWslPath } from "../src/engine/judge";

describe("judge test metadata", () => {
  it("查询简单题的合成测试元信息", () => {
    const meta = getJudgeTestMeta("兰州大学第9届程序设计竞赛|7-3");
    expect(meta).not.toBeNull();
    expect(meta?.caseCount).toBe(24);
    expect(meta?.source).toBe("synthetic-tests-v1");
    expect(meta?.file).toBe("lu-7-3.json");
  });

  it("Windows 路径转 WSL 路径", () => {
    expect(toWslPath("C:\\Users\\a\\b.json")).toBe("/mnt/c/Users/a/b.json");
    expect(toWslPath("/already/posix")).toBe("/already/posix");
  });
});
