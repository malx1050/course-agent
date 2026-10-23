import { ModelAdapter } from "./model-adapter.interface";

/** OpenAI 兼容 API 适配器 —— DeepSeek / Qwen / 本地 vLLM 等均可复用 */
export class OpenAICompatibleAdapter implements ModelAdapter {
  readonly name: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly apiKey: string;

  constructor(params: { baseUrl: string; model: string; apiKey?: string }) {
    this.baseUrl = params.baseUrl.replace(/\/$/, "");
    this.model = params.model;
    this.apiKey = params.apiKey ?? "";
    this.name = params.model;
  }

  async chatCompletion(params: {
    systemPrompt: string;
    userPrompt: string;
    responseFormat?: "json_object";
  }): Promise<string> {
    const body: any = {
      model: this.model,
      messages: [
        { role: "system", content: params.systemPrompt },
        { role: "user", content: params.userPrompt },
      ],
      temperature: 0.3,
    };
    if (params.responseFormat === "json_object") {
      body.response_format = { type: "json_object" };
    }

    const url = `${this.baseUrl}/chat/completions`;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.apiKey) headers["Authorization"] = `Bearer ${this.apiKey}`;

    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000), // 10 秒超时
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`LLM request failed [${res.status}]: ${text}`);
    }
    const json: any = await res.json();
    const content = json?.choices?.[0]?.message?.content as string | undefined;
    if (!content) throw new Error(`LLM response missing content: ${JSON.stringify(json)}`);
    return content;
  }
}
