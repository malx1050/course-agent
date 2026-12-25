# C++ 代码缺陷标注规范 v1.0

本规范是本次 450 份提交（两场比赛、21 道题）精标的唯一依据。两个标注者独立执行，最终由负责人裁定。

## 0. 输入与输出

- 输入：`submissions.jsonl`（450 行，每行一份提交，含 `code`、`accepted`、`testCount`、`compilerOutput` 等）；`problems.json`（题面与参考解，判「思路偏差」时对照）。
- 输出：一人一个 `labels-<annotator>.jsonl`，**450 行**，行序与 `submissions.jsonl` 完全一致。

每行格式：

```json
{
  "submissionId": "…",
  "codeLines": 42,
  "defects": [
    {
      "type": "boundary",
      "startLine": 12,
      "endLine": 12,
      "evidence": "i < n - 1",
      "note": "循环漏掉最后一个元素"
    }
  ],
  "confidence": "high",
  "annotator": "annotator-a",
  "note": ""
}
```

字段约束：

- `submissionId`：必须与输入一致。
- `codeLines`：该提交代码总行数（以 `\n` 计算 +1），用于校验行号是否越界。
- `defects`：可以为空数组 `[]`（无缺陷）。
- `type`：只能是六类之一：`syntax`、`boundary`、`loop_control`、`variable_use`、`approach_deviation`、`structural_redundancy`。
- `startLine` / `endLine`：1-based；`1 <= startLine <= endLine <= codeLines`。
- `evidence`：从 `code` 中逐字摘录的最短片段（≤120 字符），不能改写。
- `note`：≤40 字中文说明。
- `confidence`：`high` / `medium` / `low`（整体把握）。
- 顶层 `note`：可写"不确定原因"等，≤60 字；无则空串。

## 1. 六类缺陷定义

### 1.1 syntax（语法错误 / 编译失败）

- 判据（以 OJ 数据为准）：`accepted == false` 且 `testCount == 0` → 编译未通过，标 `syntax`。本次数据里这类共 18 份，`compilerOutput` 均为空。
- 按可见代码找出导致编译失败的语法/类型错误行并标注；若看不出具体行，标 `startLine=1, endLine=codeLines`，`confidence=medium`，note 写「编译失败，未能定位具体行」。
- **编译失败的提交只标 `syntax`**，不再叠加其它类型。

### 1.2 boundary（边界处理）

定义：与取值边界、越界有关的错误。

- off-by-one：`<` vs `<=`、`i < n-1`、循环初值/终值差一、漏掉首/末元素；
- 数组下标越界（含负下标、`n+1` 大小够不够）；
- 边界输入未处理：`n=1`、空串、全相同、极大/极小值、模运算取模、坐标 0/1-based 混用导致越界；
- 长度为 0 或 1 时的特殊情形。

位置：出错的循环/条件/下标表达式所在行（跨行取完整区间）。

正例：

```cpp
for (int i = 1; i < n; i++)   // 漏掉 a[n]
    s += a[i];
```
标该 `for` 行，`boundary`，evidence 抄 `i < n`。

反例（不是 boundary）：
- 循环变量不更新导致死循环 → `loop_control`；
- `int` 存不下 `n*(n+1)/2` → `variable_use`。

### 1.3 loop_control（循环控制）

定义：循环流程控制错误，而不是边界值本身。

- 死循环 / 条件永真：循环变量未更新、条件写错方向；
- `break`/`continue` 位置或条件错误；
- 步长错误：`i++` 写成 `i+=2`、下标方向反了；
- 循环嵌套层次错、内层变量覆盖外层、循环范围与题意不符；
- 递归（若出现）终止条件错误也可归此类，并在 note 说明。

位置：循环语句行，或 `break`/`continue` 所在行。

正例：

```cpp
while (l <= r) {
    if (a[mid] == x) break;
    // 缺少 l/r 更新
}
```
标 `while` 行，`loop_control`，note「缺少区间收缩，可能死循环」。

### 1.4 variable_use（变量使用）

定义：变量层面的错误。

