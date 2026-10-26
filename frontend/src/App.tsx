import { useEffect, useState } from "react";
import { BrowserRouter, Routes, Route, Navigate, useNavigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth/AuthContext";
import { api } from "./api/client";
import { errorMessage } from "./api/errors";
import type { StudentSessionSummary } from "../../shared/types";
import LoginPage from "./components/LoginPage";
import StudentSessionPage from "./components/StudentSessionPage";
import TeacherDashboard from "./components/TeacherDashboard";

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
  const [error, setError] = useState("");

  useEffect(() => {
    if (user?.role !== "student") return;
    api.get<StudentSessionSummary[]>("/student/sessions")
      .then(({ data }) => setSessions(data))
      .catch((err: unknown) => setError(errorMessage(err, "会话加载失败")));
  }, [user?.role]);

  if (!user) return <Navigate to="/login" replace />;
  if (user.role === "teacher") return <Navigate to="/teacher" replace />;
  return (
    <div style={{ padding: 40, maxWidth: 760, margin: "0 auto" }}>
      <h1 style={{ margin: 0 }}>你好，{user.name}</h1>
      <p style={{ color: "#667085" }}>选择一个会话继续答题。</p>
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
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
