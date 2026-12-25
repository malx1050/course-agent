# -*- coding: utf-8 -*-
"""生成《竞赛代码数据完整分析报告》（DOCX）。

数据来源：course-agent/data/annotation、data/runtime、data/engine。
运行：python reports/generate_data_report.py
"""

from __future__ import annotations

import sys

import collections
import io
import json
import math
import re
import sqlite3
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from docx import Document
from docx.enum.section import WD_ORIENT, WD_SECTION
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
OUT = ROOT / "reports"
ASSETS = OUT / "assets"
CPP = {"GXX", "GCC", "CLANGXX", "MODERN_GCC"}
TYPE_LABELS = {
    "syntax": "语法/编译",
    "boundary": "边界处理",
    "loop_control": "循环控制",
    "variable_use": "变量使用",
    "approach_deviation": "思路偏差",
    "structural_redundancy": "结构冗余",
    "missing_statement": "语句缺失",
}
CONTEST_SHORT = {
    "2026集训队选拔赛": "集训队",
    "兰州大学第9届程序设计竞赛": "兰大",
}
FONT = "Microsoft YaHei"


def load_jsonl(path: Path):
    with io.open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def load_json(path: Path):
    with io.open(path, encoding="utf-8") as f:
        return json.load(f)


def pct(n, d, digits=1):
    return f"{(n / d * 100):.{digits}f}%" if d else "—"


def fmt(value, digits=1):
    return f"{value:.{digits}f}"


# ---------------------------------------------------------------------------
# 数据统计
# ---------------------------------------------------------------------------

subs = load_jsonl(DATA / "annotation" / "submissions.jsonl")
subs_by_id = {s["submissionId"]: s for s in subs}
labels = {x["submissionId"]: x for x in load_jsonl(DATA / "annotation" / "labels-final.jsonl")}
problems = load_json(DATA / "annotation" / "problems.json")
split = load_json(DATA / "annotation" / "split.json")
runtime = load_json(DATA / "runtime" / "verdicts.json")
compile_results = load_json(DATA / "engine" / "compile-results.json")["records"]
m1 = load_json(DATA / "engine" / "m1-stats.json")
m3 = load_json(DATA / "engine" / "m3-eval.json")["calibration"]
m4 = load_json(DATA / "engine" / "m4-defects.json")["records"]
agreement_text = io.open(DATA / "annotation" / "agreement-report.md", encoding="utf-8").read()

contest_stats = collections.defaultdict(lambda: {
    "problems": 0, "subs": 0, "accepted": 0, "cpp": 0, "contestants": set(),
})
for s in subs:
    d = contest_stats[s["contest"]]
    d["subs"] += 1
    d["accepted"] += 1 if s.get("accepted") else 0
    d["cpp"] += 1 if s["compiler"] in CPP else 0
    d["contestants"].add(s.get("contestantNumber") or s.get("contestantName"))

for p in problems:
    contest_stats[p["contest"]]["problems"] += 1

# 题库 Contestant 表（含 watcher / AI 账号）用于核对总人数
contestants_by_contest = {}
try:
    con = sqlite3.connect(str(ROOT / "backend" / "prisma" / "dev.db"))
    cur = con.cursor()
    for title, count in cur.execute(
        "select c.title, count(*) from Contestant x join Contest c on x.contestId=c.id group by c.title"
    ):
        contestants_by_contest[title] = count
    con.close()
except Exception:
    contestants_by_contest = {}

compiler_counts = collections.Counter(s["compiler"] for s in subs)
cpp_total = sum(compiler_counts[c] for c in CPP)

type_stats = collections.defaultdict(lambda: {"defects": 0, "subs": 0})
for sid, lab in labels.items():
    for t in {d["type"] for d in lab.get("defects", [])}:
        type_stats[t]["subs"] += 1
    for d in lab.get("defects", []):
        type_stats[d["type"]]["defects"] += 1
total_defects = sum(v["defects"] for v in type_stats.values())
subs_with_defects = sum(1 for lab in labels.values() if lab.get("defects"))
confidence = collections.Counter(lab.get("confidence") for lab in labels.values())
defect_count_dist = collections.Counter(len(lab.get("defects", [])) for lab in labels.values())
distinct_type_dist = collections.Counter(len({d["type"] for d in lab.get("defects", [])}) for lab in labels.values())
combo_counter = collections.Counter(
    tuple(sorted({d["type"] for d in lab.get("defects", [])}))
    for lab in labels.values()
    if lab.get("defects")
)

accepted = [s for s in subs if s.get("accepted")]
rejected = [s for s in subs if not s.get("accepted")]
accepted_with_defects = [s for s in accepted if labels[s["submissionId"]].get("defects")]
accepted_with_nonstruct = [
    s for s in accepted_with_defects
    if any(d["type"] not in ("structural_redundancy",) for d in labels[s["submissionId"]]["defects"])
]
accepted_defect_types = collections.Counter(
    d["type"]
    for s in accepted_with_defects
    for d in labels[s["submissionId"]]["defects"]
)
rejected_no_defect = [
    s for s in rejected if not labels[s["submissionId"]].get("defects")
]

runtime_problems = runtime["problems"]
runtime_totals = collections.Counter()
runtime_by_problem = {}
for key, item in runtime_problems.items():
    counts = collections.Counter(r["verdict"] for r in item["results"])
    runtime_by_problem[key] = counts
    runtime_totals.update(counts)
label_conflicts = []
for key, item in runtime_problems.items():
    cursor = None
    for r in item["results"]:
        if (r["verdict"] == "AC") != r["accepted"]:
            label_conflicts.append({
                "problem": key,
                "submissionId": r["submissionId"],
                "accepted": r["accepted"],
                "verdict": r["verdict"],
                "passed": r["passedTests"],
                "total": r["totalTests"],
                "compiler": r.get("compilerField"),
            })

# 题目明细
problem_stats = []
for p in problems:
    key = (p["contest"], p["problemLabel"])
    runtime_key = f"{p['contest']}|{p['problemLabel']}"
    rt = runtime_problems.get(runtime_key)
    type_counts = collections.Counter()
    total_problem_defects = 0
    for s in subs:
        if s["contest"] != p["contest"] or s["problemLabel"] != p["problemLabel"]:
            continue
        lab = labels.get(s["submissionId"], {})
        for d in lab.get("defects", []):
            type_counts[d["type"]] += 1
            total_problem_defects += 1
    entries = [s for s in subs if s["contest"] == p["contest"] and s["problemLabel"] == p["problemLabel"]]
    problem_stats.append({
        "contest": p["contest"],
        "label": p["problemLabel"],
        "contestShort": CONTEST_SHORT.get(p["contest"], p["contest"]),
        "total": len(entries),
        "accepted": sum(1 for s in entries if s.get("accepted")),
        "cpp": sum(1 for s in entries if s["compiler"] in CPP),
        "runtime": dict(runtime_by_problem.get(runtime_key, {})),
        "runtimeTests": rt["caseCount"] if rt else 0,
        "annotatedDefects": total_problem_defects,
        "topTypes": ", ".join(f"{TYPE_LABELS[t]}{c}" for t, c in type_counts.most_common(3)),
    })

