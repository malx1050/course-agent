# -*- coding: utf-8 -*-
"""生成橙色主题、内容加密版的《竞赛代码数据完整分析报告》PPT（26 页）。

运行：python reports/build_orange_deck.py
"""

from __future__ import annotations

import collections
import io
import json
import sqlite3
from pathlib import Path

from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.enum.chart import XL_CHART_TYPE, XL_LABEL_POSITION, XL_LEGEND_POSITION
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.util import Inches, Pt

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
OUT = ROOT / "reports"
CPP = {"GXX", "GCC", "CLANGXX", "MODERN_GCC"}

# ---- 橙色主题 ----
ORANGE = RGBColor(0xF9, 0x73, 0x16)
ORANGE_MID = RGBColor(0xFB, 0x92, 0x3C)
ORANGE_LIGHT = RGBColor(0xFD, 0xBA, 0x74)
ORANGE_PALE = RGBColor(0xFE, 0xD7, 0xAA)
ORANGE_LIGHTER = RGBColor(0xFF, 0xED, 0xD5)
ORANGE_DARK = RGBColor(0xC2, 0x41, 0x0C)
ORANGE_DEEP = RGBColor(0x7C, 0x2D, 0x12)
ORANGE_BROWN = RGBColor(0x9A, 0x34, 0x12)
CREAM = RGBColor(0xFF, 0xFB, 0xF6)
PALE = RGBColor(0xFF, 0xF7, 0xED)
WHITE = RGBColor(0xFF, 0xFF, 0xFF)
INK = RGBColor(0x1F, 0x29, 0x37)
INK2 = RGBColor(0x47, 0x54, 0x67)
MUTED = RGBColor(0x98, 0xA2, 0xB3)
LINE = RGBColor(0xF1, 0xDF, 0xD0)
WARM_GRAY = RGBColor(0xD6, 0xD3, 0xD1)
MONO = "Consolas"
FONT = "Microsoft YaHei"

TYPE_LABELS = {
    "syntax": "语法/编译",
    "boundary": "边界处理",
    "loop_control": "循环控制",
    "variable_use": "变量使用",
    "approach_deviation": "思路偏差",
    "structural_redundancy": "结构冗余",
    "missing_statement": "语句缺失",
}
CONTEST_SHORT = {"2026集训队选拔赛": "集训队", "兰州大学第9届程序设计竞赛": "兰大"}
VERDICT_COLORS = {
    "AC": ORANGE,
    "CE": ORANGE_BROWN,
    "WA": ORANGE_MID,
    "RE": RGBColor(0x78, 0x71, 0x6C),
    "TLE": RGBColor(0xA8, 0xA2, 0x9E),
    "MLE": RGBColor(0x57, 0x53, 0x4E),
}


def load_json(path: Path):
    with io.open(path, encoding="utf-8") as f:
        return json.load(f)


def load_jsonl(path: Path):
    with io.open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


# ---------------------------------------------------------------------------
# 数据
# ---------------------------------------------------------------------------

stats = load_json(OUT / "data-analysis-stats.json")
subs = load_jsonl(DATA / "annotation" / "submissions.jsonl")
labels = {x["submissionId"]: x for x in load_jsonl(DATA / "annotation" / "labels-final.jsonl")}
problems = load_json(DATA / "annotation" / "problems.json")
runtime = load_json(DATA / "runtime" / "verdicts.json")
m1 = load_json(DATA / "engine" / "m1-stats.json")
m3 = load_json(DATA / "engine" / "m3-eval.json")["calibration"]
m4 = load_json(DATA / "engine" / "m4-defects.json")["records"]
compile_results = load_json(DATA / "engine" / "compile-results.json")["records"]

total_subs = stats["submissions"]
total_defects = stats["totalDefects"]
subs_with_defects = stats["annotatedSubmissionsWithDefects"]
cpp_total = stats["cppSubmissions"]
type_stats = stats["defectTypes"]
m4_presence = stats["m4Presence"]
label_conflicts = stats["runtime"]["labelConflicts"]
runtime_totals = stats["runtime"]["verdictCounts"]
accepted_with_defects = stats["acceptedWithDefects"]
accepted_with_nonstruct = stats["acceptedWithNonStructuralDefects"]
kappa = stats["agreement"]["kappa"]
agreement_exact = stats["agreement"]["exact"]
agreement_presence = stats["agreement"]["presence"]

contest_stats = collections.defaultdict(lambda: {"problems": 0, "subs": 0, "accepted": 0, "cpp": 0, "contestants": set()})
for s in subs:
    c = contest_stats[s["contest"]]
    c["subs"] += 1
    c["accepted"] += 1 if s.get("accepted") else 0
    c["cpp"] += 1 if s["compiler"] in CPP else 0
    c["contestants"].add(s.get("contestantNumber") or s.get("contestantName"))
for p in problems:
    contest_stats[p["contest"]]["problems"] += 1

contestants = {}
try:
    con = sqlite3.connect(str(ROOT / "backend" / "prisma" / "dev.db"))
    for title, count in con.execute(
        "select c.title, count(*) from Contestant x join Contest c on x.contestId=c.id group by c.title"
    ):
        contestants[title] = count
    con.close()
except Exception:
    pass

compiler_counts = collections.Counter(s["compiler"] for s in subs)

# 题目统计
problem_stats = []
for p in problems:
    entries = [s for s in subs if s["contest"] == p["contest"] and s["problemLabel"] == p["problemLabel"]]
    runtime_key = f"{p['contest']}|{p['problemLabel']}"
    type_counts = collections.Counter()
    for s in entries:
        for d in labels[s["submissionId"]].get("defects", []):
            type_counts[d["type"]] += 1
    rt = runtime["problems"].get(runtime_key)
    verdict_counts = collections.Counter(r["verdict"] for r in rt["results"]) if rt else {}
    problem_stats.append({
        "contest": p["contest"],
        "label": p["problemLabel"],
        "short": f"{CONTEST_SHORT.get(p['contest'], p['contest'])} {p['problemLabel']}",
        "total": len(entries),
        "accepted": sum(1 for s in entries if s.get("accepted")),
        "cpp": sum(1 for s in entries if s["compiler"] in CPP),
        "tested": rt is not None,
        "tests": rt["caseCount"] if rt else 0,
        "verdictText": "/".join(f"{k}{v}" for k, v in sorted(verdict_counts.items(), key=lambda kv: ["AC", "CE", "WA", "RE", "TLE", "MLE"].index(kv[0]) if kv[0] in ["AC", "CE", "WA", "RE", "TLE", "MLE"] else 99)) if rt else "—",
        "defects": sum(type_counts.values()),
        "topTypes": " ".join(f"{TYPE_LABELS[t]}{c}" for t, c in type_counts.most_common(3)),
    })
problem_stats.sort(key=lambda x: -x["total"])
top10 = problem_stats[:10]
untested_high = sorted([p for p in problem_stats if not p["tested"] and p["total"] >= 20], key=lambda x: -x["total"])
tested = [p for p in problem_stats if p["tested"]]

# accepted 中的缺陷
accepted_defect_counts = collections.Counter()
accepted_structural_subs = 0
accepted_variable_subs = 0
for s in subs:
    if not s.get("accepted"):
        continue
    ds = labels[s["submissionId"]].get("defects", [])
    for d in ds:
        accepted_defect_counts[d["type"]] += 1
    if any(d["type"] == "structural_redundancy" for d in ds):
        accepted_structural_subs += 1
    if any(d["type"] == "variable_use" for d in ds):
        accepted_variable_subs += 1

# 复合错误
combo_counter = collections.Counter(
    tuple(sorted({d["type"] for d in lab.get("defects", [])}))
    for lab in labels.values()
    if lab.get("defects")
)
distinct_type_dist = collections.Counter(
    len({d["type"] for d in lab.get("defects", [])}) for lab in labels.values()
)
top_combos = combo_counter.most_common(8)

# 运行反例
runtime_rows = []
wanted_runtime = [
    "cmxt3goy100cq3xi5t0pzcfcx",
    "cmxt3goy500cz3xi5tnz4cphp",
    "cmxt3gp0y00gs3xi5uwg5cq6u",
    "cmxt3goz700ec3xi5zp07dfrj",
    "cmxt3gp0100fm3xi56qihg2go",
    "cmxt3gozc00ek3xi5uovwvokm",
]
by_sid = {}
for key, item in runtime["problems"].items():
    for r in item["results"]:
        by_sid[r["submissionId"]] = (key, r)
for sid in wanted_runtime:
    if sid not in by_sid:
        continue
    key, r = by_sid[sid]
    ff = r.get("firstFailure") or {}
    runtime_rows.append({
        "problem": f"{CONTEST_SHORT.get(key.split('|')[0], '')} {key.split('|')[1]}",
        "sid": sid,
        "verdict": r["verdict"],
        "passed": f"{r['passedTests']}/{r['totalTests']}",
        "test": ff.get("testId", "—"),
        "expected": (ff.get("expectedOutput", "") or "").strip().replace("\n", " ⏎ ")[:46],
        "actual": (ff.get("actualOutput", "") or "").strip().replace("\n", " ⏎ ")[:46],
    })

# 真实缺陷样例
defect_examples = []
wanted_defects = [
    ("cmxt3gp1300gw3xi58qv6w7h7", "syntax"),
    ("cmxt3gnxp002mzso6izj1tsaf", "boundary"),
    ("cmxt3gnzu004vzso6a6b8357e", "variable_use"),
    ("cmxt3gnz8004czso6adm62vhf", "loop_control"),
    ("cmxt3gnxp002mzso6izj1tsaf", "approach_deviation"),
    ("cmxt3gnxp002lzso621udbrsx", "structural_redundancy"),
]
for sid, t in wanted_defects:
    lab = labels.get(sid)
    if not lab:
        continue
    d = next((x for x in lab["defects"] if x["type"] == t), None)
    if not d:
        continue
    s = next(x for x in subs if x["submissionId"] == sid)
    defect_examples.append({
        "type": TYPE_LABELS[t],
        "problem": f"{CONTEST_SHORT.get(s['contest'], '')} {s['problemLabel']}",
        "line": str(d["startLine"]),
        "evidence": d["evidence"].strip()[:120],
        "note": d["note"].strip()[:110],
    })

# 逐文件主类判定（与 reports/build_classification.py 一致）
DEFECT_TO_CLASS = {
    "syntax": "A",
    "missing_statement": "B",
    "boundary": "C",
    "loop_control": "C",
    "variable_use": "C",
    "approach_deviation": "D",
    "structural_redundancy": "E",
}
CLASS_ORDER = ["A", "B", "C", "D", "E", "N"]
CLASS_LABELS = {
    "A": "A 语法/编译",
    "B": "B 关键语句缺失",
    "C": "C 语义/行为漏洞",
    "D": "D 思路/算法偏差",
    "E": "E 结构/冗余",
    "N": "N 无标注缺陷",
}
CLASS_TRIGGER = {
    "A": "syntax 或运行 CE",
    "B": "missing_statement",
    "C": "boundary / loop_control / variable_use",
    "D": "approach_deviation",
    "E": "structural_redundancy 且无更高优先级",
    "N": "人工标注无任何缺陷",
}


