/**
 * 部分分评分：判题结果 + 静态缺陷 → 维度分。
 * 有测试数据时给 0-100 总分；没有测试数据时不伪造正确性分，只给静态部分分。
 */

export interface ScoreDefect {
  type: string;
  rule?: string;
  confidence?: string;
}

export interface ScoreDimension {
  key: string;
  label: string;
  max: number;
  earned: number | null;
  note?: string;
}

export interface ScoreDeduction {
  reason: string;
  points: number;
}

export interface ScoreResult {
  available: boolean;
  total: number | null;
  max: number;
  staticScore: number;
  staticMax: number;
  dimensions: ScoreDimension[];
  deductions: ScoreDeduction[];
  note: string;
}

const ROBUSTNESS_PENALTY: Record<string, number> = {
  boundary: 4,
  loop_control: 4,
  variable_use: 4,
  structural_redundancy: 2,
  missing_statement: 5,
};

export function computeScore(input: {
  verdict?: string | null;
  compileOk?: boolean | null;
  testsPassed?: number | null;
  testsTotal?: number | null;
  defects: ScoreDefect[];
}): ScoreResult {
  const { verdict, testsPassed, testsTotal } = input;
  const testsAvailable = Boolean(testsTotal && testsTotal > 0 && verdict);
  const compileFailed = verdict === "CE" || input.compileOk === false;
  const usableDefects = input.defects.filter((d) => d.confidence !== "low");

  const compileEarned = compileFailed ? 0 : 10;
  const dimensions: ScoreDimension[] = [];
  dimensions.push({ key: "compile", label: "编译与结构", max: 10, earned: compileEarned });

  let correctnessEarned: number | null = null;
  if (testsAvailable) {
    if (compileFailed) {
      correctnessEarned = 0;
    } else {
      const passed = Math.max(0, Math.min(testsPassed ?? 0, testsTotal ?? 0));
      correctnessEarned = Math.round((60 * passed) / (testsTotal ?? 1));
    }
  }
  dimensions.push({
    key: "correctness",
    label: "正确性（测试通过率）",
    max: 60,
    earned: correctnessEarned,
    note: testsAvailable ? undefined : "未配置测试数据",
  });

  const deductions: ScoreDeduction[] = [];
  let robustness = 20;
  for (const d of usableDefects) {
    const penalty = ROBUSTNESS_PENALTY[d.type];
    if (penalty) {
      robustness -= penalty;
      deductions.push({ reason: `${d.type}: ${d.rule ?? d.type}`, points: penalty });
    }
  }
  robustness = Math.max(0, robustness);
  dimensions.push({ key: "robustness", label: "语义鲁棒性", max: 20, earned: robustness });

  const approachDefect = usableDefects.some((d) => d.type === "approach_deviation");
  const approachEarned = approachDefect ? 0 : 10;
  dimensions.push({ key: "approach", label: "思路与算法", max: 10, earned: approachEarned });

  let verdictPenalty = 0;
  if (testsAvailable && ["WA", "RE", "TLE", "MLE"].includes(verdict ?? "")) {
    verdictPenalty = 10;
    deductions.push({ reason: `verdict: ${verdict}（未通过全部测试）`, points: 10 });
  }

  let staticScore = 0;
  let staticMax = 0;
  for (const d of dimensions) {
    if (d.earned !== null) {
      staticScore += d.earned;
      staticMax += d.max;
    }
  }
  const total =
    correctnessEarned === null
      ? null
      : Math.max(0, Math.min(100, compileEarned + correctnessEarned + robustness + approachEarned - verdictPenalty));

  return {
    available: testsAvailable,
    total,
    max: 100,
    staticScore,
    staticMax,
    dimensions,
    deductions,
    note: testsAvailable
      ? "总分 = 编译与结构 + 正确性 + 语义鲁棒性 + 思路与算法；同一类型缺陷每处扣分，鲁棒性部分最低 0 分；WA/RE/TLE/MLE 另扣 10 分整体完成度。"
      : "该题暂未配置测试数据，仅计算静态部分分；正确性维度不计分，总分留空。",
  };
}
