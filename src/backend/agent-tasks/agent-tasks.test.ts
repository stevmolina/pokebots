import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import type { AgentSummary } from "@pokebots/contracts/ipc";
import { Deferred, Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { ConversationRuntime } from "../agent/conversation-runtime";
import { AgentStore } from "../agent-store";
import { AgentThreadStore } from "../agent-threads/agent-thread-store";
import { runCauseEffect } from "../effect-boundary";
import { MailboxStore } from "../mailbox-store";
import { PokebotsDatabase } from "../pokebots-database";
import type { DynamicToolCallParams } from "../protocol";
import { AgentTasks, type AgentTasksHooks } from "./agent-tasks";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

async function fixture(
  turnActive = () => false,
  archiveHooks: Pick<AgentTasksHooks, "waitsForPerson" | "backgroundWorkRunning"> = {},
) {
  const root = await mkdtemp(join(tmpdir(), "openbot-task-tool-"));
  const database = new PokebotsDatabase(root);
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
      ...archiveHooks,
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
  "starts an independent chat from %s",
  async (threadId) => {
    const { tasks, mailbox, conversation, queued } = await fixture();
    const caller = { agentId: "chief", inExecutionThread: threadId !== "own-chat" };
    const result = await Effect.runPromise(tasks.handleTool(call(threadId), caller));
    expect(result?.success).toBe(true);
    const snapshot = tasks.snapshot("chief");
    expect(snapshot.tasks).toHaveLength(1);
    const task = snapshot.tasks[0];
    expect(task).toMatchObject({
      agentId: "chief",
      title: "Research",
      state: "queued",
      hold: "task-limit",
      purpose: "independent",
    });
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
  const first = await runCauseEffect(tasks.create("chief", "First side thread", "user"));
  const second = await runCauseEffect(tasks.create("chief", "Second side thread", "user"));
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
  const created = await runCauseEffect(tasks.create("chief", "Archived thread", "user"));
  store.close(created.taskId);
  expect(store.task(created.taskId)?.closedAt).not.toBeNull();
  agentActivityChanged.mockClear();

  const restored = await runCauseEffect(tasks.ensureOpen("chief", created.taskId));
  expect(restored.closedAt).toBeNull();
  expect(store.task(created.taskId)?.closedAt).toBeNull();
  expect(conversation.isTaskThread(restored.threadId)).toBe(true);
  expect(agentActivityChanged).toHaveBeenCalledWith("chief");
});

it("ensureOpen rejects restoring an archived thread when all open thread slots are busy", async () => {
  const { tasks, store } = await fixture(() => true);
  const archived = await runCauseEffect(tasks.create("chief", "Archived thread", "user"));
  store.close(archived.taskId);
  for (let index = 0; index < INPUT_LIMITS.agentTasks; index++) {
    await runCauseEffect(tasks.create("chief", `Open thread ${index}`, "user"));
  }

  await expect(runCauseEffect(tasks.ensureOpen("chief", archived.taskId))).rejects.toThrow();
  expect(store.task(archived.taskId)?.closedAt).not.toBeNull();
});

it("keeps a thread with a detached question open during sweeps, trim and capacity checks", async () => {
  const waiting = new Set<string>();
  const { tasks, store } = await fixture(() => false, {
    waitsForPerson: (_agentId, threadId) => waiting.has(threadId),
  });
  const protectedThread = await runCauseEffect(tasks.create("chief", "Detached question", "agent"));
  waiting.add(protectedThread.threadId);
  expect(await Effect.runPromise(tasks.autoArchive("chief", [protectedThread]))).toEqual([]);

  for (let index = 0; index < 8; index++) {
    const thread = await runCauseEffect(tasks.create("chief", `Finished thread ${index}`, "agent"));
    store.setOutcome(thread.taskId, "completed");
  }
  expect(
    await Effect.runPromise(
      tasks.handleTool(call("own-chat"), {
        agentId: "chief",
        inExecutionThread: false,
      }),
    ),
  ).toMatchObject({ success: true });
  expect(store.task(protectedThread.taskId)?.closedAt).toBeNull();

  while (store.openTaskIds("chief").length < INPUT_LIMITS.agentTasks) {
    const thread = await runCauseEffect(tasks.create("chief", "Capacity filler", "user"));
    waiting.add(thread.threadId);
  }
  await runCauseEffect(tasks.create("chief", "Archive an eligible thread", "user"));
  expect(store.task(protectedThread.taskId)?.closedAt).toBeNull();
});

it("checks for a new question after the provider reports that background work ended", async () => {
  const checking = Deferred.makeUnsafe<void>();
  const answer = Deferred.makeUnsafe<boolean>();
  let waiting = false;
  const { tasks, store } = await fixture(() => false, {
    waitsForPerson: () => waiting,
    backgroundWorkRunning: () => Deferred.succeed(checking, undefined).pipe(Effect.andThen(Deferred.await(answer))),
  });
  const thread = await runCauseEffect(tasks.create("chief", "Question arrives", "user"));
  const sweep = Effect.runPromise(tasks.autoArchive("chief", [thread]));
  await Effect.runPromise(Deferred.await(checking));
  waiting = true;
  await Effect.runPromise(Deferred.succeed(answer, false));
  expect(await sweep).toEqual([]);
  expect(store.task(thread.taskId)?.closedAt).toBeNull();
});

it.each(["queued", "starting"] as const)(
  "keeps a thread with a %s delivery open during sweeps, trim and capacity checks",
  async (status) => {
    const { tasks, store, mailbox } = await fixture();
    const busy = await runCauseEffect(tasks.create("chief", "Work waits here", "agent"));
    const receipt = await runCauseEffect(
      mailbox.enqueue({
        sender: { kind: "user" },
        recipientAgentIds: ["chief"],
        taskId: busy.taskId,
        text: "Finish this work",
      }),
    );
    const delivery = receipt.deliveries[0];
    expect(delivery).toBeDefined();
    if (status === "starting" && delivery) await runCauseEffect(mailbox.markStarting(delivery.id));
    expect(await Effect.runPromise(tasks.autoArchive("chief", [busy]))).toEqual([]);

    for (let index = 0; index < 9; index++) {
      await runCauseEffect(tasks.create("chief", `Finished thread ${index}`, "agent"));
    }
    expect(
      await Effect.runPromise(
        tasks.handleTool(call("own-chat"), {
          agentId: "chief",
          inExecutionThread: false,
        }),
      ),
    ).toMatchObject({ success: true });
    expect(store.task(busy.taskId)?.closedAt).toBeNull();

    while (store.openTaskIds("chief").length < INPUT_LIMITS.agentTasks) {
      await runCauseEffect(tasks.create("chief", "Capacity filler", "user"));
    }
    await runCauseEffect(tasks.create("chief", "Archive an eligible thread", "user"));
    expect(store.task(busy.taskId)?.closedAt).toBeNull();
  },
);

it("links only the live launch turn to the exact calling thread and reports its real plan", async () => {
  const { tasks, mailbox, conversation } = await fixture();
  const side = await runCauseEffect(tasks.create("chief", "Parent", "user"));
  const request = { threadId: side.threadId, turnId: "parent-turn", messageId: "request", requesterIds: [] };
  await runCauseEffect(tasks.launch(call(request.threadId), "chief", { brief: "Check the links" }, request));
  const launched = () => tasks.snapshot("chief").tasks.find((entry) => entry.id !== side.taskId);
  const task = launched();
  if (!task) throw new Error("Missing launched task");
  expect(task.worker).toBeNull();
  expect(task.parent).toMatchObject({ parentAgentId: "chief", parentThreadId: side.threadId });
  const delivery = mailbox.launchedTaskDelivery(task.id)?.delivery;
  if (!delivery) throw new Error("Missing launch delivery");
  await runCauseEffect(mailbox.markStarting(delivery.id));
  await runCauseEffect(mailbox.markRunning(delivery.id, "child"));
  const live = conversation.ensureSnapshot("chief", task.threadId);
  live.activeTurnId = "child";
  const worker = () => launched()?.worker;
  expect(worker()).toEqual({ parentAgentId: "chief", parentThreadId: side.threadId, step: 0, total: 0 });
  live.messages.push({
    id: "plan",
    author: "assistant",
    source: "assistant",
    turnId: "child",
    createdAt: task.createdAt,
    text: "Plan",
    status: "completed",
    plan: {
      explanation: null,
      steps: [
        { id: "a", text: "Read", status: "completed" },
        { id: "b", text: "Test", status: "inProgress" },
      ],
    },
  });
  expect(worker()).toMatchObject({ step: 2, total: 2 });
  live.activeTurnId = null;
  expect(worker()).toBeNull();
  // The link to the chat that started the worker stays after the turn.
  expect(launched()?.parent).toEqual(task.parent);
  live.activeTurnId = "later-user-turn";
  expect(worker()).toBeNull();
});
