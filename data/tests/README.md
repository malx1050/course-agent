# 合成测试集（synthetic-tests-v1）

本目录为数据集中的简单题提供自造的测试用例，用于在没有 OJ 官方测试数据时驱动运行级判定。

## 文件

- `manifest.json`：题目清单；每项含 `problemKey`（`竞赛|题号`）、`file`、`source`、`generator`、`note`。
- `lu-7-1.json`：兰大 7-1（欢迎语），60 个用例（年份 2018–2077 全枚举）。
- `lu-7-3.json`：兰大 7-3（校园卡购物），24 个用例（样例、边界、最大规模、随机）。
- `lu-7-13.json`：兰大 7-13（物品价值换算），21 个用例（样例、边界、最大规模、随机、20 字符名称、float 精度专项）。
- 每个用例包含 `id`、`kind`、`input`、`expectedOutput`；`kind` 为 `sample` / `boundary` / `generated` / `max`。

## 来源与校验

- 生成器：`data/tools/make_synthetic_tests.py`；期望输出由独立的 Python oracle 计算，不读取参考解。
- 用例先与数据集中的“已通过”C/C++ 提交对照；发现 4 条原 `accepted=True` 的提交在合成测试上输出格式不符（见 `data/runtime/README.md`）。
- 7-13 的名称长度上界（20 字符）与 float 精度专项测试可抓出原标注为 boundary 的失败提交；相关失败提交已从“运行 AC”变为 WA。

## 官方数据接入

官方用例可直接转换为同一格式：`input`/`expectedOutput` 字符串 + 题目 `problemKey`；`source` 改为 `official` 并在 verdict 中记录来源。运行器不依赖用例来源。
