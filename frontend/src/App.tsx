import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth/AuthContext";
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
  if (!user) return <Navigate to="/login" replace />;
  if (user.role === "teacher") return <Navigate to="/teacher" replace />;
  return (
    <div style={{ padding: 80, textAlign: "center" }}>
      <h2>欢迎，{user.name}！</h2>
      <p>请从课程链接中进入答题会话。</p>
      <p style={{ color: "#888", fontSize: 13 }}>
        （开发提示：后端已为你创建好会话后，可访问 <code>/student/sessions/{"{sessionId}"}</code> 开始答题）
      </p>
    </div>
  );
}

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
