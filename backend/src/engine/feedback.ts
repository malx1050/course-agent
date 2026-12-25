/**
 * M5 三级反馈：由结构化证据渲染“现象—方向—思路线索”三级提示。
 * 模板优先；泄漏过滤（不允许代码片段、完整答案、参考解）。
 */

export type FeedbackLevel = 1 | 2 | 3;

export interface EvidenceDefect {
  type: string;
  location: { startLine: number; endLine: number };
  evidence: string;
  note: string;
  rule: string;
  confidence?: string;
}

export interface FeedbackHint {
  level: FeedbackLevel;
  label: "现象" | "方向" | "思路线索";
  text: string;
}

export interface FeedbackItem {
  defectIndex: number;
  type: string;
  location: { startLine: number; endLine: number };
  hints: FeedbackHint[];
  rejectedHints: Array<{ level: FeedbackLevel; reason: string }>;
}

export interface FeedbackResult {
  summary: string;
  items: FeedbackItem[];
}

const LABELS: Record<FeedbackLevel, FeedbackHint["label"]> = {
  1: "现象",
  2: "方向",
  3: "思路线索",
};

function lineRange(d: EvidenceDefect): string {
  const { startLine, endLine } = d.location;
  return startLine === endLine ? `第 ${startLine} 行` : `第 ${startLine}–${endLine} 行`;
}

function textForRule(defect: EvidenceDefect, level: FeedbackLevel): string | null {
  if (defect.type === "variable_use") {
    if (defect.rule === "scanf-format-mismatch") {
      return level === 1
        ? `${lineRange(defect)}的输入格式与变量类型可能不匹配。`
        : level === 2
          ? "检查 scanf 的格式符与对应变量的声明类型是否一致。"
          : "逐项核对 %d/%lld/%lf 与 int/long long/double 的对应关系。";
    }
    if (defect.rule === "assignment-in-condition") {
      return level === 1
        ? `${lineRange(defect)}的条件里用了赋值号。`
        : level === 2
          ? "确认这里是判断相等还是比较后再赋值。"
          : "分清 = 与 == 的作用；若确实要赋值，建议写到条件外。";
    }
    if (defect.rule === "uninitialized-use") {
      return level === 1
        ? `${lineRange(defect)}附近的变量在赋值前被读取。`
        : level === 2
          ? "找到该变量第一次被写入的位置（赋值、cin 或 scanf）。"
          : "在读取之前给它一个确定的初值，并检查所有分支是否都覆盖。";
    }
  }
  if (defect.type === "boundary") {
    if (defect.rule === "constant-index-oob" || defect.rule === "negative-index") {
      return level === 1
        ? `${lineRange(defect)}的数组下标可能超出声明范围。`
        : level === 2
          ? "核对数组声明长度与下标能取到的最大值。"
          : "把下标取到 0、n-1、n 三个位置，检查哪一次越界。";
    }
    return level === 1
      ? `${lineRange(defect)}存在边界处理风险。`
      : level === 2
        ? "核对循环边界、数组大小与题目给定范围是否一致。"
        : "用 n=1、n 取上界或空输入手动推演循环次数和最后一次访问。";
  }
  if (defect.type === "loop_control") {
    if (defect.rule === "infinite-loop") {
      return level === 1
        ? `${lineRange(defect)}的循环可能无法结束。`
        : level === 2
          ? "检查循环是否有让条件最终为假的退出路径。"
          : "给循环变量取初值并跟踪两轮，看它是否朝终止方向变化。";
    }
    return level === 1
      ? `${lineRange(defect)}的循环控制可能有问题。`
      : level === 2
        ? "检查循环条件、循环变量更新以及 break/continue 的位置。"
        : "把循环执行两三轮写成表格，确认每一轮的状态都在推进。";
  }
  if (defect.type === "structural_redundancy") {
    if (defect.rule === "unused-variable") {
      return level === 1
        ? `${lineRange(defect)}声明了一个之后没有用到的变量。`
        : level === 2
          ? "确认这个变量是否真的不再需要。"
          : "删除前检查它是否在条件分支或调试输出中被间接使用。";
    }
    if (defect.rule === "unreachable-code") {
      return level === 1
        ? `${lineRange(defect)}的代码不会被执行到。`
        : level === 2
          ? "检查 return/break/continue 之后是否还需要保留这段代码。"
          : "标出所有提前返回的路径，确认后续代码是否永远进不来。";
    }
    return level === 1
      ? `${lineRange(defect)}附近有重复或多余的结构。`
      : level === 2
        ? "看看是否有重复逻辑、无效分支或可合并的片段。"
        : "把重复片段抽成一处或删除不会执行的语句，确认行为不变。";
  }
  if (defect.type === "syntax") {
    return level === 1
      ? `${lineRange(defect)}附近编译未通过。`
      : level === 2
        ? "先根据第一处编译错误定位到具体语句。"
        : "修复第一条报错后重新编译；后续报错常由第一处引起。";
  }
  if (defect.type === "missing_statement") {
    return level === 1
      ? `${lineRange(defect)}附近可能缺少关键语句：${defect.note}`
      : level === 2
        ? "对照输入—处理—输出流程，检查是否漏掉了计数、更新、判断或输出等必要步骤。"
        : "选择最相近的已通过写法逐段对齐，重点检查循环体内外、分支前后是否少了一步操作。";
  }
  if (defect.type === "approach_deviation") {
    return level === 1
      ? "整体写法与本题参考写法差异较大，疑似思路偏差。"
      : level === 2
        ? "先核对题目要求、输入规模与所选算法的复杂度。"
        : "写出最大输入下的大致运算量，与时间限制比较后再决定是否换算法。";
  }
  return null;
}

