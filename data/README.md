# 数据集说明（contest dataset）

本目录保存论文用竞赛答卷数据集、标注数据及解析/导入脚本。

## 来源

- `2026集训队选拔赛-答卷-20261218221452.zip`：28 份考生答卷 HTML（27 名学生 + 1 个 AI 账号），8 道 C++ 题；`Admins/` 下为空白模板与 8 道题的**参考解**（`0-ANSWER.html`）。
- `兰州大学第9届程序设计竞赛-答卷-20261218223025.zip`：73 份答卷 HTML（70 支队伍 + 3 个 watcher），13 道 C++ 题，含 13 道题的参考解。
- `兰州大学第9届程序设计竞赛-答卷分析-20261201154921.zip`：3 份成绩统计 xlsx（汇总统计，无代码），挂在兰大竞赛下。

原始压缩包在 workspace 根目录，解压后的文件在 `data/raw/`。

## 已入库的数据（SQLite：`backend/prisma/dev.db`）

| 表 | 行数 | 说明 |
|---|---|---|
| `Contest` | 2 | 2026集训队选拔赛、兰州大学第9届程序设计竞赛 |
| `ContestProblem` | 21 | 题面正文 + 参考解（21 份） |
| `Contestant` | 101 | 学号/队号、姓名、组别（选手/watcher）、通过数、答题时长 |
| `Submission` | 450 | C++ 源码、编译器、编译输出、通过与否、逐测试点耗时/内存 |
| `ContestStat` | 3 | 兰大竞赛的三份成绩统计 xlsx（原样 JSON 保存） |
| `Annotation` | 450 | 最终裁定标注（`defectsJson`、置信度） |

通过判定：答卷页面题号右侧状态色为 `#ff3b30` 时记为通过（`accepted=true`），`#00aa00` 记未通过。该映射已用每份答卷头部的「通过数」交叉验证，全部一致（解析脚本输出 `mismatch` 为空）。

## 标注

- 标注规范：`annotation/guidelines_v1.md`
- 两个独立标注：`annotation/labels-annotator-a.jsonl`、`annotation/labels-annotator-b.jsonl`（各 450 条）
- 最终裁定：`annotation/labels-final.jsonl`；裁定规则与人工裁定见 `annotation/adjudication-policy.md`
- 一致性报告：`annotation/agreement-report.md`
- 数据集卡：`annotation/dataset-card.md`

## 运行级判定与合成测试

- 测试集：`data/tests/`（说明见 `data/tests/README.md`）；当前覆盖兰大 7-1、7-3、7-13。
- 运行器：`data/tools/judge_runner.py`、批量驱动 `judge_dataset.py`（WSL Ubuntu + g++，限时限内存）。
- 判定结果：`data/runtime/verdicts.json`（说明见 `data/runtime/README.md`）；194 份 C/C++ 提交得到 AC 175、CE 6、WA 12、RE 1、TLE 0、MLE 0。
- 已发现 4 条 `accepted=True` 标签与运行结果冲突（输出格式不符），需要在后续人工复核。
- 判定已导入数据库（`backend: npm run import:verdicts`）；Web 评阅会实时调用同一运行沙箱并展示 verdict/测试通过数/反例/部分分。

## 引擎（M1 表示层 / M2 归一化 / M3 匹配 / M4 规则检测 / M5 三级提示）

- 说明：`data/engine/README.md`
- 运行：`cd backend && npm run engine:m1`、`npm run engine:compile`、`npm run engine:m3`、`npm run engine:m4`、`npm run engine:evidence`、`npm run engine:m5`
- 评测：`python course-agent/data/tools/evaluate_m3.py`、`evaluate_m4.py`、`make_ablation.py`
- 结果：`data/engine/` 下 `m1-report.md`、`m1-stats.json`、`sample-analysis.json`、`compile-results.json`、`m3-matching.json`、`m3-eval.md`、`m4-defects.json`、`m4-eval.md`、`evidence-v1.json`、`feedback-v1.json`、`m5-report.md`、`ablation.md`
- 单元测试：`npx jest test/engine.spec.ts test/engine-m2m3.spec.ts test/engine-m4.spec.ts test/engine-m5.spec.ts --runInBand`

## 参考解修正

原始导出中兰大 7-1 的参考解是 Python。已用同题已通过的 GXX 提交替换为 C++ 参考解（记录在 `annotation/reference-overrides.json`，脚本 `data/tools/apply_reference_overrides.py` 同时更新 `problems.json` 与数据库）。替换后单参考解相似度 AUC 从 0.466 提升到 0.639。

## 复现步骤

```powershell
# 1. 解压（zip 中央目录为 GBK、本地头为 UTF-8，需手动读压缩数据）
# 2. 解析两场竞赛为 JSON
python course-agent/data/tools/parse_answers.py
# 3. 入库竞赛数据
cd course-agent/backend
npx ts-node -T prisma/import_contest.ts
npx ts-node -T prisma/import_contest.ts ..\data\parsed\contest-2026-lzu.json
# 3b. 用 C++ 提交替换非 C++ 参考解（兰大 7-1）
python course-agent/data/tools/apply_reference_overrides.py
# 4. 导出标注数据、合并/裁定、入库标注
python course-agent/data/tools/export_annotation.py
python course-agent/data/tools/merge_annotations.py
python course-agent/data/tools/finalize_annotations.py
npx ts-node -T prisma/import_annotations.ts
```

导入脚本均可重复执行：竞赛按标题整场替换；标注按 `submissionId` upsert。

## 已知局限

- 原导出页面的测试点「结果」列为空，只有耗时与内存，无法还原每个测试点是否通过。
- 题面中的公式来自 KaTeX，转文本后上标等会降级为普通字符（如 `x_1`）。
- 无官方测试输入数据，动态取证需要另行生成输入。