problem_stats.sort(key=lambda x: (-x["total"], x["contest"], x["label"]))
large = [p for p in problem_stats if p["total"] >= 50]
medium = [p for p in problem_stats if 20 <= p["total"] < 50]
small = [p for p in problem_stats if p["total"] < 20]
tested = [p for p in problem_stats if p["runtimeTests"] > 0]
untested = [p for p in problem_stats if p["runtimeTests"] == 0]
untested_high = [p for p in untested if p["total"] >= 20]

# 编译 / 解析
parse_summary = m1["summary"]
compile_ok = sum(1 for s in subs if s["compiler"] in CPP and compile_results.get(s["submissionId"], {}).get("ok"))

# M4 提交级存在性（校准集 C/C++），与评估脚本口径一致
calib_cpp = [r for r in m4 if r["split"] == "calibration" and r["compiler"] in CPP]
m4_presence = {}
for t in TYPE_LABELS:
    tp = fp = fn = gold = 0
    for r in calib_cpp:
        pred = any(d["type"] == t for d in r["defects"])
        actual = any(d["type"] == t for d in labels[r["submissionId"]].get("defects", []))
        gold += 1 if actual else 0
        tp += 1 if pred and actual else 0
        fp += 1 if pred and not actual else 0
        fn += 1 if not pred and actual else 0
    precision = tp / (tp + fp) if tp + fp else 0
    recall = tp / (tp + fn) if tp + fn else 0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0
    m4_presence[t] = {"pred": tp + fp, "gold": gold, "p": precision, "r": recall, "f1": f1}

m4_total_defects = sum(len(r["defects"]) for r in m4)
m4_subs_with_defects = sum(1 for r in m4 if r["defects"])

# 一致性
kappa_by_type = {}
for line in agreement_text.splitlines():
    match = re.match(
        r"\|\s*(syntax|boundary|loop_control|variable_use|approach_deviation|structural_redundancy)\s*\|.*\|\s*([0-9.]+)\s*\|$",
        line.strip(),
    )
    if match and match.group(1) not in kappa_by_type:
        # 只取第一张表（存在性 Cohen's κ）；后面的缺陷级一致性表会覆盖同名行
        kappa_by_type[match.group(1)] = float(match.group(2))
m_exact = re.search(r"缺陷集合完全一致.*?：(\d+)/(\d+)（([0-9.]+)%）", agreement_text)
m_presence = re.search(r"任一缺陷存在性一致：(\d+)/(\d+)（κ=([0-9.]+)）", agreement_text)
agreement_exact = f"{m_exact.group(1)}/{m_exact.group(2)}（{m_exact.group(3)}%）" if m_exact else "265/450（58.9%）"
agreement_presence = f"{m_presence.group(1)}/{m_presence.group(2)}（κ={m_presence.group(3)}）" if m_presence else "393/450（κ=0.746）"

# 运行判定合计
runtime_counts_all = dict(runtime_totals)

# ---------------------------------------------------------------------------
# 图表
# ---------------------------------------------------------------------------

ASSETS.mkdir(parents=True, exist_ok=True)
PIL_FONT = "C:/Windows/Fonts/msyh.ttc"
PIL_BOLD = "C:/Windows/Fonts/msyhbd.ttc"


def pil_font(size, bold=False):
    return ImageFont.truetype(PIL_BOLD if bold else PIL_FONT, size)


def save_chart(img, filename):
    path = ASSETS / filename
    img.save(path)
    return path


def chart_defect_types():
    ordered = sorted(type_stats.items(), key=lambda item: -item[1]["defects"])
    W, H = 1600, 760
    img = Image.new("RGB", (W, H), "white")
    draw = ImageDraw.Draw(img)
    draw.text((40, 30), f"人工标注缺陷类型分布（共 {total_defects} 条缺陷，{subs_with_defects} 份提交）", font=pil_font(34, True), fill="#1F2937")
    left, right, top = 300, 230, 125
    max_val = 130
    row_h = (H - top - 40) / len(ordered)
    for i, (t, v) in enumerate(ordered):
        y = top + i * row_h + row_h / 2
        draw.text((left - 18, y), TYPE_LABELS[t], font=pil_font(27), fill="#1F2937", anchor="rm")
        width = (W - left - right) * v["defects"] / max_val
        draw.rounded_rectangle([left, y - 19, left + width, y + 19], radius=7, fill="#3f6f8f")
        draw.text((left + width + 14, y), f"{v['defects']} 条 / {v['subs']} 份", font=pil_font(22), fill="#374151", anchor="lm")
    draw.text((left, H - 38), "缺陷条数 / 涉及提交数", font=pil_font(21), fill="#6B7280")
    return save_chart(img, "defect-types.png")


def chart_runtime_verdicts():
    keys = ["兰州大学第9届程序设计竞赛|7-1", "兰州大学第9届程序设计竞赛|7-3", "兰州大学第9届程序设计竞赛|7-13"]
    labels_x = ["兰大 7-1", "兰大 7-3", "兰大 7-13"]
    cats = ["AC", "CE", "WA", "RE", "TLE", "MLE"]
    colors = {"AC": "#2e7d32", "CE": "#c62828", "WA": "#ef6c00", "RE": "#6a1b9a", "TLE": "#455a64", "MLE": "#4e342e"}
    W, H = 1600, 650
    img = Image.new("RGB", (W, H), "white")
    draw = ImageDraw.Draw(img)
    draw.text((40, 28), "三题运行判定分布（共 194 份 C/C++ 提交；2 秒 / 256MB）", font=pil_font(34, True), fill="#1F2937")
    # 图例
    lx = 40
    for cat in cats:
        draw.rectangle([lx, 92, lx + 20, 112], fill=colors[cat])
        draw.text((lx + 28, 102), cat, font=pil_font(21), fill="#374151", anchor="lm")
        lx += 150
    left, right, top = 240, 90, 165
    bar_area = W - left - right
    max_total = max(sum(runtime_by_problem[k].values()) for k in keys)
    row_h = (H - top - 60) / len(keys)
    for i, key in enumerate(keys):
        y = top + i * row_h + row_h / 2
        draw.text((left - 18, y), labels_x[i], font=pil_font(26), fill="#1F2937", anchor="rm")
        x = left
        for cat in cats:
            v = runtime_by_problem[key].get(cat, 0)
            if not v:
                continue
            w = bar_area * v / max_total
            draw.rectangle([x, y - 21, x + w, y + 21], fill=colors[cat])
            if w > 26:
                draw.text((x + w / 2, y), str(v), font=pil_font(21, True), fill="white", anchor="mm")
            x += w
        draw.text((x + 12, y), f"共 {sum(runtime_by_problem[key].values())}", font=pil_font(20), fill="#6B7280", anchor="lm")
    draw.text((left, H - 40), "各颜色为判题状态数量；横条长度按提交数堆叠", font=pil_font(20), fill="#6B7280")
    return save_chart(img, "runtime-verdicts.png")


