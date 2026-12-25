# -*- coding: utf-8 -*-
"""按负责人裁定规则生成最终标注集 labels-final.jsonl。

规则（见 adjudication-policy.md）：
1. 任一标记者标了 syntax → 只保留 syntax（合并区间）。
2. 其余：取 A、B 并集；同类型且行区间重叠的缺陷合并为一条（并区间）。
3. 与非结构类缺陷重叠 ≥50% 的 structural_redundancy 删除（优先级规则，人工裁定项除外）。
4. 人工裁定覆盖表 MANUAL 优先。
"""

import io
import json
import os
from collections import Counter

BASE = os.path.abspath("course-agent/data/annotation")
TYPES = ["syntax", "boundary", "loop_control", "variable_use", "approach_deviation", "structural_redundancy"]
LOCAL = {"boundary", "loop_control", "variable_use"}

# 12 条逐条人工裁定（index 为 submissions.jsonl 的 1-based 行号）
MANUAL = {
    51: [
        {"type": "boundary", "startLine": 42, "endLine": 46, "evidence": "canadd[++cur]=zp[j].v;", "note": "未用上限 R 限制可选数量"},
        {"type": "variable_use", "startLine": 49, "endLine": 55, "evidence": "int ans=0;", "note": "阈值一开始已满足时 ans 不更新，输出 0"},
    ],
    58: [
        {"type": "variable_use", "startLine": 23, "endLine": 30, "evidence": "return a.c<b.c;", "note": "比较器提前 return，类内未按 v 排序"},
        {"type": "boundary", "startLine": 59, "endLine": 70, "evidence": "while(b[a[pos].c].cnt<b[a[pos].c].l)", "note": "未检查类别候选数是否满足下限 L"},
        {"type": "boundary", "startLine": 76, "endLine": 76, "evidence": "if(total>t)", "note": "阈值比较漏等号，应为 >="},
        {"type": "variable_use", "startLine": 82, "endLine": 82, "evidence": "if(a[pos].vis==false&&b[a[pos].c].cnt<b[a[pos].c].r&&total+a[pos].v>=t)", "note": "只判断单个展品，漏掉组合"},
    ],
    118: [
        {"type": "variable_use", "startLine": 3, "endLine": 5, "evidence": "scanf(\"%d\",&a);", "note": "long 变量用 %d 读入，类型不匹配"},
    ],
    268: [
        {"type": "boundary", "startLine": 26, "endLine": 27, "evidence": "if(!vis[i] && abs(now[x-1]-a[i])<k){", "note": "x=1 时访问 now[0]，首元素被错误限制"},
    ],
    270: [
        {"type": "approach_deviation", "startLine": 9, "endLine": 20, "evidence": "void dfs(int num,int count){", "note": "DFS 枚举全排列，n=18 超时"},
        {"type": "boundary", "startLine": 14, "endLine": 14, "evidence": "if((a[i]-a[num])>=k)break;", "note": "未取绝对值，忽略更小一侧的差值"},
    ],
    277: [
        {"type": "approach_deviation", "startLine": 10, "endLine": 23, "evidence": "if(abs(num[i] - num[i + 1]) > k){", "note": "用相邻差与阶乘估计合法排列数，思路错误"},
        {"type": "boundary", "startLine": 8, "endLine": 8, "evidence": "scanf(\"%d\",&num[20]);", "note": "下标固定为 20，数组越界且未写入 num[i]"},
    ],
    311: [
        {"type": "boundary", "startLine": 27, "endLine": 27, "evidence": "long long r=0,l=10000000,mid;", "note": "二分上界 1e7 不足，答案可达 1e9"},
        {"type": "variable_use", "startLine": 26, "endLine": 36, "evidence": "long long ans;", "note": "无解分支未 return，ans 未初始化"},
    ],
    319: [
        {"type": "structural_redundancy", "startLine": 33, "endLine": 33, "evidence": "int j=1;", "note": "变量 j 未使用"},
        {"type": "variable_use", "startLine": 32, "endLine": 32, "evidence": "long long tail,head,mid;", "note": "head 未初始化即参与二分"},
    ],
    352: [
        {"type": "loop_control", "startLine": 12, "endLine": 22, "evidence": "while(i<n)", "note": "输入后 i=n，循环不执行；内层又重置 i"},
        {"type": "boundary", "startLine": 18, "endLine": 18, "evidence": "a[i+1]=a[i+2];", "note": "a[i+2] 越界"},
        {"type": "variable_use", "startLine": 23, "endLine": 23, "evidence": "int sum=0;", "note": "sum 为 int，平方和可能溢出"},
    ],
    404: [
        {"type": "variable_use", "startLine": 7, "endLine": 12, "evidence": "char ch[n];", "note": "用 char 存名称、%ch 格式串错误"},
        {"type": "loop_control", "startLine": 14, "endLine": 18, "evidence": "for(c=0;c<n;c++)", "note": "内层循环复用变量 c，破坏外层循环"},
    ],
    426: [
        {"type": "variable_use", "startLine": 17, "endLine": 21, "evidence": "if(strcmp(arr[i].name,b))", "note": "strcmp 返回非 0 视为相等，条件写反"},
        {"type": "boundary", "startLine": 5, "endLine": 13, "evidence": "char name[20];", "note": "name 长度 20 不足，未留结束符空间"},
    ],
    447: [
        {"type": "variable_use", "startLine": 33, "endLine": 33, "evidence": "scanf(\"%s%d\",a[i].s,&a[i].k);", "note": "long long 用 %d 读入，类型不匹配"},
    ],
}


