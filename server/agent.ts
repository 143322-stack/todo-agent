import type { ChatMessage } from "../shared/chat.ts";
import { classifyWithModel } from "./model-fallback.ts";
import { parseIntent } from "./nlu.ts";
import { TodoService } from "./service.ts";
import type { TaskStore } from "./task-store.ts";

export type { ChatMessage } from "../shared/chat.ts";

/**
 * 用任务存储构造对话回复处理器。
 * messages 包含本轮对话历史，最后一条是最新的用户消息。
 */
export function createReply(store: TaskStore) {
  const service = new TodoService(store);

  return async function reply(messages: ChatMessage[]): Promise<string> {
    const latest = messages.at(-1)?.content.trim() ?? "";
    let intent = parseIntent(latest);

    // 规则未命中时，仅在显式开启 ENABLE_MODEL_FALLBACK 后尝试模型回退；失败则按未识别消息处理。
    if (intent.kind === "unknown") {
      const fallback = await classifyWithModel(latest);
      if (fallback) intent = fallback;
    }

    return service.handle(intent, messages.length <= 1);
  };
}
