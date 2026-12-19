import {
  type ChannelSummary,
  SIDEBAR_PEOPLE_SECTION_ID,
  SIDEBAR_UNASSIGNED_SECTION_ID,
  type SidebarLayoutSnapshot,
} from "@pokebots/contracts/ipc";
import type { AvatarMood } from "@pokebots/ui/bloub-avatar";
import { accountUsageProviderRows } from "@pokebots/ui/features/account/account-usage-view";
import type { ThreadItem, ThreadStatus } from "@pokebots/ui/features/conversation/threads/thread-types";
import type { Machine } from "@pokebots/ui/features/servers/MachinesPage";
import { Sidebar } from "@pokebots/ui/features/sidebar/Sidebar";
import { SidebarToggleButton, SidebarToggleProvider } from "@pokebots/ui/features/sidebar/SidebarToggle";
import type { SidebarThreadPhase } from "@pokebots/ui/features/sidebar/sidebar-thread-shelves";
import {
  type SidebarActiveThreads,
  type SidebarAgentState,
  type SidebarAgentThreads,
  sidebarShelfBotOpenMarker,
  sidebarSnoozeMarker,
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

/** The session shelves, as the app has them: each main chat takes its shelf from the state of its agent. */
const shelves: SidebarActiveThreads = {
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
  activeThreads: shelves,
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
          onTasks: () => setCurrent("tasks"),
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

/** The session shelves on top, then each folder with its bots and "No folder". Every folder is open at first. */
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
  args: { collapsedSectionIds: [`dock:open:${haloRxId}`] },
};

/** A snoozed agent is in "Snoozed" with the time left, and it stays in its folder. */
export const ActiveWithSnoozed: Story = {
  args: {
    agentStates: {
      [secondId]: { kind: "working" },
      builder: { kind: "working" },
      rebates: { kind: "unread", count: 1 },
      empiq: { kind: "unread", count: 3 },
      [firstId]: { kind: "unread", count: 2 },
    },
    agentMoods: { [secondId]: "working", builder: "working" },
    channels: [],
    collapsedSectionIds: [
      sidebarSnoozeMarker("writer", Date.now() + 3 * 24 * 60 * 60_000),
      sidebarSnoozeMarker("designer", Date.now() + 2 * 60 * 60_000),
    ],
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

/**
 * Bots with side threads: sessions stay collapsed by default behind a subtle `› N` indicator pill.
 * Hovering a bot previews its sessions quickly; clicking the bot or its indicator toggles them inline.
 */
export const LiveThreads: Story = {
  args: {
    agentStates: { builder: { kind: "working" }, [secondId]: { kind: "working" } },
    agentMoods: { builder: "working", [secondId]: "working" },
    channels: [],
    agentThreads: liveAgentThreads,
  },
};

const shelfThreadPhases = {
  working: "working",
  waiting: "waiting",
  failed: "failed",
  idle: "done",
  queued: "working",
  awaiting: "working",
} satisfies Record<ThreadStatus["kind"], SidebarThreadPhase>;

const threadShelves = {
  ...LiveThreads.args,
  activeThreads: {
    main: () => undefined,
    preference: (_serverId: string | undefined, agentId: string, threadId: string) => {
      if (threadId === "main" && settledAgentIds.has(agentId)) return { settledAt: Date.now() };
      if (threadId === "b-mobile") return { pinned: true };
      if (threadId === "b-logs") return { snoozed: { at: Date.now(), until: Date.now() + 3_600_000 } };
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
          phase: shelfThreadPhases[thread.status.kind],
          reconnecting: thread.id === "b-cloud",
          eventAt: Date.parse(thread.updatedAt),
          unread: (thread.unread ?? 0) > 0,
        },
      })),
  },
} satisfies Story["args"];

export const ThreadShelves: Story = { args: threadShelves };
export const ThreadShelvesOnPhone: Story = { args: { ...threadShelves, largeTitle: true } };

/**
 * The whole list: Pinned, Needs you, Working, Done and Snoozed with the folder of each row, then the
 * folders. The settled sessions show only under their bot.
 */
export const UnifiedList: Story = {
  args: {
    ...threadShelves,
    agentStates,
    agentMoods,
    channels,
    collapsedSectionIds: [sidebarSnoozeMarker("empiq", Date.now() + 2 * 60 * 60_000)],
  },
};

