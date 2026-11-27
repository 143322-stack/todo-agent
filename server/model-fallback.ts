import OpenAI from "openai";
import { getModelClient, model } from "./model.ts";
import type { Intent } from "./nlu.ts";

const FALLBACK_ENABLED = process.env.ENABLE_MODEL_FALLBACK === "1";

const SYSTEM_PROMPT = [
  "你是待办清单助手的意图识别模块。把用户消息归类为以下之一：",
  "create（添加待办，输出 title）、list（查看清单，scope 为 all 或 today）、",
  "complete（完成任务，输出 query）、delete（删除任务，输出 query）、subtask（子任务，输出 parent 和 subtask）。",
  "无法归类为待办操作时，intent 用 unknown。只输出 JSON，不要输出其他文字。格式：",
  '{"intent":"create|list|complete|delete|subtask|unknown","title":"","query":"","parent":"","subtask":"","scope":"all"}',
].join("\n");

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function toIntent(data: Record<string, unknown>, raw: string): Intent | undefined {
  switch (asString(data.intent)) {
    case "create": {
      const title = asString(data.title);
      return title ? { kind: "create", title, meta: {} } : undefined;
    }
    case "list":
      return { kind: "list", scope: asString(data.scope) === "today" ? "today" : "all" };
    case "complete": {
      const query = asString(data.query);
      return query ? { kind: "complete", query } : undefined;
    }
    case "delete": {
      const query = asString(data.query);
      return query ? { kind: "delete", query } : undefined;
    }
    case "subtask": {
      const parent = asString(data.parent);
      const subtask = asString(data.subtask);
      return parent && subtask
        ? { kind: "subtask", parentQuery: parent, subtaskTitle: subtask }
        : undefined;
    }
    default:
      return { kind: "unknown", raw };
  }
}

/**
 * 规则解析未命中时的可选模型回退。默认关闭：需要在 `.env` 中设置
 * ENABLE_MODEL_FALLBACK=1 并配置 DEEPSEEK_API_KEY 才会调用模型；
 * 未开启、缺少密钥或调用失败时返回 undefined，按普通未识别消息处理。
 */
export async function classifyWithModel(raw: string): Promise<Intent | undefined> {
  if (!FALLBACK_ENABLED) return undefined;

  let client: OpenAI;
  try {
    client = getModelClient();
  } catch {
    return undefined;
  }

  try {
    const completion = await client.chat.completions.create({
      model,
      temperature: 0,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: raw },
      ],
      response_format: { type: "json_object" },
    });
    const text = completion.choices[0]?.message?.content;
    if (!text) return undefined;
    return toIntent(JSON.parse(text) as Record<string, unknown>, raw);
  } catch {
    return undefined;
  }
}
