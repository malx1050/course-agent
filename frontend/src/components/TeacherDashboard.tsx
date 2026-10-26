import { useEffect, useState } from "react";
import { api } from "../api/client";
import { errorMessage } from "../api/errors";
import { useAuth } from "../auth/AuthContext";
import { useNavigate } from "react-router-dom";

interface QuestionSetSummary {
  id: string;
  title: string;
  _count?: { questions: number };
  createdAt: string;
}

interface QuestionItem {
  id: string;
  questionSetId: string;
  order: number;
  body: string;
  referenceAnswer: string;
  scoringPoints: string;
  type: "short_answer" | "command_analysis" | "multiple_choice";
  maxScore: number;
}

type QuestionDraft = Omit<QuestionItem, "id" | "questionSetId">;

const emptyQuestion: QuestionDraft = {
  order: 1,
  body: "",
  referenceAnswer: "",
  scoringPoints: "",
  type: "short_answer",
  maxScore: 10,
};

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
    score: number | null;
    comment: string | null;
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
  const [questions, setQuestions] = useState<QuestionItem[]>([]);
  const [questionDraft, setQuestionDraft] = useState<QuestionDraft>(emptyQuestion);
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [createdSessionLinks, setCreatedSessionLinks] = useState<string[]>([]);

  async function load() {
    const { data } = await api.get("/teacher/question-sets");
    setQuestionSets(data);
    setLoading(false);
  }
  useEffect(() => { load(); }, []);

  async function createQuestionSet() {
    if (!newTitle.trim()) return;
    try {
      await api.post("/teacher/question-sets", { title: newTitle.trim() });
      setNewTitle("");
      await load();
    } catch (e: unknown) {
      setError(errorMessage(e, "创建题集失败"));
    }
  }

  async function selectQuestionSet(id: string) {
    setSelSet(id);
    setEditingQuestionId(null);
    setQuestionDraft(emptyQuestion);
    try {
      const { data } = await api.get(`/teacher/question-sets/${id}`);
      setQuestions(data.questions ?? []);
    } catch (e: unknown) {
      setError(errorMessage(e, "加载题目失败"));
    }
  }

  async function saveQuestion() {
    if (!selSet || !questionDraft.body.trim() || !questionDraft.referenceAnswer.trim() || !questionDraft.scoringPoints.trim()) return;
    try {
      const payload = {
        ...questionDraft,
        body: questionDraft.body.trim(),
        referenceAnswer: questionDraft.referenceAnswer.trim(),
        scoringPoints: questionDraft.scoringPoints.trim(),
      };
      if (editingQuestionId) {
        await api.put(`/teacher/questions/${editingQuestionId}`, payload);
      } else {
        await api.post("/teacher/questions", { ...payload, questionSetId: selSet });
      }
      await selectQuestionSet(selSet);
      setQuestionDraft(emptyQuestion);
      setEditingQuestionId(null);
      await load();
    } catch (e: unknown) {
      setError(errorMessage(e, "保存题目失败"));
    }
  }

  async function removeQuestion(id: string) {
    if (!confirm("确认删除这道题？已有学生回答的题目无法删除。")) return;
    try {
      await api.delete(`/teacher/questions/${id}`);
      if (selSet) await selectQuestionSet(selSet);
      await load();
    } catch (e: unknown) {
      setError(errorMessage(e, "删除题目失败"));
    }
  }

  async function createSessions() {
    if (!selSet || !studentIds.trim()) return;
    const ids = studentIds.split(",").map((s) => s.trim()).filter(Boolean);
    try {
      const { data } = await api.post<{ sessions: Array<{ id: string }> }>("/teacher/sessions", { studentIds: ids, questionSetId: selSet });
      setCreatedSessionLinks(data.sessions.map((session) => window.location.origin + "/student/sessions/" + session.id));
      setStudentIds("");
    } catch (e: unknown) {
      setError(errorMessage(e, "创建会话失败"));
    }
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
      {error && <div style={{ ...alertBox, marginBottom: 16 }} onClick={() => setError("")}>{error}</div>}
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
              onClick={() => selectQuestionSet(qs.id)}
              style={{
                padding: 12,
                background: selSet === qs.id ? "#f0f7ff" : "#fafafa",
                border: selSet === qs.id ? "2px solid #667eea" : "1px solid #eee",
                borderRadius: 8,
                cursor: "pointer",
              }}>
              <div style={{ fontWeight: "bold" }}>{qs.title}</div>
              <div style={{ fontSize: 12, color: "#888" }}>
                {qs._count?.questions ?? 0} 道题 · 创建于 {new Date(qs.createdAt).toLocaleDateString()}
              </div>
            </div>
          ))}
        </div>
      </section>

      {selSet && (
        <section style={card}>
          <h2 style={{ marginTop: 0 }}>📝 题目管理</h2>
          <div style={{ display: "grid", gap: 8, marginBottom: 16 }}>
            <div style={{ display: "flex", gap: 8 }}>
              <input type="number" min={1} value={questionDraft.order} onChange={(e) => setQuestionDraft({ ...questionDraft, order: Number(e.target.value) })} style={{ ...input, flex: "0 0 70px" }} aria-label="题目序号" />
              <select value={questionDraft.type} onChange={(e) => setQuestionDraft({ ...questionDraft, type: e.target.value as QuestionDraft["type"] })} style={input}>
                <option value="short_answer">简答题</option>
                <option value="command_analysis">命令分析</option>
                <option value="multiple_choice">选择题</option>
              </select>
              <input type="number" min={0.01} step={0.5} value={questionDraft.maxScore} onChange={(e) => setQuestionDraft({ ...questionDraft, maxScore: Number(e.target.value) })} style={{ ...input, flex: "0 0 100px" }} aria-label="题目满分" />
            </div>
            <textarea value={questionDraft.body} onChange={(e) => setQuestionDraft({ ...questionDraft, body: e.target.value })} placeholder="题目正文" rows={2} style={textarea} />
            <textarea value={questionDraft.referenceAnswer} onChange={(e) => setQuestionDraft({ ...questionDraft, referenceAnswer: e.target.value })} placeholder="参考答案（仅教师和最终评分使用）" rows={2} style={textarea} />
            <textarea value={questionDraft.scoringPoints} onChange={(e) => setQuestionDraft({ ...questionDraft, scoringPoints: e.target.value })} placeholder="评分要点" rows={2} style={textarea} />
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={saveQuestion} style={btnPrimary}>{editingQuestionId ? "保存修改" : "添加题目"}</button>
              {editingQuestionId && <button onClick={() => { setEditingQuestionId(null); setQuestionDraft(emptyQuestion); }} style={btnSecondary}>取消编辑</button>}
            </div>
          </div>
          {questions.map((q) => (
            <div key={q.id} style={{ padding: 12, background: "#fafafa", borderRadius: 8, marginBottom: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <strong>第 {q.order} 题 · {q.body}</strong>
                <span style={{ color: "#667eea", whiteSpace: "nowrap" }}>{q.maxScore} 分</span>
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <button onClick={() => { setEditingQuestionId(q.id); setQuestionDraft({ order: q.order, body: q.body, referenceAnswer: q.referenceAnswer, scoringPoints: q.scoringPoints, type: q.type, maxScore: q.maxScore }); }} style={btnSecondary}>编辑</button>
                <button onClick={() => removeQuestion(q.id)} style={btnDanger}>删除</button>
              </div>
            </div>
          ))}
        </section>
      )}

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
          {createdSessionLinks.length > 0 && (
            <div style={{ marginTop: 16, padding: 12, background: "#f0f7ff", borderRadius: 8 }}>
              <div style={{ fontWeight: "bold", marginBottom: 8 }}>会话链接（复制给对应学生）</div>
              {createdSessionLinks.map((link) => (
                <div key={link} style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}>
                  <code style={{ flex: 1, overflowWrap: "anywhere", fontSize: 12 }}>{link}</code>
                  <button onClick={() => navigator.clipboard?.writeText(link)} style={btnSecondary}>复制</button>
                </div>
              ))}
            </div>
          )}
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
                  {q.verdict ? `判定: ${q.verdict}` : "未作答"} · 得分: {q.score ?? "-"} / {q.maxScore}
                </div>
                {q.comment && <div style={{ fontSize: 13, color: "#555", marginTop: 6 }}>{q.comment}</div>}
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
const textarea: React.CSSProperties = {
  width: "100%",
  padding: "10px 14px",
  border: "1px solid #ddd",
  borderRadius: 8,
  fontSize: 14,
  fontFamily: "inherit",
  resize: "vertical",
  boxSizing: "border-box",
};
const alertBox: React.CSSProperties = {
  padding: "10px 14px",
  background: "#fff1f0",
  color: "#cf1322",
  border: "1px solid #ffa39e",
  borderRadius: 8,
  cursor: "pointer",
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
const btnDanger: React.CSSProperties = {
  ...btnSecondary,
  color: "#cf1322",
  borderColor: "#ffa39e",
};
