# -*- coding: utf-8 -*-
"""评估 M4 规则检测器与人工标注的一致性（校准集）。"""

import io
import json
import os
from collections import Counter

BASE = os.path.abspath("course-agent/data")
CPP = {"GXX", "GCC", "CLANGXX", "MODERN_GCC"}
TYPES = ["syntax", "boundary", "loop_control", "variable_use", "approach_deviation", "structural_redundancy"]


def load_jsonl(p):
    with io.open(p, encoding="utf-8") as f:
        return [json.loads(l) for l in f if l.strip()]


def overlap(a, b):
    inter = min(a["endLine"], b["endLine"]) - max(a["startLine"], b["startLine"]) + 1
    if inter <= 0:
        return 0.0
    la = a["endLine"] - a["startLine"] + 1
    lb = b["endLine"] - b["startLine"] + 1
    m = min(la, lb)
    return inter / m if m > 0 else 0.0


def match_defects(pred, gold, ratio=0.5):
    pairs = []
    for i, p in enumerate(pred):
        for j, g in enumerate(gold):
            r = overlap(p, g)
            if r >= ratio:
                pairs.append((r, i, j))
    pairs.sort(reverse=True)
    used_p, used_g = set(), set()
    tp = 0
    for r, i, j in pairs:
        if i in used_p or j in used_g:
            continue
        used_p.add(i)
        used_g.add(j)
        tp += 1
    return tp, len(pred) - tp, len(gold) - tp


def prf(tp, fp, fn):
    p = tp / (tp + fp) if tp + fp else 0.0
    r = tp / (tp + fn) if tp + fn else 0.0
    f = 2 * p * r / (p + r) if p + r else 0.0
    return p, r, f


def main():
    det = json.load(io.open(os.path.join(BASE, "engine", "m4-defects.json"), encoding="utf-8"))
    labels = {x["submissionId"]: x for x in load_jsonl(os.path.join(BASE, "annotation", "labels-final.jsonl"))}
    subs = {x["submissionId"]: x for x in load_jsonl(os.path.join(BASE, "annotation", "submissions.jsonl"))}
    records = det["records"]
    cal = [r for r in records if r["split"] == "calibration" and r["compiler"] in CPP]

    out = []
    out.append("# M4 规则检测评估（校准集）\n")
    out.append(f"- 校准集 C/C++ 提交：{len(cal)}")
    out.append(f"- 规则检测输出中（校准集）缺陷数：{sum(len(r['defects']) for r in cal)}")
    out.append("")

    # 缺陷级
    out.append("## 缺陷级匹配（同类型 + 行区间重叠 ≥ 50%）\n")
    out.append("| 类型 | 预测 | 标注 | TP | FP | FN | P | R | F1 |\n|---|---:|---:|---:|---:|---:|---:|---:|---:|")
    res = {}
    for t in TYPES:
        tp = fp = fn = 0
        npred = ngold = 0
        for r in cal:
            pred = [d for d in r["defects"] if d["type"] == t]
            gold = [d for d in labels[r["submissionId"]]["defects"] if d["type"] == t]
            npred += len(pred)
            ngold += len(gold)
            a, b, c = match_defects(pred, gold)
            tp += a
            fp += b
            fn += c
        p, rec, f1 = prf(tp, fp, fn)
        res[t] = {"pred": npred, "gold": ngold, "tp": tp, "fp": fp, "fn": fn, "p": p, "r": rec, "f1": f1}
        out.append(f"| {t} | {npred} | {ngold} | {tp} | {fp} | {fn} | {p:.3f} | {rec:.3f} | {f1:.3f} |")
    out.append("")

    # 提交级 presence
    out.append("## 提交级存在性（是否至少有一条该类型缺陷）\n")
    out.append("| 类型 | 预测有 | 标注有 | TP | FP | FN | P | R | F1 |\n|---|---:|---:|---:|---:|---:|---:|---:|---:|")
    for t in TYPES:
        tp = fp = fn = 0
        npred = ngold = 0
        for r in cal:
            p_any = any(d["type"] == t for d in r["defects"])
            g_any = any(d["type"] == t for d in labels[r["submissionId"]]["defects"])
            npred += p_any
            ngold += g_any
            tp += p_any and g_any
            fp += p_any and not g_any
            fn += (not p_any) and g_any
        p, rec, f1 = prf(tp, fp, fn)
        out.append(f"| {t} | {npred} | {ngold} | {tp} | {fp} | {fn} | {p:.3f} | {rec:.3f} | {f1:.3f} |")
    out.append("")

    # 规则命中计数
    rule_counts = Counter(d["rule"] for r in cal for d in r["defects"])
    out.append("## 规则命中（校准集）\n")
    for k, v in rule_counts.most_common():
        out.append(f"- {k}: {v}")

    report = "\n".join(out)
    with io.open(os.path.join(BASE, "engine", "m4-eval.md"), "w", encoding="utf-8") as f:
        f.write(report + "\n")
    with io.open(os.path.join(BASE, "engine", "m4-eval.json"), "w", encoding="utf-8") as f:
        json.dump({"calibration": {"n": len(cal), "types": res, "rules": dict(rule_counts)}}, f, ensure_ascii=False, indent=2)
    print(report)


if __name__ == "__main__":
    main()
