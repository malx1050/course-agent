/**
 * Jest 全局 setup —— 在任何测试模块加载之前设置环境变量。
 * 必须在 import 之前执行，否则 JwtModule.register 等会读取到未设置的 env。
 */
const path = require("path");
const fs = require("fs");

const BACKEND_ROOT = path.resolve(__dirname, "..");
const TEST_DB_PATH = path.join(BACKEND_ROOT, "prisma", "test-e2e.db");

// The sandboxed Windows Prisma engine cannot create a brand-new SQLite file,
// but it can initialize an existing empty file.
if (!fs.existsSync(TEST_DB_PATH)) fs.closeSync(fs.openSync(TEST_DB_PATH, "a"));

// Prisma resolves SQLite relative URLs from the prisma directory. Using a
// relative URL avoids Windows treating `file:C:\...` as a read-only URI.
process.env.DATABASE_URL = "file:./test-e2e.db";
process.env.JWT_SECRET = "test-secret";
process.env.JWT_EXPIRES_IN = "24h";
process.env.LLM_BASE_URL = "http://localhost:9999/v1";
process.env.LLM_MODEL = "mock-model";
