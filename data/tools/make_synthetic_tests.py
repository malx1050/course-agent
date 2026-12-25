# -*- coding: utf-8 -*-
"""为简单题合成最小测试集（独立实现 oracle，不依赖参考解）。

当前覆盖：
- 兰州大学第9届程序设计竞赛 7-1（欢迎语）
- 兰州大学第9届程序设计竞赛 7-3（校园卡购物）
- 兰州大学第9届程序设计竞赛 7-13（物品价值换算）

产物：data/tests/*.json + manifest.json
"""

import io
import json
import os
import random
from fractions import Fraction

ROOT = os.path.abspath("course-agent")
OUT = os.path.join(ROOT, "data", "tests")
rng = random.Random(20261225)


def write(entry, cases):
    os.makedirs(OUT, exist_ok=True)
    entry = {**entry, "caseCount": len(cases)}
    fname = entry["file"]
    with io.open(os.path.join(OUT, fname), "w", encoding="utf-8") as f:
        json.dump({**entry, "cases": cases}, f, ensure_ascii=False, indent=1)
    return entry


def make_7_1():
    cases = []
    for k in range(2018, 2078):
        cases.append({
            "id": f"7-1-{k}",
            "kind": "boundary" if k in (2018, 2077) else "sample" if k == 2026 else "generated",
            "input": f"{k}\n",
            "expectedOutput": f"Welcome to participate in {k} LZU programming contest!\n",
        })
    return write({
        "problemKey": "兰州大学第9届程序设计竞赛|7-1", "contest": "兰州大学第9届程序设计竞赛", "problemLabel": "7-1",
        "file": "lu-7-1.json", "source": "synthetic-tests-v1", "generator": "make_synthetic_tests.py",
        "note": "输入年份 2018..2077 全枚举；oracle 为字符串模板",
    }, cases)


def oracle_7_3(n, b, a):
    cnt = 0
    for price in a:
        if b >= price:
            b -= price
            cnt += 1
    return f"{cnt} {b}\n"


def make_7_3():
    cases = []

    def add(cid, kind, n, b, a):
        inp = f"{n} {b}\n" + " ".join(map(str, a)) + "\n"
        cases.append({"id": cid, "kind": kind, "input": inp, "expectedOutput": oracle_7_3(n, b, a)})

    add("7-3-sample1", "sample", 5, 20, [8, 15, 6, 7, 5])
    add("7-3-sample2", "sample", 5, 10, [11, 4, 6, 1, 2])
    add("7-3-sample3", "sample", 3, 0, [1, 2, 10000])
    add("7-3-boundary-1", "boundary", 1, 0, [1])
    add("7-3-boundary-2", "boundary", 1, 10000, [10000])
    add("7-3-boundary-3", "boundary", 1, 10000, [1])
    add("7-3-boundary-4", "boundary", 1, 0, [10000])
    add("7-3-max-all-one", "max", 1000, 10000, [1] * 1000)
    add("7-3-max-none", "max", 1000, 0, [rng.randint(1, 10000) for _ in range(1000)])
    for i in range(15):
        n = rng.randint(1, 60)
        b = rng.randint(0, 10000)
        a = [rng.randint(1, 10000) for _ in range(n)]
        add(f"7-3-random-{i+1:02d}", "generated", n, b, a)
    return write({
        "problemKey": "兰州大学第9届程序设计竞赛|7-3", "contest": "兰州大学第9届程序设计竞赛", "problemLabel": "7-3",
        "file": "lu-7-3.json", "source": "synthetic-tests-v1", "generator": "make_synthetic_tests.py",
        "note": "按清单顺序贪心购买；边界/全买/全不买/随机/最大规模",
    }, cases)


def oracle_7_13(items, queries):
    out = []
    for a, b in queries:
        x, y = items[a], items[b]
        if 2 * x < y:
            out.append("(T-T)")
        else:
            out.append(f"(^-^) {x / y:.2f}")
    return "\n".join(out) + "\n"


