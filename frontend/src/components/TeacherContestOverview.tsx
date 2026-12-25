import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { errorMessage } from "../api/errors";

interface Overview {
  totals: {
    problems: number;
    importedSubmissions: number;
    importedAccepted: number;
    annotatedSubmissions: number;
    codeSubmissions: number;
  };
  datasetDefectCounts: Record<string, number>;
  webDefectCounts: Record<string, number>;
  importedVerdictCounts: Record<string, number>;
  webVerdictCounts: Record<string, number>;
  problems: Array<{
    id: string;
    contest: string;
    label: string;
    importedSubmissions: number;
    importedAccepted: number;
    webSubmissions: number;
  }>;
  recentSubmissions: Array<{
    id: string;
    student: string;
    problem: string;
    createdAt: string;
    recommendedLevel: number;
    attemptCount: number;
    compileOk: boolean | null;
    verdict?: string | null;
    score?: number | null;
  }>;
}

const VERDICT_LABELS: Record<string, string> = {
  AC: "通过",
  CE: "编译错误",
  WA: "答案错误",
  RE: "运行错误",
  TLE: "运行超时",
  MLE: "内存超限",
};

const TYPE_LABELS: Record<string, string> = {
  syntax: "语法/编译",
  boundary: "边界处理",
  loop_control: "循环控制",
  variable_use: "变量使用",
  approach_deviation: "思路偏差",
  structural_redundancy: "结构冗余",
  missing_statement: "语句缺失",
};

