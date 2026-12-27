// Two machines with the same agent id. Only one has settled chats.
import {
  type AgentTask,
  applyThreadSettlementPatch,
  type ScopedAgentEvent,
  SIDEBAR_UNASSIGNED_SECTION_ID,
  type SidebarLayoutSnapshot,
  type ThreadSettlementSnapshot,
} from "@pokebots/contracts/ipc";
import { DynamicIslandCoordinator } from "@pokebots/team-client/dynamic-island-coordinator";
import type { AgentProfile } from "@pokebots/ui/data";
import { Sidebar } from "@pokebots/ui/features/sidebar/Sidebar";
import type { SidebarAgentThreads } from "@pokebots/ui/features/sidebar/sidebar-types";
import { render } from "@solidjs/web";
import { createMemo, createSignal, untrack } from "solid-js";
import { sidebarTaskActivity } from "../src/renderer/src/features/agent-threads/sidebar-agent-threads";
import {
  machineAgentActivity,
  mergeAllMachinesSidebar,
} from "../src/renderer/src/features/servers/all-machines-sidebar";
import { createMachinesStore } from "../src/renderer/src/features/servers/machines-store";
import { createActiveThreadPreferences } from "../src/renderer/src/features/sidebar/sidebar-active-threads";
import {
  createServerThreadSettlement,
  receiveThreadSettlement,
} from "../src/renderer/src/features/sidebar/sidebar-thread-settlement";
import { STORY_SERVERS } from "../src/renderer/src/preview/fixtures";
import "../src/renderer/src/styles.css";

