import type {
  AvatarColor,
  AvatarHue,
  ChannelSummary,
  DirectThreadSummary,
  HiddenAgent,
  SidebarLayoutAction,
  SidebarLayoutSnapshot,
  TeamPresenceMember,
} from "@pokebots/contracts/ipc";
import type { AppTextKey } from "@pokebots/i18n";
import type { JSX } from "@solidjs/web";
import type { AvatarMood } from "../../bloub-avatar";
import type { AgentProfile } from "../../data";
import type { ThreadItem } from "../conversation/threads/thread-types";
import type { Machine } from "../servers/MachinesPage";
import type { ServerMenuProps } from "../servers/ServerMenu";
import type { SidebarPages } from "./sidebar-pages";
import type { SidebarPinnedItem } from "./sidebar-pins";
import type { SidebarThreadActivity, SidebarThreadPreference, SidebarWaitReason } from "./sidebar-thread-shelves";

/**
 * What the sidebar is, as data. These live apart from `Sidebar.tsx` because
 * nine of this feature's modules - the drag engine, the filtering, the scope
 * and every store - name one of these types and none of them render anything.
 * Reading them from the entry component made the pure logic depend on the whole
 * view to borrow a name.
 */
/**
 * What the main area shows for the chat picked in the list: its conversation, or its routines. The
 * list itself is the same in both.
 */
export type SidebarView = "agents" | "routines";

/**
 * The "Hidden" group is not a section of the layout, and it is collapsed by default. Its id in
 * `collapsedSectionIds` therefore records that the user opened it, not that the user collapsed it.
 * The colon keeps it apart from the section ids that the layout makes.
 */
export const SIDEBAR_HIDDEN_GROUP_OPEN_ID = "hidden-agents:open";

/**
 * The folders of the chat sidebar open and close one by one, and every folder is open by default. Each
 * closed folder is saved in `collapsedSectionIds` as `dock:closed:<section id>`. "No folder" is the
 * unassigned section. The colon keeps these ids apart from the section ids that the layout makes.
 * Older versions saved the open folders as `dock:open:<section id>` and `dock:none`, and also
 * `dock:view:folders`, `dock:done`, `dock:snoozed` and `dock:open:dock:working`. Nothing reads them
 * now, so an old "all closed" state does not hide the bots. The values stay in the storage.
 */
export const SIDEBAR_DOCK_CLOSED_PREFIX = "dock:closed:";
// Older versions also saved `threads:open:…`, `tree:open:…`, `shelf-bot:open:…`, `thread-shelf:…`,
// `lanes:…` and `dock:snooze:…` in `collapsedSectionIds`. Nothing reads them now.

/**
 * How the list orders the chats in the sections. Pins and "Needs you" come first in each order, and
 * none of them changes the saved `agentOrder`.
 * - `manual`: the saved order of the layout.
 * - `recent`: each section shows its unread chats first, then the others, both by last activity
 *   (most recent first). Chats do not drag in this order, because the order is not manual.
 * - `unread-group`: unread chats leave their section for an "Unread" group under "Needs you", and go
 *   back to their place when they are read.
 * - `unread-first`: each section shows its unread chats first, then the others, both by last
 *   activity. Chats do not drag in this order, because the order is not manual.
 *
 * Neither unread order moves a muted agent (`mutedAgentIds`): it stays in its place with its badge.
 */
export type SidebarChatOrder = "manual" | "recent" | "unread-group" | "unread-first";

export const SIDEBAR_CHAT_ORDERS = [
  "manual",
  "recent",
  "unread-group",
  "unread-first",
] as const satisfies readonly SidebarChatOrder[];

/** The name of each order, in the sidebar menu and in Settings. */
export const SIDEBAR_CHAT_ORDER_LABEL = {
  manual: "sidebar.order.manual",
  recent: "sidebar.order.recent",
  "unread-group": "sidebar.order.unreadGroup",
  "unread-first": "sidebar.order.unreadFirst",
} as const satisfies Record<SidebarChatOrder, AppTextKey>;

