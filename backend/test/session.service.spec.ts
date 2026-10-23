import { SessionService } from "../src/sessions/session.service";

/**
 * computeBestAnswer 单元测试
 *
 * 覆盖 plan.md §3.4 最佳回答选取用例 S-B-01 ~ S-B-04：
 *   verdict 等级 correct(3) > partial(2) > needs_improvement(1)
 *   等级相同时取最后一次（createdAt 较新的）
 */
describe("SessionService.computeBestAnswer", () => {
  // computeBestAnswer 不依赖 Prisma，传一个空 mock 即可
  const service = new SessionService({} as never);

  const mk = (id: string, verdict: string, createdAt: Date) => ({
    id,
    verdict,
    createdAt,
  });

  it("S-B-01: partial → correct，最佳回答为 correct（后一次）", () => {
    const a1 = mk("a1", "partial", new Date("2026-01-01T00:00:00Z"));
    const a2 = mk("a2", "correct", new Date("2026-01-01T00:01:00Z"));
    const best = service.computeBestAnswer([a1, a2]);
    expect(best?.id).toBe("a2");
  });

  it("S-B-02: correct → partial，最佳回答仍为 correct（前一次）", () => {
    const a1 = mk("a1", "correct", new Date("2026-01-01T00:00:00Z"));
    const a2 = mk("a2", "partial", new Date("2026-01-01T00:01:00Z"));
    const best = service.computeBestAnswer([a1, a2]);
    expect(best?.id).toBe("a1");
  });

  it("S-B-03: partial → partial（等级相同），取最后一次", () => {
    const a1 = mk("a1", "partial", new Date("2026-01-01T00:00:00Z"));
    const a2 = mk("a2", "partial", new Date("2026-01-01T00:01:00Z"));
    const best = service.computeBestAnswer([a1, a2]);
    expect(best?.id).toBe("a2");
  });

  it("S-B-04: needs_improvement → partial → correct，最佳回答为 correct", () => {
    const a1 = mk("a1", "needs_improvement", new Date("2026-01-01T00:00:00Z"));
    const a2 = mk("a2", "partial", new Date("2026-01-01T00:01:00Z"));
    const a3 = mk("a3", "correct", new Date("2026-01-01T00:02:00Z"));
    const best = service.computeBestAnswer([a1, a2, a3]);
    expect(best?.id).toBe("a3");
  });

  it("空数组返回 null", () => {
    expect(service.computeBestAnswer([])).toBeNull();
  });

  it("单个回答直接返回该回答", () => {
    const a1 = mk("a1", "correct", new Date("2026-01-01T00:00:00Z"));
    expect(service.computeBestAnswer([a1])?.id).toBe("a1");
  });

  it("等级相同且 createdAt 完全相等时，取后者（稳定）", () => {
    const t = new Date("2026-01-01T00:00:00Z");
    const a1 = mk("a1", "correct", t);
    const a2 = mk("a2", "correct", t);
    const best = service.computeBestAnswer([a1, a2]);
    expect(best?.id).toBe("a2");
  });

  it("逆序输入：correct 在前、partial 在后，仍选 correct", () => {
    const a1 = mk("a1", "correct", new Date("2026-01-01T00:02:00Z"));
    const a2 = mk("a2", "partial", new Date("2026-01-01T00:00:00Z"));
    const best = service.computeBestAnswer([a1, a2]);
    expect(best?.id).toBe("a1");
  });
});
