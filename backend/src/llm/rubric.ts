export interface RubricCriterion {
  id: string;
  title: string;
  maxScore: number;
}

export interface CriterionScore extends RubricCriterion {
  score: number;
  covered: boolean;
  rationale: string;
  evidence: string;
}

export function parseRubric(value: string, maxScore: number): RubricCriterion[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) {
      const criteria = parsed.flatMap((item, index) => {
        if (!item || typeof item !== "object") return [];
        const row = item as Record<string, unknown>;
        const title = typeof row.title === "string" ? row.title.trim() : "";
        const points = typeof row.maxScore === "number" ? row.maxScore : Number(row.maxScore);
        return title && Number.isFinite(points) && points > 0
          ? [{ id: typeof row.id === "string" ? row.id : `criterion-${index + 1}`, title, maxScore: points }]
          : [];
      });
      if (criteria.length) return normalizeRubric(criteria, maxScore);
    }
  } catch {
    // Legacy rubrics are plain text and are converted below.
  }

  const lines = value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const legacy = lines.map((line, index) => {
    const match = line.match(/[+（(]\s*(\d+(?:\.\d+)?)\s*分?[）)]?/);
    const title = line.replace(/^[-*•\d.、)\s]+/, "").replace(/\s*[+（(]\s*\d+(?:\.\d+)?\s*分?[）)]?\s*$/, "").trim();
    return { id: `criterion-${index + 1}`, title: title || `评分要点 ${index + 1}`, maxScore: match ? Number(match[1]) : 0 };
  });
  const withWeights = legacy.some((item) => item.maxScore > 0)
    ? legacy.map((item) => ({ ...item, maxScore: item.maxScore || 0 }))
    : legacy.map((item) => ({ ...item, maxScore: maxScore / Math.max(legacy.length, 1) }));
  return normalizeRubric(withWeights.length ? withWeights : [{ id: "criterion-1", title: "回答符合题目要求", maxScore }], maxScore);
}

export function normalizeRubric(criteria: RubricCriterion[], total: number): RubricCriterion[] {
  const valid = criteria.filter((item) => item.title.trim() && Number.isFinite(item.maxScore) && item.maxScore > 0);
  if (!valid.length) return [{ id: "criterion-1", title: "回答符合题目要求", maxScore: total }];
  const sum = valid.reduce((value, item) => value + item.maxScore, 0);
  let assigned = 0;
  return valid.map((item, index) => {
    const maxScore = index === valid.length - 1
      ? Math.round((total - assigned) * 100) / 100
      : Math.round((item.maxScore / sum) * total * 100) / 100;
    assigned += maxScore;
    return { id: item.id || `criterion-${index + 1}`, title: item.title.trim(), maxScore };
  });
}