def primary_class(defects):
    classes = {DEFECT_TO_CLASS[d["type"]] for d in defects if d["type"] in DEFECT_TO_CLASS}
    return min(classes, key=CLASS_ORDER.index) if classes else "N"


primary_counts = collections.Counter()
accepted_primary = collections.Counter()
rejected_primary = collections.Counter()
contains_counts = collections.Counter()
runtime_by_sid = {}
for key, item in runtime["problems"].items():
    for r in item["results"]:
        runtime_by_sid[r["submissionId"]] = r
runtime_x_primary = collections.Counter()
class_examples = {c: [] for c in CLASS_ORDER}
for s in subs:
    sid = s["submissionId"]
    defects = labels[sid].get("defects", [])
    classes = {DEFECT_TO_CLASS[d["type"]] for d in defects if d["type"] in DEFECT_TO_CLASS}
    for c in classes:
        contains_counts[c] += 1
    p = min(classes, key=CLASS_ORDER.index) if classes else "N"
    primary_counts[p] += 1
    (accepted_primary if s.get("accepted") else rejected_primary)[p] += 1
    if sid in runtime_by_sid:
        runtime_x_primary[(runtime_by_sid[sid]["verdict"], p)] += 1
    if len(class_examples[p]) < 3:
        class_examples[p].append((sid, s, defects))
primary_sample_rows = []
for c in CLASS_ORDER[1:]:
    for sid, s, defects in class_examples[c][:2]:
        rt = runtime_by_sid.get(sid)
        primary_sample_rows.append([
            f"{CONTEST_SHORT.get(s['contest'], '')} {s['problemLabel']}",
            sid[-8:],
            rt["verdict"] if rt else "—",
            CLASS_LABELS[c],
            "、".join(TYPE_LABELS[d["type"]] for d in defects[:2]) or "—",
        ])

# 部分分示例（与 score.ts 规则一致）
score_examples = [
    ("AC", "60/60", "无", 100, "10 + 60 + 20 + 10"),
    ("AC", "60/60", "approach", 90, "10 + 60 + 20 + 0"),
    ("WA", "12/24", "boundary", 56, "10 + 30 + 16 + 10 − 10"),
    ("WA", "4/24", "missing_statement", 35, "10 + 10 + 15 + 10 − 10"),
    ("WA", "0/24", "无", 30, "10 + 0 + 20 + 10 − 10"),
    ("CE", "0/60", "syntax", 30, "0 + 0 + 20 + 10"),
]

# ---------------------------------------------------------------------------
# PPT 基础工具
# ---------------------------------------------------------------------------

prs = Presentation()
prs.slide_width = Inches(13.333)
prs.slide_height = Inches(7.5)
BLANK = prs.slide_layouts[6]


def style_run(run, size, color, bold=False, italic=False, name=FONT):
    run.font.name = name
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.italic = italic
    run.font.color.rgb = color
    rpr = run._r.get_or_add_rPr()
    ea = rpr.find(qn("a:ea"))
    if ea is None:
        ea = rpr.makeelement(qn("a:ea"), {})
        rpr.append(ea)
    ea.set("typeface", name)


def set_bg(slide, color):
    fill = slide.background.fill
    fill.solid()
    fill.fore_color.rgb = color


def add_text(slide, x, y, w, h, text, size=14, color=INK, bold=False, italic=False,
             align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP, line_spacing=1.02, margin=0.0,
             name=FONT):
    tb = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = tb.text_frame
    tf.word_wrap = True
    tf.margin_left = Inches(margin)
    tf.margin_right = Inches(margin)
    tf.margin_top = Inches(0.01)
    tf.margin_bottom = Inches(0.01)
    tf.vertical_anchor = anchor
    for i, line in enumerate(text.split("\n")):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = align
        p.line_spacing = line_spacing
        p.space_after = Pt(2)
        r = p.add_run()
        r.text = line
        style_run(r, size, color, bold=bold, italic=italic, name=name)
    return tb


def add_bullets(slide, x, y, w, h, items, size=13, color=INK, bullet_color=ORANGE,
                space_after=6, line_spacing=1.08):
    tb = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = tb.text_frame
    tf.word_wrap = True
    tf.margin_left = Inches(0.02)
    tf.margin_right = Inches(0.02)
    tf.margin_top = Inches(0.01)
    tf.margin_bottom = Inches(0.01)
    for i, item in enumerate(items):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.space_after = Pt(space_after)
        p.line_spacing = line_spacing
        b = p.add_run()
        b.text = "•  "
        style_run(b, size, color, bold=True)
        r = p.add_run()
        r.text = item
        style_run(r, size, color)
    return tb


def add_box(slide, x, y, w, h, fill, line=None, shape=MSO_SHAPE.ROUNDED_RECTANGLE,
            radius=0.12, line_width=0.8):
    s = slide.shapes.add_shape(shape, Inches(x), Inches(y), Inches(w), Inches(h))
    s.fill.solid()
    s.fill.fore_color.rgb = fill
    if line is None:
        s.line.fill.background()
    else:
        s.line.color.rgb = line
        s.line.width = Pt(line_width)
    if shape == MSO_SHAPE.ROUNDED_RECTANGLE:
        try:
            s.adjustments[0] = radius
        except Exception:
            pass
    try:
        s.shadow.inherit = False
    except Exception:
        pass
    return s


def content_slide(section, title, page_no, subtitle=None):
    slide = prs.slides.add_slide(BLANK)
    set_bg(slide, CREAM)
    add_box(slide, 0.65, 0.4, 0.14, 0.14, ORANGE, shape=MSO_SHAPE.RECTANGLE)
    add_text(slide, 0.92, 0.33, 8.6, 0.3, section, 11, ORANGE_DARK, bold=True)
    add_text(slide, 0.65, 0.6, 12.03, 0.6, title, 26, INK, bold=True)
    if subtitle:
        add_text(slide, 0.67, 1.13, 12.0, 0.28, subtitle, 12, INK2)
    add_box(slide, 0.65, 1.46, 12.03, 0.02, ORANGE_PALE, shape=MSO_SHAPE.RECTANGLE)
    add_text(slide, 0.65, 7.15, 7.5, 0.2, "course-agent · 竞赛代码数据分析 · 2026-12-25", 8.5, MUTED)
    add_text(slide, 11.95, 7.08, 0.7, 0.3, str(page_no), 11, ORANGE_DARK, bold=True, align=PP_ALIGN.RIGHT)
    return slide


def add_kpi(slide, x, y, w, h, value, label, note=None, highlight=False):
    fill = ORANGE_LIGHTER if highlight else WHITE
    line = ORANGE_PALE if highlight else LINE
    add_box(slide, x, y, w, h, fill, line, radius=0.08)
    add_box(slide, x + 0.18, y + 0.22, 0.06, h - 0.44, ORANGE if highlight else ORANGE_LIGHT, shape=MSO_SHAPE.RECTANGLE)
    if h < 1.12:
        value_size, value_y, label_y, label_size, note_y, note_size = 24, 0.06, 0.5, 10.5, 0.75, 8.8
    elif h < 1.3:
        value_size, value_y, label_y, label_size, note_y, note_size = 26, 0.12, 0.62, 11.5, 0.9, 9.5
    else:
        value_size, value_y, label_y, label_size, note_y, note_size = 28, 0.18, 0.82, 12.5, 1.14, 10
    add_text(slide, x + 0.34, y + value_y, w - 0.46, 0.55, value, value_size, ORANGE_DARK if highlight else INK, bold=True)
    add_text(slide, x + 0.34, y + label_y, w - 0.46, 0.32, label, label_size, INK2, bold=True)
    if note:
        add_text(slide, x + 0.34, y + note_y, w - 0.46, 0.3, note, note_size, MUTED)


def add_table(slide, x, y, widths, headers, rows, font_size=10.5, header_size=10.5,
              row_h=0.36, header_h=0.4, aligns=None, bold_first=True, mono_col=None):
    cols = len(headers)
    total_w = sum(widths)
    shape = slide.shapes.add_table(len(rows) + 1, cols, Inches(x), Inches(y), Inches(total_w),
                                   Inches(header_h + row_h * len(rows)))
    table = shape.table
    table.first_row = True
    table.horz_banding = False
    for i, w in enumerate(widths):
        table.columns[i].width = Inches(w)
    table.rows[0].height = Inches(header_h)
    for r in range(1, len(rows) + 1):
        table.rows[r].height = Inches(row_h)
    header_fill = ORANGE_DARK
    for c, header in enumerate(headers):
        cell = table.cell(0, c)
        cell.fill.solid()
        cell.fill.fore_color.rgb = header_fill
        cell.margin_left = Inches(0.05)
        cell.margin_right = Inches(0.04)
        cell.margin_top = Inches(0.02)
        cell.margin_bottom = Inches(0.02)
        cell.vertical_anchor = MSO_ANCHOR.MIDDLE
        p = cell.text_frame.paragraphs[0]
        p.alignment = PP_ALIGN.CENTER if (aligns is None or aligns[c] == "c") else PP_ALIGN.LEFT
        r = p.add_run()
        r.text = header
        style_run(r, header_size, WHITE, bold=True)
    for ri, row in enumerate(rows):
        fill = ORANGE_LIGHTER if ri % 2 == 0 else WHITE
        for c, value in enumerate(row):
            cell = table.cell(ri + 1, c)
            cell.fill.solid()
            cell.fill.fore_color.rgb = fill
            cell.margin_left = Inches(0.05)
            cell.margin_right = Inches(0.04)
            cell.margin_top = Inches(0.02)
            cell.margin_bottom = Inches(0.02)
            cell.vertical_anchor = MSO_ANCHOR.MIDDLE
            p = cell.text_frame.paragraphs[0]
            p.alignment = PP_ALIGN.CENTER if (aligns is None or aligns[c] == "c") else PP_ALIGN.LEFT
            r = p.add_run()
            r.text = str(value)
            style_run(
                r,
                font_size,
                INK if (c == 0 and bold_first) else INK2,
                bold=(c == 0 and bold_first),
                name=MONO if (mono_col is not None and c in mono_col) else FONT,
            )
    return table


def add_chip(slide, x, y, w, h, text, fill=ORANGE_LIGHTER, color=ORANGE_BROWN, size=11, bold=True, mono=False):
    add_box(slide, x, y, w, h, fill, None, radius=0.22)
    add_text(slide, x + 0.08, y + 0.03, w - 0.16, h - 0.06, text, size, color, bold=bold,
             align=PP_ALIGN.CENTER, anchor=MSO_ANCHOR.MIDDLE, name=MONO if mono else FONT)


