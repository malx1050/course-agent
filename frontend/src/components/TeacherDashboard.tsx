import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { errorMessage } from "../api/errors";
import { useAuth } from "../auth/AuthContext";
import type { ChoiceOption, CriterionScore, QuestionType, RubricCriterion } from "../../../shared/types";

interface QuestionSetSummary {
  id: string;
  title: string;
  description: string;
  status: "draft" | "published" | "archived";
  openAt: string | null;
  closeAt: string | null;
  _count: { questions: number };
  createdAt: string;
}

interface QuestionItem {
  id: string;
  order: number;
  body: string;
  referenceAnswer: string;
  scoringPoints: string;
  options: string;
  type: QuestionType;
  maxScore: number;
  codeProblemId?: string | null;
}

interface AccountItem {
  id: string;
  username: string;
  name: string;
  role: "teacher" | "student";
  isActive: boolean;
  _count: { sessions: number };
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
    content?: string | null;
    questionType?: string | null;
    verdict: string | null;
    feedback: string | null;
    maxScore: number;
    score: number | null;
    comment: string | null;
    reasoning: string | null;
    scoreBreakdown: CriterionScore[];
  }>;
}

interface TeacherSessionItem {
  id: string;
  student: { id: string; name: string; username: string };
  questionSetTitle: string;
  status: string;
  currentIndex: number;
  questionCount: number;
  createdAt: string;
  finalScore?: number | null;
}

interface CodeProblemItem {
  id: string;
  contest: string;
  label: string;
  statementPreview: string;
  hasTests?: boolean;
  testCaseCount?: number;
}

interface QuestionDraft {
  order: number;
  body: string;
  referenceAnswer: string;
  type: QuestionType;
  maxScore: number;
  rubric: RubricCriterion[];
  options: ChoiceOption[];
  codeProblemId?: string | null;
}

type Workspace = "sets" | "results" | "accounts";

const questionTypes: Array<{ value: QuestionType; label: string; hint: string }> = [
  { value: "short_answer", label: "简答题", hint: "用文字阐述概念、步骤或理由。" },
  { value: "command_analysis", label: "命令分析", hint: "解释命令参数、目标和执行效果。" },
  { value: "single_choice", label: "单选题", hint: "设置多个选项，并标记唯一正确项。" },
  { value: "multiple_choice", label: "多选题", hint: "设置多个选项，并标记全部正确项。" },
  { value: "true_false", label: "判断题", hint: "填写标准答案为正确或错误。" },
  { value: "fill_blank", label: "填空题", hint: "学生填写关键术语、数值或命令片段。" },
  { value: "code_analysis", label: "代码分析", hint: "学生编写或分析代码并说明结果。" },
  { value: "code_submission", label: "C++ 代码题", hint: "选择题库中的 C++ 题目；学生提交代码，系统给出编译/运行判定、证据、提示与部分分。" },
];

const emptyDraft = (order = 1): QuestionDraft => ({
  order,
  body: "",
  referenceAnswer: "",
  type: "short_answer",
  maxScore: 10,
  rubric: [],
  options: [
    { id: "option-1", text: "", isCorrect: false },
    { id: "option-2", text: "", isCorrect: false },
  ],
  codeProblemId: null,
});

function toLocalDateTime(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function readRubric(value: string): RubricCriterion[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.filter((item): item is RubricCriterion =>
      Boolean(item && typeof item.id === "string" && typeof item.title === "string" && typeof item.maxScore === "number"));
  } catch {
    return value.split(/\r?\n/).filter(Boolean).map((line, index) => {
      const match = line.match(/([0-9]+(?:\.[0-9]+)?)\s*分?/);
      return { id: `criterion-${index + 1}`, title: line.replace(/^[-*•\s]+/, "").replace(/[:：+]\s*[0-9]+(?:\.[0-9]+)?\s*分?$/, "").trim(), maxScore: Number(match?.[1] ?? 0) };
    });
  }
  return [];
}

function readOptions(value: string): ChoiceOption[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.filter((item): item is ChoiceOption =>
      Boolean(item && typeof item.id === "string" && typeof item.text === "string"));
  } catch {
    return [];
  }
  return [];
}

