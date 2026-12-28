import { AgentSessions } from "@pokebots/ui/features/conversation/threads/AgentSessions";
import "./agent-threads-story.css";
import {
  AGENT_TASK_ACTIVITIES,
  type ChannelSummary,
  SIDEBAR_PEOPLE_SECTION_ID,
  SIDEBAR_UNASSIGNED_SECTION_ID,
  type SidebarLayoutSnapshot,
} from "@pokebots/contracts/ipc";
import { Toaster } from "@pokebots/ui";
import type { AvatarMood } from "@pokebots/ui/bloub-avatar";
import { accountUsageProviderRows } from "@pokebots/ui/features/account/account-usage-view";
import type { ThreadItem, ThreadStatus } from "@pokebots/ui/features/conversation/threads/thread-types";
import type { Machine } from "@pokebots/ui/features/servers/MachinesPage";
import { Sidebar } from "@pokebots/ui/features/sidebar/Sidebar";
import type {
  SidebarThreadActivity,
  SidebarThreadPhase,
  SidebarThreadPreference,
} from "@pokebots/ui/features/sidebar/sidebar-thread-shelves";
import type {
  SidebarActiveThreads,
  SidebarAgentState,
  SidebarAgentThreads,
  SidebarShortcut,
} from "@pokebots/ui/features/sidebar/sidebar-types";
import { createSignal } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { mergeAllMachinesSidebar } from "../src/features/servers/all-machines-sidebar";
import { defaultSidebarLayout } from "../src/features/sidebar/sidebar-sections";
import { requireFixture, STORY_AGENTS, STORY_SERVERS } from "./fixtures";
import { SettledArgs } from "./settled-args";
import { storySidebarPages } from "./sidebar-pages-story";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** More agents than the fixtures have, so each group of the dock holds a few. */
const EXTRA_AGENTS = [
  ["builder", "Builder", "Building the all machines sidebar."],
  ["scout", "Scout", "Reading the October rebate files."],
  ["halo-pm", "HaloRx PM", "Uploaded the September tiers file."],
  ["rebates", "Rebates", "The report went to Beth."],
  ["empiq", "EMPIQ PM", "Google sign-in is live on staging."],
  ["writer", "Writer", "Release notes are in the changelog."],
  ["designer", "Designer", "Both MP4 files are in the folder."],
] as const;

/** Each agent with a last message and its time, so the list sorts by recency. */
const agents = [
  ...STORY_AGENTS,
  ...EXTRA_AGENTS.map(([id, name, preview], index) => ({
    ...requireFixture(STORY_AGENTS[index % STORY_AGENTS.length], "Story agent"),
    id,
    name,
    title: "",
    threadId: `thread-${id}`,
    avatarSeed: id,
    preview,
  })),
].map((agent, index) => ({
  ...agent,
  preview:
    index < STORY_AGENTS.length
      ? ([
          "Your biggest opportunity is the pricing page.",
          "Both MP4 files are in the folder.",
          "I opened the hero in the preview so you can compare both versions.",
        ][index % 3] ?? agent.preview)
      : agent.preview,
  updatedAt: minutesAgo(index * 7 + 1),
}));

const firstId = agents[0]?.id ?? "";
const secondId = agents[1]?.id ?? "";
const thirdId = agents[2]?.id ?? "";

const agentStates: Record<string, SidebarAgentState> = {
  [secondId]: { kind: "working" },
  builder: { kind: "working" },
  [thirdId]: { kind: "waiting", reason: "approval", detail: "Post 3 drafts to LinkedIn" },
  scout: { kind: "waiting", reason: "question", detail: "Which month should the report cover?" },
  [firstId]: { kind: "unread", count: 2 },
  rebates: { kind: "unread", count: 1 },
};

const agentMoods: Record<string, AvatarMood> = {
  [secondId]: "working",
  builder: "working",
  [thirdId]: "waiting",
  scout: "waiting",
};

/** Two folders at the top of the layout, and one folder in the first. */
const haloRxId = "33333333-3333-4333-8333-333333333331";
const reportsId = "33333333-3333-4333-8333-333333333332";
const empiricalId = "33333333-3333-4333-8333-333333333333";
const folderLayout: SidebarLayoutSnapshot = {
  revision: 1,
  sections: [
    { id: haloRxId, name: "HaloRx" },
    { id: reportsId, name: "Reports", parentId: haloRxId },
    { id: empiricalId, name: "Empirical" },
  ],
  order: [SIDEBAR_PEOPLE_SECTION_ID, haloRxId, reportsId, empiricalId, SIDEBAR_UNASSIGNED_SECTION_ID],
  agentAssignments: { "halo-pm": haloRxId, scout: haloRxId, rebates: reportsId, empiq: empiricalId },
  agentOrder: [],
};