def style_chart(chart, font_size=11, legend=False):
    chart.font.name = FONT
    chart.font.size = Pt(font_size)
    chart.font.color.rgb = INK2
    chart.has_legend = legend
    if legend:
        chart.legend.position = XL_LEGEND_POSITION.BOTTOM
        chart.legend.include_in_layout = False
        chart.legend.font.size = Pt(font_size)
    try:
        chart.value_axis.has_major_gridlines = False
        chart.value_axis.tick_labels.font.size = Pt(font_size)
        chart.value_axis.tick_labels.font.color.rgb = MUTED
        chart.category_axis.tick_labels.font.size = Pt(font_size)
        chart.category_axis.tick_labels.font.color.rgb = INK2
        chart.category_axis.format.line.color.rgb = ORANGE_PALE
    except Exception:
        pass


def bar_chart(slide, x, y, w, h, categories, values, colors, font_size=11, label_size=10,
              number_format="0", chart_type=XL_CHART_TYPE.BAR_CLUSTERED, max_scale=None):
    data = CategoryChartData()
    data.categories = categories
    data.add_series("数值", values)
    chart = slide.shapes.add_chart(chart_type, Inches(x), Inches(y), Inches(w), Inches(h), data).chart
    style_chart(chart, font_size=font_size, legend=False)
    chart.has_title = False
    plot = chart.plots[0]
    plot.gap_width = 50
    plot.has_data_labels = True
    dl = plot.data_labels
    dl.font.size = Pt(label_size)
    dl.font.bold = True
    dl.font.color.rgb = INK2
    try:
        dl.position = XL_LABEL_POSITION.OUTSIDE_END
        dl.number_format = number_format
        dl.number_format_is_linked = False
    except Exception:
        pass
    series = plot.series[0]
    for i, point in enumerate(series.points):
        point.format.fill.solid()
        point.format.fill.fore_color.rgb = colors[i % len(colors)]
        point.format.line.fill.background()
    if max_scale is not None:
        try:
            chart.value_axis.maximum_scale = max_scale
        except Exception:
            pass
    return chart


def hide_zero_point_labels(series, values):
    for i, value in enumerate(values):
        if value != 0:
            continue
        dl = series.points[i].data_label
        try:
            dl.text_frame.text = ""
            for child in dl._dLbl:
                tag = str(child.tag)
                if tag.endswith("showVal") or tag.endswith("showLegendKey"):
                    child.set("val", "0")
        except Exception:
            pass


def notes(slide, text):
    slide.notes_slide.notes_text_frame.text = text


# ===========================================================================
# 1. 封面
# ===========================================================================
slide = prs.slides.add_slide(BLANK)
set_bg(slide, ORANGE_DEEP)
add_box(slide, 9.5, -2.2, 6.6, 6.6, ORANGE_BROWN, shape=MSO_SHAPE.OVAL)
add_box(slide, 11.3, 3.9, 4.3, 4.3, ORANGE_DARK, shape=MSO_SHAPE.OVAL)
add_box(slide, 0.74, 1.06, 0.7, 0.07, ORANGE, shape=MSO_SHAPE.RECTANGLE)
add_text(slide, 0.78, 1.26, 8.0, 0.3, "COURSE-AGENT · DATA REVIEW · 2026-12-25", 11, ORANGE_PALE, bold=True)
add_text(slide, 0.74, 1.85, 10.9, 1.5, "竞赛代码数据完整分析报告", 40, WHITE, bold=True)
add_text(slide, 0.78, 3.3, 10.8, 0.7, "面向“语法 / 语句缺失 / 语义漏洞”的现状盘点、证据与策略建议", 19, ORANGE_LIGHTER)
add_box(slide, 0.78, 4.35, 10.95, 0.02, ORANGE_MID, shape=MSO_SHAPE.RECTANGLE)
add_text(slide, 0.78, 4.58, 11.0, 0.5, "450 份提交 · 21 道题 · 101 名考生 · 385 条人工缺陷 · 3 题运行测试", 15, ORANGE_PALE)
add_text(slide, 0.78, 6.42, 11.0, 0.35, "数据来源：labels-final、synthetic-tests-v1、data/engine 产物；全量数字见 reports/data-analysis-stats.json", 10.5, ORANGE_PALE)
notes(slide, "本汇报基于现有竞赛代码数据：两场竞赛、21 道题、450 份提交、101 名考生。人工标注 385 条缺陷；运行判定目前只覆盖兰大 7-1、7-3、7-13 三道题。所有数字都可以在 course-agent/data 与 reports 目录中复核。")

# ===========================================================================
# 2. 一页看懂
# ===========================================================================
slide = content_slide("01 · 一页看懂", "五个数字 + 四个判断：这份数据能支持什么、卡在哪里", 2)
kpis = [
    ("450", "份提交", "2 场竞赛 · 21 题", True),
    ("233", "份有缺陷", "385 条缺陷", False),
    ("3 / 21", "题有运行测试", "105 个用例", False),
    ("4", "条 accepted 判 WA", "2.1% of 194", False),
    ("18 / 21", "题无运行测试", "只有静态分析", False),
]
for i, (value, label, note, hl) in enumerate(kpis):
    add_kpi(slide, 0.65 + i * 2.42, 1.62, 2.24, 1.32, value, label, note, highlight=hl)
add_text(slide, 0.65, 3.14, 6.0, 0.3, "四个判断", 14, ORANGE_DARK, bold=True)
judgements = [
    ("语法/编译层已经可靠", "3 题 6 份 CE 与 syntax 标注 6/6 一致；编译检查接入后提交级 F1 0.909。"),
    ("语义层缺证据", "boundary / loop_control / variable_use 的纯规则 F1 仅 0.067 / 0.111 / 0.194。"),
    ("accepted ≠ 无缺陷", "97 份 accepted 仍有缺陷标注；其中 4 份在 194 份运行判定里实际为 WA。"),
    ("数据还有四个硬缺口", "18 题无运行测试；自然 TLE/MLE 为 0；无 missing_statement 标注；测试与评分共用。"),
]
for i, (head, desc) in enumerate(judgements):
    col, row = i % 2, i // 2
    x = 0.65 + col * 6.12
    y = 3.5 + row * 1.22
    add_box(slide, x, y, 5.9, 1.08, WHITE, LINE, radius=0.07)
    add_box(slide, x, y, 0.09, 1.08, ORANGE if row == 0 else ORANGE_LIGHT, shape=MSO_SHAPE.RECTANGLE)
    add_text(slide, x + 0.25, y + 0.13, 5.4, 0.32, head, 14, ORANGE_DARK, bold=True)
    add_text(slide, x + 0.25, y + 0.5, 5.45, 0.55, desc, 11.5, INK2, line_spacing=1.05)
add_box(slide, 0.65, 6.18, 12.03, 0.72, PALE, LINE, radius=0.08)
add_text(slide, 0.88, 6.3, 11.6, 0.28, "建议的分类落点", 11, ORANGE_DARK, bold=True)
for i, (code, label) in enumerate([("A", "语法/编译"), ("B", "关键语句缺失"), ("C", "语义/行为漏洞"), ("D", "思路/算法偏差"), ("E", "结构/冗余")]):
    x = 0.88 + i * 2.32
    add_box(slide, x, 6.58, 2.14, 0.26, ORANGE_LIGHTER, None, radius=0.2)
    add_text(slide, x + 0.08, 6.6, 1.98, 0.22, f"{code}  {label}", 10, ORANGE_BROWN, bold=True, align=PP_ALIGN.CENTER, anchor=MSO_ANCHOR.MIDDLE)
notes(slide, "先看五个数字：450 份提交、233 份有缺陷、3/21 题有运行测试、4 条 accepted 实为 WA、18 题没有运行测试。四个判断：语法层最可靠；语义层缺证据；accepted 和无缺陷不是同一概念；数据还有四个硬缺口。建议的分类落点是 A 语法、B 缺失语句、C 语义漏洞、D 思路偏差、E 结构冗余。")

# ===========================================================================
# 3. 数据资产
# ===========================================================================
slide = content_slide("02 · 数据资产", "从原始答卷到引擎产物：七层数据、各自的可复核文件", 3)
asset_rows = [
    ["原始答卷", "data/raw/", "2 场竞赛的答卷页面与分析页", "溯源、重新解析"],
    ["结构化提交", "data/parsed/contest-*.json", "21 题 / 450 份", "入库、生成标注输入"],
    ["人工标注", "data/annotation/labels-final.jsonl", "385 条缺陷 / 233 份提交", "评估监督信号"],
    ["数据划分", "data/annotation/split.json", "校准 293 / 测试 157", "阈值选择与留出评估"],
    ["合成测试", "data/tests/", "3 题 / 105 个用例", "运行级判定"],
    ["运行判定", "data/runtime/verdicts.json", "194 份 C/C++ 提交", "判题画像、反例与反馈"],
    ["引擎产物", "data/engine/", "M1–M5 的 JSON/MD 报告", "能力评估与回归"],
]
add_table(slide, 0.65, 1.62, [2.0, 4.05, 3.3, 2.5], ["数据层", "位置", "规模 / 内容", "用途"], asset_rows,
          font_size=11.5, header_size=11.5, row_h=0.4, header_h=0.42, aligns=["l", "l", "l", "l"])
add_box(slide, 0.65, 5.0, 12.03, 1.55, PALE, LINE, radius=0.07)
add_text(slide, 0.88, 5.13, 11.5, 0.28, "口径与边界", 12, ORANGE_DARK, bold=True)
add_bullets(slide, 0.86, 5.43, 11.5, 1.0, [
    "labels-final 是缺陷统计唯一来源；synthetic-tests-v1 是运行判定来源，不是 OJ 官方测试。",
    "测试集 157 份未参与阈值选择；运行判定只覆盖 3/21 题，其余 18 题只有静态分析。",
    "报告与统计：reports/竞赛代码数据完整分析报告_2026-12-25.docx（13 页）、reports/data-analysis-stats.json。",
], size=11.5, space_after=3)
notes(slide, "数据分七层：原始答卷、结构化提交、人工标注、数据划分、合成测试、运行判定、引擎产物。需要强调的是：labels-final 是缺陷统计唯一来源；synthetic-tests-v1 是合成测试，不是 OJ 官方测试。测试集 157 份没有参与阈值选择。")

# ===========================================================================
# 4. 样本结构
# ===========================================================================
slide = content_slide("03 · 样本结构", "两场竞赛、21 道题、450 份提交：C/C++ 占 98.7%", 4)
rows = []
for name in ["2026集训队选拔赛", "兰州大学第9届程序设计竞赛"]:
    d = contest_stats[name]
    rows.append([name, d["problems"], d["subs"], d["accepted"], f"{d['accepted']/d['subs']*100:.1f}%", d["cpp"], contestants.get(name, len(d["contestants"]))])