/** Where an agent row of the "All machines" view lives: its server, and the agent's own id there. */
export interface SidebarSharedRooms {
  invitations: { id: string; roomName: string; fromName: string }[];
  onOpenInvitation: (invitationId: string) => void;
  /** "New shared room", with one bot already chosen when it starts from that bot. */
  onCreate: (agentId?: string) => void;
  /**
   * Whether a room can start from this bot row. Set in the "All machines" view, where each bot has its own
   * server. Without it, the view has no such item.
   */
  canCreateWith?: ((agentId: string) => boolean) | undefined;
  onLeave: (channelId: string) => void;
}

export interface SidebarMachineAgentRef {
  serverId: string;
  agentId: string;
  /** The row still shows the last state received from the server. */
  reconnecting?: boolean | undefined;
  /** The server is offline: the row shows grey and says so. */
  offline?: boolean | undefined;
}

/** What a machine of the "All machines" view holds for the user: a chat that waits, or one that is unread. */
export type SidebarMachineAttention = "waiting" | "unread";

/**
 * The "All machines" view of the chat sidebar: the chats of every server in one list, with "Needs you"
 * on top and "Working", the folders and "Settled" in the dock, and a row of chips that shows one
 * machine or all of them. The caller merges the agents, their states and the folders of the chosen
 * machines into `agents`, `agentStates`, `agentMoods` and `layout`. Channels, pins and people belong
 * to one server, so the view has none of them.
 */
/**
 * The machine chips over the chat list: "All", then one chip per machine. They show in every view
 * while the user has more than one machine: "All" opens the "All machines" view, and a machine opens
 * that machine's own chat list.
 */
export interface SidebarMachineChipsProps {
  /** The machines in the order of the server menu. */
  machines: readonly Machine[];
  /** The chosen chip: a machine id, or null for "All". */
  chosen: string | null;
  /** What each machine holds for the user, for the chip's dot. A machine with nothing has no entry. */
  attention: Readonly<Record<string, SidebarMachineAttention>>;
  onChoose: (serverId: string | null) => void;
}

export interface SidebarAllMachines {
  /** The servers in the order of the server menu, for the chips and the notices. */
  machines: readonly Machine[];
  /** The server that the window has open. Its agents show with their full rows and menus. */
  activeServerId: string;
  /** The machine that the list shows, or null for all of them. */
  filter: string | null;
  onFilterChange: (serverId: string | null) => void;
  /** What each machine holds for the user. A machine with nothing has no entry. */
  attention: Readonly<Record<string, SidebarMachineAttention>>;
  /** The server and own id of each agent row, by row id. */
  agentServers: ReadonlyMap<string, SidebarMachineAgentRef>;
  /** The server and own id of each shared room row, by row id. */
  channelServers?: ReadonlyMap<string, { serverId: string; channelId: string }> | undefined;
  /** The servers that have each folder, by folder id: folders with the same name show as one. */
  sectionServers: ReadonlyMap<string, readonly string[]>;
  /** Servers that are online and accept sidebar layout edits (`sidebar-layout`). */
  mutableServerIds?: ReadonlySet<string> | undefined;
  /** Servers that support nested folders (`sidebar-folders-v1`). */
  foldersSupportedServerIds?: ReadonlySet<string> | undefined;
  /** Opens the chat of an agent on its server, and switches to that server first when needed. */
  onOpenAgent: (serverId: string, agentId: string) => void;
  /** Connects to a server again, or reads its agents again. */
  onRetry: (serverId: string) => void;
  /** Opens the new agent form of a server. New asks for the server, as no server is the one open in the view. */
  /** The web client asks for the computer of a new agent in New. Without it, New opens the form at once. */
  onCreateAgent?: ((serverId: string) => void) | undefined;
}

/** True when the order sorts the chats of each section itself, so a chat cannot keep a dropped place. */
export function sidebarChatOrderSortsSections(order: SidebarChatOrder | undefined): boolean {
  return order === "recent" || order === "unread-first";
}