const channels: ChannelSummary[] = [
  {
    id: "launch",
    name: "Launch",
    title: "",
    instructions: "",
    members: agents.slice(0, 3).map((agent) => ({ agentId: agent.id })),
    leadAgentId: null,
    archived: false,
    revision: 1,
    createdAt: minutesAgo(600),
    unreadCount: 1,
    activeTasks: 0,
    lastMessage: { at: minutesAgo(12), text: "The landing page is live.", authorName: "Chief" },
  },
];

/** The agents whose own chat is settled, so they show only in their folder. */
const settledAgentIds = new Set(["halo-pm", "writer", "designer"]);

/** The chat preferences, as the app has them: the main chats of some agents are settled. */
const chatPreferences: SidebarActiveThreads = {
  main: () => undefined,
  preference: (_serverId, agentId) => (settledAgentIds.has(agentId) ? { settledAt: Date.now() } : {}),
  update: fn(),
  reconnecting: () => false,
};

const nowSeconds = Math.floor(Date.now() / 1_000);
const usageRows = accountUsageProviderRows({
  limits: [
    {
      id: "claude",
      primary: { usedPercent: 38, windowDurationMins: 300, resetsAt: nowSeconds + 7_200 },
      secondary: { usedPercent: 20, windowDurationMins: 10_080, resetsAt: nowSeconds + 300_000 },
    },
    {
      id: "codex",
      primary: { usedPercent: 82, windowDurationMins: 300, resetsAt: nowSeconds + 3_600 },
      secondary: { usedPercent: 45, windowDurationMins: 10_080, resetsAt: nowSeconds + 400_000 },
    },
    {
      id: "gemini",
      primary: { usedPercent: 12, windowDurationMins: 1_440, resetsAt: nowSeconds + 50_000 },
      secondary: null,
    },
    {
      id: "cursor",
      primary: { usedPercent: 54, windowDurationMins: 43_200, resetsAt: nowSeconds + 900_000 },
      secondary: null,
    },
  ],
});

const args: Parameters<typeof Sidebar>[0] = {
  serverName: "Personal",
  onOpenServerSettings: fn(),
  serverMenu: {
    servers: STORY_SERVERS,
    view: "menu",
    onViewChange: fn(),
    onSelect: fn(),
    onAdd: fn(),
    onSetMuted: fn(),
    onOpenNotificationSettings: fn(),
    onOpenSettings: fn(),
  },
  agents,
  activeAgentId: firstId,
  people: [],
  directThreads: [],
  activeDirectMemberId: null,
  agentStates,
  agentMoods,
  channels,
  onSelectChannel: fn(),
  onCreateChannel: fn(),
  layout: folderLayout,
  collapsedSectionIds: [],
  onMutateLayout: fn(async () => undefined),
  onToggleSection: fn(),
  pinnedItems: [],
  peopleOrder: [],
  onPin: fn(),
  onUnpin: fn(),
  onReorderPinned: fn(),
  onReorderPeople: fn(),
  onSelectAgent: fn(),
  onSelectPerson: fn(),
  onCreateAgent: fn(),
  onEditAgent: fn(),
  onNewAgentThread: fn(),
  onDeleteAgent: async () => undefined,
  compact: false,
  onExpand: fn(),
  onOpenSearch: fn(),
  onOpenMarketplace: fn(),
  activeThreads: chatPreferences,
  pages: storySidebarPages({ usageRows }),
};

