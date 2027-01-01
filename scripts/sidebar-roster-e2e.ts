// Run with bun --conditions=browser scripts/sidebar-roster-e2e.ts.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { groupSidebarChats } from "@pokebots/ui/features/sidebar/sidebar-chat-sections";
import type { SidebarThreadActivity } from "@pokebots/ui/features/sidebar/sidebar-thread-shelves";
import { createEffect, createRoot, createSignal, flush } from "solid-js";

// Load the renderer at runtime to keep its JSX imports out of the Node project.
const renderer = (file: string) =>
  pathToFileURL(resolve(import.meta.dirname, "../src/renderer/src/features/servers", file)).href;
const serverId = "personal";
const roster = Array.from({ length: 50 }, (_, index) => ({ id: `agent-${index}` }));
const reads = { "agent-0": { unreadCount: 3 } };
const now = Date.parse("2026-12-26T16:08:10Z");
const snapshots = Object.fromEntries(
  roster.slice(0, 2).map(({ id }, index) => {
    const threadId = `side-${index}`;
    const updatedAt = new Date(now - (index + 1) * 60_000).toISOString();
    const task = {
      id: threadId,
      agentId: id,
      threadId,
      outcome: "completed",
      state: "idle",
      updatedAt,
      queuedMessages: [],
    };
    return [id, { tasks: [task] }];
  }),
);

const [active, setActive] = createSignal(serverId);
const [sequence, setSequence] = createSignal(1);
const [account, setAccount] = createSignal("first");
const options = {
  servers: () => [{ id: serverId, kind: "remote", state: "online", connectionSequence: sequence() }],
  activeServerId: active,
  accountId: account,
  savedFrame: () => ({ agents: roster, hiddenAgents: [] }),
};
interface Machines {
  rememberWorkspace(id: string, agents: typeof roster): void;
  rememberReads(id: string, counts: typeof reads): void;
  reloadMissing(id: string): void;
  sidebarEntry(id: string): { agents: typeof roster; reads: typeof reads } | null;
}
const { createMachinesStore }: { createMachinesStore(input: typeof options): Machines } = await import(
  renderer("machines-store.ts")
);

const refreshed = Promise.resolve([...roster.slice(0, -1), { id: "replacement" }]);
let backgroundLoads = 0;
const agent = {
  onScopedEvent: () => () => {},
  listAgents: () => {
    backgroundLoads++;
    return refreshed;
  },
  listConversationReads: async () => reads,
  listHiddenAgents: async () => ({ agents: [] }),
  getSidebarLayout: async () => ({ revision: 1, sections: [], order: [], agentAssignments: {}, agentOrder: [] }),
};
Object.assign(globalThis, { window: { pokebots: { agent } } });
const { store, dispose } = createRoot((dispose) => {
  const store = createMachinesStore(options);
  createEffect(active, (id, previous) => {
    if (previous && previous !== id) store.reloadMissing(previous);
  });
  return { store, dispose };
});

const workspace = {
  isCurrent: () => true,
  getStatus: async () => ({}),
  listModels: async () => [],
  listAgents: async () => roster,
  listConversationReads: agent.listConversationReads,
  onModelsReady: () => {},
  onWorkspaceReady({ agents, reads: counts }: { agents: typeof roster; reads: typeof reads | null }) {
    // Match ServerScope. Both writes must precede the next Solid flush.
    store.rememberWorkspace(serverId, agents);
    if (counts) store.rememberReads(serverId, counts);
  },
};
const { loadServerWorkspaceReads }: { loadServerWorkspaceReads(input: typeof workspace): Promise<void> } = await import(
  renderer("server-workspace-load.ts")
);

type Threads = Map<string, { id: string; activity: SidebarThreadActivity }[]>;
const activityInput = { serverId, lists: { snapshots, unread: {} }, activity: null, unreadReplies: {} };
interface Source {
  serverId: string;
  agents: typeof roster;
  layout: null;
  sideThreads: Threads;
}
const {
  machineAgentActivity,
  mergeAllMachinesSidebar,
}: {
  machineAgentActivity(input: typeof activityInput & { agents: typeof roster }): Pick<Source, "sideThreads">;
  mergeAllMachinesSidebar(input: {
    sources: Source[];
    activeServerId: string;
    filter: null;
  }): Pick<Source, "agents" | "sideThreads">;
} = await import(renderer("all-machines-sidebar.ts"));

const steps: { step: string; agents: number; done?: string[]; backgroundLoads: number }[] = [];
function check(step: string) {
  flush();
  const entry = store.sidebarEntry(serverId);
  const agents = active() === serverId ? roster : (entry?.agents ?? []);
  const source = { serverId, agents, layout: null, ...machineAgentActivity({ ...activityInput, agents }) };
  const view = mergeAllMachinesSidebar({ sources: [source], activeServerId: active(), filter: null });
  const rows = [...view.sideThreads.values()].flat().map((thread) => ({
    ...thread,
    key: thread.id,
    preference: { serverDecides: true },
  }));
  const done = groupSidebarChats(rows, now).done.map((row) => row.key);
  steps.push({ step, agents: view.agents.length, done, backgroundLoads });
  assert.equal(view.agents.length, 50, step);
  assert.deepEqual(done, ["side-0", "side-1"], step);
  if (active() !== serverId) assert.equal(entry?.reads["agent-0"].unreadCount, 3, step);
}

try {
  flush();
  await loadServerWorkspaceReads(workspace);
  check("active");
  setActive("other");
  check("switch away");
  assert.equal(backgroundLoads, 0, "the current connection already has its agents");
  setSequence(2);
  check("reconnecting");
  assert.equal(backgroundLoads, 1, "a new connection must read its agents");
  await refreshed;
  check("reconnected");
  assert.equal(store.sidebarEntry(serverId)?.agents.at(-1)?.id, "replacement");
  setActive(serverId);
  check("switch back");
  setAccount("second");
  flush();
  assert.equal(store.sidebarEntry(serverId), null, "drop the previous account");
  await loadServerWorkspaceReads({ ...workspace, listAgents: async () => [] });
  setActive("other");
  flush();
  const empty = store.sidebarEntry(serverId);
  assert.ok(empty, "an empty roster is ready");
  steps.push({ step: "empty workspace", agents: empty.agents.length, backgroundLoads });
  assert.equal(empty.agents.length, 0);
  assert.equal(backgroundLoads, 1, "do not replace an empty roster");
} finally {
  dispose();
  const output = resolve(import.meta.dirname, "../.openbot-build/sidebar-roster-e2e");
  await mkdir(output, { recursive: true });
  await writeFile(resolve(output, "report.json"), JSON.stringify(steps, null, 2));
}