rows.append(["合计", 21, 450, 313, "69.6%", 444, 101])
add_table(slide, 0.65, 1.62, [4.4, 1.15, 1.2, 1.2, 1.2, 1.15, 1.25],
          ["竞赛", "题目", "提交", "accepted", "通过率", "C/C++", "考生"], rows,
          font_size=12.5, header_size=12, row_h=0.52, header_h=0.46, aligns=["l", "c", "c", "c", "c", "c", "c"])
add_text(slide, 0.65, 3.95, 6.0, 0.3, "编译器 / 语言构成", 12.5, ORANGE_DARK, bold=True)
chips = [("GXX 328", True), ("GCC 110", True), ("CLANGXX 4", False), ("MODERN_GCC 2", False), ("PYTHON3 5", False), ("JAVAC 1", False)]
x = 0.65
for i, (label, cpp) in enumerate(chips):
    w = 0.155 * len(label) + 0.5
    add_chip(slide, x, 4.32, w, 0.5, label, fill=ORANGE_LIGHTER if cpp else WHITE,
             color=ORANGE_BROWN if cpp else INK2, size=12.5)
    x += w + 0.12
add_box(slide, 0.65, 5.12, 5.95, 1.5, WHITE, LINE, radius=0.07)
add_text(slide, 0.88, 5.24, 5.5, 0.28, "落选与通过", 12, ORANGE_DARK, bold=True)
add_text(slide, 0.88, 5.55, 5.55, 0.95, "accepted 313 份（69.6%），未通过 137 份（30.4%）。\n两场竞赛通过率相近：集训队 64.5%，兰大 70.6%。", 12, INK2, line_spacing=1.15)
add_box(slide, 6.78, 5.12, 5.9, 1.5, PALE, LINE, radius=0.07)
add_text(slide, 7.0, 5.24, 5.5, 0.28, "口径提醒", 12, ORANGE_DARK, bold=True)
add_bullets(slide, 6.98, 5.55, 5.5, 0.95, [
    "6 份 Python/Java 不进入 C++ 解析与运行流程。",
    "Contestant 表 101 人，提交记录中出现 97 个不同考生。",
    "所有提交的 group 字段均为“选手”。",
], size=11, space_after=2)
notes(slide, "两场竞赛：集训队 8 题 76 份提交，兰大 13 题 374 份提交；合计 21 题 450 份、313 份 accepted。C/C++ 444 份，占 98.7%；6 份 Python/Java 不进入 C++ 流程。101 名考生中 97 人留下了提交。")

# ===========================================================================
# 5. 题目覆盖
# ===========================================================================
slide = content_slide("04 · 题目覆盖", "运行测试只覆盖 3/21 题，高提交量题目仍未覆盖", 5)
add_box(slide, 0.65, 1.6, 7.7, 5.0, WHITE, LINE, radius=0.05)
add_text(slide, 0.88, 1.73, 7.2, 0.28, "提交量 Top 10（橙色 = 已接入运行测试）", 11.5, INK2, bold=True)
cats = [p["short"] for p in reversed(top10)]
vals = [p["total"] for p in reversed(top10)]
colors = [ORANGE if p["tested"] else WARM_GRAY for p in reversed(top10)]
bar_chart(slide, 0.82, 2.0, 7.4, 4.45, cats, vals, colors, font_size=11.5, label_size=10.5, max_scale=80)
add_text(slide, 8.62, 1.6, 4.0, 0.3, "覆盖情况", 13, ORANGE_DARK, bold=True)
add_kpi(slide, 8.62, 1.95, 4.06, 1.25, "3 / 21", "题有运行测试", "105 个用例", highlight=True)
add_kpi(slide, 8.62, 3.35, 4.06, 1.25, "18 / 21", "题无运行测试", "只能做静态分析")
add_text(slide, 8.62, 4.78, 4.0, 0.28, "建议优先补测试（提交量 ≥20 且暂无测试）", 11, ORANGE_DARK, bold=True)
texts = [f"{p['short']}  {p['total']}" for p in untested_high]
for i, item in enumerate(texts[:8]):
    col, row = i % 2, i // 2
    add_chip(slide, 8.62 + col * 2.08, 5.1 + row * 0.43, 1.96, 0.34, item, fill=WHITE, color=INK2, size=10.5, bold=False)
add_text(slide, 8.62, 6.9, 4.0, 0.25, "已覆盖：兰大 7-1 / 7-3 / 7-13", 10.5, MUTED)
notes(slide, "题目覆盖是当前最大的短板：只有兰大 7-1、7-3、7-13 有运行测试。高提交量但没测试的题目包括兰大 7-8、7-12、7-10、7-5、集训 7-1、7-6、兰大 7-7 等。下一批补测试应优先这些题。")

# ===========================================================================
# 6-7. 21 题明细
# ===========================================================================
half = 11
for part in range(2):
    chunk = problem_stats[part * half:(part + 1) * half]
    slide = content_slide("05 · 题目明细", f"21 道题完整明细（{part + 1}/2）：提交、通过、测试、标注", 6 + part)
    rows = []
    for p in chunk:
        rows.append([
            p["short"], p["total"], p["accepted"], p["cpp"],
            p["tests"] if p["tested"] else "—",
            p["verdictText"] if p["tested"] else "—",
            p["defects"], p["topTypes"] or "—",
        ])
    add_table(slide, 0.65, 1.62, [1.55, 0.85, 0.95, 0.9, 1.0, 1.85, 0.85, 4.08],
              ["题目", "提交", "accepted", "C/C++", "测试点", "运行判定", "标注缺陷", "主要缺陷类型"], rows,
              font_size=10.5, header_size=10.5, row_h=0.38, header_h=0.42, aligns=["l", "c", "c", "c", "c", "c", "c", "l"])
    add_text(slide, 0.65, 6.5, 12.0, 0.3, "注：运行判定只针对有合成测试的三道题；“标注缺陷”为 labels-final 中该题全部缺陷条数；“—”表示暂无运行测试。", 10, MUTED)
    notes(slide, "这是 21 道题的完整明细，按提交量从高到低排序。可以看到：提交量大的题并不一定有运行测试；标注缺陷最多的是兰大 7-8（86 条），主要类型是变量使用、思路偏差、边界处理。")

# ===========================================================================
# 8. 标注分布
# ===========================================================================
slide = content_slide("06 · 标注分布", "385 条缺陷：结构冗余 112、思路偏差 97、变量使用 84", 8)
order = ["structural_redundancy", "approach_deviation", "variable_use", "boundary", "syntax", "loop_control"]
rows = []
for t in order:
    v = type_stats[t]
    rows.append([TYPE_LABELS[t], t, v["defects"], f"{v['defects']/total_defects*100:.1f}%", v["subs"], f"{v['subs']/total_subs*100:.1f}%"])
rows.append(["合计", "—", total_defects, "100.0%", subs_with_defects, f"{subs_with_defects/total_subs*100:.1f}%"])
add_table(slide, 0.65, 1.62, [1.7, 2.55, 1.0, 1.05, 1.15, 1.2],
          ["缺陷类型", "代码标签", "条数", "占比", "涉及提交", "占全部提交"], rows,
          font_size=12, header_size=11.5, row_h=0.36, header_h=0.42, aligns=["l", "l", "c", "c", "c", "c"])
add_text(slide, 0.65, 4.66, 6.0, 0.28, "标注一致性（存在性 Cohen's κ，A vs B）", 12, ORANGE_DARK, bold=True)
kappas = [("语法/编译", 1.000), ("思路偏差", 0.905), ("边界处理", 0.677), ("变量使用", 0.650), ("循环控制", 0.627), ("结构冗余", 0.502)]
for i, (label, val) in enumerate(kappas):
    col, row = i % 3, i // 3
    x = 0.65 + col * 2.15
    y = 5.0 + row * 0.58
    add_box(slide, x, y, 2.0, 0.5, WHITE, LINE, radius=0.12)
    add_text(slide, x + 0.15, y + 0.1, 1.15, 0.3, label, 11.5, INK2, bold=True)
    add_text(slide, x + 1.2, y + 0.06, 0.68, 0.34, f"{val:.3f}", 15, ORANGE_DARK, bold=True, align=PP_ALIGN.RIGHT)
add_box(slide, 7.4, 4.66, 5.3, 1.92, PALE, LINE, radius=0.07)
add_text(slide, 7.62, 4.78, 5.0, 0.28, "四个要点", 12, ORANGE_DARK, bold=True)
add_bullets(slide, 7.6, 5.08, 4.95, 1.4, [
    "整体精确一致 58.9%；任一缺陷存在性 κ=0.746。",
    "语法/思路一致性高；结构冗余最低。",
    "置信度：高 357、中 92、低 1。",
    "一次提交可有多个类型、多个缺陷。",
], size=10.5, space_after=2)
notes(slide, "六类标注：结构冗余 112 条、思路偏差 97 条、变量使用 84 条、边界 55 条、语法 22 条、循环 15 条。一致性上语法和思路偏差高，结构冗余只有 0.502，说明风格类标注噪声最大。")

# ===========================================================================
# 9. 复合模式
# ===========================================================================
slide = content_slide("07 · 复合模式", "多数提交只有一个标签；多标签里“思路 + 变量”最常见", 9)
add_kpi(slide, 0.65, 1.62, 2.85, 1.25, "217", "份无缺陷", "48.2% of 450")
add_kpi(slide, 3.64, 1.62, 2.85, 1.25, "154", "份仅 1 类缺陷", "单一标签最多")
add_kpi(slide, 6.63, 1.62, 2.85, 1.25, "79", "份 2–4 类", "需根因合并")
add_kpi(slide, 9.62, 1.62, 3.06, 1.25, "1 / 55 / 23", "4类 / 2类 / 3类", "多标签样本结构")
rows = []
for combo, count in top_combos[:6]:
    label = "、".join(TYPE_LABELS[t] for t in combo) if combo else "无缺陷"
    rows.append([label, count, f"{count/450*100:.1f}%"])
add_table(slide, 0.65, 3.2, [4.9, 0.95, 0.85], ["最常见的 6 种组合", "提交数", "占比"], rows,
          font_size=12, header_size=11.5, row_h=0.38, header_h=0.4, aligns=["l", "c", "c"])
