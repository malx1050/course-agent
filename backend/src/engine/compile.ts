import { execFile } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

export interface CompileResult {
  ok: boolean;
  exitCode: number | null;
  firstErrorLine: number | null;
  message: string;
  timedOut: boolean;
  compiler: string;
}

const ERROR_RE = /^(.+?):(\d+):(?:\d+:)?\s*(fatal error|error):\s*(.*)$/m;

let tmpDir: string | null = null;

function ensureTmpDir(): string {
  if (!tmpDir) tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "course-agent-compile-"));
  return tmpDir;
}

interface RunOutcome {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  spawnError?: string;
}

function runCompiler(command: string, args: string[], timeoutMs: number): Promise<RunOutcome> {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { timeout: timeoutMs, maxBuffer: 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        const anyError = error as (Error & { code?: number | string; killed?: boolean }) | null;
        let code: number | null = 0;
        let timedOut = false;
        let spawnError: string | undefined;
        if (anyError) {
          if (typeof anyError.code === "number") code = anyError.code;
          else {
            code = null;
            spawnError = anyError.message;
          }
          if (anyError.killed) timedOut = true;
        }
        resolve({ code, stdout: String(stdout ?? ""), stderr: String(stderr ?? ""), timedOut, spawnError });
      },
    );
  });
}

/** 用本机 g++/gcc 做 -fsyntax-only 检查（不链接、不运行）。失败时依次尝试更高 C++ 标准。 */
export async function compileCheck(
  code: string,
  options: { compiler: string; timeoutMs?: number },
): Promise<CompileResult> {
  const isC = options.compiler === "GCC";
  const attempts: Array<{ command: string; std: string; ext: string }> = isC
    ? [
        { command: "gcc", std: "gnu11", ext: ".c" },
        { command: "gcc", std: "gnu17", ext: ".c" },
        { command: "g++", std: "gnu++17", ext: ".cpp" },
        { command: "g++", std: "gnu++20", ext: ".cpp" },
      ]
    : [
        { command: "g++", std: "gnu++17", ext: ".cpp" },
        { command: "g++", std: "gnu++20", ext: ".cpp" },
        { command: "g++", std: "gnu++23", ext: ".cpp" },
      ];
  const dir = ensureTmpDir();
  let lastResult: CompileResult | null = null;
  for (const attempt of attempts) {
    const file = path.join(dir, `sub-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${attempt.ext}`);
    fs.writeFileSync(file, code, "utf-8");
    try {
      const outcome = await runCompiler(
        attempt.command,
        [`-std=${attempt.std}`, "-fsyntax-only", "-w", file],
        options.timeoutMs ?? 15000,
      );
      const output = `${outcome.stderr}\n${outcome.stdout}`;
      const match = ERROR_RE.exec(output);
      const message = match ? match[4].trim().slice(0, 200) : "";
      const firstErrorLine = match ? Number(match[2]) : null;
      const result: CompileResult = {
        ok: outcome.code === 0,
        exitCode: outcome.code,
        firstErrorLine,
        message: outcome.timedOut ? "编译超时" : outcome.spawnError ?? message,
        timedOut: outcome.timedOut,
        compiler: `${attempt.command} -std=${attempt.std}`,
      };
      lastResult = result;
      if (result.ok) return result;
    } finally {
      try {
        fs.unlinkSync(file);
      } catch {
        // ignore
      }
    }
  }
  return lastResult as CompileResult;
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const runner = async (): Promise<void> => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  };
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runner());
  await Promise.all(workers);
  return results;
}
