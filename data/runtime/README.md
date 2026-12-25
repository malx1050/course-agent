# 运行级判定（synthetic-tests-v1）

在缺少 OJ 官方判题状态与测试输入时，使用 `data/tests/` 的合成用例，在 WSL Ubuntu 中编译并运行每份 C/C++ 提交，得到 CE/WA/RE/TLE/MLE/AC。

## 运行环境

- Windows 侧通过 `wsl.exe -d Ubuntu-26.04` 调用；`g++ 15.2`。
- 运行器：`data/tools/judge_runner.py`（WSL 内执行），批量驱动：`data/tools/judge_dataset.py`。
- 默认限制：每题 2s、256MB；编译 `g++ -std=gnu++17 -O2 -pipe -w`；只比较输出（忽略行尾空白与末尾空行）。
- 内存：以 `/usr/bin/time` 的最大 RSS 为依据，超过限制判 MLE；`RLIMIT_AS` 只做防爆保护，阈值为限制的 5 倍（至少 512MB、至多 2GB），避免申请 256MB 被 64MB 硬限制直接变成 RE。
- 时限：Python 超时后 kill 进程组，判 TLE。

## 当前结果（3 道简单题，194 份 C/C++ 提交）

| 题目 | 运行 AC/CE/WA/RE/TLE/MLE |
|---|---|
| 兰大 7-1 | 67 / 1 / 1 / 0 / 0 / 0 |
| 兰大 7-3 | 65 / 0 / 4 / 0 / 0 / 0 |
| 兰大 7-13 | 43 / 5 / 7 / 1 / 0 / 0 |
| 合计 | **175 / 6 / 12 / 1 / 0 / 0** |

- 15 份原 `accepted=False` 的 C/C++ 提交全部未判为 AC（判题结果与页面状态无冲突）。
- 4 份原 `accepted=True` 被判 WA，均为明确的输出格式差异：
  - `cmxt3goy100cq3xi5t0pzcfcx`（7-1）：`contest !` 多了空格；
  - `cmxt3goy500cz3xi5tnz4cphp`、`cmxt3gox000b33xi528ucucb2`（7-3）：`31` 缺少分隔空格；
  - `cmxt3goub006s3xi50uwynnq0`（7-13）：`(^-^)2.27` 缺少 `(^-^)` 后的空格。
  因此原页面的 `accepted` 标签存在噪声，建议后续以运行判定为准或人工复核这 4 条。
- 本批未自然出现 TLE/MLE；分类器已用人工构造程序验证 TLE（死循环）、MLE（128MB 申请对 64MB 限制）、RE（空指针解引用）、WA（输出错误）。

## 产物

- `data/runtime/verdicts.json`：按题目分组的完整结果（每条含 verdict、passed/total、首错用例、编译与运行信息）。
- `data/runtime/verdicts.jsonl`：扁平化版本，便于后续导入或训练。
- 已通过 `npm run import:verdicts` 导入 `Submission.verdict/testsPassed/testsTotal/verdictSource`；教师历史答卷列表会显示运行判定。
- Web 评阅会即时调用同一沙箱（`JUDGE_WSL_DISTRO`，默认 `Ubuntu-26.04`），在评阅结果中展示 verdict、通过数、失败反例（学生端第二次提交后可见）、运行级三级提示与部分分。
- 生成/导入命令（在 Windows 侧）：

```powershell
$py="C:\Users\mal17\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe"
& $py .\course-agent\data\tools\make_synthetic_tests.py
wsl -d Ubuntu-26.04 -- python3 /mnt/c/.../course-agent/data/tools/judge_dataset.py --workers 4
cd course-agent\backend; npm run import:verdicts
```

## 尚未完成

- “语句缺失”首版已实现：仅在运行失败且与已通过写法的 main 语句序列相似度 ≥0.8 时报告；无独立标注集，跨函数/大幅改写不支持，见 `data/engine/missing-statement.md`。
- 没有测试数据的题目只做静态分析，评分只给静态部分分；正确性总分需要官方/合成测试。
- 官方测试导入接口和更多题目（含自然 TLE/MLE 样例）待做。
- 目前运行沙箱依赖本机 WSL；生产部署需要换成真正的隔离沙箱。
