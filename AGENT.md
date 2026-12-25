# AGENT.md

## 项目目标

本项目是本地运行的 AI 辅助答题系统。技术栈为 NestJS、React、Prisma、SQLite 和 Ollama Qwen。主要流程是多轮 AI 追问、逐轮实时评分、题集管理、限时开放及教师账号管理。

## 运行方式

使用本机 Node.js、SQLite 和 Ollama，不使用 Docker。不要新增 Dockerfile、docker-compose 或容器部署步骤，也不要恢复已移除的 Python/vLLM 推理服务。

默认模型为 Ollama `qwen2.5:3b`，接口地址为 `http://localhost:11434/v1`。

```powershell
ollama pull qwen2.5:3b
ollama serve
```

低资源环境可在 `backend/.env` 中把 `LLM_MODEL` 改为已安装的较小 Qwen 模型。不要在前端呈现演示账号或密码。

## AI 评价协议

问答题的每轮模型响应是严格 JSON，包含以下字段：

Ollama 评价请求使用 `json_object` 模式与不超过 256 token 的生成上限；服务端用严格 Zod schema 校验字段，格式不合规时最多修复一次。模型请求超时时间默认为 240 秒，超时不重复发送相同请求；评价输出应简洁，避免占用本地推理时间。

```json
{
  "verdict": "correct | partial | needs_improvement",
  "feedback": "面向学生的简短反馈",
  "followUpQuestion": "需要补充时的具体问题；完成时为空字符串",
  "reasoning": "简短且可展示的评分依据",
  "criteria": [
    {
      "id": "criterion-1",
      "score": 0,
      "rationale": "该评分点的判定理由",
      "evidence": "累计作答中的原文证据；无证据时为空字符串"
    }
  ]
}
```

- 每个评分点都要单独评分；单项不得超过其 `maxScore`，总分不得超过题目满分。
- `evidence` 必须是学生累计回答中可以核验的原文。服务端校验引用；引用为空或无法匹配时，该点得零分。
- `reasoning` 和 `rationale` 只写可展示的评分依据，不返回模型隐式思维链。
- 提交回答时先将 Answer 以 `evaluationStatus: processing` 持久化，然后在后台调用模型并更新同一记录。成功后状态为 `completed`；异常时为 `failed`，并提供重试提示。学生刷新后通过会话查询和轮询看到持久化状态。
- 评分小点可通过 Qwen 自动拆分，再由教师编辑标题与分值。小点分值合计为题目满分。
- 只有所有评分点均达到满分，本题才完成。否则必须指出待补充之处并生成具体追问。
- 单选、多选和判断题使用后端选项答案确定性评分，不调用模型；学生接口不得返回正确答案标记。
- 模型调用失败或返回不合规结构时，不保存本轮回答。最多允许一次 JSON 格式修复请求。
- 最终成绩使用数据库中的实时评分结果汇总，交卷时不再二次请求模型。

## 答题状态和界面

- 学生可用常驻的上一题、下一题和题号导航浏览题目；当前题号保存在会话中，刷新后从数据库恢复。
- 每题的回答轮次独立保存。浏览未完成的题目不会清除作答；交卷前必须完成全部题目。
- 提交回答后前端应转到下一道可作答题目；模型耗时不能阻塞题目导航。当前题的最新回答处于 processing 时禁止重复提交，但允许浏览其他题。
- 评价理由、评分小点、证据原文和追问均随 Answer 持久化，学生刷新后仍可查看。
- 不显示“最佳答案”或推荐完整答案，不向学生暴露参考答案、内部评分要点和正确选项。
- 题型为 `short_answer`、`command_analysis`、`single_choice`、`multiple_choice`、`true_false`、`fill_blank`、`code_analysis`、`code_submission`。变更题型时同时更新共享类型、后端校验、题目编辑控件、答题控件与演示数据。
- `code_submission` 是 C++ 代码题：必须关联 `Question.codeProblemId`（`ContestProblem`）；教师端从题库选择题目，学生端通过 `/student/sessions/:id/code-answers` 提交，得分由评阅引擎计算，不调用 LLM。C++ 评阅不再单独作为侧栏模块。

## 题集和开放时间

题集状态为 `draft`、`published`、`archived`，带有 `description`、`openAt` 和 `closeAt`。

- 教师可创建、修改、复制、发布、归档和删除题集；草稿题集可增删改题目。
- 发布前必须至少有一道题，并设置有效的开放和截止时间。
- 只有处于开放时间窗口的已发布题集可被学生加入。服务端时间是最终判定依据。
- 截止后不接受新会话；截止前已开始的会话可继续作答。归档后阻止会话写入。
- 演示题集覆盖文本/选择类七类题型；`code_submission` 需教师从代码题库选择题目，不由 seed 自动生成。运行 seed 会更新题目内容，并重置演示账号密码、重新启用演示账号。

## 账号和权限

- 所有账号均通过用户名和密码登录；只保存 scrypt 密码哈希。
- 教师可创建和批量管理学生及其他教师账号。
- 每个账号记录 `createdById`。账号列表、创建答题会话、会话结果和 CSV 导出只能包含当前教师创建的账号及其学生答题数据。
- 批量账号导入兼容 Tab、逗号、分号和空格分隔；角色接受 `student`/`teacher` 及常见中文写法；初始密码最少 6 位。失败行保留在导入框中。
- 学生账号目录支持多选、全选学生和以逗号分隔复制所选学生用户名。
- 批量删除无答题历史且未创建下级账号的用户时直接删除；有历史或创建过下级账号的用户停用，以保留关联数据。不能删除当前登录账号。
- 登录校验和 JWT 身份验证均检查账号的 `isActive` 状态。
- 演示账号仅在 README 开发说明中列出，不出现在前端。

## 数据和开发

首次设置后端：

```powershell
cd backend
npm install
npx prisma generate
npx prisma db push
npm run prisma:seed
npm run dev
```

前端另开终端：

```powershell
cd frontend
npm install
npm run dev
```

前端地址 `http://localhost:5173`，后端地址 `http://localhost:3000/api`，健康检查 `http://localhost:3000/api/health`。环境变量模板位于根目录 `.env.example`；本地文件为 `backend/.env`，开发数据库为 `backend/prisma/dev.db`（SQLite 路径相对 Prisma schema 文件）。

改动后可分别运行 `npm run build`（backend 和 frontend）进行编译。集成测试通过 mock 模型客户端，测试数据库与本地开发数据库隔离。不要让自动化测试依赖真实 Ollama 推理。

## 清理约定

- 不添加或恢复 Docker 相关文件和文档。
- 推理统一使用 Ollama；不保留未使用的 Python/vLLM 服务。
- 不删除本地数据库或其他可能含用户数据的文件，除非用户明确要求重建或删除。