export default function TeacherDashboard() {
  const { logout, user } = useAuth();
  const navigate = useNavigate();
  const [workspace, setWorkspace] = useState<Workspace>("sets");
  const [questionSets, setQuestionSets] = useState<QuestionSetSummary[]>([]);
  const [selectedSet, setSelectedSet] = useState<QuestionSetSummary | null>(null);
  const [selSet, setSelSet] = useState("");
  const [questions, setQuestions] = useState<QuestionItem[]>([]);
  const [accounts, setAccounts] = useState<AccountItem[]>([]);
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([]);
  const students = accounts.filter((account) => account.role === "student");
  const selectedStudents = students.filter((account) => selectedAccounts.includes(account.id));
  const [titleInput, setTitleInput] = useState("");
  const [descriptionInput, setDescriptionInput] = useState("");
  const [openAtInput, setOpenAtInput] = useState("");
  const [closeAtInput, setCloseAtInput] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [questionDraft, setQuestionDraft] = useState<QuestionDraft>(emptyDraft());
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const [generatingRubric, setGeneratingRubric] = useState(false);
  const [studentNames, setStudentNames] = useState("");
  const [createdSessionLinks, setCreatedSessionLinks] = useState<string[]>([]);
  const [sessionIdInput, setSessionIdInput] = useState("");
  const [sessionResult, setSessionResult] = useState<SessionResult | null>(null);
  const [teacherSessions, setTeacherSessions] = useState<TeacherSessionItem[]>([]);
  const [codeProblems, setCodeProblems] = useState<CodeProblemItem[]>([]);
  const [accountRows, setAccountRows] = useState("");
  const [accountResults, setAccountResults] = useState<Array<{ label: string; status: string }>>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadSets = useCallback(async () => {
    const { data } = await api.get<QuestionSetSummary[]>("/teacher/question-sets");
    setQuestionSets(data);
    setLoading(false);
  }, []);

  const loadAccounts = useCallback(async () => {
    const { data } = await api.get<AccountItem[]>("/teacher/accounts");
    setAccounts(data);
  }, []);

  const selectQuestionSet = useCallback(async (id: string) => {
    setSelSet(id);
    setEditingQuestionId(null);
    try {
      const { data } = await api.get<QuestionSetSummary & { questions: QuestionItem[] }>(`/teacher/question-sets/${id}`);
      setSelectedSet(data);
      setQuestions(data.questions ?? []);
      setTitleInput(data.title ?? "");
      setDescriptionInput(data.description ?? "");
      setOpenAtInput(toLocalDateTime(data.openAt));
      setCloseAtInput(toLocalDateTime(data.closeAt));
      setQuestionDraft(emptyDraft((data.questions?.length ?? 0) + 1));
      setError("");
    } catch (cause) {
      setError(errorMessage(cause, "加载题集失败"));
    }
  }, []);

  useEffect(() => {
    void loadSets().catch((cause: unknown) => setError(errorMessage(cause, "题集加载失败")));
    void loadAccounts().catch((cause: unknown) => setError(errorMessage(cause, "账号加载失败")));
  }, [loadAccounts, loadSets]);

  useEffect(() => {
    if (workspace !== "results") return;
    api
      .get<TeacherSessionItem[]>("/teacher/sessions")
      .then(({ data }) => setTeacherSessions(data))
      .catch((cause: unknown) => setError(errorMessage(cause, "会话列表加载失败")));
  }, [workspace]);

  useEffect(() => {
    if (questionDraft.type !== "code_submission" || codeProblems.length > 0) return;
    api
      .get<CodeProblemItem[]>("/contest/problems")
      .then(({ data }) => setCodeProblems(data))
      .catch((cause: unknown) => setError(errorMessage(cause, "代码题库加载失败")));
  }, [questionDraft.type, codeProblems.length]);

  const isDraft = selectedSet?.status === "draft";
  const typeInfo = questionTypes.find((item) => item.value === questionDraft.type)!;
  const rubricTotal = useMemo(() => questionDraft.rubric.reduce((sum, item) => sum + item.maxScore, 0), [questionDraft.rubric]);
  const rubricBalanced = Math.abs(rubricTotal - questionDraft.maxScore) < 0.011;
  const rubricGap = questionDraft.maxScore - rubricTotal;
  const usesChoices = questionDraft.type === "single_choice" || questionDraft.type === "multiple_choice";

  async function createQuestionSet() {
    if (!newTitle.trim()) return;
    try {
      const { data } = await api.post<QuestionSetSummary>("/teacher/question-sets", { title: newTitle.trim() });
      setNewTitle("");
      await loadSets();
      await selectQuestionSet(data.id);
      setWorkspace("sets");
    } catch (cause) {
      setError(errorMessage(cause, "创建题集失败"));
    }
  }

  async function saveQuestionSetSettings() {
    if (!selSet) return false;
    if (openAtInput && closeAtInput && new Date(openAtInput) >= new Date(closeAtInput)) {
      setError("截止时间必须晚于开放时间。");
      return false;
    }
    try {
      await api.put(`/teacher/question-sets/${selSet}`, {
        title: titleInput.trim(),
        description: descriptionInput,
        openAt: openAtInput ? new Date(openAtInput).toISOString() : null,
        closeAt: closeAtInput ? new Date(closeAtInput).toISOString() : null,
      });
      await Promise.all([loadSets(), selectQuestionSet(selSet)]);
      return true;
    } catch (cause) {
      setError(errorMessage(cause, "保存题集设置失败"));
      return false;
    }
  }

  async function publishQuestionSet() {
    if (!openAtInput || !closeAtInput) {
      setError("发布前请设置开放时间和截止时间。");
      return;
    }
    if (!await saveQuestionSetSettings()) return;
    try {
      await api.post(`/teacher/question-sets/${selSet}/publish`);
      await Promise.all([loadSets(), selectQuestionSet(selSet)]);
    } catch (cause) {
      setError(errorMessage(cause, "发布题集失败"));
    }
  }

  async function archiveQuestionSet() {
    if (!confirm("归档后学生不能继续答题。确认归档？")) return;
    try {
      await api.post(`/teacher/question-sets/${selSet}/archive`);
      await Promise.all([loadSets(), selectQuestionSet(selSet)]);
    } catch (cause) {
      setError(errorMessage(cause, "归档失败"));
    }
  }

  async function duplicateQuestionSet(id: string) {
    try {
      const { data } = await api.post<QuestionSetSummary>(`/teacher/question-sets/${id}/duplicate`);
      await loadSets();
      await selectQuestionSet(data.id);
    } catch (cause) {
      setError(errorMessage(cause, "复制题集失败"));
    }
  }

  async function deleteQuestionSet(id: string) {
    if (!confirm("确认删除这个题集？含答题会话的题集会由服务端拒绝删除。")) return;
    try {
      await api.delete(`/teacher/question-sets/${id}`);
      if (selSet === id) {
        setSelSet("");
        setSelectedSet(null);
        setQuestions([]);
      }
      await loadSets();
    } catch (cause) {
      setError(errorMessage(cause, "删除题集失败"));
    }
  }

  async function generateRubric() {
    if (!questionDraft.body.trim() || !questionDraft.referenceAnswer.trim()) {
      setError("先填写题目和参考答案，再生成评分小点。");
      return;
    }
    setGeneratingRubric(true);
    setError("");
    try {
      const { data } = await api.post<{ criteria: RubricCriterion[] }>("/teacher/questions/decompose-rubric", {
        body: questionDraft.body,
        referenceAnswer: questionDraft.referenceAnswer,
        type: questionDraft.type,
        maxScore: questionDraft.maxScore,
      });
      setQuestionDraft((current) => ({ ...current, rubric: data.criteria }));
    } catch (cause) {
      setError(errorMessage(cause, "AI 评分小点生成失败"));
    } finally {
      setGeneratingRubric(false);
    }
  }

  function updateRubric(index: number, patch: Partial<RubricCriterion>) {
    setQuestionDraft((current) => ({
      ...current,
      rubric: current.rubric.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item),
    }));
  }

  function addRubricCriterion() {
    setQuestionDraft((current) => {
      const used = current.rubric.reduce((sum, item) => sum + item.maxScore, 0);
      const remaining = Math.round((current.maxScore - used) * 100) / 100;
      const score = remaining > 0 ? remaining : 1;
      return {
        ...current,
        rubric: [...current.rubric, { id: `criterion-${Date.now()}`, title: "", maxScore: score }],
      };
    });
  }

  function updateOption(index: number, patch: Partial<ChoiceOption>) {
    setQuestionDraft((current) => ({
      ...current,
      options: current.options.map((option, itemIndex) => itemIndex === index ? { ...option, ...patch } : option),
    }));
  }

  function updateQuestionType(type: QuestionType) {
    setQuestionDraft((current) => ({
      ...current,
      type,
      referenceAnswer: type === "true_false" ? "true" : current.referenceAnswer,
      options: current.options.length >= 2 ? current.options : emptyDraft().options,
      codeProblemId: type === "code_submission" ? current.codeProblemId ?? null : null,
    }));
  }

  async function saveQuestion() {
    if (!selSet || !questionDraft.body.trim() || !questionDraft.referenceAnswer.trim()) {
      setError("题目正文和参考答案不能为空。");
      return;
    }
    if (questionDraft.type === "code_submission" && !questionDraft.codeProblemId) {
      setError("C++ 代码题需要先选择一个题库题目。");
      return;
    }
    // 未设置评分点时，自动按满分生成一个默认评分点，避免新题无处下手。
    const rubric = questionDraft.rubric.length
      ? questionDraft.rubric
      : [{ id: "criterion-1", title: "完整作答", maxScore: questionDraft.maxScore }];
    const rubricSum = Math.round(rubric.reduce((sum, item) => sum + item.maxScore, 0) * 100) / 100;
    if (Math.abs(rubricSum - questionDraft.maxScore) >= 0.011) {
      setError(`评分点合计 ${rubricSum} 分，与题目满分 ${questionDraft.maxScore} 分不一致，请调整后再保存。`);
      return;
    }
    if (rubric.some((item) => !item.title.trim() || item.maxScore <= 0)) {
      setError("每个评分点都要填写标题，且分值必须大于 0。");
      return;
    }
    if (usesChoices && (questionDraft.options.filter((option) => option.text.trim()).length < 2
      || (questionDraft.type === "single_choice" && questionDraft.options.filter((option) => option.isCorrect).length !== 1)
      || (questionDraft.type === "multiple_choice" && !questionDraft.options.some((option) => option.isCorrect)))) {
      setError("请填写至少两个选项，并按题型标记正确答案。");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const correctIds = questionDraft.options.filter((option) => option.isCorrect).map((option) => option.id);
      const referenceAnswer = usesChoices ? correctIds.join(",") : questionDraft.referenceAnswer.trim();
      const payload = {
        order: questionDraft.order,
        body: questionDraft.body.trim(),
        referenceAnswer,
        scoringPoints: JSON.stringify(rubric),
        options: JSON.stringify(questionDraft.options.filter((option) => option.text.trim())),
        type: questionDraft.type,
        maxScore: questionDraft.maxScore,
        codeProblemId: questionDraft.type === "code_submission" ? questionDraft.codeProblemId ?? null : null,
      };
      if (editingQuestionId) await api.put(`/teacher/questions/${editingQuestionId}`, payload);
      else await api.post("/teacher/questions", { ...payload, questionSetId: selSet });
      await Promise.all([selectQuestionSet(selSet), loadSets()]);
      const nextOrder = Math.max(questionDraft.order, ...questions.map((item) => item.order)) + 1;
      setEditingQuestionId(null);
      setQuestionDraft(emptyDraft(nextOrder));
    } catch (cause) {
      setError(errorMessage(cause, "保存题目失败"));
    } finally {
      setSaving(false);
    }
  }

  function editQuestion(question: QuestionItem) {
    setEditingQuestionId(question.id);
    setQuestionDraft({
      order: question.order,
      body: question.body,
      referenceAnswer: question.referenceAnswer,
      type: question.type,
      maxScore: question.maxScore,
      rubric: readRubric(question.scoringPoints),
      options: readOptions(question.options),
      codeProblemId: question.codeProblemId ?? null,
    });
  }

  async function selectCodeProblem(problemId: string) {
    if (!problemId) {
      setQuestionDraft((current) => ({ ...current, codeProblemId: null }));
      return;
    }
    try {
      const { data } = await api.get<{ id: string; statement: string; referenceCode?: string }>(`/contest/problems/${problemId}`);
      setQuestionDraft((current) => ({
        ...current,
        type: "code_submission",
        codeProblemId: problemId,
        body: data.statement,
        referenceAnswer: data.referenceCode ?? current.referenceAnswer,
      }));
      setError("");
    } catch (cause) {
      setError(errorMessage(cause, "加载题库题目失败"));
    }
  }

  async function removeQuestion(id: string) {
    if (!confirm("确认删除这道题？存在学生回答时不能删除。")) return;
    try {
      await api.delete(`/teacher/questions/${id}`);
      await Promise.all([selectQuestionSet(selSet), loadSets()]);
    } catch (cause) {
      setError(errorMessage(cause, "删除题目失败"));
    }
  }

  async function createSessions() {
    if (!selSet || !studentNames.trim()) return;
    const studentUsernames = studentNames.split(/[，,\s]+/).map((value) => value.trim()).filter(Boolean);
    try {
      const { data } = await api.post<{ sessions: Array<{ id: string }> }>("/teacher/sessions", { studentIds: studentUsernames, questionSetId: selSet });
      setCreatedSessionLinks(data.sessions.map((item) => `${window.location.origin}/student/sessions/${item.id}`));
      setStudentNames("");
    } catch (cause) {
      setError(errorMessage(cause, "创建答题会话失败"));
    }
  }

  async function exportCsv() {
    if (!selSet) return;
    try {
      const response = await api.get(`/teacher/question-sets/${selSet}/export`, { responseType: "blob" });
      const url = URL.createObjectURL(new Blob([response.data], { type: "text/csv" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `results-${selSet}.csv`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setError(errorMessage(cause, "导出失败"));
    }
  }

  async function viewSessionResult() {
    if (!sessionIdInput.trim()) return;
    try {
      const { data } = await api.get<SessionResult>(`/teacher/sessions/${sessionIdInput.trim()}/results`);
      setSessionResult(data);
      setError("");
    } catch (cause) {
      setSessionResult(null);
      setError(errorMessage(cause, "查询成绩失败"));
    }
  }

  async function bulkCreateAccounts() {
    const rows = accountRows.split(/\r?\n/).filter((line) => line.trim()).map((line) => {
      const normalized = line.replace(/^\uFEFF/, "").trim();
      const fields = normalized.includes("\t") ? normalized.split("\t")
        : normalized.includes(",") ? normalized.split(",")
        : normalized.includes(";") ? normalized.split(";")
        : normalized.split(/\s{2,}|\s+/);
      const [username = "", name = "", rawRole = "", password = ""] = fields;
      const role = rawRole.trim().toLowerCase();
      return {
        original: line,
        user: {
          username: username.trim(),
          name: name.trim(),
          role: role === "学生" ? "student" : ["教师", "老师"].includes(role) ? "teacher" : role,
          password: password.trim(),
        },
      };
    });
    if (!rows.length) return;
    try {
      const { data } = await api.post<{ results: Array<{ username: string; ok: boolean; error?: string }> }>("/teacher/accounts/bulk", { users: rows.map((row) => row.user) });
      setAccountResults(data.results.map((result) => ({ label: result.username || "(空用户名)", status: result.ok ? "创建成功" : result.error ?? "创建失败" })));
      setAccountRows(rows.filter((_row, index) => !data.results[index]?.ok).map((row) => row.original).join("\n"));
      await loadAccounts();
    } catch (cause) {
      setError(errorMessage(cause, "批量创建失败"));
    }
  }

  async function bulkDeleteAccounts() {
    if (!selectedAccounts.length || !confirm(`确认删除所选 ${selectedAccounts.length} 个账号？有历史会话的账号会停用并保留成绩。`)) return;
    try {
      const { data } = await api.post<{ results: Array<{ id: string; ok: boolean; action?: string; error?: string }> }>("/teacher/accounts/bulk-delete", { ids: selectedAccounts });
      const byId = new Map(accounts.map((account) => [account.id, account.username]));
      setAccountResults(data.results.map((result) => ({
        label: byId.get(result.id) ?? result.id,
        status: result.ok ? result.action === "deactivated" ? "已停用，关联数据保留" : "已删除" : result.error ?? "删除失败",
      })));
      setSelectedAccounts([]);
      await loadAccounts();
    } catch (cause) {
      setError(errorMessage(cause, "批量删除失败"));
    }
  }

  function toggleAccount(id: string) {
    setSelectedAccounts((current) => current.includes(id) ? current.filter((value) => value !== id) : [...current, id]);
  }

  function toggleAllStudents() {
    const studentIds = students.map((student) => student.id);
    const allSelected = studentIds.length > 0 && studentIds.every((id) => selectedAccounts.includes(id));
    setSelectedAccounts((current) => allSelected
      ? current.filter((id) => !studentIds.includes(id))
      : [...new Set([...current, ...studentIds])]);
  }

  async function copySelectedStudents() {
    const usernames = selectedStudents.map((student) => student.username);
    if (!usernames.length) return;
    try {
      await navigator.clipboard.writeText(usernames.join(", "));
      setAccountResults([{ label: "学生用户名", status: `已复制 ${usernames.length} 个用户名` }]);
    } catch {
      setError("无法访问剪贴板，请确认浏览器已授权后重试");
    }
  }

  function statusText(status: QuestionSetSummary["status"]) {
    return status === "draft" ? "草稿" : status === "published" ? "已发布" : "已归档";
  }

  if (loading) return <div style={{ padding: 32 }}>正在加载工作区…</div>;

  return (
    <div className="teacher-shell">
      <aside className="teacher-sidebar">
        <div style={{ padding: "6px 8px 20px" }}>
          <strong style={{ fontSize: 18 }}>课程管理</strong>
          <div style={{ fontSize: 12, color: "#98a2b3", marginTop: 4 }}>{user?.name} · 教师</div>
        </div>
        <div style={{ display: "grid", gap: 4 }}>
          <button style={navButton(workspace === "sets")} onClick={() => setWorkspace("sets")}>题目集</button>
          <button style={navButton(workspace === "results")} onClick={() => setWorkspace("results")}>答题与成绩</button>
          <button style={navButton(workspace === "accounts")} onClick={() => setWorkspace("accounts")}>账号管理</button>
        </div>

        <div style={{ borderTop: "1px solid #e4e7ec", marginTop: 20, paddingTop: 16 }}>
          <div style={{ padding: "0 8px 8px", fontSize: 12, fontWeight: 700, color: "#667085" }}>题集目录</div>
          <div style={{ display: "grid", gap: 3, maxHeight: "42vh", overflowY: "auto" }}>
            {questionSets.map((set) => (
              <div key={set.id} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto auto", alignItems: "center", gap: 2 }}>
                <button onClick={() => { void selectQuestionSet(set.id); setWorkspace("sets"); }} style={setButton(selSet === set.id)}>
                  <span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{set.title}</span>
                  <small style={{ color: "#7b8794" }}>{set._count?.questions ?? 0} 题 · {statusText(set.status)}</small>
                </button>
                <button title="复制题集" aria-label={`复制 ${set.title}`} onClick={() => void duplicateQuestionSet(set.id)} style={iconButton}>⧉</button>
                <button title="删除题集" aria-label={`删除 ${set.title}`} onClick={() => void deleteQuestionSet(set.id)} style={iconButton}>×</button>
              </div>
            ))}
          </div>
          <div style={{ display: "flex", gap: 6, padding: "12px 4px 0" }}>
            <input value={newTitle} onChange={(event) => setNewTitle(event.target.value)} placeholder="新题集名称" style={compactInput} />
            <button onClick={() => void createQuestionSet()} disabled={!newTitle.trim()} style={addButton} aria-label="创建题集">+</button>
          </div>
        </div>
        <button onClick={() => { logout(); navigate("/login"); }} style={{ ...navButton(false), marginTop: "auto", color: "#475467" }}>退出登录</button>
      </aside>

      <main className="teacher-main">
        <header className="teacher-header">
          <div>
            <div style={{ color: "#667085", fontSize: 12 }}>教师工作区</div>
            <h1 style={{ margin: "4px 0 0", fontSize: 24, color: "#172b4d" }}>
              {workspace === "sets" ? selectedSet?.title ?? "题目集" : workspace === "results" ? "答题与成绩" : "账号管理"}
            </h1>
          </div>
          {selectedSet && workspace === "sets" && <span style={statusBadge(selectedSet.status)}>{statusText(selectedSet.status)}</span>}
        </header>
        {error && <div role="alert" style={alertStyle}><span>{error}</span><button onClick={() => setError("")} style={closeAlert}>关闭</button></div>}

        {workspace === "sets" && !selectedSet && (
          <section style={emptyPanel}>
            <h2 style={{ marginTop: 0 }}>选择或创建题集</h2>
            <p style={{ color: "#667085" }}>题集、限时开放、评分规则和学生会话都在同一工作区管理。</p>
            <div style={{ display: "flex", gap: 8, maxWidth: 520 }}>
              <input value={newTitle} onChange={(event) => setNewTitle(event.target.value)} placeholder="题集名称" style={fieldInput} />
              <button onClick={() => void createQuestionSet()} style={primaryButton}>创建题集</button>
            </div>
          </section>
        )}

        {workspace === "sets" && selectedSet && (
          <div style={{ display: "grid", gap: 18 }}>
            <section style={sectionStyle}>
              <div style={sectionHeader}><h2 style={sectionTitle}>题集设置</h2><span style={{ color: "#667085", fontSize: 12 }}>{questions.length} 道题</span></div>
              <div style={{ display: "grid", gap: 12 }}>
                <label style={fieldLabel}>题集名称<input value={titleInput} disabled={!isDraft} onChange={(event) => setTitleInput(event.target.value)} style={fieldInput} /></label>
                <label style={fieldLabel}>题集说明<textarea value={descriptionInput} disabled={!isDraft} onChange={(event) => setDescriptionInput(event.target.value)} rows={3} style={fieldTextarea} /></label>
                <div className="schedule-grid">
                  <label style={fieldLabel}>开放时间<input type="datetime-local" value={openAtInput} disabled={!isDraft} onChange={(event) => setOpenAtInput(event.target.value)} style={fieldInput} /></label>
                  <label style={fieldLabel}>截止时间<input type="datetime-local" value={closeAtInput} disabled={!isDraft} min={openAtInput || undefined} onChange={(event) => setCloseAtInput(event.target.value)} style={fieldInput} /></label>
                </div>
                <div style={{ color: "#667085", fontSize: 12 }}>
                  {openAtInput && closeAtInput && new Date(openAtInput) >= new Date(closeAtInput)
                    ? "截止时间必须晚于开放时间。"
                    : "按本地时区保存。截止后不能新建会话，截止前开始的会话可继续完成。"}
                </div>
                <div style={actionRow}>
                  {isDraft && <button onClick={() => void saveQuestionSetSettings()} style={secondaryButton}>保存设置</button>}
                  {isDraft && <button onClick={() => void publishQuestionSet()} style={primaryButton}>发布题集</button>}
                  {selectedSet.status === "published" && <button onClick={() => void archiveQuestionSet()} style={secondaryButton}>归档题集</button>}
                  {selectedSet.status !== "draft" && <button onClick={() => void duplicateQuestionSet(selectedSet.id)} style={secondaryButton}>复制为草稿</button>}
                  <button onClick={() => void exportCsv()} style={secondaryButton}>导出成绩 CSV</button>
                </div>
              </div>
            </section>

            <section style={sectionStyle}>
              <div style={sectionHeader}><h2 style={sectionTitle}>题目目录</h2>{isDraft && <button onClick={() => { setEditingQuestionId(null); setQuestionDraft(emptyDraft(questions.length + 1)); }} style={secondaryButton}>新增题目</button>}</div>
              {!isDraft && <p style={{ color: "#667085", marginTop: 0 }}>只有草稿题集可以增删改题目；当前题集为{selectedSet.status === "published" ? "已发布" : "已归档"}状态，可先「复制为草稿」再修改。</p>}
              {questions.length === 0 && <p style={{ color: "#667085" }}>这个题集还没有题目。</p>}
              <div style={{ display: "grid", gap: 8 }}>
                {questions.map((question) => (
                  <article key={question.id} style={questionRow}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                        <strong>第 {question.order} 题</strong>
                        <span style={typeBadge}>{questionTypes.find((item) => item.value === question.type)?.label ?? question.type}</span>
                        <span style={{ color: "#667085", fontSize: 12 }}>{question.maxScore} 分 · {readRubric(question.scoringPoints).length} 个评分点</span>
                      </div>
                      <div style={{ marginTop: 5, overflowWrap: "anywhere" }}>{question.body}</div>
                    </div>
                    {isDraft && <div style={actionRow}>
                      <button onClick={() => editQuestion(question)} style={secondaryButton}>编辑</button>
                      <button onClick={() => void removeQuestion(question.id)} style={dangerButton}>删除</button>
                    </div>}
                  </article>
                ))}
              </div>
            </section>

            {isDraft && (
              <section style={sectionStyle}>
                <div style={sectionHeader}><h2 style={sectionTitle}>{editingQuestionId ? "编辑题目" : "新增题目"}</h2>{editingQuestionId && <button onClick={() => { setEditingQuestionId(null); setQuestionDraft(emptyDraft(questions.length + 1)); }} style={secondaryButton}>取消</button>}</div>
                <div style={{ display: "grid", gap: 12 }}>
                  <div className="question-meta-grid">
                    <label style={fieldLabel}>序号<input type="number" min={1} value={questionDraft.order} onChange={(event) => setQuestionDraft({ ...questionDraft, order: Number(event.target.value) })} style={fieldInput} /></label>
                    <label style={fieldLabel}>题型<select value={questionDraft.type} onChange={(event) => updateQuestionType(event.target.value as QuestionType)} style={fieldInput}>{questionTypes.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
                    <label style={fieldLabel}>满分<input type="number" min={0.01} step={0.5} value={questionDraft.maxScore} onChange={(event) => setQuestionDraft({ ...questionDraft, maxScore: Number(event.target.value) })} style={fieldInput} /></label>
                  </div>
                  <div style={{ color: "#667085", fontSize: 12 }}>{typeInfo.hint}</div>
                  {questionDraft.type === "code_submission" && (
                    <div style={{ border: "1px solid #d1e9ff", background: "#f5faff", borderRadius: 8, padding: 12, display: "grid", gap: 8 }}>
                      <label style={fieldLabel}>
                        关联题库题目
                        <select value={questionDraft.codeProblemId ?? ""} onChange={(event) => void selectCodeProblem(event.target.value)} style={fieldInput}>
                          <option value="">{codeProblems.length ? "请选择 C++ 题目" : "正在加载题库…"}</option>
                          {codeProblems.map((problem) => (
                            <option key={problem.id} value={problem.id}>
                              {problem.contest} · {problem.label}
                              {problem.hasTests ? `（运行测试 ${problem.testCaseCount ?? 0} 个）` : "（暂无运行测试）"}
                            </option>
                          ))}
                        </select>
                      </label>
                      <div style={{ color: "#667085", fontSize: 12 }}>
                        选择题库题目后自动填充题面与参考解；学生提交后由 C++ 评阅引擎给出编译/运行判定、证据、三级提示和部分分。没有运行测试的题目只能按静态分析折算。
                      </div>
                      <div>
                        <button type="button" onClick={() => navigate("/teacher/contest")} style={secondaryButton}>查看题库历史答卷与分析</button>
                      </div>
                    </div>
                  )}
                  <label style={fieldLabel}>题目正文<textarea value={questionDraft.body} onChange={(event) => setQuestionDraft({ ...questionDraft, body: event.target.value })} rows={4} style={fieldTextarea} /></label>

                  {usesChoices && <div style={{ display: "grid", gap: 8 }}>
                    <div style={sectionHeader}><strong>{questionDraft.type === "single_choice" ? "选项 · 标记唯一正确答案" : "选项 · 标记全部正确答案"}</strong><button onClick={() => setQuestionDraft((current) => ({ ...current, options: [...current.options, { id: `option-${Date.now()}`, text: "", isCorrect: false }] }))} style={secondaryButton}>添加选项</button></div>
                    {questionDraft.options.map((option, index) => <div key={option.id} style={optionEditorRow}>
                      <input type={questionDraft.type === "single_choice" ? "radio" : "checkbox"} name="correct-option" checked={Boolean(option.isCorrect)} onChange={() => setQuestionDraft((current) => ({ ...current, options: current.options.map((item, itemIndex) => ({ ...item, isCorrect: questionDraft.type === "single_choice" ? itemIndex === index : itemIndex === index ? !item.isCorrect : item.isCorrect })) }))} aria-label="正确选项" />
                      <span>{String.fromCharCode(65 + index)}.</span>
                      <input value={option.text} onChange={(event) => updateOption(index, { text: event.target.value })} placeholder={`选项 ${String.fromCharCode(65 + index)}`} style={fieldInput} />
                      <button onClick={() => setQuestionDraft((current) => ({ ...current, options: current.options.filter((_, itemIndex) => itemIndex !== index) }))} disabled={questionDraft.options.length <= 2} style={iconButton} aria-label="删除选项">×</button>
                    </div>)}
                  </div>}
                  {questionDraft.type === "true_false" && <label style={fieldLabel}>标准答案<select value={questionDraft.referenceAnswer} onChange={(event) => setQuestionDraft({ ...questionDraft, referenceAnswer: event.target.value })} style={fieldInput}><option value="true">正确</option><option value="false">错误</option></select></label>}
                  {!usesChoices && questionDraft.type !== "true_false" && <label style={fieldLabel}>参考答案<textarea value={questionDraft.referenceAnswer} onChange={(event) => setQuestionDraft({ ...questionDraft, referenceAnswer: event.target.value })} rows={questionDraft.type === "code_submission" ? 6 : questionDraft.type === "code_analysis" ? 4 : 3} style={fieldTextarea} /></label>}
                  {questionDraft.type === "code_submission" && <div style={{ color: "#667085", fontSize: 12 }}>最终得分由 C++ 评阅引擎计算并折算为本题满分；下方评分小点仅保留用于展示/兼容，不参与引擎评分。</div>}

                  <div style={{ borderTop: "1px solid #eaecf0", paddingTop: 14, display: "grid", gap: 10 }}>
                    <div style={sectionHeader}>
                      <div><strong>评分小点</strong><div style={{ fontSize: 12, color: "#667085", marginTop: 4 }}>模型按这些依据逐项评分；总分需要等于 {questionDraft.maxScore}。</div></div>
                      <button onClick={() => void generateRubric()} disabled={generatingRubric || !questionDraft.body.trim() || !questionDraft.referenceAnswer.trim()} style={secondaryButton}>{generatingRubric ? "Qwen 拆分中…" : "AI 拆分评分点"}</button>
                    </div>
                    {questionDraft.rubric.map((criterion, index) => <div key={criterion.id} style={rubricEditorRow}>
                      <input value={criterion.title} onChange={(event) => updateRubric(index, { title: event.target.value })} placeholder={`评分小点 ${index + 1}`} style={fieldInput} />
                      <label style={{ ...fieldLabel, minWidth: 120 }}>分值<input type="number" min={0.01} step={0.5} value={criterion.maxScore} onChange={(event) => updateRubric(index, { maxScore: Number(event.target.value) })} style={fieldInput} /></label>
                      <button onClick={() => setQuestionDraft((current) => ({ ...current, rubric: current.rubric.filter((_, itemIndex) => itemIndex !== index) }))} style={iconButton} aria-label="删除评分点">×</button>
                    </div>)}
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                      <button onClick={addRubricCriterion} style={secondaryButton}>添加评分点</button>
                      <strong style={{ color: rubricBalanced ? "#16794b" : "#b54708" }}>当前分值合计 {rubricTotal.toFixed(1)} / {questionDraft.maxScore.toFixed(1)}</strong>
                    </div>
                  </div>
                  <div style={actionRow}>
                    <button onClick={() => void saveQuestion()} disabled={saving} style={primaryButton}>{saving ? "正在保存…" : editingQuestionId ? "保存题目" : "添加题目"}</button>
                    {questionDraft.rubric.length === 0 && (
                      <span style={{ color: "#667085", fontSize: 12 }}>未设置评分点时，会按满分 {questionDraft.maxScore} 分自动生成一个「完整作答」评分点。</span>
                    )}
                    {questionDraft.rubric.length > 0 && !rubricBalanced && (
                      <span style={{ color: "#b54708", fontSize: 12 }}>
                        评分点合计 {rubricTotal.toFixed(1)} 分，{rubricGap > 0 ? `还差 ${rubricGap.toFixed(1)} 分` : `超出 ${Math.abs(rubricGap).toFixed(1)} 分`}才能保存。
                      </span>
                    )}
                  </div>
                </div>
              </section>
            )}

            <section style={sectionStyle}>
              <div style={sectionHeader}><h2 style={sectionTitle}>分配答题会话</h2><button onClick={() => void exportCsv()} style={secondaryButton}>导出 CSV</button></div>
              <div style={accountImportRow}>
                <input value={studentNames} onChange={(event) => setStudentNames(event.target.value)} placeholder="学生用户名，使用逗号分隔" style={fieldInput} />
                <button onClick={() => void createSessions()} disabled={!studentNames.trim()} style={primaryButton}>创建会话</button>
              </div>
              {createdSessionLinks.length > 0 && <div style={{ marginTop: 12, display: "grid", gap: 8 }}>
                {createdSessionLinks.map((link) => <div key={link} style={resultLine}><code style={{ overflowWrap: "anywhere" }}>{link}</code><button onClick={() => void navigator.clipboard?.writeText(link)} style={secondaryButton}>复制链接</button></div>)}
              </div>}
            </section>
          </div>
        )}

        {workspace === "results" && <section style={sectionStyle}>
          <div style={sectionHeader}><h2 style={sectionTitle}>查询答题结果</h2>{selectedSet && <button onClick={() => void exportCsv()} style={secondaryButton}>导出当前题集 CSV</button>}</div>
          <div style={accountImportRow}>
            <select value={sessionIdInput} onChange={(event) => setSessionIdInput(event.target.value)} style={fieldInput} aria-label="选择答题会话">
              <option value="">{teacherSessions.length ? "请选择答题会话" : "暂无答题会话"}</option>
              {teacherSessions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.student.name}（{item.student.username}） · {item.questionSetTitle} · {item.status === "finalized" ? "已完成" : `进行中 ${item.currentIndex + 1}/${item.questionCount}`} · {item.id.slice(-8)}
                </option>
              ))}
            </select>
            <button onClick={() => void viewSessionResult()} disabled={!sessionIdInput} style={primaryButton}>查询</button>
          </div>
          {sessionResult && <div style={{ marginTop: 18 }}>
            <div style={resultSummary}><div><strong>{sessionResult.student.name}</strong><div style={{ color: "#667085", fontSize: 12 }}>{sessionResult.status === "finalized" ? "已完成" : "进行中"} · {sessionResult.sessionId}</div></div><strong>{sessionResult.finalScore?.toFixed(1) ?? "未提交"}</strong></div>
            {sessionResult.scores.map((score) => <article key={score.questionId} style={questionRow}><div style={{ width: "100%" }}><strong>第 {score.order} 题 · {score.score ?? 0} / {score.maxScore}</strong><div style={{ marginTop: 6, whiteSpace: "pre-wrap" }}>{score.body}</div>{score.content && <pre style={resultCodeBlock}>{score.content}</pre>}<p style={{ color: "#667085", marginBottom: 0 }}>{score.comment ?? score.feedback ?? "尚无评分"}</p>{score.reasoning && <div style={resultReasoning}><strong>评分依据</strong><p style={{ margin: "5px 0 8px", whiteSpace: "pre-wrap" }}>{score.reasoning}</p>{score.scoreBreakdown.map((criterion) => <div key={criterion.id} style={resultCriterion}><span>{criterion.covered ? "✓" : "○"} {criterion.title}</span><span>{criterion.score} / {criterion.maxScore}</span><small>{criterion.rationale}{criterion.evidence ? ` · 原文：${criterion.evidence}` : ""}</small></div>)}</div>}</div></article>)}
          </div>}
        </section>}

        {workspace === "accounts" && <div style={{ display: "grid", gap: 18 }}>
          <section style={sectionStyle}>
            <div style={sectionHeader}><h2 style={sectionTitle}>批量创建账号</h2><button onClick={() => void bulkCreateAccounts()} disabled={!accountRows.trim()} style={primaryButton}>创建账号</button></div>
            <p style={{ color: "#667085", fontSize: 13, marginTop: 0 }}>每行依次填写用户名、姓名、角色、初始密码；支持 Tab、逗号、分号或空格分隔。角色可填 student/teacher 或 学生/教师，密码至少 6 位。</p>
            <textarea value={accountRows} onChange={(event) => setAccountRows(event.target.value)} rows={6} placeholder={"mal\t马老师\tteacher\t123456\nstudent01\t张三\tstudent\t123456"} style={fieldTextarea} />
          </section>
          <section style={sectionStyle}>
            <div style={sectionHeader}><h2 style={sectionTitle}>我创建的账号</h2><div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button onClick={toggleAllStudents} disabled={!students.length} style={secondaryButton}>{students.length > 0 && students.every((student) => selectedAccounts.includes(student.id)) ? "取消全选学生" : "全选学生"}</button>
              <button onClick={() => void copySelectedStudents()} disabled={!selectedStudents.length} style={secondaryButton}>复制所选学生 ({selectedStudents.length})</button>
              <button onClick={() => void bulkDeleteAccounts()} disabled={!selectedAccounts.length} style={dangerButton}>删除所选 ({selectedAccounts.length})</button>
            </div></div>
            <p style={{ color: "#667085", fontSize: 13, marginTop: 0 }}>此目录只显示你创建的学生和教师。已选学生用户名可批量复制；有答题记录或下级账号的用户会停用，以保留关联数据。</p>
            <div style={{ display: "grid", gap: 6 }}>
              {accounts.filter((account) => account.id !== user?.id).map((account) => <label key={account.id} style={accountRow}>
                <input type="checkbox" checked={selectedAccounts.includes(account.id)} disabled={account.id === user?.id} onChange={() => toggleAccount(account.id)} />
                <span style={{ flex: 1, minWidth: 0 }}><strong>{account.name}</strong><small style={{ display: "block", color: "#667085" }}>{account.username} · {account.role === "teacher" ? "教师" : "学生"}</small></span>
                <span style={{ color: account.isActive ? "#16794b" : "#98a2b3", fontSize: 12 }}>{account.isActive ? "有效" : "已停用"}</span>
                <span style={{ color: "#667085", fontSize: 12 }}>{account._count.sessions} 个会话</span>
              </label>)}
            </div>
          </section>
          {accountResults.length > 0 && <section style={sectionStyle}><h2 style={sectionTitle}>最近批量操作</h2>{accountResults.map((result, index) => <div key={`${result.label}-${index}`} style={resultLine}><span>{result.label}</span><span>{result.status}</span></div>)}</section>}
        </div>}
      </main>
    </div>
  );
}

