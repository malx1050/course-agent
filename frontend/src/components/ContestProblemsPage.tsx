import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { errorMessage } from "../api/errors";
import { useAuth } from "../auth/AuthContext";

interface ProblemSummary {
  id: string;
  contest: string;
  label: string;
  title: string;
  order: number;
  statementPreview: string;
  importedSubmissions: number;
  importedAccepted: number;
  webSubmissions: number;
  hasTests?: boolean;
  testSource?: string | null;
  testCaseCount?: number;
}

export default function ContestProblemsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [problems, setProblems] = useState<ProblemSummary[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .get<ProblemSummary[]>("/contest/problems")
      .then((r) => setProblems(r.data))
      .catch((err) => setError(errorMessage(err, "题目加载失败")))
      .finally(() => setLoading(false));
  }, []);

  const groups = new Map<string, ProblemSummary[]>();
  for (const p of problems) {
    const list = groups.get(p.contest) ?? [];
    list.push(p);
    groups.set(p.contest, list);
  }

  return (
    <div style={{ maxWidth: 1080, margin: "0 auto", padding: "28px 24px 60px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 26 }}>C++ 算法题评阅</h1>
          <p style={{ color: "#667085", margin: "6px 0 0" }}>
            选择题目提交 C++ 代码；系统会给出编译结果、结构化证据与三级提示。
          </p>
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          {user?.role === "teacher" && (
            <button style={secondaryButton} onClick={() => navigate("/teacher/contest")}>
              教师数据看板
            </button>
          )}
          <button style={secondaryButton} onClick={() => navigate(user?.role === "teacher" ? "/teacher" : "/")}>
            返回首页
          </button>
        </div>
      </div>

      {error && <div style={{ color: "#b42318", marginTop: 16 }}>{error}</div>}
      {loading && <div style={{ color: "#667085", marginTop: 24 }}>加载中...</div>}

      {[...groups.entries()].map(([contest, list]) => (
        <section key={contest} style={{ marginTop: 28 }}>
          <h2 style={{ fontSize: 17, margin: "0 0 12px" }}>{contest}</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 14 }}>
            {list.map((p) => (
              <button key={p.id} style={cardButton} onClick={() => navigate(`/contest/${p.id}`)}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <strong style={{ fontSize: 16 }}>题目 {p.label}</strong>
                  <span style={tag}>已通过 {p.importedAccepted}/{p.importedSubmissions}</span>
                </div>
                <p style={{ color: "#475467", fontSize: 13, margin: "8px 0 0", lineHeight: 1.5 }}>
                  {p.statementPreview.replace(/\s+/g, " ").slice(0, 80)}…
                </p>
                <div style={{ color: "#667085", fontSize: 12, marginTop: 10 }}>
                  课堂提交 {p.webSubmissions} 次 ·{" "}
                  {p.hasTests ? `运行判题 ${p.testCaseCount ?? 0} 个测试点` : "暂无运行测试数据"}
                </div>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

const cardButton: React.CSSProperties = {
  textAlign: "left",
  background: "#fff",
  border: "1px solid #e4e7ec",
  borderRadius: 10,
  padding: 18,
  cursor: "pointer",
  color: "#101828",
};

const secondaryButton: React.CSSProperties = {
  padding: "9px 14px",
  border: "1px solid #cbd5e1",
  borderRadius: 8,
  background: "#fff",
  color: "#344054",
  cursor: "pointer",
};

const tag: React.CSSProperties = {
  fontSize: 11,
  padding: "3px 8px",
  borderRadius: 999,
  background: "#ecfdf3",
  color: "#16794b",
  whiteSpace: "nowrap",
};
