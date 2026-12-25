# annotator-b 标注汇总

## 产出与校验

- 标注结果：`labels-annotator-b.jsonl`，共 **450 行**，行序、`submissionId`、`codeLines` 与 `submissions.jsonl` 完全一致。
- 自检结果：JSON 全部可解析；`type` 均合法；`startLine/endLine` 均在 `1..codeLines` 内；`evidence` 去首尾空白后可在对应 `code` 中逐字找到且 ≤120 字符；`note` ≤40 字、顶层 `note` ≤60 字；校验错误 0 条。
- 18 份 `accepted=false` 且 `testCount=0` 的编译失败提交，全部且仅标 `syntax`，编号为：65、82、147、224、247、248、253、271、272、313、334、350、412、413、431、436、442、448。
- 标注按 15–20 份一批推进（本次以 18 份为主），每批判定后追加写入；未读取 `labels-annotator-a.jsonl`、`annotator-a-summary.md` 或 `.tmp/annotator-a/`。

## 各类型数量（defect 条目数，可多标）

| 类型 | 数量 |
|---|---:|
| syntax | 18 |
| boundary | 31 |
| loop_control | 10 |
| variable_use | 56 |
| approach_deviation | 80 |
| structural_redundancy | 49 |
| **合计** | **244** |

- 有至少一个缺陷的提交：**185** 份。
- `defects` 为空的提交：**265** 份。
- 其中 `accepted=true` 但仍标缺陷的提交 49 份：46 份为结构冗余，3 份为局部变量使用问题（118、319、447）。
- 除 374 外，所有非编译失败且 `accepted=false` 的提交均至少标出 1 个缺陷。

## confidence 分布

| confidence | 数量 |
|---|---:|
| high | 388 |
| medium | 60 |
| low | 2 |

## 不确定条目与示例

- **low（2 条）**
  - 52（`cmxt3gnzq004rzso60wmbbe2g`，Python3 提交）：主逻辑缩进在函数 `return` 之后，永不执行；因 `testCount=51` 不满足 `syntax` 判据，按整体结构失效标为 `approach_deviation`，把握低。
  - 374（`cmxt3gotq005q3xi5wppyxu9p`，Python3 提交）：两遍 BFS 求 `S→C→T` 的逻辑与正解一致，但评测失败；未发现确定性代码缺陷，`defects=[]`，疑似常数/时限问题。
- **medium（60 条）**：主要是多缺陷堆叠、整体思路判定依赖参考解、或编译失败无法唯一定位。示例：
  - 247：编译失败但可见代码无明显语法错误，按规则标 `1..codeLines` 的 `syntax`，note 写“编译失败，未能定位具体行”。
  - 149、375：提交代码与题号不符（149 提交 7-3 购物代码到 7-2 交互题；375 提交 7-8 物资模拟到 7-12 网格题），均标 `1..codeLines` 的 `approach_deviation`。
  - 32、36、51、58、60、65 等：存在多处互相独立的错误（如赋值号误用、数组越界、越界下标/类型问题），按最具体位置拆条，整体把握记 medium。
- **high（388 条）**：单点或少数明确缺陷，证据行、类型与参考解对应关系清楚。

## 代表性标注示例

| 类型 | 提交（行号） | 位置 | evidence | 说明 |
|---|---|---|---|---|
| syntax | 82 | 8–8 | `printf("Welcome to participate in %d LZU programming contest!\n",k)` | printf 缺分号 |
| boundary | 30 | 7–7 | `const int N = 1e5 + 10;` | n 可达 2e5，数组开小 |
| loop_control | 60 | 43–48 | `if(record[i]>=l[i]){` | 下限检查遇满足即 break，漏判其余类别 |
| variable_use | 36 | 5–5 | `int a[200005];` | 累加值溢出 int |
| approach_deviation | 28 | 24–46 | `if (sum > T) {` | O(n^3) 枚举且用 sum>T 代替平均值判断 |
| structural_redundancy | 4 | 8–13 | `void print(){` | print 函数定义后从未调用 |

## 备注

- 编译失败仅标 `syntax`，不再叠加其他类型；`syntax` 共 18 条，与数据集中 18 份 `testCount=0` 提交一一对应。
- 对 `accepted=true` 且判断为结构冗余的提交保留了质量标注；对接受但存在局部类型/初始化问题的 118、319、447 也保留 `variable_use`（均给 medium）。
- 输出文件为 UTF-8（无 BOM）；临时脚本与批次 spec 位于 `.tmp/annotator-b/`。