- 未初始化、覆盖、用错变量、变量名写错；
- 类型/精度问题：`int` 溢出（未用 `long long`）、浮点精度；
- 必须赋值却写成比较：`=` 与 `==` 混用（在语法合法处）；
- 计数/累加变量错误、输入变量与使用不一致、数组/结构体字段错位；
- 作用域问题（块外引用、重名遮蔽）。

位置：声明或使用该变量的语句行。

正例：

```cpp
int sum = 0;          // n 到 1e9，sum 会溢出
```
标声明行 `variable_use`，note「int 溢出，应为 long long」。

### 1.5 approach_deviation（思路偏差）

定义：**整体思路/算法路线**与题意（对照参考解）不符，导致错误或超时。

- 选择了无法满足约束的算法（应贪心/DP 却枚举、应最短路却 BFS 无向处理）；
- 状态定义遗漏关键维度、建模方向反了（连通性、依赖方向）；
- 题意理解与参考解不同（计数口径错、输出要求理解错导致整体结构不对）。

位置：可定位到主循环/关键函数时标其完整区间；无法定位时标主函数（`main`）区间；极端情况标 `1..codeLines`。note 说明偏差点。

正例：

```cpp
// 题意要求 O(n log n)，代码对每个查询单独 O(n) 枚举
```
标主循环区间，`approach_deviation`，note「枚举导致 TLE，应使用……」。

判据提示：

- `accepted == true` 的提交即使写法与参考解不同，**不算思路偏差**（只可能是 `structural_redundancy` 等）。
- 仅因局部实现写错（如边界、变量）的不算 `approach_deviation`；必须能指出整体路线/建模上的偏差。

### 1.6 structural_redundancy（结构冗余）

定义：不导致错误但质量差的结构问题。

- 重复代码块（可合并）、重复的循环/判断；
- 死代码、永远不执行的分支、无效条件；
- 冗余变量/数组（声明未用、重复计算）；
- 过度嵌套、可简化的分支结构；
- 通过提交里也可能存在，**要标**（这是负样本/质量样本来源）。

位置：冗余片段的完整行区间。

正例：

```cpp
if (flag) { x++; }
if (flag) { x++; }   // 重复
```
标这两行区间，`structural_redundancy`。

## 2. 多缺陷与优先级

- 一份提交可标多个缺陷（不同类型、不同位置）。
- 同一处错误只标一次，选**最具体**的类型；类型冲突时优先级：
  `syntax` > `approach_deviation` > (`boundary` | `loop_control` | `variable_use`) > `structural_redundancy`。
- 已标 `syntax` 的提交不再标其它类型。
- 已标 `approach_deviation` 的提交仍可标局部缺陷（若明确存在）；但不要把"路线不同"重复拆成多个局部标签。
- `accepted == true` 且代码正确、无冗余：`defects: []`、`confidence: high`。
- 不确定是否为缺陷时：宁可不标，但 `confidence` 写 `low`，并在顶层 `note` 说明。

## 3. 行号与证据

- 行号以原始 `code` 字符串按 `\n` 切分为准（Windows 的 `\r` 如存在请先去掉后再计行）。
- 尽量标根因所在的最小行区间，不要整文件全标（除非无法定位）。
- `evidence` 必须复制原文（去掉首尾空白），用于后续自动核验。

## 4. 质量与覆盖

- 450 条全部标注，不抽样、不跳过。
- 独立完成：**不得查看另一标注者的输出文件**。
- 建议分批（每次 15–20 条）：导出批次 → 逐条阅读判定 → 追加写入 → 下次不重复读旧内容；可用脚本切片与校验，但判断必须逐条进行。
- 完成后自检：450 行；`submissionId` 集合与输入完全一致且顺序一致；JSON 可解析；`type` 合法；行号不越界；`evidence` 出现在原文中（忽略首尾空白）。
- 产出物：`labels-annotator-a.jsonl` 或 `labels-annotator-b.jsonl`，以及一份简短汇总（各类型数量、空标注数量、不确定条目数）。