/** The sidebar at its width, with the collapse button and the pill pages working. */
function ChatSidebar(props: Parameters<typeof Sidebar>[0]) {
  const [compact, setCompact] = createSignal(props.compact);
  const [current, setCurrent] = createSignal(props.pages?.current ?? "chats");
  const [active, setActive] = createSignal(props.activeAgentId);
  // The open group of the dock is saved with the collapsed sections, as the app does.
  const [collapsed, setCollapsed] = createSignal<string[]>(props.collapsedSectionIds);
  const toggleSection = (sectionId: string) =>
    setCollapsed((current) =>
      current.includes(sectionId) ? current.filter((id) => id !== sectionId) : [...current, sectionId],
    );
  return (
    <div
      class="app-frame"
      style={{ width: compact() ? "80px" : props.largeTitle ? "min(390px, 100vw)" : "300px", height: "100vh" }}
    >
      <Sidebar
        {...props}
        compact={compact()}
        activeAgentId={active()}
        onSelectAgent={setActive}
        collapsedSectionIds={collapsed()}
        onToggleSection={toggleSection}
        onExpand={() => setCompact(false)}
        pages={storySidebarPages({
          ...props.pages,
          current: current(),
          onChats: () => setCurrent("chats"),
          onWorkflows: () => setCurrent("workflows"),
          onCollapse: () => setCompact(true),
        })}
      />
    </div>
  );
}

