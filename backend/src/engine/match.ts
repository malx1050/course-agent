import type { AnalysisResult } from "./types";
import { normalizeFunction, type NormalizedFunction } from "./normalize";
import { wlSimilarity, wlStructuralSimilarity } from "./similarity";

export interface FunctionMatch {
  student: string;
  reference: string;
  similarity: number;
  studentNodes: number;
  referenceNodes: number;
}

export interface MatchResult {
  referenceFunctions: number;
  studentFunctions: number;
  mainSimilarity: number | null;
  bestSimilarity: number;
  meanBestSimilarity: number;
  mainStructuralSimilarity: number | null;
  bestStructuralSimilarity: number;
  meanBestStructuralSimilarity: number;
  mainCfgSimilarity: number | null;
  bestCfgSimilarity: number;
  sizeRatio: number;
  matches: FunctionMatch[];
}

export function normalizeAnalysis(analysis: AnalysisResult): NormalizedFunction[] {
  return analysis.functions.map((fn) => normalizeFunction(fn.cfg, fn.pdg));
}

interface MatrixSummary {
  best: number;
  meanBest: number;
  matches: Array<{ sIndex: number; rIndex: number; best: number }>;
  mainValue: number | null;
}

function summarizeMatrix(sims: number[][], student: NormalizedFunction[], reference: NormalizedFunction[]): MatrixSummary {
  let best = 0;
  let totalBest = 0;
  const matches: Array<{ sIndex: number; rIndex: number; best: number }> = [];
  for (let i = 0; i < sims.length; i += 1) {
    let bestJ = 0;
    let rowBest = -1;
    for (let j = 0; j < sims[i].length; j += 1) {
      if (sims[i][j] > rowBest) {
        rowBest = sims[i][j];
        bestJ = j;
      }
    }
    best = Math.max(best, rowBest);
    totalBest += rowBest;
    matches.push({ sIndex: i, rIndex: bestJ, best: rowBest });
  }
  const si = student.findIndex((f) => f.name === "main");
  const ri = reference.findIndex((f) => f.name === "main");
  const mainValue = si >= 0 && ri >= 0 ? sims[si][ri] : null;
  return {
    best: Number(best.toFixed(4)),
    meanBest: Number((totalBest / sims.length).toFixed(4)),
    matches,
    mainValue: mainValue === null ? null : Number(mainValue.toFixed(4)),
  };
}

/** M3：把学生分析结果与参考解分析结果做 WL 图核匹配（语句形状 + 粗粒度结构）。 */
export function matchNormalized(
  student: NormalizedFunction[],
  reference: NormalizedFunction[],
  iterations = 3,
): MatchResult {
  const emptyBase = {
    referenceFunctions: reference.length,
    studentFunctions: student.length,
    mainSimilarity: null as number | null,
    bestSimilarity: 0,
    meanBestSimilarity: 0,
    mainStructuralSimilarity: null as number | null,
    bestStructuralSimilarity: 0,
    meanBestStructuralSimilarity: 0,
    mainCfgSimilarity: null as number | null,
    bestCfgSimilarity: 0,
    sizeRatio: 0,
    matches: [] as FunctionMatch[],
  };
  if (student.length === 0 || reference.length === 0) return emptyBase;

  const shapeSims = student.map((s) => reference.map((r) => wlSimilarity(s, r, iterations)));
  const structuralPdgSims = student.map((s) =>
    reference.map((r) => wlStructuralSimilarity(s, r, iterations, "pdg")),
  );
  const structuralCfgSims = student.map((s) =>
    reference.map((r) => wlStructuralSimilarity(s, r, iterations, "cfg")),
  );

  const shape = summarizeMatrix(shapeSims, student, reference);
  const structuralPdg = summarizeMatrix(structuralPdgSims, student, reference);
  const structuralCfg = summarizeMatrix(structuralCfgSims, student, reference);

  const studentNodes = student.reduce((sum, f) => sum + f.nodes.length, 0);
  const referenceNodes = reference.reduce((sum, f) => sum + f.nodes.length, 0);

  return {
    referenceFunctions: reference.length,
    studentFunctions: student.length,
    mainSimilarity: shape.mainValue,
    bestSimilarity: shape.best,
    meanBestSimilarity: shape.meanBest,
    mainStructuralSimilarity: structuralPdg.mainValue,
    bestStructuralSimilarity: structuralPdg.best,
    meanBestStructuralSimilarity: structuralPdg.meanBest,
    mainCfgSimilarity: structuralCfg.mainValue,
    bestCfgSimilarity: structuralCfg.best,
    sizeRatio: referenceNodes > 0 ? Number((studentNodes / referenceNodes).toFixed(4)) : 0,
    matches: shape.matches.map((m) => ({
      student: student[m.sIndex].name,
      reference: reference[m.rIndex].name,
      similarity: Number(m.best.toFixed(4)),
      studentNodes: student[m.sIndex].nodes.length,
      referenceNodes: reference[m.rIndex].nodes.length,
    })),
  };
}

export function matchAnalysis(
  student: AnalysisResult,
  reference: AnalysisResult,
  iterations = 3,
): MatchResult {
  return matchNormalized(normalizeAnalysis(student), normalizeAnalysis(reference), iterations);
}
