# 数据分析报告与逐文件分类

## 正式报告

- [竞赛代码数据完整分析报告_2026-12-25_v2.docx](竞赛代码数据完整分析报告_2026-12-25_v2.docx)：**最新版**，13 页（含 3.6 逐文件主类判定与判题状态交叉表）；上一版 `...docx` 是 13 页旧版，生成时被 WPS 占用，保留未删。
- [竞赛代码数据完整分析报告_2026-12-25_v2.pdf](竞赛代码数据完整分析报告_2026-12-25_v2.pdf)：最新版 PDF。
- [竞赛代码数据完整分析报告_2026-12-25_橙色主题.pptx](竞赛代码数据完整分析报告_2026-12-25_橙色主题.pptx)：橙色主题汇报 PPT，26 页，含 4 张原生图表、逐页讲稿，以及“逐文件主类判定”“逐文件清单样例”两页。

## 逐文件分类判定

- [file-classification.csv](file-classification.csv)：450 份提交的逐文件清单，列包括 submissionId、contest、problemLabel、compiler、accepted、runtimeVerdict、testsPassed/testsTotal、compileOk、primaryClass、primaryLabel、secondaryClasses、allClasses、defectTypes、defectCount、confidence、labelConflict。
- [file-classification.json](file-classification.json)：同一清单的 JSON 版，含规则与统计。
- [classification.md](classification.md)：规则与主类分布说明。

判定规则（主类优先级，严重程度从高到低）：

```
A 语法/编译  →  B 关键语句缺失  →  C 语义/行为漏洞  →  D 思路/算法偏差  →  E 结构/冗余  →  N 无标注缺陷
```

| 主类 | 触发条件 | 份数 | 占比 |
|---|---|---:|---:|
| A 语法/编译 | syntax 或运行 CE | 18 | 4.0% |
| B 关键语句缺失 | missing_statement | 0 | 0.0% |
| C 语义/行为漏洞 | boundary / loop_control / variable_use | 89 | 19.8% |
| D 思路/算法偏差 | approach_deviation | 32 | 7.1% |
| E 结构/冗余 | structural_redundancy 且无更高优先级项 | 94 | 20.9% |
| N 无标注缺陷 | 人工标注无任何缺陷 | 217 | 48.2% |

说明：B 类为 0 是当前标注口径的结果（450 份 labels-final 没有 missing_statement），不代表数据里没有缺失语句；引擎可在有测试且运行失败时给出候选，但尚未回写人工标签。**判题状态（AC/CE/WA/RE/TLE/MLE）与缺陷主类是独立维度**：accepted 的提交仍可能是 E/C；主类为 N 的提交也可能运行 WA（标签噪声 4 条）。

## 生成脚本

- `generate_data_report.py`：DOCX 生成（数据统计 + Pillow 图表 + python-docx）。可传输出文件名，默认 `竞赛代码数据完整分析报告_2026-12-25.docx`。
- `build_orange_deck.py`：橙色主题 PPT 生成（python-pptx 原生图表与表格）。
- `build_classification.py`：逐文件主类判定，输出 CSV/JSON/MD。
- `data-analysis-stats.json`：报告底层的结构化统计。
- `assets/`：DOCX 中的三张图。

重跑（在项目根目录）：

```powershell
$py = "C:\Users\mal17\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe"
& $py reports/build_classification.py
& $py reports/generate_data_report.py "竞赛代码数据完整分析报告_2026-12-25_v2.docx"
& $py reports/build_orange_deck.py
```
