import { useEffect, useState } from "react";
import { BrowserRouter, Routes, Route, Navigate, useNavigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth/AuthContext";
import { api } from "./api/client";
import { errorMessage } from "./api/errors";
import type { StudentSessionSummary } from "../../shared/types";
import LoginPage from "./components/LoginPage";
import StudentSessionPage from "./components/StudentSessionPage";
import TeacherDashboard from "./components/TeacherDashboard";
import ContestProblemsPage from "./components/ContestProblemsPage";
import ContestProblemDetail from "./components/ContestProblemDetail";
import TeacherContestOverview from "./components/TeacherContestOverview";

function ProtectedRoute({ children, requireRole }: {
  children: React.ReactNode;
  requireRole?: "teacher" | "student";
}) {
  const { user, loading } = useAuth();
  if (loading) return <div style={{ padding: 40 }}>加载中...</div>;
  if (!user) return <Navigate to="/login" replace />;
  if (requireRole && user.role !== requireRole) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function HomePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [sessions, setSessions] = useState<StudentSessionSummary[]>([]);
  const [openSets, setOpenSets] = useState<Array<{ id: string; title: string; description: string; closeAt: string | null; _count: { questions: number } }>>([]);
  const [error, setError] = useState("");
  const [joining, setJoining] = useState<string | null>(null);

  async function loadStudentHome() {
    const [sessionResult, setResult] = await Promise.all([
      api.get<StudentSessionSummary[]>("/student/sessions"),
      api.get("/student/question-sets/open"),
    ]);
    setSessions(sessionResult.data);
    setOpenSets(setResult.data);
  }

  useEffect(() => {
    if (user?.role !== "student") return;
    loadStudentHome()
      .catch((err: unknown) => setError(errorMessage(err, "会话加载失败")));
  }, [user?.role]);

  async function joinQuestionSet(questionSetId: string) {
    setJoining(questionSetId);
    setError("");
    try {
      const { data } = await api.post<{ id: string }>(`/student/question-sets/${questionSetId}/sessions`);
      navigate(`/student/sessions/${data.id}`);
    } catch (err: unknown) {
      setError(errorMessage(err, "无法开始答题"));
    } finally {
      setJoining(null);
    }
  }

  if (!user) return <Navigate to="/login" replace />;
  if (user.role === "teacher") return <Navigate to="/teacher" replace />;
  return (
    <div style={{ padding: 40, maxWidth: 760, margin: "0 auto" }}>
      <h1 style={{ margin: 0 }}>你好，{user.name}</h1>
      <p style={{ color: "#667085" }}>选择一个会话继续答题。</p>
      <button onClick={() => navigate("/contest")} style={contestEntryButton}>
        C++ 代码评阅 · 提交代码获取证据化反馈 →
      </button>
      {error && <div style={{ color: "#cf1322", marginBottom: 16 }}>{error}</div>}
      {sessions.length === 0 && !error && <div style={{ background: "#fff", padding: 24, borderRadius: 12 }}>暂无答题会话，请联系教师分配。</div>}
      <div style={{ display: "grid", gap: 12 }}>
        {sessions.map((session) => (
          <button key={session.id} onClick={() => navigate(`/student/sessions/${session.id}`)} style={sessionCard}>
            <span>
              <strong>{session.questionSetTitle}</strong>
              <small> {session.status === "finalized" ? "已完成" : `进行中 · ${session.currentIndex + 1}/${session.questionCount}`}</small>
            </span>
            <span>{session.status === "finalized" ? `${session.finalScore ?? "-"} 分` : "继续 →"}</span>
          </button>
        ))}
      </div>
      <h2 style={{ marginTop: 32 }}>开放中的题目集</h2>
      {openSets.length === 0 && <div style={{ color: "#667085" }}>当前没有开放的题目集。</div>}
      <div style={{ display: "grid", gap: 12 }}>
        {openSets.map((set) => (
          <div key={set.id} style={{ ...sessionCard, cursor: "default" }}>
            <span>
              <strong>{set.title}</strong>
              <small style={{ display: "block", marginTop: 6 }}>{set.description} · {set._count.questions} 道题</small>
              {set.closeAt && <small style={{ display: "block", marginTop: 4 }}>截止：{new Date(set.closeAt).toLocaleString()}</small>}
            </span>
            <button disabled={joining === set.id} onClick={() => void joinQuestionSet(set.id)} style={joinButton}>
              {joining === set.id ? "正在进入..." : "开始答题"}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

const sessionCard: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: 16,
  padding: "18px 20px",
  background: "#fff",
  border: "1px solid #e4e7ec",
  borderRadius: 10,
  color: "#1f2937",
  textAlign: "left",
};

const joinButton: React.CSSProperties = {
  padding: "9px 14px",
  border: 0,
  borderRadius: 8,
  color: "#fff",
  background: "#667eea",
  cursor: "pointer",
};

const contestEntryButton: React.CSSProperties = {
  margin: "4px 0 20px",
  padding: "10px 16px",
  border: "1px solid #287c69",
  borderRadius: 8,
  background: "#eef7f4",
  color: "#155e4f",
  fontWeight: 600,
  cursor: "pointer",
};

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/" element={<ProtectedRoute><HomePage /></ProtectedRoute>} />
          <Route path="/teacher" element={
            <ProtectedRoute requireRole="teacher">
              <TeacherDashboard />
            </ProtectedRoute>
          } />
          <Route path="/student/sessions/:id" element={
            <ProtectedRoute requireRole="student">
              <StudentSessionPage />
            </ProtectedRoute>
          } />
          <Route path="/contest" element={
            <ProtectedRoute>
              <ContestProblemsPage />
            </ProtectedRoute>
          } />
          <Route path="/contest/:id" element={
            <ProtectedRoute>
              <ContestProblemDetail />
            </ProtectedRoute>
          } />
          <Route path="/teacher/contest" element={
            <ProtectedRoute requireRole="teacher">
              <TeacherContestOverview />
            </ProtectedRoute>
          } />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