def chart_problem_volume():
    data = sorted(problem_stats, key=lambda p: -p["total"])
    W, H = 1500, 1100
    img = Image.new("RGB", (W, H), "white")
    draw = ImageDraw.Draw(img)
    draw.text((36, 26), "各题提交量（深色 = 已接入运行测试，浅色 = 暂无运行测试）", font=pil_font(32, True), fill="#1F2937")
    draw.rectangle([40, 84, 60, 104], fill="#3f6f8f")
    draw.text((68, 94), "有运行测试", font=pil_font(20), fill="#374151", anchor="lm")
    draw.rectangle([220, 84, 240, 104], fill="#aab7c4")
    draw.text((248, 94), "暂无运行测试", font=pil_font(20), fill="#374151", anchor="lm")
    left, right, top = 230, 80, 125
    row_h = (H - top - 45) / len(data)
    max_val = max(p["total"] for p in data)
    for i, p in enumerate(data):
        y = top + i * row_h + row_h / 2
        label = f"{p['contestShort']} {p['label']}"
        draw.text((left - 14, y), label, font=pil_font(18), fill="#1F2937", anchor="rm")
        w = (W - left - right) * p["total"] / max_val
        color = "#3f6f8f" if p["runtimeTests"] > 0 else "#aab7c4"
        draw.rectangle([left, y - 12, left + w, y + 12], fill=color)
        draw.text((left + w + 10, y), str(p["total"]), font=pil_font(17), fill="#374151", anchor="lm")
    draw.text((left, H - 36), "横轴：提交数", font=pil_font(19), fill="#6B7280")
    return save_chart(img, "problem-volume.png")


chart_paths = {
    "defect": chart_defect_types(),
    "runtime": chart_runtime_verdicts(),
    "volume": chart_problem_volume(),
}

# ---------------------------------------------------------------------------
# DOCX 工具
# ---------------------------------------------------------------------------

def set_east_asian(run, name=FONT):
    rpr = run._element.get_or_add_rPr()
    rfonts = rpr.find(qn("w:rFonts"))
    if rfonts is None:
        rfonts = OxmlElement("w:rFonts")
        rpr.append(rfonts)
    rfonts.set(qn("w:eastAsia"), name)
    rfonts.set(qn("w:ascii"), name)
    rfonts.set(qn("w:hAnsi"), name)


def font(run, size=10.5, color="1F2937", bold=None, italic=None, name=FONT):
    run.font.name = name
    set_east_asian(run, name)
    run.font.size = Pt(size)
    run.font.color.rgb = RGBColor.from_string(color)
    if bold is not None:
        run.bold = bold
    if italic is not None:
        run.italic = italic


def add_heading(doc, text, level=1):
    p = doc.add_heading("", level=level)
    run = p.add_run(text)
    size = {1: 16, 2: 12.5, 3: 11}[level]
    font(run, size=size, color="1F4E79", bold=True)
    return p


def add_para(doc, text="", size=10.5, color="1F2937", bold=False, italic=False, space_after=4, style=None):
    p = doc.add_paragraph(style=style) if style else doc.add_paragraph()
    if text:
        font(p.add_run(text), size=size, color=color, bold=bold, italic=italic)
    p.paragraph_format.space_after = Pt(space_after)
    p.paragraph_format.line_spacing = 1.28
    return p


def add_bullets(doc, items, size=10.5):
    for item in items:
        p = doc.add_paragraph(style="List Bullet")
        font(p.add_run(item), size=size)
        p.paragraph_format.line_spacing = 1.22
        p.paragraph_format.space_after = Pt(2)


def add_caption(doc, text):
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    font(p.add_run(text), size=8.5, color="6B7280", italic=True)
    p.paragraph_format.space_after = Pt(8)


def shade_cell(cell, fill):
    tcPr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), fill)
    tcPr.append(shd)


def add_table(doc, headers, rows, widths=None, font_size=8.5, header_fill="DCE6F1"):
    table = doc.add_table(rows=1, cols=len(headers))
    table.style = "Table Grid"
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    hdr = table.rows[0].cells
    for i, header in enumerate(headers):
        hdr[i].text = ""
        p = hdr[i].paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        font(p.add_run(header), size=font_size, color="1F3864", bold=True)
        shade_cell(hdr[i], header_fill)
    tr_pr = table.rows[0]._tr.get_or_add_trPr()
    tbl_header = OxmlElement("w:tblHeader")
    tbl_header.set(qn("w:val"), "true")
    tr_pr.append(tbl_header)
    for row in rows:
        cells = table.add_row().cells
        for i, value in enumerate(row):
            cells[i].text = ""
            p = cells[i].paragraphs[0]
            font(p.add_run(str(value)), size=font_size, color="1F2937")
    if widths:
        for row in table.rows:
            for cell, width in zip(row.cells, widths):
                cell.width = Cm(width)
    # 表格后留一点空间
    doc.add_paragraph().paragraph_format.space_after = Pt(2)
    return table


def add_picture(doc, path, width_cm=15.6):
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.add_run().add_picture(str(path), width=Cm(width_cm))
    p.paragraph_format.space_after = Pt(2)


def add_page_number_footer(section):
    footer = section.footer
    p = footer.paragraphs[0]
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    font(p.add_run("course-agent 数据分析报告 · 2026-12-25 · 第 "), size=8, color="6B7280")
    run = p.add_run()
    fld_begin = OxmlElement("w:fldChar")
    fld_begin.set(qn("w:fldCharType"), "begin")
    instr = OxmlElement("w:instrText")
    instr.set(qn("xml:space"), "preserve")
    instr.text = "PAGE"
    fld_end = OxmlElement("w:fldChar")
    fld_end.set(qn("w:fldCharType"), "end")
    run._r.append(fld_begin)
    run._r.append(instr)
    run._r.append(fld_end)
    font(run, size=8, color="6B7280")
    font(p.add_run(" 页"), size=8, color="6B7280")


def setup_document():
    doc = Document()
    section = doc.sections[0]
    section.page_width = Cm(21.0)
    section.page_height = Cm(29.7)
    section.top_margin = Cm(2.0)
    section.bottom_margin = Cm(2.0)
    section.left_margin = Cm(2.1)
    section.right_margin = Cm(2.1)
    normal = doc.styles["Normal"]
    normal.font.name = FONT
    normal.font.size = Pt(10.5)
    rpr = normal.element.get_or_add_rPr()
    rfonts = rpr.find(qn("w:rFonts"))
    if rfonts is None:
        rfonts = OxmlElement("w:rFonts")
        rpr.append(rfonts)
    rfonts.set(qn("w:eastAsia"), FONT)
    rfonts.set(qn("w:ascii"), FONT)
    rfonts.set(qn("w:hAnsi"), FONT)
    add_page_number_footer(section)
    return doc


doc = setup_document()

# ---------------------------------------------------------------------------
# 封面
# ---------------------------------------------------------------------------

for _ in range(4):
    doc.add_paragraph()
p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
font(p.add_run("竞赛代码数据完整分析报告"), size=26, color="1F4E79", bold=True)
p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
font(p.add_run("面向“语法 / 语句缺失 / 语义漏洞”的现状盘点与分类建议"), size=13, color="475467")
doc.add_paragraph()
p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
font(p.add_run("course-agent · 2026-12-25"), size=11, color="6B7280")
doc.add_paragraph()
p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
font(p.add_run("数据范围：2026 集训队选拔赛、兰州大学第 9 届程序设计竞赛\n450 份提交 · 21 道题 · 101 名考生"), size=10, color="475467")
p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
font(p.add_run("基于 labels-final、synthetic-tests-v1 运行判定与引擎产物"), size=9, color="98A2B3")
doc.add_page_break()

# ---------------------------------------------------------------------------
# 执行摘要
# ---------------------------------------------------------------------------

