import { ModelAdapter } from "./model-adapter.interface";

/** OpenAI 兼容 API 适配器，可连接 Ollama Qwen 与其他兼容服务。 */
export class OpenAICompatibleAdapter implements ModelAdapter {
  readonly name: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;

  constructor(params: { baseUrl: string; model: string; apiKey?: string; timeoutMs?: number }) {
    this.baseUrl = params.baseUrl.replace(/\/$/, "");
    this.model = params.model;
    this.apiKey = params.apiKey ?? "";
    this.timeoutMs = params.timeoutMs ?? 180_000;
    this.name = params.model;
  }

  async chatCompletion(params: {
    systemPrompt: string;
    userPrompt: string;
    responseFormat?: "json_object" | {
      type: "json_schema";
      json_schema: {
        name: string;
        strict: boolean;
        schema: Record<string, unknown>;
      };
    };
  }): Promise<string> {
    const body: any = {
      model: this.model,
      messages: [
        { role: "system", content: params.systemPrompt },
        { role: "user", content: params.userPrompt },
      ],
      temperature: 0.2,
      max_tokens: 256,
    };
    if (params.responseFormat) {
      body.response_format = typeof params.responseFormat === "string"
        ? { type: params.responseFormat }
        : params.responseFormat;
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
      signal: AbortSignal.timeout(this.timeoutMs),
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
