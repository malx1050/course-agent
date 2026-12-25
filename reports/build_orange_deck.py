# -*- coding: utf-8 -*-
"""生成橙色主题的《竞赛代码数据完整分析报告》PPT。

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

contest_stats = collections.defaultdict(lambda: {"subs": 0, "accepted": 0, "cpp": 0})
for s in subs:
    c = contest_stats[s["contest"]]
    c["subs"] += 1
    c["accepted"] += 1 if s.get("accepted") else 0
    c["cpp"] += 1 if s["compiler"] in CPP else 0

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

problem_stats = []
for p in problems:
    key = (p["contest"], p["problemLabel"])
    entries = [s for s in subs if s["contest"] == p["contest"] and s["problemLabel"] == p["problemLabel"]]
    runtime_key = f"{p['contest']}|{p['problemLabel']}"
    problem_stats.append({
        "contest": p["contest"],
        "label": p["problemLabel"],
        "short": f"{CONTEST_SHORT.get(p['contest'], p['contest'])} {p['problemLabel']}",
        "total": len(entries),
        "tested": runtime_key in runtime["problems"],
        "subs": len(entries),
    })
problem_stats.sort(key=lambda x: -x["total"])
top8 = problem_stats[:8]
tested = [p for p in problem_stats if p["tested"]]
untested_high = [p for p in problem_stats if not p["tested"] and p["total"] >= 20]
untested_high.sort(key=lambda x: -x["total"])

# accepted 提交中的缺陷类型（按条数）
accepted_defect_counts = collections.Counter()
for s in subs:
    if s.get("accepted"):
        for d in labels[s["submissionId"]].get("defects", []):
            accepted_defect_counts[d["type"]] += 1

# 复合错误
combo_counter = collections.Counter(
    tuple(sorted({d["type"] for d in lab.get("defects", [])}))
    for lab in labels.values()
    if lab.get("defects")
)
distinct_type_dist = collections.Counter(
    len({d["type"] for d in lab.get("defects", [])}) for lab in labels.values()
)
top_combos = combo_counter.most_common(6)

# 编译 / 解析
parse_summary = m1["summary"]
compile_ok = sum(1 for s in subs if s["compiler"] in CPP and compile_results.get(s["submissionId"], {}).get("ok"))
m4_total_defects = sum(len(r["defects"]) for r in m4)
m4_subs_with_defects = sum(1 for r in m4 if r["defects"])

kappa = stats["agreement"]["kappa"]
agreement_exact = stats["agreement"]["exact"]
agreement_presence = stats["agreement"]["presence"]

# 题目数据
runtime_problems = runtime["problems"]

# ---------------------------------------------------------------------------
# 基础绘图工具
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
             align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP, line_spacing=1.0, margin=0.0):
    tb = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = tb.text_frame
    tf.word_wrap = True
    tf.margin_left = Inches(margin)
    tf.margin_right = Inches(margin)
    tf.margin_top = Inches(0.01)
    tf.margin_bottom = Inches(0.01)
    tf.vertical_anchor = anchor
    paragraphs = text.split("\n")
    for i, line in enumerate(paragraphs):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = align
        p.line_spacing = line_spacing
        p.space_after = Pt(2)
        r = p.add_run()
        r.text = line
        style_run(r, size, color, bold=bold, italic=italic)
    return tb


def add_bullets(slide, x, y, w, h, items, size=14, color=INK, bullet_color=ORANGE,
                space_after=7, line_spacing=1.12):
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
        style_run(b, size, bullet_color, bold=True)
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
    add_box(slide, 0.65, 0.43, 0.12, 0.12, ORANGE, shape=MSO_SHAPE.RECTANGLE)
    add_text(slide, 0.9, 0.34, 8.6, 0.32, section, 9.5, ORANGE_DARK, bold=True)
    add_text(slide, 0.65, 0.64, 12.0, 0.55, title, 25, INK, bold=True)
    if subtitle:
        add_text(slide, 0.67, 1.07, 12.0, 0.25, subtitle, 10.5, INK2)
    add_box(slide, 0.65, 1.36, 12.03, 0.015, ORANGE_PALE, shape=MSO_SHAPE.RECTANGLE)
    add_text(slide, 0.65, 7.13, 6.0, 0.2, "course-agent · 竞赛代码数据分析 · 2026-12-25", 7.5, MUTED)
    add_text(slide, 12.0, 7.08, 0.65, 0.25, str(page_no), 10, ORANGE_DARK, bold=True, align=PP_ALIGN.RIGHT)
    return slide


def add_kpi(slide, x, y, w, h, value, label, note=None, highlight=False):
    fill = ORANGE_LIGHTER if highlight else WHITE
    line = ORANGE_PALE if highlight else LINE
    add_box(slide, x, y, w, h, fill, line, radius=0.08)
    add_box(slide, x + 0.18, y + 0.22, 0.055, h - 0.44, ORANGE if highlight else ORANGE_LIGHT, shape=MSO_SHAPE.RECTANGLE)
    if h < 1.16:
        value_size, value_y, label_y, label_size, note_y, note_size = 22, 0.08, 0.52, 10.0, 0.78, 8.2
    elif h < 1.3:
        value_size, value_y, label_y, label_size, note_y, note_size = 24, 0.12, 0.62, 10.5, 0.88, 8.5
    else:
        value_size, value_y, label_y, label_size, note_y, note_size = 26, 0.18, 0.78, 11.5, 1.08, 9
    add_text(slide, x + 0.34, y + value_y, w - 0.46, 0.55, value, value_size, ORANGE_DARK if highlight else INK, bold=True)
    add_text(slide, x + 0.34, y + label_y, w - 0.46, 0.32, label, label_size, INK2, bold=True)
    if note:
        add_text(slide, x + 0.34, y + note_y, w - 0.46, 0.3, note, note_size, MUTED)


def hide_zero_point_labels(series, values):
    """让堆叠图中的 0 不显示数据标签，避免 0 标签在顶部重叠。"""
    for i, value in enumerate(values):
        if value != 0:
            continue
        dl = series.points[i].data_label
        try:
            dl.text_frame.text = ""
            for child in dl._dLbl:
                tag = str(child.tag)
                if tag.endswith("showVal"):
                    child.set("val", "0")
                if tag.endswith("showLegendKey"):
                    child.set("val", "0")
        except Exception:
            pass


def style_chart(chart, font_size=10, legend=False, legend_pos=XL_LEGEND_POSITION.BOTTOM):
    chart.font.name = FONT
    chart.font.size = Pt(font_size)
    chart.font.color.rgb = INK2
    chart.has_legend = legend
    if legend:
        chart.legend.position = legend_pos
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


def bar_chart(slide, x, y, w, h, categories, values, colors, number_format="0",
              chart_type=XL_CHART_TYPE.BAR_CLUSTERED, label_size=9, max_scale=None):
    data = CategoryChartData()
    data.categories = categories
    data.add_series("数值", values)
    chart = slide.shapes.add_chart(chart_type, Inches(x), Inches(y), Inches(w), Inches(h), data).chart
    style_chart(chart, font_size=10, legend=False)
    chart.has_title = False
    plot = chart.plots[0]
    plot.gap_width = 55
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


def text_box_chip(slide, x, y, w, h, text, fill=ORANGE_LIGHTER, color=ORANGE_BROWN, size=10.5, bold=False):
    add_box(slide, x, y, w, h, fill, None, radius=0.25)
    add_text(slide, x + 0.08, y + 0.03, w - 0.16, h - 0.06, text, size, color, bold=bold,
             align=PP_ALIGN.CENTER, anchor=MSO_ANCHOR.MIDDLE)


def notes(slide, text):
    slide.notes_slide.notes_text_frame.text = text


# ===========================================================================
# 1. 封面
# ===========================================================================
slide = prs.slides.add_slide(BLANK)
set_bg(slide, ORANGE_DEEP)
# 装饰圆形
add_box(slide, 9.5, -2.2, 6.6, 6.6, ORANGE_BROWN, shape=MSO_SHAPE.OVAL)
add_box(slide, 11.1, 3.7, 4.3, 4.3, ORANGE_DARK, shape=MSO_SHAPE.OVAL)
add_box(slide, 0.74, 1.06, 0.62, 0.06, ORANGE, shape=MSO_SHAPE.RECTANGLE)
add_text(slide, 0.78, 1.24, 7.0, 0.28, "COURSE-AGENT · DATA REVIEW", 10, ORANGE_PALE, bold=True)
add_text(slide, 0.74, 1.78, 10.9, 1.6, "竞赛代码数据完整分析报告", 38, WHITE, bold=True)
add_text(slide, 0.78, 3.25, 10.5, 0.75, "面向“语法 / 语句缺失 / 语义漏洞”的现状盘点与策略讨论", 18, ORANGE_LIGHTER)
add_box(slide, 0.78, 4.38, 10.95, 0.02, ORANGE_MID, shape=MSO_SHAPE.RECTANGLE)
add_text(slide, 0.78, 4.62, 10.7, 0.5, "450 份提交  ·  21 道题  ·  101 名考生  ·  3 题运行测试", 14, ORANGE_PALE)
add_text(slide, 0.78, 6.48, 10.8, 0.35, "2026-12-25  ·  基于 labels-final、synthetic-tests-v1 与引擎产物", 10, ORANGE_PALE)
notes(slide, "本报告针对现有竞赛代码数据：450 份提交、21 道题、101 名考生。核心目标是盘点数据现状、建立适用于后续策略调整的错误分类，并明确下一步需要优先处理的问题。")

# ===========================================================================
# 2. 核心结论
# ===========================================================================
slide = content_slide("01 · 核心结论", "五句话看清当前数据", 2)
add_kpi(slide, 0.65, 1.55, 2.9, 1.38, "450", "份提交", "2 场竞赛 · 21 道题 · 101 名考生", highlight=True)
add_kpi(slide, 3.69, 1.55, 2.9, 1.38, "233", "份提交有缺陷", "共 385 条缺陷标注")
add_kpi(slide, 6.73, 1.55, 2.9, 1.38, "3 / 21", "题有运行测试", "105 个用例")
add_kpi(slide, 9.77, 1.55, 2.91, 1.38, "4", "条 accepted 实为 WA", "2.1% of 194 运行判定")
add_text(slide, 0.67, 3.25, 3.0, 0.3, "已经确定的", 12, ORANGE_DARK, bold=True)
add_bullets(slide, 0.65, 3.62, 6.0, 2.55, [
    "语法/编译层最可靠：3 题 6 份 CE 与 syntax 标注全部一致。",
    "语义层缺少证据：边界、循环、变量类纯规则 F1 仍偏低。",
    "accepted 与缺陷不是同一维度：97 份 accepted 仍有缺陷标注。",
    "当前数据口径足以做原型，但不足以直接定稿评分权重。",
], size=13)
add_box(slide, 6.95, 3.25, 5.73, 2.95, PALE, LINE, radius=0.06)
add_text(slide, 7.15, 3.42, 5.3, 0.3, "建议的分析大类", 12, ORANGE_DARK, bold=True)
classes = ["A  语法/编译", "B  关键语句缺失", "C  语义/行为漏洞", "D  思路/算法偏差", "E  结构/冗余"]
for i, item in enumerate(classes):
    y = 3.84 + i * 0.4
    add_box(slide, 7.18, y + 0.09, 0.08, 0.08, ORANGE, shape=MSO_SHAPE.RECTANGLE)
    add_text(slide, 7.38, y, 4.9, 0.28, item, 12.5, INK, bold=True)
add_box(slide, 0.65, 6.42, 12.03, 0.48, ORANGE_LIGHTER, None, radius=0.12)
add_text(slide, 0.9, 6.51, 11.5, 0.28, "先统一口径，再扩数据，最后调策略：不要把单一 accepted 或单参考解当作绝对真值。", 12.5, ORANGE_BROWN, bold=True)
notes(slide, "执行摘要：数据已有 450 份人工标注，但运行测试只覆盖 3 道题；语法层可靠，语义层和缺失语句层仍需要测试与反例。accepted 与缺陷标注存在系统性错位，下一步应先统一口径。")

# ===========================================================================
# 3. 数据资产与口径
# ===========================================================================
slide = content_slide("02 · 数据资产", "六层数据资产：从原始答卷到引擎与题集", 3)
cards = [
    ("原始答卷", "450 份", "2 场竞赛 · 21 道题", 0.65, 1.55),
    ("人工标注", "385 条缺陷", "233 份提交 · 双标注裁定", 4.78, 1.55),
    ("数据划分", "293 / 157", "校准 / 测试 · 固定 seed", 8.91, 1.55),
    ("合成测试", "3 题 · 105 用例", "兰大 7-1 / 7-3 / 7-13", 0.65, 3.18),
    ("运行判定", "194 份", "AC 175 · CE 6 · WA 12 · RE 1", 4.78, 3.18),
    ("引擎产物", "M1–M5", "解析、匹配、规则、提示、消融", 8.91, 3.18),
]
for title_text, value, note, x, y in cards:
    add_box(slide, x, y, 3.92, 1.35, WHITE, LINE, radius=0.07)
    add_text(slide, x + 0.22, y + 0.18, 3.5, 0.28, title_text, 10.5, ORANGE_DARK, bold=True)
    add_text(slide, x + 0.22, y + 0.48, 3.5, 0.38, value, 20, INK, bold=True)
    add_text(slide, x + 0.22, y + 0.91, 3.5, 0.25, note, 9, MUTED)
add_box(slide, 0.65, 4.88, 12.03, 1.62, PALE, LINE, radius=0.07)
add_text(slide, 0.9, 5.06, 11.3, 0.3, "口径与边界", 12, ORANGE_DARK, bold=True)
add_bullets(slide, 0.9, 5.4, 11.4, 1.0, [
    "labels-final 是当前缺陷统计来源；synthetic-tests-v1 是当前运行判定来源，并非 OJ 官方测试。",
    "测试集（157 份）未用于校准阈值；运行判定仅覆盖 3/21 题，其余 18 题只有静态分析。",
    "所有数字都可以从 data/annotation、data/runtime、data/engine 与 reports/data-analysis-stats.json 复核。",
], size=11.5, space_after=3)
notes(slide, "数据资产分为六层：原始答卷、人工标注、数据划分、合成测试、运行判定和引擎产物。需要强调：运行判定是合成测试结果，不是官方 OJ 判题状态，官方数据接入仍然是最重要的后续工作。")

# ===========================================================================
# 4. 样本结构
# ===========================================================================
slide = content_slide("03 · 样本结构", "两场竞赛、450 份提交、98.7% 为 C/C++", 4)
add_box(slide, 0.65, 1.55, 5.95, 2.2, WHITE, LINE, radius=0.07)
add_text(slide, 0.9, 1.72, 5.4, 0.3, "2026 集训队选拔赛", 13, ORANGE_DARK, bold=True)
add_text(slide, 0.9, 2.07, 5.4, 0.65, "76", 34, INK, bold=True)
add_text(slide, 0.9, 2.82, 5.4, 0.3, "提交  ·  49 accepted  ·  75 C/C++  ·  28 名考生", 11.5, INK2)
add_box(slide, 6.73, 1.55, 5.95, 2.2, WHITE, LINE, radius=0.07)
add_text(slide, 6.98, 1.72, 5.4, 0.3, "兰州大学第 9 届程序设计竞赛", 13, ORANGE_DARK, bold=True)
add_text(slide, 6.98, 2.07, 5.4, 0.65, "374", 34, INK, bold=True)
add_text(slide, 6.98, 2.82, 5.4, 0.3, "提交  ·  264 accepted  ·  369 C/C++  ·  73 名考生", 11.5, INK2)
add_box(slide, 0.65, 3.98, 12.03, 1.25, ORANGE_LIGHTER, None, radius=0.06)
add_text(slide, 0.9, 4.14, 11.4, 0.28, "总体分布", 11.5, ORANGE_DARK, bold=True)
add_text(slide, 0.9, 4.45, 11.4, 0.48, "450 份提交  ·  313 accepted（69.6%）  ·  444 C/C++（98.7%）  ·  101 名考生", 17, INK, bold=True)
# 语言分布
add_text(slide, 0.67, 5.48, 6.0, 0.28, "编译器 / 语言", 11.5, ORANGE_DARK, bold=True)
chips = [("GXX 328", ORANGE_LIGHTER, ORANGE_BROWN), ("GCC 110", ORANGE_LIGHTER, ORANGE_BROWN),
         ("CLANGXX 4", PALE, INK2), ("MODERN_GCC 2", PALE, INK2), ("PYTHON3 5", WHITE, MUTED), ("JAVAC 1", WHITE, MUTED)]
x = 0.67
for label, fill, color in chips:
    w = 1.18 if len(label) < 9 else 1.55
    text_box_chip(slide, x, 5.85, w, 0.42, label, fill=fill, color=color, size=10, bold=True)
    x += w + 0.12
add_text(slide, 0.67, 6.48, 11.8, 0.28, "说明：6 份 Python/Java 不进入 C++ 解析与运行流程；Contestant 表共 101 人，提交记录中出现 97 个不同考生。", 9.5, MUTED)
notes(slide, "样本来自两场竞赛。C/C++ 占 98.7%，可以支持 C++ 主线的分析；6 份非 C++ 需要单独归类。101 名考生中，97 人留下了提交。")

# ===========================================================================
# 5. 题目提交量与运行测试覆盖
# ===========================================================================
slide = content_slide("04 · 题目覆盖", "运行测试只覆盖 3/21 题，高提交量题目仍未覆盖", 5)
add_box(slide, 0.65, 1.55, 7.35, 4.65, WHITE, LINE, radius=0.05)
add_text(slide, 0.87, 1.7, 6.9, 0.28, "提交量 Top 8（橙色 = 已接入运行测试）", 10.5, INK2, bold=True)
categories = [p["short"] for p in reversed(top8)]
values = [p["total"] for p in reversed(top8)]
colors = [ORANGE if p["tested"] else WARM_GRAY for p in reversed(top8)]
chart = bar_chart(slide, 0.78, 1.95, 7.1, 4.12, categories, values, colors, label_size=9, max_scale=80)
add_text(slide, 8.3, 1.55, 4.35, 0.3, "覆盖情况", 12, ORANGE_DARK, bold=True)
add_text(slide, 8.3, 1.92, 4.2, 0.55, "3 / 21", 34, ORANGE_DARK, bold=True)
add_text(slide, 8.3, 2.53, 4.2, 0.28, "题有运行测试 · 共 105 个用例", 11, INK2)
add_box(slide, 8.3, 2.95, 4.25, 0.95, PALE, None, radius=0.08)
add_text(slide, 8.47, 3.07, 3.95, 0.22, "已覆盖", 9.5, ORANGE_DARK, bold=True)
add_text(slide, 8.47, 3.32, 3.95, 0.45, "兰大 7-1 · 7-3 · 7-13", 12.5, INK, bold=True)
add_text(slide, 8.3, 4.08, 4.25, 0.3, "建议优先补测试（提交量 ≥20 且暂无运行测试）", 9.5, ORANGE_DARK, bold=True)
texts = [f"{p['short']}（{p['total']}）" for p in untested_high]
for i, item in enumerate(texts):
    col = i % 2
    row = i // 2
    text_box_chip(slide, 8.3 + col * 2.15, 4.43 + row * 0.43, 2.0, 0.33, item, fill=WHITE, color=INK2, size=9.5)
add_text(slide, 8.3, 6.22, 4.25, 0.25, "测试覆盖优先于复杂度扩展：先让语义层有证据", 9, MUTED)
notes(slide, "题目提交量显示，兰大 7-1、7-3、7-13 已有运行测试，但兰大 7-8、7-12、7-10、7-5、集训 7-1、7-6、兰大 7-7 等高提交量题目还没有测试。下一批数据建设应优先覆盖它们。")

# ===========================================================================
# 6. 六类标注分布
# ===========================================================================
slide = content_slide("05 · 标注分布", "385 条缺陷：结构冗余、思路偏差、变量使用居前", 6)
add_box(slide, 0.65, 1.55, 7.6, 4.7, WHITE, LINE, radius=0.05)
ordered = sorted(type_stats.items(), key=lambda item: item[1]["defects"])
categories = [TYPE_LABELS[t] for t, _ in ordered]
values = [v["defects"] for _, v in ordered]
shades = [ORANGE_LIGHT, ORANGE_LIGHT, ORANGE_MID, ORANGE_MID, ORANGE, ORANGE_DARK]
chart = bar_chart(slide, 0.8, 1.95, 7.28, 4.15, categories, values, shades, label_size=9, max_scale=125)
add_text(slide, 0.88, 1.69, 6.8, 0.25, "缺陷条数（六类合计 385 条）", 10, INK2, bold=True)
# 右侧数字
add_kpi(slide, 8.55, 1.55, 4.1, 1.15, "385", "条缺陷", "233 / 450 份提交有缺陷", highlight=True)
add_kpi(slide, 8.55, 2.85, 4.1, 1.15, "112", "条结构冗余", "涉及 100 份提交")
add_kpi(slide, 8.55, 4.15, 4.1, 1.15, "97", "条思路偏差", "涉及 91 份提交")
add_text(slide, 8.58, 5.48, 3.95, 0.28, "标注一致性（存在性 κ）", 10.5, ORANGE_DARK, bold=True)
kappa_items = [f"语法/编译 {kappa['syntax']:.3f}", f"思路偏差 {kappa['approach_deviation']:.3f}", f"边界 {kappa['boundary']:.3f}",
               f"变量 {kappa['variable_use']:.3f}", f"循环 {kappa['loop_control']:.3f}", f"结构冗余 {kappa['structural_redundancy']:.3f}"]
for i, item in enumerate(kappa_items):
    col = i % 2
    row = i // 2
    add_text(slide, 8.58 + col * 2.02, 5.82 + row * 0.3, 1.9, 0.25, item, 9, INK2)
notes(slide, "人工标注共 385 条，233 份提交有缺陷。结构冗余、思路偏差、变量使用三类占绝大多数。一致性上，语法和思路偏差较高，结构冗余最低，说明风格类标签的噪声最大。")

# ===========================================================================
# 7. 复合错误模式
# ===========================================================================
slide = content_slide("06 · 复合模式", "多数提交是单一标签；多标签里“思路 + 变量”最常见", 7)
add_kpi(slide, 0.65, 1.55, 2.85, 1.28, "217", "份无缺陷", "占全部提交 48.2%", highlight=True)
add_kpi(slide, 3.64, 1.55, 2.85, 1.28, "154", "份仅 1 类", "单一标签最易解释")
add_kpi(slide, 6.63, 1.55, 2.85, 1.28, "79", "份 2–4 类", "复合错误需要根因合并")
add_kpi(slide, 9.62, 1.55, 3.06, 1.28, "112", "条结构冗余", "最大的单类缺陷")
add_text(slide, 0.67, 3.12, 5.2, 0.3, "最常见的组合（按提交数）", 11.5, ORANGE_DARK, bold=True)
combo_texts = [
    ("仅结构冗余", 94), ("仅思路偏差", 29), ("思路 + 变量", 24),
    ("仅语法/编译", 18), ("思路 + 边界 + 变量", 14), ("思路 + 边界", 13),
]
for i, (label, count) in enumerate(combo_texts):
    col = i % 2
    row = i // 2
    x = 0.67 + col * 3.15
    y = 3.52 + row * 0.62
    add_box(slide, x, y, 2.95, 0.48, WHITE, LINE, radius=0.1)
    add_text(slide, x + 0.15, y + 0.11, 2.1, 0.25, label, 10.5, INK, bold=True)
    add_text(slide, x + 2.25, y + 0.08, 0.55, 0.28, str(count), 14, ORANGE_DARK, bold=True, align=PP_ALIGN.RIGHT)
add_box(slide, 7.25, 3.12, 5.43, 2.7, PALE, LINE, radius=0.07)
add_text(slide, 7.47, 3.3, 5.0, 0.3, "这意味着什么？", 12, ORANGE_DARK, bold=True)
add_bullets(slide, 7.45, 3.66, 5.0, 1.9, [
    "当前标注更像“质量画像”，不是单点语义 bug。",
    "结构冗余常出现在 accepted 提交上，应低权重。",
    "多标签样本需要在评分时做根因合并，避免重复扣分。",
    "思路偏差可作提示/复核信号，不宜直接判错。",
], size=11)
add_box(slide, 0.65, 6.12, 12.03, 0.48, ORANGE_LIGHTER, None, radius=0.08)
add_text(slide, 0.9, 6.2, 11.5, 0.28, "建议同时保留“六类细标签”与“根因大类”；报告与评分都按根因汇总。", 11, ORANGE_BROWN, bold=True)
notes(slide, "多数提交只有一个类型标签；复合错误中最常见的是思路偏差加变量使用。结构冗余是最常见的单类标签，但它大量出现在 accepted 上，说明它是质量维度而不是正确性维度。")

# ===========================================================================
# 8. accepted 与缺陷
# ===========================================================================
slide = content_slide("07 · 口径冲突", "accepted ≠ 无缺陷：97 份通过提交仍有缺陷标注", 8)
add_box(slide, 0.65, 1.55, 5.9, 2.25, WHITE, LINE, radius=0.07)
add_text(slide, 0.9, 1.75, 5.35, 0.28, "accepted 提交 313 份", 11, ORANGE_DARK, bold=True)
add_text(slide, 0.9, 2.08, 5.35, 0.75, "97", 40, ORANGE_DARK, bold=True)
add_text(slide, 2.5, 2.2, 3.7, 0.55, "份仍有缺陷标注\n（31.0% of accepted）", 12, INK2, bold=True)
add_text(slide, 0.9, 3.02, 5.35, 0.55, "其中结构冗余 95 份 / 107 条；variable_use 仅 3 条。\n若只看语法/语义类缺陷，accepted 与标注大体不冲突。", 10.5, INK2)
add_box(slide, 6.78, 1.55, 5.9, 2.25, WHITE, LINE, radius=0.07)
add_text(slide, 7.03, 1.75, 5.35, 0.28, "运行判定 194 份", 11, ORANGE_DARK, bold=True)
add_text(slide, 7.03, 2.08, 5.35, 0.75, "4", 40, ORANGE_DARK, bold=True)
add_text(slide, 7.75, 2.2, 4.85, 0.55, "份 accepted 实际为 WA\n（2.1% of runtime judged）", 12, INK2, bold=True)
add_text(slide, 7.03, 3.02, 5.35, 0.55, "全部是输出格式差异：多空格、少空格。\n完整 ID 与证据见报告第 4.2 节。", 10.5, INK2)
add_box(slide, 0.65, 4.1, 12.03, 2.2, ORANGE_LIGHTER, None, radius=0.07)
add_text(slide, 0.9, 4.28, 11.3, 0.3, "建议把两个字段分开：", 12, ORANGE_DARK, bold=True)
add_box(slide, 0.9, 4.7, 5.55, 1.15, WHITE, LINE, radius=0.06)
add_text(slide, 1.1, 4.84, 5.1, 0.3, "official_verdict / runtime verdict", 11, ORANGE_BROWN, bold=True)
add_text(slide, 1.1, 5.16, 5.1, 0.55, "回答“这道题通过了吗？”\nAC / CE / WA / RE / TLE / MLE", 10.5, INK2)
add_box(slide, 6.75, 4.7, 5.55, 1.15, WHITE, LINE, radius=0.06)
add_text(slide, 6.95, 4.84, 5.1, 0.3, "quality_defects", 11, ORANGE_BROWN, bold=True)
add_text(slide, 6.95, 5.16, 5.1, 0.55, "回答“代码哪里不好、为什么错？”\n语法/缺失/语义/思路/结构", 10.5, INK2)
add_text(slide, 0.67, 6.55, 11.8, 0.28, "仅靠 accepted 训练会丢大量有用信号；仅靠缺陷标签也无法判断是否通过。", 10, MUTED)
notes(slide, "accepted 只表示判题通过，并不等于没有缺陷。97 份 accepted 仍有缺陷标注，其中大多是结构冗余。反过来，运行判定又发现 4 份 accepted 实际是 WA。建议把判题状态和缺陷与质量分开保存。")

# ===========================================================================
# 9. 运行级判定
# ===========================================================================
slide = content_slide("08 · 运行判定", "3 道简单题、194 份 C/C++：AC 175，CE 6，WA 12，RE 1", 9)
add_box(slide, 0.65, 1.55, 7.55, 4.75, WHITE, LINE, radius=0.05)
chart_data = CategoryChartData()
chart_data.categories = ["7-1", "7-3", "7-13"]
for verdict in ["AC", "CE", "WA", "RE"]:
    chart_data.add_series(verdict, [
        collections.Counter(r["verdict"] for r in runtime_problems[k]["results"]).get(verdict, 0)
        for k in ["兰州大学第9届程序设计竞赛|7-1", "兰州大学第9届程序设计竞赛|7-3", "兰州大学第9届程序设计竞赛|7-13"]
    ])
chart = slide.shapes.add_chart(XL_CHART_TYPE.COLUMN_STACKED, Inches(0.82), Inches(1.85), Inches(7.2), Inches(4.25), chart_data).chart
style_chart(chart, font_size=10, legend=True)
chart.has_title = False
plot = chart.plots[0]
plot.gap_width = 75
plot.has_data_labels = True
plot.data_labels.font.size = Pt(9)
plot.data_labels.font.bold = True
plot.data_labels.font.color.rgb = WHITE
try:
    plot.data_labels.position = XL_LABEL_POSITION.CENTER
except Exception:
    pass
for i, verdict in enumerate(["AC", "CE", "WA", "RE"]):
    series = plot.series[i]
    series.format.fill.solid()
    series.format.fill.fore_color.rgb = VERDICT_COLORS[verdict]
    series.format.line.fill.background()
    series_values = [
        collections.Counter(r["verdict"] for r in runtime_problems[k]["results"]).get(verdict, 0)
        for k in ["兰州大学第9届程序设计竞赛|7-1", "兰州大学第9届程序设计竞赛|7-3", "兰州大学第9届程序设计竞赛|7-13"]
    ]
    hide_zero_point_labels(series, series_values)
add_text(slide, 0.87, 1.65, 6.9, 0.25, "兰大 7-1 / 7-3 / 7-13；WSL g++ 15.2 · -O2 · 2s / 256MB", 9.5, INK2)
add_text(slide, 8.48, 1.6, 4.1, 0.3, "总览", 11.5, ORANGE_DARK, bold=True)
add_kpi(slide, 8.48, 1.95, 4.15, 1.1, "194", "份 C/C++ 提交", "3 道题 · 105 个测试点", highlight=True)
add_kpi(slide, 8.48, 3.18, 4.15, 1.1, "175", "AC", "CE 6 · WA 12 · RE 1")
add_kpi(slide, 8.48, 4.41, 4.15, 1.1, "6/6", "CE 与 syntax 一致", "这 3 题的语法层完全对齐")
add_box(slide, 0.65, 6.43, 12.03, 0.38, ORANGE_LIGHTER, None, radius=0.08)
add_text(slide, 0.9, 6.5, 11.5, 0.25, "自然样本暂无 TLE/MLE；分类器已用人工构造程序验证（死循环、128MB/64MB）。", 9.5, ORANGE_BROWN, bold=True)
notes(slide, "运行判定覆盖了兰大 7-1、7-3、7-13。194 份 C/C++ 提交中 175 份 AC，6 份 CE，12 份 WA，1 份 RE。6 份 CE 与 syntax 标注完全对应；自然样本没有 TLE 和 MLE，但分类器已经用构造样本验证过。")

# ===========================================================================
# 10. 标签冲突与数据质量
# ===========================================================================
slide = content_slide("09 · 数据质量", "4 份 accepted 实为 WA；验收口径需要人工确认", 10)
add_text(slide, 0.67, 1.52, 6.0, 0.28, "运行判定 vs accepted 标签冲突", 10.5, ORANGE_DARK, bold=True)
# 表格式卡片
rows = [
    ("兰大 7-1", "cmxt3goy100cq3xi5t0pzcfcx", "0/60", "contest ! 多了空格"),
    ("兰大 7-3", "cmxt3goy500cz3xi5tnz4cphp", "0/24", "输出 31，少分隔空格"),
    ("兰大 7-3", "cmxt3gox000b33xi528ucucb2", "0/24", "输出 31，少分隔空格"),
    ("兰大 7-13", "cmxt3goub006s3xi50uwynnq0", "0/21", "(^-^)2.27 缺空格"),
]
y0 = 1.9
for i, (prob, sid, passed, issue) in enumerate(rows):
    y = y0 + i * 0.61
    fill = ORANGE_LIGHTER if i % 2 == 0 else WHITE
    add_box(slide, 0.65, y, 7.35, 0.52, fill, None, radius=0.07)
    add_text(slide, 0.82, y + 0.11, 1.05, 0.25, prob, 9.5, ORANGE_DARK, bold=True)
    add_text(slide, 1.95, y + 0.11, 3.5, 0.25, sid, 8.5, INK2)
    add_text(slide, 5.65, y + 0.11, 0.7, 0.25, passed, 9.5, INK2)
    add_text(slide, 6.3, y + 0.11, 1.6, 0.25, issue, 9, INK2)
add_text(slide, 0.67, 4.52, 7.2, 0.25, "其他数据质量问题", 10.5, ORANGE_DARK, bold=True)
add_bullets(slide, 0.65, 4.85, 7.3, 1.7, [
    "1 份拒绝提交没有缺陷标注：兰大 7-12 / PYTHON3。",
    "结构冗余 κ≈0.502；边界/循环 κ≈0.63–0.68；语法和思路偏差较高。",
    "18/21 题没有运行测试；自然 TLE/MLE 为 0；缺少 missing_statement 标注。",
], size=10.5, space_after=4)
add_box(slide, 8.35, 1.55, 4.32, 4.9, PALE, LINE, radius=0.07)
add_text(slide, 8.58, 1.75, 3.9, 0.3, "需要确认的口径", 12, ORANGE_DARK, bold=True)
add_bullets(slide, 8.55, 2.15, 3.85, 3.9, [
    "accepted 以页面原始状态还是官方/运行判题结果为准？",
    "是否保留六类细标签，并叠加五类分析大类？",
    "结构冗余是否扣分？建议低权重或只看质量。",
    "提示/反例是否首次只给现象，重复后再给？",
    "评分权重是否保持 10 / 60 / 20 / 10？",
], size=10.5, space_after=8)
notes(slide, "运行判定与 accepted 有 4 条冲突，都是输出格式差异。建议人工确认后修正原始 accepted 字段。另外，数据质量问题还包括 1 份拒绝提交无标注、结构冗余一致性较低、18 道题没有运行测试以及缺少缺失语句标注。")

# ===========================================================================
# 11. 当前引擎能力
# ===========================================================================
slide = content_slide("10 · 引擎能力", "语法层已可用，语义层仍需要测试与反例支撑", 11)
add_box(slide, 0.65, 1.55, 7.3, 4.75, WHITE, LINE, radius=0.05)
add_text(slide, 0.88, 1.69, 6.8, 0.25, "M4 规则：提交级存在性 F1（校准集 290 份 C/C++）", 9.5, INK2, bold=True)
f1_order = ["syntax", "approach_deviation", "structural_redundancy", "variable_use", "loop_control", "boundary"]
f1_categories = [TYPE_LABELS[t] for t in f1_order]
f1_values = [round(m4_presence[t]["f1"], 3) for t in f1_order]
f1_colors = [ORANGE_DARK, ORANGE, ORANGE_MID, ORANGE_LIGHT, ORANGE_PALE, WARM_GRAY]
chart = bar_chart(slide, 0.8, 1.95, 7.0, 4.15, list(reversed(f1_categories)), list(reversed(f1_values)),
                  list(reversed(f1_colors)), number_format="0.000", label_size=9, max_scale=1.0)
add_kpi(slide, 8.2, 1.55, 4.45, 1.18, "437/444", "M1 可解析 C/C++", "7 份失败均含 syntax 标注")
add_kpi(slide, 8.2, 2.88, 4.45, 1.18, "429/444", "编译检查通过", "编译作为 syntax 权威")
add_kpi(slide, 8.2, 4.2, 4.45, 1.18, "0.747", "写法库最近邻 AUC", "单参考解 AUC 0.639")
add_kpi(slide, 8.2, 5.53, 4.45, 1.18, "924", "M5 生成提示数", "308 条预测缺陷 · 0 条泄漏拒绝")
notes(slide, "引擎的语法层最可靠：编译检查与语法标注高度一致。M4 规则的提交级 F1 除了语法之外都偏低，尤其是边界和循环；因此语义层必须由运行测试和反例提供证据。M3 的写法库信号比单参考解明显更好，但仍只是弱信号。")

# ===========================================================================
# 12. 语句缺失与部分分
# ===========================================================================
slide = content_slide("11 · 缺失与评分", "语句缺失：高相似才报；评分：用部分分替代 0/100", 12)
# 流程
steps = [
    ("① main CFG\n语句序列", ORANGE_LIGHTER),
    ("② 与已通过写法\n+ 参考解 LCS 对齐", PALE),
    ("③ 运行失败且\n相似度 ≥ 0.8", ORANGE_LIGHT),
    ("④ missing_statement\n证据 + 三级提示", ORANGE),
]
for i, (label, fill) in enumerate(steps):
    x = 0.65 + i * 3.0
    add_box(slide, x, 1.55, 2.7, 0.9, fill, None, radius=0.1)
    add_text(slide, x + 0.13, 1.68, 2.45, 0.62, label, 10.5, WHITE if i == 3 else INK, bold=True, align=PP_ALIGN.CENTER, anchor=MSO_ANCHOR.MIDDLE)
    if i < 3:
        add_box(slide, x + 2.76, 1.86, 0.2, 0.27, ORANGE_PALE, shape=MSO_SHAPE.RIGHT_ARROW)
# 变异表
add_text(slide, 0.67, 2.78, 6.0, 0.28, "受控变异验证（兰大 7-3 的已通过代码）", 10.5, ORANGE_DARK, bold=True)
add_box(slide, 0.65, 3.12, 6.05, 2.65, WHITE, LINE, radius=0.05)
mut_rows = [
    ("删除 ans++", "0.957", "变量更新缺失"),
    ("删除 b -= a[i]", "0.957", "变量更新缺失"),
    ("删除 cin", "0.870", "输入读取缺失"),
    ("删除 cout", "0.957", "输出缺失"),
]
for i, (mut, sim, result) in enumerate(mut_rows):
    y = 3.3 + i * 0.57
    add_text(slide, 0.9, y, 2.0, 0.28, mut, 11, INK, bold=True)
    add_text(slide, 3.0, y, 0.85, 0.28, sim, 11, ORANGE_DARK, bold=True)
    add_text(slide, 3.95, y, 2.45, 0.28, result, 11, INK2)
# 评分
add_text(slide, 7.0, 2.78, 5.3, 0.28, "部分分评分（默认权重，可调）", 10.5, ORANGE_DARK, bold=True)
score_items = [("编译与结构", "10"), ("正确性（测试通过率）", "60"), ("语义鲁棒性", "20"), ("思路与算法", "10")]
for i, (label, value) in enumerate(score_items):
    y = 3.15 + i * 0.49
    add_box(slide, 7.0, y, 5.65, 0.4, WHITE if i % 2 else PALE, LINE, radius=0.1)
    add_text(slide, 7.2, y + 0.07, 3.9, 0.25, label, 10.5, INK)
    add_text(slide, 11.9, y + 0.05, 0.55, 0.28, value, 14, ORANGE_DARK, bold=True, align=PP_ALIGN.RIGHT)
add_text(slide, 7.0, 5.2, 5.7, 0.55, "WA / RE / TLE / MLE 另扣 10 分整体完成度；\n没有测试的题目只给静态部分分，不伪造正确性总分。", 10, INK2)
notes(slide, "语句缺失检测只在运行失败且与已通过写法高度相似时报告，避免误伤不同写法；删除计数器更新、余额扣减、输入、输出都能被识别。部分分使用 10/60/20/10 的默认权重，WA/RE/TLE/MLE 再扣 10 分，但没有测试的题目不伪造正确性总分。")

# ===========================================================================
# 13. 五类分析体系
# ===========================================================================
slide = content_slide("12 · 分类体系", "建议的五类分析体系：兼容六类细标签，又便于策略调整", 13)
headers = ["大类", "对应现有标签", "核心证据", "当前可靠性", "建议用途"]
data_rows = [
    ["A 语法/编译", "syntax", "编译器诊断 + AST", "高：3 题 6/6 CE 对齐；F1 0.909", "门槛与扣分项"],
    ["B 关键语句缺失", "新增 missing_statement", "CFG/PDG + LCS + 反例", "原型：受控变异可检出", "单独列类，高相似才报"],
    ["C 语义/行为漏洞", "boundary / loop_control / variable_use", "运行测试 + 静态规则", "中：有测试时较可靠", "反例驱动扣分与提示"],
    ["D 思路/算法偏差", "approach_deviation", "等价写法库 / 复杂度", "中：写法库 AUC 0.747", "提示 / 教师复核信号"],
    ["E 结构/冗余", "structural_redundancy", "AST / 规则 / 重复代码", "静态可检，风格波动大", "低权质量分，不算语义漏洞"],
]
# 使用自绘表格（PPT 原生表格也可，但自绘卡片更易控制配色）
add_box(slide, 0.65, 1.55, 12.03, 0.48, ORANGE_DARK, None, radius=0.03)
cols = [0.82, 2.75, 5.55, 8.25, 10.8]
widths = [1.8, 2.7, 2.6, 2.4, 1.7]
for i, h in enumerate(headers):
    add_text(slide, cols[i], 1.65, widths[i], 0.28, h, 9.5, WHITE, bold=True)
for r, row in enumerate(data_rows):
    y = 2.08 + r * 0.8
    fill = ORANGE_LIGHTER if r % 2 == 0 else WHITE
    add_box(slide, 0.65, y, 12.03, 0.7, fill, None, radius=0.02)
    for i, val in enumerate(row):
        add_text(slide, cols[i], y + 0.16, widths[i], 0.4, val, 8.8, INK if i == 0 else INK2, bold=(i == 0))
add_box(slide, 0.65, 6.23, 12.03, 0.55, PALE, LINE, radius=0.08)
add_text(slide, 0.88, 6.34, 11.5, 0.32, "与判题状态映射：CE→A；WA→B/C；RE→C；TLE→C（死循环）或 D（复杂度）；MLE→C/D；AC 仍可能有 E。", 10.5, ORANGE_BROWN, bold=True)
notes(slide, "建议保留六类细标签作为可复核证据，在上面建立五类分析大类：语法、缺失语句、语义、思路、结构。这样既兼容已标注数据，也能直接回答用户的目标。判题状态作为独立维度，不要和缺陷类型混成一个字段。")

# ===========================================================================
# 14. 产品形态
# ===========================================================================
slide = content_slide("13 · 产品形态", "C++ 评阅已进入题型体系：不再是独立模块", 14)
flow = [
    ("教师", "在题目集里\n新增“C++ 代码题”"),
    ("选题库", "从题库选择题目\n自动带出题面和参考解"),
    ("学生", "在答题会话中\n提交 C++ 代码"),
    ("引擎", "判题 / 证据 / 三级提示\n部分分"),
    ("教师", "答题与成绩中\n查看代码和分析"),
]
for i, (label, desc) in enumerate(flow):
    x = 0.65 + i * 2.42
    fill = ORANGE if i in (0, 3) else (ORANGE_LIGHTER if i in (1, 2, 4) else WHITE)
    add_box(slide, x, 1.65, 2.15, 1.55, fill, None if i in (0, 3) else LINE, radius=0.1)
    add_text(slide, x + 0.16, 1.8, 1.85, 0.28, label, 12, WHITE if i in (0, 3) else ORANGE_DARK, bold=True)
    add_text(slide, x + 0.16, 2.17, 1.85, 0.85, desc, 9.5, WHITE if i in (0, 3) else INK, line_spacing=1.05)
    if i < 4:
        add_box(slide, x + 2.19, 2.22, 0.18, 0.32, ORANGE_PALE, shape=MSO_SHAPE.RIGHT_ARROW)
add_box(slide, 0.65, 3.55, 12.03, 1.6, PALE, LINE, radius=0.07)
add_text(slide, 0.88, 3.72, 11.5, 0.3, "同时完成的变化", 11.5, ORANGE_DARK, bold=True)
add_bullets(slide, 0.86, 4.06, 11.45, 1.0, [
    "教师侧栏的独立“C++ 评阅”入口已移除；题库历史分析从代码题编辑器中进入。",
    "教师“答题与成绩”的会话查询由手输 ID 改为下拉菜单，显示学生、题集、状态。",
    "学生提交后在同一页面看到分析；教师结果页展示学生代码与评分依据。",
], size=10.5, space_after=4)
add_box(slide, 0.65, 5.48, 12.03, 1.0, ORANGE_LIGHTER, None, radius=0.07)
add_text(slide, 0.9, 5.63, 11.5, 0.55, "产品目标：让 C++ 题成为普通题型，分析成为答题记录的一部分，使 CE/WA/RE/TLE/MLE 都能解释、能评分、能复盘。", 13, ORANGE_BROWN, bold=True)
notes(slide, "产品侧，C++ 评阅不再是一个独立侧栏模块，而是题目集里的 C++ 代码题。教师在题目集里选择题库题目，学生在会话中提交，教师结果页能看到代码和分析。会话查询也改成了下拉菜单。")

# ===========================================================================
# 15. 策略与优先级
# ===========================================================================
slide = content_slide("14 · 策略建议", "先统一口径，再扩数据，最后做防过拟合与权重调整", 15)
columns = [
    ("P0", "立即处理", ["确认并修正 4 条 accepted 冲突", "明确 official_verdict / quality_defects", "给 7 道高量未覆盖题补测试", "固定报告与复现脚本"], ORANGE,
     "4 条冲突结论一致；至少 6 题具备运行测试"),
    ("P1", "近期建设", ["接入官方判题状态", "建设 missing_statement 标注（100 份）", "补高提交量题目官方测试", "定义错误族谱与严重度"], ORANGE_MID,
     "450 份有权威状态清单；缺失标注 ≥100 份"),
    ("P2", "中期加强", ["收集自然 TLE/MLE / 复杂度样本", "visible / hidden / final 三层测试", "硬编码检测与随机化输入", "提示泄漏率与修复率评测"], ORANGE_LIGHT,
     "TLE/MLE 有样本；三层测试可复现"),
    ("P3", "长期完善", ["教师人工复核与置信度校准", "评分一致性与公平性评估", "隐私、脱敏与发布策略", "学习增益与迁移评估"], ORANGE_PALE,
     "教师评分一致性报告；公开数据脱敏"),
]
for i, (p, title, items, color, acceptance) in enumerate(columns):
    x = 0.65 + i * 3.05
    add_box(slide, x, 1.55, 2.82, 4.65, WHITE, LINE, radius=0.06)
    add_box(slide, x, 1.55, 2.82, 0.14, color, shape=MSO_SHAPE.RECTANGLE)
    add_text(slide, x + 0.2, 1.85, 2.45, 0.4, p, 22, color, bold=True)
    add_text(slide, x + 0.2, 2.35, 2.45, 0.28, title, 11, INK, bold=True)
    add_bullets(slide, x + 0.17, 2.78, 2.5, 2.5, items, size=10.2, bullet_color=color, space_after=7)
    add_box(slide, x + 0.18, 5.15, 2.45, 0.012, LINE, shape=MSO_SHAPE.RECTANGLE)
    add_text(slide, x + 0.2, 5.28, 2.45, 0.25, "验收", 9, ORANGE_BROWN, bold=True)
    add_text(slide, x + 0.2, 5.58, 2.45, 0.42, acceptance, 9, INK2, line_spacing=1.0)
add_box(slide, 0.65, 6.4, 12.03, 0.4, ORANGE_LIGHTER, None, radius=0.08)
add_text(slide, 0.9, 6.48, 11.5, 0.25, "数据建设的关键不是堆更多标签，而是让每一类错误都有可验证的证据和独立的测试层。", 10, ORANGE_BROWN, bold=True)
notes(slide, "优先级上，P0 是先修正标签和口径、给高提交量题目补测试；P1 是官方判题状态和缺失语句标注；P2 是 TLE/MLE 样本、三层测试和防过拟合；P3 是教师复核、公平性和隐私。")

# ===========================================================================
# 16. 待确认
# ===========================================================================
slide = content_slide("15 · 下一步", "需要确认的五个口径", 16)
questions = [
    ("01", "accepted 的定义", "以页面原始状态、官方判题状态还是运行判题结果为准？建议分开保存 official_verdict 与 quality_defects。"),
    ("02", "分类体系", "采用五类大类，还是保留六类细标签？建议六类细标签 + 五类分析大类 + 独立判题状态。"),
    ("03", "结构冗余的权重", "结构冗余是正确性错误还是质量分？它大量出现在 accepted 上，建议低权重或不计入通过。"),
    ("04", "提示与反例的可见性", "第一次只给现象、第二次给反例，是否接受？这能降低过拟合，但会增加试错次数。"),
    ("05", "评分权重", "当前 10 / 60 / 20 / 10 与 WA/RE/TLE/MLE 另扣 10 分是否保留？是否需要按题型调整？"),
]
for i, (num, head, desc) in enumerate(questions):
    y = 1.62 + i * 0.98
    add_text(slide, 0.68, y + 0.05, 0.55, 0.4, num, 18, ORANGE_DARK, bold=True)
    add_text(slide, 1.25, y, 2.35, 0.3, head, 11.5, INK, bold=True)
    add_text(slide, 3.75, y, 8.75, 0.7, desc, 10.5, INK2)
    if i < 4:
        add_box(slide, 0.7, y + 0.82, 11.85, 0.012, LINE, shape=MSO_SHAPE.RECTANGLE)
add_box(slide, 0.65, 6.5, 12.03, 0.38, ORANGE_LIGHTER, None, radius=0.08)
add_text(slide, 0.9, 6.57, 11.5, 0.25, "报告文件：reports/竞赛代码数据完整分析报告_2026-12-25.docx（配置脚本可重跑）", 9.2, ORANGE_BROWN)
notes(slide, "最后列出五个需要确认的口径：accepted 的定义、分类体系、结构冗余权重、提示与反例可见性、评分权重。这五个决定会直接影响下一轮数据和引擎的改造方向。")

# ===========================================================================
# 17. 结尾
# ===========================================================================
slide = prs.slides.add_slide(BLANK)
set_bg(slide, ORANGE_DARK)
add_box(slide, 9.8, -2.0, 6.2, 6.2, ORANGE_BROWN, shape=MSO_SHAPE.OVAL)
add_box(slide, 0.78, 1.15, 0.75, 0.08, ORANGE_LIGHT, shape=MSO_SHAPE.RECTANGLE)
add_text(slide, 0.82, 1.4, 10.8, 1.55, "让每个 CE / WA / RE / TLE / MLE\n都可解释、可评分、可学习", 30, WHITE, bold=True, line_spacing=1.15)
add_text(slide, 0.82, 3.35, 10.8, 0.65, "先统一口径，再扩数据，最后调策略", 19, ORANGE_LIGHTER)
add_box(slide, 0.82, 4.25, 10.8, 0.02, ORANGE_LIGHT, shape=MSO_SHAPE.RECTANGLE)
add_text(slide, 0.82, 5.75, 10.8, 0.55, "谢谢", 30, WHITE, bold=True)
add_text(slide, 0.82, 6.45, 10.8, 0.3, "course-agent · 竞赛代码数据完整分析报告 · 2026-12-25", 9.5, ORANGE_PALE)
notes(slide, "总结：目标不是简单地给失败代码判零分，而是让每一个 CE、WA、RE、TLE、MLE 都能被解释、被评分、被学习。下一步先统一口径，再扩数据，最后调整策略。")

# 属性与保存
prs.core_properties.title = "竞赛代码数据完整分析报告"
prs.core_properties.subject = "course-agent 数据现状、错误分类与策略建议"
prs.core_properties.author = "course-agent"
prs.core_properties.keywords = "C++, code review, data analysis, orange theme"

out_path = OUT / "竞赛代码数据完整分析报告_2026-12-25_橙色主题.pptx"
prs.save(out_path)
print("saved:", out_path)
print("slides:", len(prs.slides))
