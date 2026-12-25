# -*- coding: utf-8 -*-
"""逐文件分类判定：把 450 份提交映射为明确的「判题状态 + 缺陷大类」。

输出：
- reports/file-classification.csv   逐份提交的分类清单（可用 Excel 打开）
- reports/file-classification.json  规则、统计、逐份结果
- reports/classification.md         规则与统计说明

判定优先级（主类）：A 语法/编译 → B 关键语句缺失 → C 语义/行为漏洞 → D 思路/算法偏差 → E 结构/冗余 → N 无标注缺陷。
"""

from __future__ import annotations

import collections
import csv
import datetime
import io
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
OUT = ROOT / "reports"
CPP = {"GXX", "GCC", "CLANGXX", "MODERN_GCC"}

CLASS_LABELS = {
    "A": "A 语法/编译",
    "B": "B 关键语句缺失",
    "C": "C 语义/行为漏洞",
    "D": "D 思路/算法偏差",
    "E": "E 结构/冗余",
    "N": "N 无标注缺陷",
}
CLASS_ORDER = ["A", "B", "C", "D", "E", "N"]
DEFECT_TO_CLASS = {
    "syntax": "A",
    "missing_statement": "B",
    "boundary": "C",
    "loop_control": "C",
    "variable_use": "C",
    "approach_deviation": "D",
    "structural_redundancy": "E",
}
TYPE_LABELS = {
    "syntax": "语法/编译",
    "boundary": "边界处理",
    "loop_control": "循环控制",
    "variable_use": "变量使用",
    "approach_deviation": "思路偏差",
    "structural_redundancy": "结构冗余",
    "missing_statement": "语句缺失",
}
RULES = [
    "主类按严重程度取最高优先级：A（语法/编译）> B（关键语句缺失）> C（语义/行为漏洞）> D（思路/算法偏差）> E（结构/冗余）> N（无缺陷标注）。",
    "A：任意 defect.type=syntax，或运行判定 CE。",
    "B：任意 defect.type=missing_statement（当前 450 份人工标注中该类为 0；引擎可在有测试且运行失败时给出候选，不混入本清单的主类统计）。",
    "C：任意 defect.type ∈ {boundary, loop_control, variable_use}。",
    "D：任意 defect.type=approach_deviation。",
    "E：任意 defect.type=structural_redundancy，且没有更高优先级类别。",
    "N：人工标注中没有任何缺陷（不等同于 accepted；accepted 是判题结果，单独列出）。",
    "判题状态与缺陷大类是两个独立维度：前者回答“是否通过”，后者回答“代码哪里有问题”。",
]


def load_json(path: Path):
    with io.open(path, encoding="utf-8") as f:
        return json.load(f)


