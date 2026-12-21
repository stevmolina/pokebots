// Two machines with the same agent id. Only one has settled chats.
import type { ThreadSettlementSnapshot } from "@pokebots/contracts/ipc";
import type { AgentProfile } from "@pokebots/ui/data";
import { Sidebar } from "@pokebots/ui/features/sidebar/Sidebar";
import type { SidebarAgentThreads } from "@pokebots/ui/features/sidebar/sidebar-types";
import { render } from "@solidjs/web";
import { createMemo, createSignal } from "solid-js";
import { mergeAllMachinesSidebar } from "../src/renderer/src/features/servers/all-machines-sidebar";
import { createActiveThreadPreferences } from "../src/renderer/src/features/sidebar/sidebar-active-threads";
import {
  createServerThreadSettlement,
  receiveThreadSettlement,
} from "../src/renderer/src/features/sidebar/sidebar-thread-settlement";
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
function Fixture() {
  const [active, select] = createSignal("Editor");
  // Desktop keys snapshots by machine. Web keys them by account and machine.
  const web = location.search === "?web";
  const scope = (id?: string) => (web ? `account:${id ?? active()}` : (id ?? active()));
  const server = createServerThreadSettlement({
    supported: (id) => scope(id) === scope(),
    server: scope,
    scope,
    servers: () => [web ? undefined : active()],
    connection: () => (web ? active() : 1),
    read: async (id) => ((id ?? active()) === "Builder" ? saved : empty),
    background: () =>
      hosts
        .filter((id) => id !== active())
        .map((id) => ({ id, connection: 1, read: async () => (id === "Builder" ? saved : empty) })),
    update: async () => {
      throw new Error("Unexpected update");
    },
    seed: async () => {
      throw new Error("Unexpected seed");
    },
  });
  const preferences = createActiveThreadPreferences(scope, server);
  const merged = createMemo(() => mergeAllMachinesSidebar({ sources, activeServerId: active(), filter: null }));
  const host = (id: string) => merged().agentServers.get(id)?.serverId;
  const threads: SidebarAgentThreads = {
    threads: () => [],
    openId: () => undefined,
    load: noop,
    onOpen: (id) => select(host(id) ?? active()),
    activity: (id) =>
      (host(id) === "Builder" ? ["Updates", "Reviewer", "Unresolved", "Build"] : ["Updates", "Review"]).map(
        (title, index) => ({
          id: title,
          title,
          closed: false,
          activity: {
            phase: title === "Build" || title === "Review" ? "working" : "interrupted",
            eventAt: now - (index + 1) * 10000,
            unread: false,
          },
        }),
      ),
  };
  return (
    <>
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
          collapsedSectionIds={[]}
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
      <button
        type="button"
        onClick={() =>
          receiveThreadSettlement(scope("Builder"), { threads: [], updatedAt: new Date(now + 1).toISOString() })
        }
      >
        Reopen on Builder
      </button>
    </>
  );
}
render(() => <Fixture />, document.body);
