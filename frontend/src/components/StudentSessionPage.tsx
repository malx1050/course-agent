import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import type { StudentSessionResponse, Verdict, FinalizedSessionResponse } from "../../../shared/types";
import { errorMessage } from "../api/errors";

type SessionView = StudentSessionResponse | FinalizedSessionResponse;

const verdictLabel: Record<Verdict, string> = {
  correct: "✅ 正确",
  partial: "🟡 部分正确",
  needs_improvement: "🔴 需改进",
};

const questionTypeLabel: Record<string, string> = {
  short_answer: "简答题",
  command_analysis: "命令分析",
  single_choice: "单选题",
  multiple_choice: "多选题",
  true_false: "判断题",
  fill_blank: "填空题",
  code_analysis: "代码分析",
  code_submission: "C++ 代码题",
};

function formatStudentAnswer(type: string, content: string, options: Array<{ id: string; text: string }>) {
  if (!["single_choice", "multiple_choice", "true_false"].includes(type)) return content;
  try {
    const selected: unknown = JSON.parse(content);
    if (!Array.isArray(selected)) return content;
    return selected.map((id) => options.find((option) => option.id === String(id))?.text ?? String(id)).join("、");
  } catch {
    return content;
  }
}

export default function StudentSessionPage() {
  const { id } = useParams<{ id: string }>();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [session, setSession] = useState<SessionView | null>(null);
  const [loading, setLoading] = useState(true);
  const [input, setInput] = useState("");
  const [selectedOptions, setSelectedOptions] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState("");

  const fetchSession = useCallback(async (): Promise<SessionView | null> => {
    if (!id) return null;
    try {
      const { data } = await api.get<SessionView>(`/student/sessions/${id}`);
      setSession(data);
      setErr("");
      return data;
    } catch (e: unknown) {
      setErr(errorMessage(e, "加载会话失败"));
      return null;
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void fetchSession();
  }, [fetchSession]);

  useEffect(() => {
    if (!session || session.status !== "in_progress") return;
    const timer = window.setInterval(() => void fetchSession(), 1500);
    return () => window.clearInterval(timer);
  }, [session?.id, session?.status, fetchSession]);

  useEffect(() => {
    setInput("");
    setSelectedOptions([]);
  }, [session?.currentIndex]);

  if (loading) return <div style={{ padding: 40 }}>加载中...</div>;
  if (err) return <div style={{ padding: 40, color: "#e74c3c" }}>{err}</div>;
  if (!session) return null;

  // Finalized 状态 → 成绩页
  if (session.status === "finalized") {
    const f = session as FinalizedSessionResponse;
    return (
      <div style={{ padding: 40, maxWidth: 720, margin: "0 auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }}>
          <h2 style={{ margin: 0 }}>🎉 答题完成</h2>
          <button onClick={() => { logout(); navigate("/login"); }} style={btnGhost}>退出登录</button>
        </div>
        <div style={{ background: "#f0f7ff", padding: 24, borderRadius: 12, marginBottom: 24 }}>
          <div style={{ fontSize: 48, fontWeight: "bold", color: "#667eea" }}>
            {f.finalScore?.toFixed(1) ?? "-"}
          </div>
          <div style={{ color: "#888" }}>最终得分</div>
        </div>
        <div style={{ background: "#fff", padding: 20, borderRadius: 12, border: "1px solid #eee", marginBottom: 24 }}>
          <h3 style={{ marginTop: 0 }}>总体评语</h3>
          <p style={{ lineHeight: 1.7, whiteSpace: "pre-wrap" }}>{f.finalComment}</p>
        </div>
        <div>
          <h3>各题得分</h3>
          {f.questions.map((q) => {
            const latest = q.answers[q.answers.length - 1];
            const score = f.scores?.find((item) => item.questionId === q.id);
            return (
              <div key={q.id} style={{ padding: 16, background: "#fafafa", borderRadius: 8, marginBottom: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 12, fontWeight: "bold" }}>
                  <span>第 {q.order} 题 · {q.body}</span>
                  <span style={{ color: "#667eea", whiteSpace: "nowrap" }}>
                    {score ? `${score.score} 分` : "暂无分项分数"}
                  </span>
                </div>
                <div style={{ marginTop: 8, fontSize: 13, color: "#555" }}>
                  最终评语：{score?.comment ?? latest?.feedback ?? "（无回答）"}
                </div>
                {latest?.reasoning && <div style={reasoningPanel}>
                  <strong>评分依据 · {latest.score.toFixed(1)} / {latest.maxScore.toFixed(1)}</strong>
                  <p style={{ margin: "6px 0 10px" }}>{latest.reasoning}</p>
                  {latest.scoreBreakdown.map((criterion) => <div key={criterion.id} style={criterionRow}>
                    <span>{criterion.covered ? "✓" : "○"} {criterion.title}</span>
                    <span>{criterion.score.toFixed(1)} / {criterion.maxScore.toFixed(1)}</span>
                    <small style={{ gridColumn: "1 / -1", color: "#64748b" }}>{criterion.rationale}</small>
                    {criterion.evidence && <small style={{ gridColumn: "1 / -1", color: "#475467" }}>依据原文：{criterion.evidence}</small>}
                  </div>)}
                </div>}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // in_progress 状态 → 答题页
  const currentQ = session.questions[session.currentIndex];
  if (!currentQ) {
    return <div style={{ padding: 40, color: "#e74c3c" }}>当前题目不存在，请刷新页面后重试。</div>;
  }
  const latestAnswer = currentQ.answers[currentQ.answers.length - 1];
  const currentAnswerProcessing = latestAnswer?.evaluationStatus === "processing";
  const currentAnswerFailed = latestAnswer?.evaluationStatus === "failed";
  const needsFollowUp = Boolean(latestAnswer && !currentAnswerProcessing && !latestAnswer.isComplete);
  const liveScores = session.questions.map((q) => q.answers[q.answers.length - 1]).filter(Boolean);
  const liveTotal = liveScores.reduce((sum, answer) => sum + answer.score, 0);
  const liveMax = session.questions.reduce((sum, question) => sum + question.maxScore, 0);
  const allComplete = session.questions.every((question) => question.answers[question.answers.length - 1]?.isComplete);
  const pendingEvaluations = session.questions.flatMap((question, index) => question.answers
    .filter((answer) => answer.evaluationStatus === "processing")
    .map((answer) => ({ questionId: question.id, index, content: formatStudentAnswer(question.type, answer.content, question.options) })));

  async function submitAnswer() {
    const isChoice = ["single_choice", "multiple_choice", "true_false"].includes(currentQ.type);
    if ((!isChoice && !input.trim()) || (isChoice && selectedOptions.length === 0) || submitting) return;
    setSubmitting(true);
    setErr("");
    try {
      await api.post(
        `/student/sessions/${id}/${currentQ.type === "code_submission" ? "code-answers" : "answers"}`,
        { content: isChoice ? JSON.stringify(selectedOptions) : input.trim() },
      );
      setInput("");
      setSelectedOptions([]);
      const updated = await fetchSession();
      // 代码题提交后停留在当前题，展示引擎分析；题目仍可重复提交以获取更高层级提示
      if (currentQ.type === "code_submission") return;
      if (updated && updated.questions.length > 1) {
        const nextPending = updated.questions.findIndex((question, index) => index !== updated.currentIndex
          && !question.answers[question.answers.length - 1]?.isComplete
          && question.answers[question.answers.length - 1]?.evaluationStatus !== "processing");
        const nextIndex = nextPending >= 0 ? nextPending : (updated.currentIndex + 1) % updated.questions.length;
        if (nextIndex !== updated.currentIndex) {
          await api.post(`/student/sessions/${id}/navigate`, { index: nextIndex });
          await fetchSession();
        }
      }
    } catch (e: unknown) {
      setErr(errorMessage(e, "提交失败"));
    } finally {
      setSubmitting(false);
    }
  }

  async function navigateTo(index: number) {
    if (!session || submitting || index < 0 || index >= session.questions.length || index === session.currentIndex) return;
    setErr("");
    try {
      await api.post(`/student/sessions/${id}/navigate`, { index });
      await fetchSession();
    } catch (e: unknown) {
      setErr(errorMessage(e, "切换题目失败"));
    }
  }

  async function finalize() {
    if (!confirm("确认提交全部并查看实时成绩？提交后不可修改。")) return;
    try {
      await api.post(`/student/sessions/${id}/finalize`);
      await fetchSession();
    } catch (e: unknown) {
      setErr(errorMessage(e, "提交失败"));
    }
  }

  return (
    <div style={{ padding: 40, maxWidth: 720, margin: "0 auto" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }}>
        <h2 style={{ margin: 0, fontSize: 20 }}>{session.questionSetTitle}</h2>
        <button onClick={() => { logout(); navigate("/login"); }} style={btnGhost}>退出</button>
      </div>

      <nav aria-label="题目导航" style={questionNav}>
        <button disabled={session.currentIndex === 0} onClick={() => void navigateTo(session.currentIndex - 1)} style={btnSecondary}>← 上一题</button>
        <div style={questionIndexList}>
          {session.questions.map((question, index) => {
            const done = question.answers[question.answers.length - 1]?.isComplete;
            return (
              <button key={question.id} aria-current={index === session.currentIndex ? "step" : undefined}
                onClick={() => void navigateTo(index)}
                style={{ ...questionIndexButton, ...(index === session.currentIndex ? questionIndexCurrent : {}), ...(done ? questionIndexDone : {}) }}>
                {index + 1}
              </button>
            );
          })}
        </div>
        <button disabled={session.currentIndex === session.questions.length - 1}
          onClick={() => void navigateTo(session.currentIndex + 1)} style={btnSecondary}>下一题 →</button>
      </nav>

      {pendingEvaluations.length > 0 && <div role="status" aria-live="polite" style={{ ...processingPanel, marginBottom: 18 }}>
        <span style={processingDot} />
        <div style={{ flex: 1, minWidth: 0 }}><strong>Qwen 正在后台评价 {pendingEvaluations.length} 条回答</strong>
          <div style={{ display: "grid", gap: 4, marginTop: 6 }}>{pendingEvaluations.map((item) => <button key={`${item.questionId}-${item.index}`} onClick={() => void navigateTo(item.index)} style={processingAnswerLink}>
            第 {item.index + 1} 题 · {item.content.length > 100 ? `${item.content.slice(0, 100)}…` : item.content}
          </button>)}</div>
        </div>
      </div>}

      {/* 重要提示 */}
      {session.currentIndex === 0 && session.questions.every((q) => q.answers.length === 0) && (
        <div style={{ background: "#fff3cd", padding: 12, borderRadius: 8, marginBottom: 20, fontSize: 13 }}>
          每轮提交后立即评分和追问；可以先浏览其他题，全部完成后才能交卷。
        </div>
      )}
      {liveScores.length > 0 && (
        <div style={{ background: "#f0f7ff", padding: 14, borderRadius: 8, marginBottom: 18 }}>
          当前实时总分：<strong style={{ color: "#667eea" }}>{liveTotal.toFixed(1)} / {liveMax.toFixed(1)}</strong>
        </div>
      )}

      {/* 当前题目 */}
      <div style={{
        background: "#fff",
        padding: 24,
        borderRadius: 12,
        border: "1px solid #eee",
        marginBottom: 24,
      }}>
        <div style={{ fontSize: 12, color: "#64748b", marginBottom: 8 }}>{questionTypeLabel[currentQ.type]} · {currentQ.maxScore} 分</div>
        <div style={{ fontWeight: 700, fontSize: 18, marginBottom: 16 }}>
          {currentQ.body}
        </div>

        {currentAnswerProcessing && latestAnswer && <div role="status" aria-live="polite" style={processingPanel}>
          <span style={processingDot} />
          <div><strong>正在评价这条回答</strong><div style={{ marginTop: 4, whiteSpace: "pre-wrap" }}>{formatStudentAnswer(currentQ.type, latestAnswer.content, currentQ.options)}</div></div>
        </div>}

        {/* 历史回答 */}
        {currentQ.answers.length > 0 && (
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 12, color: "#999", marginBottom: 8 }}>你的历史回答：</div>
            {currentQ.answers.map((a) => (
              <div key={a.id} style={{
                padding: 12,
                background: "#fafafa",
                borderRadius: 8,
                marginBottom: 8,
              }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                  <span>{a.evaluationStatus === "processing" ? "正在处理" : a.evaluationStatus === "failed" ? "评价失败" : `回答 · ${verdictLabel[a.verdict]}`}</span>
                  <span style={{ color: "#aaa" }}>{new Date(a.createdAt).toLocaleTimeString()}</span>
                </div>
                {currentQ.type === "code_submission" ? (
                  <pre style={codeAnswerBlock}>{a.content}</pre>
                ) : (
                  <div style={{ marginTop: 6, fontSize: 14, whiteSpace: "pre-wrap" }}>{formatStudentAnswer(currentQ.type, a.content, currentQ.options)}</div>
                )}
                {a.evaluationStatus === "completed" && <div style={{ marginTop: 8, fontSize: 13, color: "#667eea", fontWeight: 600 }}>
                  本轮得分：{a.score.toFixed(1)} / {a.maxScore.toFixed(1)}
                </div>}
                {a.evaluationStatus === "processing" && <div role="status" aria-live="polite" style={{ marginTop: 8, color: "#8a5b13", fontSize: 13 }}>Qwen 正在分析这条回答，可以先继续其他题。</div>}
                {a.feedback !== a.followUpQuestion && (
                  <div style={{ marginTop: 8, fontSize: 13, color: "#555", fontStyle: "italic" }}>
                    💬 {a.feedback}
                  </div>
                )}
                {a.followUpQuestion && (
                  <div style={{ marginTop: 8, fontSize: 13, color: "#7a4d00", background: "#fff7df", padding: 8, borderRadius: 6 }}>
                    🔎 追问：{a.followUpQuestion}
                  </div>
                )}
                {a.reasoning && (
                  <div style={reasoningPanel}>
                    <strong>评分依据 · {a.score.toFixed(1)} / {a.maxScore.toFixed(1)}</strong>
                    <p style={{ margin: "6px 0 10px" }}>{a.reasoning}</p>
                    {a.scoreBreakdown.map((criterion) => (
                      <div key={criterion.id} style={criterionRow}>
                        <span>{criterion.covered ? "✓" : "○"} {criterion.title}</span>
                        <span>{criterion.score.toFixed(1)} / {criterion.maxScore.toFixed(1)}</span>
                        <small style={{ gridColumn: "1 / -1", color: "#64748b" }}>{criterion.rationale}</small>
                        {criterion.evidence && <small style={{ gridColumn: "1 / -1", color: "#475467" }}>依据原文：{criterion.evidence}</small>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* 回答输入 */}
        {["single_choice", "multiple_choice", "true_false"].includes(currentQ.type) ? (
          <div role={currentQ.type === "single_choice" || currentQ.type === "true_false" ? "radiogroup" : "group"} aria-label="选择答案" style={{ display: "grid", gap: 8 }}>
            {currentQ.options.map((option) => {
              const checked = selectedOptions.includes(option.id);
              const single = currentQ.type !== "multiple_choice";
              return (
                <label key={option.id} style={{ ...choiceOption, ...(checked ? choiceOptionSelected : {}) }}>
                  <input type={single ? "radio" : "checkbox"} name={`question-${currentQ.id}`} checked={checked}
                    onChange={() => setSelectedOptions(single ? [option.id] : checked ? selectedOptions.filter((id) => id !== option.id) : [...selectedOptions, option.id])} />
                  <span>{option.text}</span>
                </label>
              );
            })}
          </div>
        ) : currentQ.type === "fill_blank" ? (
          <input value={input} onChange={(event) => setInput(event.target.value)} placeholder="填写答案" style={answerInput} />
        ) : (
          <textarea value={input} onChange={(event) => setInput(event.target.value)}
            placeholder={needsFollowUp ? "请针对上方追问补充回答..." : currentQ.type === "code_submission" ? "编写或粘贴 C++ 代码；提交后立即给出编译/运行判定、证据、提示与得分..." : currentQ.type === "code_analysis" ? "粘贴或编写代码分析..." : "在这里输入你的回答..."}
            rows={currentQ.type === "code_submission" ? 14 : currentQ.type === "code_analysis" ? 8 : 4}
            style={currentQ.type === "code_submission" ? { ...answerTextarea, fontFamily: "Consolas, 'Courier New', monospace" } : answerTextarea} />
        )}
        {err && <div style={{ color: "#e74c3c", fontSize: 13, marginTop: 8 }}>{err}</div>}
        <div style={paginationFooter}>
          <button onClick={() => void navigateTo(session.currentIndex - 1)} disabled={session.currentIndex === 0} style={btnSecondary}>← 上一题</button>
          <button onClick={submitAnswer} disabled={submitting || currentAnswerProcessing || (["single_choice", "multiple_choice", "true_false"].includes(currentQ.type) ? selectedOptions.length === 0 : !input.trim())} style={btnPrimary}>
            {currentAnswerProcessing ? "正在后台评价..." : submitting ? "正在提交..." : currentAnswerFailed ? "重新提交回答" : needsFollowUp ? "提交补充回答" : currentQ.type === "code_submission" ? "提交代码并分析" : "提交回答"}
          </button>
          <button onClick={() => void navigateTo(session.currentIndex + 1)} disabled={session.currentIndex === session.questions.length - 1} style={btnSecondary}>下一题 →</button>
        </div>
        <button onClick={finalize} disabled={submitting || !allComplete} style={{ ...btnPrimary, marginTop: 12 }}>
          提交全部并查看成绩{!allComplete ? " · 仍有题目未完成" : ""}
        </button>
      </div>
    </div>
  );
}

const btnPrimary: React.CSSProperties = {
  padding: "10px 20px",
  background: "#667eea",
  color: "#fff",
  border: "none",
  borderRadius: 8,
  cursor: "pointer",
  fontSize: 14,
};
const btnSecondary: React.CSSProperties = {
  padding: "10px 20px",
  background: "#fff",
  color: "#667eea",
  border: "1px solid #667eea",
  borderRadius: 8,
  cursor: "pointer",
  fontSize: 14,
};
const btnGhost: React.CSSProperties = {
  padding: "6px 12px",
  background: "transparent",
  color: "#888",
  border: "1px solid #ddd",
  borderRadius: 6,
  cursor: "pointer",
  fontSize: 12,
};
const questionNav: React.CSSProperties = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 18 };
const questionIndexList: React.CSSProperties = { display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 6 };
const questionIndexButton: React.CSSProperties = { width: 36, height: 36, border: "1px solid #cbd5e1", background: "#fff", borderRadius: 6, cursor: "pointer", color: "#475569" };
const questionIndexCurrent: React.CSSProperties = { borderColor: "#287c69", background: "#e7f4f0", color: "#155e4f", fontWeight: 700 };
const questionIndexDone: React.CSSProperties = { boxShadow: "inset 0 -3px 0 #3b8e77" };
const paginationFooter: React.CSSProperties = { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 14 };
const reasoningPanel: React.CSSProperties = { marginTop: 12, padding: 12, background: "#f2f7f5", borderRadius: 6, color: "#24584a", fontSize: 13 };
const processingPanel: React.CSSProperties = { display: "flex", alignItems: "flex-start", gap: 10, padding: 12, marginBottom: 16, border: "1px solid #efd7a7", borderRadius: 6, background: "#fff9eb", color: "#80530f", fontSize: 13 };
const processingDot: React.CSSProperties = { flex: "0 0 9px", width: 9, height: 9, marginTop: 4, borderRadius: "50%", background: "#d29327", animation: "pulse 1.2s ease-in-out infinite" };
const processingAnswerLink: React.CSSProperties = { padding: "4px 0", border: 0, background: "transparent", color: "#80530f", textAlign: "left", cursor: "pointer", overflowWrap: "anywhere", fontSize: 12 };
const criterionRow: React.CSSProperties = { display: "grid", gridTemplateColumns: "1fr auto", gap: "4px 12px", padding: "8px 0", borderTop: "1px solid #d8e8e2" };
const choiceOption: React.CSSProperties = { display: "flex", alignItems: "center", gap: 10, border: "1px solid #d0d5dd", borderRadius: 6, padding: 12, cursor: "pointer" };
const choiceOptionSelected: React.CSSProperties = { borderColor: "#287c69", background: "#f0f8f5" };
const answerInput: React.CSSProperties = { width: "100%", minHeight: 44, padding: 12, border: "1px solid #cbd5e1", borderRadius: 6 };
const answerTextarea: React.CSSProperties = { width: "100%", padding: 12, border: "1px solid #cbd5e1", borderRadius: 6, fontSize: 14, resize: "vertical", fontFamily: "inherit" };
const codeAnswerBlock: React.CSSProperties = { margin: "8px 0 0", padding: 12, background: "#0f172a", color: "#e2e8f0", borderRadius: 6, fontSize: 12, lineHeight: 1.5, whiteSpace: "pre-wrap", overflowX: "auto" };