export default function TeacherContestOverview() {
  const navigate = useNavigate();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .get<Overview>("/contest/teacher/overview")
      .then((r) => setData(r.data))
      .catch((err) => setError(errorMessage(err, "看板加载失败")));
  }, []);

  if (!data && !error) return <div style={{ padding: 40 }}>加载中...</div>;

  return (
    <div style={{ maxWidth: 1180, margin: "0 auto", padding: "26px 24px 60px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 26 }}>C++ 评阅 · 教师看板</h1>
          <p style={{ color: "#667085", margin: "6px 0 0" }}>竞赛答卷数据、学生课堂提交与缺陷分布。</p>
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          <button style={secondaryButton} onClick={() => navigate("/contest")}>题目列表</button>
          <button style={secondaryButton} onClick={() => navigate("/teacher")}>返回教师后台</button>
        </div>
      </div>
      {error && <div style={{ color: "#b42318", marginTop: 14 }}>{error}</div>}
      {data && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 14, marginTop: 22 }}>
            <Stat label="题目" value={data.totals.problems} />
            <Stat label="历史答卷" value={data.totals.importedSubmissions} />
            <Stat label="历史通过" value={data.totals.importedAccepted} />
            <Stat label="已标注" value={data.totals.annotatedSubmissions} />
            <Stat label="课堂提交" value={data.totals.codeSubmissions} />
          </div>

          <section style={panel}>
            <h2 style={title}>缺陷类型分布（历史标注）</h2>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
              {Object.entries(data.datasetDefectCounts)
                .sort((a, b) => b[1] - a[1])
                .map(([type, count]) => (
                  <div key={type} style={miniCard}>
                    <div style={{ color: "#667085", fontSize: 12 }}>{TYPE_LABELS[type] ?? type}</div>
                    <strong style={{ fontSize: 20 }}>{count}</strong>
                  </div>
                ))}
            </div>
          </section>

          <section style={panel}>
            <h2 style={title}>运行判定分布</h2>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 18 }}>
              <div>
                <div style={{ color: "#667085", fontSize: 13, marginBottom: 8 }}>历史答卷（合成/官方测试）</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {Object.entries(data.importedVerdictCounts).length === 0 && <span style={{ color: "#98a2b3" }}>暂无运行判定</span>}
                  {Object.entries(data.importedVerdictCounts)
                    .sort((a, b) => b[1] - a[1])
                    .map(([verdict, count]) => (
                      <span key={verdict} style={verdictTag}>
                        {VERDICT_LABELS[verdict] ?? verdict} {count}
                      </span>
                    ))}
                </div>
              </div>
              <div>
                <div style={{ color: "#667085", fontSize: 13, marginBottom: 8 }}>课堂提交</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {Object.entries(data.webVerdictCounts).length === 0 && <span style={{ color: "#98a2b3" }}>暂无运行判定</span>}
                  {Object.entries(data.webVerdictCounts)
                    .sort((a, b) => b[1] - a[1])
                    .map(([verdict, count]) => (
                      <span key={verdict} style={verdictTag}>
                        {VERDICT_LABELS[verdict] ?? verdict} {count}
                      </span>
                    ))}
                </div>
              </div>
            </div>
          </section>

          <section style={panel}>
            <h2 style={title}>题目数据</h2>
            <div style={{ overflowX: "auto" }}>
              <table style={table}>
                <thead>
                  <tr>
                    <th style={th}>竞赛</th>
                    <th style={th}>题目</th>
                    <th style={th}>历史答卷</th>
                    <th style={th}>历史通过</th>
                    <th style={th}>课堂提交</th>
                    <th style={th}></th>
                  </tr>
                </thead>
                <tbody>
                  {data.problems.map((p) => (
                    <tr key={p.id}>
                      <td style={td}>{p.contest}</td>
                      <td style={td}>{p.label}</td>
                      <td style={td}>{p.importedSubmissions}</td>
                      <td style={td}>{p.importedAccepted}</td>
                      <td style={td}>{p.webSubmissions}</td>
                      <td style={td}>
                        <button style={secondaryButton} onClick={() => navigate(`/contest/${p.id}`)}>
                          查看答卷 / 参考解
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section style={panel}>
            <h2 style={title}>最近的课堂提交</h2>
            {data.recentSubmissions.length === 0 && <div style={{ color: "#667085" }}>暂无课堂提交。</div>}
            <div style={{ display: "grid", gap: 8 }}>
              {data.recentSubmissions.map((s) => (
                <div key={s.id} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 13, color: "#475467" }}>
                  <span>
                    <strong style={{ color: "#101828" }}>{s.student}</strong> · {s.problem} · 第 {s.attemptCount} 次
                  </span>
                  <span>
                    {new Date(s.createdAt).toLocaleString()} · 编译{s.compileOk ? "通过" : "未通过"}
                    {s.verdict ? ` · ${VERDICT_LABELS[s.verdict] ?? s.verdict}` : ""}
                    {s.score !== null && s.score !== undefined ? ` · 得分 ${s.score}` : ""}
                    {" · "}层级 {s.recommendedLevel}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div style={panel}>
      <div style={{ color: "#667085", fontSize: 13 }}>{label}</div>
      <div style={{ fontSize: 28, fontWeight: 700, marginTop: 6 }}>{value}</div>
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
const title: React.CSSProperties = { margin: "0 0 14px", fontSize: 17 };
const miniCard: React.CSSProperties = { border: "1px solid #e4e7ec", borderRadius: 8, padding: 12 };
const verdictTag: React.CSSProperties = {
  fontSize: 12,
  padding: "4px 10px",
  borderRadius: 999,
  border: "1px solid #e4e7ec",
  background: "#f8fafc",
  color: "#344054",
};
const table: React.CSSProperties = { width: "100%", borderCollapse: "collapse", fontSize: 13 };
const th: React.CSSProperties = { textAlign: "left", padding: "8px 10px", borderBottom: "1px solid #e4e7ec", color: "#667085", fontWeight: 600 };
const td: React.CSSProperties = { padding: "8px 10px", borderBottom: "1px solid #f2f4f7", color: "#344054" };
const secondaryButton: React.CSSProperties = {
  padding: "7px 12px",
  border: "1px solid #cbd5e1",
  borderRadius: 8,
  background: "#fff",
  color: "#344054",
  cursor: "pointer",
};