const meta = {
  title: "Navigation/Sidebar/Chat list",
  component: Sidebar,
  render: (storyArgs) => <SettledArgs>{() => <ChatSidebar {...storyArgs} />}</SettledArgs>,
  args,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof Sidebar>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Working on top, then each folder with its bots and "No folder". Every folder is open at first. */
export const Open: Story = {};

/** Servers reconnecting on their own: a cloud and a count in the top bar. The list has no banner. */
export const ReconnectCount: Story = {
  args: {
    reconnect: { count: 2, name: "Personal VPS", onRetry: fn() },
  },
};

/**
 * "Working" with the agent that works, then "Done" with the agents that finished. Each of them stays in
 * its folder too.
 */
export const WorkingAndDone: Story = {
  args: {
    agentStates: {
      builder: { kind: "working" },
      rebates: { kind: "unread", count: 1 },
      empiq: { kind: "unread", count: 3 },
    },
    agentMoods: { builder: "working" },
    channels: [],
  },
};

/**
 * The first pinned agent is the main agent: a centered tile at the top, with its star and the menu of
 * the agent. The pinned group does not repeat it.
 */
export const MainAgentTile: Story = {
  args: { pinnedItems: [{ kind: "agent", id: firstId }] },
};

/** One folder open, with the folder in it. The others are closed. */
export const FolderOpen: Story = {
  args: {
    collapsedSectionIds: [`dock:closed:${empiricalId}`, `dock:closed:${SIDEBAR_UNASSIGNED_SECTION_ID}`],
  },
};

function liveThread(id: string, title: string, minutes: number, status: ThreadStatus, unread = 0): ThreadItem {
  return { id, kind: "side", title, updatedAt: minutesAgo(minutes), status, unread };
}

/** Side threads of three agents: many live ones, one live and one failed, and only idle ones. */
const liveThreads: Record<string, ThreadItem[]> = {
  builder: [
    liveThread("b-mockups", "Thread instances in the sidebar", 2, { kind: "working" }),
    liveThread("b-ci", "Merge the CI speed PR", 6, { kind: "waiting", reason: "approval" }),
    liveThread("b-cloud", "Cloud agent live view", 9, { kind: "working" }),
    liveThread("b-mobile", "Mobile layout fix", 20, { kind: "idle" }, 1),
    liveThread("b-video", "Demo video, 45 second cut", 31, { kind: "queued" }),
    liveThread("b-replies", "Awaiting replies fix", 3 * 60, { kind: "failed" }),
    liveThread("b-logs", "Side question: deploy logs", 26 * 60, { kind: "idle" }),
  ],
  [secondId]: [
    liveThread("s-files", "Export both MP4 files", 4, { kind: "working" }),
    liveThread("s-old", "Old storyboard", 2 * 24 * 60, { kind: "idle" }),
  ],
  rebates: [
    liveThread("r-report", "October rebate report", 3 * 60, { kind: "idle" }),
    liveThread("r-tiers", "Tier file check", 2 * 24 * 60, { kind: "idle" }),
  ],
};

const liveAgentThreads: SidebarAgentThreads = {
  threads: (agentId) => liveThreads[agentId] ?? [],
  openId: () => undefined,
  load: fn(),
  onOpen: fn(),
  onNew: fn(),
};

/** Bots with side threads but no chat state: the rows show only the bots. */
export const LiveThreads: Story = {
  args: {
    agentStates: { builder: { kind: "working" }, [secondId]: { kind: "working" } },
    agentMoods: { builder: "working", [secondId]: "working" },
    channels: [],
    agentThreads: liveAgentThreads,
  },
};

const threadPhases = {
  working: "working",
  waiting: "waiting",
  failed: "failed",
  idle: "done",
  queued: "working",
  awaiting: "working",
} satisfies Record<ThreadStatus["kind"], SidebarThreadPhase>;

const workingChats = {
  ...LiveThreads.args,
  activeThreads: {
    main: () => undefined,
    preference: (_serverId: string | undefined, agentId: string, threadId: string) => {
      if (threadId === "main" && settledAgentIds.has(agentId)) return { settledAt: Date.now() };
      if (threadId === "b-logs") return { settledAt: Date.now() };
      if (threadId === "r-tiers") return { settledAt: Date.now() };
      return {};
    },
    update: fn(),
    reconnecting: () => false,
  },
  agentThreads: {
    ...liveAgentThreads,
    activity: (agentId: string) =>
      (liveThreads[agentId] ?? []).map((thread) => ({
        id: thread.id,
        title: thread.title,
        activity: {
          phase: threadPhases[thread.status.kind],
          waitReason: thread.status.kind === "waiting" ? thread.status.reason : undefined,
          step: thread.id === "b-mockups" ? "editing" : thread.id === "s-files" ? "running" : "working",
          reconnecting: thread.id === "b-cloud",
          eventAt: Date.parse(thread.updatedAt),
          unread: (thread.unread ?? 0) > 0,
        },
      })),
  },
} satisfies Story["args"];

/** Live chats in Working and Done, Settled closed, then the bots as rows. */
export const WorkingChats: Story = { args: workingChats };
export const WorkingChatsOnPhone: Story = { args: { ...workingChats, largeTitle: true } };

type ActivityRow = ReturnType<NonNullable<SidebarAgentThreads["activity"]>>[number];

/** `workingChats` with two chats whose message waits: one for a free turn, one that starts. */
function waitingChats(waiting: boolean): Story["args"] {
  const since = new Date(Date.now() - 72_000).toISOString();
  const queues: Record<string, NonNullable<SidebarThreadActivity["queue"]>> = {
    "b-video": { state: "queued", reason: "server-full", since },
    "s-old": { state: "starting", reason: null, since },
  };
  return {
    ...workingChats,
    agentThreads: {
      ...workingChats.agentThreads,
      activity: (agentId: string) =>
        workingChats.agentThreads.activity(agentId).map((item: ActivityRow) => {
          const queue = queues[item.id];
          if (!queue) return item;
          // Before: without the state of the host the chat read as finished.
          return {
            ...item,
            activity: { ...item.activity, phase: waiting ? "working" : "done", queue: waiting ? queue : null },
          };
        }),
    },
  };
}

/** Messages that wait for a turn stay in Working, with the time and the reason. */
export const QueuedAndStarting: Story = { args: waitingChats(true) };
export const QueuedAndStartingOnPhone: Story = { args: { ...waitingChats(true), largeTitle: true } };
/** The same chats as a client without the state showed them: in Done. */
export const QueuedShownAsDone: Story = { args: waitingChats(false) };

/** Settled open: the settled chats with their time. Hover shows Unsettle. */
export const SettledOpen: Story = {
  args: { ...workingChats, collapsedSectionIds: ["chat-section:settled:open"] },
};

/** Snoozed open: shows timed and indefinite (∞) snoozed chats with Bring back and right-click Snooze menu. */
function SnoozedSidebar(props: Parameters<typeof Sidebar>[0]) {
  const [stored, setStored] = createSignal<Record<string, SidebarThreadPreference>>({
    "scout/main": { snoozed: { at: Date.now() - 60_000, until: Date.now() + 55 * 60_000 } },
    "rebates/main": { snoozed: { at: Date.now() - 120_000, until: 8.64e15 } },
  });
  const key = (agentId: string, threadId: string) => `${agentId}/${threadId}`;
  const preferences: SidebarActiveThreads = {
    ...workingChats.activeThreads,
    preference: (serverId, agentId, threadId) =>
      stored()[key(agentId, threadId)] ?? workingChats.activeThreads.preference(serverId, agentId, threadId),
    update: (serverId, agentId, threadId, patch) =>
      setStored((current) => ({
        ...current,
        [key(agentId, threadId)]: {
          ...(current[key(agentId, threadId)] ?? workingChats.activeThreads.preference(serverId, agentId, threadId)),
          ...patch,
        },
      })),
  };
  return (
    <>
      <ChatSidebar {...props} activeThreads={preferences} onShortcut={storyShortcut} />
      <Toaster />
    </>
  );
}

export const SnoozedOpen: Story = {
  args: { ...workingChats, collapsedSectionIds: ["chat-section:snoozed:open"] },
  render: (storyArgs) => <SettledArgs>{() => <SnoozedSidebar {...storyArgs} />}</SettledArgs>,
};

/** The keys of the two sidebar shortcuts, for the story only: the app routes them through its shortcut registry. */
function storyShortcut(command: SidebarShortcut, run: () => boolean) {
  const onKey = (event: KeyboardEvent) => {
    if (!(event.metaKey || event.ctrlKey)) return;
    const key = event.key.toLowerCase();
    const match =
      command === "settleChat"
        ? key === "s" && event.shiftKey
        : command === "snoozeChat"
          ? key === "h" && event.shiftKey
          : key === "z" && !event.shiftKey;
    if (match && run()) event.preventDefault();
  };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}

/** Settle and undo with state: Settle moves a card to Settled, and Undo or ⌘Z brings it back. */
function SettleAndUndoSidebar(props: Parameters<typeof Sidebar>[0]) {
  const [stored, setStored] = createSignal<Record<string, SidebarThreadPreference>>({});
  const key = (agentId: string, threadId: string) => `${agentId}/${threadId}`;
  const preferences: SidebarActiveThreads = {
    ...workingChats.activeThreads,
    preference: (serverId, agentId, threadId) =>
      stored()[key(agentId, threadId)] ?? workingChats.activeThreads.preference(serverId, agentId, threadId),
    update: (serverId, agentId, threadId, patch) =>
      setStored((current) => ({
        ...current,
        [key(agentId, threadId)]: {
          ...(current[key(agentId, threadId)] ?? workingChats.activeThreads.preference(serverId, agentId, threadId)),
          ...patch,
        },
      })),
  };
  return (
    <>
      <ChatSidebar {...props} activeThreads={preferences} onShortcut={storyShortcut} />
      <Toaster />
    </>
  );
}

export const SettleAndUndo: Story = {
  args: { ...workingChats, collapsedSectionIds: ["chat-section:settled:open"] },
  render: (storyArgs) => <SettledArgs>{() => <SettleAndUndoSidebar {...storyArgs} />}</SettledArgs>,
};

/** The whole list: Working, the main bot, Pinned, the folders, then Settled. */
export const UnifiedList: Story = {
  args: {
    ...workingChats,
    agentStates,
    agentMoods,
    channels,
  },
};

/** No folders: Working, then "No folder". */
export const NoFolders: Story = {
  args: { layout: defaultSidebarLayout() },
};

export const Collapsed: Story = {
  args: { compact: true },
};

export const UpdateNotice: Story = {
  args: { pages: storySidebarPages({ usageRows, settingsNotice: "Update ready" }) },
};

export const NoUsage: Story = {
  args: { pages: storySidebarPages() },
};

export const Empty: Story = {
  args: { agents: [], channels: [], agentStates: {}, agentMoods: {} },
};

/**
 * The dock with Workflows pinned in Customize pill, and a custom agent beside the providers: the stack
 * shows the provider with the least left in front, two small logos behind it, and a count.
 */
export const PinnedPageAndCustomAgent: Story = {
  args: {
    pages: storySidebarPages({
      usageRows,
      pinned: ["workflows"],
      customAgentUsage: [{ id: "agent-hermes", name: "Hermes", text: "Plan: Pro. 61% of the weekly limit left." }],
    }),
  },
};

/* "All machines": the chats of three machines in one list, with a chip per machine. */

const machineAgent = (id: string, name: string, preview: string, minutes: number) => ({
  ...requireFixture(STORY_AGENTS[0], "Story agent"),
  id,
  name,
  title: "",
  threadId: `thread-${id}`,
  avatarSeed: id,
  preview,
  updatedAt: minutesAgo(minutes),
});

const vpsAgents = [
  machineAgent("inbox", "Inbox", "Reply to Renzo today?", 3),
  machineAgent("vps-writer", "Writer", "Drafting the LinkedIn post.", 5),
  machineAgent("uba", "UBA notes", "Week 6 summary is ready.", 40),
  machineAgent("finance", "Finance", "The card bill is paid.", 90),
];

const universityId = "44444444-4444-4444-8444-444444444441";
const vpsLayout: SidebarLayoutSnapshot = {
  revision: 1,
  sections: [{ id: universityId, name: "University" }],
  order: [SIDEBAR_PEOPLE_SECTION_ID, universityId, SIDEBAR_UNASSIGNED_SECTION_ID],
  agentAssignments: { uba: universityId },
  agentOrder: [],
};

const storyMachines: Machine[] = [
  {
    id: "local",
    name: "MacBook",
    logoUrl: null,
    state: "online",
    current: true,
    thisComputer: true,
    agents: { status: "ready", agents: [] },
  },
  {
    id: "personal-vps",
    name: "Personal VPS",
    logoUrl: null,
    hosted: true,
    state: "online",
    current: false,
    thisComputer: false,
    agents: { status: "ready", agents: [] },
  },
  {
    id: "resorsi-vps",
    name: "Resorsi VPS",
    logoUrl: null,
    state: "offline",
    current: false,
    thisComputer: false,
    agents: { status: "loading" },
  },
];

/** A joined server that the app tries again: Signal did not say that it is offline. */
const reconnectingMachine: Machine = {
  id: "home-mini",
  name: "Home Mac mini",
  logoUrl: null,
  state: "reconnecting",
  current: false,
  thisComputer: false,
  agents: { status: "loading" },
};

/** The real sidebar in the "All machines" view, merged the way the app merges it. */
function AllMachinesSidebar(props: {
  filter?: string | null;
  compact?: boolean;
  machines?: Machine[];
  withThreads?: boolean;
  /** Gives one bot chats in mixed states and selects one of them. */
  mixedChats?: boolean;
}) {
  const machines = () => props.machines ?? storyMachines;
  const [filter, setFilter] = createSignal<string | null>(props.filter ?? null);
  const [open, setOpen] = createSignal<string[]>([]);
  const grouped = props.mixedChats
    ? {
        agentThreads: mixedThreads,
        activeThreads: mixedActive,
        activeAgentId: "builder",
        collapsedSectionIds: open(),
        onToggleSection: (id: string) =>
          setOpen((ids) => (ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id])),
      }
    : {};
  const merged = () =>
    mergeAllMachinesSidebar({
      activeServerId: "local",
      filter: filter(),
      sources: [
        { serverId: "local", agents, agentStates, agentMoods, layout: folderLayout },
        {
          serverId: "personal-vps",
          agents: vpsAgents,
          agentStates: {
            inbox: { kind: "waiting", reason: "question", detail: "Reply to Renzo today?" },
            "vps-writer": { kind: "working" },
            uba: { kind: "unread", count: 1 },
          },
          agentMoods: { inbox: "waiting", "vps-writer": "working" },
          layout: vpsLayout,
        },
        { serverId: "resorsi-vps", agents: [], agentStates: {}, agentMoods: {}, layout: null },
      ],
    });
  return (
    <ChatSidebar
      {...args}
      serverName="All machines"
      serverMenu={
        args.serverMenu && { ...args.serverMenu, allMachines: { active: true, onSelect: () => setFilter(null) } }
      }
      channels={[]}
      agentThreads={props.withThreads ? liveAgentThreads : undefined}
      compact={props.compact ?? false}
      agents={merged().agents}
      agentStates={merged().agentStates}
      agentMoods={merged().agentMoods}
      layout={merged().layout}
      layoutMutable={false}
      machineChips={{
        machines: machines(),
        chosen: filter(),
        attention: merged().attention,
        onChoose: setFilter,
      }}
      allMachines={{
        machines: machines(),
        activeServerId: "local",
        filter: filter(),
        onFilterChange: setFilter,
        attention: merged().attention,
        agentServers: merged().agentServers,
        sectionServers: merged().sectionServers,
        onOpenAgent: fn(),
        onRetry: fn(),
        onCreateAgent: fn(),
      }}
      {...grouped}
      collapsedSectionIds={props.mixedChats ? open() : args.collapsedSectionIds}
    />
  );
}

