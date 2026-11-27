import { randomUUID } from "node:crypto";
import { matchKey, toDateStr, type Intent, type ParsedMeta } from "./nlu.ts";
import type { Subtask, Task, TaskStore } from "./task-store.ts";

interface ScoredMatch {
  task: Task;
  subtask?: Subtask;
  score: number;
}

function score(title: string, query: string): number {
  const t = matchKey(title);
  const q = matchKey(query);
  if (!q) return 0;
  if (t === q) return 100;
  if (t.includes(q)) return 80;
  if (q.includes(t)) return 70;

  let best = 0;
  for (let i = 0; i < q.length; i += 1) {
    for (let j = i + 1; j <= q.length; j += 1) {
      const sub = q.slice(i, j);
      if (t.includes(sub)) best = Math.max(best, sub.length);
    }
  }
  return best >= 2 ? best * 10 : 0;
}

function findMatches(tasks: Task[], query: string): ScoredMatch[] {
  const candidates: ScoredMatch[] = [];
  for (const task of tasks) {
    const taskScore = score(task.title, query);
    if (taskScore > 0) candidates.push({ task, score: taskScore });
    for (const subtask of task.subtasks ?? []) {
      const subtaskScore = score(subtask.title, query);
      if (subtaskScore > 0) candidates.push({ task, subtask, score: subtaskScore });
    }
  }
  return candidates.sort((a, b) => b.score - a.score);
}

function resolveMatch(candidates: ScoredMatch[]): ScoredMatch | "none" | "ambiguous" {
  if (candidates.length === 0) return "none";
  const top = candidates[0];
  const second = candidates[1];
  if (!second) return top;
  if (top.score >= 60 && second.score < top.score) return top;
  if (top.score >= 40 && second.score < top.score) return top;
  return "ambiguous";
}

function dueLabel(dueDate: string, now: Date): string {
  const today = toDateStr(now);
  const tomorrow = toDateStr(new Date(now.getTime() + 24 * 60 * 60 * 1000));
  if (dueDate === today) return "今天到期";
  if (dueDate === tomorrow) return "明天到期";
  if (dueDate < today) return "已过期";
  return `${dueDate} 到期`;
}

function metaParts(task: Task, now: Date): string[] {
  const parts: string[] = [];
  if (task.effort === "大") parts.push("工作量大");
  if (task.effort === "小") parts.push("工作量小");
  if (task.dueDate) parts.push(dueLabel(task.dueDate, now));
  return parts;
}

function formatTaskLine(task: Task, now: Date): string {
  const box = task.done ? "☑" : "☐";
  const priority = task.priority === "高" ? "[高] " : task.priority === "低" ? "[低] " : "";
  const parts = metaParts(task, now);
  const suffix = parts.length > 0 ? `（${parts.join(" · ")}）` : "";
  return `${box} ${priority}${task.title}${suffix}`;
}

export class TodoService {
  private readonly store: TaskStore;
  private now: Date;

  constructor(store: TaskStore, now: Date = new Date()) {
    this.store = store;
    this.now = now;
  }

  handle(intent: Intent, firstTurn: boolean): string {
    switch (intent.kind) {
      case "create":
        return this.createTask(intent.title, intent.meta);
      case "list":
        return this.listTasks(intent.scope);
      case "complete":
        return this.completeTask(intent.query);
      case "delete":
        return this.deleteTask(intent.query);
      case "subtask":
        return this.addSubtask(intent.parentQuery, intent.subtaskTitle);
      case "unknown":
      default:
        return this.unknown(firstTurn);
    }
  }

  private createTask(title: string, meta: ParsedMeta): string {
    const trimmed = title.trim();
    if (!trimmed) return "你想记下什么事？可以说「帮我记一下买牛奶」。";
    if (trimmed.length > 200) return "任务内容太长了，麻烦控制在 200 字以内。";

    const existing = this.store.list();
    const duplicate = existing.find(
      (item) => !item.done && matchKey(item.title) === matchKey(trimmed),
    );
    if (duplicate) return `「${duplicate.title}」已经在清单里了，不需要重复添加。`;

    const task = this.store.create(trimmed, { ...meta, createdAt: new Date().toISOString() });
    const parts = metaParts(task, this.now);
    const suffix = parts.length > 0 ? `\n${parts.join(" · ")}` : "";
    return `✅ 已记下「${task.title}」${suffix}`;
  }