add_box(slide, 7.6, 3.2, 5.08, 3.05, PALE, LINE, radius=0.07)
add_text(slide, 7.83, 3.34, 4.7, 0.3, "这意味着什么", 12.5, ORANGE_DARK, bold=True)
add_bullets(slide, 7.8, 3.72, 4.75, 2.35, [
    "当前标注更像“质量画像”，不是单点语义 bug。",
    "结构冗余 94 份单独出现，且大量出现在 accepted 上。",
    "多标签需要按根因合并，避免一处错误重复扣分。",
    "思路偏差更适合作为提示/复核信号，不宜直接判错。",
], size=11.5, space_after=6)
add_box(slide, 0.65, 6.47, 12.03, 0.5, ORANGE_LIGHTER, None, radius=0.08)
add_text(slide, 0.9, 6.56, 11.5, 0.28, "评分建议：同一根因只扣一次；派生症状（例如 TLE 由死循环导致）只解释、不重复扣分。", 11.5, ORANGE_BROWN, bold=True)
notes(slide, "450 份提交里 217 份无缺陷、154 份只有一个类型、79 份有 2 到 4 类。最常见的组合是结构冗余单独出现 94 份、思路偏差单独 29 份、思路偏差加变量 24 份。多标签样本在评分时要做根因合并。")

# ===========================================================================
# 10. accepted 与缺陷
# ===========================================================================
slide = content_slide("08 · 口径冲突", "accepted ≠ 无缺陷：97 份通过提交仍有缺陷标注", 10)
add_divider_boxes = [
    (0.65, "accepted 313 份", "97", "份有缺陷（31.0%）", "结构冗余 95 份 / 107 条；variable_use 3 条", True),
    (6.78, "未通过 137 份", "1", "份没有缺陷标注", "兰大 7-12 / PYTHON3（不在 C++ 范围内）", False),
]
for x, title, big, label, note, hl in add_divider_boxes:
    add_box(slide, x, 1.62, 5.9, 1.9, WHITE, LINE, radius=0.07)
    add_text(slide, x + 0.25, 1.76, 5.4, 0.28, title, 11.5, ORANGE_DARK, bold=True)
    add_text(slide, x + 0.25, 2.06, 1.6, 0.85, big, 40, ORANGE_DARK, bold=True)
    add_text(slide, x + 1.85, 2.16, 3.8, 0.35, label, 14, INK, bold=True)
    add_text(slide, x + 1.85, 2.55, 3.85, 0.75, note, 11, INK2)
add_text(slide, 0.65, 3.72, 8.5, 0.3, "按缺陷类型看 accepted 提交：结构冗余占绝对多数", 12.5, ORANGE_DARK, bold=True)
rows = [
    ["结构冗余", accepted_defect_counts.get("structural_redundancy", 0), accepted_structural_subs],
    ["变量使用", accepted_defect_counts.get("variable_use", 0), accepted_variable_subs],
    ["语法/编译", accepted_defect_counts.get("syntax", 0), 0],
    ["边界处理", accepted_defect_counts.get("boundary", 0), 0],
    ["循环控制", accepted_defect_counts.get("loop_control", 0), 0],
    ["思路偏差", accepted_defect_counts.get("approach_deviation", 0), 0],
]
add_table(slide, 0.65, 4.08, [2.0, 2.0, 2.0], ["缺陷类型", "条数", "涉及提交"], rows,
          font_size=11.5, header_size=11, row_h=0.36, header_h=0.38, aligns=["l", "c", "c"])
add_box(slide, 7.0, 3.72, 5.68, 2.95, ORANGE_LIGHTER, None, radius=0.07)
add_text(slide, 7.22, 3.86, 5.3, 0.28, "建议：拆成两个字段", 12.5, ORANGE_DARK, bold=True)
add_text(slide, 7.22, 4.22, 5.25, 0.28, "official_verdict / runtime verdict", 12, ORANGE_BROWN, bold=True, name=MONO)
add_text(slide, 7.22, 4.52, 5.25, 0.65, "回答：这道题通过了吗？\nAC / CE / WA / RE / TLE / MLE", 11.5, INK2)
add_text(slide, 7.22, 5.25, 5.25, 0.28, "quality_defects", 12, ORANGE_BROWN, bold=True, name=MONO)
add_text(slide, 7.22, 5.55, 5.25, 0.85, "回答：代码哪里不好、为什么错？\n语法 / 缺失 / 语义 / 思路 / 结构", 11.5, INK2)
add_text(slide, 0.65, 6.75, 12.0, 0.28, "仅靠 accepted 训练会丢信号；仅靠缺陷标签也无法判断是否通过。", 10.5, MUTED)
notes(slide, "accepted 只是判题通过，不等于没有缺陷：313 份 accepted 中有 97 份仍有缺陷标注，其中 95 份含结构冗余、共 107 条；variable_use 只有 3 条。被拒绝的 137 份中只有 1 份没有缺陷标注，是 Python 提交。因此建议把判题状态和代码质量分开存储。")

# ===========================================================================
# 11. 4 条标签冲突
# ===========================================================================
slide = content_slide("09 · 标签冲突", "4 份 accepted 实际运行 WA，全部是输出格式差异", 11)
rows = []
for item in label_conflicts:
    contest, label = item["problem"].split("|", 1)
    rows.append([
        f"{CONTEST_SHORT.get(contest, contest)} {label}",
        item["submissionId"],
        f"{item['passed']}/{item['total']}",
        f"{item['passed']}/{item['total']}",
    ])
conflict_details = {
    "cmxt3goy100cq3xi5t0pzcfcx": ("(空格) contest !", "contest!"),
    "cmxt3goy500cz3xi5tnz4cphp": ("31", "3 1"),
    "cmxt3gox000b33xi528ucucb2": ("31", "3 1"),
    "cmxt3goub006s3xi50uwynnq0": ("(^-^)2.27", "(^-^) 2.27"),
}
rows = []
for item in label_conflicts:
    contest, label = item["problem"].split("|", 1)
    actual, expected = conflict_details.get(item["submissionId"], ("—", "—"))
    rows.append([
        f"{CONTEST_SHORT.get(contest, contest)} {label}",
        item["submissionId"],
        f"{item['passed']}/{item['total']}",
        actual,
        expected,
    ])
add_table(slide, 0.65, 1.62, [1.35, 3.3, 0.95, 1.9, 1.9],
          ["题目", "提交 ID", "通过测试", "实际输出", "期望输出"], rows,
          font_size=10.5, header_size=11, row_h=0.62, header_h=0.44,
          aligns=["l", "l", "c", "l", "l"], mono_col={3, 4})
add_box(slide, 0.65, 4.62, 6.0, 2.1, WHITE, LINE, radius=0.07)
add_text(slide, 0.88, 4.75, 5.5, 0.28, "为什么会产生冲突", 12, ORANGE_DARK, bold=True)
add_bullets(slide, 0.86, 5.08, 5.55, 1.5, [
    "原 accepted 来自页面状态，不是官方判题接口。",
    "判题要求逐字符比较输出，格式差异会直接 WA。",
    "这 4 份在学生和教师端都应展示为“未通过”。",
], size=11.5, space_after=5)
add_box(slide, 6.78, 4.62, 5.9, 2.1, ORANGE_LIGHTER, None, radius=0.07)
add_text(slide, 7.0, 4.75, 5.5, 0.28, "建议动作", 12, ORANGE_DARK, bold=True)
add_bullets(slide, 6.98, 5.08, 5.5, 1.5, [
    "人工复核后修正原始 accepted / 判题字段。",
    "把“运行判定”作为学生提交的实时状态。",
    "在教师端标注“标签冲突”，避免继续污染训练。",
], size=11.5, space_after=5)
notes(slide, "运行判定发现 4 份 accepted 实际为 WA：兰大 7-1 多空格、7-3 两份输出 31、7-13 一份缺少空格。它们都通过 0 个测试。建议人工复核后修正原始字段，并在教师端标注标签冲突。")

# ===========================================================================
# 12. 运行判定总览
# ===========================================================================
slide = content_slide("10 · 运行判定", "3 道简单题、194 份 C/C++：AC 175，CE 6，WA 12，RE 1", 12)
rows = []
for key in ["兰州大学第9届程序设计竞赛|7-1", "兰州大学第9届程序设计竞赛|7-3", "兰州大学第9届程序设计竞赛|7-13"]:
    item = runtime["problems"][key]
    counts = collections.Counter(r["verdict"] for r in item["results"])
    conflicts = sum(1 for r in item["results"] if (r["verdict"] == "AC") != r["accepted"])
    rows.append([
        key.split("|")[1], item["caseCount"], len(item["results"]),
        counts.get("AC", 0), counts.get("CE", 0), counts.get("WA", 0),
        counts.get("RE", 0), counts.get("TLE", 0), counts.get("MLE", 0), conflicts,
    ])
rows.append(["合计", 105, 194, 175, 6, 12, 1, 0, 0, 4])
add_table(slide, 0.65, 1.62, [0.85, 1.05, 1.15, 1.05, 0.95, 0.95, 0.95, 0.95, 0.95, 1.5],
          ["题目", "用例", "C++", "AC", "CE", "WA", "RE", "TLE", "MLE", "accepted 冲突"], rows,
          font_size=12, header_size=11, row_h=0.46, header_h=0.44,
          aligns=["l", "c", "c", "c", "c", "c", "c", "c", "c", "c"])
add_text(slide, 0.65, 4.22, 6.0, 0.3, "运行环境与口径", 12.5, ORANGE_DARK, bold=True)
add_bullets(slide, 0.65, 4.58, 5.85, 1.9, [
    "WSL Ubuntu 26.04 + g++ 15.2；-std=gnu++17 -O2。",
    "单用例 2 秒 / 256MB；按最大 RSS 判 MLE。",
    "测试来源 synthetic-tests-v1，由独立 Python oracle 生成。",
    "自然样本没有 TLE / MLE；分类器已用人工程序验证。",
], size=11.5, space_after=5)
add_box(slide, 6.78, 4.22, 5.9, 2.3, PALE, LINE, radius=0.07)
add_text(slide, 7.0, 4.35, 5.5, 0.28, "语法层的关键对照", 12, ORANGE_DARK, bold=True)
add_text(slide, 7.0, 4.7, 5.5, 0.4, "6 / 6", 30, ORANGE_DARK, bold=True)
add_text(slide, 7.0, 5.18, 5.5, 0.9, "这 3 题的 CE 与人工 syntax 标注完全对应：\n7-1 的 1 份、7-13 的 5 份 CE 都被标注为 syntax。", 11.5, INK2)
add_text(slide, 7.0, 6.05, 5.5, 0.35, "没有 CE 之外的语法误报或漏报。", 10.5, MUTED)
notes(slide, "运行判定覆盖三道题共 194 份 C/C++：AC 175、CE 6、WA 12、RE 1，自然样本没有 TLE/MLE。这 3 题的 6 份 CE 与人工 syntax 标注完全对应。测试由独立 Python oracle 生成，2 秒 256MB 限制。")

# ===========================================================================
# 13. 运行反例
# ===========================================================================
slide = content_slide("11 · 运行反例", "失败反例长什么样：最小输入、期望输出、实际输出", 13)
rows = []
for r in runtime_rows:
    rows.append([r["problem"], r["verdict"], r["passed"], r["test"], r["expected"], r["actual"]])