/** No folders: the shelves, then "No folder". */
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
  /** Pins one bot's sessions in mixed states, opens its group, and selects one session. */
  groupedShelf?: boolean;
}) {
  const machines = () => props.machines ?? storyMachines;
  const [filter, setFilter] = createSignal<string | null>(props.filter ?? null);
  const [open, setOpen] = createSignal<string[]>(props.groupedShelf ? groupedShelfOpen : []);
  const grouped = props.groupedShelf
    ? {
        agentThreads: groupedShelfThreads,
        activeThreads: groupedShelfActive,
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
      collapsedSectionIds={props.groupedShelf ? open() : args.collapsedSectionIds}
    />
  );
}

/** One bot with pinned sessions in each state: Needs you, Working, Idle and Done. */
const groupedShelfSessions: ThreadItem[] = [
  liveThread("g-progress", "Sub-agent progress", 3, { kind: "waiting", reason: "question" }),
  { ...liveThread("g-layouts", "Thread layouts", 5, { kind: "working" }), progress: "Comparing designs" },
  liveThread("g-sync", "Multi-device sync", 8, { kind: "working" }),
  liveThread("g-islet", "Isletbar verification", 40, { kind: "idle" }),
  liveThread("g-mac", "Mac build checks", 2 * 60, { kind: "idle" }),
];
const groupedShelfPhases: Record<string, SidebarThreadPhase> = {
  "g-progress": "waiting",
  "g-layouts": "working",
  "g-sync": "working",
  "g-islet": "idle",
  "g-mac": "done",
};
const groupedShelfThreads: SidebarAgentThreads = {
  threads: (agentId) => (agentId === "builder" ? groupedShelfSessions : []),
  openId: (agentId) => (agentId === "builder" ? "g-layouts" : undefined),
  load: fn(),
  onOpen: fn(),
  onNew: fn(),
  activity: (agentId) =>
    agentId === "builder"
      ? groupedShelfSessions.map((thread) => ({
          id: thread.id,
          title: thread.title,
          activity: {
            phase: groupedShelfPhases[thread.id] ?? "idle",
            eventAt: Date.parse(thread.updatedAt),
            unread: false,
          },
        }))
      : [],
};
const groupedShelfActive: SidebarActiveThreads = {
  main: () => undefined,
  preference: (_serverId, agentId, threadId) =>
    agentId === "builder" && threadId.startsWith("g-") ? { pinned: true } : {},
  update: fn(),
  reconnecting: () => false,
};
const groupedShelfOpen = [sidebarShelfBotOpenMarker("pinned", JSON.stringify(["local", "builder"]))];

/** Every machine: the session shelves on top, then the folders of each machine and "No folder". */
export const AllMachines: Story = {
  render: () => <SettledArgs>{() => <AllMachinesSidebar />}</SettledArgs>,
};

export const AllMachinesWithThreads: Story = {
  render: () => <SettledArgs>{() => <AllMachinesSidebar withThreads />}</SettledArgs>,
};

/**
 * A grouped bot in a shelf, open, with one session selected: the session rows show the quiet state
 * mark, a 16px title, a state word (Needs you, Idle, Working, Done), and the progress line of the
 * selected session.
 */
