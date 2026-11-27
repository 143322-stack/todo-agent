import type { Effort, Priority } from "./task-store.ts";

export interface ParsedMeta {
  priority?: Priority;
  effort?: Effort;
  dueDate?: string;
}

export type Intent =
  | { kind: "create"; title: string; meta: ParsedMeta }
  | { kind: "list"; scope: "all" | "today" }
  | { kind: "complete"; query: string }
  | { kind: "delete"; query: string }
  | { kind: "subtask"; parentQuery: string; subtaskTitle: string }
  | { kind: "unknown"; raw: string };

const PUNCTUATION = /[\s，。！？!?,、：:；;「」『“”‘’~～（）()《》]/g;

function normalize(text: string): string {
  return text
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[。！？!?,，、～~]+$/, "")
    .trim();
}

function cleanFragment(text: string): string {
  return text
    .replace(/^\s*(把|将|给|被|帮我|的|了|吧|啦|吗|呢|，|,|、|：|:)+/, "")
    .replace(/\s*(的|了|吧|啦|吗|呢|，|,|、|。|！|！|\?|~|～)+$/, "")
    .trim();
}

function addDays(now: Date, offset: number): Date {
  const d = new Date(now);
  d.setDate(d.getDate() + offset);
  return d;
}

export function toDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

const PRIORITY_RULES: Array<[RegExp, Priority]> = [
  [/(高优先级|紧急|很急|特别重要|很重要|重要)/, "高"],
  [/(低优先级|不急|次要|有空再做|不着急)/, "低"],
];

const EFFORT_RULES: Array<[RegExp, Effort]> = [
  [/(工作量大|大工作量|耗时久|很费时间|很花时间|大活|大任务)/, "大"],
  [/(工作量小|小事情|很快就能搞定|很快完成|小活|小事)/, "小"],
  [/(中等工作量|工作量中等|工作量适中)/, "中"],
];

const DUE_RULES: Array<[RegExp, number]> = [
  [/后天/, 2],
  [/(明天|明早|明晚|次日|转天)/, 1],
  [/(今天|今晚|今天之内|今天内|今晚之前|今天下班前)/, 0],
];

function extractMeta(text: string, now: Date): { title: string; meta: ParsedMeta } {
  let rest = text;
  const meta: ParsedMeta = {};

  for (const [pattern, value] of PRIORITY_RULES) {
    const match = rest.match(pattern);
    if (match) {
      meta.priority = value;
      rest = rest.replace(match[0], "");
      break;
    }
  }

  for (const [pattern, value] of EFFORT_RULES) {
    const match = rest.match(pattern);
    if (match) {
      meta.effort = value;
      rest = rest.replace(match[0], "");
      break;
    }
  }

  for (const [pattern, offset] of DUE_RULES) {
    const match = rest.match(pattern);
    if (match) {
      meta.dueDate = toDateStr(addDays(now, offset));
      rest = rest.replace(match[0], "");
      break;
    }
  }

  return { title: cleanFragment(rest), meta };
}

const CREATE_TRIGGERS = [
  "帮我记一下",
  "帮我记录一下",
  "帮我记录",
  "帮我记",
  "记录一下",
  "记一下",
  "记录",
  "提醒我一下",
  "提醒我",
  "提醒一下",
  "再记一条",
  "再加一条",
  "再加一个",
  "再添一条",
  "再添加一条",
  "新增待办",
  "添加待办",
  "添加任务",
  "新增任务",
  "别忘了",
  "记得",
  "记住",
  "帮我加个",
  "帮我添个",
  "待办：",
  "待办:",
  "我要",
  "我想",
  "帮我安排一下",
  "帮我安排",
  "记个",
  "加个",
];

const TODAY_RE =
  /(今天有哪些任务到期|今天哪些到期|今天到期的|今天到期|今天的待办|今天要做的|今天有哪些待办|今天有什么任务|今日待办|今天有哪些事|今天要做什么)/;

const LIST_RE =
  /(我有哪些任务|有哪些任务|哪些待办|有哪些待办|待办有哪些|任务有哪些|我的任务|我的待办|看看我的待办|看看我的任务|看看清单|看看任务|查看清单|查看任务|待办清单|任务列表|待办列表|列出任务|列出待办|还有什么没做|还有哪些没做|我要做什么|看看待办|清单|待办)/;

