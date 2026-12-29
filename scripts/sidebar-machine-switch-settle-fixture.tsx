// One machine that is open, and one machine for each state that a background host can have. Each has the
// same finished chats, so a Done row without Settle shows which state lost the action.
import {
  applyThreadSettlementPatch,
  type ThreadSettlementPatch,
  type ThreadSettlementSnapshot,
  threadSettlementKey,
} from "@pokebots/contracts/ipc";
import type { ChatPhase } from "@pokebots/team-client/chat-state";
import type { AgentProfile } from "@pokebots/ui/data";
import { Sidebar } from "@pokebots/ui/features/sidebar/Sidebar";
import type { SidebarAgentThreads } from "@pokebots/ui/features/sidebar/sidebar-types";
import { Toaster } from "@pokebots/ui/toast";
import { render } from "@solidjs/web";
import { createMemo, createSignal } from "solid-js";
import { mergeAllMachinesSidebar } from "../src/renderer/src/features/servers/all-machines-sidebar";
import { createActiveThreadPreferences } from "../src/renderer/src/features/sidebar/sidebar-active-threads";
import { createServerThreadSettlement } from "../src/renderer/src/features/sidebar/sidebar-thread-settlement";
import "../src/renderer/src/styles.css";

const noop = () => {};
/** Loads and reloads of the page must see the same chat times. */
const now = Number(new URLSearchParams(location.search).get("now"));
/** Reload with `back` when each host is online again and says what it can do. */
const back = new URLSearchParams(location.search).has("back");
const openState = new URLSearchParams(location.search).get("open") ?? "Open";

/** What the client knows of each host. `online` false: no request can go out. */
const states = {
  Open: { online: true, keeps: true, known: true, reconnecting: false },
  Online: { online: true, keeps: true, known: true, reconnecting: false },
  Reconnecting: { online: false, keeps: true, known: true, reconnecting: true },
  Offline: { online: false, keeps: true, known: true, reconnecting: false },
  Unanswered: { online: true, keeps: true, known: false, reconnecting: false },
  Busy: { online: true, keeps: true, known: true, reconnecting: false },
  Older: { online: true, keeps: false, known: true, reconnecting: false },
} as const;
type State = keyof typeof states;
const names = ["Open", "Online", "Reconnecting", "Offline", "Unanswered", "Busy", "Older"] as const satisfies State[];
const live = (name: State) => back || states[name].online;
/** A host that does not answer did not say what it can do. */
const known = (name: State) => live(name) && (back || states[name].known);

const chats: { title: string; phase: ChatPhase; unread: boolean }[] = [
  { title: "Finished", phase: "done", unread: false },
  { title: "New answer", phase: "done", unread: true },
  { title: "Stopped", phase: "interrupted", unread: false },
  { title: "Read failure", phase: "failed", unread: false },
  { title: "New failure", phase: "failed", unread: true },
];

/** The hosts outlive a reload, as real hosts do. */
function hostStates(name: State): ThreadSettlementSnapshot {
  const saved = sessionStorage.getItem(`host:${name}`);
  return saved ? JSON.parse(saved) : { threads: [], updatedAt: new Date(now).toISOString() };
}
async function readHost(name: State): Promise<ThreadSettlementSnapshot> {
  if (!live(name)) throw new Error("The host does not answer");
  return hostStates(name);
}
async function updateHost(name: State, patches: ThreadSettlementPatch[]): Promise<ThreadSettlementSnapshot> {
  if (!live(name)) throw new Error("The host does not answer");
  if (name === "Busy" && !sessionStorage.getItem("busy-ended"))
    throw Object.assign(new Error("The host is busy"), { reference: "http/504/remote_timeout" });
  if (!states[name].keeps) throw new Error("An older host got a settle");
  const threads = new Map(
    hostStates(name).threads.map((state) => [threadSettlementKey(state.agentId, state.threadId), state]),
  );
  for (const patch of patches) {
    const id = threadSettlementKey(patch.agentId, patch.threadId);
    const next = applyThreadSettlementPatch(threads.get(id), patch, Date.now(), now);
    if (next) threads.set(id, next);
    else threads.delete(id);
  }
  const snapshot = { threads: [...threads.values()], updatedAt: new Date().toISOString() };
  sessionStorage.setItem(`host:${name}`, JSON.stringify(snapshot));
  return snapshot;
}
const hostName = (id: string | undefined) => names.find((name) => name === id) ?? names[0] ?? "Open";

function Fixture() {
  const [active, select] = createSignal<string>(openState);
  const scope = (id?: string) => id ?? active();
  const unanswered = (id?: string) => !known(hostName(scope(id)));
  const server = createServerThreadSettlement({
    supported: (id) => scope(id) === active() && !unanswered(id) && states[hostName(scope(id))].keeps,
    unanswered,
    server: scope,
    scope,
    servers: () => [active()],
    connection: () => 1,
    background: () =>
      names
        .filter((name) => name !== active() && (!known(name) || states[name].keeps))
        .map((name) => ({
          id: name,
          connection: 1,
          host: known(name)
            ? { read: () => readHost(name), update: ({ patches }) => updateHost(name, patches) }
            : undefined,
        })),
    read: (id) => readHost(hostName(scope(id))),
    update: (id, { patches }) => updateHost(hostName(scope(id)), patches),
    seed: (id) => readHost(hostName(scope(id))),
  });
  const preferences = createActiveThreadPreferences(scope, server);
  const merged = createMemo(() =>
    mergeAllMachinesSidebar({
      sources: names.map((name) => {
        const agent: AgentProfile = {
          id: "agent",
          name,
          provider: "codex",
          model: "gpt-5",
          reasoningEffort: "medium",
          preview: "Done",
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
        return {
          serverId: name,
          agents: [agent],
          layout: null,
          agentStates: {},
          agentMoods: {},
          ...(states[name].reconnecting && !back ? { reconnecting: true } : {}),
        };
      }),
      activeServerId: active(),
      filter: null,
    }),
  );
  const threads: SidebarAgentThreads = {
    threads: () => [],
    openId: () => undefined,
    load: noop,
    onOpen: noop,
    activity: () =>
      chats.map(({ title, phase, unread }, index) => ({
        id: title,
        title,
        closed: false,
        activity: { phase, unread, eventAt: now - (index + 1) * 10_000 },
      })),
  };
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
          reconnecting: (id) => !back && states[hostName(scope(id))].reconnecting && scope(id) === active(),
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
      <Toaster />
    </div>
  );
}
render(() => <Fixture />, document.body);
