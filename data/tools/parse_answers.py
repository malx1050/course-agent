# -*- coding: utf-8 -*-
"""解析答卷 HTML 压缩包，输出结构化 JSON。

数据来源：
- 2026集训队选拔赛-答卷-*.zip：每份 HTML 是一个考生的整场答卷。
- 兰州大学第9届程序设计竞赛-答卷分析-*.zip：只有成绩统计 xlsx，无代码。
"""

import glob
import io
import json
import os
import re
import sys

from lxml import html

BASE = os.path.abspath("course-agent/data/raw")
OUT_DIR = os.path.abspath("course-agent/data/parsed")

CONTEST_DIR = os.path.join(BASE, "2026集训队选拔赛-答卷-20261218221452")
STATS_DIR = os.path.join(BASE, "兰州大学第9届程序设计竞赛-答卷分析-20261201154921")


BLOCK_TAGS = {"p", "div", "li", "tr", "h1", "h2", "h3", "h4", "pre", "br", "table", "ul", "ol"}


def clean_statement(node):
    """把题目正文转成纯文本：去掉 KaTeX 的 HTML 重复副本，保留块级换行。"""
    import copy

    clone = copy.deepcopy(node)
    for el in clone.xpath(".//*[contains(@class,'katex-html')]"):
        el.getparent().remove(el)
    for el in clone.xpath(".//annotation"):
        el.getparent().remove(el)
    for el in clone.xpath(".//style|.//script"):
        el.getparent().remove(el)

    def walk(el):
        parts = []
        is_block = isinstance(el.tag, str) and el.tag in BLOCK_TAGS
        if is_block:
            parts.append("\n")
        if el.text:
            parts.append(el.text)
        is_math = isinstance(el.tag, str) and el.tag == "math"
        for child in el:
            parts.append(walk(child))
            # <math> 下最后一个子元素的 tail 是 LaTeX 原文，属于重复信息
            if child.tail and not is_math:
                parts.append(child.tail)
        if is_block:
            parts.append("\n")
        return "".join(parts)

    text = walk(clone)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n\s*\n+", "\n\n", text)
    return text.strip()


def parse_problems(doc):
    containers = doc.xpath(
        "//div[contains(@class,'space-y-2')]/div[contains(@class,'space-y-1')]/div[contains(@class,'space-y-1')]"
    )
    if not containers:
        return []
    problems = []
    for p in containers[0]:
        label = " ".join(p.xpath("./div[contains(@class,'flex-none')]/text()")).strip()
        md = p.xpath(".//div[contains(@class,'rendered-markdown')]")
        statement = clean_statement(md[0]) if md else ""
        code_block = None
        detail_block = None
        for bold in p.xpath(".//div[contains(@class,'font-bold')]"):
            heading = " ".join(bold.text_content().split())
            if "考生作答" in heading or "参考答案" in heading:
                code_block = bold.getparent()
            elif "评测详情" in heading:
                detail_block = bold.getparent()
        code = ""
        compiler = ""
        compiler_output = ""
        tests = []
        if code_block is not None:
            pre = code_block.xpath(".//pre")
            code = pre[0].text_content() if pre else ""
            comp = code_block.xpath(".//div[contains(@class,'text-light')]")
            if comp:
                compiler = re.sub(r"^编译器\s*[:：]\s*", "", comp[0].text_content().strip())
        if detail_block is not None:
            for bold in detail_block.xpath(".//div[contains(@class,'font-bold')]"):
                if "编译器输出" in " ".join(bold.text_content().split()):
                    outpre = bold.getparent().xpath(".//pre")
                    compiler_output = outpre[0].text_content().strip() if outpre else ""
            table = detail_block.xpath(".//table")
            if table:
                for tr in table[0].xpath("./tbody/tr"):
                    tds = tr.xpath("./td")
                    if len(tds) < 4:
                        continue
                    name = tds[0].text_content().strip()
                    tm = re.search(r"([0-9.]+)\s*ms", tds[2].text_content())
                    mem = re.search(r"([0-9.]+)\s*KB", tds[3].text_content())
                    tests.append({
                        "name": name,
                        "result": tds[1].text_content().strip(),
                        "timeMs": float(tm.group(1)) if tm else None,
                        "memoryKb": float(mem.group(1)) if mem else None,
                    })
        status = p.xpath("./div[contains(@class,'text-light')]//div[@style]")
        status_style = status[0].get("style", "") if status else ""
        problems.append({
            "label": label,
            "statement": statement,
            "code": code if code.strip() not in ("无", "") else "",
            "compiler": compiler,
            "compilerOutput": compiler_output,
            "tests": tests,
            "statusStyle": status_style,
        })
    return problems


OUTPUT_NAMES = {
    "2026集训队选拔赛": "contest-2026-jixundui.json",
    "兰州大学第9届程序设计竞赛": "contest-2026-lzu.json",
}

HEADER_RE = re.compile(
    r"开始时间\s*(.+?)\s*结束时间\s*(.+?)\s*答题时长\s*(\d+)\s*分钟\s*考生\s*(.+?)\s*通过数\s*(\d+)\s*/\s*(\d+)"
)


