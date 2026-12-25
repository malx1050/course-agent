# M1 表示层（AST / CFG / PDG）

代码位置：`backend/src/engine/`

| 文件 | 作用 |
|---|---|
| `parser.ts` | tree-sitter-cpp 解析入口（WASM），错误统计，忽略预处理节点上的无害 MISSING |
| `macros.ts` | 面向竞赛代码的轻量预处理：展开源文件内 `#define` 对象/函数宏（`rep`、`elif`、`#define int long long`），处理 `#ifdef/#ifndef/#if 0/#if 1/defined()` + `#else/#elif/#endif`；保持行号不变 |
| `variables.ts` | 语句级定义/使用提取启发式；参数名、全局变量名 |
| `cfg.ts` | 由 AST 构建语句级 CFG：if/for/while/do/range-for/switch（含 fallthrough）、break/continue/return、entry/exit |
| `pdg.ts` | 由 CFG 生成 PDG：控制依赖 = 后支配集合差；数据依赖 = 按变量的到达定义（may） |
| `analyzer.ts` | `analyzeSource(code)` 统一入口 |
| `cli.ts` | 全量语料批量验证，输出统计与样例 |

## 方法要点

- **语句级 CFG**：节点为语句/条件/循环头/case/merge/entry/exit；循环体回边到循环头，循环头 false 到 `<loop-exit>`；break/continue 接对应出口/循环头。
- **PDG 控制依赖**：在可达子图上迭代计算后支配集，若 `Y ∈ pdom(S) \ pdom(X)` 且 S 是 X 的后继，则 Y 控制依赖 X。
- **PDG 数据依赖**：`IN[n] = ∪ OUT[pred]`，`OUT[n] = (IN[n] \ kill) ∪ defs`；条目为 `(定义节点, 变量)`；对每个使用点连接全部到达定义。
- **变量建模**：参数与全局变量视为入口节点定义；数组/结构体字段按基础变量名粗粒度处理；函数调用不建调用图（过程间暂不建模）。

## 2026-12-24 全量验证结果（450 份）

| 项 | 数值 |
|---|---:|
| 提交总数 | 450 |
| C/C++（GXX/GCC/CLANGXX/MODERN_GCC） | 444 |
| C/C++ 解析成功 | **437**（98.4%） |
| C/C++ 解析失败 | 7（全部是人工标注为 `syntax` 的编译失败提交） |
| 非 C++（5×PYTHON3、1×JAVAC） | 6，均不在 C++ 解析统计内 |

C/C++ 解析成功样本均值：函数 2.78 个、CFG 节点 37.2、CFG 边 42.1、PDG 边 72.0（数据依赖 53.1、控制依赖 18.9）。
即：**语法合法的 C/C++ 提交全部解析成功**（444 − 7 个 syntax = 437）。

## M2 归一化（2026-12-24）

代码：`src/engine/normalize.ts`

- **变量 α-重命名**：按函数内首次出现顺序把变量映射为 `v1, v2, …`，重命名节点文本与 def/use。
- **语句形状标签**：数值→`#`、字符串→`"S"`；用于 WL 图核（忽略常量与字面量差异）。
- **行程数符号归一化**：对 `for`/`while` 的头部推导 trip count，`i<n` 与 `i<=n-1` 都归约为 `v1`（`for#trip:v1`）；`i<n-1` 保留为 `v1-1`（可检出 off-by-one）。
- 单元测试：`test/engine-m2m3.spec.ts`。

## M3 匹配（2026-12-24）

代码：`src/engine/similarity.ts`、`match.ts`、`m3-cli.ts`

- **单参考解匹配**：学生每个函数 vs 参考解每个函数，WL 图核（语句形状/PDG）取 main 函数相似度与最佳函数相似度；另有粗粒度结构相似度（节点 kind + PDG/CFG 边）。
- **等价写法库匹配**：以**同题校准集已通过提交 + 参考解**的函数集合作为“模式库”，计算学生的最近邻相似度（`nearestLibrarySimilarity`）。测试集不进入库，避免泄漏。
- 输出：`data/engine/m3-matching.json`（每条提交的相似度特征与函数匹配）。
- 评测：`data/tools/evaluate_m3.py` → `m3-eval.md` / `m3-eval.json`。

