import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import type { AgentSummary } from "@pokebots/contracts/ipc";
import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { ConversationRuntime } from "../agent/conversation-runtime";
import { AgentStore } from "../agent-store";
import { AgentThreadStore } from "../agent-threads/agent-thread-store";
import { runCauseEffect } from "../effect-boundary";
import { MailboxStore } from "../mailbox-store";
import { OpenBotDatabase } from "../openbot-database";
import type { DynamicToolCallParams } from "../protocol";
import { AgentTasks } from "./agent-tasks";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

async function fixture(turnActive = () => false) {
  const root = await mkdtemp(join(tmpdir(), "openbot-task-tool-"));
  const database = new OpenBotDatabase(root);
  cleanup.push(async () => {
    database.close();
    await rm(root, { recursive: true, force: true });
  });
  await runCauseEffect(database.initialize());
  const agent: AgentSummary = {
    id: "chief",
    provider: "codex",
    name: "Chief",
    title: "Coordinator",
    description: "",
    notifications: true,
    model: "gpt-5.6-luna",
    reasoningEffort: "medium",
    threadId: "openbot-thread-chief",
    workspacePath: root,
    preview: "",
    updatedAt: "2026-11-04T00:00:00.000Z",
    avatarSeed: "chief",
    avatarHue: null,
    avatarUrl: null,
  };
  database.replaceAgents("seed", [agent], "agents.updated");
  const mailbox = new MailboxStore(root, join(root, "shared"), database);
  await runCauseEffect(mailbox.initialize());
  const store = new AgentThreadStore(database);
  const conversation = new ConversationRuntime(new AgentStore(root, root, database), vi.fn(), () => [agent]);
  const queued = vi.fn();
  const agentActivityChanged = vi.fn();
  const tasks = new AgentTasks({
    store,
    mailbox,
    conversation,
    hooks: {
      emit: vi.fn(),
      agent: () => agent,
      hold: () => "task-limit",
      turnActive,
      defaultTaskLimit: () => 4,
      archived: () => Effect.void,
      agentActivityChanged,
      queued,
    },
  });
  return { tasks, store, mailbox, conversation, queued, agentActivityChanged };
}

function call(threadId: string, callId = "start-1"): DynamicToolCallParams {
  return {
    threadId,
    turnId: "turn-1",
    callId,
    namespace: "openbot",
    tool: "start_task",
    arguments: { title: "Research", brief: "Inspect the docs and report the result here." },
  };
}

it.each(["own-chat", "task-thread", "channel-thread", "messaging-thread"])(
  "starts a visible independent task from %s",
  async (threadId) => {
    const { tasks, mailbox, conversation, queued } = await fixture();
    const caller = { agentId: "chief", inExecutionThread: threadId !== "own-chat" };
    const result = await Effect.runPromise(tasks.handleTool(call(threadId), caller));
    expect(result?.success).toBe(true);
    const snapshot = tasks.snapshot("chief");
    expect(snapshot.tasks).toHaveLength(1);
    const task = snapshot.tasks[0];
    expect(task).toMatchObject({ agentId: "chief", title: "Research", state: "queued", hold: "task-limit" });
    expect(task?.threadId).not.toBe(threadId);
    expect(conversation.isTaskThread(task?.threadId ?? null)).toBe(true);
    const queuedMessages = mailbox.queuedTaskMessages("chief", task?.id ?? "");
    expect(queuedMessages).toHaveLength(1);
    expect(mailbox.getDelivery(queuedMessages[0]?.deliveryId ?? "")?.agentTaskStart).toBe(true);
    expect(queued).toHaveBeenCalledWith("chief");
  },
);

it("shares the eight-task cap across callers and returns the same task on retry at the cap", async () => {
  const { tasks, store } = await fixture();
  const caller = { agentId: "chief", inExecutionThread: true };
  const first = await Effect.runPromise(tasks.handleTool(call("task-thread"), caller));
  for (let index = 1; index < 8; index++) {
    const result = await Effect.runPromise(tasks.handleTool(call(`thread-${index}`, `call-${index}`), caller));
    expect(result?.success).toBe(true);
  }
  expect(await Effect.runPromise(tasks.handleTool(call("channel-thread", "over-cap"), caller))).toMatchObject({
    success: false,
  });
  expect(await Effect.runPromise(tasks.handleTool(call("task-thread"), caller))).toEqual(first);
  expect(store.openTaskIds("chief")).toHaveLength(8);
});

it("tracks the latest open side-thread updatedAt per agent and notifies on activity", async () => {
  const { tasks, store, agentActivityChanged } = await fixture();
  const first = tasks.create("chief", "First side thread", "user");
  const second = tasks.create("chief", "Second side thread", "user");
  expect(agentActivityChanged).toHaveBeenCalledWith("chief");

  // Complete the second thread and verify latestUpdatedAtByAgent returns its timestamp.
  const handled = tasks.event({
    type: "turn-completed",
    agentId: "chief",
    threadId: second.threadId,
    turnId: "turn-2",
    status: "completed",
  });
  expect(handled).toBe(true);
  const completedSecond = store.task(second.taskId);
  expect(completedSecond).not.toBeNull();
  expect(tasks.latestUpdatedAtByAgent().get("chief")).toBe(completedSecond?.updatedAt);

  // Archiving the second thread falls back to the remaining open thread.
  store.close(second.taskId);
  expect(tasks.latestUpdatedAtByAgent().get("chief")).toBe(first.updatedAt);

  // Archiving all threads removes the agent from the open side-thread map.
  store.close(first.taskId);
  expect(tasks.latestUpdatedAtByAgent().has("chief")).toBe(false);
});

it("ensureOpen restores an archived thread and returns it open", async () => {
  const { tasks, store, conversation, agentActivityChanged } = await fixture();
  const created = tasks.create("chief", "Archived thread", "user");
  store.close(created.taskId);
  expect(store.task(created.taskId)?.closedAt).not.toBeNull();
  agentActivityChanged.mockClear();

  const restored = tasks.ensureOpen("chief", created.taskId);
  expect(restored.closedAt).toBeNull();
  expect(store.task(created.taskId)?.closedAt).toBeNull();
  expect(conversation.isTaskThread(restored.threadId)).toBe(true);
  expect(agentActivityChanged).toHaveBeenCalledWith("chief");
});

it("ensureOpen rejects restoring an archived thread when all open thread slots are busy", async () => {
  const { tasks, store } = await fixture(() => true);
  const archived = tasks.create("chief", "Archived thread", "user");
  store.close(archived.taskId);
  for (let index = 0; index < INPUT_LIMITS.agentTasks; index++) {
    tasks.create("chief", `Open thread ${index}`, "user");
  }

  expect(() => tasks.ensureOpen("chief", archived.taskId)).toThrow();
  expect(store.task(archived.taskId)?.closedAt).not.toBeNull();
});
