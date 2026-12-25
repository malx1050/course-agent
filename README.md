# 课程 AI 答题系统

本地运行的 AI 辅助答题应用。学生可多轮回答并获得实时评分、评分依据和针对遗漏点的追问；回答记录和当前题号保存在本地数据库，刷新后可以继续。教师可维护题目集、设置限时开放、查看成绩，并批量管理学生和教师账号。

## 技术栈

- 后端：NestJS、TypeScript、Prisma、SQLite
- 前端：React、Vite、TypeScript
- 模型：Ollama `qwen2.5:3b`，使用 OpenAI 兼容接口
- 登录：用户名和密码，密码使用 scrypt 哈希

## 本地运行（不使用 Docker）

要求 Node.js 20 或更新版本、npm 和 Ollama。

### 1. 启动模型

```powershell
ollama pull qwen2.5:3b
ollama serve
```

模型已安装且 Ollama 已在后台运行时，可跳过此步。CPU 或内存有限时，可使用 `qwen2.5:1.5b`，并同步修改 `backend/.env` 中的 `LLM_MODEL`。

### 2. 初始化并启动后端

```powershell
cd backend
npm install
npx prisma generate
npx prisma db push
npm run prisma:seed
npm run dev
```

首次运行会在 `backend/prisma/dev.db` 创建本地开发数据库，并填充演示账号和一套覆盖全部题型的示例题集。后端地址为 <http://localhost:3000/api>，健康检查为 <http://localhost:3000/api/health>。

### 3. 启动前端

另开终端：

```powershell
cd frontend
npm install
npm run dev
```

打开 <http://localhost:5173>。

### 4. 环境配置

将根目录 `.env.example` 复制为 `backend/.env`，并设置仅你自己知道的 `JWT_SECRET`。默认模型配置：

```dotenv
DATABASE_URL="file:./dev.db"
JWT_SECRET="change-me-in-production-please"
JWT_EXPIRES_IN="24h"
LLM_BASE_URL="http://localhost:11434/v1"
LLM_MODEL="qwen2.5:3b"
LLM_API_KEY="ollama"
LLM_TIMEOUT_MS="240000"
```

## 演示账号

仅用于本地开发；登录页面不会显示这些账号。运行 `npm run prisma:seed` 会重置以下演示账号密码并重新启用它们。

| 角色 | 用户名 | 密码 |
|---|---|---|
| 教师 | `teacher01` | `Teacher@123` |
| 学生 | `studentA` | `Student@123` |
| 学生 | `studentB` | `Student@123` |

## 功能

- 每轮提交后实时评分、提供可核验的简短评分说明和作答原文证据，并围绕未满足的评分点继续追问。
- 每道题的评分小点和分值可由 Qwen 拆分后再由教师编辑。评分依据保存在数据库，学生刷新页面仍可查看。界面展示的是简短评分说明，不展示模型的隐式思维链。
- 单选、多选和判断题由后端按选项答案确定性评分；其余题型通过 Ollama Qwen 评价。
- 题型包含简答、命令分析、单选、多选、判断、填空和代码分析。演示题集共 8 题，覆盖全部 7 类题型。
- 答题页常驻上一题、下一题和题号导航，允许先浏览或跳到其他题；每题的回答和评分分别保存，只有全部题目完成后才能交卷。
- 教师可管理题集和题目、拆分评分要点、复制或删除题集、删除题目、设置开放和截止时间、发布或归档题集，并查看逐题得分依据和导出成绩 CSV。
- 教师可批量创建学生或其他教师账号，也可批量删除账号。有答题历史或创建过下级账号的用户会停用以保留关联数据；其他账号会删除。不能删除当前登录账号。
- 教师账号目录仅显示该教师创建的账号；教师安排的会话、结果与导出也只包含自己创建的学生。批量导入支持 Tab、逗号、分号或空格分隔，密码最少 6 位。学生可全选、批量勾选并以逗号分隔复制用户名。
- 问答提交后评价会在后台继续执行，学生可自动切换到下一道待答题；处理中状态和回答内容保存在数据库，刷新页面后会继续显示并自动更新结果。
- 学生只能看到题目和选项，不会收到参考答案、评分要点或选择题正确标记。所有账号需用密码登录；账号停用后，登录和现有令牌都会失效。
- 题目集截止后不能创建新会话；截止前已开始答题的学生可以继续完成。开放时间由服务端判定。

## 答题和评分规则

问答题每轮会把本题历史回答作为上下文，模型逐项核对评分点并给出反馈、得分和追问。服务端验证评分引用原文是否确实出现在累计作答中；没有可核验证据的评分点记零分。所有评分点达到满分后，本题才视为完成。客观选择题不请求模型，也不把正确选项发送给学生。

最终成绩由每题已保存的实时评分汇总，不会在交卷时再次请求模型评分。

## API 概览

所有接口均以 `/api` 为前缀；教师和学生接口需携带登录后获得的 Bearer token。

每个由教师批量创建的账号会记录创建者；账号目录、学生会话分配、成绩查询和成绩导出均按登录教师过滤。`createdById` 为空的旧账号不会归属到任一教师。