export interface SidebarProps {
  /** The switch over the list is shown only when the caller handles `onViewChange`. */
  view?: SidebarView | undefined;
  onViewChange?: ((view: SidebarView) => void) | undefined;
  deleteSupported?: boolean | undefined;
  marketplaceSupported?: boolean | undefined;
  channels?: ChannelSummary[] | undefined;
  deletedChannels?: ChannelSummary[] | undefined;
  activeChannelId?: string | null | undefined;
  onSelectChannel?: ((channelId: string) => void) | undefined;
  showingArchivedChannels?: boolean | undefined;
  onToggleArchivedChannels?: (() => void) | undefined;
  onCreateChannel?: (() => void) | undefined;
  /** "Join a shared channel": an invite link to a room that other servers share. */
  onJoinSharedChannel?: (() => void) | undefined;
  /** Present only on a server with shared rooms that this reader owns. */
  sharedRooms?: SidebarSharedRooms | undefined;
  /** Marks every agent chat and channel read. The free-area menu offers it while `hasUnread` is set. */
  onMarkAllRead?: (() => void) | undefined;
  hasUnread?: boolean | undefined;
  onEditChannel?: ((channelId: string) => void) | undefined;
  onDeleteChannel?: ((channelId: string) => Promise<void>) | undefined;
  /** Brings a deleted channel back to the list. Without it, a row in Deleted channels has no menu. */
  onRestoreChannel?: ((channelId: string) => void) | undefined;
  serverName: string;
  /**
   * Shows the server name as a large title at the top of the chat list, as the iOS home screen does.
   * It scrolls with the list, and the top row then shows the name small. The web client sets it on a
   * phone.
   */
  largeTitle?: boolean | undefined;
  /** Opens the list of servers from the large title. Without it, the title is plain text. */
  onOpenServers?: (() => void) | undefined;
  /** The "All machines" view. With it, the chat list shows the agents of every server, with machine chips. */
  /** The machine chips over the chat list. Set while the user has more than one machine. */
  machineChips?: SidebarMachineChipsProps | undefined;
  allMachines?: SidebarAllMachines | undefined;
  onOpenServerSettings?: ((trigger: HTMLElement) => void) | undefined;
  /** The desktop server menu. Without it, the server name opens the server settings. */
  serverMenu?: Omit<ServerMenuProps, "serverName" | "compact"> | undefined;
  /**
   * Back and Forward between the chats this window opened. The top bar shows the two arrows only when
   * it is set. `back` and `forward` name the chat that each arrow opens, or are null when there is none.
   */
  chatHistory?: SidebarChatHistory | undefined;
  /** A new Pokebots version of the server. The header shows a button that opens its update. */
  serverUpdate?: { version: string; running: boolean; onOpen: () => void } | undefined;
  /**
   * Servers reconnecting on their own. The top bar shows a cloud and the count, and a click retries
   * them. The chat pane shows no banner for these.
   */
  reconnect?: { count: number; name: string; onRetry: () => void } | undefined;
  /** Content at the end of the top bar, after its buttons. The desktop dev build puts the worktree branch here. */
  topbarDetail?: JSX.Element | undefined;
  agents: AgentProfile[];
  activeAgentId: string;
  showPeople?: boolean | undefined;
  people: TeamPresenceMember[];
  directThreads: DirectThreadSummary[];
  activeDirectMemberId: string | null;
  agentStates: Record<string, SidebarAgentState>;
  /** The wait of each channel that waits for the user, from `sidebarChannelWaits`. A missing entry does not wait. */
  channelWaits?: Record<string, SidebarChannelWait> | undefined;
  /** The channel rows come from a saved frame, which holds no last message. A row with none shows no preview and no time. */
  channelPreviewsPending?: boolean | undefined;
  /** The face each agent wears, from `computeAgentAvatarMoods`. A missing entry rests. */
  agentMoods: Record<string, AvatarMood>;
  layout: SidebarLayoutSnapshot;
  layoutMutable?: boolean | undefined;
  /** How the list orders the chats. The default is `manual`. */
  chatOrder?: SidebarChatOrder | undefined;
  /** Saves the user's choice of order. Without it, the list menu has no "Sort chats" item. */
  onChatOrderChange?: ((order: SidebarChatOrder) => void) | undefined;
  /**
   * The saved order of the top folders, "No folder" and Settled on this device, from
   * `onTopOrderChange`. Empty, or with ids that are gone, it is completed by `sidebarTopOrder`.
   */
  topOrder?: readonly string[] | undefined;
  /** Saves that order. Without it, "No folder" and Settled keep their first places. */
  onTopOrderChange?: ((order: string[]) => void) | undefined;
  collapsedSectionIds: string[];
  onMutateLayout: (action: SidebarLayoutAction) => Promise<void>;
  /**
   * Whether this server keeps folders in folders (`sidebar-folders-v1`). Without it, a folder cannot go
   * into another folder, and the menu has no items to put it there.
   */
  foldersSupported?: boolean | undefined;
  /** Whether this server can copy a section with its agents. Without it, the section menu has no duplicate item. */
  sectionDuplicateSupported?: boolean | undefined;
  duplicatingSectionIds?: ReadonlySet<string> | undefined;
  onDuplicateSection?: ((sectionId: string) => Promise<void>) | undefined;
  onToggleSection: (sectionId: string) => void;
  pinnedItems: SidebarPinnedItem[];
  peopleOrder: string[];
  onPin: (item: SidebarPinnedItem) => void;
  onUnpin: (item: SidebarPinnedItem) => void;
  onReorderPinned: (items: SidebarPinnedItem[]) => void;
  onReorderPeople: (memberIds: string[]) => void;
  onSelectAgent: (agentId: string) => void;
  /**
   * Called when the pointer goes down on an agent row, a moment before the click that opens it. A client
   * whose host is far away can start reading the conversation here. It must not change the selection.
   */
  onPrefetchAgent?: ((agentId: string) => void) | undefined;
  onSelectPerson: (memberId: string) => void;
  onPreloadDirectConversation?: (() => void) | undefined;
  /** Whether this server currently accepts new agents. Desktop keeps the default enabled. */
  createSupported?: boolean | undefined;
  onCreateAgent: () => void;
  onEditAgent: (agentId: string) => void;
  /** Copies a shareable deep link to this agent. Missing when deep-link copying is unavailable. */
  onCopyAgentLink?: ((agentId: string) => void) | undefined;
  /** Copies a shareable deep link to this channel. Missing when deep-link copying is unavailable. */
  onCopyChannelLink?: ((channelId: string) => void) | undefined;
  duplicateSupported?: boolean | undefined;
  duplicatingAgentIds?: ReadonlySet<string> | undefined;
  onDuplicateAgent?: ((agentId: string) => Promise<void>) | undefined;
  onDeleteAgent: (agentId: string) => Promise<void>;
  /**
   * The agents that a user hid on this server (`agent-hidden-v1`). They leave their sections and the
   * pinned strip, and show in the "Hidden" group at the end of the list. Each one keeps its section
   * and its pin for a restore.
   */
  userHiddenAgents?: HiddenAgent[] | undefined;
  /**
   * The host keeps a hidden agent at work (`agent-hidden-work`). A hidden agent that waits for the
   * user then shows in "Needs you", and a row of the "Hidden" group shows the state of its agent.
   * Without it the host stops a hidden agent, so each row shows the date of the hide instead.
   */
  userHiddenAgentsWork?: boolean | undefined;
  /**
   * The agents whose own chat or side threads have unread replies. Their menu offers Mark read; the
   * menu of the other agents offers Mark unread.
   */
  unreadAgentIds?: ReadonlySet<string> | undefined;
  /** Marks the chat and the side threads of an agent read. Without it, the agent menu shows no read item. */
  onMarkAgentRead?: ((agentId: string) => void) | undefined;
  /** Marks the newest reply of an agent unread. Without it, the agent menu shows no unread item. */
  onMarkAgentUnread?: ((agentId: string) => void) | undefined;
  /**
   * The agents that the user muted: their own notification level for the agent is "nothing"
   * (`agent-notification-levels-v1`). Their menu offers Unmute.
   */
  mutedAgentIds?: ReadonlySet<string> | undefined;
  /**
   * Mutes an agent for the user on all of their devices, or gives the agent the server level again.
   * Without it, such as on a host that keeps no levels, the agent menu shows no mute item.
   */
  onSetAgentMuted?: ((agentId: string, muted: boolean) => void) | undefined;
  /** Hides an agent. Without it, the agent menu shows no hide item. */
  onHideAgent?: ((agentId: string) => void) | undefined;
  /** Puts a hidden agent back in its section. Without it, a hidden agent's menu shows no restore item. */
  onRestoreAgent?: ((agentId: string) => void) | undefined;
  /**
   * Stops the running turn of a chat on the server in view: `main` for the agent's own chat, else a side
   * thread. Without it, the cards of the Working section have no Stop.
   */
  onStopChat?: ((agentId: string, threadId: string) => void) | undefined;
  /**
   * Adds a handler for a keyboard shortcut of the list while it shows, and returns its removal. The
   * handler returns false when it has nothing to do, so the key does its usual job.
   */
  onShortcut?: ((command: SidebarShortcut, run: () => boolean) => () => void) | undefined;
  /** Opens the agent's chat with a new thread. Without it, such as on a host without threads, the agent menu shows no new thread item. */
  onNewAgentThread?: ((agentId: string) => void) | undefined;
  /** The side threads of the agents, under their rows and in a card. Without it, such as on a host without threads, the rows show none. */
  agentThreads?: SidebarAgentThreads | undefined;
  /** Agent rows that still show the state received before a reconnect or reload. */
  reconnectingAgentIds?: ReadonlySet<string> | undefined;
  /** Opens the agent's chat in a window of its own. Without it, the agent menu shows no window item. */
  onOpenAgentWindow?: ((agentId: string) => void) | undefined;
  /** The agents whose chat is open in a window of its own. Their rows show a window mark. */
  windowAgentIds?: ReadonlySet<string> | undefined;
  compact: boolean;
  /** The pages, the provider usage and the account switch, in the footer and its menus. */
  pages: SidebarPages;
  /** A card under the chat list, such as an announcement. The compact sidebar has no room for it. */
  footer?: JSX.Element;
  onExpand: () => void;
  /** Closes the sidebar. With it, the top row of the expanded sidebar shows the sidebar toggle. */
  onCollapse?: (() => void) | undefined;
  /** Opens the global search. The search field and the compact search button both call it. */
  onOpenSearch: () => void;
  onOpenMarketplace: () => void;
  /** The agents are still on their way, so an empty list says that it connects rather than that it is empty. */
  agentsConnecting?: boolean | undefined;
  /**
   * The thread lanes: "Needs you" and "Working" list each thread of each agent, and "Agents" lists each
   * agent once. Without it, the list shows the sections of the layout, as before.
   */
  threadLanes?: SidebarThreadLanes | undefined;
  activeThreads?: SidebarActiveThreads | undefined;
  emptyAction?:
    | {
        label: string;
        avatarSeed: string;
        avatarHue: AvatarHue | null;
        avatarColor: AvatarColor | null;
        onSelect: () => void;
      }
    | undefined;
}