def load_jsonl(path: Path):
    with io.open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def main() -> None:
    subs = load_jsonl(DATA / "annotation" / "submissions.jsonl")
    labels = {x["submissionId"]: x for x in load_jsonl(DATA / "annotation" / "labels-final.jsonl")}
    runtime = load_json(DATA / "runtime" / "verdicts.json")
    compile_results = load_json(DATA / "engine" / "compile-results.json")["records"]

    runtime_by_id = {}
    for key, item in runtime["problems"].items():
        for r in item["results"]:
            runtime_by_id[r["submissionId"]] = (key, r)

    rows = []
    primary_counts = collections.Counter()
    accepted_primary = collections.Counter()
    rejected_primary = collections.Counter()
    runtime_primary = collections.Counter()
    primary_by_verdict = collections.Counter()
    class_counts = collections.Counter()

    for s in subs:
        sid = s["submissionId"]
        lab = labels.get(sid, {})
        defects = lab.get("defects", [])
        types = sorted({d["type"] for d in defects})
        classes = sorted({DEFECT_TO_CLASS[t] for t in types if t in DEFECT_TO_CLASS}, key=CLASS_ORDER.index)
        primary = classes[0] if classes else "N"
        secondary = [c for c in classes if c != primary]
        for c in classes:
            class_counts[c] += 1
        primary_counts[primary] += 1
        (accepted_primary if s.get("accepted") else rejected_primary)[primary] += 1

        rt = runtime_by_id.get(sid)
        if rt:
            verdict = rt[1]["verdict"]
            tests_passed = rt[1]["passedTests"]
            tests_total = rt[1]["totalTests"]
            runtime_primary[(primary, verdict)] += 1
            primary_by_verdict[(verdict, primary)] += 1
        else:
            verdict = "未运行"
            tests_passed = ""
            tests_total = ""

        comp = compile_results.get(sid)
        compile_ok = "" if not comp else ("是" if comp.get("ok") else "否")

        rows.append({
            "submissionId": sid,
            "contest": s["contest"],
            "problemLabel": s["problemLabel"],
            "compiler": s["compiler"],
            "accepted": "是" if s.get("accepted") else "否",
            "runtimeVerdict": verdict,
            "testsPassed": tests_passed,
            "testsTotal": tests_total,
            "compileOk": compile_ok,
            "primaryClass": primary,
            "primaryLabel": CLASS_LABELS[primary],
            "secondaryClasses": ",".join(secondary),
            "allClasses": ",".join(classes) if classes else "",
            "defectTypes": ",".join(types),
            "defectCount": len(defects),
            "confidence": lab.get("confidence", ""),
            "labelConflict": "是" if (rt and ((rt[1]["verdict"] == "AC") != bool(s.get("accepted")))) else "",
        })

    rows.sort(key=lambda r: (r["contest"], r["problemLabel"], r["primaryClass"], r["submissionId"]))

    csv_path = OUT / "file-classification.csv"
    with io.open(csv_path, "w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)

    counts = {
        "total": len(rows),
        "primaryClassCounts": {c: primary_counts.get(c, 0) for c in CLASS_ORDER},
        "primaryClassShare": {c: round(primary_counts.get(c, 0) / len(rows) * 100, 1) for c in CLASS_ORDER},
        "acceptedPrimaryCounts": {c: accepted_primary.get(c, 0) for c in CLASS_ORDER},
        "rejectedPrimaryCounts": {c: rejected_primary.get(c, 0) for c in CLASS_ORDER},
        "runtimePrimaryCounts": {f"{c}|{v}": n for (c, v), n in sorted(runtime_primary.items())},
        "labelClassCounts": {c: class_counts.get(c, 0) for c in CLASS_ORDER},
        "annotatedMissingStatement": 0,
        "runtimeJudged": len(runtime_by_id),
        "note": "B 类在人工标注中为 0：当前 450 份 labels-final 没有 missing_statement；引擎可在有测试且运行失败时给出候选，但不在本次人工分类统计中。",
    }

    out = {
        "schemaVersion": "1.0",
        "generatedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "rules": RULES,
        "classLabels": CLASS_LABELS,
        "counts": counts,
        "rows": rows,
    }
    with io.open(OUT / "file-classification.json", "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)

    # Markdown 摘要
    lines = []
    lines.append("# 逐文件分类判定说明\n")
    lines.append(f"生成时间：{out['generatedAt']}；共 {len(rows)} 份提交。\n")
    lines.append("## 判定规则\n")
    for i, rule in enumerate(RULES, 1):
        lines.append(f"{i}. {rule}")
    lines.append("\n## 主类分布（全量 450 份）\n")
    lines.append("| 主类 | 份数 | 占比 | accepted | 未通过 | 有运行判定 | 人工标注含该类 |\n|---|---:|---:|---:|---:|---:|---:|")
    runtime_any = collections.Counter()
    for r in rows:
        if r["runtimeVerdict"] != "未运行":
            runtime_any[r["primaryClass"]] += 1
    for c in CLASS_ORDER:
        lines.append(
            f"| {CLASS_LABELS[c]} | {primary_counts.get(c, 0)} | {counts['primaryClassShare'][c]}% | "
            f"{accepted_primary.get(c, 0)} | {rejected_primary.get(c, 0)} | {runtime_any.get(c, 0)} | {class_counts.get(c, 0)} |"
        )
    lines.append("\n## 判题状态 × 主类（仅 194 份有运行判定）\n")
    lines.append("| 运行判定 | A | B | C | D | E | N |\n|---|---:|---:|---:|---:|---:|---:|")
    for verdict in ["AC", "CE", "WA", "RE", "TLE", "MLE"]:
        lines.append(
            f"| {verdict} | " + " | ".join(str(primary_by_verdict.get((verdict, c), 0)) for c in CLASS_ORDER) + " |"
        )
    lines.append("\n## 说明\n")
    lines.append("- 逐份结果见 `file-classification.csv`；JSON 版含完整字段，可用于后续脚本。")
    lines.append("- `accepted`（判题通过）与主类是两个独立维度：accepted 的提交仍可能是 E/C；主类为 N 的提交也可能运行 WA（标签噪声，4 条）。")
    lines.append("- B 类为 0 是标注口径问题，不是“没有缺失语句”；需要补标注后再纳入统计。")
    lines.append("- 引擎给出的 missing_statement 是运行时候选，当前未回写 labels-final，因此不计入上表。")
    with io.open(OUT / "classification.md", "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")

    print("rows:", len(rows))
    print("primary:", json.dumps(counts["primaryClassCounts"], ensure_ascii=False))
    print("runtime x primary:", json.dumps({f"{c}|{v}": n for (c, v), n in sorted(runtime_primary.items())}, ensure_ascii=False))
    print("saved:", csv_path)


if __name__ == "__main__":
    main()
