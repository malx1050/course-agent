# -*- coding: utf-8 -*-
"""冻结校准/测试划分：按 (竞赛, 题目, 通过状态) 分层，60% 校准 / 40% 测试。

用法：python make_split.py
输出：data/annotation/split.json
"""

import io
import json
import os
import random
from collections import Counter, defaultdict

BASE = os.path.abspath("course-agent/data/annotation")
SEED = 20261224


def main():
    with io.open(os.path.join(BASE, "submissions.jsonl"), "r", encoding="utf-8") as f:
        subs = [json.loads(line) for line in f if line.strip()]

    strata = defaultdict(list)
    for s in subs:
        strata[(s["contest"], s["problemLabel"], bool(s["accepted"]))].append(s["submissionId"])

    rng = random.Random(SEED)
    assignments = {}
    for key in sorted(strata):
        ids = sorted(strata[key])
        rng.shuffle(ids)
        # 交替分配，保证 60/40 比例；第一个先给校准集
        for idx, sid in enumerate(ids):
            assignments[sid] = "calibration" if idx % 5 < 3 else "test"

    cal = [s for s in subs if assignments[s["submissionId"]] == "calibration"]
    test = [s for s in subs if assignments[s["submissionId"]] == "test"]
    assert len(cal) + len(test) == len(subs)

    by_problem = defaultdict(lambda: Counter())
    for s in subs:
        by_problem[(s["contest"], s["problemLabel"])][assignments[s["submissionId"]]] += 1

    out = {
        "version": "v1.0",
        "seed": SEED,
        "strata": "contest x problem x accepted",
        "ratio": "calibration 60% / test 40%",
        "counts": {
            "total": len(subs),
            "calibration": len(cal),
            "test": len(test),
            "calibrationAccepted": sum(1 for s in cal if s["accepted"]),
            "testAccepted": sum(1 for s in test if s["accepted"]),
        },
        "byProblem": [
            {"contest": k[0], "problemLabel": k[1], "calibration": v["calibration"], "test": v["test"]}
            for k, v in sorted(by_problem.items())
        ],
        "assignments": assignments,
    }
    with io.open(os.path.join(BASE, "split.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)

    print(json.dumps(out["counts"], ensure_ascii=False))
    print("problems:", len(by_problem))
    print("split written:", os.path.join(BASE, "split.json"))


if __name__ == "__main__":
    main()