const noop = () => {};
const now = Date.now();
const hosts = ["Builder", "Editor"];
const sources = hosts.map((name) => {
  const agent: AgentProfile = {
    id: "agent",
    name,
    provider: "codex",
    model: "gpt-5",
    reasoningEffort: "medium",
    preview: "Review",
    avatarSeed: name,
    updatedAt: new Date(now).toISOString(),
    time: "",
    title: "",
    description: "",
    threadId: null,
    avatarHue: null,
    avatarUrl: null,
    notifications: true,
  };
  return { serverId: name, agents: [agent], layout: null, agentStates: {}, agentMoods: {} };
});
const saved: ThreadSettlementSnapshot = {
  threads: ["Updates", "Reviewer"].map((threadId) => ({
    agentId: "agent",
    threadId,
    settledAt: now,
    settledBy: "user",
  })),
  updatedAt: new Date(now).toISOString(),
};
const empty = { threads: [], updatedAt: null };
// On desktop the connection sends a fresh roster before the older sidebar requests finish.
function connectBuilder() {
  const pending = Promise.withResolvers<SidebarLayoutSnapshot>();
  const agent = sources[0]?.agents[0];
  if (!agent) throw new Error("Missing Builder");
  const builder = { ...agent, workspacePath: "", updatedAt: new Date(now).toISOString() };
  const bridge = {
    listAgents: async () => {
      await pending.promise;
      return [{ ...builder, name: "Old name" }];
    },
    listConversationReads: async () => ({}),
    listHiddenAgents: async () => ({ agents: [] }),
    getSidebarLayout: () => pending.promise,
    onScopedEvent: (send: (event: ScopedAgentEvent) => void) => {
      queueMicrotask(() => send({ serverId: "Builder", event: { type: "agents-changed", agents: [builder] } }));
      return noop;
    },
  };
  Object.defineProperty(window, "openbot", { value: { agent: bridge } });
  const store = createMachinesStore({
    servers: () => [{ ...STORY_SERVERS[0], id: "Builder", name: "Builder", kind: "remote", active: false }],
  });
  return {
    entry: () => store.sidebarEntry("Builder"),
    finish: () =>
      pending.resolve({
        revision: 1,
        sections: [{ id: "work", name: "Projects" }],
        order: ["work", SIDEBAR_UNASSIGNED_SECTION_ID],
        agentAssignments: { agent: "work" },
        agentOrder: ["agent"],
      }),
  };
}
function Fixture() {
  const [active, select] = createSignal("Editor");
  // Desktop keys snapshots by machine. Web keys them by account and machine.
  const web = location.search === "?web";
  const scope = (id?: string) => (web ? `account:${id ?? active()}` : (id ?? active()));
  const [writes, setWrites] = createSignal<string[]>([]);
  const server = createServerThreadSettlement({
    supported: (id) => scope(id) === scope(),
    unanswered: () => false,
    server: scope,
    scope,
    servers: () => [web ? undefined : active()],
    connection: () => (web ? active() : 1),
    read: async (id) => ((id ?? active()) === "Builder" ? saved : empty),
    background: () =>
      hosts
        .filter((id) => id !== active())
        .map((id) => ({
          id,
          connection: 1,
          host: {
            read: async () => (id === "Builder" ? saved : empty),
            update: async ({ patches }) => {
              const patch = patches[0];
              if (!patch) throw new Error("Missing patch");
              const state = applyThreadSettlementPatch(undefined, patch, Date.now(), null);
              setWrites((held) => [
                ...held,
                [id, patch.agentId, patch.threadId, state?.settledAt ? "settle" : "restore"].join("/"),
              ]);
              return {
                threads: state ? [...saved.threads, state] : saved.threads,
                updatedAt: new Date().toISOString(),
              };
            },
          },
        })),
    update: async () => {
      throw new Error("Unexpected update");
    },
    seed: async () => {
      throw new Error("Unexpected seed");
    },
  });
  const preferences = createActiveThreadPreferences(scope, server);
  const connection = web ? null : connectBuilder();
  const merged = createMemo(() => {
    const entry = connection?.entry();
    const machines = sources.map((source) => {
      if (!connection || source.serverId !== "Builder") return source;
      return {
        ...source,
        agents: entry?.agents.map((agent) => ({ ...agent, time: "" })) ?? [],
        layout: entry?.layout ?? null,
      };
    });
    return mergeAllMachinesSidebar({ sources: machines, activeServerId: active(), filter: null });
  });
  const host = (id: string) => merged().agentServers.get(id)?.serverId;
  // The parent turn on Editor ended. Only the host snapshot can tell the other server about its workers.
  const [running, setRunning] = createSignal(true);
  const coordinator = new DynamicIslandCoordinator(() => {
    throw new Error("Unexpected island presentation");
  });
  const review: AgentTask = {
    id: "Review",
    agentId: "agent",
    threadId: "review-thread",
    title: "Review",
    origin: "user",
    state: "idle",
    outcome: "completed",
    activeTurnId: null,
    hold: null,
    error: null,
    progress: null,
    queuedMessages: [],
    createdAt: new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString(),
    closedAt: null,
  };
  const reviewRows = createMemo(() => {
    const agents = sources.flatMap((source) => (source.serverId === "Editor" ? source.agents : []));
    const backgroundWork = running() ? [{ agentId: review.agentId, taskId: review.id, since: now }] : [];
    coordinator.applyEvent(
      {
        serverId: "Editor",
        event: {
          type: "runtime-snapshot",
          snapshot: {
            agents: agents.map((agent) => ({ ...agent, updatedAt: agent.updatedAt ?? null })),
            activeTurns: [],
            work: [],
            latestMessages: [],
            attentionComplete: true,
            pendingPrompts: [],
            pendingApprovals: [],
            pendingBrowserTakeovers: [],
            failedTurns: [],
            backgroundWork,
          },
        },
      },
      untrack(active),
    );
    const activity = machineAgentActivity({
      agents,
      unreadReplies: {},
      lists: { snapshots: { agent: { agentId: "agent", tasks: [review], limit: 1 } }, unread: {} },
      activity: web ? null : coordinator.serverState("Editor"),
      ...(web ? { backgroundWork } : {}),
    });
    return activity.sideThreads.get("agent") ?? [];
  });
  const threads: SidebarAgentThreads = {
    threads: () => [],
    openId: () => undefined,
    load: noop,
    onOpen: (id) => select(host(id) ?? active()),
    activity: (id) => {
      const builder = host(id) === "Builder";
      const titles = builder ? ["Updates", "Reviewer", "Unresolved", "Build", "Finished"] : ["Updates"];
      return [
        ...titles.map((title, index) => ({
          id: title,
          title,
          closed: false,
          activity: {
            phase:
              title === "Finished" ? ("done" as const) : title === "Build" ? ("working" as const) : ("failed" as const),
            eventAt: now - (index + 1) * 10000,
            // A failure stays in Working until the member reads it.
            unread: title !== "Finished" && title !== "Build",
          },
        })),
        ...(builder
          ? []
          : active() === "Editor"
            ? [sidebarTaskActivity(review, { unread: 0, backgroundWorkSince: running() ? now : undefined })]
            : reviewRows()),
      ];
    },
  };
  return (
    <>
      <output hidden>{writes().join(",")}</output>
      <div class="app-frame" style={{ width: "375px", height: "100vh" }}>
        <Sidebar
          serverName="All machines"
          agents={merged().agents}
          activeAgentId="agent"
          people={[]}
          directThreads={[]}
          activeDirectMemberId={null}
          agentStates={{}}
          agentMoods={{}}
          layout={merged().layout}
          collapsedSectionIds={["chat-section:settled:open"]}
          pinnedItems={[]}
          peopleOrder={[]}
          onToggleSection={noop}
          onSelectAgent={noop}
          onSelectPerson={noop}
          onCreateAgent={noop}
          onEditAgent={noop}
          onDeleteAgent={async () => {}}
          compact={false}
          onExpand={noop}
          onOpenSearch={noop}
          onOpenMarketplace={noop}
          onMutateLayout={async () => {}}
          onPin={noop}
          onUnpin={noop}
          onReorderPinned={noop}
          onReorderPeople={noop}
          pages={{
            current: "chats",
            pinned: [],
            onPinChange: noop,
            onChats: noop,
            onUsage: noop,
            onSettings: noop,
            onCollapse: noop,
            help: {
              news: [],
              onOpenWhatsNew: noop,
              onOpenChangelog: noop,
              onOpenGuides: noop,
              onOpenDiscord: noop,
              onReportProblem: noop,
              onSendFeedback: noop,
            },
            usageRows: [],
            shortcutPlatform: "mac",
          }}
          activeThreads={{
            ...preferences,
            main: () => ({ phase: "idle", unread: false, eventAt: 0 }),
            reconnecting: () => false,
          }}
          agentThreads={threads}
          allMachines={{
            activeServerId: active(),
            machines: [],
            agentServers: merged().agentServers,
            sectionServers: merged().sectionServers,
            attention: {},
            filter: null,
            onOpenAgent: select,
            onFilterChange: noop,
            onRetry: noop,
            onCreateAgent: noop,
          }}
        />
      </div>
      <output>{active()}</output>
      {connection && (
        <button type="button" onClick={connection.finish}>
          Finish sidebar load
        </button>
      )}
      <button type="button" onClick={() => setRunning(false)}>
        Finish review
      </button>
      <button
        type="button"
        onClick={() =>
          receiveThreadSettlement(scope("Builder"), { threads: [], updatedAt: new Date(Date.now() + 1).toISOString() })
        }
      >
        Reopen on Builder
      </button>
    </>
  );
}
render(() => <Fixture />, document.body);
