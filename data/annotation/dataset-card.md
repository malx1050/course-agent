# 数据标注数据集卡 v1.0

## 数据来源

- 2026 集训队选拔赛：8 题、28 份答卷（含 1 个 AI 账号）
- 兰州大学第 9 届程序设计竞赛：13 题、73 份答卷（70 支队伍 + 3 个 watcher）
- 合计：**21 题、101 个参赛主体、450 份提交（通过 313、未通过 137）**
- 全部来自课程/竞赛历史答卷，原始 HTML 由两个 zip 导入（见 `data/README.md`）

## 标注规范

见 `guidelines_v1.md`。六类缺陷：`syntax`、`boundary`、`loop_control`、`variable_use`、`approach_deviation`、`structural_redundancy`。

## 标注过程

1. 两个独立子 agent（annotator-a、annotator-b）按同一规范对 **全部 450 份**提交逐条独立标注，互不可见结果。
2. 负责人（lead）跑一致性分析：逐类 Cohen's κ、按行区间重叠（≥50%）做缺陷级匹配。
3. 负责人按裁定规则生成最终集并逐条人工裁定 12 条类型冲突/通过样例争议。

### 一致性（annotator-a vs annotator-b）

| 类型 | A 条数 | B 条数 | κ（提交级存在/不存在） | 缺陷级匹配 F1* |
|---|---:|---:|---:|---:|
| syntax | 18 | 18 | 1.000 | 0.778 |
| boundary | 52 | 31 | 0.677 | 0.627 |
| loop_control | 12 | 10 | 0.627 | 0.545 |
| variable_use | 67 | 56 | 0.650 | 0.553 |
| approach_deviation | 91 | 80 | 0.905 | 0.854 |
| structural_redundancy | 99 | 49 | 0.502 | 0.432 |

- 缺陷集合完全一致：265/450（58.9%）；任一缺陷存在性一致：393/450（κ=0.746）。
- * F1 以 B 为参照计算 A（精确率：B 中有多少被 A 匹配；召回率：A 中有多少匹配到 B 的缺陷）。

### 裁定规则（lead 为准）

详见 `adjudication-policy.md`。要点：并集优先、同类型重叠合并、`syntax` 为准不入其它类型；12 条逐条人工裁定（见裁定日志）。

## 最终标注集

- 文件：`labels-final.jsonl`（450 行，与 `submissions.jsonl` 行序一致）
- 有缺陷：**233** 份；无缺陷：**217** 份；缺陷实例：**385** 条

| 类型 | 条数 |
|---|---:|
| syntax | 22 |
| boundary | 55 |
| loop_control | 15 |
| variable_use | 84 |
| approach_deviation | 97 |
| structural_redundancy | 112 |

- confidence：high 357 / medium 92 / low 1
- 已通过提交中仍有标注的：97 份（绝大多数为 `structural_redundancy`；另有 3 份 `variable_use` 的潜在类型错误，保留为“测试未覆盖缺陷”的例子）
- 编译失败：18 份（仅 `syntax`；其中 4 份包含两条编译错误）

## 入库

- 表：`Annotation`（`submissionId` 唯一，`defectsJson`、`confidence`、`annotator`）
- 导入脚本：`backend/prisma/import_annotations.ts`
- 校验：450/450 条全部匹配到 `Submission`，无缺失

## 划分（待冻结）

建议在引擎开发前冻结：按题目分层，约 60% 校准/开发、40% 测试；测试集在最终评测前不参与阈值调参。当前版本尚未划分。

## 原始文件

| 文件 | 说明 |
|---|---|
| `submissions.jsonl` | 450 份提交（代码、OJ 通过状态、编译输出、测试点数量） |
| `problems.json` | 21 题题面 + 参考解 |
| `labels-annotator-a.jsonl` / `labels-annotator-b.jsonl` | 两个标注者的原始结果 |
| `labels-final.jsonl` | 负责人裁定后的最终标注 |
| `adjudication-log.jsonl` | 185 条分歧的 A/B/最终结果与裁定规则 |
| `agreement-report.md` | 一致性报告 |
| `annotator-a-summary.md` / `annotator-b-summary.md` | 标注者自检汇总 |
| `guidelines_v1.md` | 标注规范 |
| `adjudication-policy.md` | 裁定规则与 12 条人工裁定明细 |
