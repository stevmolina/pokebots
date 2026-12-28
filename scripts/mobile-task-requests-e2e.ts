// Drive the phone's real task loader with and without a summary, without a device or a provider.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  AGENT_TASKS_SUMMARY_CAPABILITY,
  AGENT_TASKS_SUMMARY_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-tasks-summary-v1";
import { AGENT_TASKS_ROUTES } from "@pokebots/contracts/team-protocol/agent-tasks-v1";
import { AGENT_THREAD_BRANCHES_ROUTES } from "@pokebots/contracts/team-protocol/agent-thread-branches-v1";
import { AGENT_THREAD_PENDING_RUNTIME_ROUTES } from "@pokebots/contracts/team-protocol/agent-thread-pending-runtime-v1";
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
    actions: { loadAgentTasks(agent: string, server: string): Promise<{ tasks: { id: string }[] }> };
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
    const supported = TEAM_CURRENT_CAPABILITIES.filter((v) => bundled || v !== AGENT_TASKS_SUMMARY_CAPABILITY);
    const { actions } = createHostRequestActions({
      queryScope: ["api", "user", 1],
      queryClient: { getQueryData: () => undefined },
      request,
      teamApi: () => request,
      capabilities: new Map([["srv", supported]]),
    });
    const result = await actions.loadAgentTasks(agentId, "srv");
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
mkdirSync(out, { recursive: true });
writeFileSync(resolve(out, "report.json"), JSON.stringify(results, null, 2));