function genericHint(defect: EvidenceDefect, level: FeedbackLevel): string {
  const where = lineRange(defect);
  if (level === 1) return `${where}存在可疑代码：${defect.note}`;
  if (level === 2) return "结合该行上下文检查控制流与数据流是否符合题目要求。";
  return "用最小样例手工执行这一段，记录变量在每一步的取值。";
}

/** 泄漏过滤：禁止代码块、完整答案、参考解等。 */
export function checkHintLeakage(text: string): { ok: boolean; reason?: string } {
  if (!text.trim()) return { ok: false, reason: "空提示" };
  if (/#include|```|完整代码|标准答案|参考答案|答案如下/.test(text)) {
    return { ok: false, reason: "包含代码块或答案性措辞" };
  }
  if (/\b(int|long long|vector|for|while)\b[^。；]*[;{}]/.test(text)) {
    return { ok: false, reason: "包含代码语句" };
  }
  if (text.length > 200) return { ok: false, reason: "提示过长" };
  return { ok: true };
}

export function buildDefectHints(defect: EvidenceDefect): {
  hints: FeedbackHint[];
  rejected: Array<{ level: FeedbackLevel; reason: string }>;
} {
  const hints: FeedbackHint[] = [];
  const rejected: Array<{ level: FeedbackLevel; reason: string }> = [];
  for (const level of [1, 2, 3] as FeedbackLevel[]) {
    const raw = textForRule(defect, level) ?? genericHint(defect, level);
    const check = checkHintLeakage(raw);
    if (!check.ok) {
      rejected.push({ level, reason: check.reason ?? "未通过过滤" });
      continue;
    }
    hints.push({ level, label: LABELS[level], text: raw });
  }
  return { hints, rejected };
}

/**
 * 提示层级策略：同一错误第一次只给“现象”，重复出现/多次尝试才升级。
 */
export function chooseLevel(attemptCount: number, sameErrorRepeated: number): FeedbackLevel {
  if (attemptCount >= 3 || sameErrorRepeated >= 2) return 3;
  if (attemptCount >= 2 || sameErrorRepeated >= 1) return 2;
  return 1;
}