/** One bot with chats in each state: Needs you, Working, Idle and Done. */
const mixedSessions: ThreadItem[] = [
  liveThread("g-progress", "Sub-agent progress", 3, { kind: "waiting", reason: "question" }),
  { ...liveThread("g-layouts", "Thread layouts", 5, { kind: "working" }), progress: "Comparing designs" },
  liveThread("g-sync", "Multi-device sync", 8, { kind: "working" }),
  liveThread("g-islet", "Isletbar verification", 40, { kind: "idle" }),
  liveThread("g-mac", "Mac build checks", 2 * 60, { kind: "idle" }),
];
const mixedPhases: Record<string, SidebarThreadPhase> = {
  "g-progress": "waiting",
  "g-layouts": "working",
  "g-sync": "working",
  "g-islet": "idle",
  "g-mac": "done",
};
const mixedThreads: SidebarAgentThreads = {
  threads: (agentId) => (agentId === "builder" ? mixedSessions : []),
  openId: (agentId) => (agentId === "builder" ? "g-layouts" : undefined),
  load: fn(),
  onOpen: fn(),
  onNew: fn(),
  activity: (agentId) =>
    agentId === "builder"
      ? mixedSessions.map((thread) => ({
          id: thread.id,
          title: thread.title,
          activity: {
            phase: mixedPhases[thread.id] ?? "idle",
            eventAt: Date.parse(thread.updatedAt),
            unread: false,
          },
        }))
      : [],
};
const mixedActive: SidebarActiveThreads = {
  main: () => undefined,
  preference: () => ({}),
  update: fn(),
  reconnecting: () => false,
};