add_table(slide, 0.65, 1.62, [1.25, 1.05, 0.95, 1.6, 3.45, 3.5],
          ["题目", "状态", "通过", "失败测试点", "期望输出", "实际输出"], rows,
          font_size=10.5, header_size=10.5, row_h=0.55, header_h=0.42,
          aligns=["l", "c", "c", "l", "l", "l"], mono_col={4, 5})
add_box(slide, 0.65, 5.55, 12.03, 1.1, ORANGE_LIGHTER, None, radius=0.07)
add_text(slide, 0.88, 5.66, 11.6, 0.85, "反例是反馈的核心：它同时支撑 WA/RE/TLE/MLE 的定位、语句缺失对齐和“为什么错”的解释。\n学生端首次只看到“现象”，第二次及以后（或教师）才显示具体输入/输出。\n反例应最小化、可复现；同一根因不应在提示里重复出现。", 11.5, ORANGE_BROWN, bold=True, line_spacing=1.25)
notes(slide, "这里列出 6 个具体失败反例：7-1 多空格，7-3 少了分隔空格或数值错，7-13 名称长度导致 -nan、float 精度导致小数错、最大规模 RE。反例可以同时支撑判题、缺失语句和反馈。")

# ===========================================================================
# 14-15. 真实缺陷样例
# ===========================================================================
for part in range(2):
    chunk = defect_examples[part * 3:(part + 1) * 3]
    slide = content_slide("12 · 缺陷样例", f"人工标注的真实缺陷（{part + 1}/2）：类型、证据、说明", 14 + part)
    rows = []
    for d in chunk:
        rows.append([d["type"], d["problem"], f"L{d['line']}", d["evidence"], d["note"]])
    add_table(slide, 0.65, 1.62, [1.35, 1.0, 0.7, 4.9, 3.9],
              ["类型", "题目", "行号", "证据（代码）", "说明"], rows,
              font_size=10.5, header_size=10.5, row_h=1.2, header_h=0.44,
              aligns=["l", "l", "c", "l", "l"], mono_col={3})
    if part == 0:
        add_box(slide, 0.65, 5.78, 12.03, 1.1, PALE, LINE, radius=0.07)
        add_text(slide, 0.88, 5.88, 11.5, 0.28, "这三条说明了什么", 12, ORANGE_DARK, bold=True)
        add_bullets(slide, 0.86, 6.18, 11.55, 0.65, [
            "语法/编译问题的证据最直接：行号 + 编译器错误即可定位，适合作为硬性门槛。",
            "边界问题需要题面约束（数组上限、n 范围）才能确认，单看代码容易漏；变量溢出类似。",
            "同一条证据可能同时指向多个类型（如数组开小 → 编译失败/越界），输出时要按根因归类、避免重复扣分。",
        ], size=10.5, space_after=1)
    else:
        add_box(slide, 0.65, 5.15, 12.03, 1.6, PALE, LINE, radius=0.07)
        add_text(slide, 0.88, 5.27, 11.5, 0.28, "从样例看到的规律", 12, ORANGE_DARK, bold=True)
        add_bullets(slide, 0.86, 5.58, 11.55, 1.05, [
            "规则覆盖 13 类静态场景 + 编译检查 + 写法库；未使用、未初始化、不可达、恒真循环、方向错误、越界、重复分支等。",
            "语义类标签（边界/循环/变量）经常需要“题面约束 + 运行反例”才能确认，这是纯规则 F1 偏低的原因。",
            "结构冗余（未使用的宏、重复展开）可静态检出，但它更像质量维度。",
        ], size=11, space_after=2)
    notes(slide, "这些是人工标注里的真实缺陷样例，覆盖语法、边界、变量、循环、思路、结构六类。需要注意：越界、变量溢出、循环逻辑这类问题往往需要题面约束和反例才能确认，这正是纯规则基线偏低的原因。")

# ===========================================================================
# 16. 引擎指标
# ===========================================================================
slide = content_slide("13 · 引擎能力", "已经跑通的指标：编译最稳，规则大多仍是弱信号", 16)
rows = [
    ["M1 解析", "C/C++ 可解析", f"{m1['summary']['cppParsedOk']}/{m1['summary']['cppTotal']}", "7 份失败均含 syntax 标注"],
    ["编译检查", "g++/gcc -fsyntax-only", f"{sum(1 for s in subs if s['compiler'] in CPP and compile_results.get(s['submissionId'], {}).get('ok'))}/444", "失败仅保留 syntax；C++17→20→23 回退"],
    ["M3 匹配", "单参考解 AUC", f"{m3['features']['mainSimilarity']['auc']:.3f}", "替换 Python 参考解后从 0.466 提升"],
    ["M3 匹配", "等价写法库 AUC", f"{m3['features']['nearestLibrarySimilarity']['auc']:.3f}", "校准集；仍只是弱信号"],
    ["M4 规则", "语法 F1", f"{m4_presence['syntax']['f1']:.3f}", "3 题 6/6 CE 对齐"],
    ["M4 规则", "思路偏差 F1", f"{m4_presence['approach_deviation']['f1']:.3f}", "写法库阈值"],
    ["M4 规则", "结构冗余 F1", f"{m4_presence['structural_redundancy']['f1']:.3f}", "静态规则可检但风格波动"],
    ["M4 规则", "变量使用 F1", f"{m4_presence['variable_use']['f1']:.3f}", "需要反例"],
    ["M4 规则", "循环控制 F1", f"{m4_presence['loop_control']['f1']:.3f}", "需要反例"],
    ["M4 规则", "边界处理 F1", f"{m4_presence['boundary']['f1']:.3f}", "最弱"],
    ["M5 提示", "生成提示数", "924", "308 条预测缺陷 × 3 级；0 条泄漏拒绝"],
]
add_table(slide, 0.65, 1.62, [1.3, 2.3, 1.15, 4.9],
          ["能力", "指标", "数值", "说明"], rows,
          font_size=10.5, header_size=10.5, row_h=0.35, header_h=0.42, aligns=["l", "l", "c", "l"])
add_box(slide, 0.65, 6.08, 12.03, 0.82, ORANGE_LIGHTER, None, radius=0.07)
add_text(slide, 0.88, 6.18, 11.6, 0.65, "M1 平均结构规模（已解析 C/C++）：函数 2.78、CFG 节点 37.2、CFG 边 42.1、PDG 边 72.0、数据边 53.1、控制边 18.9。\n说明：M4 的提交级存在性 F1 中，语法是唯一达到 0.9 的类型；其余类型应结合运行测试与反例，而不是单独依赖静态规则。", 10.5, ORANGE_BROWN, bold=True)
notes(slide, "引擎指标：解析 437/444、编译 429/444；单参考解 AUC 0.639、写法库 0.747；M4 提交级 F1 从语法 0.909 一路降到边界 0.067；M5 共 924 条提示，泄漏过滤拒绝 0 条。")

# ===========================================================================
# 17. 语句缺失
# ===========================================================================
slide = content_slide("14 · 语句缺失", "语句缺失：只在“高相似 + 运行失败”时报告，避免误伤不同写法", 17)
steps = [
    ("①", "取 main 语句序列", "M2 归一化 CFG，去掉 entry/exit/merge"),
    ("②", "LCS 对齐", "同题已通过写法 + 参考解，取相似度最高"),
    ("③", "门控", "运行失败 WA/RE/TLE/MLE 且相似度 ≥ 0.8"),
    ("④", "输出", "missing_statement 缺陷 + 三级提示 + 扣分"),
]
for i, (num, head, desc) in enumerate(steps):
    x = 0.65 + i * 3.02
    add_box(slide, x, 1.62, 2.78, 1.18, ORANGE_LIGHTER if i % 2 == 0 else WHITE, LINE, radius=0.08)
    add_text(slide, x + 0.16, 1.72, 0.4, 0.4, num, 18, ORANGE_DARK, bold=True)
    add_text(slide, x + 0.58, 1.74, 2.05, 0.35, head, 12.5, INK, bold=True)
    add_text(slide, x + 0.16, 2.14, 2.5, 0.55, desc, 10.5, INK2, line_spacing=1.05)
add_text(slide, 0.65, 3.02, 6.0, 0.3, "受控变异验证（兰大 7-3 的已通过代码）", 12.5, ORANGE_DARK, bold=True)
mut_rows = [
    ["删除 ans++", "0.957", "变量更新/赋值缺失"],
    ["删除 b -= a[i]", "0.957", "变量更新/赋值缺失"],
    ["删除 cin >> a[i]", "0.870", "输入读取缺失"],
    ["删除 cout 输出", "0.957", "输出缺失"],
    ["不同写法的对照", "0.696 / 0.320", "不报告（低于阈值）"],
]
add_table(slide, 0.65, 3.38, [1.9, 1.25, 2.65], ["变异", "最高相似度", "检测结果"], mut_rows,
          font_size=12, header_size=11.5, row_h=0.44, header_h=0.42, aligns=["l", "c", "l"])
add_box(slide, 6.72, 3.02, 5.96, 2.7, PALE, LINE, radius=0.07)
add_text(slide, 6.95, 3.15, 5.4, 0.28, "过滤与局限", 12, ORANGE_DARK, bold=True)
add_bullets(slide, 6.92, 3.48, 5.55, 2.15, [
    "过滤声明、ios 同步、return 0 等噪声节点。",
    "最多报告 3 条；每条扣 5 分（鲁棒性维度）。",
    "只对齐 main；多函数、跨函数缺失不支持。",
    "依赖与某个已通过写法足够相似；宁可漏报不误报。",
    "尚无独立标注集，只有受控变异验证。",
], size=11, space_after=4)
add_text(slide, 0.65, 6.35, 12.0, 0.45, "下一步：做“插入缺失语句后是否通过测试”的反事实验证，并建设 missing_statement 标注集。", 11.5, ORANGE_BROWN, bold=True)
notes(slide, "语句缺失的判定流程：取 main 语句序列，与同题已通过写法和参考解做 LCS 对齐；只有运行失败且相似度 ≥0.8 才报告。删除 ans++、b-=a[i]、cin、cout 分别能识别为变量更新/输入/输出缺失；不同写法相似度 0.696 不报告。局限是没有独立标注集、只支持 main。")

# ===========================================================================
# 18. 部分分
# ===========================================================================
slide = content_slide("15 · 部分分", "部分分：不把 WA/RE/TLE/MLE 一律判 0 分", 18)
dims = [("编译与结构", 10, ORANGE), ("正确性（测试通过率）", 60, ORANGE_MID), ("语义鲁棒性", 20, ORANGE_LIGHT), ("思路与算法", 10, ORANGE_PALE)]
x = 0.65
for label, maxv, color in dims:
    w = 2.2 if maxv == 60 else 1.85
    add_box(slide, x, 1.62, w, 0.78, color, None, radius=0.1)
    add_text(slide, x + 0.1, 1.7, w - 0.2, 0.28, f"{maxv}", 18, WHITE if maxv != 10 or color != ORANGE_PALE else ORANGE_BROWN, bold=True, align=PP_ALIGN.CENTER)
    add_text(slide, x + 0.06, 2.03, w - 0.12, 0.28, label, 9.5, WHITE if color != ORANGE_PALE else ORANGE_BROWN, align=PP_ALIGN.CENTER)
    x += w + 0.12
