# 标注裁定规则与人工裁定记录

依据：`guidelines_v1.md`；负责人（lead）对 A、B 两份独立标注做裁定，最终以本文件规则与人工裁定为准。

## 一、自动裁定规则

1. **syntax 优先**：任一标记者标了 `syntax`（`accepted=false && testCount=0`），最终只保留该提交的 `syntax` 缺陷，丢弃其它类型。
2. **同类型合并**：A、B 的缺陷类型相同且行区间有重叠时，合并为一条；区间取并集，证据取跨度较小者，note 合并。
3. **并集保留**：A、B 各自发现的不同类型/不同位置的缺陷均保留（覆盖优先）。
4. **结构冗余降权**：`structural_redundancy` 若与非结构类缺陷行区间重叠 ≥50%，删除该冗余标注（类型冲突时按规范优先级）。人工裁定项不受此限制。

## 二、人工裁定 12 条

| 行号 | 提交问题 | A | B | 裁定 |
|---|---|---|---|---|
| 51 | 集训队 7-6 | variable_use（未用上限 R） | boundary（未用上限 R） | 取 boundary；第二处 variable_use 合并为 49-55 |
| 58 | 集训队 7-6 | structural（不可达分支）vs variable_use（比较器提前 return） | — | 取 variable_use 23-30；边界两处合并 |
| 118 | 兰大 7-1（通过） | 无 | variable_use（long 用 %d 读入） | 取 B，保留潜在缺陷 |
| 268 | 兰大 7-7 | boundary（x=1 首元素受限） | variable_use（now[0] 未初始化） | 取 A：now 为全局数组已零初始化，根因是 x=1 边界 |
| 270 | 兰大 7-7 | variable_use（未取绝对值） | boundary（未取绝对值） | 取 boundary，区间 14-14 |
| 277 | 兰大 7-7 | boundary（下标固定 20 越界） | variable_use（下标固定 20） | 取 A：数组越界 |
| 311 | 兰大 7-8 | variable_use 26-26 | variable_use 26-36 | 合并为 26-36 |
| 319 | 兰大 7-8（通过） | structural（j 未使用） | variable_use（head 未初始化） | 两者都保留（两处问题） |
| 352 | 兰大 7-10 | boundary（a[i+2] 越界） | variable_use（sum 溢出） | 两者都保留，loop_control 维持 |
| 404 | 兰大 7-13 | boundary（char 存名称） | variable_use（char 存名称） | 取 variable_use 7-12（含 %ch 格式错误），loop_control 保留 |
| 426 | 兰大 7-13 | loop_control（strcmp 条件反） | variable_use（strcmp 条件反） | 取 variable_use（比较条件错误）；边界合并 5-13 |
| 447 | 兰大 7-13（通过） | 无 | variable_use（long long 用 %d 读入） | 取 B，保留潜在缺陷 |

## 三、审定结果摘要

- 450 份、385 条缺陷、233 份有缺陷、217 份无缺陷（详见 `dataset-card.md`）。
- 人工裁定 12 条；自动或合并 438 条（其中 18 条 syntax-only、1 条结构冗余降权、419 条并集/合并）。
- 全部 385 条缺陷的 evidence 均通过“逐字可在原文找到”校验，行号均在 `1..codeLines` 内。
- 分歧原始记录见 `adjudication-log.jsonl`，一致性报告见 `agreement-report.md`。
