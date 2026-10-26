# 计算机网络实验课程教学互动智能体

> 基于 NestJS + React + Prisma + 本地大模型的课程问答教学与评分系统（v2.0，去 Dify 全 TypeScript 方案）。

教师管理题集与题目，学生逐题作答并获得**定性反馈**（不含分数），全部完成后提交触发最终评分。数据全部留存校园本地。

---

## 技术栈

| 层 | 选型 |
|----|------|
| 后端 | NestJS 10 + TypeScript |
| 数据库 | SQLite + Prisma 5.22 |
| 鉴权 | 用户名 + 密码（scrypt 哈希）+ JWT + 角色守卫 |
| LLM | Ollama 部署的 DeepSeek（OpenAI 兼容接口） |
| 前端 | React 19 + Vite 6 + TypeScript + react-router-dom + axios |
| 模型服务 | uv 管理 Python 环境，vLLM / Ollama 部署 |
| 容器化 | Docker 多阶段构建 + nginx SPA 回退 |

---

## 目录结构

```
course-agent/
├── backend/            # NestJS 后端
│   ├── prisma/         # schema + 迁移 + seed
│   ├── src/
│   │   ├── auth/       # JWT 策略、角色守卫、装饰器
│   │   ├── questions/  # 教师端题集/题目 CRUD
│   │   ├── sessions/   # 学生端会话状态机 + 评价 + 评分
│   │   ├── llm/        # LLM 客户端（Zod 校验 + 降级）
│   │   ├── prompts/    # 系统提示词（.md，Git 管理）
│   │   └── common/     # 全局异常过滤器
│   └── test/           # Jest 单元 + 集成测试
├── frontend/           # React 前端（Vite）
├── model-serving/      # Python 侧：prompt 测试脚本 + 模型启动说明
├── shared/             # 前后端共享类型（types.ts）
├── docker-compose.yml
└── .env.example
```

---

## 快速开始（本地开发）

### 1. 准备环境