def parse_time(text):
    from datetime import datetime

    for fmt in ("%m/%d/%Y %I:%M:%S %p", "%m/%d/%Y %H:%M:%S"):
        try:
            return datetime.strptime(text.strip(), fmt).isoformat()
        except ValueError:
            pass
    return None


def parse_contest(contest_dir, stats=None):
    files = sorted(glob.glob(os.path.join(contest_dir, "**", "*.html"), recursive=True))
    contest = {"title": "", "startsAt": None, "endsAt": None}
    problems_meta = {}
    contestants = []
    reference = {}

    for f in files:
        rel = os.path.relpath(f, contest_dir).replace("\\", "/")
        raw = open(f, "rb").read().decode("utf-8", "ignore")
        doc = html.fromstring(raw)
        title = (doc.findtext(".//title") or "").strip()
        contest["title"] = contest["title"] or title
        text = " ".join(doc.text_content().split())
        m = HEADER_RE.search(text)
        problems = parse_problems(doc)

        if "Admins" in rel:
            if "ANSWER" in os.path.basename(f):
                for p in problems:
                    if p["code"]:
                        reference[p["label"]] = p["code"]
            for p in problems:
                problems_meta.setdefault(p["label"], {"label": p["label"], "statement": p["statement"]})
            continue

        if not m:
            continue
        starts, ends, duration, raw_candidate, passed, total = m.groups()
        contest["startsAt"] = contest["startsAt"] or parse_time(starts)
        contest["endsAt"] = contest["endsAt"] or parse_time(ends)
        parts = raw_candidate.split(" ", 1)
        number = parts[0]
        name = parts[1].strip() if len(parts) > 1 else ""
        top = rel.split("/")[0]
        group = "watcher" if "watcher" in top.lower() else "选手"
        subs = []
        for p in problems:
            problems_meta.setdefault(p["label"], {"label": p["label"], "statement": p["statement"]})
            style = p["statusStyle"]
            if not p["code"]:
                continue
            accepted = True if "#ff3b30" in style else (False if "#00aa00" in style else None)
            subs.append({
                "label": p["label"],
                "code": p["code"],
                "compiler": p["compiler"],
                "compilerOutput": p["compilerOutput"],
                "accepted": accepted,
                "statusStyle": style,
                "tests": p["tests"],
            })
        contestants.append({
            "number": number,
            "name": name,
            "group": group,
            "sourceFile": rel,
            "passedCount": int(passed),
            "totalCount": int(total),
            "durationMinutes": int(duration),
            "submissions": subs,
        })

    mismatch = []
    for c in contestants:
        red = sum(1 for s in c["submissions"] if s["accepted"] is True)
        if red != c["passedCount"]:
            mismatch.append((c["number"], c["name"], c["passedCount"], red))

    contestants.sort(key=lambda c: (-c["passedCount"], c["number"]))
    problems_list = []
    for label in sorted(problems_meta, key=lambda x: tuple(int(n) for n in x.split("-"))):
        problems_list.append({
            "label": label,
            "title": "",
            "statement": problems_meta[label]["statement"],
            "referenceCode": reference.get(label, ""),
        })

    return {
        "contest": contest,
        "problems": problems_list,
        "contestants": contestants,
        "stats": stats or [],
        "mismatch": mismatch,
    }


def parse_stats(stats_dir):
    """把成绩统计 xlsx 的网格存成 JSON，供后续看板使用。"""
    from openpyxl import load_workbook

    out = []
    for f in sorted(glob.glob(os.path.join(stats_dir, "**", "*.xlsx"), recursive=True)):
        wb = load_workbook(f, read_only=True, data_only=True)
        for ws in wb.worksheets:
            rows = []
            for row in ws.iter_rows(values_only=True):
                rows.append(["" if v is None else v for v in row])
            out.append({"file": os.path.basename(f), "sheet": ws.title, "rows": rows})
    return out


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    # 成绩统计 xlsx 属于兰州大学第9届竞赛
    lzu_stats = parse_stats(STATS_DIR)
    for entry in sorted(os.listdir(BASE)):
        contest_dir = os.path.join(BASE, entry)
        if not os.path.isdir(contest_dir) or "答卷-" not in entry:
            continue
        is_lzu = "兰州大学" in entry
        data = parse_contest(contest_dir, lzu_stats if is_lzu else [])
        title = data["contest"]["title"]
        out_name = OUTPUT_NAMES.get(title, f"contest-{title}.json")
        out_path = os.path.join(OUT_DIR, out_name)
        with io.open(out_path, "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=2)
        print(
            f"wrote {out_path} | title={title} problems={len(data['problems'])} "
            f"contestants={len(data['contestants'])} submissions={sum(len(c['submissions']) for c in data['contestants'])} "
            f"reference={sum(1 for p in data['problems'] if p['referenceCode'])} stats={len(data['stats'])} "
            f"mismatch={data['mismatch']}"
        )


if __name__ == "__main__":
    main()
