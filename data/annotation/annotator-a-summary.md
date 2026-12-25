# annotator-a 标注汇总

## 产出

- 标注文件：`labels-annotator-a.jsonl`，共 450 行，UTF-8。
- 行序与 `submissions.jsonl` 完全一致；`submissionId` 集合与顺序逐条校验通过。
- 全量自检通过：JSON 可逐行解析；`type` 均为六类之一；`1 <= startLine <= endLine <= codeLines`；`evidence` 去首尾空白后均可在对应 `code` 中逐字找到；`note` 长度均不超过 40 字，顶层 `note` 不超过 60 字。

## 统计

- 提交总数：450
- 有缺陷提交：224
- 空 `defects` 提交：226
- 缺陷实例总数：339

### 各类型数量

| type | 数量 |
|---|---:|
| syntax | 18 |
| boundary | 52 |
| loop_control | 12 |
| variable_use | 67 |
| approach_deviation | 91 |
| structural_redundancy | 99 |

### 每份提交的缺陷数分布

| 缺陷数 | 提交数 |
|---:|---:|
| 0 | 226 |
| 1 | 146 |
| 2 | 48 |
| 3 | 25 |
| 4 | 4 |
| 6 | 1 |

### confidence 分布

| confidence | 数量 |
|---|---:|
| high | 393 |
| medium | 56 |
| low | 1 |

## 不确定条目

- 低置信度：1 条。示例：`idx373`（`cmxt3gotq005q3xi5wppyxu9p`，7-12 网格题）逻辑经样例和随机对拍均正确，但评测未通过，原因不明，故 `defects: []`、`confidence: low`，顶层 note 已说明。
- 顶层 `note` 非空：6 条，均用于说明评测异常或推断依据：
  - `idx64`、`idx223`、`idx246`、`idx412`：编译失败且 `compilerOutput` 为空，具体编译失败原因/行号存在推断成分（其中 idx246 推断为以 C 编译时缺少 `bits/stdc++.h`；idx412 推断为缺少 `stdlib.h` 导致 `qsort` 未声明）。
  - `idx394`：评测未通过，疑似栈数组过大导致栈溢出。
  - `idx373`：同上述低置信度条目。
- 其余 56 条 `medium` 为整体把握一般（多为编译失败定位、疑似栈溢出、较复杂的思路/复杂度判断），未在顶层 note 全部标记。

## 标注口径说明

- `syntax`：严格按 `accepted == false && testCount == 0` 判定，共 18 份，与数据中该类提交数一致；每份仅标 `syntax`，未叠加其它类型。
- `approach_deviation`：仅用于整体算法路线/状态建模/复杂度不满足约束的情况（如指数级枚举、O(n^2)/O(nq) 朴素做法、状态缺维、次短路含环、交错编码方案不足等），未把局部变量错误拆成思路偏差。
- `accepted == true` 的提交未标正确性缺陷，仅标注明确的 `structural_redundancy`（未使用变量/宏/函数、注释掉的旧解、重复代码块、单次循环包装等）。
- 逐批处理：共 30 批，每批 15 份；每批完成后先做字段与 evidence 校验再追加写入。脚本仅用于切片、显示、追加和校验，缺陷判断逐条人工完成。