- Node.js ≥ 18
- Python ≥ 3.10 + [uv](https://docs.astral.sh/uv/)
- 本地大模型服务（Ollama 或 vLLM，见下文「模型服务」）

### 2. 后端

```bash
cd backend
npm install
cp ../.env.example .env        # 修改 JWT_SECRET 等
npx prisma generate
npx prisma db push             # 初始化 SQLite
npx prisma db seed             # 写入演示数据（教师/学生/题集）
npm run dev                    # 默认 http://localhost:3000/api
```

seed 数据：
- 教师：`teacher01` / `Teacher@123`（李老师）
- 学生：`studentA` / `Student@123`（张三）
- 学生：`studentB` / `Student@123`（李四）
- 题集 `seed-set-network-intro`，含 3 道计算机网络题目

### 3. 前端

```bash
cd frontend
npm install
npm run dev                    # http://localhost:5173
```

Vite 已配置 `/api` 代理到 `http://localhost:3000`。

### 4. 模型服务

**Ollama + DeepSeek（本地运行，不使用 Docker）**

```bash
ollama pull deepseek-r1:7b
ollama serve
```

Ollama 默认监听 `http://localhost:11434`。后端 `.env` 已配置为：

```
LLM_BASE_URL=http://localhost:11434/v1
LLM_MODEL=deepseek-r1:7b
LLM_API_KEY=ollama
```

**方式 B — vLLM（GPU，高吞吐）**

```bash
cd model-serving
uv add vllm
uv run python -m vllm serve <MODEL_PATH> --port 8000
```

如使用其他 OpenAI 兼容服务，再修改后端 `.env`：

```
LLM_BASE_URL=http://localhost:8000/v1
LLM_MODEL=deepseek-coder:6.7b
```

### 5. 验证 Prompt 稳定性

```bash
cd model-serving
uv run python test_prompts.py
```

通过标准：连续 20 次调用 JSON 合法、逐题 feedback 无分数泄露、最终评分 score ∈ [0, maxScore]。

---

## 环境变量

见 [`.env.example`](.env.example)，复制为 `backend/.env` 后修改：

| 变量 | 说明 |
|------|------|
| `DATABASE_URL` | SQLite 文件路径，默认 `file:./dev.db` |
| `JWT_SECRET` | JWT 签名密钥，生产环境务必修改 |
| `JWT_EXPIRES_IN` | Token 有效期，默认 `24h` |
| `LLM_BASE_URL` | OpenAI 兼容 API 地址 |
| `LLM_MODEL` | 模型名称 |
| `LLM_API_KEY` | API Key（本地模型可留空） |

---

## Docker 部署

```bash
docker compose up -d --build
```

- 前端：`http://localhost:5173`（nginx 托管静态文件，`/api` 反代到后端）
- 后端：`http://localhost:3000/api`
- SQLite 数据持久化在 `backend-data` volume
- 模型服务需单独启动（Ollama / vLLM），容器内通过 `host.docker.internal:8000` 访问宿主机模型

---

## 测试

```bash
cd backend

# 全部测试（单元 + 集成）
npm test

# 带覆盖率
npm run test:cov
```

测试覆盖（对应 `plan.md` §3 安全/一致性用例）：

- **单元测试** `test/session.service.spec.ts`：最佳回答选取算法 S-B-01 ~ S-B-04
- **集成测试** `test/session.e2e.spec.ts`：
  - S-F-01 未 finalized 时响应不含分数
  - S-A-01 跨用户访问 → 403
  - S-A-04 无 JWT → 401
  - S-FN-01 finalized 后写操作 → 409
  - S-T-01 未答完 finalize → 400
  - S-T-03 重复创建会话幂等复用
  - 未提交当前题目时禁止推进状态机

集成测试使用独立 `test-e2e.db`，mock LLMClient，不依赖本地模型。

---

## 核心 API

| 方法 | 路径 | 角色 | 说明 |
|------|------|------|------|
| POST | `/api/auth/login` | 公开 | 用户名登录，返回 JWT |
| GET | `/api/student/sessions` | 学生 | 查看自己的答题会话列表 |
| GET | `/api/student/sessions/:id` | 学生 | 获取会话（未完成时不含分数/参考答案） |
| POST | `/api/student/sessions/:id/answers` | 学生 | 提交回答，返回定性 `{verdict, feedback}` |
| POST | `/api/student/sessions/:id/advance` | 学生 | 推进到下一题（后端状态机确认） |
| POST | `/api/student/sessions/:id/finalize` | 学生 | 提交全部，触发批量最终评分 |
| POST | `/api/teacher/sessions` | 教师 | 为学生创建会话（幂等） |
| GET | `/api/teacher/question-sets/:id/sessions` | 教师 | 查看题集下的会话进度 |
| GET | `/api/teacher/sessions/:id/results` | 教师 | 查看会话成绩 |
| GET | `/api/teacher/question-sets/:id/export` | 教师 | 导出 CSV |
| POST/PUT/DELETE | `/api/teacher/question-sets`、`/questions` | 教师 | 题集与题目 CRUD |

---

## 关键设计

- **逐题定性评价**：学生作答后只收到 `verdict`（correct / partial / needs_improvement）和文字反馈，**不含任何数字分数**，避免应试倾向。
- **最佳回答选取**：同一题可多次作答，取 verdict 等级最高者；等级相同取最后一次。
- **批量最终评分**：finalize 时把所有题目打包成**单次** LLM 调用，避免 N 次串行导致 HTTP 超时。
- **后端二次校验**：LLM 返回的分数被截断到 `[0, maxScore]`，未知题目、重复题目和漏题会被拒绝，总分超出设定值时按比例缩放。
- **LLM 降级**：逐题评价不可用时仍保存回答；最终评分不可用时返回可重试错误，不会把会话错误标记为已完成。
- **finalized 防写**：会话完成后所有写接口返回 409，确保成绩不可篡改。
- **成绩可恢复**：分项成绩以 JSON 随会话持久化，刷新页面或服务重启后仍能看到各题得分。
- **完整答题入口**：教师创建会话后可直接复制学生链接，学生登录首页可看到自己的会话列表。