def make_7_13():
    cases = []

    def add(cid, kind, items, queries):
        n, m = len(items), len(queries)
        lines = [f"{n} {m}"]
        for name, value in items.items():
            lines.append(f"{name} {value}")
        lines += [f"{a} {b}" for a, b in queries]
        cases.append({"id": cid, "kind": kind, "input": "\n".join(lines) + "\n", "expectedOutput": oracle_7_13(items, queries)})

    # 样例 1
    sample_items = {"riko": 44, "regu": 100, "nanachi": 50, "faputa": 2000,
                    "miti": 2001, "raiza": 1000, "ozen": 1000, "bondorudo": 1}
    add("7-13-sample1", "sample", sample_items, [("regu", "riko"), ("nanachi", "faputa"), ("ozen", "raiza")])

    # 边界：n=1；x=y；2x=y；2x<y；2x>y；大比例
    add("7-13-edge-1", "boundary", {"a": 1}, [("a", "a")])
    add("7-13-edge-2", "boundary", {"a": 1, "b": 2}, [("a", "b"), ("b", "a")])
    add("7-13-edge-3", "boundary", {"a": 10, "b": 30}, [("a", "b"), ("b", "a")])
    add("7-13-edge-4", "boundary", {"a": 10, "b": 19}, [("a", "b")])
    add("7-13-edge-5", "boundary", {"a": 1000000000, "b": 1}, [("a", "b")])
    # 名称长度上界 20：暴露 char name[20] 的缓冲区边界问题
    add(
        "7-13-name-len20",
        "boundary",
        {"a" * 20: 100, "b" * 20: 50},
        [("a" * 20, "b" * 20), ("b" * 20, "a" * 20)],
    )
    # 暴露 float 精度不足（与 double 的两位小数结果不同）
    add(
        "7-13-float-precision",
        "boundary",
        {"a": 489043312, "b": 13871602, "c": 930976678, "d": 2187471, "e": 934497719, "f": 256, "g": 1000000000, "h": 3},
        [("a", "b"), ("c", "d"), ("e", "f"), ("g", "h")],
    )

    # 随机（避免恰好落在四舍五入的 .005 边界上）
    for i in range(12):
        n = rng.randint(1, 8)
        m = rng.randint(1, 25)
        names = []
        while len(names) < n:
            s = "".join(rng.choice("abcdefghijklmnopqrstuvwxyz") for _ in range(rng.randint(1, 6)))
            if s not in names:
                names.append(s)
        items = {s: rng.randint(1, 5000) for s in names}
        queries = []
        while len(queries) < m:
            a, b = rng.choice(names), rng.choice(names)
            x, y = items[a], items[b]
            # 避开 x/y*100 恰为半整数的灾难性舍入边界
            if Fraction(x * 100, y).denominator == 2:
                continue
            queries.append((a, b))
        add(f"7-13-random-{i+1:02d}", "generated", items, queries)

    # 最大规模（n<=1000, m<=10000）
    names = []
    while len(names) < 1000:
        s = "".join(rng.choice("abcdefghijklmnopqrstuvwxyz") for _ in range(rng.randint(1, 8)))
        if s not in names:
            names.append(s)
    items = {s: rng.randint(1, 1000000000) for s in names}
    queries = []
    while len(queries) < 10000:
        a, b = rng.choice(names), rng.choice(names)
        x, y = items[a], items[b]
        if Fraction(x * 100, y).denominator == 2:
            continue
        queries.append((a, b))
    add("7-13-max", "max", items, queries)

    return write({
        "problemKey": "兰州大学第9届程序设计竞赛|7-13", "contest": "兰州大学第9届程序设计竞赛", "problemLabel": "7-13",
        "file": "lu-7-13.json", "source": "synthetic-tests-v1", "generator": "make_synthetic_tests.py",
        "note": "按物品价值查询；含边界/随机/最大规模；避开 .005 舍入边界",
    }, cases)


def main():
    entries = [make_7_1(), make_7_3(), make_7_13()]
    manifest = {"schemaVersion": "1.0", "source": "synthetic-tests-v1", "problems": entries}
    with io.open(os.path.join(OUT, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    for e in entries:
        with io.open(os.path.join(OUT, e["file"]), encoding="utf-8") as f:
            n = len(json.load(f)["cases"])
        print(f"{e['problemKey']}: {n} cases -> {e['file']}")


if __name__ == "__main__":
    main()