/**
 * The side threads of the agents. The bot list shows the latest under each row and a chevron shows them
 * all, and a longer hover on the row shows them in a card with a new thread item.
 */
/** The shortcuts of the list: ⌘⇧S settles the open chat, ⌘⇧H snoozes it, ⌘Z undoes the last settle or snooze. */
export type SidebarShortcut = "settleChat" | "snoozeChat" | "undoSettle";

export interface SidebarThreadPreferenceUpdate {
  serverId: string | undefined;
  agentId: string;
  threadId: string;
  patch: SidebarThreadPreference;
}

export interface SidebarActiveThreads {
  main: (agentId: string) => SidebarThreadActivity | undefined;
  preference: (serverId: string | undefined, agentId: string, threadId: string) => SidebarThreadPreference;
  /**
   * Takes the change whatever the state of the server: it keeps the change for a server that does not
   * answer. So the list has no rows that a member cannot settle, and it must not hide the action.
   */
  update: (serverId: string | undefined, agentId: string, threadId: string, patch: SidebarThreadPreference) => void;
  updateMany?: ((entries: readonly SidebarThreadPreferenceUpdate[]) => void) | undefined;
  reconnecting: (serverId: string | undefined) => boolean;
}

export interface SidebarAgentThreads {
  /** The side threads of an agent for the Working and Settled sections, the closed ones included. */
  activity?:
    | ((
        agentId: string,
      ) => readonly { id: string; title: string; activity: SidebarThreadActivity; closed?: boolean | undefined }[])
    | undefined;
  /** The side threads of an agent that are not archived, the latest first. Empty until `load` reads them. */
  threads: (agentId: string) => readonly ThreadItem[];
  /** The side thread that the open chat of this agent shows, if any. */
  openId: (agentId: string) => string | undefined;
  /** Reads the threads of an agent. The sidebar calls it when the pointer comes to the row and when the list opens. */
  load: (agentId: string) => void;
  /** Opens the agent's chat on a side thread. */
  onOpen: (agentId: string, threadId: string) => void;
  /** Opens the agent's chat with a new thread. Without it, the card has no new thread item. */
  onNew?: ((agentId: string) => void) | undefined;
}

