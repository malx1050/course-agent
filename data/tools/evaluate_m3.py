# -*- coding: utf-8 -*-
"""评估 M3 相似度与 approach_deviation 标注的一致性（只在校准集上调阈值/报指标）。"""

import io
import json
import os
from collections import Counter

BASE = os.path.abspath("course-agent/data")
CPP = {"GXX", "GCC", "CLANGXX", "MODERN_GCC"}


def load_jsonl(p):
    with io.open(p, encoding="utf-8") as f:
        return [json.loads(l) for l in f if l.strip()]


def auc(scores, labels):
    pairs = sorted(zip(scores, labels), key=lambda x: x[0])
    n_pos = sum(labels)
    n_neg = len(labels) - n_pos
    if n_pos == 0 or n_neg == 0:
        return float("nan")
    # rank average for ties
    rank_sum = 0.0
    i = 0
    while i < len(pairs):
        j = i
        while j + 1 < len(pairs) and pairs[j + 1][0] == pairs[i][0]:
            j += 1
        avg_rank = (i + j) / 2 + 1
        for k in range(i, j + 1):
            if pairs[k][1]:
                rank_sum += avg_rank
        i = j + 1
    return (rank_sum - n_pos * (n_pos + 1) / 2) / (n_pos * n_neg)


def best_f1(scores, labels, lower_is_positive=True):
    # predict positive if score < threshold (or <=); sweep unique thresholds
    uniq = sorted(set(scores))
    best = {"f1": -1}
    candidates = [uniq[0] - 1e-9] + uniq + [uniq[-1] + 1e-9]
    for t in candidates:
        if lower_is_positive:
            pred = [s < t for s in scores]
        else:
            pred = [s >= t for s in scores]
        tp = sum(1 for p, l in zip(pred, labels) if p and l)
        fp = sum(1 for p, l in zip(pred, labels) if p and not l)
        fn = sum(1 for p, l in zip(pred, labels) if not p and l)
        prec = tp / (tp + fp) if tp + fp else 0.0
        rec = tp / (tp + fn) if tp + fn else 0.0
        f1 = 2 * prec * rec / (prec + rec) if prec + rec else 0.0
        if f1 > best["f1"]:
            best = {"f1": f1, "precision": prec, "recall": rec, "threshold": t, "tp": tp, "fp": fp, "fn": fn}
    return best


