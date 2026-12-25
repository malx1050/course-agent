# -*- coding: utf-8 -*-
"""合并两份独立标注，计算一致性并导出待裁定清单。

用法：python merge_annotations.py
输入：labels-annotator-a.jsonl、labels-annotator-b.jsonl、submissions.jsonl
输出：agreement-report.md、adjudication-queue.jsonl
"""

import io
import json
import os
from collections import Counter, defaultdict

BASE = os.path.abspath("course-agent/data/annotation")
TYPES = ["syntax", "boundary", "loop_control", "variable_use", "approach_deviation", "structural_redundancy"]


def load_jsonl(name):
    with io.open(os.path.join(BASE, name), "r", encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def canon(d):
    return (d.get("type"), int(d.get("startLine", 0)), int(d.get("endLine", 0)))


def kappa(a, b):
    n = len(a)
    if n == 0:
        return float("nan")
    both = sum(1 for x, y in zip(a, b) if x and y)
    only_a = sum(1 for x, y in zip(a, b) if x and not y)
    only_b = sum(1 for x, y in zip(a, b) if not x and y)
    none = sum(1 for x, y in zip(a, b) if not x and not y)
    po = (both + none) / n
    pa = (both + only_a) / n
    pb = (both + only_b) / n
    pe = pa * pb + (1 - pa) * (1 - pb)
    if pe == 1:
        return 1.0
    return (po - pe) / (1 - pe)


def overlap_ratio(d1, d2):
    inter = min(int(d1["endLine"]), int(d2["endLine"])) - max(int(d1["startLine"]), int(d2["startLine"])) + 1
    if inter <= 0:
        return 0.0
    len1 = int(d1["endLine"]) - int(d1["startLine"]) + 1
    len2 = int(d2["endLine"]) - int(d2["startLine"]) + 1
    m = min(len1, len2)
    return inter / m if m > 0 else 0.0


def match_defects(da, db, ratio=0.5):
    """同类型、行区间重叠比例 >= ratio 视为同一缺陷，贪心匹配。"""
    pairs = []
    for i, x in enumerate(da):
        for j, y in enumerate(db):
            if x.get("type") != y.get("type"):
                continue
            r = overlap_ratio(x, y)
            pairs.append((r, i, j))
    pairs.sort(reverse=True)
    used_a, used_b, matched = set(), set(), []
    for r, i, j in pairs:
        if r < ratio:
            break
        if i in used_a or j in used_b:
            continue
        used_a.add(i)
        used_b.add(j)
        matched.append((da[i], db[j], r))
    return matched, len(da) - len(used_a), len(db) - len(used_b)


def main():
    subs = load_jsonl("submissions.jsonl")
    a = load_jsonl("labels-annotator-a.jsonl")
    b = load_jsonl("labels-annotator-b.jsonl")
    assert len(a) == len(b) == len(subs), (len(a), len(b), len(subs))
    assert [x["submissionId"] for x in a] == [x["submissionId"] for x in subs]
    assert [x["submissionId"] for x in b] == [x["submissionId"] for x in subs]

    lines = []
    lines.append("# 标注一致性报告（annotator-a vs annotator-b）\n")
    lines.append(f"- 提交总数：{len(subs)}\n")

    # 逐类 presence 一致性
    lines.append("\n## 逐类 Cohen's κ（提交级：该类缺陷存在/不存在）\n\n")
    lines.append("| 类型 | A 条数 | B 条数 | 均有 | 仅 A | 仅 B | 均无 | κ |\n|---|---:|---:|---:|---:|---:|---:|---:|\n")
    kappas = {}
    for t in TYPES:
        va = [any(d.get("type") == t for d in x["defects"]) for x in a]
        vb = [any(d.get("type") == t for d in x["defects"]) for x in b]
        both = sum(1 for x, y in zip(va, vb) if x and y)
        oa = sum(1 for x, y in zip(va, vb) if x and not y)
        ob = sum(1 for x, y in zip(va, vb) if not x and y)
        none = sum(1 for x, y in zip(va, vb) if not x and not y)
        k = kappa(va, vb)
        kappas[t] = k
        lines.append(f"| {t} | {sum(va)} | {sum(vb)} | {both} | {oa} | {ob} | {none} | {k:.3f} |\n")

    # 缺陷级 span 匹配
    lines.append("\n## 缺陷级一致性（同类型且行区间重叠≥50%）\n\n")
    lines.append("| 类型 | A 缺陷 | B 缺陷 | 匹配 | 仅 A | 仅 B | 精确率* | 召回率* | F1* |\n|---|---:|---:|---:|---:|---:|---:|---:|---:|\n")
    reports = []
    for t in TYPES:
        ta = [d for x in a for d in x["defects"] if d.get("type") == t]
        tb = [d for x in b for d in x["defects"] if d.get("type") == t]
        # 全量两两匹配（跨提交不会匹配，因为按提交分组）
        matched_all = []
        for i, (sa, sb) in enumerate(zip(a, b)):
            da = [d for d in sa["defects"] if d.get("type") == t]
            db = [d for d in sb["defects"] if d.get("type") == t]
            m, _, _ = match_defects(da, db)
            matched_all.extend(m)
        n_match = len(matched_all)
        na, nb = len(ta), len(tb)
        prec = n_match / nb if nb else (1.0 if na == 0 else 0.0)
        rec = n_match / na if na else (1.0 if nb == 0 else 0.0)
        f1 = 2 * prec * rec / (prec + rec) if (prec + rec) else 0.0
        lines.append(f"| {t} | {na} | {nb} | {n_match} | {na - n_match} | {nb - n_match} | {prec:.3f} | {rec:.3f} | {f1:.3f} |\n")
        reports.append((t, na, nb, n_match, na - n_match, nb - n_match, prec, rec, f1))
    lines.append("\n* 以 B 为参照计算 A 的精确率、召回率与 F1。\n")

    # 整体一致
    exact = 0
    any_mismatch = []
    for i, (sa, sb) in enumerate(zip(a, b)):
        ca = sorted(canon(d) for d in sa["defects"])
        cb = sorted(canon(d) for d in sb["defects"])
        if ca == cb:
            exact += 1
        else:
            any_mismatch.append(i)
    lines.append(f"\n## 整体\n\n- 缺陷集合完全一致（类型+起止行）：{exact}/{len(subs)}（{exact/len(subs)*100:.1f}%）\n")
    lines.append(f"- 待裁定提交数：{len(any_mismatch)}\n")
    lines.append(
        f"- 任一缺陷存在性一致：{sum(1 for i in range(len(subs)) if bool(a[i]['defects']) == bool(b[i]['defects']))}/{len(subs)}"
        f"（κ={kappa([bool(x['defects']) for x in a], [bool(x['defects']) for x in b]):.3f}）\n"
    )

    # 待裁定队列
    queue = []
    for i in any_mismatch:
        s = subs[i]
        code = s["code"].replace("\r", "")
        numbered = "\n".join(f"{n:>4}| {line}" for n, line in enumerate(code.split("\n"), 1))
        queue.append({
            "index": i + 1,
            "submissionId": s["submissionId"],
            "contest": s["contest"],
            "problemLabel": s["problemLabel"],
            "accepted": s["accepted"],
            "testCount": s["testCount"],
            "contestantName": s["contestantName"],
            "code": code,
            "codeNumbered": numbered,
            "a": a[i],
            "b": b[i],
        })
    with io.open(os.path.join(BASE, "agreement-report.md"), "w", encoding="utf-8") as f:
        f.write("".join(lines))
    with io.open(os.path.join(BASE, "adjudication-queue.jsonl"), "w", encoding="utf-8") as f:
        for item in queue:
            f.write(json.dumps(item, ensure_ascii=False) + "\n")

    print("".join(lines))
    print("queue:", len(queue))


if __name__ == "__main__":
    main()