/** Every machine: Working on top, then the folders of each machine and "No folder". */
export const AllMachines: Story = {
  render: () => <SettledArgs>{() => <AllMachinesSidebar />}</SettledArgs>,
};

export const AllMachinesWithThreads: Story = {
  render: () => <SettledArgs>{() => <AllMachinesSidebar withThreads />}</SettledArgs>,
};

/** One bot with chats in each state, on every machine: the live chats show as cards in Working. */
export const AllMachinesWorkingChats: Story = {
  render: () => <SettledArgs>{() => <AllMachinesSidebar mixedChats />}</SettledArgs>,
};

/** One machine chosen: its chip shows its name, and the rows lose their machine mark. */
export const AllMachinesOneMachine: Story = {
  render: () => <SettledArgs>{() => <AllMachinesSidebar filter="personal-vps" />}</SettledArgs>,
};

/** One machine's own chat list, with the chips over it: the chip of the open machine is chosen. */
export const MachineChipsOnOneMachine: Story = {
  args: {
    machineChips: {
      machines: storyMachines,
      chosen: "local",
      attention: { "personal-vps": "waiting" },
      onChoose: fn(),
    },
  },
};

/** A machine that does not answer shows one muted line with a retry. */
export const AllMachinesOffline: Story = {
  render: () => <SettledArgs>{() => <AllMachinesSidebar filter="resorsi-vps" />}</SettledArgs>,
};