export interface SidebarChatHistory {
  back: { name: string } | null;
  forward: { name: string } | null;
  /** The keys of each arrow, as the tooltip shows them, such as "⌘[". */
  keys: { back: string; forward: string };
  onBack: () => void;
  onForward: () => void;
}

export type SidebarRoutinePhase = "running" | "queued" | "failed";

export type { SidebarWaitReason } from "./sidebar-thread-shelves";

export type SidebarAgentState =
  /** `detail` is the question or the command, for the row tooltip. `null` when there is none. */
  | { kind: "waiting"; reason: SidebarWaitReason; detail: string | null }
  | { kind: "working" }
  | { kind: "responded" }
  /** `count` is the unread replies of the agent's chat. 0: only its side threads have unread replies. */
  | { kind: "unread"; count: number }
  | { kind: "routine"; phase: SidebarRoutinePhase; count: number }
  /** The provider plan is spent, so the queue waits. `resetsAt` is in epoch seconds, `null` when unknown. */
  | { kind: "limited"; resetsAt: number | null };

/** What a channel waits for. Its row shows it in "Needs you" the same way an agent row does. */
export type SidebarChannelWait = Extract<SidebarAgentState, { kind: "waiting" }>;

/** A pin paired with the chat it names, so the pinned strip renders the same two kinds the list does. */
export type ResolvedPinnedItem = { ref: SidebarPinnedItem; chat: SidebarChatItem };

