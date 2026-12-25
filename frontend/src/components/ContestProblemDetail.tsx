import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import { errorMessage } from "../api/errors";
import { useAuth } from "../auth/AuthContext";

interface ProblemDetail {
  id: string;
  contest: string;
  label: string;
  title: string;
  statement: string;
  referenceCode?: string;
  importedSubmissions: number;
  importedAccepted: number;
  webSubmissions: number;
  hasTests?: boolean;
  testSource?: string | null;
  testCaseCount?: number;
}

interface RuntimeFailure {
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

interface ScoreDimension {
  key: string;
  label: string;
  max: number;
  earned: number | null;
  note?: string;
}

interface ScoreResult {
  available?: boolean;
  total?: number | null;
  staticScore?: number;
  staticMax?: number;
  dimensions?: ScoreDimension[];
  deductions?: Array<{ reason: string; points: number }>;
  note?: string;
}

interface ReviewDefect {
  type: string;
  location: { startLine: number; endLine: number };
  evidence: string;
  note: string;
  rule: string;
  confidence?: string;
}

interface FeedbackHint {
  level: 1 | 2 | 3;
  label: string;
  text: string;
}

interface FeedbackItem {
  defectIndex: number;
  type: string;
  location: { startLine: number; endLine: number };
  hints: FeedbackHint[];
}

interface ReviewResult {
  id: string;
  problemId: string;
  createdAt: string;
  parseError: boolean;
  compileOk: boolean | null;
  recommendedLevel: number;
  attemptCount: number;
  defects: ReviewDefect[];
  verdict?: string | null;
  testsPassed?: number | null;
  testsTotal?: number | null;
  verdictSource?: string | null;
  runtimeHints?: FeedbackHint[];
  runtime?: {
    source?: string | null;
    verdict?: string | null;
    passedTests?: number | null;
    totalTests?: number | null;
    testsRun?: number | null;
    firstFailure?: RuntimeFailure | null;
    compile?: { ok?: boolean; message?: string; firstErrorLine?: number | null } | null;
    maxRuntimeMs?: number | null;
    maxMemoryKb?: number | null;
  };
  score?: ScoreResult;
  feedback: { summary: string; items: FeedbackItem[] };
  evidence: {
    compile?: { ok?: boolean; message?: string };
    similarity?: { nearestLibrary?: number | null; referenceBest?: number | null };
  };
  problemLabel?: string;
  contest?: string;
}

interface ImportedSubmission {
  id: string;
  contestantName: string;
  accepted: boolean | null;
  compiler: string;
  testCount: number;
  code: string;
  verdict?: string | null;
  testsPassed?: number | null;
  testsTotal?: number | null;
  verdictSource?: string | null;
  defects: Array<{ type: string; startLine?: number; endLine?: number; note?: string }>;
}

interface MySubmission {
  id: string;
  problemId: string;
  createdAt: string;
  compileOk: boolean | null;
  verdict?: string | null;
  score?: number | null;
  recommendedLevel: number;
  attemptCount: number;
  defectCount: number;
}

const TYPE_LABELS: Record<string, string> = {
  syntax: "语法/编译",
  boundary: "边界处理",
  loop_control: "循环控制",
  variable_use: "变量使用",
  approach_deviation: "思路偏差",
  structural_redundancy: "结构冗余",
  missing_statement: "语句缺失",
};

const TYPE_COLORS: Record<string, string> = {
  syntax: "#b42318",
  boundary: "#b54708",
  loop_control: "#9a3412",
  variable_use: "#6941c6",
  approach_deviation: "#175cd3",
  structural_redundancy: "#475467",
  missing_statement: "#c11574",
};

const VERDICT_LABELS: Record<string, string> = {
  AC: "通过",
  CE: "编译错误",
  WA: "答案错误",
  RE: "运行错误",
  TLE: "运行超时",
  MLE: "内存超限",
};

const VERDICT_COLORS: Record<string, string> = {
  AC: "#16794b",
  CE: "#b42318",
  WA: "#b54708",
  RE: "#b42318",
  TLE: "#6941c6",
  MLE: "#9a3412",
};

export default function ContestProblemDetail() {
  const { id = "" } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const isTeacher = user?.role === "teacher";
  const [problem, setProblem] = useState<ProblemDetail | null>(null);
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<ReviewResult | null>(null);
  const [error, setError] = useState("");
  const [imported, setImported] = useState<ImportedSubmission[]>([]);
  const [mySubs, setMySubs] = useState<MySubmission[]>([]);

  useEffect(() => {
    setResult(null);
    setError("");
    api
      .get<ProblemDetail>(`/contest/problems/${id}`)
      .then((r) => setProblem(r.data))
      .catch((err) => setError(errorMessage(err, "题目加载失败")));
    api
      .get<MySubmission[]>("/contest/my-submissions")
      .then((r) => setMySubs(r.data.filter((s) => s.problemId === id)))
      .catch(() => undefined);
    if (isTeacher) {
      api
        .get<ImportedSubmission[]>(`/contest/problems/${id}/imported-submissions`)
        .then((r) => setImported(r.data))
        .catch(() => undefined);
    }
  }, [id, isTeacher]);

  async function submit() {
    if (!code.trim()) {
      setError("请先填写 C++ 代码。");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const { data } = await api.post<ReviewResult>(`/contest/problems/${id}/review`, { code });
      setResult(data);
      const subs = await api.get<MySubmission[]>("/contest/my-submissions");
      setMySubs(subs.data.filter((s) => s.problemId === id));
    } catch (err) {
      setError(errorMessage(err, "提交评阅失败"));
    } finally {
      setSubmitting(false);
    }
  }

  const visibleHints = useMemo(() => {
    if (!result) return new Map<number, FeedbackHint[]>();
    const map = new Map<number, FeedbackHint[]>();
    for (const item of result.feedback.items) {
      map.set(item.defectIndex, item.hints.filter((h) => h.level <= result.recommendedLevel));
    }
    return map;
  }, [result]);

  if (!problem && !error) return <div style={{ padding: 40 }}>加载中...</div>;

  return (
    <div style={{ maxWidth: 1120, margin: "0 auto", padding: "24px 24px 60px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <button style={secondaryButton} onClick={() => navigate("/contest")}>← 返回题目列表</button>
        <div style={{ display: "flex", gap: 10 }}>
          {isTeacher && (
            <button style={secondaryButton} onClick={() => navigate("/teacher/contest")}>教师数据看板</button>
          )}
          <button style={secondaryButton} onClick={() => navigate(isTeacher ? "/teacher" : "/")}>返回首页</button>
        </div>
      </div>

      {error && <div style={{ color: "#b42318", marginTop: 14 }}>{error}</div>}
      {problem && (
        <>
          <h1 style={{ fontSize: 24, margin: "18px 0 4px" }}>{problem.contest} · 题目 {problem.label}</h1>
          <div style={{ color: "#667085", fontSize: 13 }}>
            历史提交 {problem.importedSubmissions} 份，已通过 {problem.importedAccepted} 份 · 课堂提交 {problem.webSubmissions} 次
            {" · "}
            {problem.hasTests
              ? `运行判题：${problem.testCaseCount ?? 0} 个测试点（${problem.testSource ?? "未知来源"}）`
              : "运行判题：暂无测试数据"}
          </div>

          <section style={panel}>
            <h2 style={sectionTitle}>题面</h2>
            <pre style={statementStyle}>{problem.statement}</pre>
          </section>

          {isTeacher && problem.referenceCode && (
            <section style={panel}>
              <details>
                <summary style={{ cursor: "pointer", fontWeight: 600 }}>参考解（仅教师可见）</summary>
                <pre style={codeStyle}>{problem.referenceCode}</pre>
              </details>
            </section>
          )}

          <section style={panel}>
            <h2 style={sectionTitle}>提交 C++ 代码</h2>
            <textarea
              value={code}
              onChange={(event) => setCode(event.target.value)}
              rows={14}
              spellCheck={false}
              placeholder="#include <bits/stdc++.h>..."
              style={editorStyle}
            />
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 10, flexWrap: "wrap" }}>
              <button onClick={() => void submit()} disabled={submitting} style={primaryButton}>
                {submitting ? "正在分析（解析 / 编译 / 匹配 / 生成提示）..." : "提交并评阅"}
              </button>
              <span style={{ color: "#667085", fontSize: 12 }}>
                评阅会依次运行 AST/CFG/PDG、规则检测、g++ 编译检查与等价写法库匹配。
              </span>
            </div>
          </section>

          {result && (
            <section style={panel}>
              <h2 style={sectionTitle}>评阅结果</h2>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
                {result.verdict && (
                  <span style={statusChip(VERDICT_COLORS[result.verdict] ?? "#344054")}>
                    判题结果：{VERDICT_LABELS[result.verdict] ?? result.verdict}
                  </span>
                )}
                {result.testsTotal ? (
                  <span style={statusChip("#344054")}>
                    测试点：{result.testsPassed ?? 0}/{result.testsTotal}
                  </span>
                ) : (
                  <span style={statusChip("#667085")}>暂无运行测试数据</span>
                )}
                {result.score && result.score.total !== null && result.score.total !== undefined && (
                  <span style={statusChip("#175cd3")}>综合得分：{result.score.total}/100</span>
                )}
                <span style={statusChip(result.compileOk ? "#16794b" : "#b42318")}>
                  编译：{result.compileOk ? "通过" : "未通过"}
                </span>
                <span style={statusChip("#344054")}>第 {result.attemptCount} 次提交</span>
                <span style={statusChip("#344054")}>推荐提示层级：{["", "现象", "方向", "思路线索"][result.recommendedLevel]}</span>
                {result.evidence?.similarity?.nearestLibrary !== undefined && (
                  <span style={statusChip("#344054")}>
                    等价写法库相似度：{result.evidence.similarity.nearestLibrary === null ? "-" : result.evidence.similarity.nearestLibrary.toFixed(3)}
                  </span>
                )}
              </div>

              <p style={{ color: "#475467", lineHeight: 1.6 }}>{result.feedback.summary}</p>

              {result.runtimeHints && result.runtimeHints.length > 0 && (
                <div style={runtimePanel}>
                  <strong style={{ fontSize: 13 }}>运行级提示</strong>
                  <div style={{ display: "grid", gap: 6, marginTop: 8 }}>
                    {result.runtimeHints.map((hint) => (
                      <div key={`runtime-${hint.level}`} style={hintRow}>
                        <span style={hintBadge(hint.level)}>{hint.label}</span>
                        <span style={{ color: "#344054", fontSize: 13, lineHeight: 1.55 }}>{hint.text}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {result.runtime?.firstFailure && (
                <div style={counterexamplePanel}>
                  <strong style={{ fontSize: 13 }}>
                    失败反例：测试 {result.runtime.firstFailure.testId ?? "-"} · 退出码 {result.runtime.firstFailure.exitCode ?? "-"}
                  </strong>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 8 }}>
                    <div>
                      <div style={miniLabel}>输入</div>
                      <pre style={miniPre}>{result.runtime.firstFailure.input ?? "(空)"}</pre>
                    </div>
                    <div>
                      <div style={miniLabel}>期望输出</div>
                      <pre style={miniPre}>{result.runtime.firstFailure.expectedOutput ?? "(空)"}</pre>
                      <div style={miniLabel}>实际输出</div>
                      <pre style={miniPre}>{result.runtime.firstFailure.actualOutput ?? "(空)"}</pre>
                    </div>
                  </div>
                  {result.runtime.firstFailure.stderr && (
                    <pre style={{ ...miniPre, borderColor: "#fda29b", color: "#b42318" }}>
                      {result.runtime.firstFailure.stderr}
                    </pre>
                  )}
                </div>
              )}

              {result.score && (
                <div style={scorePanel}>
                  <strong style={{ fontSize: 13 }}>
                    评分明细
                    {result.score.total !== null && result.score.total !== undefined
                      ? `：${result.score.total}/100`
                      : `：静态部分 ${result.score.staticScore ?? 0}/${result.score.staticMax ?? 0}`}
                  </strong>
                  <div style={{ display: "grid", gap: 4, marginTop: 8 }}>
                    {(result.score.dimensions ?? []).map((dim) => (
                      <div key={dim.key} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#475467" }}>
                        <span>{dim.label}{dim.note ? `（${dim.note}）` : ""}</span>
                        <span>{dim.earned === null ? "—" : `${dim.earned}/${dim.max}`}</span>
                      </div>
                    ))}
                  </div>
                  {(result.score.deductions ?? []).length > 0 && (
                    <div style={{ color: "#667085", fontSize: 12, marginTop: 8 }}>
                      扣分明细：{result.score.deductions?.map((d) => `${d.reason} -${d.points}`).join("；")}
                    </div>
                  )}
                  {result.score.note && <div style={{ color: "#98a2b3", fontSize: 12, marginTop: 6 }}>{result.score.note}</div>}
                </div>
              )}

              {!result.compileOk && result.evidence?.compile?.message && (
                <pre style={{ ...codeStyle, borderColor: "#fda29b", color: "#b42318" }}>
                  编译器信息：{result.evidence.compile.message}
                </pre>
              )}

              {result.defects.length === 0 && (
                <div style={{ color: "#16794b", background: "#ecfdf3", padding: 12, borderRadius: 8 }}>
                  未发现可自动判定的缺陷；可请教师复核。
                </div>
              )}

              {result.defects.map((d, index) => (
                <article key={`${d.type}-${index}`} style={defectCard}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                    <strong style={{ color: TYPE_COLORS[d.type] ?? "#344054" }}>
                      {TYPE_LABELS[d.type] ?? d.type}
                    </strong>
                    <span style={{ color: "#667085", fontSize: 12 }}>
                      第 {d.location.startLine}–{d.location.endLine} 行 · {d.rule}
                      {d.confidence ? ` · ${d.confidence}` : ""}
                    </span>
                  </div>
                  <div style={{ color: "#475467", fontSize: 13, marginTop: 6 }}>{d.note}</div>
                  {d.evidence && <pre style={evidenceStyle}>{d.evidence}</pre>}
                  <div style={{ marginTop: 10, display: "grid", gap: 6 }}>
                    {(visibleHints.get(index) ?? []).map((hint) => (
                      <div key={hint.level} style={hintRow}>
                        <span style={hintBadge(hint.level)}>{hint.label}</span>
                        <span style={{ color: "#344054", fontSize: 13, lineHeight: 1.55 }}>{hint.text}</span>
                      </div>
                    ))}
                    {result.recommendedLevel < 3 && (visibleHints.get(index) ?? []).length > 0 && (
                      <div style={{ color: "#98a2b3", fontSize: 12 }}>
                        修正后再次提交相同问题，可解锁更高一级提示。
                      </div>
                    )}
                  </div>
                </article>
              ))}
            </section>
          )}

          {mySubs.length > 0 && (
            <section style={panel}>
              <h2 style={sectionTitle}>我的提交记录</h2>
              <div style={{ display: "grid", gap: 8 }}>
                {mySubs.map((s) => (
                  <div key={s.id} style={{ display: "flex", justifyContent: "space-between", color: "#475467", fontSize: 13 }}>
                    <span>
                      {new Date(s.createdAt).toLocaleString()} · 第 {s.attemptCount} 次
                      {s.verdict ? ` · ${VERDICT_LABELS[s.verdict] ?? s.verdict}` : ""}
                    </span>
                    <span>
                      {s.score !== null && s.score !== undefined ? `得分 ${s.score} · ` : ""}
                      {s.defectCount} 条缺陷 · 层级 {s.recommendedLevel}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {isTeacher && (
            <section style={panel}>
              <h2 style={sectionTitle}>历史答卷（教师可见）</h2>
              <div style={{ color: "#667085", fontSize: 12, marginBottom: 10 }}>
                共 {imported.length} 份，含人工标注缺陷。
              </div>
              <div style={{ display: "grid", gap: 10 }}>
                {imported.map((s) => (
                  <details key={s.id} style={importedCard}>
                    <summary style={{ cursor: "pointer" }}>
                      <strong>{s.contestantName}</strong>
                      <span style={{ marginLeft: 8, color: s.accepted ? "#16794b" : "#b42318" }}>
                        {s.accepted ? "通过" : "未通过"}
                      </span>
                      <span style={{ marginLeft: 8, color: "#667085", fontSize: 12 }}>
                        {s.compiler} · {s.testCount} 个测试点 · 标注 {s.defects.length} 条
                      </span>
                      {s.verdict && (
                        <span style={{ marginLeft: 8, color: VERDICT_COLORS[s.verdict] ?? "#344054", fontSize: 12 }}>
                          运行判定：{VERDICT_LABELS[s.verdict] ?? s.verdict}
                          {s.testsTotal ? `（${s.testsPassed ?? 0}/${s.testsTotal}）` : ""}
                        </span>
                      )}
                    </summary>
                    <pre style={codeStyle}>{s.code}</pre>
                  </details>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

const panel: React.CSSProperties = {
  background: "#fff",
  border: "1px solid #e4e7ec",
  borderRadius: 10,
  padding: 20,
  marginTop: 18,
};
const sectionTitle: React.CSSProperties = { margin: "0 0 12px", fontSize: 17 };
const statementStyle: React.CSSProperties = {
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
  fontFamily: "inherit",
  fontSize: 14,
  lineHeight: 1.7,
  color: "#344054",
  margin: 0,
  maxHeight: 460,
  overflowY: "auto",
};
const codeStyle: React.CSSProperties = {
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
  background: "#f8fafc",
  border: "1px solid #e4e7ec",
  borderRadius: 8,
  padding: 12,
  fontSize: 12,
  lineHeight: 1.5,
  marginTop: 10,
  maxHeight: 420,
  overflowY: "auto",
};
const editorStyle: React.CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  fontFamily: "Consolas, 'Courier New', monospace",
  fontSize: 13,
  lineHeight: 1.5,
  padding: 14,
  border: "1px solid #cfd4dc",
  borderRadius: 8,
  resize: "vertical",
  color: "#101828",
};
const primaryButton: React.CSSProperties = {
  padding: "10px 16px",
  border: 0,
  borderRadius: 8,
  background: "#287c69",
  color: "#fff",
  fontWeight: 600,
  cursor: "pointer",
};
const secondaryButton: React.CSSProperties = {
  padding: "8px 14px",
  border: "1px solid #cbd5e1",
  borderRadius: 8,
  background: "#fff",
  color: "#344054",
  cursor: "pointer",
};
const statusChip = (color: string): React.CSSProperties => ({
  fontSize: 12,
  padding: "4px 10px",
  borderRadius: 999,
  border: `1px solid ${color}33`,
  color,
  background: `${color}0d`,
});
const runtimePanel: React.CSSProperties = {
  border: "1px solid #d1e9ff",
  background: "#f5faff",
  borderRadius: 8,
  padding: 12,
  marginTop: 12,
};
const counterexamplePanel: React.CSSProperties = {
  border: "1px solid #fedf89",
  background: "#fffcf5",
  borderRadius: 8,
  padding: 12,
  marginTop: 12,
};
const scorePanel: React.CSSProperties = {
  border: "1px solid #e4e7ec",
  background: "#f8fafc",
  borderRadius: 8,
  padding: 12,
  marginTop: 12,
};
const miniLabel: React.CSSProperties = { color: "#667085", fontSize: 12, marginBottom: 4 };
const miniPre: React.CSSProperties = {
  fontFamily: "Consolas, 'Courier New', monospace",
  fontSize: 12,
  background: "#fff",
  border: "1px solid #e4e7ec",
  borderRadius: 6,
  padding: 8,
  margin: "0 0 8px",
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
  maxHeight: 180,
  overflowY: "auto",
};
const defectCard: React.CSSProperties = {
  border: "1px solid #e4e7ec",
  borderRadius: 8,
  padding: 14,
  marginTop: 12,
  background: "#fff",
};
const evidenceStyle: React.CSSProperties = {
  fontFamily: "Consolas, monospace",
  fontSize: 12,
  background: "#f8fafc",
  borderRadius: 6,
  padding: "8px 10px",
  margin: "8px 0 0",
  whiteSpace: "pre-wrap",
  color: "#344054",
};
const hintRow: React.CSSProperties = { display: "flex", gap: 10, alignItems: "flex-start" };
const hintBadge = (level: number): React.CSSProperties => ({
  flex: "none",
  fontSize: 11,
  padding: "2px 8px",
  borderRadius: 999,
  background: level === 1 ? "#eef4ff" : level === 2 ? "#fff4e5" : "#ecfdf3",
  color: level === 1 ? "#344d73" : level === 2 ? "#9a6700" : "#16794b",
  border: "1px solid #e4e7ec",
});
const importedCard: React.CSSProperties = {
  border: "1px solid #e4e7ec",
  borderRadius: 8,
  padding: "10px 14px",
};
