// =====================================================================
// 共享类型定义 —— 前后端共同引用，保证类型一致
// =====================================================================

// ---- 枚举与字面量类型 ----

export type UserRole = "teacher" | "student";
export type SessionStatus = "in_progress" | "finalized";
export type Verdict = "correct" | "partial" | "needs_improvement";
export type QuestionType = "short_answer" | "command_analysis" | "multiple_choice";

// ---- 领域实体 ----

export interface User {
  id: string;
  role: UserRole;
  name: string;
  createdAt: string; // ISO date string
}

export interface QuestionSet {
  id: string;
  title: string;
  createdAt: string;
}

export interface Question {
  id: string;
  questionSetId: string;
  order: number;
  body: string;
  referenceAnswer: string;
  scoringPoints: string; // Markdown / JSON 字符串
  type: QuestionType;
  maxScore: number;
}

export interface Session {
  id: string;
  studentId: string;
  questionSetId: string;
  status: SessionStatus;
  currentIndex: number;
  finalScore: number | null;
  finalComment: string | null;
  finalizedAt: string | null;
  createdAt: string;
}

export interface Answer {
  id: string;
  sessionId: string;
  questionId: string;
  studentId: string;
  content: string;
  verdict: Verdict;
  feedback: string;
  isBest: boolean;
  createdAt: string;
}

// ---- LLM 评价 / 评分结果 ----

/** 逐题评价：后端 Zod 校验通过后的结构化结果 */
export interface EvaluateResult {
  verdict: Verdict;
  feedback: string;
}

/** 最终评分（单题） */
export interface ScoreItem {
  questionId: string;
  score: number;
  comment: string;
}

/** 最终评分（批量 —— 单次 LLM 调用覆盖所有题目） */
export interface ScoreBatchResult {
  scores: ScoreItem[];
  totalScore: number;
  overallComment: string;
}

// ---- 接口请求/响应 DTO ----

/** 学生登录请求 */
export interface LoginDto {
  username: string; // 简化：先用用户名，后续加密码
}

/** 登录响应（JWT） */
export interface LoginResponse {
  token: string;
  user: { id: string; role: UserRole; name: string };
}

/** 教师：创建题集 */
export interface CreateQuestionSetDto {
  title: string;
}

/** 教师：添加题目 */
export interface CreateQuestionDto {
  questionSetId: string;
  order: number;
  body: string;
  referenceAnswer: string;
  scoringPoints: string;
  type: QuestionType;
  maxScore: number;
}

/** 教师：创建会话 */
export interface CreateSessionDto {
  studentIds: string[];
  questionSetId: string;
}

/** 学生：提交回答 */
export interface SubmitAnswerDto {
  content: string;
}

/** 学生：GET session（未 finalized 时不含分数） */
export interface StudentSessionResponse {
  id: string;
  status: SessionStatus;
  currentIndex: number;
  questionSetId: string;
  questions: StudentQuestionView[]; // 仅题目骨架 + 历史回答 + 最佳回答标记
}

/** 学生端题目视图（不含参考答案与评分要点） */
export interface StudentQuestionView {
  id: string;
  order: number;
  body: string;
  type: QuestionType;
  answers: StudentAnswerView[]; // 该题所有历史回答（含评价）
}

/** 学生端回答视图 */
export interface StudentAnswerView {
  id: string;
  content: string;
  verdict: Verdict;
  feedback: string;
  isBest: boolean;
  createdAt: string;
}

/** 学生：finalize 后的完整成绩视图 */
export interface FinalizedSessionResponse extends StudentSessionResponse {
  status: "finalized";
  finalScore: number;
  finalComment: string;
  scores: ScoreItem[]; // 每道题的得分
}

/** 教师：会话成绩 */
export interface TeacherSessionResult {
  sessionId: string;
  student: { id: string; name: string };
  status: SessionStatus;
  finalScore: number | null;
  scores: ScoreItem[];
  completedAt: string | null;
}

// ---- 通用 ----

export interface ApiErrorResponse {
  statusCode: number;
  error: string;
  message: string;
  timestamp: string;
}