### 校准集初步结果（285 份可解析 C/C++，含 59 份标 approach_deviation）

| 特征 | AUC | 最佳阈值 F1 | P | R |
|---|---:|---:|---:|---:|
| mainSimilarity（vs 参考解） | 0.639 | 0.436 | 0.351 | 0.576 |
| bestSimilarity（vs 参考解） | 0.607 | 0.414 | 0.349 | 0.508 |
| mainCfgSimilarity（控制结构 vs 参考解） | 0.412 | 0.350 | 0.212 | 1.000 |
| **nearestLibrarySimilarity（等价写法库）** | **0.747** | **0.488** | 0.372 | 0.712 |

结论：单一参考解信号有限（AUC 0.639；替换掉非 C++ 参考解后从 0.466 提升）；等价写法库最近邻更明显（AUC 0.747），但阈值精度仍一般。测试集尚未使用。

syntax 检测（解析失败 = 预测 syntax，校准集 C/C++）：标注 12、预测 5、P=1.000、R=0.417。说明编译失败大量来自语义/类型错误而非语法错误，仅靠 tree-sitter 无法覆盖，需编译检查补充。

## M4 规则检测基线（2026-12-24）

代码：`src/engine/defects.ts`、`m4-cli.ts`；评测：`data/tools/evaluate_m4.py`。

实现的规则：条件中赋值、scanf 格式/类型不匹配、未初始化读取、未使用变量、return/break 后不可达代码、恒真循环、循环变量未更新、常量下标越界、`<=` 循环上界与数组大小相同、解析错误即 syntax；`approach_deviation` 复用 M3 的等价写法库阈值（校准集 0.4136）。

校准集 C/C++ 290 份的**提交级存在性**（预测有该类型 vs 标注有，接入 g++ 编译检查后）：

| 类型 | 预测 | 标注 | P | R | F1 |
|---|---:|---:|---:|---:|---:|
| syntax | 10 | 12 | 1.000 | 0.833 | 0.909 |
| boundary | 2 | 28 | 0.500 | 0.036 | 0.067 |
| loop_control | 8 | 10 | 0.125 | 0.100 | 0.111 |
| variable_use | 14 | 48 | 0.429 | 0.125 | 0.194 |
| structural_redundancy | 20 | 58 | 0.700 | 0.241 | 0.359 |
| approach_deviation | 113 | 59 | 0.372 | 0.712 | 0.488 |

**g++ 编译检查**（`src/engine/compile.ts`、`compile-check-cli.ts`）：对全部 444 份 C/C++ 提交运行 `g++/gcc -fsyntax-only`，失败时依次尝试更高标准（C++17→20→23；GCC 提交再回退 C++）。444 份中 429 通过、15 失败；15 份全部落在人工标注为 `syntax` 的集合内（校准集 P=1.000、R=0.833、F1=0.909）。M4 在存在编译结果时以编译结果为准判定 syntax，不再用 tree-sitter 的 ERROR 节点；`m4-cli` 同时读取 `compile-results.json`。

缺陷级（同类型 + 行区间重叠≥50%）匹配更严格，详见 `m4-eval.md`；均不高。

明显的覆盖缺口：标注中的边界问题多与“数组大小 N 小于题目 n 上界”“边界输入未处理”有关，需要题目约束；循环控制多指方向/break/continue 逻辑，而规则只覆盖死循环类；变量使用多为 int 溢出、用错变量；结构冗余多为重复代码块。这些规则只能作为纯规则基线，后续需结合题目约束、数据流/类型推断、模式库及受证据约束的生成来补。

## 证据 JSON（`evidence-v1.json`）

