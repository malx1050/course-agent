# M3 评估（校准集）

- 校准集：293（C/C++ 290，解析成功可匹配 285）
- 其中标注含 approach_deviation 的：59 / 285

## 特征与 approach_deviation 的区分度（校准集）

| 特征 | 方向 | AUC | 最佳阈值 F1 | P | R |
|---|---|---:|---:|---:|---:|
| mainSimilarity | 越小越可疑 | 0.639 | 0.436 | 0.351 | 0.576 |
| bestSimilarity | 越小越可疑 | 0.607 | 0.414 | 0.349 | 0.508 |
| meanBestSimilarity | 越小越可疑 | 0.595 | 0.382 | 0.286 | 0.576 |
| mainStructuralSimilarity | 越小越可疑 | 0.499 | 0.385 | 0.245 | 0.898 |
| bestStructuralSimilarity | 越小越可疑 | 0.567 | 0.400 | 0.257 | 0.898 |
| meanBestStructuralSimilarity | 越小越可疑 | 0.484 | 0.385 | 0.241 | 0.966 |
| mainCfgSimilarity | 越小越可疑 | 0.412 | 0.350 | 0.212 | 1.000 |
| bestCfgSimilarity | 越小越可疑 | 0.443 | 0.351 | 0.214 | 0.966 |
| nearestLibrarySimilarity | 越小越可疑 | 0.747 | 0.488 | 0.372 | 0.712 |
| sizeRatioDeviation | 越小越可疑 | 0.461 | 0.361 | 0.223 | 0.949 |

最佳阈值明细：
- mainSimilarity: threshold=0.1840, tp=34, fp=63, fn=25
- bestSimilarity: threshold=0.1840, tp=30, fp=56, fn=29
- meanBestSimilarity: threshold=0.1840, tp=34, fp=85, fn=25
- mainStructuralSimilarity: threshold=0.7736, tp=53, fp=163, fn=6
- bestStructuralSimilarity: threshold=0.7927, tp=53, fp=153, fn=6
- meanBestStructuralSimilarity: threshold=0.7860, tp=57, fp=180, fn=2
- mainCfgSimilarity: threshold=0.9010, tp=59, fp=219, fn=0
- bestCfgSimilarity: threshold=0.9010, tp=57, fp=209, fn=2
- nearestLibrarySimilarity: threshold=0.4136, tp=42, fp=71, fn=17
- sizeRatioDeviation: threshold=0.8621, tp=56, fp=195, fn=3

## 分组相似度均值

| 组 | n | mainSim | bestSim | meanBest | mainStruct | mainCfg | nearestAccepted |
|---|---:|---:|---:|---:|---:|---:|---:|
| 逐题标注 approach | 59 | 0.216 | 0.236 | 0.200 | 0.675 | 0.694 | 0.375 |
| 未标 approach | 226 | 0.267 | 0.276 | 0.245 | 0.697 | 0.678 | 0.528 |

## syntax 检测（解析失败 = 预测 syntax，校准集 C/C++）

- 标注 syntax：12；预测：5；tp=5 fp=0 fn=7，P=1.000 R=0.417 F1=0.588