export const AllMachinesGroupedShelf: Story = {
  render: () => <SettledArgs>{() => <AllMachinesSidebar groupedShelf />}</SettledArgs>,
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
  collapsedSectionIds: [`dock:open:${developmentId}`],
  // Every chat is settled, so only the folders show.
  activeThreads: { ...shelves, preference: () => ({ settledAt: Date.now() }) },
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

const collapsedTreeProjectsId = "66666666-6666-4666-8666-666666666661";
const collapsedTreeAgents = [
  ["builder", "Builder", "Sidebar tree update is ready.", 3],
  ["writer", "Writer", "Release notes draft is ready.", 8],
  ["designer", "Designer", "Icon spacing looks clean.", 18],
].map(([id, name, preview, minutes], index) => ({
  ...requireFixture(STORY_AGENTS[index % STORY_AGENTS.length], "Story agent"),
  id: String(id),
  name: String(name),
  title: "",
  threadId: `thread-${String(id)}`,
  avatarSeed: String(id),
  preview: String(preview),
  updatedAt: minutesAgo(Number(minutes)),
}));

const collapsedTreeLayout: SidebarLayoutSnapshot = {
  revision: 1,
  sections: [{ id: collapsedTreeProjectsId, name: "Projects" }],
  order: [SIDEBAR_PEOPLE_SECTION_ID, collapsedTreeProjectsId, SIDEBAR_UNASSIGNED_SECTION_ID],
  agentAssignments: { builder: collapsedTreeProjectsId, writer: collapsedTreeProjectsId },
  agentOrder: [],
};

const collapsedTreeThreads: Record<string, ThreadItem[]> = {
  builder: [
    liveThread("bt-1", "Keep trees collapsed", 4, { kind: "idle" }),
    liveThread("bt-2", "Keyboard focus check", 14, { kind: "idle" }),
    liveThread("bt-3", "State persistence", 29, { kind: "idle" }),
  ],
  writer: [
    liveThread("wt-1", "Release notes", 6, { kind: "idle" }, 1),
    liveThread("wt-2", "Changelog review", 21, { kind: "idle" }),
  ],
};

function BotTreesDefaultCollapsedDemo() {
  const [compact, setCompact] = createSignal(false);
  const [active, setActive] = createSignal("builder");
  const [collapsed, setCollapsed] = createSignal<string[]>([]);
  const toggleSection = (sectionId: string) =>
    setCollapsed((current) =>
      current.includes(sectionId) ? current.filter((id) => id !== sectionId) : [...current, sectionId],
    );
  const sampleThreads: SidebarAgentThreads = {
    threads: (agentId) => collapsedTreeThreads[agentId] ?? [],
    openId: () => undefined,
    load: fn(),
    onOpen: fn(),
    onNew: fn(),
    activity: (agentId) =>
      (collapsedTreeThreads[agentId] ?? []).map((thread) => ({
        id: thread.id,
        title: thread.title,
        activity: {
          phase: "done" as const,
          eventAt: Date.parse(thread.updatedAt),
          unread: (thread.unread ?? 0) > 0,
        },
      })),
  };
  return (
    <SidebarToggleProvider
      value={() => ({
        closed: compact(),
        onToggle: () => setCompact((was) => !was),
      })}
    >
      <div style={{ display: "flex", height: "100vh", background: "var(--openbot-bg-window)" }}>
        <div class="app-frame" style={{ width: compact() ? "80px" : "300px", height: "100vh", flex: "none" }}>
          <Sidebar
            {...args}
            serverName="Sample Workspace"
            agents={collapsedTreeAgents}
            activeAgentId={active()}
            onSelectAgent={setActive}
            agentStates={{ writer: { kind: "unread", count: 1 } }}
            agentMoods={{}}
            channels={[]}
            layout={collapsedTreeLayout}
            collapsedSectionIds={collapsed()}
            onToggleSection={toggleSection}
            compact={compact()}
            onExpand={() => setCompact(false)}
            agentThreads={sampleThreads}
            activeThreads={{
              main: (agentId) =>
                agentId === "designer"
                  ? undefined
                  : {
                      phase: "done",
                      eventAt: Date.now() - (agentId === "builder" ? 180_000 : 480_000),
                      unread: agentId === "writer",
                    },
              preference: (_serverId, agentId) => (agentId === "designer" ? { settledAt: Date.now() } : {}),
              update: fn(),
              reconnecting: () => false,
            }}
            pages={storySidebarPages({
              usageRows,
              onCollapse: () => setCompact(true),
            })}
          />
        </div>
        <div style={{ padding: "12px", display: "flex", "align-items": "flex-start" }}>
          <SidebarToggleButton />
        </div>
      </div>
    </SidebarToggleProvider>
  );
}

/**
 * Sample workspace proving bot conversation trees start collapsed in both shelves and folders,
 * toggle only on explicit click, keep unread state visible, and survive hiding and reopening.
 */
export const BotTreesDefaultCollapsed: Story = {
  render: () => <SettledArgs>{() => <BotTreesDefaultCollapsedDemo />}</SettledArgs>,
};
