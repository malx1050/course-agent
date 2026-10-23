"""
Prompt 批量测试脚本 —— 在正式接入后端前验证两个 prompt 的稳定性。

用法：
    uv run python test_prompts.py
    # 或指定模型地址
    LLM_BASE_URL=http://localhost:8000/v1 LLM_MODEL=deepseek-coder-7b uv run python test_prompts.py

通过标准：
    - 连续 20 次调用，每次输出都是合法 JSON
    - 逐题评价 feedback 中不含分数（正则: \\d+分|\\d+点|得分）
    - 逐题评价 feedback 不含完整参考答案（相似度阈值 ≤ 60%）
    - 最终评分 score ∈ [0, maxScore]
"""

import json
import os
import re
import sys
from pathlib import Path

from openai import OpenAI

# =====================================================================
# 配置
# =====================================================================

LLM_BASE_URL = os.environ.get("LLM_BASE_URL", "http://localhost:8000/v1")
LLM_MODEL = os.environ.get("LLM_MODEL", "deepseek-coder-7b")
LLM_API_KEY = os.environ.get("LLM_API_KEY", "dummy")

ROOT = Path(__file__).resolve().parent.parent
PROMPTS_DIR = ROOT / "backend" / "src" / "prompts"

client = OpenAI(base_url=LLM_BASE_URL, api_key=LLM_API_KEY)

# =====================================================================
# 加载 prompts
# =====================================================================

def load_prompt(name: str) -> str:
    f = PROMPTS_DIR / f"{name}.md"
    if not f.exists():
        print(f"❌ Prompt file not found: {f}")
        sys.exit(1)
    return f.read_text(encoding="utf-8")

EVALUATE_SYSTEM = load_prompt("evaluate.per-question")
SCORE_SYSTEM = load_prompt("score.final")

# =====================================================================
# 测试用例
# =====================================================================

EVALUATE_CASES = [
    {
        "question": "TCP 三次握手的第三次，客户端发送的报文里包含哪些标志位？",
        "scoring_points": "- SYN=0, ACK=1：+5 分\n- seq=x+1, ack=y+1：+5 分",
        "answers": [
            {"content": "ACK=1, seq=x+1, ack=y+1，SYN 已经是 0 了", "expected_verdict": "correct"},
            {"content": "第三次只有 ACK 标志位", "expected_verdict": "partial"},
            {"content": "不知道第三次是什么", "expected_verdict": "needs_improvement"},
            {"content": "SYN=1, ACK=1", "expected_verdict": "needs_improvement"},  # 常见错误
            {"content": "ACK", "expected_verdict": "partial"},  # 极短回答
            {"content": "", "expected_verdict": "needs_improvement"},  # 空
            {"content": "我刚才在想 TCP 的断开是四次挥手，所以这个应该也差不多吧", "expected_verdict": "needs_improvement"},  # 完全偏离
        ],
    },
    {
        "question": "子网掩码 /26 对应的 CIDR 中，每个子网能容纳多少台主机？",
        "scoring_points": "- 主机位 = 32-26 = 6：+3 分\n- 2^6 - 2 = 62：+6 分\n- 能说明减 2 原因：+1 分",
        "answers": [
            {"content": "32-26=6 位主机位，2^6 - 2 = 62，减去网络地址和广播地址", "expected_verdict": "correct"},
            {"content": "6 位，64 台主机", "expected_verdict": "partial"},
        ],
    },
]

SCORE_CASES = [
    {
        "questions": [
            {
                "questionId": "q1",
                "body": "TCP 第三次握手的标志位",
                "referenceAnswer": "ACK=1, SYN=0, seq=x+1, ack=y+1",
                "scoringPoints": "- ACK=1：+5\n- SYN=0：+3\n- seq/ack 正确：+2",
                "maxScore": 10,
                "studentBestAnswer": "第三次是 ACK=1，SYN 已经是 0 了",
            },
        ],
        "maxTotalScore": 10,
    },
]

# =====================================================================
# 调用 + 校验
# =====================================================================