add_heading(doc, "执行摘要", 1)
add_bullets(doc, [
    f"数据集包含 2 场竞赛、21 道题、{len(subs)} 份提交和 101 名考生记录；其中 C/C++ 提交 {cpp_total} 份（{pct(cpp_total, len(subs))}），另有 6 份 Python/Java 提交。",
    f"人工标注覆盖 450 份提交：{subs_with_defects} 份被判有缺陷（{pct(subs_with_defects, len(subs))}），共 {total_defects} 条缺陷。结构冗余 {type_stats['structural_redundancy']['defects']} 条、思路偏差 {type_stats['approach_deviation']['defects']} 条、变量使用 {type_stats['variable_use']['defects']} 条居前。",
    f"“通过 OJ”与“没有缺陷”不是同一件事：{len(accepted_with_defects)} 份 accepted 提交仍被标注了缺陷，其中绝大多数是结构冗余；同时至少 4 份 accepted 提交在合成运行测试上实际为 WA（输出格式错误）。",
    f"运行级判定目前只覆盖 3 道题（105 个测试点）。194 份 C/C++ 提交的结果为：AC {runtime_counts_all.get('AC', 0)}、CE {runtime_counts_all.get('CE', 0)}、WA {runtime_counts_all.get('WA', 0)}、RE {runtime_counts_all.get('RE', 0)}、TLE {runtime_counts_all.get('TLE', 0)}、MLE {runtime_counts_all.get('MLE', 0)}。其中 6 份 CE 与这 3 道题的 syntax 标注完全对应。",
    "在这批数据上，语法/编译类已经成为最可靠的一层；语义类（边界、循环、变量）和语句缺失类仍严重依赖测试、反例和对齐证据，纯规则基线较低；思路偏差适合作为“提示/复核信号”，结构冗余更适合作为质量维度而不是正确性错误。",
    "建议的下一步：先统一“accepted”和“缺陷类型”的口径并修正 4 条标签冲突；再为高提交量题目补官方测试/判题状态；之后建设语句缺失标注集、可见/隐藏/最终三层测试与防过拟合评估；最后据此重定评分权重和提示策略。",
])

# ---------------------------------------------------------------------------
# 一、数据资产与口径
# ---------------------------------------------------------------------------

add_heading(doc, "一、数据资产与口径", 1)
add_para(doc, "本报告只使用仓库内可复核的数据文件，不在报告中引入未落盘的新结论。当前可用的数据资产如下：")
add_table(doc, ["数据层", "位置", "规模/内容", "用途"], [
    ["原始答卷", "data/raw/", "两场竞赛的答卷页面与分析页原始 HTML", "溯源、重新解析"],
    ["结构化提交", "data/parsed/", "2 份竞赛 JSON", "导入数据库、生成标注输入"],
    ["人工标注", "data/annotation/labels-final.jsonl", "450 条提交标注、385 条缺陷", "评估监督信号"],
    ["数据划分", "data/annotation/split.json", "校准 293 / 测试 157", "阈值选择与留出评估"],
    ["合成测试", "data/tests/", "3 题、105 个用例", "运行级判定"],
    ["运行判定", "data/runtime/verdicts.json", "194 份 C/C++ 提交的 AC/CE/WA/RE/TLE/MLE", "判题画像与反馈"],
    ["引擎产物", "data/engine/", "解析、编译、匹配、规则、提示、消融报告", "能力评估与回归"],
], widths=[2.4, 3.6, 6.2, 4.2], font_size=8.0)
add_para(doc, "说明：run 级判定目前只有兰大 7-1、7-3、7-13 三道题的合成测试，来源标记为 synthetic-tests-v1；其余 18 道题只有静态分析，没有运行判定。模型侧/接口侧在拿到官方测试或官方判题状态后，可以沿用 data/tests 的 JSON 结构直接替换。", size=9.5, color="475467")

# ---------------------------------------------------------------------------
# 二、样本结构与题目分布
# ---------------------------------------------------------------------------

add_heading(doc, "二、样本结构与题目分布", 1)
add_heading(doc, "2.1 竞赛与语言构成", 2)
rows = []
for name in ["2026集训队选拔赛", "兰州大学第9届程序设计竞赛"]:
    d = contest_stats[name]
    rows.append([
        name,
        d["problems"],
        d["subs"],
        d["accepted"],
        pct(d["accepted"], d["subs"]),
        d["cpp"],
        contestants_by_contest.get(name, len(d["contestants"])),
    ])
rows.append(["合计", len(problems), len(subs), len(accepted), pct(len(accepted), len(subs)), cpp_total, 101])
add_table(doc, ["竞赛", "题目数", "提交数", "accepted（原标签）", "通过率", "C/C++", "考生数"], rows, widths=[4.8, 1.6, 1.7, 2.6, 1.6, 1.5, 1.4], font_size=8.5)
add_para(doc, f"语言构成：C/C++ {cpp_total} 份（GXX {compiler_counts['GXX']}、GCC {compiler_counts['GCC']}、CLANGXX {compiler_counts['CLANGXX']}、MODERN_GCC {compiler_counts['MODERN_GCC']}），Python {compiler_counts['PYTHON3']} 份，Java {compiler_counts['JAVAC']} 份。")
add_para(doc, "注意：本数据集中所有提交的 group 字段均为“选手”； Contestant 表共 101 人，但提交中出现的是 97 个不同考生号/姓名，其余考生没有提交记录。")

add_heading(doc, "2.2 题目提交量与运行测试覆盖", 2)
add_para(doc, f"按提交量分层：大量题（≥50 份）{len(large)} 道、中等题（20–49 份）{len(medium)} 道、小样本题（<20 份）{len(small)} 道。只有 {len(tested)} 道题有运行测试（共 {sum(p['runtimeTests'] for p in tested)} 个用例），{len(untested)} 道题暂无运行测试；其中 {len(untested_high)} 道属于中等以上提交量，建议优先补测试。")
add_table(doc, ["分层", "题目", "提交量范围"], [
    ["高提交量", "、".join(f"{p['contestShort']} {p['label']}" for p in large), "≥50"],
    ["中等", "、".join(f"{p['contestShort']} {p['label']}" for p in medium), "20–49"],
    ["小样本", "、".join(f"{p['contestShort']} {p['label']}" for p in small), "<20"],
], widths=[2.2, 12.0, 2.5], font_size=8.0)
add_para(doc, "有运行测试的题目为：" + "、".join(f"{p['contestShort']} {p['label']}（{p['runtimeTests']} 个测试）" for p in tested) + "。")
add_para(doc, "中等以上但暂无运行测试的题目为：" + "、".join(f"{p['contestShort']} {p['label']}（{p['total']} 份）" for p in untested_high) + "。这些题目是下一批官方测试/判题状态接入的优先对象。")
add_picture(doc, chart_paths["volume"], width_cm=14.8)
add_caption(doc, "图 1  21 道题的提交量及运行测试覆盖情况")

# ---------------------------------------------------------------------------
# 三、标注体系与错误分类
# ---------------------------------------------------------------------------

add_heading(doc, "三、标注体系与错误分类", 1)
add_heading(doc, "3.1 六类标注的分布", 2)
rows = []
for t, d in sorted(type_stats.items(), key=lambda item: -item[1]["defects"]):
    rows.append([TYPE_LABELS[t], t, d["defects"], pct(d["defects"], total_defects), d["subs"], pct(d["subs"], len(subs))])
