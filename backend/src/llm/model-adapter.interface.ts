/** Local and test models implement the same chat-completion contract. */
export interface ModelAdapter {
  name: string;
  /** 调用模型 chat completion，返回模型原始文本输出 */
  chatCompletion(params: {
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
  }): Promise<string>;
}
