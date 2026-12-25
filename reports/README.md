# 数据分析报告

- [竞赛代码数据完整分析报告_2026-12-25.docx](竞赛代码数据完整分析报告_2026-12-25.docx)：当前数据集的完整分析、五类错误分类与策略建议。
- [竞赛代码数据完整分析报告_2026-12-25.pdf](竞赛代码数据完整分析报告_2026-12-25.pdf)：同一报告的 PDF 版本。
- [竞赛代码数据完整分析报告_2026-12-25_橙色主题.pptx](竞赛代码数据完整分析报告_2026-12-25_橙色主题.pptx)：橙色主题汇报 PPT（17 页，含 4 张原生图表与逐页讲稿）。
- `generate_data_report.py`：DOCX 生成脚本（数据统计 + Pillow 图表 + python-docx）。
- `build_orange_deck.py`：橙色主题 PPT 生成脚本（python-pptx 原生图表与形状）。
- `data-analysis-stats.json`：报告底层的结构化统计。
- `assets/`：报告中的三张图。

重跑（在项目根目录）：

```powershell
$py = "C:\Users\mal17\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe"
& $py reports/generate_data_report.py
& $py reports/build_orange_deck.py
```
