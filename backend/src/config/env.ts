import * as fs from "fs";
import * as path from "path";

/**
 * Load the local .env file without adding a runtime dependency.
 *
 * Prisma CLI loads .env by itself, but the Nest process does not. Keeping the
 * loader here means JWT and LLM configuration are identical in `npm run dev`
 * and in the Prisma commands used during setup. Existing environment values
 * (for example values injected by Docker or Jest) always win.
 */
function loadEnvFile(filePath: string) {
  if (!fs.existsSync(filePath)) return;

  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const match = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;

    const [, key, rawValue] = match;
    const value = rawValue.trim().replace(/^(["'])(.*)\1$/, "$2");
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

for (const candidate of [
  path.resolve(process.cwd(), ".env"),
  path.resolve(__dirname, "../../.env"),
  path.resolve(__dirname, "../../../.env"),
]) {
  loadEnvFile(candidate);
}
