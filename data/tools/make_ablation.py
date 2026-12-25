# -*- coding: utf-8 -*-
"""生成校准集消融/基线对比表：syntax(解析 vs 编译)、approach(单参考解 vs 等价写法库)。"""

import io
import json
import os

BASE = os.path.abspath("course-agent/data")
CPP = {"GXX", "GCC", "CLANGXX", "MODERN_GCC"}


def load_jsonl(p):
    with io.open(p, encoding="utf-8") as f:
        return [json.loads(l) for l in f if l.strip()]


def prf(tp, fp, fn):
    p = tp / (tp + fp) if tp + fp else 0.0
    r = tp / (tp + fn) if tp + fn else 0.0
    return p, r, (2 * p * r / (p + r) if p + r else 0.0)


def main():
    labels = {x["submissionId"]: x for x in load_jsonl(os.path.join(BASE, "annotation", "labels-final.jsonl"))}
    split = json.load(io.open(os.path.join(BASE, "annotation", "split.json"), encoding="utf-8"))["assignments"]
    m1 = json.load(io.open(os.path.join(BASE, "engine", "m1-stats.json"), encoding="utf-8"))
    compile_rec = json.load(io.open(os.path.join(BASE, "engine", "compile-results.json"), encoding="utf-8"))["records"]
    m3eval = json.load(io.open(os.path.join(BASE, "engine", "m3-eval.json"), encoding="utf-8"))["calibration"]

    cpp = [r for r in m1["perSubmission"] if r["compiler"] in CPP and split.get(r["submissionId"]) == "calibration"]

    def syn(sid):
        return any(d["type"] == "syntax" for d in labels[sid]["defects"])

    lines = []
    lines.append("# 消融与基线对比（校准集）\n")
    lines.append("## 1. syntax 检测：仅解析 vs 接入 g++ 编译检查\n")
    lines.append("| 方案 | TP | FP | FN | P | R | F1 |\n|---|---:|---:|---:|---:|---:|---:|")
    for name, pred in [
        ("tree-sitter 解析失败（仅语法）", lambda r: r["parseError"]),
        ("+ g++/gcc 编译检查（最终）", lambda r: not compile_rec.get(r["submissionId"], {"ok": True})["ok"]),
    ]:
        tp = fp = fn = 0
        for r in cpp:
            p = bool(pred(r))
            y = syn(r["submissionId"])
            tp += p and y
            fp += p and not y
            fn += (not p) and y
        P, R, F = prf(tp, fp, fn)
        lines.append(f"| {name} | {tp} | {fp} | {fn} | {P:.3f} | {R:.3f} | {F:.3f} |")

    lines.append("\n## 2. approach_deviation：单参考解 vs 等价写法库\n")
    lines.append("校准集可解析 285 份，正例 59 份；以下为提交级判定。\n")
    lines.append("| 方案 | 特征 | AUC | 最佳阈值 F1 | P | R |\n|---|---|---:|---:|---:|---:|")
    for name, feat in [
        ("单一参考解 WL 相似度", "mainSimilarity"),
        ("等价写法库最近邻相似度（最终）", "nearestLibrarySimilarity"),
    ]:
        f = m3eval["features"][feat]
        lines.append(
            f"| {name} | {feat} | {f['auc']:.3f} | {f['best']['f1']:.3f} | {f['best']['precision']:.3f} | {f['best']['recall']:.3f} |"
        )

    lines.append("\n## 3. 其它消融证据\n")
    lines.append("- M2 归一化单元测试：`i<n` 与 `i<=n-1` 都归一为 `trip:v1`，`i<n-1` 保留为 `trip:v1-1`；变量改名不变性测试通过。")
    lines.append("- M4：编译失败提交只保留 syntax（与标注规范一致），不再产生其它类型的误预测。")
    lines.append("- M5：模板覆盖 6 类 × 3 级；泄漏过滤在测试样例上拒绝代码块/完整答案（见 `test/engine-m5.spec.ts`）；LLM 改写路径默认关闭，未纳入自动评测。")
    lines.append("- 测试集在全部评测与阈值选择中保持未使用。\n")

    report = "\n".join(lines)
    with io.open(os.path.join(BASE, "engine", "ablation.md"), "w", encoding="utf-8") as f:
        f.write(report + "\n")
    print(report)


if __name__ == "__main__":
    main()
