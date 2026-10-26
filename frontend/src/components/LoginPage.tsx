import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { errorMessage } from "../api/errors";

export default function LoginPage() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setLoading(true);
    try {
      await login(username.trim(), password);
      navigate("/");
    } catch (e: unknown) {
      setErr(errorMessage(e, "登录失败，请检查用户名或密码"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{
      minHeight: "100vh",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      background: "linear-gradient(135deg, #667eea 0%, #764ba2 100%)",
    }}>
      <div style={{
        background: "#fff",
        padding: "40px",
        borderRadius: "12px",
        boxShadow: "0 20px 60px rgba(0,0,0,0.2)",
        width: "360px",
      }}>
        <h1 style={{ margin: "0 0 8px", fontSize: "24px", color: "#333" }}>
          计算机网络实验课程
        </h1>
        <p style={{ margin: "0 0 24px", color: "#888", fontSize: "14px" }}>
          智能教学互动系统
        </p>
        <form onSubmit={onSubmit}>
          <input
            type="text"
            placeholder="输入用户名"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            style={{
              width: "100%",
              padding: "12px 16px",
              border: "1px solid #ddd",
              borderRadius: "8px",
              fontSize: "14px",
              marginBottom: "16px",
              boxSizing: "border-box",
            }}
          />
          <input
            type="password"
            placeholder="输入密码"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            style={{
              width: "100%",
              padding: "12px 16px",
              border: "1px solid #ddd",
              borderRadius: "8px",
              fontSize: "14px",
              marginBottom: "16px",
              boxSizing: "border-box",
            }}
          />
          {err && (
            <div style={{ color: "#e74c3c", fontSize: "13px", marginBottom: "12px" }}>
              {err}
            </div>
          )}
          <button
            type="submit"
            disabled={loading || !username.trim() || !password}
            style={{
              width: "100%",
              padding: "12px",
              background: "#667eea",
              color: "#fff",
              border: "none",
              borderRadius: "8px",
              fontSize: "14px",
              cursor: loading ? "wait" : "pointer",
            }}
          >
            {loading ? "登录中..." : "登录"}
          </button>
        </form>
        <div style={{
          marginTop: "24px",
          padding: "16px",
          background: "#f8f9fa",
          borderRadius: "8px",
          fontSize: "12px",
          color: "#666",
        }}>
          <div style={{ fontWeight: "bold", marginBottom: "8px" }}>开发环境测试账号：</div>
          <div>教师：teacher01 / Teacher@123</div>
          <div>学生：studentA / Student@123</div>
          <div>学生：studentB / Student@123</div>
        </div>
      </div>
    </div>
  );
}