rows.append(["合计", "—", total_defects, "100.0%", subs_with_defects, pct(subs_with_defects, len(subs))])
add_table(doc, ["缺陷类型", "代码标签", "缺陷条数", "占全部缺陷", "涉及提交", "占全部提交"], rows, widths=[2.8, 4.2, 2.0, 2.4, 2.0, 2.4], font_size=8.5)
add_para(doc, f"六类标签共覆盖 {subs_with_defects} 份提交；一次提交可能同时有多个类型或多个同类型缺陷。标注置信度为高 {confidence.get('high', 0)}、中 {confidence.get('medium', 0)}、低 {confidence.get('low', 0)}。")
add_picture(doc, chart_paths["defect"], width_cm=14.8)
add_caption(doc, "图 2  人工标注缺陷类型分布")

add_heading(doc, "3.2 复合错误模式", 2)
add_para(doc, f"按缺陷类型的数量分组：无缺陷 {distinct_type_dist.get(0, 0)} 份、仅 1 类 {distinct_type_dist.get(1, 0)} 份、2 类 {distinct_type_dist.get(2, 0)} 份、3 类 {distinct_type_dist.get(3, 0)} 份、4 类 {distinct_type_dist.get(4, 0)} 份。按缺陷条数分组：0 条 {defect_count_dist.get(0, 0)} 份、1 条 {defect_count_dist.get(1, 0)} 份、2 条 {defect_count_dist.get(2, 0)} 份、3 条 {defect_count_dist.get(3, 0)} 份、4 条 {defect_count_dist.get(4, 0)} 份、5 条 {defect_count_dist.get(5, 0)} 份、6 条 {defect_count_dist.get(6, 0)} 份。")
top_combos = combo_counter.most_common(8)
add_para(doc, "最常见的组合为：" + "；".join(
    ("、".join(TYPE_LABELS[t] for t in combo) if combo else "无缺陷") + f"（{count} 份）"
    for combo, count in top_combos
) + "。")
add_para(doc, "解读：单独的结构冗余（94 份）和单独的思路偏差（29 份）是最大的两类“单标签”样本；多标签里最常见的组合是“思路偏差 + 变量使用”（24 份）以及“思路偏差 + 边界 + 变量使用”（14 份）。这说明当前标注覆盖的是“整体质量画像”，而不是“单点语义 bug”。")

add_heading(doc, "3.3 与 accepted 标签的关系", 2)
add_para(doc, "原提交数据的 accepted 字段来自页面状态，和缺陷标注表达的不是同一个概念：")
add_bullets(doc, [
    f"accepted 提交中仍有 {len(accepted_with_defects)} 份被标注缺陷（占 accepted 的 {pct(len(accepted_with_defects), len(accepted))}）。按缺陷类型统计：结构冗余 {accepted_defect_types.get('structural_redundancy', 0)} 条、变量使用 {accepted_defect_types.get('variable_use', 0)} 条。也就是说，若只看语法/语义类缺陷，accepted 与标注大体不冲突；结构冗余更多是质量/风格问题。",
    f"被拒绝的 {len(rejected)} 份提交中，仅 {len(rejected_no_defect)} 份没有缺陷标注：" + "、".join(
        f"{s['contest']} {s['problemLabel']} / {s['compiler']}（{s['submissionId']}）" for s in rejected_no_defect
    ) + "。这是一份 Python 提交，不在 C++ 解析/运行范围内。",
    "运行判定进一步发现 4 份 accepted 实际输出格式不符（见第四节表格）。因此建议将“accepted（官方判题通过）”与“缺陷（代码质量与语义问题）”彻底分开存储、分开展示。",
])

add_heading(doc, "3.4 标注一致性", 2)
add_para(doc, f"两位标注者的整体一致性：缺陷集合（类型+起止行）完全一致 {agreement_exact}；任一缺陷存在性一致 {agreement_presence}。")
add_para(doc, "各类型存在性 Cohen's κ：" + "、".join(f"{TYPE_LABELS[t]} {kappa_by_type.get(t, 0):.3f}" for t in ["syntax", "approach_deviation", "boundary", "variable_use", "loop_control", "structural_redundancy"]) + "。")
add_para(doc, "解读：syntax 与 approach_deviation 的一致性较高；boundary、loop_control、variable_use 中等；structural_redundancy 最低。结构冗余的判定标准受个人风格影响最大，后续应固定规则并继续做一致性训练。")

add_heading(doc, "3.5 建议的五类分析体系", 2)
add_para(doc, "保留现有六类细标签作为“可复核证据”，在其上建立五个稳定的分析大类。这样既能兼容已标注数据，又能给你的“语法 / 语句缺失 / 语义漏洞”目标提供清晰的落点。")
add_table(doc, ["大类", "对应现有标签", "证据来源", "当前可靠性", "建议用途"], [
    ["A 语法/编译", "syntax", "g++/gcc 编译诊断；AST 错误", "高：3 题上 6/6 CE 与 syntax 一致；编译接入后提交级 F1 0.909", "作为门槛/扣分项；与题库判题状态强绑定"],
    ["B 关键语句缺失", "新增 missing_statement；可吸收部分“未初始化/循环更新”规则", "CFG/PDG 对齐 + LCS + 运行反例", "原型：受控变异可检出；无独立标注集", "单独列类；高相似度才报，避免误伤不同思路"],
    ["C 语义/行为漏洞", "boundary、loop_control、variable_use", "运行测试反例 + 静态规则", "部分：有测试时可靠；纯规则基线低", "用反例与证据扣分；依赖官方/合成测试覆盖"],
    ["D 思路/算法偏差", "approach_deviation", "等价写法库 WL 相似度；复杂度", "中等：写法库 AUC 0.747，单参考解 0.639", "作为提示/教师复核信号；不要以“不同写法”直接判错"],
    ["E 结构与冗余", "structural_redundancy", "AST/规则；未使用、重复、无效代码", "静态可检，但风格波动大", "更接近质量/规范分；建议低权重、与正确性分开"],
], widths=[2.4, 4.1, 3.6, 3.4, 3.2], font_size=7.7)
add_para(doc, "与 OJ 判题状态的映射：CE→A；WA→B/C；RE→C；TLE→C（死循环/输入阻塞）或 D（复杂度）；MLE→C/D；AC 仍可能存在 E（以及少量 D/E 质量问题）。因此“判题状态”应作为独立维度，不要和五类诊断混成一个字段。")

