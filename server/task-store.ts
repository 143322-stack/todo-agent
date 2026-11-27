import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";

const storedTask = z.looseObject({ id: z.string(), title: z.string(), done: z.boolean() });
const taskList = z.array(storedTask);

export type Priority = "高" | "中" | "低";
export type Effort = "小" | "中" | "大";

export interface Subtask {
  id: string;
  title: string;
  done: boolean;
}

/** 任务记录；除 id/title/done 外的扩展字段均可缺省，读取旧数据时保持兼容。 */
export interface Task {
  id: string;
  title: string;
  done: boolean;
  priority?: Priority;
  effort?: Effort;
  /** YYYY-MM-DD，本地日期 */
  dueDate?: string;
  createdAt?: string;
  subtasks?: Subtask[];
}

type TaskChanges = Partial<Pick<Task, "title" | "done">>;
type TaskMeta = Partial<Omit<Task, "id" | "title" | "done">>;

export interface TaskStore {
  list(): Task[];
  create(title: string, meta?: TaskMeta): Task;
  update(id: string, changes: TaskChanges): Task | undefined;
  /** 写入优先级、工作量、到期日、子任务等扩展字段。 */
  patch(id: string, changes: Partial<Task>): Task | undefined;
  remove(id: string): boolean;
}

export function createJsonTaskStore(filename: string): TaskStore {
  function list(): Task[] {
    if (!existsSync(filename)) return [];
    return taskList.parse(JSON.parse(readFileSync(filename, "utf8"))) as Task[];
  }

  // 同一服务进程内同步完成读写；替换文件前，原清单始终完整可读。
  function save(tasks: Task[]) {
    mkdirSync(dirname(filename), { recursive: true });
    const temporary = filename + ".tmp";
    writeFileSync(temporary, JSON.stringify(tasks, null, 2) + "\n");
    renameSync(temporary, filename);
  }

  return {
    list,

    create(title, meta) {
      const task: Task = { id: randomUUID(), title, done: false, ...meta };
      save([...list(), task]);
      return task;
    },

    update(id, changes) {
      const tasks = list();
      const task = tasks.find((item) => item.id === id);
      if (!task) return undefined;

      Object.assign(task, changes);
      save(tasks);
      return task;
    },

    patch(id, changes) {
      const tasks = list();
      const task = tasks.find((item) => item.id === id);
      if (!task) return undefined;

      Object.assign(task, changes);
      save(tasks);
      return task;
    },

    remove(id) {
      const tasks = list();
      const remaining = tasks.filter((task) => task.id !== id);
      if (remaining.length === tasks.length) return false;

      save(remaining);
      return true;
    },
  };
}