const SUBTASK_RE =
  /^(?:给|在|把)\s*(?<parent>.{1,30}?)\s*(?:加上|添加|新增|加)\s*(?:一个|一条|个|条)?\s*(?:子任务|小任务|子项|步骤|小步骤)\s*[：:，,、]?\s*(?<child>.+)$/;

const COMPLETE_PREFIXES = [
  "标记为完成",
  "标记成完成",
  "设为完成",
  "把",
  "将",
  "完成",
  "做完",
  "做好",
  "搞定",
  "办完",
  "处理完",
];

const COMPLETE_SUFFIXES = [
  "已经完成了",
  "已经完成",
  "完成了",
  "做完了",
  "做好了",
  "买好了",
  "搞定了",
  "办好了",
  "结束了",
  "弄完了",
  "处理完了",
  "写完了",
  "洗完了",
  "吃完了",
  "看完了",
  "跑完了",
  "已完成",
  "已搞定",
  "完成",
  "做完",
  "做好",
  "搞定",
  "办完",
  "结束",
  "弄完",
  "好了",
  "啦",
];

const DELETE_PREFIXES = [
  "删除待办",
  "删除任务",
  "删除",
  "删掉",
  "去掉",
  "移除",
  "取消",
  "不要",
  "删了",
  "把",
  "将",
];

const DELETE_SUFFIXES = [
  "这条删掉吧",
  "这条删掉",
  "这条删除",
  "删掉吧",
  "删除吧",
  "去掉吧",
  "移除吧",
  "删掉",
  "删除",
  "去掉",
  "移除",
  "删了",
  "不要了",
  "不要",
  "了吧",
  "啦",
];

function stripPrefix(text: string, prefixes: string[]): string {
  for (const prefix of [...prefixes].sort((a, b) => b.length - a.length)) {
    if (text.startsWith(prefix)) return text.slice(prefix.length);
  }
  return text;
}

function stripSuffix(text: string, suffixes: string[]): string {
  for (const suffix of [...suffixes].sort((a, b) => b.length - a.length)) {
    if (text.endsWith(suffix)) return text.slice(0, text.length - suffix.length);
  }
  return text;
}

/** 把最新一条用户消息解析为待办操作意图；now 便于测试固定日期。 */
export function parseIntent(rawInput: string, now: Date = new Date()): Intent {
  const text = normalize(rawInput);
  if (!text) return { kind: "unknown", raw: rawInput };

  if (TODAY_RE.test(text)) return { kind: "list", scope: "today" };
  if (LIST_RE.test(text)) return { kind: "list", scope: "all" };

  const subtaskMatch = SUBTASK_RE.exec(text);
  if (subtaskMatch?.groups) {
    const parentQuery = cleanFragment(subtaskMatch.groups.parent ?? "");
    const subtaskTitle = cleanFragment(subtaskMatch.groups.child ?? "");
    if (parentQuery && subtaskTitle) {
      return { kind: "subtask", parentQuery, subtaskTitle };
    }
  }

  for (const trigger of [...CREATE_TRIGGERS].sort((a, b) => b.length - a.length)) {
    if (text.startsWith(trigger)) {
      const remainder = cleanFragment(text.slice(trigger.length));
      const { title, meta } = extractMeta(remainder, now);
      return { kind: "create", title, meta };
    }
  }

  const completeQuery = cleanFragment(
    cleanFragment(stripSuffix(stripPrefix(text, COMPLETE_PREFIXES), COMPLETE_SUFFIXES)),
  );
  if (
    COMPLETE_PREFIXES.some((p) => text.startsWith(p)) ||
    COMPLETE_SUFFIXES.some((s) => text.endsWith(s))
  ) {
    if (completeQuery) return { kind: "complete", query: completeQuery };
  }

  const deleteQuery = cleanFragment(
    cleanFragment(stripSuffix(stripPrefix(text, DELETE_PREFIXES), DELETE_SUFFIXES)),
  );
  if (
    DELETE_PREFIXES.some((p) => text.startsWith(p)) ||
    DELETE_SUFFIXES.some((s) => text.endsWith(s))
  ) {
    if (deleteQuery) return { kind: "delete", query: deleteQuery };
  }

  return { kind: "unknown", raw: rawInput };
}

/** 仅供测试与模型回退使用：去掉标点和空格后的匹配键。 */
export function matchKey(text: string): string {
  return text.toLowerCase().replace(PUNCTUATION, "");
}
