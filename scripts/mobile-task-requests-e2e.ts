// Drive the phone's real task loader with and without a summary, without a device or a provider.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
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
import type { TeamApiRequest } from "@pokebots/team-client/team-api-requests";
import { plugin } from "bun";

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

mkdirSync(out, { recursive: true });
writeFileSync(
  resolve(out, "report.json"),
  JSON.stringify([...results, { paged: true, calls: sent.map(({ path, body }) => ({ path, body })) }], null, 2),
);