/**
 * A row inside a section. Agents and channels share the sidebar layout - one order, one set of
 * section assignments - so the list, the grouping and the drag pipeline carry them as one type and
 * only the row component asks which kind it has.
 */
export type SidebarChatItem =
  | { kind: "agent"; id: string; agent: AgentProfile }
  | { kind: "channel"; id: string; channel: ChannelSummary };

/** A thread that needs the user or works. A thread with any other state is not in the lanes. */
export interface SidebarThreadEntry {
  agentId: string;
  /** `main` for the agent's own chat, else the id of the side thread. */
  threadId: string;
  /** The title of the side thread. Null for the agent's own chat. */
  title: string | null;
  state: Extract<SidebarAgentState, { kind: "waiting" | "working" }>;
  reconnecting?: boolean | undefined;
  /** The last change of the thread, as an ISO time. Null when unknown. */
  updatedAt: string | null;
}

export interface SidebarThreadLanes {
  threads: readonly SidebarThreadEntry[];
  /** The thread on screen, from `threadTabKey`. Null while no agent chat is on screen. */
  activeKey: string | null;
  /** The agents whose own chat has a reply that the user did not read. */
  unreadAgentIds: ReadonlySet<string>;
  /** Shows the agent's chat with the thread open. */
  onOpenThread: (agentId: string, threadId: string) => void;
}
