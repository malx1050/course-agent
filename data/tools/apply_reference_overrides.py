# -*- coding: utf-8 -*-
"""应用 reference-overrides.json：用同题已通过的 C++ 提交替换非 C++ 参考解。

同时更新 data/annotation/problems.json 与 backend/prisma/dev.db 的 ContestProblem.referenceCode。
"""

import io
import json
import os
import sqlite3

BASE = os.path.abspath("course-agent/data")
ANN = os.path.join(BASE, "annotation")
DB = os.path.join(BASE, "..", "backend", "prisma", "dev.db")


def main():
    overrides = json.load(io.open(os.path.join(ANN, "reference-overrides.json"), encoding="utf-8"))["overrides"]
    problems_path = os.path.join(ANN, "problems.json")
    problems = json.load(io.open(problems_path, encoding="utf-8"))
    subs = {x["submissionId"]: x for x in (json.loads(l) for l in io.open(os.path.join(ANN, "submissions.jsonl"), encoding="utf-8"))}

    con = sqlite3.connect(DB)
    cur = con.cursor()
    changed = 0
    for ov in overrides:
        sub = subs.get(ov["sourceSubmissionId"])
        if not sub:
            raise SystemExit(f"source submission not found: {ov['sourceSubmissionId']}")
        if not sub.get("accepted"):
            raise SystemExit(f"source submission is not accepted: {ov['sourceSubmissionId']}")
        for p in problems:
            if p["contest"] == ov["contest"] and p["problemLabel"] == ov["problemLabel"]:
                p["referenceCode"] = sub["code"]
        cur.execute(
            'update ContestProblem set referenceCode=? where label=? and contestId=(select id from Contest where title=?)',
            (sub["code"], ov["problemLabel"], ov["contest"]),
        )
        if cur.rowcount != 1:
            raise SystemExit(f"DB update failed for {ov['contest']} {ov['problemLabel']} rowcount={cur.rowcount}")
        changed += 1
        print(f"replaced reference: {ov['contest']} {ov['problemLabel']} <- {ov['sourceSubmissionId']} ({sub['compiler']})")
    con.commit()
    con.close()
    with io.open(problems_path, "w", encoding="utf-8") as f:
        json.dump(problems, f, ensure_ascii=False, indent=2)
    print("changed:", changed)


if __name__ == "__main__":
    main()