/**
 * A machine that the app tries again says "Reconnecting", with a retry. Only a machine that Signal says
 * is not connected says "offline".
 */
export const AllMachinesReconnecting: Story = {
  render: () => (
    <SettledArgs>{() => <AllMachinesSidebar machines={[...storyMachines, reconnectingMachine]} />}</SettledArgs>
  ),
};

/** The collapsed sidebar shows the faces of the chosen machines. */
export const AllMachinesCollapsed: Story = {
  render: () => <SettledArgs>{() => <AllMachinesSidebar compact />}</SettledArgs>,
};

/* A folder with many agents: the open folder grows into the free room, and scrolls only when the list is full. */

const bigFolderAgents = [
  ["prototype", "Prototype Builder", "No messages yet"],
  ["proto-bot", "Proto Bot", "No messages yet"],
  ["call-center", "Call Center", "No messages yet"],
  ["hackatwin", "HackaTwin", "I'd build Transfer Copilot first."],
  ["coding-worker", "Coding Worker", "No messages yet"],
  ["coding-bot", "Coding Bot", "No messages yet"],
  ["reviewer", "Reviewer", "The pull request is ready."],
].map(([id, name, preview], index) => ({
  ...requireFixture(STORY_AGENTS[index % STORY_AGENTS.length], "Story agent"),
  id,
  name,
  title: "",
  threadId: `thread-${id}`,
  avatarSeed: id,
  preview,
  updatedAt: minutesAgo(index * 5 + 2),
}));

