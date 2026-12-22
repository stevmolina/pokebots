// The real chat sidebar in All machines, with three machines. The page asks the script for each server edit.
import type { SidebarLayoutAction, SidebarLayoutSnapshot } from "@pokebots/contracts/ipc";
import type { AgentProfile } from "@pokebots/ui/data";
import { Sidebar } from "@pokebots/ui/features/sidebar/Sidebar";
import { render } from "@solidjs/web";
import { createMemo, createSignal } from "solid-js";
import { createAllMachinesSectionOrder } from "../src/renderer/src/features/servers/all-machines-section-order";
import {
  mergeAllMachinesSidebar,
  resolveAllMachinesLayoutAction,
} from "../src/renderer/src/features/servers/all-machines-sidebar";
import { ALL_MACHINES_VIEW, createSidebarTopOrders } from "../src/renderer/src/features/sidebar/sidebar-top-orders";
import "../src/renderer/src/styles.css";

declare global {
  interface Window {
    readLayouts: () => Promise<Record<string, SidebarLayoutSnapshot>>;
    mutateServer: (serverId: string, action: SidebarLayoutAction) => Promise<SidebarLayoutSnapshot>;
    setOffline: (serverId: string | null) => void;
    refreshLayouts: () => Promise<void>;
    /** Adds a bot in no folder, and settles the chat of one bot. */
    showHelper: () => void;
  }
}

const noop = () => {};
/** The bots that stay in the list when they are in no folder. */
const LOOSE: Record<string, string[]> = { mac: ["helper"], vps: ["clients"] };
/** "old" is a server that keeps its folders flat. */
const NESTING = new Set(["mac", "vps"]);

function agent(id: string): AgentProfile {
  return {
    id,
    name: `${id.charAt(0).toUpperCase()}${id.slice(1)} bot`,
    provider: "codex",
    model: "gpt-5",
    reasoningEffort: "medium",
    preview: "Ready",
    avatarSeed: id,
    time: "",
    title: "",
    description: "",
    threadId: null,
    avatarHue: null,
    avatarUrl: null,
    notifications: true,
  };
}

function Fixture(props: { initial: Record<string, SidebarLayoutSnapshot> }) {
  const [layouts, setLayouts] = createSignal(props.initial);
  const [offline, setOffline] = createSignal<string | null>(null);
  const { sectionOrder, saveSectionOrder } = createAllMachinesSectionOrder("fixture:section-order");
  const topOrders = createSidebarTopOrders("fixture:top-order");
  const [helper, setHelper] = createSignal(localStorage.getItem("fixture:helper") === "true");
  window.showHelper = () => {
    localStorage.setItem("fixture:helper", "true");
    setHelper(true);
  };
  window.setOffline = (serverId) => void setOffline(serverId);
  window.refreshLayouts = async () => void setLayouts(await window.readLayouts());
  const merged = createMemo(() =>
    mergeAllMachinesSidebar({
      sources: Object.entries(layouts()).map(([serverId, layout]) => ({
        serverId,
        agents:
          serverId === offline()
            ? []
            : [...new Set([...Object.keys(layout.agentAssignments), ...(helper() ? (LOOSE[serverId] ?? []) : [])])].map(
                agent,
              ),
        agentStates: {},
        agentMoods: {},
        layout: serverId === offline() ? null : layout,
      })),
      activeServerId: "mac",
      filter: null,
      sectionOrder: sectionOrder(),
    }),
  );
  async function mutate(action: SidebarLayoutAction): Promise<void> {
    const edit = resolveAllMachinesLayoutAction(merged(), action, {
      sectionOrder: sectionOrder(),
      mutable: (serverId) => serverId !== offline(),
      foldersSupported: (serverId) => NESTING.has(serverId),
    });
    if (!edit) return;
    await Promise.all(
      edit.edits.map(async ({ serverId, action: serverAction }) => {
        const layout = await window.mutateServer(serverId, serverAction);
        setLayouts((current) => ({ ...current, [serverId]: layout }));
      }),
    );
    if (edit.sectionOrder) saveSectionOrder(edit.sectionOrder);
  }
  return (
    <div class="app-frame" style={{ width: "375px", height: "100vh" }}>
      <Sidebar
        serverName="All machines"
        agents={merged().agents}
        activeAgentId=""
        people={[]}
        directThreads={[]}
        activeDirectMemberId={null}
        agentStates={{}}
        agentMoods={{}}
        layout={merged().layout}
        foldersSupported
        topOrder={topOrders.topOrder(ALL_MACHINES_VIEW)}
        onTopOrderChange={(order) => topOrders.saveTopOrder(ALL_MACHINES_VIEW, order)}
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
        onMutateLayout={mutate}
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
          main: () => ({ phase: "idle", unread: false, eventAt: 0 }),
          preference: (_serverId, agentId) =>
            helper() && agentId.endsWith("writing") ? { settledAt: 1, settledBy: "user", serverDecides: true } : {},
          update: noop,
          reconnecting: () => false,
        }}
        allMachines={{
          activeServerId: "mac",
          machines: [],
          agentServers: merged().agentServers,
          sectionServers: merged().sectionServers,
          mutableServerIds: new Set(["mac", "vps", "old"]),
          foldersSupportedServerIds: NESTING,
          attention: {},
          filter: null,
          onOpenAgent: noop,
          onFilterChange: noop,
          onRetry: noop,
          onCreateAgent: noop,
        }}
      />
    </div>
  );
}

void window.readLayouts().then((initial) => render(() => <Fixture initial={initial} />, document.body));
