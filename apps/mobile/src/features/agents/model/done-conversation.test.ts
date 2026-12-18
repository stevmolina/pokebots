import type { AgentTask, AgentTasksSnapshot, ConversationMessage, ConversationSnapshot } from "@pokebots/contracts/ipc";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { type QueryScope, queryKeys } from "../../workspace/model/query-keys";
import { applyTaskEvent, refreshTaskLists } from "../../workspace/model/task-cache";
import { inDone, threadStatusIndex } from "../../workspace/model/thread-status";
import { refreshThreadWork, threadWorking } from "../../workspace/model/thread-work";
import { latestDoneConversation, latestDoneReply } from "./done-conversation";
import { liveThreadState } from "./live-threads";

const at = (minute: number) => `2026-12-09T15:${String(minute).padStart(2, "0")}:00.000Z`;
const reply = (minute: number, patch: Partial<ConversationMessage> = {}): ConversationMessage => ({
  id: `message-${minute}`,
  author: "assistant",
  status: "completed",
  text: `Reply ${minute}`,
  createdAt: at(minute),
  ...patch,
});
const snapshot = (...messages: ConversationMessage[]): ConversationSnapshot => ({
  agentId: "bot",
  threadId: "conversation",
  activeTurnId: null,
  revision: 1,
  messages,
});
const task = (id: string, state: AgentTask["state"] = "idle"): AgentTask => ({
  id,
  agentId: "bot",
  threadId: `conversation-${id}`,
  origin: "user",
  title: `Thread ${id}`,
  state,
  outcome: null,
  hold: null,
  activeTurnId: null,
  progress: null,
  error: null,
  queuedMessages: [],
  createdAt: at(0),
  updatedAt: at(59),
  closedAt: state === "closed" ? at(59) : null,
});

describe("the latest Done conversation", () => {
  it("keeps a completed parent out of Done until its worker finishes", () => {
    const parent: AgentTask = {
      ...task("parent"),
      outcome: "completed",
      awaitedReplies: [{ messageId: "job", recipientAgentId: "bot", status: "running" }],
    };
    expect(latestDoneConversation(null, [{ task: parent, reply: reply(3) }])).toBeNull();
    expect(liveThreadState(parent, undefined, 1)?.kind).toBe("awaiting");
    expect(latestDoneConversation(null, [{ task: { ...parent, awaitedReplies: [] }, reply: reply(3) }])?.taskId).toBe(
      "parent",
    );
  });
  it("uses the time of the reply and switches back when the main chat has a newer reply", () => {
    const threads = [
      { task: task("older"), reply: latestDoneReply(snapshot(reply(2))) },
      { task: task("latest"), reply: latestDoneReply(snapshot(reply(8))) },
    ];
    expect(latestDoneConversation(reply(5), threads)).toEqual({
      taskId: "latest",
      title: "Thread latest",
      reply: { text: "Reply 8", createdAt: at(8) },
    });
    expect(latestDoneConversation(reply(9), threads)).toBeNull();
    expect(latestDoneConversation(reply(8), threads)).toBeNull();
  });

  it("skips archived and empty threads even if their task metadata is newer", () => {
    expect(
      latestDoneConversation(reply(5), [
        { task: task("archived", "closed"), reply: reply(9) },
        { task: task("empty"), reply: latestDoneReply(snapshot()) },
        { task: task("loading"), reply: undefined },
        { task: task("open"), reply: reply(3) },
      ]),
    ).toBeNull();
  });

  it("ignores prompts, commentary, blank replies, and text still streaming", () => {
    expect(
      latestDoneReply(
        snapshot(
          reply(4),
          reply(5, { author: "user" }),
          reply(6, { itemType: "commentary" }),
          reply(7, { text: " " }),
          reply(8, { status: "streaming" }),
        ),
      ),
    ).toEqual({ text: "Reply 4", createdAt: at(4) });
  });
});

describe("Done on joined servers", () => {
  it("keeps other unread threads and servers, and restores a reopened read thread", () => {
    const status = threadStatusIndex({
      a: {
        updatedAt: null,
        threads: [
          { agentId: "bot", threadId: "one", settledAt: 5, settledBy: "user" },
          { agentId: "bot", threadId: "two", reopenedAt: 6 },
        ],
      },
    });
    expect(inDone(status("a", "bot", "one"), true)).toBe(false);
    expect(inDone(status("a", "bot", "two"), false)).toBe(true);
    expect(inDone(status("a", "bot", "main"), true)).toBe(true);
    expect(inDone(status("b", "bot", "one"), true)).toBe(true);
    expect(inDone(status("a", "other", "one"), true)).toBe(true);
    expect(inDone(threadStatusIndex({ a: { updatedAt: null, threads: [] } })("a", "bot", "one"), true)).toBe(true);
  });
  it("keeps work and waits, without inventing unread marks or reviving archived tasks", () => {
    expect(liveThreadState(task("a"), undefined, 1, "settled")).toBeNull();
    expect(liveThreadState(task("a", "running"), undefined, 1, "settled")?.kind).toBe("working");
    expect(liveThreadState(task("a", "queued"), undefined, 1, "settled")?.kind).toBe("queued");
    expect(liveThreadState(task("a"), "approval", 1, "settled")?.kind).toBe("waiting");
    expect(liveThreadState(task("a"), undefined, 0, "reopened")?.kind).toBe("reopened");
    expect(liveThreadState(task("a", "closed"), undefined, 1, "reopened")).toBeNull();
  });
});

it("refreshes active lists and stale read marks after a missed archive on one server", async () => {
  const client = new QueryClient();
  const scope: QueryScope = ["test", "member", 1];
  const key = queryKeys.agentTasks(scope, "a", "bot");
  const reads = queryKeys.agentThreadReads(scope, "a", "bot");
  const other = queryKeys.agentTasks(scope, "b", "bot");
  for (const k of [key, other]) client.setQueryData(k, [task("one")]);
  client.setQueryData(reads, [{ taskId: "one", unreadCount: 1 }]);
  const observer = new QueryObserver(client, {
    queryKey: key,
    staleTime: 30000,
    queryFn: async () => [task("one", "closed")],
  });
  const stop = observer.subscribe(() => {});
  try {
    expect(observer.getCurrentResult().isFetching).toBe(false);
    refreshTaskLists(client, scope, "a");
    await expect.poll(() => client.getQueryData(key)).toEqual([task("one", "closed")]);
    expect(client.getQueryState(reads)?.isInvalidated).toBe(true);
    expect(client.getQueryState(other)?.isInvalidated).toBe(false);
  } finally {
    stop();
    client.clear();
  }
});

it("retains the worker through a progress event and clears it on the final request list", async () => {
  const client = new QueryClient();
  const scope: QueryScope = ["test", "member", 1];
  const key = queryKeys.agentTasks(scope, "one", "bot");
  const event = {
    type: "agent-tasks-changed" as const,
    snapshot: { agentId: "bot", limit: 3, tasks: [task("parent")] },
  };
  const working = () => client.getQueryData<AgentTasksSnapshot>(key)?.tasks.some(threadWorking);
  applyTaskEvent(client, scope, "one", event);
  refreshThreadWork(client, scope, "one", "bot", async () => ({
    agentId: "bot",
    threads: [{ taskId: "parent", requests: [{ messageId: "child", recipientAgentId: "bot", status: "queued" }] }],
  }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(working()).toBe(true);
  applyTaskEvent(client, scope, "one", event);
  expect(working()).toBe(true);
  refreshThreadWork(client, scope, "one", "bot", async () => ({ agentId: "bot", threads: [] }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(working()).toBe(false);
  client.clear();
});
