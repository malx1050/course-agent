import { useEffect, useState } from "react";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { useNavigate } from "react-router-dom";

interface QuestionSetSummary {
  id: string;
  title: string;
  questions: { id: string }[];
  createdAt: string;
}

interface SessionResult {
  sessionId: string;
  student: { id: string; name: string };
  status: string;
  finalScore: number | null;
  finalizedAt: string | null;
  scores: Array<{
    questionId: string;
    order: number;
    body: string;
    verdict: string | null;
    feedback: string | null;
    maxScore: number;
  }>;
}

export default function TeacherDashboard() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [questionSets, setQuestionSets] = useState<QuestionSetSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [newTitle, setNewTitle] = useState("");
  const [selSet, setSelSet] = useState<string>("");
  const [studentIds, setStudentIds] = useState("");
  const [sessionIdInput, setSessionIdInput] = useState("");
  const [sessionResult, setSessionResult] = useState<SessionResult | null>(null);

  async function load() {
    const { data } = await api.get("/teacher/question-sets");
    setQuestionSets(data);
    setLoading(false);
  }
  useEffect(() => { load(); }, []);

  async function createQuestionSet() {
    if (!newTitle.trim()) return;
    await api.post("/teacher/question-sets", { title: newTitle.trim() });
    setNewTitle("");
    await load();
  }

  async function createSessions() {
    if (!selSet || !studentIds.trim()) return;
    const ids = studentIds.split(",").map((s) => s.trim()).filter(Boolean);
    await api.post("/teacher/sessions", { studentIds: ids, questionSetId: selSet });
    alert(`已为 ${ids.length} 名学生创建会话`);
  }

  async function exportCsv() {
    if (!selSet) return;
    const res = await api.get(`/teacher/question-sets/${selSet}/export`, {
      responseType: "blob",
    });
    const url = URL.createObjectURL(new Blob([res.data], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `results-${selSet}.csv`;
    a.click();
  }

  async function viewSessionResult() {
    if (!sessionIdInput.trim()) return;
    const { data } = await api.get(`/teacher/sessions/${sessionIdInput.trim()}/results`);
    setSessionResult(data);
  }

  if (loading) return <div style={{ padding: 40 }}>加载中...</div>;

  return (
    <div style={{ padding: 40, maxWidth: 960, margin: "0 auto" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 32 }}>
        <h1 style={{ margin: 0 }}>教师管理台</h1>
        <button onClick={() => { logout(); navigate("/login"); }} style={btnGhost}>退出登录</button>
      </div>

      {/* 题集管理 */}
      <section style={card}>
        <h2 style={{ marginTop: 0 }}>📚 题集管理</h2>
        <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          <input
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="新题集标题"
            style={input}
          />
          <button onClick={createQuestionSet} style={btnPrimary}>创建题集</button>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {questionSets.map((qs) => (
            <div key={qs.id}
              onClick={() => setSelSet(qs.id)}
              style={{
                padding: 12,
                background: selSet === qs.id ? "#f0f7ff" : "#fafafa",
                border: selSet === qs.id ? "2px solid #667eea" : "1px solid #eee",
                borderRadius: 8,
                cursor: "pointer",
              }}>
              <div style={{ fontWeight: "bold" }}>{qs.title}</div>
              <div style={{ fontSize: 12, color: "#888" }}>
                {qs.questions?.length ?? 0} 道题 · 创建于 {new Date(qs.createdAt).toLocaleDateString()}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 创建会话 */}
      {selSet && (
        <section style={card}>
          <h2 style={{ marginTop: 0 }}>👥 创建答题会话</h2>
          <div style={{ fontSize: 12, color: "#888", marginBottom: 12 }}>
            输入学生用户名，逗号分隔（如 studentA,studentB）
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <input
              value={studentIds}
              onChange={(e) => setStudentIds(e.target.value)}
              placeholder="studentA, studentB"
              style={input}
            />
            <button onClick={createSessions} style={btnPrimary}>创建</button>
            <button onClick={exportCsv} style={btnSecondary}>导出 CSV</button>
          </div>
        </section>
      )}

      {/* 查看会话成绩 */}
      <section style={card}>
        <h2 style={{ marginTop: 0 }}>📊 查看会话成绩</h2>
        <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          <input
            value={sessionIdInput}
            onChange={(e) => setSessionIdInput(e.target.value)}
            placeholder="输入 Session ID"
            style={input}
          />
          <button onClick={viewSessionResult} style={btnPrimary}>查询</button>
        </div>
        {sessionResult && (
          <div>
            <div style={{
              padding: 16,
              background: sessionResult.status === "finalized" ? "#f0fff0" : "#fffbe6",
              borderRadius: 8,
              marginBottom: 16,
            }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                <span><strong>学生：</strong>{sessionResult.student.name}</span>
                <span>
                  <strong>状态：</strong>
                  {sessionResult.status === "finalized" ? "✅ 已完成" : "⏳ 进行中"}
                </span>
              </div>
              {sessionResult.finalScore !== null && (
                <div style={{ fontSize: 28, fontWeight: "bold", color: "#667eea" }}>
                  {sessionResult.finalScore.toFixed(1)} / {sessionResult.scores.reduce((s, q) => s + q.maxScore, 0)}
                </div>
              )}
            </div>
            {sessionResult.scores.map((q) => (
              <div key={q.questionId} style={{
                padding: 12,
                background: "#fafafa",
                borderRadius: 8,
                marginBottom: 8,
              }}>
                <div style={{ fontWeight: "bold" }}>
                  第 {q.order} 题 · {q.body}
                </div>
                <div style={{ fontSize: 12, color: "#666", marginTop: 6 }}>
                  {q.verdict ? `判定: ${q.verdict}` : "未作答"} · 满分: {q.maxScore}
                </div>
                {q.feedback && (
                  <div style={{ fontSize: 13, color: "#555", marginTop: 6, whiteSpace: "pre-wrap" }}>
                    {q.feedback}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

const card: React.CSSProperties = {
  background: "#fff",
  padding: 24,
  borderRadius: 12,
  border: "1px solid #eee",
  marginBottom: 24,
};
const input: React.CSSProperties = {
  flex: 1,
  padding: "10px 14px",
  border: "1px solid #ddd",
  borderRadius: 8,
  fontSize: 14,
};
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