const developmentId = "55555555-5555-4555-8555-555555555551";
const personalId = "55555555-5555-4555-8555-555555555552";
const learningId = "55555555-5555-4555-8555-555555555553";
const bigFolderLayout: SidebarLayoutSnapshot = {
  revision: 1,
  sections: [
    { id: developmentId, name: "Development & Projects" },
    { id: personalId, name: "Personal & Everyday" },
    { id: learningId, name: "Learning & Research" },
  ],
  order: [SIDEBAR_PEOPLE_SECTION_ID, developmentId, personalId, learningId, SIDEBAR_UNASSIGNED_SECTION_ID],
  agentAssignments: {
    ...Object.fromEntries(bigFolderAgents.map((agent) => [agent.id, developmentId])),
    ...Object.fromEntries(agents.slice(0, 5).map((agent) => [agent.id, personalId])),
    ...Object.fromEntries(agents.slice(5).map((agent) => [agent.id, learningId])),
  },
  agentOrder: [],
};

const bigFolderArgs = {
  agents: [...bigFolderAgents, ...agents],
  agentStates: {},
  agentMoods: {},
  channels: [],
  layout: bigFolderLayout,
  collapsedSectionIds: [
    `dock:closed:${personalId}`,
    `dock:closed:${learningId}`,
    `dock:closed:${SIDEBAR_UNASSIGNED_SECTION_ID}`,
  ],
  // Every chat is settled, so only the folders show.
  activeThreads: { ...chatPreferences, preference: () => ({ settledAt: Date.now() }) },
};

/** The open folder holds seven agents and shows them all, with the other folders under it. */
export const BigFolderOpen: Story = { args: bigFolderArgs };

/** The same folder under "Needs you": the open folder still takes the room that is left. */
export const BigFolderNeedsYou: Story = {
  args: {
    ...bigFolderArgs,
    agentStates: {
      [thirdId]: { kind: "waiting", reason: "approval", detail: "Post 3 drafts to LinkedIn" },
      scout: { kind: "waiting", reason: "question", detail: "Which month should the report cover?" },
    },
  },
};

/** One set of live chats in both lists. Scroll either list or stop a task to change which marks are visible. */
function PairedChatActivity() {
  const [chats, setChats] = createSignal<ThreadItem[]>(
    Array.from({ length: 30 }, (_, index) => ({
      ...liveThread(`work-${index}`, `Workspace check ${index + 1}`, index + 1, { kind: "working" }),
      activity: AGENT_TASK_ACTIVITIES[index % AGENT_TASK_ACTIVITIES.length],
      phase: "working",
    })),
  );
  const stop = (id: string) =>
    setChats((rows) =>
      rows.map(
        (row): ThreadItem =>
          row.id === id ? { ...row, phase: "interrupted", status: { kind: "idle" }, activity: undefined } : row,
      ),
    );
  const [active, setActive] = createSignal("work-0");
  const side: SidebarAgentThreads = {
    ...liveAgentThreads,
    onOpen: (_, id) => setActive(id),
    openId: (id) => (id === "builder" ? active() : undefined),
    activity: (id) =>
      id !== "builder"
        ? []
        : chats().map((row) => ({
            id: row.id,
            title: row.title,
            activity: {
              step: row.activity,
              phase: row.phase ?? "idle",
              unread: false,
              eventAt: Date.parse(row.updatedAt),
            },
          })),
  };
  return (
    <div style={{ display: "flex", "justify-content": "space-between", height: "100vh", overflow: "auto" }}>
      <ChatSidebar
        {...args}
        agentStates={{}}
        activeAgentId="builder"
        agentThreads={side}
        activeThreads={{ ...workingChats.activeThreads, preference: () => ({}) }}
        onStopChat={(_, id) => stop(id)}
      />
      <div class="agent-sessions-story-panel" style={{ overflow: "auto", "flex-shrink": 0 }}>
        <AgentSessions
          sessions={chats()}
          archived={[]}
          activeId={active()}
          canStartNew
          activityKey={(id) => JSON.stringify([STORY_SERVERS.find((server) => server.active)?.id, "builder", id])}
          onOpen={setActive}
          onNew={fn()}
          onStop={stop}
          onArchive={fn()}
          onRestore={fn()}
        />
      </div>
    </div>
  );
}

export const ThirtyLiveChats: Story = {
  render: () => <SettledArgs>{() => <PairedChatActivity />}</SettledArgs>,
};
