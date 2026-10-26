# 本地模型服务

后端使用 OpenAI 兼容的 `chat/completions` 接口调用本地模型。模型权重和推理服务独立于本项目运行，课程数据不会发送到云端。

## Ollama（开发环境）

```bash
ollama pull deepseek-coder:6.7b
ollama serve
```

Ollama 默认监听 `11434`。如果后端使用 `/v1` 兼容地址，请把 `LLM_BASE_URL` 设置为实际的 OpenAI 兼容代理地址；直接使用 Ollama 原生地址时可通过一个兼容网关转发。

## vLLM（GPU）

```bash
uv sync
uv run python -m vllm serve <MODEL_PATH> --host 0.0.0.0 --port 8000
```

然后在 `backend/.env` 中配置：

```dotenv
LLM_BASE_URL=http://localhost:8000/v1
LLM_MODEL=<模型名称>
LLM_API_KEY=
```

## Prompt 验证

模型服务启动后运行：

```bash
uv run python test_prompts.py
```

脚本会检查结构化 JSON、逐题反馈的分数泄露以及最终评分范围。后端仍会进行二次校验和降级处理，因此模型暂时不可用时答题流程不会丢失回答。