add_text(slide, 0.65, 2.62, 6.0, 0.3, "评分示例（按当前默认权重）", 12.5, ORANGE_DARK, bold=True)
rows = []
for verdict, tests, defect, total, formula in score_examples:
    rows.append([verdict, tests, defect, total, formula])
add_table(slide, 0.65, 3.0, [0.8, 0.95, 1.55, 0.9, 3.05], ["状态", "测试", "缺陷", "总分", "计算"], rows,
          font_size=11.5, header_size=11, row_h=0.43, header_h=0.42, aligns=["c", "c", "l", "c", "l"])
add_box(slide, 8.15, 2.62, 4.53, 3.02, PALE, LINE, radius=0.07)
add_text(slide, 8.38, 2.75, 4.1, 0.28, "规则要点", 12, ORANGE_DARK, bold=True)
add_bullets(slide, 8.35, 3.08, 4.15, 2.4, [
    "正确性 = 测试通过率 × 60；无测试的题不计。",
    "缺陷按类型扣鲁棒性：边界/循环/变量各 −4，结构 −2，缺失 −5。",
    "approach 偏差扣掉 10 分思路分。",
    "WA/RE/TLE/MLE 另扣 10 分整体完成度。",
    "没有测试时只给静态部分分，不伪造总分。",
], size=10.5, space_after=4)
add_text(slide, 0.65, 6.3, 12.0, 0.4, "例：7-3 删除 ans++ 的 WA（4/24）→ 10 + 10 + 15 + 10 − 10 = 35 分，而不是 0 分。", 11.5, ORANGE_BROWN, bold=True)
notes(slide, "部分分权重：编译 10、正确性 60、鲁棒性 20、思路 10；WA/RE/TLE/MLE 再扣 10。举例：删除 ans++ 的 7-3 提交通过 4/24，得分 35。没有测试的题目只计算静态部分分。")

# ===========================================================================
# 19. 五类体系
# ===========================================================================
slide = content_slide("16 · 分类体系", "建议的五类分析体系：可兼容六类细标签，也可直接对应策略", 19)
rows = [
    ["A 语法/编译", "syntax", "编译器诊断 + AST", "高：3 题 6/6 CE 对齐；F1 0.909", "门槛与扣分项"],
    ["B 关键语句缺失", "新增 missing_statement", "CFG/PDG + LCS + 运行反例", "原型：受控变异可检出；无标注集", "单列，高相似才报"],
    ["C 语义/行为漏洞", "boundary / loop_control / variable_use", "运行测试 + 静态规则", "中：有测试时较可靠；纯规则 F1 低", "反例驱动扣分与提示"],
    ["D 思路/算法偏差", "approach_deviation", "等价写法库 + 复杂度", "中：写法库 AUC 0.747、单参考 0.639", "提示 / 教师复核信号"],
    ["E 结构/冗余", "structural_redundancy", "AST / 规则 / 重复代码", "静态可检，风格波动大", "低权质量分，不算语义漏洞"],
]
add_table(slide, 0.65, 1.62, [1.7, 3.1, 2.55, 2.35, 2.3],
          ["大类", "对应现有标签", "证据来源", "当前可靠性", "建议用途"], rows,
          font_size=11.5, header_size=11, row_h=0.72, header_h=0.44, aligns=["l", "l", "l", "l", "l"])
add_box(slide, 0.65, 5.92, 12.03, 0.78, PALE, LINE, radius=0.07)
add_text(slide, 0.88, 6.02, 11.6, 0.55, "与判题状态映射：CE→A；WA→B/C；RE→C；TLE→C（死循环）或 D（复杂度）；MLE→C/D；AC 仍可能有 E。\n判题状态应作为独立维度，不要和缺陷类型混成一个字段。", 11, ORANGE_BROWN, bold=True, line_spacing=1.2)
notes(slide, "五类分析体系：A 语法、B 缺失语句、C 语义漏洞、D 思路偏差、E 结构冗余。现有六类细标签继续保留作为证据；判题状态独立维度。这样可以直接回答“语法/缺失/语义”的目标，同时兼容人工标注。")

# ===========================================================================
# 20. 逐文件主类判定
# ===========================================================================
slide = content_slide("17 · 主类判定", "逐文件主类判定：一条优先级规则，450 份各得一个主类", 20)
rule_rows = []
for c in CLASS_ORDER:
    n = primary_counts.get(c, 0)
    rule_rows.append([
        CLASS_LABELS[c], CLASS_TRIGGER[c], n, f"{n / 450 * 100:.1f}%",
        accepted_primary.get(c, 0), rejected_primary.get(c, 0), contains_counts.get(c, 0),
    ])
add_table(slide, 0.65, 1.62, [1.55, 3.0, 0.85, 0.85, 0.95, 0.85, 1.05],
          ["主类", "触发条件", "主类份数", "占比", "accepted", "未通过", "标注含该类"], rule_rows,
          font_size=11, header_size=10.5, row_h=0.42, header_h=0.42, aligns=["l", "l", "c", "c", "c", "c", "c"])
add_text(slide, 0.65, 4.68, 12.0, 0.3, "判定优先级：A 语法/编译 > B 关键语句缺失 > C 语义/行为漏洞 > D 思路/算法偏差 > E 结构/冗余 > N 无标注缺陷", 12, ORANGE_DARK, bold=True)
add_box(slide, 0.65, 5.08, 5.9, 1.72, PALE, LINE, radius=0.07)
add_text(slide, 0.88, 5.19, 5.5, 0.28, "两个必须同时看的维度", 12, ORANGE_DARK, bold=True)
add_bullets(slide, 0.86, 5.5, 5.5, 1.25, [
    "判题状态（AC/CE/WA/RE/TLE/MLE）回答“是否通过”。",
    "主类（A–E/N）回答“代码哪里有问题”。",
    "accepted 的提交可以是 E 或 C；主类 N 也可能 WA。",
], size=11, space_after=2)
add_box(slide, 6.78, 5.08, 5.9, 1.72, WHITE, LINE, radius=0.07)
add_text(slide, 7.0, 5.19, 5.5, 0.28, "为什么 B 类为 0", 12, ORANGE_DARK, bold=True)
add_bullets(slide, 7.0, 5.5, 5.5, 1.25, [
    "450 份 labels-final 中没有 missing_statement 标签。",
    "引擎的原型会输出候选，但没有回写人工标签。",
    "所以 B=0 是口径缺口，不是“没有缺失语句”。",
], size=11, space_after=3)
notes(slide, "逐文件主类判定规则：A 语法/编译 > B 关键语句缺失 > C 语义/行为漏洞 > D 思路/算法偏差 > E 结构/冗余 > N 无标注缺陷。450 份里 N 217、E 94、C 89、D 32、A 18、B 0。B 为 0 是因为还没有 missing_statement 标注，不代表数据里没有缺失语句。")

# ===========================================================================
# 21. 逐文件清单样例
# ===========================================================================
slide = content_slide("18 · 逐文件清单", "逐文件清单样例：每份提交都有判题状态 + 主类", 21)
add_table(slide, 0.65, 1.62, [1.2, 1.15, 1.0, 1.85, 3.3],
          ["题目", "提交尾号", "判题", "主类", "缺陷（细标签）"], primary_sample_rows[:9],
          font_size=11, header_size=10.5, row_h=0.42, header_h=0.42, aligns=["l", "l", "c", "l", "l"])
add_box(slide, 0.65, 5.85, 5.9, 0.95, ORANGE_LIGHTER, None, radius=0.07)
add_text(slide, 0.88, 5.95, 5.5, 0.28, "文件位置", 11.5, ORANGE_DARK, bold=True)
add_text(slide, 0.88, 6.24, 5.55, 0.5, "reports/file-classification.csv（450 行）\nreports/file-classification.json（含规则与统计）", 10.5, INK2)
add_box(slide, 6.78, 5.85, 5.9, 0.95, WHITE, LINE, radius=0.07)
add_text(slide, 7.0, 5.95, 5.5, 0.28, "列说明", 11.5, ORANGE_DARK, bold=True)
add_text(slide, 7.0, 6.24, 5.55, 0.5, "accepted / runtimeVerdict / testsPassed / compileOk\nprimaryClass / secondaryClasses / defectTypes / labelConflict", 10, INK2)
add_text(slide, 0.65, 6.95, 12.0, 0.28, "完整 450 行见 CSV；表中只展示每个主类的示例（尾号为 submissionId 后 8 位）。", 10, MUTED)
notes(slide, "逐文件清单里每份提交都有：题目、提交尾号、判题状态、主类、缺陷细标签；CSV 还包含 accepted、测试通过数、编译结果、次类、置信度和标签冲突标记。完整 450 行在 reports/file-classification.csv。")

# ===========================================================================
# 22. 产品形态
# ===========================================================================
slide = content_slide("19 · 产品形态", "C++ 评阅已进入题型体系：code_submission 题型 + 答题会话", 22)
flow = [
    ("教师", "在题目集新增\n“C++ 代码题”"),
    ("选题库", "从题库选题\n自动带出题面/参考解"),
    ("学生", "会话中提交代码\n同一页看分析"),
    ("引擎", "判题 / 证据 /\n三级提示 / 部分分"),
    ("教师", "答题与成绩\n看代码与评分依据"),
]
for i, (label, desc) in enumerate(flow):
    x = 0.65 + i * 2.44
    fill = ORANGE if i in (0, 3) else (ORANGE_LIGHTER if i in (1, 2, 4) else WHITE)
    add_box(slide, x, 1.62, 2.18, 1.5, fill, None if i in (0, 3) else LINE, radius=0.1)
    add_text(slide, x + 0.15, 1.72, 1.9, 0.3, label, 12.5, WHITE if i in (0, 3) else ORANGE_DARK, bold=True)
    add_text(slide, x + 0.15, 2.08, 1.9, 0.85, desc, 10.5, WHITE if i in (0, 3) else INK, line_spacing=1.05)
    if i < 4:
        add_box(slide, x + 2.2, 2.16, 0.2, 0.36, ORANGE_PALE, shape=MSO_SHAPE.RIGHT_ARROW)
