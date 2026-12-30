// Drive the phone's real task loader with and without a summary, without a device or a provider.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import type { AgentTask, AgentTasksSnapshot } from "@pokebots/contracts/ipc";
import {
  AGENT_TASKS_SUMMARIES_CAPABILITY,
  AGENT_TASKS_SUMMARIES_ROUTES,
  type AgentTasksSummaries,
} from "@pokebots/contracts/team-protocol/agent-tasks-summaries-v1";
import {
  AGENT_TASKS_SUMMARY_CAPABILITY,
  AGENT_TASKS_SUMMARY_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-tasks-summary-v1";
import { AGENT_TASKS_ROUTES } from "@pokebots/contracts/team-protocol/agent-tasks-v1";
import { AGENT_THREAD_BRANCHES_ROUTES } from "@pokebots/contracts/team-protocol/agent-thread-branches-v1";
import { AGENT_THREAD_PENDING_RUNTIME_ROUTES } from "@pokebots/contracts/team-protocol/agent-thread-pending-runtime-v1";
import { AGENT_THREAD_READS_ROUTES } from "@pokebots/contracts/team-protocol/agent-thread-reads-v1";
import { TEAM_CURRENT_CAPABILITIES } from "@pokebots/contracts/team-protocol/current";
import { createRemoteCommandMailbox } from "@pokebots/team-client/remote-peer";
import type { TeamApiRequest } from "@pokebots/team-client/team-api-requests";
import { plugin } from "bun";
import { createChatQueryClient } from "../apps/mobile/scripts/chat-query-client";
import { queryKeys } from "../apps/mobile/src/features/workspace/model/query-keys";
import { sessionMarks } from "../apps/mobile/src/features/workspace/model/session-freshness";
import { readTaskList, readTaskPage } from "../apps/mobile/src/features/workspace/model/session-requests";
import { addStartedTask, applyTaskEvent } from "../apps/mobile/src/features/workspace/model/task-cache";

const require = createRequire(import.meta.url);
const src = resolve(import.meta.dirname, "../apps/mobile/src");
const out = resolve(import.meta.dirname, "../.openbot-build/mobile-task-requests");
plugin({
  name: "mobile-task-boundaries",
  setup(build) {
    build.module("expo-crypto", () => ({ loader: "object", exports: { randomUUID: crypto.randomUUID } }));
    build.onResolve({ filter: /^@\// }, ({ path }) => ({ path: require.resolve(resolve(src, path.slice(2))) }));
    build.onLoad({ filter: /agent-avatar-cache\.ts$/ }, () => ({
      loader: "object",
      exports: { saveAgentAvatar() {}, savedAgentAvatar() {} },
    }));
    build.onLoad({ filter: /shared[/\\]lib[/\\]text\.ts$/ }, () => ({
      loader: "object",
      exports: { currentText: () => ({ t: (key: string) => key }) },
    }));
  },
});
interface PhoneTaskHost {
  queryScope: [string, string, number];
  queryClient: { getQueryData: () => undefined };
  request: TeamApiRequest;
  teamApi: () => TeamApiRequest;
  capabilities: ReadonlyMap<string, readonly string[]>;
  administers: () => boolean;
}
const {
  createHostRequestActions,
}: {
  createHostRequestActions(input: PhoneTaskHost): {
    actions: {
      loadAgentTasks(agent: string, server: string): Promise<{ tasks: { id: string }[] }>;
      loadAgentThreadReads(agent: string, server: string): Promise<{ taskId: string; unreadCount: number }[]>;
      markAgentThreadRead(
        input: { agentId: string; taskId: string; throughMessageId: string },
        server: string,
      ): Promise<unknown>;
    };
  };
} = await import(pathToFileURL(resolve(src, "features/workspace/context/host-request-actions.ts")).href);
const agentId = "agent1";
const task = {
  id: "task1",
  agentId,
  threadId: "thread1",
  origin: "user",
  title: "test",
  state: "idle",
  outcome: null,
  hold: null,
  activeTurnId: null,
  progress: null,
  error: null,
  queuedMessages: [],
  createdAt: "2026-01-01",
  updatedAt: "2026-01-01",
  closedAt: null,
};
const results = [];
for (const bundled of [true, false]) {
  for (const tasks of [[], [task]]) {
    const snapshot = { agentId, tasks, limit: 5 };
    const summary = {
      snapshot,
      branches: [],
      requests: [],
      runtimes: [],
      queues: [],
      workers: [],
      lineage: [],
      reads: [],
    };
    const calls: string[] = [];
    const request: TeamApiRequest = async (method, path, decode) => {
      assert.equal(method, "POST");
      calls.push(path);
      if (path === AGENT_TASKS_SUMMARY_ROUTES.summary) return decode(summary);
      if (path === AGENT_TASKS_ROUTES.list) return decode(snapshot);
      if (path === AGENT_THREAD_BRANCHES_ROUTES.list) return decode({ branches: [] });
      return decode({ agentId, threads: [] });
    };
    const supported = TEAM_CURRENT_CAPABILITIES.filter(
      (v) => v !== AGENT_TASKS_SUMMARIES_CAPABILITY && (bundled || v !== AGENT_TASKS_SUMMARY_CAPABILITY),
    );
    const { actions } = createHostRequestActions({
      queryScope: ["api", "user", 1],
      queryClient: { getQueryData: () => undefined },
      request,
      teamApi: () => request,
      capabilities: new Map([["srv", supported]]),
      administers: () => true,
    });
    const [result, reads] = await Promise.all([
      actions.loadAgentTasks(agentId, "srv"),
      bundled ? actions.loadAgentThreadReads(agentId, "srv") : [],
    ]);
    // The marks come with the summary, so the phone sends no request for them.
    assert.deepEqual(reads, []);
    assert.ok(!calls.includes(AGENT_THREAD_READS_ROUTES.list));
    assert.deepEqual(
      result.tasks.map((t) => t.id),
      tasks.map((t) => t.id),
    );
    assert.equal(calls[0], bundled ? AGENT_TASKS_SUMMARY_ROUTES.summary : AGENT_TASKS_ROUTES.list);
    assert.equal(calls.length, !tasks.length ? 1 : bundled ? 2 : 5);
    if (tasks.length) assert.ok(calls.includes(AGENT_THREAD_PENDING_RUNTIME_ROUTES.list));
    results.push({ bundled, tasks: tasks.length, calls });
  }
}

// A host with `agent-tasks-summaries-v1`: each request waits until the test answers it.
const sent: { path: string; body: Parameters<TeamApiRequest>[3]; answer: (value: unknown) => void }[] = [];
let changedRequest: () => void = () => {};
const request: TeamApiRequest = (_method, path, decode, body) =>
  new Promise((done, fail) => {
    const answer = (value: unknown) => {
      try {
        done(decode(value));
      } catch (error) {
        fail(error);
      }
    };
    sent.push({ path, body, answer });
    changedRequest();
  });
/** The request number `index`, when it is out. */
async function sentRequest(index: number) {
  while (sent.length <= index)
    await new Promise<void>((resolveRequest) => {
      changedRequest = resolveRequest;
    });
  const call = sent[index];
  assert.ok(call);
  return call;
}
const { actions: phone } = createHostRequestActions({
  queryScope: ["api", "user", 1],
  queryClient: { getQueryData: () => undefined },
  request,
  teamApi: () => request,
  capabilities: new Map([["srv", TEAM_CURRENT_CAPABILITIES]]),
  administers: () => true,
});
const summaryOf = (agent: string, title: string, unreadCount: number) => ({
  snapshot: { agentId: agent, tasks: [{ ...task, agentId: agent, title }], limit: 4 },
  branches: [],
  requests: [],
  runtimes: [],
  queues: [],
  workers: [],
  lineage: [],
  reads: [{ taskId: task.id, unreadCount, firstUnreadMessageId: null, throughMessageId: null }],
});
const page = (agents: [agent: string, title: string, unread: number][], rest: Partial<AgentTasksSummaries> = {}) => ({
  agents: agents.map(([agent, title, unread]) => ({ agentId: agent, ...summaryOf(agent, title, unread) })),
  omitted: [],
  ...rest,
});
const load = (agent: string) => phone.loadAgentTasks(agent, "srv");
const marks = async (agent: string) => (await phone.loadAgentThreadReads(agent, "srv"))[0]?.unreadCount;
const titles = (list: { tasks: object[] }) => list.tasks.map((entry) => ("title" in entry ? entry.title : null));
const { list: pagePath } = AGENT_TASKS_SUMMARIES_ROUTES;

// Three lists and their marks in one tick: one page.
const first = ["a", "b", "c"].map((agent) => Promise.all([load(agent), marks(agent)]));
const pageOne = await sentRequest(0);
assert.deepEqual([pageOne.path, pageOne.body], [pagePath, { agentIds: ["a", "b", "c"] }]);
// "a" changes while the page is out, so the next page reads it again, before the agents that still wait.
const again = load("a");
pageOne.answer(page([["a", "old", 1]], { nextCursor: "a" }));
assert.deepEqual((await first[0])?.[1], 1);
const pageTwo = await sentRequest(1);
assert.deepEqual([pageTwo.path, pageTwo.body], [pagePath, { agentIds: ["a", "b", "c"] }]);
pageTwo.answer(page([["a", "new", 2]], { nextCursor: "a" }));
assert.deepEqual(titles(await again), ["new"], "a call never gets the answer of a read that was already out");
const pageThree = await sentRequest(2);
assert.deepEqual(pageThree.body, { agentIds: ["a", "b", "c"], cursor: "a" });
// "c" does not fit in a frame, so the phone reads it on the released routes.
pageThree.answer(page([["b", "b", 0]], { omitted: ["c"] }));
assert.deepEqual((await first[1])?.[1], 0);
const alone = await sentRequest(3);
assert.deepEqual([alone.path, alone.body], [AGENT_TASKS_SUMMARY_ROUTES.summary, { agentId: "c" }]);
alone.answer(summaryOf("c", "c", 4));
const pending = await sentRequest(4);
assert.equal(pending.path, AGENT_THREAD_PENDING_RUNTIME_ROUTES.list);
pending.answer({ agentId: "c", threads: [] });
assert.deepEqual((await first[2])?.[1], 4);

// An agent that the member cannot see is not in the page: its list fails, and the others arrive.
const gone = load("gone").then(
  () => "loaded",
  () => "refused",
);
const seen = load("a");
(await sentRequest(5)).answer(page([["a", "a", 0]]));
assert.equal(await gone, "refused");
assert.deepEqual(titles(await seen), ["a"]);

// The person reads a thread while its list is out: the older marks of that answer are not used.
const late = Promise.all([load("a"), marks("a")]);
const listed = await sentRequest(6);
const marked = phone.markAgentThreadRead({ agentId: "a", taskId: task.id, throughMessageId: "m" }, "srv");
(await sentRequest(7)).answer({ taskId: task.id, unreadCount: 0, firstUnreadMessageId: null, throughMessageId: "m" });
await marked;
listed.answer(page([["a", "a", 9]]));
const fresh = await sentRequest(8);
assert.deepEqual([fresh.path, fresh.body], [AGENT_THREAD_READS_ROUTES.list, { agentId: "a" }]);
fresh.answer({ reads: [{ taskId: task.id, unreadCount: 0, firstUnreadMessageId: null, throughMessageId: "m" }] });
assert.equal((await late)[1], 0);

// A page that fails ends its reads. The next read starts again.
const failed = load("a").then(
  () => "loaded",
  () => "failed",
);
(await sentRequest(9)).answer({ agents: "damaged" });
assert.equal(await failed, "failed");
const retried = load("a");
(await sentRequest(10)).answer(page([["a", "retried", 0]]));
assert.deepEqual(titles(await retried), ["retried"]);
assert.equal(sent.length, 11);

// Hold the host's read marks while the phone opens a side thread. The chat can use
// history that has arrived unless a saved mark says to open at the first unread message.
const scope = ["api", "user", 1] as const;
const workspace = { ...phone, servers: [{ id: "srv", state: "online" }], canReadThreads: () => true };
plugin({
  name: "mobile-thread-account",
  setup(build) {
    build.onLoad({ filter: /mobile-session-context\.tsx$/ }, () => ({
      loader: "object",
      exports: { useQueryScope: () => scope },
    }));
    build.onLoad({ filter: /mobile-workspace-context\.tsx$/ }, () => ({
      loader: "object",
      exports: {
        useMobileWorkspaceReader: () => () => workspace,
        useMobileWorkspaceSelector: (select: (value: typeof workspace) => boolean) => select(workspace),
      },
    }));
  },
});
type Opening = { firstUnread: string | null | undefined; keptUnread: boolean };
const {
  useThreadOpeningUnread,
}: {
  useThreadOpeningUnread(server: string, agent: string, thread: string): Opening;
} = await import(pathToFileURL(resolve(src, "features/chat/components/use-agent-thread-reads.ts")).href);
const { client, visit } = createChatQueryClient();
const key = queryKeys.agentThreadReads(scope, "srv", "a");
const openings: Opening[] = [];
function OpenThread() {
  openings.push(useThreadOpeningUnread("srv", "a", task.id));
  return null;
}
const loading = client.fetchQuery({ queryKey: key, queryFn: () => phone.loadAgentThreadReads("a", "srv") });
const delayed = await sentRequest(11);
assert.equal(delayed.path, AGENT_THREAD_READS_ROUTES.list);
visit(OpenThread);
const unread = { taskId: task.id, unreadCount: 1, firstUnreadMessageId: "new", throughMessageId: "old" };
client.setQueryData(key, [unread]);
visit(OpenThread);
client.setQueryData(key, [{ ...unread, unreadCount: 0, firstUnreadMessageId: null }]);
visit(OpenThread);
delayed.answer({ reads: [unread] });
assert.deepEqual(await loading, [unread]);
client.clear();
assert.deepEqual(openings, [
  { firstUnread: undefined, keptUnread: false },
  { firstUnread: undefined, keptUnread: true },
  { firstUnread: undefined, keptUnread: false },
]);

// Leave the old history request unanswered while the app goes into the background.
// A kept peer checks its path and goes back online without reloading the workspace.
const sentIds: string[] = [];
const mailbox = createRemoteCommandMailbox(({ id }) => sentIds.push(id));
const post = (id: string, path: string) => mailbox.send({ id, type: "request", method: "POST", path, body: {} });
const active = createChatQueryClient();
const interrupted = Promise.withResolvers<void>();
const freshHistory = Promise.withResolvers<void>();
let attempts = 0;
const options = {
  queryKey: queryKeys.agentTaskConversation(scope, "srv", task.id),
  retry: false,
  queryFn: async () => {
    const id = `history-${++attempts}`;
    const result = post(id, AGENT_TASKS_ROUTES.read);
    const answer = await result;
    if (!answer.ok) throw new Error(answer.error);
    return answer.body;
  },
};
const observer = active.observe(options);
const stop = observer.subscribe((state) => {
  if (state.isError) interrupted.resolve();
  if (state.isSuccess) freshHistory.resolve();
});
const otherReads = [
  AGENT_TASKS_ROUTES.list,
  AGENT_TASKS_SUMMARY_ROUTES.summary,
  AGENT_TASKS_SUMMARIES_ROUTES.list,
  AGENT_THREAD_PENDING_RUNTIME_ROUTES.list,
  AGENT_THREAD_READS_ROUTES.list,
].map((path) => post(path, path));
const send = post("message", AGENT_TASKS_ROUTES.send);
const mark = post("mark", AGENT_THREAD_READS_ROUTES.mark);
mailbox.cancelReads();
assert.deepEqual(
  mailbox.outstanding().map(({ id }) => id),
  ["message", "mark"],
);
await interrupted.promise;
for (const result of await Promise.all(otherReads)) assert.equal(result.ok, false);
observer.setOptions({ ...options, enabled: false });
observer.setOptions({ ...options, enabled: true });
assert.equal(attempts, 2);
mailbox.receive({ commandId: "history-1", ok: true, body: "stale" });
mailbox.receive({ commandId: "history-2", ok: true, body: "fresh" });
mailbox.receive({ commandId: "message", ok: true });
mailbox.receive({ commandId: "mark", ok: true });
assert.equal((await send).ok && (await mark).ok, true);
await freshHistory.promise;
assert.equal(observer.getCurrentResult().data, "fresh");
assert.equal(sentIds.filter((id) => id === "message").length, 1);
stop();
active.client.clear();
mailbox.dispose();

// A read from before a host event must not undo the start or end of a turn.
const idle: AgentTask = { ...task, origin: "user", state: "idle" };
const running: AgentTask = { ...idle, state: "running", activeTurnId: "turn", updatedAt: "2026-01-02" };
const taskListKey = queryKeys.agentTasks(scope, "srv", agentId);
const transitions = [];
for (const [earlier, latest] of [
  [idle, running],
  [running, { ...idle, updatedAt: "2026-01-03" }],
] as const) {
  const delayedList = Promise.withResolvers<AgentTasksSnapshot>();
  const pending = active.client
    .fetchQuery({ queryKey: taskListKey, queryFn: () => delayedList.promise })
    .catch(() => undefined);
  applyTaskEvent(active.client, scope, "srv", {
    type: "agent-tasks-changed",
    snapshot: { agentId, tasks: [latest], limit: 5 },
  });
  delayedList.resolve({ agentId, tasks: [earlier], limit: 5 });
  await pending;
  const state = active.client.getQueryData<AgentTasksSnapshot>(taskListKey)?.tasks[0]?.state;
  assert.equal(state, latest.state);
  transitions.push(state);
}
const heldPage = { agentId, revision: 1, messages: [], threadId: null, activeTurnId: null };
const stalePage = Promise.withResolvers<typeof heldPage>();
const latePage = readTaskPage(active.client, scope, "srv", agentId, task.id, () => stalePage.promise);
const pageKey = queryKeys.agentTaskConversation(scope, "srv", task.id);
active.client.setQueryData(pageKey, heldPage);
await assert.rejects(
  readTaskList(active.client, scope, "srv", agentId, async () => {
    throw Object.assign(new Error("denied"), { status: 403 });
  }),
  /denied/,
);
assert.equal(active.client.getQueryData(pageKey), undefined);
assert.equal(active.client.getQueryData(taskListKey), undefined);
stalePage.resolve(heldPage);
await assert.rejects(latePage, /Expired task page/);
active.client.clear();

// --- Bug 2: False "gone" marks, permanent "gone" trap, and dead retry ---
const flushMicrotasks = () => new Promise<void>((done) => queueMicrotask(done));
sessionMarks.forgetServer("srv");
const bug2Agent = "agent-bug2";
const bug2ListKey = queryKeys.agentTasks(scope, "srv", bug2Agent);
const oldTask: AgentTask = { ...idle, id: "task-old", agentId: bug2Agent, threadId: "thread-old" };
const startedTask: AgentTask = {
  ...running,
  id: "task-started",
  agentId: bug2Agent,
  threadId: "thread-started",
};
const startedPageKey = queryKeys.agentTaskConversation(scope, "srv", startedTask.id);
const startedPage = {
  agentId: bug2Agent,
  threadId: startedTask.threadId,
  activeTurnId: startedTask.activeTurnId,
  revision: 2,
  messages: [],
  pageInfo: { hasOlder: false, olderCursor: null },
  references: {},
};

// 1a. Out-of-order agent-tasks-changed right after addStartedTask does NOT mark the new task gone.
active.client.setQueryData(bug2ListKey, { agentId: bug2Agent, tasks: [oldTask], limit: 5 });
addStartedTask(active.client, scope, "srv", startedTask);
assert.equal(sessionMarks.isStarted("srv", startedTask.id), true);
active.client.setQueryData(startedPageKey, startedPage);
applyTaskEvent(active.client, scope, "srv", {
  type: "agent-tasks-changed",
  snapshot: { agentId: bug2Agent, tasks: [oldTask], limit: 5 },
});
await flushMicrotasks();
assert.equal(sessionMarks.page("srv", startedTask.id), undefined);
assert.deepEqual(active.client.getQueryData(startedPageKey), startedPage);
assert.deepEqual(
  await readTaskPage(active.client, scope, "srv", bug2Agent, startedTask.id, async () => startedPage),
  startedPage,
);
assert.equal(sessionMarks.page("srv", startedTask.id), "current");

// Once the host list includes startedTask, its started shield clears and a later real removal marks it gone.
applyTaskEvent(active.client, scope, "srv", {
  type: "agent-tasks-changed",
  snapshot: { agentId: bug2Agent, tasks: [startedTask, oldTask], limit: 5 },
});
assert.equal(sessionMarks.isStarted("srv", startedTask.id), false);
applyTaskEvent(active.client, scope, "srv", {
  type: "agent-tasks-changed",
  snapshot: { agentId: bug2Agent, tasks: [oldTask], limit: 5 },
});
await flushMicrotasks();
assert.equal(sessionMarks.page("srv", startedTask.id), "gone");
assert.equal(active.client.getQueryData(startedPageKey), undefined);

// 1b. A task pushed past INPUT_LIMITS.agentTasks (50) is NOT marked gone by the list cap.
const cappedTasks: AgentTask[] = Array.from({ length: INPUT_LIMITS.agentTasks }, (_, index) => ({
  ...oldTask,
  id: `cap-${index}`,
  threadId: `thread-cap-${index}`,
}));
const overflowTask: AgentTask = { ...oldTask, id: "cap-overflow", threadId: "thread-cap-overflow" };
const droppedCapKey = queryKeys.agentTaskConversation(scope, "srv", "cap-49");
active.client.setQueryData(bug2ListKey, { agentId: bug2Agent, tasks: cappedTasks, limit: 5 });
active.client.setQueryData(droppedCapKey, { ...startedPage, threadId: "thread-cap-49" });
applyTaskEvent(active.client, scope, "srv", {
  type: "agent-tasks-changed",
  snapshot: { agentId: bug2Agent, tasks: [overflowTask, ...cappedTasks.slice(0, -1)], limit: 5 },
});
await flushMicrotasks();
assert.equal(sessionMarks.page("srv", "cap-49"), undefined);
assert.ok(active.client.getQueryData(droppedCapKey));

// 2a. A soft "gone" mark clears when the task reappears in a confirmed host list (no reconnect needed).
applyTaskEvent(active.client, scope, "srv", {
  type: "agent-tasks-changed",
  snapshot: { agentId: bug2Agent, tasks: [startedTask, oldTask], limit: 5 },
});
assert.equal(sessionMarks.page("srv", startedTask.id), undefined);
assert.deepEqual(
  await readTaskPage(active.client, scope, "srv", bug2Agent, startedTask.id, async () => startedPage),
  startedPage,
);

// Even if the task was already in before.tasks when marked gone, the next confirmed host list clears it.
sessionMarks.mark("srv", startedTask.id, "gone");
applyTaskEvent(active.client, scope, "srv", {
  type: "agent-tasks-changed",
  snapshot: { agentId: bug2Agent, tasks: [startedTask, oldTask], limit: 5 },
});
assert.equal(sessionMarks.page("srv", startedTask.id), undefined);

// 2b. A live agent-task-conversation event clears soft "gone" and marks the page "current".
sessionMarks.mark("srv", startedTask.id, "gone");
active.client.removeQueries({ queryKey: startedPageKey, exact: true });
applyTaskEvent(active.client, scope, "srv", {
  type: "agent-task-conversation",
  taskId: startedTask.id,
  snapshot: startedPage,
});
assert.equal(sessionMarks.page("srv", startedTask.id), "current");
assert.deepEqual(active.client.getQueryData(startedPageKey), startedPage);

// 2c. An explicit 404/403 page refusal is NOT cleared by background list ticks or late conversation events.
await assert.rejects(
  readTaskPage(active.client, scope, "srv", bug2Agent, startedTask.id, async () => {
    throw Object.assign(new Error("missing"), { status: 404 });
  }),
  /missing/,
);
await flushMicrotasks();
assert.equal(sessionMarks.page("srv", startedTask.id), "gone");
assert.equal(active.client.getQueryData(startedPageKey), undefined);
applyTaskEvent(active.client, scope, "srv", {
  type: "agent-tasks-changed",
  snapshot: { agentId: bug2Agent, tasks: [startedTask, oldTask], limit: 5 },
});
assert.equal(sessionMarks.page("srv", startedTask.id), "gone");
applyTaskEvent(active.client, scope, "srv", {
  type: "agent-task-conversation",
  taskId: startedTask.id,
  snapshot: startedPage,
});
assert.equal(sessionMarks.page("srv", startedTask.id), "gone");
assert.equal(active.client.getQueryData(startedPageKey), undefined);

// Unconfirmed saved copy must not resurrect a gone page either.
sessionMarks.mark("srv", startedTask.id, "saved");
assert.equal(sessionMarks.page("srv", startedTask.id), "gone");

// A normal readTaskPage while refused fails locally without contacting the server.
let readCalls = 0;
await assert.rejects(
  readTaskPage(active.client, scope, "srv", bug2Agent, startedTask.id, async () => {
    readCalls += 1;
    return startedPage;
  }),
  /no longer on the server/,
);
assert.equal(readCalls, 0);

// 3a. Explicit retry clears local gone so the server is actually queried; a real 404 marks it gone again.
sessionMarks.retryTask("srv", startedTask.id);
await assert.rejects(
  readTaskPage(active.client, scope, "srv", bug2Agent, startedTask.id, async () => {
    readCalls += 1;
    throw Object.assign(new Error("still missing"), { status: 404 });
  }),
  /still missing/,
);
assert.equal(readCalls, 1);
assert.equal(sessionMarks.page("srv", startedTask.id), "gone");

// When the server serves the page again, explicit retry loads it and marks it "current".
sessionMarks.retryTask("srv", startedTask.id);
const retriedPage = await readTaskPage(active.client, scope, "srv", bug2Agent, startedTask.id, async () => {
  readCalls += 1;
  return startedPage;
});
assert.equal(readCalls, 2);
assert.deepEqual(retriedPage, startedPage);
assert.equal(sessionMarks.page("srv", startedTask.id), "current");

// 3b. Revoked agent list blocks live events; reconnect (unconfirmServer) allows a fresh list to restore.
sessionMarks.loseList("srv", bug2Agent, [startedTask.id]);
active.client.removeQueries({ queryKey: startedPageKey, exact: true });
applyTaskEvent(active.client, scope, "srv", {
  type: "agent-tasks-changed",
  snapshot: { agentId: bug2Agent, tasks: [startedTask, oldTask], limit: 5 },
});
applyTaskEvent(active.client, scope, "srv", {
  type: "agent-task-conversation",
  taskId: startedTask.id,
  snapshot: startedPage,
});
assert.equal(sessionMarks.isListGone("srv", bug2Agent), true);
assert.equal(sessionMarks.page("srv", startedTask.id), "gone");
assert.equal(active.client.getQueryData(startedPageKey), undefined);

// Reconnect lets a confirmed host list clear the prior refusal.
sessionMarks.unconfirmServer("srv");
applyTaskEvent(active.client, scope, "srv", {
  type: "agent-tasks-changed",
  snapshot: { agentId: bug2Agent, tasks: [startedTask, oldTask], limit: 5 },
});
assert.equal(sessionMarks.isListGone("srv", bug2Agent), false);
assert.equal(sessionMarks.page("srv", startedTask.id), undefined);

// Explicit list retry clears a revoked list and task mark so the server is re-queried.
sessionMarks.loseList("srv", bug2Agent, [startedTask.id]);
sessionMarks.recheckList("srv", bug2Agent);
sessionMarks.retryTask("srv", startedTask.id);
assert.equal(sessionMarks.isListGone("srv", bug2Agent), false);
assert.equal(sessionMarks.page("srv", startedTask.id), undefined);
const restoredList = await readTaskList(active.client, scope, "srv", bug2Agent, async () => ({
  agentId: bug2Agent,
  tasks: [startedTask, oldTask],
  limit: 5,
}));
assert.deepEqual(
  restoredList.tasks.map((entry) => entry.id),
  [startedTask.id, oldTask.id],
);

sessionMarks.forgetServer("srv");
active.client.clear();

mkdirSync(out, { recursive: true });
writeFileSync(
  resolve(out, "report.json"),
  JSON.stringify(
    [
      ...results,
      {
        revokedPageRemoved: true,
        paged: true,
        transitions,
        openings,
        sentIds,
        calls: sent.map(({ path, body }) => ({ path, body })),
      },
    ],
    null,
    2,
  ),
);