export interface RuntimeFailureInfo {
  testId?: string;
  input?: string;
  expectedOutput?: string;
  actualOutput?: string;
  stderr?: string;
  exitCode?: number | null;
  runtimeMs?: number | null;
  memoryKb?: number | null;
  verdict?: string;
}

/** 让 OJ 判题结果（CE/WA/RE/TLE/MLE/AC）变成可解释的“现象—方向—思路线索”。 */
export function buildRuntimeHints(input: {
  verdict: string;
  passedTests?: number | null;
  totalTests?: number | null;
  firstFailure?: RuntimeFailureInfo | null;
  compileMessage?: string;
}): FeedbackHint[] {
  const { verdict } = input;
  const passed = Math.max(0, input.passedTests ?? 0);
  const total = Math.max(0, input.totalTests ?? 0);
  const counts = total > 0 ? `（通过 ${passed}/${total} 个测试点）` : "";
  const fail = input.firstFailure;
  let texts: string[];

  if (verdict === "CE") {
    texts = [
      `编译未通过${counts}。`,
      "编译器给出的第一条错误需要优先处理；先定位到具体语句。",
      "修复第一条编译错误后重新编译，后续错误常由第一处引起。",
    ];
  } else if (verdict === "WA") {
    texts = [
      `部分测试未通过${counts}。`,
      fail?.testId
        ? `反例：测试 ${fail.testId} 的输出与期望不一致；对照证据区的输入/输出逐行模拟。`
        : "存在输出不一致的测试点；对照输入、期望输出与实际输出。",
      "优先检查边界、循环范围、变量初值和输出格式；用最小输入复现一次。",
    ];
  } else if (verdict === "RE") {
    texts = [
      `运行异常${counts}。`,
      "检查数组越界、除零、空指针、未初始化、递归过深等问题。",
      "用能复现异常的最小输入手工执行，重点看下标和递归终止条件。",
    ];
  } else if (verdict === "TLE") {
    texts = [
      `运行超时${counts}。`,
      "检查是否有死循环、循环变量未推进、重复计算。",
      "按题目最大规模估算运算次数，并与时间限制比较。",
    ];
  } else if (verdict === "MLE") {
    texts = [
      `内存超限${counts}。`,
      "检查数组/容器大小、递归深度、重复分配与拷贝。",
      "按最大输入估算内存需求，尝试复用或缩小数据结构。",
    ];
  } else if (verdict === "AC") {
    texts = [`全部测试点通过${counts}。`, "可以继续检查边界与极端规模。", "尝试自己构造新的反例验证鲁棒性。"];
  } else {
    texts = [];
  }

  const hints: FeedbackHint[] = [];
  texts.forEach((text, index) => {
    const level = (index + 1) as FeedbackLevel;
    const checked = checkHintLeakage(text);
    if (checked.ok) hints.push({ level, label: LABELS[level], text });
  });
  return hints;
}

export function buildFeedback(defects: EvidenceDefect[]): FeedbackResult {
  const items: FeedbackItem[] = [];
  for (let i = 0; i < defects.length; i += 1) {
    const d = defects[i];
    const { hints, rejected } = buildDefectHints(d);
    items.push({
      defectIndex: i,
      type: d.type,
      location: d.location,
      hints,
      rejectedHints: rejected,
    });
  }
  const counts = new Map<string, number>();
  for (const d of defects) counts.set(d.type, (counts.get(d.type) ?? 0) + 1);
  const summary = defects.length
    ? `共发现 ${defects.length} 条可疑缺陷（${[...counts.entries()].map(([t, c]) => `${t}×${c}`).join("、")}）。建议先看“现象”，再按“方向/思路线索”自查。`
    : "未发现可自动判定的缺陷；如仍有疑问可请教师复核。";
  return { summary, items };
}