| 方法 | 路径 | 用途 |
|---|---|---|
| POST | `/api/auth/login` | 用户名密码登录 |
| GET | `/api/student/question-sets/open` | 获取当前开放题集 |
| POST | `/api/student/question-sets/:id/sessions` | 开始答题 |
| GET | `/api/student/sessions/:id` | 获取答题进度、历史评分和追问 |
| POST | `/api/student/sessions/:id/answers` | 提交回答并获得实时评价 |
| POST | `/api/student/sessions/:id/navigate` | 切换当前题目 |
| POST | `/api/student/sessions/:id/advance` | 完成本题后进入下一题 |
| POST | `/api/student/sessions/:id/finalize` | 汇总成绩并交卷 |
| GET/POST/PUT/DELETE | `/api/teacher/question-sets` | 查看、创建、修改或删除题集 |
| POST | `/api/teacher/question-sets/:id/publish` | 发布题集 |
| POST | `/api/teacher/question-sets/:id/duplicate` | 复制题集为草稿 |
| POST/PUT/DELETE | `/api/teacher/questions` | 创建、修改或删除题目；题目列表随题集详情返回 |
| POST | `/api/teacher/questions/decompose-rubric` | 使用 Qwen 生成评分小点 |
| GET | `/api/teacher/accounts` | 查看账号目录 |
| POST | `/api/teacher/accounts/bulk` | 批量创建学生或教师账号 |
| POST | `/api/teacher/accounts/bulk-delete` | 批量删除或停用账号 |
| POST | `/api/teacher/sessions` | 为一组学生预建答题会话 |
| GET | `/api/teacher/sessions/:id/results` | 查看学生逐题成绩和评分依据 |

## C++ 代码题（题型集成）

C++ 评阅不再作为独立侧栏模块，而是题目集中的一种题型 `code_submission`（“C++ 代码题”）：

- 教师在题目集编辑器中新增题目时选择题型「C++ 代码题」，从代码题库选择一道题；系统自动填充题面与参考解，并保留关联的 `codeProblemId`。
- 学生在答题会话中看到 C++ 编辑器，提交后立即在同一页面看到判题结果、失败反例、证据、三级提示与部分分；代码题答案写入 `Answer`，教师「答题与成绩」中可以查看学生代码和分析依据。
- 教师侧栏不再有独立「C++ 评阅」入口；「答题与成绩」的会话查询改为下拉选择（`GET /api/teacher/sessions`）。
- 题库历史答卷/教师看板仍可从代码题编辑器的「查看题库历史答卷与分析」进入；`/contest` 页面仅教师可访问，作为题库辅助页。
- 引擎能力不变：AST/CFG/PDG、规则检测、`g++/gcc -fsyntax-only`、等价写法库匹配；对已配置测试的三道题（兰大 7-1、7-3、7-13）还会调用 WSL 运行沙箱，给出 CE/WA/RE/TLE/MLE/AC、测试通过数、失败反例和运行级三级提示。
- 提示与反例按尝试次数分级：第一次只给“现象”，重复/多次尝试才升级；服务端只返回推荐层级以内的内容（教师始终可见全部）。
- 语句缺失（首版）：运行失败且与已通过写法高度相似（≥0.8）时用 LCS 对齐报告缺失类别（输入/输出/更新/条件等）；受控变异验证见 `data/engine/missing-statement.md`。
- 评分：编译与结构 10 + 正确性（测试通过率）60 + 语义鲁棒性 20 + 思路与算法 10；WA/RE/TLE/MLE 另扣 10 分整体完成度；没有测试数据的题目只计算静态部分分，不伪造正确性总分。防过拟合措施与未完成项见 `data/engine/anti-overfit.md`。
- 测试数据格式与产物见 `data/tests/README.md`、`data/runtime/README.md`。

相关接口（均需登录）：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/teacher/sessions` | 当前教师名下会话列表（答题结果下拉） |
| POST | `/api/student/sessions/:id/code-answers` | 提交当前 C++ 代码题，返回引擎分析与得分 |
| GET | `/api/contest/problems` | 题库题目列表（题目选择器；含历史提交/通过数、测试覆盖） |
| GET | `/api/contest/problems/:id` | 题库题目详情（题面；教师额外返回参考解） |
| POST | `/api/contest/problems/:id/review` | 题库题目即时评阅（教师/题库分析使用） |
| GET | `/api/contest/problems/:id/imported-submissions` | 历史答卷（教师） |
| GET | `/api/contest/teacher/overview` | 题库教师看板（教师） |

运行依赖：本机 `g++`/`gcc`（编译检查）；运行判题需要 WSL Ubuntu（默认 `Ubuntu-26.04`，可用 `JUDGE_WSL_DISTRO` 指定）及其中的 `g++`；数据库需已导入竞赛数据与运行判定（`npm run import:verdicts`，见 `data/README.md`）。

数据现状与分类报告见 `reports/竞赛代码数据完整分析报告_2026-12-25_v2.docx`（生成脚本 `reports/generate_data_report.py`）；逐文件主类/次类/判题状态清单见 `reports/file-classification.csv`。

## 项目目录

- `backend/`：NestJS API、Prisma schema、迁移、seed 和提示词
- `backend/src/engine/`：C++ 静态评阅引擎（tree-sitter、CFG/PDG、归一化、WL 匹配、规则检测、编译检查、三级提示）
- `backend/src/contest/`：竞赛数据与 C++ 评阅 API（题目、提交、评阅、教师看板）
- `frontend/`：React 前端（含 C++ 评阅页面）
- `shared/`：前后端共享类型
- `data/`：竞赛数据、标注数据、引擎产物与脚本（见 `data/README.md`）
- `reports/`：现有数据的完整分析报告、分类建议与生成脚本
- `AGENT.md`：项目约定和开发运行说明