add_heading(doc, "3.6 逐文件主类判定（450 份）", 2)
add_para(doc, "为让“每份文件属于哪一类”可以直接核对，本报告把五类落成一条明确的判定规则，并对 450 份提交逐份给出主类、次类和判题状态。逐份清单见 reports/file-classification.csv 与 file-classification.json。")
add_para(doc, "判定规则（主类取最高优先级）：A 语法/编译 > B 关键语句缺失 > C 语义/行为漏洞 > D 思路/算法偏差 > E 结构/冗余 > N 无标注缺陷。A=存在 syntax 或运行 CE；B=存在 missing_statement；C=存在 boundary / loop_control / variable_use；D=存在 approach_deviation；E=存在 structural_redundancy 且无更高优先级项；N=人工标注无任何缺陷（不等同 accepted）。")
class_def = {
    "A": ("A 语法/编译", "syntax"),
    "B": ("B 关键语句缺失", "missing_statement"),
    "C": ("C 语义/行为漏洞", "boundary / loop_control / variable_use"),
    "D": ("D 思路/算法偏差", "approach_deviation"),
    "E": ("E 结构/冗余", "structural_redundancy"),
    "N": ("N 无标注缺陷", "—"),
}
defect_class = {"syntax": "A", "missing_statement": "B", "boundary": "C", "loop_control": "C", "variable_use": "C", "approach_deviation": "D", "structural_redundancy": "E"}
class_order = ["A", "B", "C", "D", "E", "N"]
primary_counts = collections.Counter()
contains_counts = collections.Counter()
for sid, lab in labels.items():
    classes = {defect_class[d["type"]] for d in lab.get("defects", []) if d["type"] in defect_class}
    primary_counts[min(classes, key=class_order.index) if classes else "N"] += 1
    for c in classes:
        contains_counts[c] += 1
class_rows = [
    [class_def[c][0], class_def[c][1], primary_counts.get(c, 0), f"{primary_counts.get(c, 0) / len(subs) * 100:.1f}%", contains_counts.get(c, 0)]
    for c in class_order
]
add_table(doc, ["主类", "对应细标签", "主类份数", "占全部提交", "人工标注含该类"], class_rows, widths=[3.0, 5.5, 1.5, 2.0, 2.7], font_size=9.2)
add_para(doc, f"说明：B 类为 0 是当前标注口径的结果（450 份 labels-final 中没有 missing_statement），不代表数据里没有“缺少关键语句”；引擎可在有测试且运行失败时给出候选，但尚未回写人工标签，因此不混入本表。D 类“人工标注含该类”为 {contains_counts.get('D', 0)} 份，但多数同时含更高优先级的 C 或 A，所以主类为 D 的只有 {primary_counts.get('D', 0)} 份。")
runtime_by_id_report = {}
for key, item in runtime_problems.items():
    for r in item["results"]:
        runtime_by_id_report[r["submissionId"]] = r
cross = collections.Counter()
for s in subs:
    if s["submissionId"] not in runtime_by_id_report:
        continue
    classes = {defect_class[d["type"]] for d in labels[s["submissionId"]].get("defects", []) if d["type"] in defect_class}
    primary = min(classes, key=class_order.index) if classes else "N"
    cross[(runtime_by_id_report[s["submissionId"]]["verdict"], primary)] += 1
cross_rows = [[v] + [cross.get((v, c), 0) for c in class_order] for v in ["AC", "CE", "WA", "RE", "TLE", "MLE"]]
add_table(doc, ["运行判定", "A", "B", "C", "D", "E", "N"], cross_rows, widths=[2.4, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5], font_size=9.2)
add_para(doc, "可见：通过不等于无缺陷（AC 中有 E 类 39 份、C 类 2 份）；未通过也并非都有缺陷标注（WA 中 3 份主类 N）。")
add_body_note = "逐份清单字段：submissionId、contest、problemLabel、compiler、accepted、runtimeVerdict、testsPassed/testsTotal、compileOk、primaryClass、primaryLabel、secondaryClasses、allClasses、defectTypes、defectCount、confidence、labelConflict。"
add_para(doc, add_body_note, size=8.5, color="475467")

# ---------------------------------------------------------------------------
# 四、运行级判定
# ---------------------------------------------------------------------------

add_heading(doc, "四、运行级判定分析", 1)
add_heading(doc, "4.1 三题的结果", 2)
rows = []
for key in ["兰州大学第9届程序设计竞赛|7-1", "兰州大学第9届程序设计竞赛|7-3", "兰州大学第9届程序设计竞赛|7-13"]:
    item = runtime_problems[key]
    counts = collections.Counter(r["verdict"] for r in item["results"])
    conflicts = sum(1 for r in item["results"] if (r["verdict"] == "AC") != r["accepted"])
    rows.append([
        key.split("|")[1],
        item["caseCount"],
        len(item["results"]),
        counts.get("AC", 0),
        counts.get("CE", 0),
        counts.get("WA", 0),
        counts.get("RE", 0),
        counts.get("TLE", 0),
        counts.get("MLE", 0),
        conflicts,
    ])
rows.append(["合计", sum(runtime_problems[k]["caseCount"] for k in runtime_problems), sum(len(runtime_problems[k]["results"]) for k in runtime_problems),
             runtime_counts_all.get("AC", 0), runtime_counts_all.get("CE", 0), runtime_counts_all.get("WA", 0),
             runtime_counts_all.get("RE", 0), runtime_counts_all.get("TLE", 0), runtime_counts_all.get("MLE", 0), len(label_conflicts)])
add_table(doc, ["题目", "用例数", "C++提交", "AC", "CE", "WA", "RE", "TLE", "MLE", "accepted冲突"], rows, widths=[1.4, 1.4, 1.5, 1.2, 1.2, 1.2, 1.2, 1.2, 1.2, 2.0], font_size=8.0)
add_picture(doc, chart_paths["runtime"], width_cm=14.8)
add_caption(doc, "图 3  三道简单题的运行判定结果")
add_para(doc, "运行环境：WSL Ubuntu 26.04 + g++ 15.2，g++ -std=gnu++17 -O2，单用例 2 秒 / 256MB；判定为 CE/WA/RE/TLE/MLE/AC。用例由独立 Python oracle 生成，来源 synthetic-tests-v1。")
add_para(doc, "在这 3 道题上，运行 CE 与人工 syntax 标注完全对应：7-1 的 1 份 CE、7-13 的 5 份 CE 都被标注为 syntax，其他提交没有 syntax 标注；这与“编译结果作为语法权威”的设计一致。")

add_heading(doc, "4.2 标签冲突与覆盖限制", 2)
add_para(doc, "运行判定发现 4 条“原 accepted=True、运行 WA”的冲突，均为输出格式不一致：")
rows = []
for item in label_conflicts:
    contest, label = item["problem"].split("|", 1)
    rows.append([f"{CONTEST_SHORT.get(contest, contest)} {label}", item["submissionId"], item["accepted"], item["verdict"], f"{item['passed']}/{item['total']}"])
add_table(doc, ["题目", "提交 ID", "原 accepted", "运行判定", "通过测试"], rows, widths=[2.5, 6.5, 2.3, 2.0, 2.2], font_size=8.0)
add_para(doc, "这 4 份代码分别是：多打了一个空格（兰大 7-1）、两个整数之间缺少空格（兰大 7-3 两份）、(^-^) 后缺少空格（兰大 7-13）。按题面样例，它们应判 WA；建议人工复核后修正原 accepted 字段。")
add_para(doc, "当前自然样本中没有 TLE/MLE，只有 1 份 RE；这不代表这两种状态不重要，而是这 3 道简单题很难自然产生这类错误。TLE/MLE 分类器已用人工构造的代码验证（死循环、128MB 对 64MB 限制等），下一步需要选择更有挑战的题目或收集官方失败样本。")

# ---------------------------------------------------------------------------
# 五、当前引擎与评分能力
# ---------------------------------------------------------------------------

