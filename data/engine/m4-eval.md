# M4 规则检测评估（校准集）

- 校准集 C/C++ 提交：290
- 规则检测输出中（校准集）缺陷数：203

## 缺陷级匹配（同类型 + 行区间重叠 ≥ 50%）

| 类型 | 预测 | 标注 | TP | FP | FN | P | R | F1 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| syntax | 10 | 13 | 8 | 2 | 5 | 0.800 | 0.615 | 0.696 |
| boundary | 2 | 31 | 0 | 2 | 31 | 0.000 | 0.000 | 0.000 |
| loop_control | 8 | 10 | 1 | 7 | 9 | 0.125 | 0.100 | 0.111 |
| variable_use | 23 | 57 | 5 | 18 | 52 | 0.217 | 0.088 | 0.125 |
| approach_deviation | 113 | 64 | 32 | 81 | 32 | 0.283 | 0.500 | 0.362 |
| structural_redundancy | 47 | 65 | 4 | 43 | 61 | 0.085 | 0.062 | 0.071 |

## 提交级存在性（是否至少有一条该类型缺陷）

| 类型 | 预测有 | 标注有 | TP | FP | FN | P | R | F1 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| syntax | 10 | 12 | 10 | 0 | 2 | 1.000 | 0.833 | 0.909 |
| boundary | 2 | 28 | 1 | 1 | 27 | 0.500 | 0.036 | 0.067 |
| loop_control | 8 | 10 | 1 | 7 | 9 | 0.125 | 0.100 | 0.111 |
| variable_use | 14 | 48 | 6 | 8 | 42 | 0.429 | 0.125 | 0.194 |
| approach_deviation | 113 | 59 | 42 | 71 | 17 | 0.372 | 0.712 | 0.488 |
| structural_redundancy | 20 | 58 | 14 | 6 | 44 | 0.700 | 0.241 | 0.359 |

## 规则命中（校准集）

- library-similarity: 113
- unused-variable: 46
- uninitialized-use: 15
- compile-error: 10
- loop-var-not-updated: 6
- assignment-in-condition: 4
- scanf-format-mismatch: 4
- loop-bound-array-size: 2
- loop-direction: 1
- infinite-loop: 1
- unreachable-code: 1
