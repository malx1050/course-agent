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

export default function StudentSessionPage() {
  const { id } = useParams<{ id: string }>();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [session, setSession] = useState<SessionView | null>(null);
  const [loading, setLoading] = useState(true);
  const [input, setInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState("");

  const fetchSession = useCallback(async () => {
    if (!id) return;
    try {
      const { data } = await api.get<SessionView>(`/student/sessions/${id}`);
      setSession(data);
    } catch (e: unknown) {
      setErr(errorMessage(e, "加载会话失败"));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void fetchSession();
  }, [fetchSession]);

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
            const best = q.answers.find((a) => a.isBest);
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
                  最终评语：{score?.comment ?? best?.feedback ?? "（无回答）"}
                </div>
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
  const isLast = session.currentIndex >= session.questions.length - 1;

  async function submitAnswer() {
    if (!input.trim() || submitting) return;
    setSubmitting(true);
    setErr("");
    try {
      await api.post(`/student/sessions/${id}/answers`, { content: input.trim() });
      setInput("");
      await fetchSession();
    } catch (e: unknown) {
      setErr(errorMessage(e, "提交失败"));
    } finally {
      setSubmitting(false);
    }
  }

  async function advance() {
    try {
      await api.post(`/student/sessions/${id}/advance`);
      await fetchSession();
    } catch (e: unknown) {
      setErr(errorMessage(e, "推进失败"));
    }
  }

  async function finalize() {
    if (!confirm("确认提交全部并触发最终评分？提交后不可修改。")) return;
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
        <h2 style={{ margin: 0 }}>💡 实验答题 · 第 {session.currentIndex + 1} / {session.questions.length} 题</h2>
        <button onClick={() => { logout(); navigate("/login"); }} style={btnGhost}>退出</button>
      </div>

      {/* 重要提示 */}
      {session.currentIndex === 0 && session.questions.every((q) => q.answers.length === 0) && (
        <div style={{ background: "#fff3cd", padding: 12, borderRadius: 8, marginBottom: 20, fontSize: 13 }}>
          ⓘ 每题会有即时反馈，但<strong>最终分数将在全部题目完成后给出</strong>。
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
        <div style={{ fontWeight: "bold", fontSize: 16, marginBottom: 16 }}>
          {currentQ.body}
        </div>

        {/* 历史回答 */}
        {currentQ.answers.length > 0 && (
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 12, color: "#999", marginBottom: 8 }}>你的历史回答：</div>
            {currentQ.answers.map((a) => (
              <div key={a.id} style={{
                padding: 12,
                background: a.isBest ? "#f0fff0" : "#fafafa",
                borderRadius: 8,
                marginBottom: 8,
                borderLeft: a.isBest ? "3px solid #2ecc71" : "3px solid transparent",
              }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                  <span>{a.isBest ? "🏆 最佳回答" : "回答"} · {verdictLabel[a.verdict]}</span>
                  <span style={{ color: "#aaa" }}>{new Date(a.createdAt).toLocaleTimeString()}</span>
                </div>
                <div style={{ marginTop: 6, fontSize: 14, whiteSpace: "pre-wrap" }}>{a.content}</div>
                <div style={{ marginTop: 8, fontSize: 13, color: "#555", fontStyle: "italic" }}>
                  💬 {a.feedback}
                </div>
                {a.followUpQuestion && (
                  <div style={{ marginTop: 8, fontSize: 13, color: "#7a4d00", background: "#fff7df", padding: 8, borderRadius: 6 }}>
                    🔎 追问：{a.followUpQuestion}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* 回答输入 */}
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
            placeholder={currentQ.answers.some((a) => a.followUpQuestion) ? "请针对上方追问补充回答..." : "在这里输入你的回答..."}
          rows={4}
          style={{
            width: "100%",
            padding: 12,
            border: "1px solid #ddd",
            borderRadius: 8,
            fontSize: 14,
            resize: "vertical",
            boxSizing: "border-box",
          }}
        />
        {err && <div style={{ color: "#e74c3c", fontSize: 13, marginTop: 8 }}>{err}</div>}
        <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
          <button onClick={submitAnswer} disabled={submitting || !input.trim()} style={btnPrimary}>
            {submitting ? "评价中..." : currentQ.answers.some((a) => a.followUpQuestion) ? "提交补充回答" : "提交回答"}
          </button>
          {currentQ.answers.length > 0 && !isLast && (
            <button onClick={advance} style={btnSecondary}>继续下一题 →</button>
          )}
          {isLast && currentQ.answers.length > 0 && (
            <button onClick={finalize} style={btnPrimary}>✅ 提交全部并查看成绩</button>
          )}
        </div>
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