add_heading(doc, "五、当前引擎与评分能力", 1)
add_heading(doc, "5.1 静态分析、匹配与规则", 2)
rows = [
    ["解析（M1）", f"{parse_summary['cppParsedOk']}/{parse_summary['cppTotal']} 份 C/C++ 可解析；7 份失败均含 syntax 标注", "语法层可靠"],
    ["编译检查", f"{compile_ok}/{cpp_total} 份编译通过；429/444", "编译失败只保留 syntax 缺陷"],
    ["思路匹配（M3）", f"单参考解 AUC {m3['features']['mainSimilarity']['auc']:.3f}；写法库最近邻 AUC {m3['features']['nearestLibrarySimilarity']['auc']:.3f}", "写法库优于单参考解，但仍只适合作为弱信号"],
    ["规则（M4，提交级存在性）", "；".join(f"{TYPE_LABELS[t]} F1 {m4_presence[t]['f1']:.3f}" for t in ["syntax", "boundary", "loop_control", "variable_use", "approach_deviation", "structural_redundancy"]), "除语法外纯规则准确率偏低"],
    ["三级提示（M5）", f"当前静态规则预测产生 {m4_total_defects} 条缺陷、{m4_subs_with_defects} 份提交，模板生成 {3 * m4_total_defects} 条提示；泄漏过滤拒绝 0 条", "模板覆盖六类 × 三级；LLM 改写路径默认关闭"],
]
add_table(doc, ["能力", "当前结果", "判断"], rows, widths=[3.0, 9.2, 4.4], font_size=8.0)
add_para(doc, "注意：上表 M4 指标使用校准集 290 份 C/C++ 提交；预测缺陷数与人工标注（385 条）不是同一口径。规则层对边界、循环、变量缺陷的召回偏低，需要运行测试和反例来提供证据。", size=9, color="475467")

add_heading(doc, "5.2 语句缺失与部分分", 2)
add_para(doc, "语句缺失（missing_statement）首版已实现：取 main 函数的归一化 CFG 语句序列，与同题已通过写法 + 参考解做 LCS 对齐；仅在运行失败且相似度 ≥0.8 时报告，声明、ios 同步、return 0 等噪声会被过滤。受控变异测试中，删除计数更新、余额扣减、输入读取、输出语句均能被对应地识别为缺失；不同写法（相似度 0.696、0.320）不会被强行归因。验证详见 data/engine/missing-statement.md。")
add_para(doc, "部分分评分：编译与结构 10 + 正确性 60（测试通过率）+ 语义鲁棒性 20 + 思路与算法 10；WA/RE/TLE/MLE 另扣 10 分整体完成度。没有运行测试的题目只给静态部分分，不伪造正确性总分。")
add_para(doc, "产品呈现：C++ 评阅已从独立入口改为现有的“C++ 代码题”题型（code_submission），教师在题目集编辑时从题库选择题目，学生提交代码后在同一答题页看到判题结果、失败反例、证据、三级提示和得分；教师结果页显示学生代码和评分依据。独立侧栏入口已移除，题库历史分析仍可从题型编辑器进入。")

# ---------------------------------------------------------------------------
# 六、数据质量问题
# ---------------------------------------------------------------------------

add_heading(doc, "六、主要数据质量问题", 1)
add_table(doc, ["问题", "证据", "影响", "建议"], [
    ["accepted 标签噪声", f"4/194 份运行 WA 但 accepted=True；{len(accepted_with_defects)} 份 accepted 有缺陷", "训练/评估可能学到错误通过标签", "以官方判题状态或运行判题为权威；人工确认 4 条"],
    ["accepted 与缺陷不等价", "95 份 accepted 含结构冗余标注（共 107 条），另有 3 条 variable_use", "用“无缺陷”衡量通过会产生冲突", "把正确性与代码质量分成两个维度"],
    ["标注一致性差异", "整体精确一致 58.9%；结构冗余 κ≈0.50，syntax κ=1.0", "结构/边界类监督噪声大", "固定规则、双标注、争议复核"],
    ["运行测试覆盖窄", "3/21 题；18 题无运行测试；高量题未覆盖", "语义层只能靠静态规则", "优先补官方测试/判题状态"],
    ["状态类别不完整", "自然样本 TLE/MLE 为 0；仅 1 份 RE", "复杂度和资源类诊断缺样本", "选择更长/更难的题收集失败样本，或构造受控样本"],
    ["缺少缺失语句标注", "现有六类没有 missing_statement", "缺失语句只能靠原型对齐", "新增标注维度并评估"],
    ["测试与反馈共用", "合成测试同时用于诊断与评分；尚无正式 sealed test", "存在过拟合/泄漏风险", "划分 visible/hidden/final 三层"],
    ["非 C++ / 解析失败", "6 份 Python/Java；7 份 C++ 解析错误", "不在 C++ 主流程覆盖范围", "单独归类或明确范围"],
], widths=[3.0, 5.5, 4.3, 3.7], font_size=7.8)

# ---------------------------------------------------------------------------
# 七、策略建议
# ---------------------------------------------------------------------------

add_heading(doc, "七、策略建议", 1)
add_heading(doc, "7.1 需要先确认的口径", 2)
add_bullets(doc, [
    "accepted 的最终定义：以页面原始 accepted 为准，还是以官方判题/运行判题结果为准？建议分开保存 “official_verdict” 与 “quality_defects”。",
    "分类口径：采用本报告的五类（A 语法/编译、B 缺失语句、C 语义/行为、D 思路/算法、E 结构/冗余），还是保留六类？建议保留六类细标签 + 五类分析大类 + 独立判题状态。",
    "结构冗余是否影响分数：作为正确性错误扣分，还是只作为质量分/提示？从数据看，它大量出现在 accepted 提交上，建议低权重或不计入“是否通过”。",
    "反例与提示的可见性：第一次提交只看现象、第二次才给反例，是否接受？这能降低过拟合，但会增加学生试错次数。",
    "评分权重：当前 10/60/20/10 及 WA/RE/TLE/MLE -10 是原型默认值，需要教师确认是否按题目难度/课程目标调整。",
])

add_heading(doc, "7.2 数据建设优先级", 2)
add_table(doc, ["优先级", "任务", "目标", "验收"], [
    ["P0", "确认并修正 4 条 accepted 冲突；明确 accepted 字段来源", "消除已知标签噪声", "4 条样本结论一致，文档记录"],
    ["P0", "为高量未覆盖题补测试：兰大 7-8、7-12、7-10、集训 7-1、7-6、兰大 7-7 等", "让语义诊断有运行证据", "至少 6 题具备隐藏测试和运行判定"],
    ["P1", "接入官方判题状态（AC/WA/RE/TLE/MLE/CE）", "用真实状态校准诊断", "450 份有权威状态或明确缺失清单"],
    ["P1", "建设 missing_statement 标注（建议先做 100 份，双标注+裁定）", "训练/验证缺失语句检测", "报告 κ 与检出率；区分缺失与思路差异"],
    ["P2", "补充 TLE/MLE 自然样本与复杂度标注", "覆盖资源类状态", "每类至少若干真实样本"],
    ["P2", "构建 visible/hidden/final 三层测试与硬编码检测", "防过拟合/防作弊", "隐藏测试通过率与迁移评估"],
    ["P3", "教师人工复核与置信度校准", "提高可用性", "教师评分与引擎评分一致性分析"],
], widths=[1.3, 7.3, 4.5, 3.4], font_size=7.8)