`evidence-cli.ts` 汇总 M1–M4 的产物，每条提交一条记录：题目、划分、编译/解析状态、M3 相似度、缺陷列表（类型、行区间、证据、规则、置信度）。如果 `data/runtime/verdicts.json` 存在，还会合并运行级判定（verdict、通过测试数、首错反例、标签冲突标记）。schema 版本 `1.0`，供提示层与 Web 平台直接消费。

## M5 三级提示（2026-12-25）

代码：`feedback.ts`、`llm-feedback.ts`、`m5-cli.ts`。

- 六类缺陷都有 **现象 → 方向 → 思路线索** 三级模板；提示引用行号/证据，不给完整代码。
- 泄漏过滤：拒绝 `#include`/代码块/“完整答案/参考答案/标准答案”措辞及含代码语句（`for`/`while`/`int`… 后有 `;{}`）的文本。
- `chooseLevel(attemptCount, sameErrorRepeated)`：首次只给现象；重复或多次尝试才升级到方向/思路线索。
- 可选 LLM 改写：`FEEDBACK_LLM=1` 时把证据+模板交给 qwen-plus 受限改写，必须过泄漏过滤且（现象层）保留行号，否则回退模板。
- 全量 450 份：308 条缺陷 → 924 条提示（三级各 308），过滤拒绝 0 条；模板覆盖 6 类 × 3 级 = 18/18。默认不调 LLM。

## 运行级诊断与语句缺失（2026-12-25）

- `backend/src/engine/judge.ts`：调用 WSL 运行沙箱，返回 verdict、通过数、首错反例与逐用例结果。
- `backend/src/engine/score.ts`：部分分（测试通过率 + 静态缺陷 + 思路；见 README 评分公式）。
- `backend/src/engine/missing.ts`：main 语句序列 LCS 对齐，报告高置信缺失语句；受控变异验证与局限见 `missing-statement.md`。
- `backend/src/engine/feedback.ts`：`buildRuntimeHints` 将 CE/WA/RE/TLE/MLE/AC 转成三级提示；与静态提示一样受尝试次数控制。
- 防过拟合约束与未验证项见 `anti-overfit.md`。

## 如何运行

```powershell
cd backend
npm run engine:m1        # 或 npx ts-node -T src/engine/cli.ts
npm run engine:compile   # g++/gcc -fsyntax-only，输出 data/engine/compile-results.json
npm run engine:m3        # M2/M3 匹配，输出 data/engine/m3-matching.json
npm run engine:m4        # M4 规则检测（读编译结果），输出 data/engine/m4-defects.json
npm run engine:evidence  # 汇总证据 JSON，输出 data/engine/evidence-v1.json
npm run engine:m5        # 三级提示，输出 data/engine/feedback-v1.json、m5-report.md
cd ..
python course-agent/data/tools/evaluate_m3.py   # 校准集评测（从项目根运行）
python course-agent/data/tools/evaluate_m4.py
python course-agent/data/tools/make_ablation.py # 消融/基线对比 → ablation.md
```

输出：
- `data/engine/m1-stats.json`：汇总 + 每条提交的函数/节点/边计数
- `data/engine/m1-report.md`：可读报告
- `data/engine/sample-analysis.json`：一份提交的完整 AST 分析结果（CFG + PDG）

单元测试：`npx jest test/engine.spec.ts --runInBand`（7 个用例；覆盖 CFG/PDG、宏展开、条件编译、变量定义使用）。

## 已知局限

- 宏预处理不支持 `##`/`#` 运算符、复杂 `#if` 表达式；未知条件保守保留。
- CFG 为语句级（非基本块合并），`goto`、异常处理不建精确边；`switch` 为 case 级近似。
- 数据依赖按变量名粗粒度（不做指针别名、数组元素级、结构体字段级分析），过程间调用不建模。
- 变量提取是启发式（以算法题常见写法为目标），可能漏掉运算符重载等特殊写法。
- 预处理后的展开代码会让证据片段是展开后的文本；标注行号仍以原文件为准（宏展开不增删换行）。