def load_jsonl(p):
    with io.open(p, "r", encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def overlaps(a, b):
    return min(a["endLine"], b["endLine"]) - max(a["startLine"], b["startLine"]) + 1 > 0


def overlap_ratio(a, b):
    inter = min(a["endLine"], b["endLine"]) - max(a["startLine"], b["startLine"]) + 1
    if inter <= 0:
        return 0.0
    return inter / min(a["endLine"] - a["startLine"] + 1, b["endLine"] - b["startLine"] + 1)


def merge_same_type(defects):
    items = [{**d, "_src": set(d.get("_src", []))} for d in defects]
    changed = True
    while changed:
        changed = False
        out = []
        used = [False] * len(items)
        for i in range(len(items)):
            if used[i]:
                continue
            cur = dict(items[i])
            used[i] = True
            for j in range(i + 1, len(items)):
                if used[j] or items[j]["type"] != cur["type"]:
                    continue
                if overlaps(cur, items[j]):
                    used[j] = True
                    # 证据取跨度最小者（更能指向根因）
                    e1 = cur.get("evidence", "")
                    e2 = items[j].get("evidence", "")
                    if e2 and (not e1 or len(items[j]["evidence"]) < len(e1)):
                        cur["evidence"] = e2
                    cur["startLine"] = min(cur["startLine"], items[j]["startLine"])
                    cur["endLine"] = max(cur["endLine"], items[j]["endLine"])
                    notes = []
                    for n in (cur.get("note", ""), items[j].get("note", "")):
                        if n and n not in notes:
                            notes.append(n)
                    cur["note"] = "；".join(notes)[:80]
                    cur["_src"] = cur.get("_src", set()) | items[j].get("_src", set())
                    changed = True
            out.append(cur)
        items = out
    return items


def main():
    subs = load_jsonl(os.path.join(BASE, "submissions.jsonl"))
    a = load_jsonl(os.path.join(BASE, "labels-annotator-a.jsonl"))
    b = load_jsonl(os.path.join(BASE, "labels-annotator-b.jsonl"))
    assert len(a) == len(b) == len(subs)

    final = []
    log = []
    for i, (s, la, lb) in enumerate(zip(subs, a, b), start=1):
        code = s["code"].replace("\r", "")
        nlines = code.count("\n") + 1
        da = [dict(d, _src={"A"}) for d in la["defects"]]
        db = [dict(d, _src={"B"}) for d in lb["defects"]]
        all_d = da + db
        rule = []

        if i in MANUAL:
            final_defects = [dict(d) for d in MANUAL[i]]
            rule.append("manual")
        elif any(d["type"] == "syntax" for d in all_d):
            syn = merge_same_type([d for d in all_d if d["type"] == "syntax"])
            final_defects = syn
            rule.append("syntax-only")
        else:
            merged = merge_same_type(all_d)
            # 删除与非结构类缺陷重叠≥50%的 structural_redundancy
            kept = []
            for d in merged:
                if d["type"] == "structural_redundancy":
                    hit = any(
                        o["type"] != "structural_redundancy" and overlap_ratio(d, o) >= 0.5
                        for o in merged if o is not d
                    )
                    if hit:
                        rule.append("drop-structural-overlap")
                        continue
                kept.append(d)
            final_defects = [{k: v for k, v in d.items() if k not in ("_src",)} for d in kept]

        # 清理字段
        clean = []
        for d in final_defects:
            clean.append({
                "type": d["type"],
                "startLine": int(d["startLine"]),
                "endLine": int(d["endLine"]),
                "evidence": d.get("evidence", ""),
                "note": d.get("note", "")[:60],
            })
        clean.sort(key=lambda d: (d["startLine"], d["endLine"], d["type"]))
        # 行号与 evidence 自检
        for d in clean:
            assert 1 <= d["startLine"] <= d["endLine"] <= nlines, (i, d)
            assert d["evidence"].strip() in code, (i, d)
        # 置信度：两者一致取高，否则取较低者
        ca = sorted((d["type"], d["startLine"], d["endLine"]) for d in la["defects"])
        cb = sorted((d["type"], d["startLine"], d["endLine"]) for d in lb["defects"])
        level = {"high": 2, "medium": 1, "low": 0}
        if ca == cb:
            conf = "high"
        else:
            conf = min([la["confidence"], lb["confidence"]], key=lambda c: level[c])
        rec = {
            "submissionId": s["submissionId"],
            "codeLines": nlines,
            "defects": clean,
            "confidence": conf,
            "annotator": "lead-adjudicated",
            "note": "",
        }
        final.append(rec)
        log.append({
            "index": i,
            "submissionId": s["submissionId"],
            "a": la["defects"],
            "b": lb["defects"],
            "final": clean,
            "rule": rule or ["union"],
        })

    with io.open(os.path.join(BASE, "labels-final.jsonl"), "w", encoding="utf-8") as f:
        for r in final:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    with io.open(os.path.join(BASE, "adjudication-log.jsonl"), "w", encoding="utf-8") as f:
        for r in log:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")

    types = Counter(d["type"] for r in final for d in r["defects"])
    have = sum(1 for r in final if r["defects"])
    print("final rows:", len(final), "with defects:", have, "empty:", len(final) - have)
    print("defects:", sum(types.values()), dict(types))
    print("confidence:", Counter(r["confidence"] for r in final))
    print("rules:", Counter("+".join(r["rule"]) for r in log))


if __name__ == "__main__":
    main()
