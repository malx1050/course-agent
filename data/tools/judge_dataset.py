#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""批量运行合成测试：对简单题的 C/C++ 提交给出 CE/WA/RE/TLE/MLE/AC 判定。

必须在 WSL/Linux 中运行（依赖 g++、/usr/bin/time、resource）。
产物：data/runtime/verdicts.json
"""

import argparse
import concurrent.futures
import datetime
import io
import json
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import judge_runner  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data"
CPP = {"GXX", "GCC", "CLANGXX", "MODERN_GCC"}


def _task(payload):
    result = judge_runner.judge_code(
        payload["code"],
        payload["cases"],
        time_limit_ms=payload["time_limit_ms"],
        memory_limit_kb=payload["memory_limit_kb"],
        compiler=payload["compiler"],
        std=payload["std"],
        stop_on_failure=payload["stop_on_failure"],
    )
    result["submissionId"] = payload["submissionId"]
    result["accepted"] = payload["accepted"]
    result["compilerField"] = payload["compilerField"]
    return result


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--time-ms", type=int, default=2000)
    ap.add_argument("--memory-kb", type=int, default=262144)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--stop-on-failure", action="store_true", default=True)
    args = ap.parse_args()

    manifest = json.load(io.open(DATA / "tests" / "manifest.json", encoding="utf-8"))
    submissions = [json.loads(l) for l in io.open(DATA / "annotation" / "submissions.jsonl", encoding="utf-8") if l.strip()]
    wanted = {(e["contest"], e["problemLabel"]): e for e in manifest["problems"]}

    problems_out = {}
    flat = []
    started = time.time()
    for entry in manifest["problems"]:
        tests = json.load(io.open(DATA / "tests" / entry["file"], encoding="utf-8"))
        cases = tests["cases"]
        key = entry["problemKey"]
        rows = [s for s in submissions if s["contest"] == entry["contest"] and s["problemLabel"] == entry["problemLabel"] and s["compiler"] in CPP]
        print(f"[{key}] submissions={len(rows)} tests={len(cases)}", flush=True)
        payloads = [{
            "submissionId": s["submissionId"], "accepted": bool(s.get("accepted")), "code": s["code"],
            "compilerField": s.get("compiler"), "cases": cases,
            "time_limit_ms": args.time_ms, "memory_limit_kb": args.memory_kb,
            "compiler": "g++", "std": "gnu++17", "stop_on_failure": args.stop_on_failure,
        } for s in rows]
        results = []
        with concurrent.futures.ProcessPoolExecutor(max_workers=args.workers) as pool:
            for i, r in enumerate(pool.map(_task, payloads), 1):
                results.append(r)
                if i % 20 == 0 or i == len(payloads):
                    print(f"  {i}/{len(payloads)}", flush=True)

        counts = {}
        for r in results:
            counts[r["verdict"]] = counts.get(r["verdict"], 0) + 1
        accepted_rows = [r for r in results if r["accepted"]]
        rejected_rows = [r for r in results if not r["accepted"]]
        mismatches = [r for r in results if (r["verdict"] == "AC") != r["accepted"]]
        summary = {
            "runtimeVerdicts": counts,
            "acceptedTotal": len(accepted_rows),
            "acceptedJudgeAC": sum(1 for r in accepted_rows if r["verdict"] == "AC"),
            "rejectedTotal": len(rejected_rows),
            "rejectedJudgeAC": sum(1 for r in rejected_rows if r["verdict"] == "AC"),
            "mismatchCount": len(mismatches),
        }
        problems_out[key] = {
            "contest": entry["contest"], "problemLabel": entry["problemLabel"],
            "testsFile": f"data/tests/{entry['file']}", "caseCount": len(cases),
            "source": entry["source"],
            "results": results, "summary": summary,
        }
        for r in results:
            flat.append({
                "submissionId": r["submissionId"], "problemKey": key,
                "accepted": r["accepted"], "verdict": r["verdict"],
                "passedTests": r["passedTests"], "totalTests": r["totalTests"],
                "testsRun": r["testsRun"],
                "firstFailure": r["firstFailure"],
            })
        print(f"[{key}] summary: {json.dumps(summary, ensure_ascii=False)}", flush=True)
        if mismatches:
            print(f"[{key}] mismatches: {[m['submissionId'] for m in mismatches][:10]}", flush=True)

    out = {
        "schemaVersion": "1.0",
        "source": "synthetic-tests-v1",
        "generatedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "elapsedSeconds": round(time.time() - started, 1),
        "limits": {"timeLimitMs": args.time_ms, "memoryLimitKb": args.memory_kb, "compiler": "g++", "std": "gnu++17"},
        "problems": problems_out,
        "summary": {
            "problemCount": len(problems_out),
            "submissions": len(flat),
            "verdictCounts": {
                v: sum(1 for x in flat if x["verdict"] == v) for v in ["AC", "CE", "WA", "RE", "TLE", "MLE"]
            },
        },
    }
    out_dir = DATA / "runtime"
    out_dir.mkdir(parents=True, exist_ok=True)
    with io.open(out_dir / "verdicts.json", "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    with io.open(out_dir / "verdicts.jsonl", "w", encoding="utf-8") as f:
        for x in flat:
            f.write(json.dumps(x, ensure_ascii=False) + "\n")
    print("total summary:", json.dumps(out["summary"], ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