add_text(slide, 0.65, 3.35, 7.0, 0.3, "已经落地的改动", 12.5, ORANGE_DARK, bold=True)
add_bullets(slide, 0.65, 3.68, 6.0, 2.4, [
    "Question.type = code_submission，必须关联 codeProblemId（ContestProblem）。",
    "学生通过 POST /student/sessions/:id/code-answers 提交，同步返回引擎分析。",
    "答案写入 Answer：content=代码、reasoning=分析、scoreBreakdown=评分依据。",
    "教师“答题与成绩”改为 GET /teacher/sessions 下拉选择。",
    "独立 C++ 评阅侧栏已移除；题库历史分析从代码题编辑器进入。",
], size=11.5, space_after=5)
add_box(slide, 7.0, 3.35, 5.68, 2.7, PALE, LINE, radius=0.07)
add_text(slide, 7.22, 3.48, 5.3, 0.28, "前置条件与注意", 12, ORANGE_DARK, bold=True)
add_bullets(slide, 7.2, 3.8, 5.3, 2.1, [
    "运行判题需要 WSL Ubuntu + g++；ID 沙箱依赖本机环境。",
    "只有 3 题有合成测试，其余题只按静态部分分折算。",
    "演示题集尚未放入 code_submission 题目，需教师手动添加。",
    "教师创建题时从题库选择题目，会自动填充题面与参考解。",
    "题库历史答卷与看板保留为教师辅助页；/contest 路由仅教师可访问。",
    "学生端首次只见现象；重复提交/教师查看才显示反例与完整提示。",
], size=11, space_after=5)
notes(slide, "产品侧，C++ 评阅已经改成题目集中的 code_submission 题型：教师选题库题目，学生在会话里提交，教师结果页能看到代码和分析。会话查询也从手输 ID 改成了下拉。运行判题依赖 WSL 和 g++，目前只有 3 题有测试。")

# ===========================================================================
# 21. 数据质量问题
# ===========================================================================
slide = content_slide("20 · 数据质量", "八个数据质量问题：哪些会直接影响策略与结论", 23)
rows = [
    ["accepted 标签噪声", "4/194 运行 WA 但 accepted=True；97 份 accepted 有缺陷", "训练/评估可能学到错误通过标签", "以官方或运行判题为权威；人工确认 4 条"],
    ["accepted 与缺陷不等价", "95 份 accepted 含结构冗余（107 条），3 条 variable_use", "用“无缺陷”衡量通过会冲突", "正确性与代码质量分开"],
    ["标注一致性差异", "精确一致 58.9%；结构冗余 κ≈0.50，语法 κ=1.0", "结构/边界类监督噪声大", "固定规则、双标注、争议复核"],
    ["运行测试覆盖窄", "3/21 题；18 题无测试；高量题未覆盖", "语义层只能靠静态规则", "优先补官方测试/判题状态"],
    ["状态类别不完整", "自然 TLE/MLE 为 0；仅 1 份 RE", "复杂度和资源类诊断缺样本", "选更难题收集样本，或构造受控样本"],
    ["缺少缺失语句标注", "现有六类没有 missing_statement", "缺失语句只能靠原型对齐", "新增标注维度并评估"],
    ["测试与反馈共用", "合成测试同时用于诊断与评分；无正式 sealed test", "存在过拟合/泄漏风险", "划分 visible/hidden/final 三层"],
    ["非 C++ / 解析失败", "6 份 Python/Java；7 份 C++ 解析错误", "不在 C++ 主流程覆盖范围", "单独归类或明确范围"],
]
add_table(slide, 0.65, 1.62, [2.0, 4.0, 2.7, 3.3],
          ["问题", "证据", "影响", "建议"], rows,
          font_size=10.5, header_size=10.5, row_h=0.58, header_h=0.42, aligns=["l", "l", "l", "l"])
notes(slide, "八个数据质量问题：accepted 噪声、accepted 与缺陷不等价、标注一致性、运行覆盖窄、TLE/MLE 缺样本、缺缺失语句标注、测试与反馈共用、非 C++ 与解析失败。其中前两个直接影响评分口径，需要优先解决。")

# ===========================================================================
# 22. 优先级
# ===========================================================================
slide = content_slide("21 · 优先级", "P0–P3：先修口径与标签，再扩数据与评估", 24)
columns = [
    ("P0", "立即处理", ["确认并修正 4 条 accepted 冲突", "明确 official_verdict / quality_defects", "给 7 道高量未覆盖题补测试", "固定报告与复现脚本", "给 4 条冲突样本打标签"],
     "4 条冲突结论一致；至少 6 题具备运行测试", ORANGE),
    ("P1", "近期建设", ["接入官方判题状态", "建设 missing_statement 标注（100 份）", "补高提交量题目官方测试", "定义错误族谱与严重度", "统一错误类型映射表"],
     "450 份有权威状态清单；缺失标注 ≥100 份", ORANGE_MID),
    ("P2", "中期加强", ["收集自然 TLE/MLE / 复杂度样本", "visible / hidden / final 三层测试", "硬编码检测与随机化输入", "提示泄漏率与修复率评测", "沉淀误报/漏报案例库"],
     "TLE/MLE 有样本；三层测试可复现", ORANGE_LIGHT),
    ("P3", "长期完善", ["教师人工复核与置信度校准", "评分一致性与公平性评估", "隐私、脱敏与发布策略", "学习增益与迁移评估", "发布数据卡与版本记录"],
     "教师评分一致性报告；公开数据脱敏", ORANGE_PALE),
]
for i, (p, title, items, acceptance, color) in enumerate(columns):
    x = 0.65 + i * 3.05
    add_box(slide, x, 1.62, 2.82, 4.55, WHITE, LINE, radius=0.06)
    add_box(slide, x, 1.62, 2.82, 0.16, color, shape=MSO_SHAPE.RECTANGLE)
    add_text(slide, x + 0.2, 1.92, 2.45, 0.42, p, 24, color, bold=True)
    add_text(slide, x + 0.2, 2.42, 2.45, 0.28, title, 12, INK, bold=True)
    add_bullets(slide, x + 0.17, 2.82, 2.5, 2.4, items, size=11.5, bullet_color=color, space_after=7)
    add_box(slide, x + 0.18, 5.12, 2.45, 0.015, LINE, shape=MSO_SHAPE.RECTANGLE)
    add_text(slide, x + 0.2, 5.2, 2.45, 0.25, "验收", 9.5, ORANGE_BROWN, bold=True)
    add_text(slide, x + 0.2, 5.46, 2.45, 0.55, acceptance, 10, INK2, line_spacing=1.05)
add_box(slide, 0.65, 6.72, 12.03, 0.36, ORANGE_LIGHTER, None, radius=0.08)
add_text(slide, 0.9, 6.78, 11.5, 0.25, "关键不是堆更多标签，而是让每一类错误都有可验证的证据和独立的测试层。", 10.5, ORANGE_BROWN, bold=True)
notes(slide, "优先级：P0 修口径与标签、补 7 道高量题的测试；P1 接入官方状态和缺失语句标注；P2 补 TLE/MLE 样本、三层测试、硬编码检测；P3 做教师复核、一致性、公平性和隐私。每列下方都有验收标准。")

# ===========================================================================
# 23. 需要确认的五个口径
# ===========================================================================
slide = content_slide("22 · 下一步", "需要你确认的五个口径", 25)
questions = [
    ("01", "accepted 的定义", "以页面原始状态、官方判题状态还是运行判题结果为准？建议分开保存 official_verdict 与 quality_defects。"),
    ("02", "分类体系", "采用五类大类还是保留六类细标签？建议六类细标签 + 五类分析大类 + 独立判题状态。"),
    ("03", "结构冗余的权重", "结构冗余是正确性错误还是质量分？它大量出现在 accepted 上，建议低权重或不计入通过。"),
    ("04", "提示与反例可见性", "第一次只给现象、第二次给反例，是否接受？能降低过拟合，但会增加试错次数。"),
    ("05", "评分权重", "当前 10 / 60 / 20 / 10 与 WA/RE/TLE/MLE 另扣 10 分是否保留？是否按题型调整？"),
]
for i, (num, head, desc) in enumerate(questions):
    y = 1.62 + i * 1.0
    add_text(slide, 0.68, y + 0.02, 0.6, 0.4, num, 22, ORANGE_DARK, bold=True)
    add_text(slide, 1.32, y, 2.1, 0.32, head, 13.5, INK, bold=True)
    add_text(slide, 3.5, y - 0.02, 9.0, 0.72, desc, 12.5, INK2, line_spacing=1.1)
    if i < 4:
        add_box(slide, 0.7, y + 0.82, 11.85, 0.012, LINE, shape=MSO_SHAPE.RECTANGLE)
add_box(slide, 0.65, 6.62, 12.03, 0.42, ORANGE_LIGHTER, None, radius=0.08)
add_text(slide, 0.9, 6.7, 11.5, 0.28, "确认这三个数字就能定下一轮：测试优先级、评分权重、提示可见性。", 10.5, ORANGE_BROWN, bold=True)
notes(slide, "五个需要确认的口径：accepted 的定义、分类体系、结构冗余权重、提示与反例可见性、评分权重。这五个决定直接影响下一轮数据与引擎改造。")

# ===========================================================================
# 24. 结尾
# ===========================================================================
slide = prs.slides.add_slide(BLANK)
set_bg(slide, ORANGE_DARK)
add_box(slide, 9.8, -2.0, 6.2, 6.2, ORANGE_BROWN, shape=MSO_SHAPE.OVAL)
add_box(slide, 0.78, 1.15, 0.8, 0.09, ORANGE_LIGHT, shape=MSO_SHAPE.RECTANGLE)
add_text(slide, 0.82, 1.42, 10.8, 1.55, "让每个 CE / WA / RE / TLE / MLE\n都可解释、可评分、可学习", 32, WHITE, bold=True, line_spacing=1.15)
add_text(slide, 0.82, 3.5, 10.8, 0.65, "先统一口径，再扩数据，最后调策略", 20, ORANGE_LIGHTER)
add_box(slide, 0.82, 4.42, 10.8, 0.02, ORANGE_LIGHT, shape=MSO_SHAPE.RECTANGLE)
add_text(slide, 0.82, 5.9, 10.8, 0.55, "谢谢", 32, WHITE, bold=True)
add_text(slide, 0.82, 6.58, 10.8, 0.3, "course-agent · 竞赛代码数据完整分析报告 · 2026-12-25", 10, ORANGE_PALE)
notes(slide, "总结：目标是让每个 CE、WA、RE、TLE、MLE 都可解释、可评分、可学习。下一步先统一口径，再扩数据，最后调整策略。")

# 属性与保存
prs.core_properties.title = "竞赛代码数据完整分析报告"
prs.core_properties.subject = "course-agent 数据现状、错误分类与策略建议"
prs.core_properties.author = "course-agent"
prs.core_properties.keywords = "C++, code review, data analysis, orange theme"

out_path = OUT / "竞赛代码数据完整分析报告_2026-12-25_橙色主题.pptx"
prs.save(out_path)
print("saved:", out_path)
print("slides:", len(prs.slides))
