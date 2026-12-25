import { spawn } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { findRepoRoot } from "./repo-root";

export interface JudgeTestMeta {
  problemKey: string;
  contest: string;
  problemLabel: string;
  file: string;
  source: string;
  caseCount: number;
  note?: string;
}

export interface JudgeCompileInfo {
  ok: boolean;
  message: string;
  timeMs?: number;
}

export interface JudgeFirstFailure {
  testId: string;
  input: string;
  expectedOutput: string;
  actualOutput: string;
  stderr: string;
  exitCode: number | null;
  runtimeMs: number | null;
  memoryKb: number | null;
  verdict: string;
}

export interface JudgeTestResult {
  id: string;
  verdict: string;
  runtimeMs: number | null;
  memoryKb: number | null;
  exitCode: number | null;
}

export interface JudgeRuntimeResult {
  verdict: string;
  compile: JudgeCompileInfo;
  passedTests: number;
  totalTests: number;
  testsRun: number;
  firstFailure: JudgeFirstFailure | null;
  tests: JudgeTestResult[];
  maxRuntimeMs?: number;
  maxMemoryKb?: number;
}

export interface JudgeOutcome {
  available: boolean;
  reason?: string;
  source?: string;
  problemKey?: string;
  result?: JudgeRuntimeResult;
}

export interface JudgeOptions {
  timeLimitMs?: number;
  memoryLimitKb?: number;
  stopOnFailure?: boolean;
  timeoutMs?: number;
}

const manifestCache = new Map<string, JudgeTestMeta[]>();

function readManifest(root: string): JudgeTestMeta[] {
  const manifestPath = path.join(root, "data", "tests", "manifest.json");
  if (!fs.existsSync(manifestPath)) return [];
  const stat = fs.statSync(manifestPath);
  const cacheKey = `${manifestPath}:${stat.mtimeMs}`;
  const cached = manifestCache.get(cacheKey);
  if (cached) return cached;
  try {
    const data = JSON.parse(fs.readFileSync(manifestPath, "utf-8")) as { problems?: JudgeTestMeta[] };
    const list = data.problems ?? [];
    manifestCache.clear();
    manifestCache.set(cacheKey, list);
    return list;
  } catch {
    return [];
  }
}

export function getJudgeTestMeta(problemKey: string): JudgeTestMeta | null {
  const root = findRepoRoot();
  return readManifest(root).find((m) => m.problemKey === problemKey) ?? null;
}

/** Windows 路径 → WSL 的 /mnt/<drive>/... 形式。 */
export function toWslPath(p: string): string {
  const normalized = p.replace(/\\/g, "/");
  const match = /^([A-Za-z]):\/(.*)$/.exec(normalized);
  if (match) return `/mnt/${match[1].toLowerCase()}/${match[2]}`;
  return normalized;
}

function parseJudgeOutput(stdout: string, stderr: string): JudgeRuntimeResult | null {
  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (!line.startsWith("{")) continue;
    try {
      return JSON.parse(line) as JudgeRuntimeResult;
    } catch {
      // 继续尝试上一行
    }
  }
  return null;
}

/**
 * 调用运行沙箱（Windows 下经 WSL，Linux 下直接 python3）。
 * 没有测试数据的题目返回 available=false；不抛异常，调用方决定是否降级。
 */
export function judgeCode(problemKey: string, code: string, options: JudgeOptions = {}): Promise<JudgeOutcome> {
  return new Promise((resolve) => {
    const meta = getJudgeTestMeta(problemKey);
    if (!meta) {
      resolve({ available: false, reason: "no-tests", problemKey });
      return;
    }
    const root = findRepoRoot();
    const testsPath = path.join(root, "data", "tests", meta.file);
    const runnerPath = path.join(root, "data", "tools", "judge_runner.py");
    if (!fs.existsSync(testsPath) || !fs.existsSync(runnerPath)) {
      resolve({ available: false, reason: "test-files-missing", problemKey });
      return;
    }
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ca-judge-"));
    const codePath = path.join(tmpDir, "main.cpp");
    fs.writeFileSync(codePath, code, "utf-8");

    const timeLimitMs = options.timeLimitMs ?? 2000;
    const memoryLimitKb = options.memoryLimitKb ?? 262144;
    const stopOnFailure = options.stopOnFailure ?? false;
    const timeoutMs = options.timeoutMs ?? 240000;
    const isWindows = process.platform === "win32";
    const distro = process.env.JUDGE_WSL_DISTRO || "Ubuntu-26.04";

    const pyArgs = [
      isWindows ? toWslPath(runnerPath) : runnerPath,
      "--code",
      isWindows ? toWslPath(codePath) : codePath,
      "--tests",
      isWindows ? toWslPath(testsPath) : testsPath,
      "--time-ms",
      String(timeLimitMs),
      "--memory-kb",
      String(memoryLimitKb),
    ];
    if (!stopOnFailure) pyArgs.push("--no-stop-on-failure");
    const command = isWindows ? "wsl.exe" : "python3";
    const cmdArgs = isWindows ? ["-d", distro, "--", "python3", ...pyArgs] : pyArgs;

    let stdout = "";
    let stderr = "";
    let finished = false;
    const child = spawn(command, cmdArgs, { windowsHide: true });
    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      try {
        child.kill();
      } catch {
        // ignore
      }
      resolve({ available: false, reason: "judge-timeout", problemKey });
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf-8");
      if (stdout.length > 4 * 1024 * 1024) stdout = stdout.slice(-1024 * 1024);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf-8");
      if (stderr.length > 1024 * 1024) stderr = stderr.slice(-256 * 1024);
    });
    child.on("error", (error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
      resolve({ available: false, reason: `judge-spawn-error: ${error.message}`, problemKey });
    });
    child.on("close", (exitCode) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      const result = parseJudgeOutput(stdout, stderr);
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
      if (!result) {
        resolve({
          available: false,
          reason: `judge-failed(exit=${exitCode}): ${stderr.slice(0, 400)}`,
          problemKey,
        });
        return;
      }
      resolve({ available: true, source: meta.source, problemKey, result });
    });
  });
}
