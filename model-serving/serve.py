"""
本地模型服务启动脚本 —— 封装 vLLM / Ollama 等后端。

本脚本不直接启动模型（模型权重通常 >7GB，需要手动准备），
而是提供一个标准的 OpenAI 兼容 API 代理层，方便后端直接调用。

两种后端任选其一：

1) Ollama（最简单，GPU / CPU 都能跑）
   # 先安装 Ollama：https://ollama.com
   ollama pull deepseek-coder:6.7b
   ollama serve --port 8000
   → 设置 LLM_BASE_URL=http://localhost:8000/v1

2) vLLM（更高吞吐，需要 GPU）
   uv add vllm
   python -m vllm serve <模型路径> --host 0.0.0.0 --port 8000

测试：
    uv run python test_prompts.py
"""

import os
import sys

def print_usage():
    print("模型启动方式（二选一）：")
    print()
    print("  A) Ollama（推荐，CPU/GPU 均可）")
    print("     ollama pull deepseek-coder:6.7b")
    print("     ollama serve --port 8000")
    print()
    print("  B) vLLM（需要 GPU，性能更高）")
    print("     uv add vllm")
    print("     uv run python -m vllm serve <MODEL_PATH> --port 8000")
    print()
    print("启动后，后端设置：")
    print("  LLM_BASE_URL=http://localhost:8000/v1")
    print("  LLM_MODEL=deepseek-coder:6.7b")
    print()
    print("验证 API：")
    print("  curl http://localhost:8000/v1/chat/completions \\")
    print("    -H 'Content-Type: application/json' \\")
    print("    -d '{\"model\":\"deepseek-coder:6.7b\",\"messages\":[{\"role\":\"user\",\"content\":\"ping\"}]}'")

if __name__ == "__main__":
    print_usage()
    # 如果有 --ollama 参数，尝试用 subprocess 启动（仅开发环境）
    if "--ollama" in sys.argv:
        import subprocess
        model = os.environ.get("OLLAMA_MODEL", "deepseek-coder:6.7b")
        print(f"\n正在通过 Ollama 启动 {model}...")
        subprocess.run(["ollama", "serve", "--port", "8000"])
