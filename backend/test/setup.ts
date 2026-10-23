/**
 * Jest 全局 setup —— 在任何测试模块加载之前设置环境变量。
 * 必须在 import 之前执行，否则 JwtModule.register 等会读取到未设置的 env。
 */
const path = require("path");

const BACKEND_ROOT = path.resolve(__dirname);
const TEST_DB_PATH = path.join(BACKEND_ROOT, "prisma", "test-e2e.db");

process.env.DATABASE_URL = `file:${TEST_DB_PATH}`;
process.env.JWT_SECRET = "test-secret";
process.env.JWT_EXPIRES_IN = "24h";
process.env.LLM_BASE_URL = "http://localhost:9999/v1";
process.env.LLM_MODEL = "mock-model";
