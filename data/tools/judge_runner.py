#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""运行沙箱：编译并运行一份 C++ 代码，对照测试用例给出 CE/WA/RE/TLE/MLE/AC。

必须在 Linux（或 WSL）中运行：依赖 /usr/bin/time、resource、g++。
用法：
  python3 judge_runner.py --code main.cpp --tests lu-7-3.json [--time-ms 2000] [--memory-kb 262144]
输出：stdout 一行 JSON。
"""

import argparse
import json
import os
import resource
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path


def normalize_output(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    lines = [line.rstrip() for line in text.split("\n")]
    while lines and lines[-1] == "":
        lines.pop()
    return "\n".join(lines)


def _make_limits(time_limit_ms: int, memory_limit_kb: int, fsize_bytes: int):
    def apply():
        try:
            resource.setrlimit(resource.RLIMIT_AS, (memory_limit_kb * 1024, memory_limit_kb * 1024))
            resource.setrlimit(resource.RLIMIT_FSIZE, (fsize_bytes, fsize_bytes))
            cpu = max(1, (time_limit_ms + 999) // 1000 + 1)
            resource.setrlimit(resource.RLIMIT_CPU, (cpu, cpu + 1))
            resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        except Exception:
            pass
    return apply


def _parse_time_file(path: str):
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            lines = [l.strip() for l in f if l.strip()]
        if not lines:
            return None, None
        parts = lines[-1].split()
        elapsed = float(parts[0]) if parts else None
        memory_kb = int(float(parts[1])) if len(parts) > 1 else None
        return elapsed, memory_kb
    except Exception:
        return None, None


def run_one(exe: str, input_text: str, time_limit_ms: int, memory_limit_kb: int, workdir: str):
    """运行单个用例，返回 dict（verdict/runtimeMs/memoryKb/exitCode/stdout/stderr）。"""
    in_path = os.path.join(workdir, "stdin.txt")
    out_path = os.path.join(workdir, "stdout.txt")
    err_path = os.path.join(workdir, "stderr.txt")
    time_path = os.path.join(workdir, "time.txt")
    with open(in_path, "w", encoding="utf-8") as f:
        f.write(input_text)
    for p in (out_path, err_path, time_path):
        try:
            os.unlink(p)
        except FileNotFoundError:
            pass

    # 真正判定用“测量到的最大 RSS > 限制”标记 MLE；RLIMIT_AS 只做防爆保护，
    # 给足余量，避免把 256MB 申请在 64MB 限制下直接变成无法区分的 RE。
    enforce_memory_kb = min(max(memory_limit_kb * 5, 512 * 1024), 2 * 1024 * 1024)
    cmd = ["/usr/bin/time", "-f", "%e %M", "-o", time_path, exe]
    started = time.perf_counter()
    timed_out = False
    with open(in_path, "rb") as fin, open(out_path, "wb") as fout, open(err_path, "wb") as ferr:
        proc = subprocess.Popen(
            cmd,
            stdin=fin,
            stdout=fout,
            stderr=ferr,
            cwd=workdir,
            preexec_fn=_make_limits(time_limit_ms, enforce_memory_kb, 4 * 1024 * 1024),
            start_new_session=True,
        )
        try:
            proc.wait(timeout=time_limit_ms / 1000.0)
        except subprocess.TimeoutExpired:
            timed_out = True
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            try:
                proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                pass
    wall_ms = (time.perf_counter() - started) * 1000.0
    exit_code = proc.returncode

    try:
        with open(out_path, "rb") as f:
            stdout = f.read(1024 * 1024).decode("utf-8", errors="replace")
    except FileNotFoundError:
        stdout = ""
    try:
        with open(err_path, "rb") as f:
            stderr = f.read(65536).decode("utf-8", errors="replace")
    except FileNotFoundError:
        stderr = ""
    elapsed, memory_kb = _parse_time_file(time_path)
    # time(1) 的 %e 只有 0.01s 精度，短程序的证据用时改用 Python 墙钟
    runtime_ms = int(round(wall_ms))
    return {
        "timedOut": timed_out,
        "exitCode": exit_code,
        "runtimeMs": runtime_ms,
        "memoryKb": memory_kb,
        "stdout": stdout,
        "stderr": stderr,
    }


def judge_code(
    code: str,
    cases,
    time_limit_ms: int = 2000,
    memory_limit_kb: int = 262144,
    compiler: str = "g++",
    std: str = "gnu++17",
    compile_timeout_s: int = 30,
    stop_on_failure: bool = True,
):
    """编译并跑测试。返回结果 dict。"""
    total = len(cases)
    with tempfile.TemporaryDirectory(prefix="ca-judge-") as td:
        src_path = os.path.join(td, "main.cpp")
        exe_path = os.path.join(td, "main")
        with open(src_path, "w", encoding="utf-8") as f:
            f.write(code)

        compile_started = time.perf_counter()
        try:
            comp = subprocess.run(
                [compiler, f"-std={std}", "-O2", "-pipe", "-w", "-o", exe_path, src_path],
                cwd=td,
                capture_output=True,
                text=True,
                timeout=compile_timeout_s,
            )
            compile_ms = int(round((time.perf_counter() - compile_started) * 1000))
            if comp.returncode != 0:
                return {
                    "verdict": "CE",
                    "compile": {
                        "ok": False,
                        "message": (comp.stderr or comp.stdout or "").strip()[:4000],
                        "timeMs": compile_ms,
                    },
                    "passedTests": 0,
                    "totalTests": total,
                    "testsRun": 0,
                    "firstFailure": None,
                    "tests": [],
                }
        except subprocess.TimeoutExpired:
            return {
                "verdict": "CE",
                "compile": {"ok": False, "message": "编译超时", "timeMs": compile_timeout_s * 1000},
                "passedTests": 0,
                "totalTests": total,
                "testsRun": 0,
                "firstFailure": None,
                "tests": [],
            }

        results = []
        passed = 0
        first_failure = None
        overall = "AC"
        for case in cases:
            r = run_one(exe_path, case.get("input", ""), time_limit_ms, memory_limit_kb, td)
            expected = normalize_output(case.get("expectedOutput", ""))
            actual = normalize_output(r["stdout"])
            verdict = "AC"
            if r["timedOut"]:
                verdict = "TLE"
            elif r["memoryKb"] is not None and r["memoryKb"] > memory_limit_kb:
                verdict = "MLE"
            elif r["exitCode"] != 0:
                if "bad_alloc" in r["stderr"] or "std::bad_alloc" in r["stderr"] or "Out of memory" in r["stderr"]:
                    verdict = "MLE"
                else:
                    verdict = "RE"
            elif actual != expected:
                verdict = "WA"
            results.append({
                "id": case.get("id"),
                "verdict": verdict,
                "runtimeMs": r["runtimeMs"],
                "memoryKb": r["memoryKb"],
                "exitCode": r["exitCode"],
            })
            if verdict == "AC":
                passed += 1
            else:
                if overall == "AC":
                    overall = verdict
                if first_failure is None:
                    first_failure = {
                        "testId": case.get("id"),
                        "input": (case.get("input", "")[:2000]),
                        "expectedOutput": (case.get("expectedOutput", "")[:2000]),
                        "actualOutput": (r["stdout"][:2000]),
                        "stderr": r["stderr"][:1000],
                        "exitCode": r["exitCode"],
                        "runtimeMs": r["runtimeMs"],
                        "memoryKb": r["memoryKb"],
                        "verdict": verdict,
                    }
                if stop_on_failure:
                    break

        return {
            "verdict": overall,
            "compile": {"ok": True, "message": "", "timeMs": compile_ms},
            "passedTests": passed,
            "totalTests": total,
            "testsRun": len(results),
            "firstFailure": first_failure,
            "tests": results,
            "maxRuntimeMs": max([x["runtimeMs"] for x in results], default=0),
            "maxMemoryKb": max([x["memoryKb"] or 0 for x in results], default=0),
        }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--code", required=True)
    parser.add_argument("--tests", required=True)
    parser.add_argument("--time-ms", type=int, default=2000)
    parser.add_argument("--memory-kb", type=int, default=262144)
    parser.add_argument("--compiler", default="g++")
    parser.add_argument("--std", default="gnu++17")
    parser.add_argument("--no-stop-on-failure", action="store_true")
    args = parser.parse_args()
    with open(args.code, encoding="utf-8") as f:
        code = f.read()
    with open(args.tests, encoding="utf-8") as f:
        tests = json.load(f)
    result = judge_code(
        code,
        tests.get("cases", []),
        time_limit_ms=args.time_ms,
        memory_limit_kb=args.memory_kb,
        compiler=args.compiler,
        std=args.std,
        stop_on_failure=not args.no_stop_on_failure,
    )
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
