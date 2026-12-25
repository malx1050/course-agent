# -*- coding: utf-8 -*-
"""从 SQLite 导出全量标注数据（两场比赛、21 题、450 份提交）。

产出：
- data/annotation/problems.json      题目 + 参考解（按题聚合）
- data/annotation/submissions.jsonl   每行一份提交（含完整代码）
"""

import io
import json
import os
import sqlite3

DB = os.path.abspath("course-agent/backend/prisma/dev.db")
OUT_DIR = os.path.abspath("course-agent/data/annotation")


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    con = sqlite3.connect(DB)
    con.row_factory = sqlite3.Row
    cur = con.cursor()

    problems = []
    for row in cur.execute(
        """
        select p.id, p.label, p."order" as seq, p.statement, p.referenceCode, c.title as contest
        from ContestProblem p join Contest c on c.id = p.contestId
        order by c.title, p."order"
        """
    ):
        problems.append(dict(row))

    subs = []
    for row in cur.execute(
        """
        select s.id, s.code, s.compiler, s.compilerOutput, s.accepted, s.statusStyle,
               s.testCasesJson, s.testCount,
               t.number, t.name, t."group" as grp, c.title as contest, p.label, p."order" as seq
        from Submission s
        join Contestant t on t.id = s.contestantId
        join Contest c on c.id = t.contestId
        join ContestProblem p on p.id = s.problemId
        order by c.title, p."order", t.name, s.id
        """
    ):
        d = dict(row)
        sub = {
            "submissionId": d["id"],
            "contest": d["contest"],
            "problemLabel": d["label"],
            "problemOrder": d["seq"],
            "contestantNumber": d["number"],
            "contestantName": d["name"],
            "group": d["grp"],
            "accepted": bool(d["accepted"]) if d["accepted"] is not None else None,
            "compiler": d["compiler"],
            "compilerOutput": d["compilerOutput"],
            "testCount": d["testCount"],
            "code": d["code"],
        }
        subs.append(sub)

    with io.open(os.path.join(OUT_DIR, "problems.json"), "w", encoding="utf-8") as f:
        json.dump(
            [
                {
                    "contest": p["contest"],
                    "problemLabel": p["label"],
                    "problemOrder": p["seq"],
                    "statement": p["statement"],
                    "referenceCode": p["referenceCode"],
                }
                for p in problems
            ],
            f,
            ensure_ascii=False,
            indent=2,
        )

    with io.open(os.path.join(OUT_DIR, "submissions.jsonl"), "w", encoding="utf-8") as f:
        for sub in subs:
            f.write(json.dumps(sub, ensure_ascii=False) + "\n")

    print("problems:", len(problems))
    print("submissions:", len(subs))
    print("accepted:", sum(1 for s in subs if s["accepted"]), "rejected:", sum(1 for s in subs if not s["accepted"]))
    print("out:", OUT_DIR)


if __name__ == "__main__":
    main()
