/** LLM 模型适配器接口 —— 所有模型（DeepSeek、Qwen、Mock）都实现此接口 */
export interface ModelAdapter {
  name: string;
  /** 调用模型 chat completion，返回模型原始文本输出 */
  chatCompletion(params: {
    systemPrompt: string;
    userPrompt: string;
    responseFormat?: "json_object";
  }): Promise<string>;
}