  private listTasks(scope: "all" | "today"): string {
    const todayStr = toDateStr(this.now);
    let tasks = this.store.list();
    if (scope === "today") tasks = tasks.filter((task) => !task.done && task.dueDate === todayStr);

    if (tasks.length === 0) {
      return scope === "today"
        ? "今天没有到期的待办。"
        : "清单是空的，说「帮我记一下买牛奶」就能添加。";
    }

    const pending = tasks.filter((task) => !task.done);
    const done = tasks.filter((task) => task.done);
    const ordered = [...pending, ...done];

    const lines = ordered.map((task) => {
      const subtaskLines = (task.subtasks ?? []).map(
        (subtask) => `  └ ${subtask.done ? "☑" : "☐"} ${subtask.title}`,
      );
      return [formatTaskLine(task, this.now), ...subtaskLines].join("\n");
    });

    const header =
      scope === "today"
        ? `今天到期的待办（${pending.length} 条）：`
        : `待办清单（共 ${tasks.length} 条，${pending.length} 条待完成，${done.length} 条已完成）：`;
    return `${header}\n${lines.join("\n")}`;
  }

  private completeTask(query: string): string {
    const candidates = findMatches(this.store.list(), query);
    const resolved = resolveMatch(candidates);

    if (resolved === "none") return `没找到和「${query}」相关的任务，你可以先看看清单。`;
    if (resolved === "ambiguous") {
      const preview = candidates
        .slice(0, 3)
        .map(
          (item) =>
            `· ${item.task.title}${item.subtask ? `（子任务：${item.subtask.title}）` : ""}`,
        )
        .join("\n");
      return `找到多条相关任务，请告诉我要完成哪一条：\n${preview}`;
    }

    const { task, subtask } = resolved;
    if (subtask) {
      const subtasks = (task.subtasks ?? []).map((item) =>
        item.id === subtask.id ? { ...item, done: true } : item,
      );
      this.store.patch(task.id, { subtasks });
      return `✅ 已完成子任务「${subtask.title}」（所属：${task.title}）`;
    }

    if (task.done) return `「${task.title}」已经是完成状态了。`;
    this.store.patch(task.id, { done: true });
    return `🎉 已完成「${task.title}」`;
  }

  private deleteTask(query: string): string {
    const candidates = findMatches(this.store.list(), query);
    const resolved = resolveMatch(candidates);

    if (resolved === "none") return `没找到和「${query}」相关的任务，无法删除。`;
    if (resolved === "ambiguous") {
      const preview = candidates
        .slice(0, 3)
        .map((item) => `· ${item.task.title}`)
        .join("\n");
      return `找到多条相关任务，请告诉我要删除哪一条：\n${preview}`;
    }

    const { task } = resolved;
    this.store.remove(task.id);
    return `🗑 已删除「${task.title}」`;
  }

  private addSubtask(parentQuery: string, subtaskTitle: string): string {
    const candidates = findMatches(this.store.list(), parentQuery);
    const resolved = resolveMatch(candidates);

    if (resolved === "none") return `没找到和「${parentQuery}」相关的任务，无法添加子任务。`;
    if (resolved === "ambiguous") return `找到多条相关任务，请先告诉我子任务要加到哪一条下面。`;

    const { task } = resolved;
    const subtasks: Subtask[] = [
      ...(task.subtasks ?? []),
      { id: randomUUID(), title: subtaskTitle, done: false },
    ];
    this.store.patch(task.id, { subtasks });
    return `已给「${task.title}」添加子任务：「${subtaskTitle}」`;
  }

  private unknown(firstTurn: boolean): string {
    if (firstTurn) {
      return [
        "你好，欢迎使用小明智能体！",
        "你可以这样对我说：",
        "· 帮我记一下买牛奶",
        "· 看看我的待办",
        "· 牛奶买好了",
        "· 取快递这条删掉吧",
      ].join("\n");
    }
    return "我不太明白你的意思。你可以让我添加、查看、完成或删除待办，例如「看看我的待办」。";
  }
}