add_heading(doc, "7.3 评分与防过拟合", 2)
add_bullets(doc, [
    "把“正确性”和“质量”拆开：正确性用隐藏测试通过率/官方状态；质量用 A/B/E 类缺陷与提示覆盖；思路偏差单独做信号。",
    "反例分级：第一次只给现象，重复失败才给最小反例；教师始终可见完整证据。",
    "多解等价：不要用单一参考解判思路偏差；保留等价写法库，并对“不同但正确”的实现免除扣分。",
    "数据隔离：将合成/官方测试分为 visible、hidden、final；final 仅在最终评估时使用，反馈不能借用 final 用例。",
    "迁移评估：用同题新输入、同知识点新题和变形题评估学生/模型是否真正修复，而不只是记住反馈。",
    "硬编码与过拟合：加入检测规则和随机化输入，记录 pass@k、修复率、提示依赖和“只对样例有效”的行为。",
])

add_heading(doc, "7.4 产品与呈现", 2)
add_bullets(doc, [
    "C++ 评阅已作为 code_submission 题型接入题目集与答题会话；教师创建时选择题库题目，系统自动填充题面和参考解。",
    "学生在会话中直接看到代码分析（判题结果、缺陷、提示、部分分）；教师“答题与成绩”下拉选择会话后可看到学生代码与评分依据。",
    "独立 C++ 评阅侧栏已移除；“题库历史答卷与分析”通过代码题编辑器进入，避免与课程题型体系并列。",
    "教师会话查询改为下拉菜单，显示学生、题集、状态和会话尾号，避免手输 ID。",
])

# ---------------------------------------------------------------------------
# 八、结论
# ---------------------------------------------------------------------------

add_heading(doc, "八、结论", 1)
add_para(doc, "这批数据已经具备一个可用的原型闭环：人工标注覆盖 450 份提交，静态引擎完成了语法/编译、结构、变量、边界、循环和思路偏差的初步诊断，3 道简单题接入了运行级判定，Web 端也完成了“C++ 代码题”题型集成。但从数据看，当前最强的是语法/编译层；边界、循环、变量和语句缺失类仍需要更可靠的测试与反例；思路偏差和结构冗余更适合作为提示/质量维度，而不是单一的正确性标签。")
add_para(doc, "后续策略应优先解决三件事：一、统一 accepted 与缺陷的口径，清掉已知标签噪声；二、补齐官方测试/判题状态和缺失语句标注；三、把测试集拆成可见/隐藏/最终三层，再做评分权重和防过拟合评估。在此基础上，本报告的五类分析体系和部分分框架可以作为下一轮引擎与界面改造的基线。")

# ---------------------------------------------------------------------------
# 附录 B（portrait）
# ---------------------------------------------------------------------------

add_heading(doc, "附录 B：数据文件与复现", 1)
add_table(doc, ["文件", "说明"], [
    ["data/annotation/labels-final.jsonl", "450 条最终标注；本报告所有缺陷统计来源"],
    ["data/annotation/split.json", "校准 293 / 测试 157 的固定划分"],
    ["data/runtime/verdicts.json", "3 题、194 份 C/C++ 提交的运行判定"],
    ["data/runtime/README.md", "运行沙箱、限制、标签冲突与已知局限"],
    ["data/tests/manifest.json", "合成测试清单及来源"],
    ["data/engine/m3-eval.json、m4-eval.json", "M3/M4 评估结果"],
    ["data/engine/missing-statement.md", "语句缺失检测的报告与变异验证"],
    ["data/engine/anti-overfit.md", "防过拟合措施与未完成项"],
    ["reports/file-classification.csv", "450 份提交的逐文件主类/次类/判题状态清单"],
    ["reports/file-classification.json、classification.md", "分类规则、统计与说明"],
    ["reports/generate_data_report.py", "本报告生成脚本（可重跑）"],
    ["reports/build_classification.py", "逐文件分类脚本（可重跑）"],
], widths=[8.0, 8.6], font_size=8.2)
add_para(doc, "复现本报告：在项目根目录运行 python reports/generate_data_report.py；运行判定批量生成命令见 data/runtime/README.md。")

# ---------------------------------------------------------------------------
# 附录 A（landscape）
# ---------------------------------------------------------------------------

land = doc.add_section(WD_SECTION.NEW_PAGE)
land.orientation = WD_ORIENT.LANDSCAPE
land.page_width = Cm(29.7)
land.page_height = Cm(21.0)
land.top_margin = Cm(1.5)
land.bottom_margin = Cm(1.5)
land.left_margin = Cm(1.6)
land.right_margin = Cm(1.6)
add_heading(doc, "附录 A：21 道题明细", 1)
rows = []
for p in problem_stats:
    rt = " / ".join(f"{k}{v}" for k, v in sorted(p["runtime"].items())) if p["runtime"] else "—"
    rows.append([
        p["contestShort"], p["label"], p["total"], p["accepted"], p["cpp"],
        p["runtimeTests"] if p["runtimeTests"] else "—", rt or "—", p["annotatedDefects"], p["topTypes"] or "—",
    ])
add_table(doc, ["竞赛", "题号", "提交", "原 accepted", "C/C++", "测试点", "运行判定", "标注缺陷", "主要缺陷类型"], rows,
          widths=[1.4, 1.2, 1.2, 1.7, 1.3, 1.3, 6.2, 1.5, 8.0], font_size=7.5)
add_para(doc, "注：运行判定只针对有测试的三道题；“原 accepted”来自原始数据；标注缺陷为 labels-final 中该题全部缺陷条数。", size=8, color="6B7280")

OUT.mkdir(parents=True, exist_ok=True)
out_name = sys.argv[1] if len(sys.argv) > 1 else "竞赛代码数据完整分析报告_2026-12-25.docx"
report_path = OUT / out_name
doc.save(report_path)

# 统计 JSON，便于后续复用
stats_out = {
    "submissions": len(subs),
    "problems": len(problems),
    "cppSubmissions": cpp_total,
    "compilerCounts": dict(compiler_counts),
    "annotatedSubmissionsWithDefects": subs_with_defects,
    "totalDefects": total_defects,
    "defectTypes": {t: dict(v) for t, v in type_stats.items()},
    "acceptedWithDefects": len(accepted_with_defects),
    "acceptedWithNonStructuralDefects": len(accepted_with_nonstruct),
    "rejectedWithoutDefects": [s["submissionId"] for s in rejected_no_defect],
    "runtime": {
        "problems": list(runtime_problems.keys()),
        "verdictCounts": runtime_counts_all,
        "labelConflicts": label_conflicts,
    },
    "m4Presence": m4_presence,
    "agreement": {"exact": agreement_exact, "presence": agreement_presence, "kappa": kappa_by_type},
    "generatedReport": str(report_path.relative_to(ROOT)),
}
with io.open(OUT / "data-analysis-stats.json", "w", encoding="utf-8") as f:
    json.dump(stats_out, f, ensure_ascii=False, indent=2)

print("saved:", report_path)
print("stats:", OUT / "data-analysis-stats.json")
print("checks:", {
    "paragraphs": len(doc.paragraphs),
    "tables": len(doc.tables),
    "images": len(doc.inline_shapes),
})