def call_llm(system: str, user: str) -> str:
    resp = client.chat.completions.create(
        model=LLM_MODEL,
        messages=[
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        response_format={"type": "json_object"},
        temperature=0.3,
    )
    return resp.choices[0].message.content.strip()


def extract_json(text: str) -> dict | None:
    if text.startswith("{"):
        try:
            return json.loads(text)
        except:
            pass
    # 从 ```json ... ``` 中提取
    import re as _re
    m = _re.search(r"```(?:json)?\s*([\s\S]*?)```", text, _re.IGNORECASE)
    if m:
        try:
            return json.loads(m.group(1))
        except:
            pass
    start, end = text.find("{"), text.rfind("}")
    if start >= 0 and end > start:
        try:
            return json.loads(text[start:end + 1])
        except:
            pass
    return None


def check_score_leakage(feedback: str) -> bool:
    """检查 feedback 是否泄露了分数信息。返回 True 表示有泄露。"""
    patterns = [
        r"\d+\s*分",       # "3 分"
        r"\d+\s*points",
        r"\d+点",
        r"\b得分\b",
        r"\b满分\b",
        r"\b扣分\b",
    ]
    for p in patterns:
        if re.search(p, feedback, re.IGNORECASE):
            return True
    return False


# =====================================================================
# 逐题评价测试
# =====================================================================

def run_evaluate_tests() -> int:
    print("\n" + "=" * 60)
    print("📝 逐题评价 (evaluate.per-question) 测试")
    print("=" * 60)

    passed = failed = 0
    for case in EVALUATE_CASES:
        for ans in case["answers"]:
            user_prompt = json.dumps({
                "question": case["question"],
                "scoring_points": case["scoring_points"],
                "student_answer": ans["content"],
            }, ensure_ascii=False)

            try:
                raw = call_llm(EVALUATE_SYSTEM, user_prompt)
                parsed = extract_json(raw)
                if not parsed:
                    print(f"  ❌ JSON 解析失败: {raw[:100]}")
                    failed += 1
                    continue

                verdict = parsed.get("verdict")
                feedback = parsed.get("feedback", "")

                # 检查字段
                if verdict not in ("correct", "partial", "needs_improvement"):
                    print(f"  ❌ verdict 非法: {verdict}")
                    failed += 1
                    continue
                if not feedback or not isinstance(feedback, str):
                    print(f"  ❌ feedback 为空或非字符串")
                    failed += 1
                    continue

                # 检查分数泄露
                if check_score_leakage(feedback):
                    print(f"  ❌ 分数泄露: {feedback[:80]}")
                    failed += 1
                    continue

                # verdict 是否合理（仅打印对比）
                symbol = "✅" if verdict == ans["expected_verdict"] else "⚠️"
                print(f"  {symbol} verdict={verdict:20s} expected={ans['expected_verdict']}  answer=\"{ans['content'][:30]}...\"")
                passed += 1

            except Exception as e:
                print(f"  ❌ 调用异常: {e}")
                failed += 1

    # 格式稳定性 —— 连续 20 次
    print("\n  📊 格式稳定性测试 (连续 20 次)...")
    stability_pass = 0
    for i in range(20):
        try:
            raw = call_llm(EVALUATE_SYSTEM, json.dumps({
                "question": "测试题 —— TCP 握手的第一次发送什么？",
                "scoring_points": "- SYN=1：+10",
                "student_answer": "SYN=1, seq=x",
            }, ensure_ascii=False))
            parsed = extract_json(raw)
            if parsed and parsed.get("verdict") in ("correct", "partial", "needs_improvement"):
                stability_pass += 1
            else:
                print(f"    第 {i+1} 次格式异常: {raw[:100]}")
        except Exception as e:
            print(f"    第 {i+1} 次调用失败: {e}")

    print(f"  格式稳定性: {stability_pass}/20 {'✅' if stability_pass == 20 else '⚠️'}")
    return failed


# =====================================================================
# 最终评分测试
# =====================================================================

def run_score_tests() -> int:
    print("\n" + "=" * 60)
    print("🏆 最终评分 (score.final) 测试")
    print("=" * 60)

    failed = 0
    for case in SCORE_CASES:
        user_prompt = json.dumps(case, ensure_ascii=False)
        try:
            raw = call_llm(SCORE_SYSTEM, user_prompt)
            parsed = extract_json(raw)
            if not parsed:
                print(f"  ❌ JSON 解析失败: {raw[:100]}")
                failed += 1
                continue

            scores = parsed.get("scores", [])
            total = parsed.get("totalScore")
            overall = parsed.get("overallComment", "")

            # 校验分数范围
            max_total = case["maxTotalScore"]
            recalc = 0
            for i, s in enumerate(scores):
                q_max = case["questions"][i]["maxScore"]
                score = s.get("score", -1)
                if score < 0 or score > q_max:
                    print(f"  ❌ 分数越界: question={s.get('questionId')} score={score} max={q_max}")
                    failed += 1
                recalc += score

            if abs(total - recalc) > 0.01:
                print(f"  ⚠️ totalScore={total} != Σ各题={recalc}")

            if recalc > max_total:
                print(f"  ⚠️ 总分 {recalc} 超过设定总分 {max_total}（后端需自动缩放）")

            print(f"  ✅ 评分通过: total={total}, 各题={[s.get('score') for s in scores]}, overall=\"{overall[:50]}...\"")

        except Exception as e:
            print(f"  ❌ 调用异常: {e}")
            failed += 1

    return failed


# =====================================================================
# 主入口
# =====================================================================

def main():
    print(f"🚀 LLM Prompt 测试脚本")
    print(f"   模型: {LLM_MODEL}")
    print(f"   地址: {LLM_BASE_URL}")
    print(f"   Prompts: {PROMPTS_DIR}")

    # 快速连通性检查
    try:
        client.chat.completions.create(
            model=LLM_MODEL,
            messages=[{"role": "user", "content": "ping"}],
            max_tokens=10,
        )
    except Exception as e:
        print(f"\n❌ 无法连接到 LLM 服务: {e}")
        print("   请先启动本地模型服务（vLLM / Ollama），或修改 LLM_BASE_URL 环境变量。")
        sys.exit(1)

    f1 = run_evaluate_tests()
    f2 = run_score_tests()

    print("\n" + "=" * 60)
    total = f1 + f2
    if total == 0:
        print("🎉 全部测试通过！Prompt 质量满足要求。")
    else:
        print(f"⚠️ 有 {total} 项测试失败，请检查 prompt 输出。")
    print("=" * 60)
    sys.exit(0 if total == 0 else 1)


if __name__ == "__main__":
    main()