const navButton = (active: boolean): React.CSSProperties => ({ width: "100%", textAlign: "left", padding: "10px 12px", border: 0, borderRadius: 6, background: active ? "#e7f4f0" : "transparent", color: active ? "#155e4f" : "#475467", fontWeight: active ? 700 : 500, cursor: "pointer" });
const setButton = (active: boolean): React.CSSProperties => ({ minWidth: 0, textAlign: "left", padding: "8px", border: 0, borderRadius: 5, background: active ? "#eef6f3" : "transparent", color: "#344054", cursor: "pointer" });
const iconButton: React.CSSProperties = { border: 0, background: "transparent", color: "#667085", cursor: "pointer", fontSize: 18, width: 28, height: 28, borderRadius: 5 };
const compactInput: React.CSSProperties = { minWidth: 0, width: "100%", padding: "8px 9px", border: "1px solid #d0d5dd", borderRadius: 5, fontSize: 12 };
const addButton: React.CSSProperties = { width: 34, border: 0, borderRadius: 5, background: "#287c69", color: "white", cursor: "pointer", fontSize: 20 };
const sectionStyle: React.CSSProperties = { background: "#fff", border: "1px solid #e4e7ec", borderRadius: 7, padding: 20 };
const sectionHeader: React.CSSProperties = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 14, flexWrap: "wrap" };
const sectionTitle: React.CSSProperties = { margin: 0, fontSize: 17, color: "#1d2939" };
const fieldLabel: React.CSSProperties = { display: "grid", gap: 6, color: "#475467", fontSize: 13, fontWeight: 600, minWidth: 0 };
const fieldInput: React.CSSProperties = { width: "100%", minWidth: 0, minHeight: 42, padding: "9px 11px", border: "1px solid #cfd4dc", borderRadius: 6, background: "#fff", color: "#1d2939" };
const fieldTextarea: React.CSSProperties = { width: "100%", minWidth: 0, padding: 11, border: "1px solid #cfd4dc", borderRadius: 6, resize: "vertical", fontFamily: "inherit", color: "#1d2939" };
const primaryButton: React.CSSProperties = { padding: "9px 14px", border: 0, borderRadius: 6, background: "#287c69", color: "#fff", fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap" };
const secondaryButton: React.CSSProperties = { padding: "8px 12px", border: "1px solid #cbd5e1", borderRadius: 6, background: "#fff", color: "#344054", cursor: "pointer", whiteSpace: "nowrap" };
const dangerButton: React.CSSProperties = { padding: "8px 12px", border: "1px solid #f1b8b5", borderRadius: 6, background: "#fff", color: "#a52822", cursor: "pointer", whiteSpace: "nowrap" };
const actionRow: React.CSSProperties = { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" };
const questionRow: React.CSSProperties = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, padding: 12, border: "1px solid #eaecf0", borderRadius: 6 };
const optionEditorRow: React.CSSProperties = { display: "grid", gridTemplateColumns: "auto auto minmax(0, 1fr) auto", alignItems: "center", gap: 8 };
const rubricEditorRow: React.CSSProperties = { display: "grid", gridTemplateColumns: "minmax(0, 1fr) 125px auto", alignItems: "end", gap: 8 };
const accountImportRow: React.CSSProperties = { display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 8 };
const accountRow: React.CSSProperties = { display: "flex", alignItems: "center", gap: 12, padding: 10, border: "1px solid #eaecf0", borderRadius: 6 };
const resultLine: React.CSSProperties = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, borderTop: "1px solid #eaecf0", padding: "9px 0", fontSize: 13 };
const resultSummary: React.CSSProperties = { display: "flex", justifyContent: "space-between", alignItems: "center", padding: 14, marginBottom: 12, borderRadius: 6, background: "#f2f7f5", color: "#24584a" };
const resultCodeBlock: React.CSSProperties = { margin: "10px 0 0", padding: 12, borderRadius: 6, background: "#0f172a", color: "#e2e8f0", fontSize: 12, lineHeight: 1.5, whiteSpace: "pre-wrap", overflowX: "auto" };
const resultReasoning: React.CSSProperties = { marginTop: 10, padding: 12, borderRadius: 6, background: "#f2f7f5", fontSize: 13, color: "#24584a" };
const resultCriterion: React.CSSProperties = { display: "grid", gridTemplateColumns: "1fr auto", gap: "4px 12px", padding: "8px 0", borderTop: "1px solid #d8e8e2" };
const emptyPanel: React.CSSProperties = { background: "#fff", border: "1px solid #e4e7ec", borderRadius: 7, padding: 24 };
const typeBadge: React.CSSProperties = { padding: "3px 7px", background: "#eef4ff", color: "#344d73", borderRadius: 4, fontSize: 11 };
const statusBadge = (status: QuestionSetSummary["status"]): React.CSSProperties => ({ padding: "5px 9px", borderRadius: 5, fontSize: 12, color: status === "published" ? "#16794b" : status === "archived" ? "#667085" : "#9a6700", background: status === "published" ? "#ecfdf3" : status === "archived" ? "#f2f4f7" : "#fff8e5" });
const alertStyle: React.CSSProperties = { display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", padding: "10px 12px", background: "#fff1f0", border: "1px solid #ffd2cf", borderRadius: 6, color: "#a52822", marginBottom: 16 };
const closeAlert: React.CSSProperties = { border: 0, background: "transparent", color: "inherit", cursor: "pointer" };