def main():
    matching = json.load(io.open(os.path.join(BASE, "engine", "m3-matching.json"), encoding="utf-8"))
    labels = {x["submissionId"]: x for x in load_jsonl(os.path.join(BASE, "annotation", "labels-final.jsonl"))}
    subs = {x["submissionId"]: x for x in load_jsonl(os.path.join(BASE, "annotation", "submissions.jsonl"))}

    records = matching["records"]
    cal = [r for r in records if r["split"] == "calibration"]
    cpp = [r for r in cal if r["compiler"] in CPP]
    parsed = [r for r in cpp if not r["parseError"] and "mainSimilarity" in r]

    def has(r, t):
        return any(d["type"] == t for d in labels[r["submissionId"]]["defects"])

    ys = [1 if has(r, "approach_deviation") else 0 for r in parsed]
    print(f"calibration total={len(cal)} cpp={len(cpp)} parsed={len(parsed)} approach_pos={sum(ys)}")

    out = []
    out.append("# M3 评估（校准集）\n")
    out.append(f"- 校准集：{len(cal)}（C/C++ {len(cpp)}，解析成功可匹配 {len(parsed)}）")
    out.append(f"- 其中标注含 approach_deviation 的：{sum(ys)} / {len(parsed)}")
    out.append("")

    features = {}
    sim_names = [
        "mainSimilarity",
        "bestSimilarity",
        "meanBestSimilarity",
        "mainStructuralSimilarity",
        "bestStructuralSimilarity",
        "meanBestStructuralSimilarity",
        "mainCfgSimilarity",
        "bestCfgSimilarity",
        "nearestLibrarySimilarity",
    ]
    for name in sim_names:
        vals = [r[name] if r.get(name) is not None else 0.0 for r in parsed]
        features[name] = vals
    # 尺寸比：越接近 1 越相似 → 转换为 lower better 用 |1 - ratio|
    features["sizeRatioDeviation"] = [abs(1.0 - (r.get("sizeRatio") or 0.0)) for r in parsed]

    out.append("## 特征与 approach_deviation 的区分度（校准集）\n")
    out.append("| 特征 | 方向 | AUC | 最佳阈值 F1 | P | R |\n|---|---|---:|---:|---:|---:|")
    results = {}
    for name, vals in features.items():
        lower_better = name in sim_names or name == "sizeRatioDeviation"
        a = auc([-v for v in vals] if lower_better else vals, ys)
        # for lower better features (similarity), positive = small; auc expects higher score = positive, so negate
        b = best_f1(vals, ys, lower_is_positive=lower_better)
        results[name] = {"auc": a, "best": b}
        out.append(
            f"| {name} | {'越小越可疑' if lower_better else '越大越可疑'} | {a:.3f} | {b['f1']:.3f} | {b['precision']:.3f} | {b['recall']:.3f} |"
        )
    out.append("")
    out.append("最佳阈值明细：")
    for name, v in results.items():
        b = v["best"]
        out.append(f"- {name}: threshold={b['threshold']:.4f}, tp={b['tp']}, fp={b['fp']}, fn={b['fn']}")
    out.append("")

    # 分组描述
    groups = {"逐题标注 approach": [r for r in parsed if has(r, "approach_deviation")],
              "未标 approach": [r for r in parsed if not has(r, "approach_deviation")]}
    out.append("## 分组相似度均值\n")
    out.append("| 组 | n | mainSim | bestSim | meanBest | mainStruct | mainCfg | nearestAccepted |\n|---|---:|---:|---:|---:|---:|---:|---:|")
    for g, rs in groups.items():
        if not rs:
            continue
        def avg(key):
            vals = [r[key] for r in rs if r.get(key) is not None]
            return sum(vals) / len(vals) if vals else float("nan")
        out.append(f"| {g} | {len(rs)} | {avg('mainSimilarity'):.3f} | {avg('bestSimilarity'):.3f} | {avg('meanBestSimilarity'):.3f} | {avg('mainStructuralSimilarity'):.3f} | {avg('mainCfgSimilarity'):.3f} | {avg('nearestLibrarySimilarity'):.3f} |")
    out.append("")

    # syntax 检测（C++）
    syn_y = [1 if has(r, "syntax") else 0 for r in cpp]
    syn_p = [1 if r["parseError"] else 0 for r in cpp]
    tp = sum(1 for p, y in zip(syn_p, syn_y) if p and y)
    fp = sum(1 for p, y in zip(syn_p, syn_y) if p and not y)
    fn = sum(1 for p, y in zip(syn_p, syn_y) if not p and y)
    prec = tp / (tp + fp) if tp + fp else 0
    rec = tp / (tp + fn) if tp + fn else 0
    out.append("## syntax 检测（解析失败 = 预测 syntax，校准集 C/C++）\n")
    out.append(f"- 标注 syntax：{sum(syn_y)}；预测：{sum(syn_p)}；tp={tp} fp={fp} fn={fn}，P={prec:.3f} R={rec:.3f} F1={2*prec*rec/(prec+rec) if prec+rec else 0:.3f}")
    out.append("")

    os.makedirs(os.path.join(BASE, "engine"), exist_ok=True)
    report = "\n".join(out)
    with io.open(os.path.join(BASE, "engine", "m3-eval.md"), "w", encoding="utf-8") as f:
        f.write(report + "\n")
    with io.open(os.path.join(BASE, "engine", "m3-eval.json"), "w", encoding="utf-8") as f:
        json.dump({"calibration": {"n": len(parsed), "positive": sum(ys), "features": results,
                                   "syntax": {"tp": tp, "fp": fp, "fn": fn}}}, f, ensure_ascii=False, indent=2)
    print(report)


if __name__ == "__main__":
    main()
