import * as fs from "fs";
import * as path from "path";

/** 从当前文件向上查找含 data/annotation/submissions.jsonl 的项目根目录。 */
export function findRepoRoot(): string {
  let dir = __dirname;
  for (let i = 0; i < 10; i += 1) {
    if (fs.existsSync(path.join(dir, "data", "annotation", "submissions.jsonl"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const candidates = [process.cwd(), path.resolve(process.cwd(), "..")];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, "data", "annotation", "submissions.jsonl"))) return c;
  }
  throw new Error("找不到项目根目录");
}
