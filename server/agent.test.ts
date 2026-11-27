import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ChatMessage } from "../shared/chat.ts";
import { createReply } from "./agent.ts";
import { createApp } from "./app.ts";
import { parseIntent } from "./nlu.ts";
import { createJsonTaskStore, type TaskStore } from "./task-store.ts";

async function startTestApp(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "todo-agent-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = join(directory, "tasks.json");
  const tasks: TaskStore = createJsonTaskStore(filename);
  const app = createApp({ reply: createReply(tasks), tasks });

  const server = app.listen(0, "127.0.0.1");
  t.after(() => server[Symbol.asyncDispose]());
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;

  async function request(method: string, path: string, body?: unknown) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return {
      status: response.status,
      body: response.status === 204 ? null : await response.json(),
    };
  }

  return { request, tasks, filename };
}

test("验收对话：添加、查看、完成、删除待办", async (t) => {
  const { request, tasks } = await startTestApp(t);
  const history: ChatMessage[] = [];

  async function say(text: string): Promise<string> {
    history.push({ role: "user", content: text });
    const res = await request("POST", "/api/chat", { messages: history });
    assert.equal(res.status, 200);
    const reply = res.body.reply as string;
    history.push({ role: "assistant", content: reply });
    return reply;
  }

  const first = await say("帮我记一下买牛奶");
  assert.match(first, /买牛奶/);
  assert.deepEqual(
    tasks.list().map((task) => ({ title: task.title, done: task.done })),
    [{ title: "买牛奶", done: false }],
  );

  await say("再记一条取快递");
  assert.equal(tasks.list().length, 2);

  const listed = await say("我有哪些任务？");
  assert.match(listed, /买牛奶/);
  assert.match(listed, /取快递/);

  await say("牛奶买好了");
  const afterDone = tasks.list();
  assert.equal(afterDone.find((task) => task.title === "买牛奶")?.done, true);
  assert.equal(afterDone.find((task) => task.title === "取快递")?.done, false);

  await say("取快递这条删掉吧");
  assert.deepEqual(
    tasks.list().map((task) => task.title),
    ["买牛奶"],
  );

  const finalList = await say("再给我看看清单");
  assert.match(finalList, /买牛奶/);
  assert.doesNotMatch(finalList, /取快递/);
});

test("任务持久化：重启服务后清单仍可查询", async (t) => {
  const { request, filename } = await startTestApp(t);
  await request("POST", "/api/chat", {
    messages: [{ role: "user", content: "帮我记一下买牛奶" }],
  });

  const reopened = createJsonTaskStore(filename);
  assert.deepEqual(
    reopened.list().map((task) => task.title),
    ["买牛奶"],
  );
});

test("边界情况：未找到、空内容、重复添加与首条问候", async (t) => {
  const { request, tasks } = await startTestApp(t);
  const history: ChatMessage[] = [];

  async function say(text: string): Promise<string> {
    history.push({ role: "user", content: text });
    const res = await request("POST", "/api/chat", { messages: history });
    assert.equal(res.status, 200);
    const reply = res.body.reply as string;
    history.push({ role: "assistant", content: reply });
    return reply;
  }

  const missingDone = await say("论文写完了");
  assert.match(missingDone, /没找到/);

  const missingDelete = await say("删掉开会");
  assert.match(missingDelete, /没找到/);

  const emptyCreate = await say("帮我记一下");
  assert.match(emptyCreate, /记下什么事/);
  assert.equal(tasks.list().length, 0);

  await say("帮我记一下买牛奶");
  const duplicate = await say("帮我记一下买牛奶");
  assert.match(duplicate, /已经在清单里/);
  assert.equal(tasks.list().length, 1);

  const greetingRes = await request("POST", "/api/chat", {
    messages: [{ role: "user", content: "今天天气怎么样" }],
  });
  assert.equal(greetingRes.status, 200);
  assert.match(greetingRes.body.reply, /你好，欢迎使用小明智能体/);
});

test("扩展功能：优先级、到期日、今天到期筛选与子任务", async (t) => {
  const { request, tasks } = await startTestApp(t);
  const history: ChatMessage[] = [];

  async function say(text: string): Promise<string> {
    history.push({ role: "user", content: text });
    const res = await request("POST", "/api/chat", { messages: history });
    assert.equal(res.status, 200);
    const reply = res.body.reply as string;
    history.push({ role: "assistant", content: reply });
    return reply;
  }

  await say("提醒我高优先级明天交报告");
  const report = tasks.list().find((task) => task.title === "交报告");
  assert.ok(report);
  assert.equal(report.priority, "高");
  assert.ok(report.dueDate);

  await say("帮我记一下今天交电费");
  const todayList = await say("今天有哪些任务到期？");
  assert.match(todayList, /交电费/);
  assert.doesNotMatch(todayList, /交报告/);

  await say("帮我记一下买牛奶");
  await say("给买牛奶加个子任务：看生产日期");
  const milk = tasks.list().find((task) => task.title === "买牛奶");
  assert.ok(milk?.subtasks);
  assert.equal(milk.subtasks?.[0]?.title, "看生产日期");

  const withSubtask = await say("看看我的待办");
  assert.match(withSubtask, /看生产日期/);
});

test("NLU：常见中文表达解析为正确意图", () => {
  const fixedNow = new Date("2026-11-27T10:00:00");

  assert.deepEqual(parseIntent("帮我记一下买牛奶", fixedNow), {
    kind: "create",
    title: "买牛奶",
    meta: {},
  });
  assert.equal(parseIntent("再记一条取快递", fixedNow).kind, "create");
  assert.deepEqual(parseIntent("我有哪些任务？", fixedNow), { kind: "list", scope: "all" });
  assert.deepEqual(parseIntent("牛奶买好了", fixedNow), { kind: "complete", query: "牛奶" });
  assert.deepEqual(parseIntent("取快递这条删掉吧", fixedNow), { kind: "delete", query: "取快递" });
  assert.deepEqual(parseIntent("今天有哪些任务到期？", fixedNow), { kind: "list", scope: "today" });

  const metaCreate = parseIntent("提醒我高优先级明天交报告", fixedNow);
  assert.equal(metaCreate.kind, "create");
  if (metaCreate.kind === "create") {
    assert.equal(metaCreate.title, "交报告");
    assert.equal(metaCreate.meta.priority, "高");
    assert.equal(metaCreate.meta.dueDate, "2026-11-28");
  }
});
