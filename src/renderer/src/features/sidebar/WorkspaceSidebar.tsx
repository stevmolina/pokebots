import type { ChatWindowTarget, SidebarLayoutAction } from "@pokebots/contracts/ipc";
import { chatQueueWait } from "@pokebots/contracts/ipc";
import { AGENT_NOTIFICATION_LEVELS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-notification-levels-v1";
import { CONVERSATION_UNREAD_FROM_CAPABILITY } from "@pokebots/contracts/team-protocol/conversation-unread-from-v1";
import { AGENT_HIDDEN_CAPABILITY } from "@pokebots/contracts/team-protocol/current";
import { THREAD_SETTLEMENT_CAPABILITY } from "@pokebots/contracts/team-protocol/thread-settlement-v1";
import { ownChats, shownChatKey } from "@pokebots/team-client/chat-lineage";
import { toast } from "@pokebots/ui";
import { compareThreadItems, sideThreadItem } from "@pokebots/ui/features/conversation/threads/thread-items";
import { MAIN_THREAD_ID } from "@pokebots/ui/features/conversation/threads/thread-types";
import { Sidebar } from "@pokebots/ui/features/sidebar/Sidebar";
import { sidebarChannelWaits } from "@pokebots/ui/features/sidebar/sidebar-agent-states";
import { type SidebarPinnedItem, sidebarPinnedItemKey } from "@pokebots/ui/features/sidebar/sidebar-pins";
import type { SidebarAgentThreads, SidebarAllMachines } from "@pokebots/ui/features/sidebar/sidebar-types";
import { teamMemberName } from "@pokebots/ui/features/team/TeamPersonAvatar";
import { useText } from "@pokebots/ui/text";
import { createEffect, createMemo, createSignal, onSettled } from "solid-js";
import { appPort } from "../../app-port";
import { type ChatHistoryEntry, chatHistoryKeys } from "../../chat-history";
import { useLayout } from "../../layout";
import { DirectConversation } from "../../lazy-views";
import { useNavigation } from "../../navigation";
import { usePlatform } from "../../platform";
import { useTurns } from "../../turns";
import { useAuth } from "../account/account-context";
import { useAgentTasks } from "../agent-tasks/agent-tasks-context";
import { useAgentThreads } from "../agent-threads/agent-threads-context";
import { raisedTaskWaits, type ThreadWaits, withRaisedWait } from "../agent-threads/conversation-threads";
import { sidebarAgentThreads, sidebarSessionItems } from "../agent-threads/sidebar-agent-threads";
import { useAgentActions } from "../agents/agent-actions";
import { createAgentActivity } from "../agents/agent-activity";
import { useAgents } from "../agents/agents-context";
import { useChannels } from "../channels/channels-context";
import { ComputerActivityRows } from "../computer-use/ComputerActivity";
import {
  buildComputerActivityAvatarLookup,
  type ComputerActivity,
  resolveComputerActivityAvatar,
} from "../computer-use/computer-activity";
import { backgroundWorkKey } from "../conversation/background-work-key";
import { useConversation } from "../conversation/conversation-context";
import { useDirectMessages } from "../conversation/direct-messages-context";
import { copyEntityLink } from "../links/copy-entity-link";
import { readOwnRoomsProfile } from "../rooms/rooms-port";
import { useAllMachines } from "../servers/all-machines-context";
import { mergeAllMachinesSidebar, resolveAllMachinesLayoutAction } from "../servers/all-machines-sidebar";
import { useOpenMachineAgent } from "../servers/machine-agent-open";
import { useServerActions } from "../servers/server-actions";
import {
  serverAnswersCapabilities,
  serverRoleCanAdminister,
  serverSupportsCapability,
} from "../servers/server-capabilities";
import { useServerScope } from "../servers/server-scope";
import { useServerSettings } from "../servers/server-settings";
import { serverUpdateBadge, showServerUpdate } from "../servers/server-update-flow";
import { useServers } from "../servers/servers-context";
import { useSettings } from "../settings/settings-context";
import { createAllMachinesRoomRows } from "../shared-rooms/all-machines-room-rows";
import { createSidebarRoomsCode, sidebarSharedRooms } from "../shared-rooms/sidebar-shared-rooms";
import { onShortcutCommand } from "../shortcuts/shortcut-commands";
import { usePresence } from "../team/team-context";
import { useWindowPage } from "../window/window-page-context";
import { useWorkspaceSidebarPages } from "../window/workspace-sidebar-pages";
import { useCustomSidebarThreadLanes } from "./custom-sidebar-thread-lanes";
import { DevWorktreeLabel } from "./DevWorktreeLabel";
import { mainMessageTime } from "./main-message-times";
import { createSidebarAlertCards, SidebarAlertCards } from "./SidebarAlertCards";
import { ServerUpgradeOffer } from "./server-upgrade-offer";
import { createActiveThreadPreferences, sidebarMainThreadActivity } from "./sidebar-active-threads";
import { useSidebar } from "./sidebar-context";
import { sidebarPort } from "./sidebar-port";
import { createServerThreadSettlement } from "./sidebar-thread-settlement";
import { ALL_MACHINES_VIEW, createSidebarTopOrders } from "./sidebar-top-orders";

/**
 * The list of Agents and people. It reads the most domains of any pane, and every
 * one of them for the same reason: a sidebar row shows who exists, who is
 * working, who has replied and who is pinned, which is four domains before any
 * of the actions on the row context menu.
 *
 * `peopleEnabled` arrives as a prop because the shell already computes it to
 * decide which pane renders. Deriving it a second time here would let the two
 * answers disagree for a frame.
 */
export function WorkspaceSidebar(props: {
  /** The joined servers that act on this computer. */
  computerActivity: ComputerActivity;
  peopleEnabled: boolean;
  /** Servers reconnecting on their own. Empty hides the toolbar count. */
  reconnect: readonly { id: string; name: string }[];
  onRetryReconnect: () => void;
}) {
  const { t } = useText();
  const layout = useLayout();
  const platform = usePlatform();
  const channels = useChannels();
  const serverScope = useServerScope();
  const activeServerReloading = () =>
    activeServer()?.kind === "remote" &&
    // A planned update keeps its label while the host is back on the old build for a short time.
    (activeServer()?.hostRestart?.state === "restarting" ||
      (!serverScope.loaded() &&
        (serverScope.connection.hasContent || props.reconnect.some((server) => server.id === activeServerId()))));
  const { activeServer, activeServerId, activeServerSupportsCapability, servers } = useServers();
  const auth = useAuth();
  const accountRoomsCode = createSidebarRoomsCode(() => auth.signedInAccount()?.id ?? null, readOwnRoomsProfile);
  // The chats that main shows in a window of their own. Main sends the list on each change.
  const [chatWindows, setChatWindows] = createSignal<ChatWindowTarget[]>([]);
  onSettled(() => {
    const unsubscribe = appPort().onChatWindows(setChatWindows);
    void appPort()
      .getChatWindows()
      .then(setChatWindows)
      .catch(() => undefined);
    return unsubscribe;
  });
  const windowAgentIds = createMemo(
    () => new Set(chatWindows().flatMap((target) => (target.serverId === activeServerId() ? [target.agentId] : []))),
  );
  const { openServerSettings, serverSettingsOpen } = useServerSettings();
  const serverActions = useServerActions();
  const { setSkillsMarketplaceOpen } = useSettings();
  const {
    agentList,
    agentListConnecting,
    agentListSettled,
    activeAgent,
    agentSetupDraft,
    duplicatingAgentIds,
    openAgentSetup,
    userHiddenAgents,
    userHiddenAgentIds,
    userPausedAgentIds,
    userHiddenAgentsWork,
    mutedAgentIds,
  } = useAgents();
  const {
    editAgent,
    duplicateAgent,
    duplicateSection,
    duplicatingSectionIds,
    deleteAgent,
    setAgentHiddenByUser,
    setAgentMuted,
  } = useAgentActions();
  // A server that keeps no levels has no mute item: the item must not fail.
  const muteSupported = () => activeServerSupportsCapability(AGENT_NOTIFICATION_LEVELS_CAPABILITY);
  // The host refuses a member: an agent is hidden for every member.
  const hideAllowed = () =>
    activeServerSupportsCapability(AGENT_HIDDEN_CAPABILITY) && serverRoleCanAdminister(activeServer());
  const {
    pendingPrompts,
    approvals,
    activeTurns,
    turnProgress,
    sendingTurns,
    queues,
    queueWaits,
    failedTurns,
    backgroundWork,
    usageLimits,
  } = useTurns();
  const {
    conversations,
    unreadReplies,
    agentUnreadReplies,
    markAgentChatRead,
    markAgentChatUnread,
    markAllAgentMessagesRead,
  } = useConversation();
  const { directPeople, teamPresence } = usePresence();
  const { activeDirectMember, activeDirectMemberId, directThreads } = useDirectMessages();
  const { selectAgent, selectDirectMember, setGlobalSearchVisibility, chatHistory } = useNavigation();
  const agentTasks = useAgentTasks();
  const agentThreads = useAgentThreads();
  const { agentStates: sidebarAgentStates, agentMoods } = createAgentActivity();
  const threadLanes = useCustomSidebarThreadLanes({
    agentList,
    ready: serverScope.loaded,
    connectionSequence: () => activeServer()?.connectionSequence,
    shownAgent: () => (activeDirectMember() || channels.state.selectedId ? undefined : activeAgent()),
    working: (agentId) => sidebarAgentStates()[agentId]?.kind === "working",
  });
  const allMachines = useAllMachines();
  const shelfScope = (serverId: string | undefined) => serverId ?? activeServerId();
  // The host keeps the shelves of the open server for all devices of the user (`thread-settlement-v1`).
  const shelfServer = createServerThreadSettlement({
    supported: (serverId) =>
      (serverId === undefined || serverId === activeServerId()) &&
      activeServerSupportsCapability(THREAD_SETTLEMENT_CAPABILITY),
    unanswered: (serverId) => {
      const server = serverActions.orderedServers().find(({ id }) => id === shelfScope(serverId));
      return server !== undefined && !serverAnswersCapabilities(server);
    },
    server: shelfScope,
    servers: () => [activeServerId()],
    background: () =>
      allMachines.active()
        ? serverActions
            .orderedServers()
            .filter(
              (server) =>
                server.id !== activeServerId() &&
                (!serverAnswersCapabilities(server) || serverSupportsCapability(server, THREAD_SETTLEMENT_CAPABILITY)),
            )
            .map((server) => ({
              id: server.id,
              connection: server.connectionSequence,
              host: serverAnswersCapabilities(server)
                ? {
                    read: () => sidebarPort().agent.getThreadSettlement(server.id),
                    update: (input) => sidebarPort().agent.updateThreadSettlement(input, server.id),
                  }
                : undefined,
            }))
        : [],
    connection: () => activeServer()?.connectionSequence,
    scope: shelfScope,
    read: (serverId) => sidebarPort().agent.getThreadSettlement(shelfScope(serverId)),
    update: (serverId, input) => sidebarPort().agent.updateThreadSettlement(input, shelfScope(serverId)),
    seed: (serverId, input) => sidebarPort().agent.seedThreadSettlement(input, shelfScope(serverId)),
  });
  const shelfPreferences = createActiveThreadPreferences(shelfScope, shelfServer);
  /* A wait in a channel thread goes to the channel instead. Selecting the channel opens the view
   * that answers it. */
  const waits = createMemo((): ThreadWaits => {
    const prompts = Object.values(pendingPrompts());
    return {
      prompts: prompts.flatMap((event) => (event?.type === "prompt" ? [event] : [])),
      takeovers: prompts.flatMap((event) => (event?.type === "browser-takeover-requested" ? [event.request] : [])),
      approvals: approvals(),
    };
  });
  /** What the internal work of each chat waits for: the chat that asked for it shows the wait. */
  const raisedByWork = createMemo(() =>
    raisedTaskWaits(
      agentList().map((agent) => agentTasks.snapshot(agent.id)),
      waits(),
    ),
  );
  const mainThreadActivity = createMemo(
    () =>
      new Map(
        agentList().map((agent) => [
          agent.id,
          sidebarMainThreadActivity({
            state: withRaisedWait(
              sidebarAgentStates()[agent.id],
              raisedByWork().get(shownChatKey({ agentId: agent.id, taskId: null })),
            ),
            progress: turnProgress()[agent.id],
            updatedAt: agent.updatedAt,
            workId: activeTurns()[agent.id] ?? (sendingTurns()[agent.id] !== undefined ? "sending" : undefined),
            // The host names the chat of each subagent that works on after its turn, so this does not depend on
            // the thread list, which loads after a click.
            backgroundWorkSince: backgroundWork()[backgroundWorkKey(agent.id, null)],
            failed: Boolean(failedTurns()[agent.id]),
            limited: usageLimits()[agent.id] !== undefined,
            lastMessageAt: mainMessageTime(activeServerId(), agent.id),
            messages: conversations[agent.id]?.messages ?? [],
            queue: queues()[agent.id]?.deliveries ?? [],
            wait: chatQueueWait(queueWaits(), agent.id),
            userAuthor: "you",
            unread: (unreadReplies()[agent.id] ?? 0) > 0,
          }),
        ]),
      ),
  );
  const pages = useWorkspaceSidebarPages();
  const windowPage = useWindowPage();
  const machineAgents = useOpenMachineAgent();
  // The agent menu offers Mark read for these. The count also holds the side threads, as the badge does.
  const unreadAgentIds = createMemo(
    () => new Set(agentList().flatMap((agent) => ((agentUnreadReplies()[agent.id] ?? 0) > 0 ? [agent.id] : []))),
  );
  /**
   * Opens the agent's chat with a new thread. A host without threads has no such item, and neither has a
   * chat window: another agent opens in a window of its own, which does not get the new thread.
   */
  const newAgentThread = () =>
    agentTasks.available() && !platform.chatWindow
      ? (agentId: string) => {
          if (selectAgent(agentId)) agentThreads.startNew(agentId);
        }
      : undefined;
  /** Stop on a Working card: the running turn of the agent's own chat, or of a side thread. */
  const stopChat = (agentId: string, threadId: string) => {
    if (threadId !== MAIN_THREAD_ID) {
      agentTasks.stopTask(agentId, threadId);
      return;
    }
    const turnId = activeTurns()[agentId];
    if (!turnId) return;
    void sidebarPort()
      .agent.interrupt({ agentId, turnId })
      .catch(() => toast.error(t("app.errorStatus.stop")));
  };
  /** What Back opens: the list of an open settings detail page, or else the previous chat. */
  const backTarget = (): { name: string } | null => {
    const pageBack = chatHistory.pageBack();
    return pageBack ? { name: pageBack.name } : chatName(chatHistory.previous());
  };
  /** The name of a chat as its sidebar row shows it. */
  const chatName = (entry: ChatHistoryEntry | undefined): { name: string } | null => {
    if (!entry) return null;
    if (entry.kind === "agent") return { name: agentList().find((agent) => agent.id === entry.id)?.name ?? "" };
    if (entry.kind === "channel") {
      return { name: channels.state.channels.find((channel) => channel.id === entry.id)?.name ?? "" };
    }
    const member = directPeople().find((person) => person.id === entry.id);
    return { name: member ? teamMemberName(member) : "" };
  };
  const {
    sidebarLayout,
    collapsedSidebarSectionIds,
    mutateSidebarLayout,
    toggleSidebarSection,
    pinnedSidebarItems,
    sidebarPeopleOrder,
    pinSidebarItem,
    unpinSidebarItem,
    reorderPinnedSidebarItems,
    reorderSidebarPeople,
  } = useSidebar();
  const alertCards = createSidebarAlertCards(activeServer);
  // A clear in Server settings frees space and can change an alert level, so both cards read
  // again when settings close.
  createEffect(serverSettingsOpen, (open, wasOpen) => {
    if (!open && wasOpen) alertCards.refresh();
  });

  /* Channels reach the sidebar as data, not as a list of their own: they sit in the layout's
   * sections beside the agents, so the sidebar has to be able to order and group them. The Routines
   * view lists only agents: a channel has no routine canvas. */
  const channelsListed = () => channels.supported() && layout.sidebarView() !== "routines";
  /* Until a joined server lists channels, the frame's rows hold their place, so the agents below stay. */
  const sidebarChannels = () =>
    !channels.state.listed &&
    layout.sidebarView() !== "routines" &&
    (!serverScope.loaded() || channels.supported()) &&
    serverScope.frameChannels().length > 0
      ? serverScope.frameChannels()
      : channelsListed()
        ? channels.state.channels
        : [];
  const visibleChannels = createMemo(() => sidebarChannels().filter((channel) => !channel.archived));
  /* A channel can open while the Routines view is on: from search, a notification, or a selection
   * restored at start. Its row must be in the list, so the list goes back to the agents view. */
  createEffect(
    () => layout.sidebarView() === "routines" && channels.state.selectedId !== null,
    (channelOpenInRoutines) => {
      if (channelOpenInRoutines) layout.setSidebarView("agents");
    },
  );

  const channelWaits = createMemo(() => sidebarChannelWaits({ channels: visibleChannels(), ...waits() }));
  const activeAgentId = () => (activeDirectMember() || channels.state.selectedId ? "" : (activeAgent()?.id ?? ""));
  /** The side threads under each agent row. A chat window shows one agent, so it has none. */
  const sideThreads = createMemo(() =>
    platform.chatWindow
      ? undefined
      : sidebarAgentThreads({
          tasks: agentTasks,
          tabs: agentThreads,
          activeAgentId,
          waits,
          raisedWaits: raisedByWork,
          backgroundWorkSince: (agentId, taskId) => backgroundWork()[backgroundWorkKey(agentId, taskId)],
          queueWaits,
          reconnecting: activeServerReloading,
          openThread: (agentId, threadId) => void selectAgent(agentId, threadId),
          onNew: newAgentThread(),
        }),
  );

  /** Opens the new agent form of the open server, on the agents page. */
  const createAgentHere = () => {
    // New shows on every page now, so the agent form opens on the agents page.
    windowPage.showAgents();
    channels.close();
    openAgentSetup();
  };
  // ⌘⇧P pins the open chat, or unpins it when it is pinned, as the row menu does. A direct chat has no
  // pin, and the All machines view keeps none.
  onSettled(() =>
    onShortcutCommand("pinChat", () => {
      if (allMachinesOn() || activeDirectMember()) return false;
      const channelId = channels.state.selectedId;
      const id = channelId ?? activeAgent()?.id;
      if (!id) return false;
      const item: SidebarPinnedItem = { kind: channelId ? "channel" : "agent", id };
      const key = sidebarPinnedItemKey(item);
      if (pinnedSidebarItems().some((candidate) => sidebarPinnedItemKey(candidate) === key)) unpinSidebarItem(item);
      else pinSidebarItem(item);
      return true;
    }),
  );
  // ⌘⇧N and the New Agent menu item do what the sidebar's New does.
  onSettled(() =>
    onShortcutCommand("newChat", () => {
      createAgentHere();
      return true;
    }),
  );

  /**
   * New in the "All machines" view names a server. The form of another server opens after the switch
   * to it, in the sidebar of that server, which reads the request here.
   */
  async function createAgentOn(serverId: string): Promise<void> {
    if (serverId === activeServerId()) {
      createAgentHere();
      return;
    }
    allMachines.setPendingCreateServerId(serverId);
    // A second click can start a newer switch to the same server; this one then fails, and the
    // request stays for the newer switch.
    if (!(await machineAgents.switchTo(serverId)) && allMachines.pendingCreateServerId() === serverId) {
      allMachines.setPendingCreateServerId(null);
    }
  }
  createEffect(
    () => allMachines.pendingCreateServerId() !== null && allMachines.pendingCreateServerId() === activeServerId(),
    (landed) => {
      if (!landed) return;
      allMachines.setPendingCreateServerId(null);
      createAgentHere();
    },
  );

  /**
   * The "All machines" view: the chats and folders of the chosen machines as one list. The open
   * server gives its live agents, states and folders; the context gives the other servers. Shared rooms
   * of my own servers show (`all-machines-room-rows.ts`). Private channels, pins and people belong to one
   * server, so the view has none of them.
   */
  const allMachinesOn = () => allMachines.active();
  const topOrders = createSidebarTopOrders("openbot:sidebar-top-order");
  const topOrderView = () => (allMachinesOn() ? ALL_MACHINES_VIEW : activeServerId());
  const allMachinesSidebar = createMemo(() => {
    if (!allMachinesOn()) return undefined;
    const hidden = userHiddenAgentIds();
    return mergeAllMachinesSidebar({
      sources: allMachines.sources(
        {
          serverId: activeServerId(),
          reconnecting: activeServerReloading(),
          agents: agentList().filter((agent) => !hidden.has(agent.id)),
          // A hidden agent has no row, so it must not light the dot of its machine's chip either.
          agentStates: Object.fromEntries(
            Object.entries(sidebarAgentStates()).filter(([agentId]) => !hidden.has(agentId)),
          ),
          agentMoods: agentMoods(),
          layout: sidebarLayout(),
          threadWaits: threadLanes()?.threads.some(
            (entry) => entry.state.kind === "waiting" && !hidden.has(entry.agentId),
          ),
        },
        agentListSettled(),
      ),
      activeServerId: activeServerId(),
      filter: allMachines.filter(),
      sectionOrder: allMachines.sectionOrder(),
    });
  });

  const roomRows = createAllMachinesRoomRows({ agentServers: () => allMachinesSidebar()?.agentServers });

  const activityAvatarLookup = createMemo(() => {
    const sources: { serverId: string; agents: ReturnType<typeof agentList> }[] = [
      { serverId: activeServerId(), agents: agentList() },
    ];
    const merged = allMachinesSidebar();
    if (merged) {
      const byServer = new Map<string, ReturnType<typeof agentList>[number][]>();
      for (const agent of merged.agents) {
        const serverId = merged.agentServers.get(agent.id)?.serverId ?? activeServerId();
        const group = byServer.get(serverId) ?? [];
        group.push(agent);
        byServer.set(serverId, group);
      }
      for (const [serverId, agents] of byServer) sources.push({ serverId, agents });
    }
    return buildComputerActivityAvatarLookup(sources);
  });

  const reconnectingAgentIds = createMemo(() => {
    const merged = allMachinesSidebar();
    return merged
      ? new Set([...merged.agentServers].flatMap(([id, ref]) => (ref.reconnecting ? [id] : [])))
      : new Set(activeServerReloading() ? agentList().map((agent) => agent.id) : []);
  });
  const sidebarThreads = createMemo((): SidebarAgentThreads | undefined => {
    const own = sideThreads();
    if (!allMachinesOn()) return own;
    const other = (id: string) => {
      const ref = allMachinesSidebar()?.agentServers.get(id);
      return ref && ref.serverId !== activeServerId() ? ref : undefined;
    };
    return {
      activity: (id) =>
        other(id)
          ? (allMachinesSidebar()?.sideThreads.get(id) ?? [])
          : (own?.activity?.(id) ?? allMachinesSidebar()?.sideThreads.get(id) ?? []),
      threads: (id) => {
        const ref = other(id);
        if (!ref) return own?.threads(id) ?? [];
        const [lists] = allMachines.listsFor(ref.serverId);
        return sidebarSessionItems(
          ownChats(lists.snapshots[ref.agentId]?.tasks ?? []).filter((task) => task.state !== "closed"),
          (task) => {
            const item = sideThreadItem(task, undefined, lists.unread[ref.agentId]?.[task.id] ?? 0);
            return ref.reconnecting ? { ...item, reconnecting: true } : item;
          },
        ).sort(compareThreadItems);
      },
      openId: (id) => own?.openId(id),
      load: (id) => {
        if (!other(id)) own?.load(id);
      },
      onOpen: (id, threadId) => {
        const ref = other(id);
        if (ref) void machineAgents.openAgent(ref.serverId, ref.agentId, threadId);
        else own?.onOpen(id, threadId);
      },
      onNew: own?.onNew,
    };
  });
  const allMachinesMutableServerIds = createMemo(() => {
    if (!allMachinesOn()) return new Set<string>();
    const ids = new Set<string>();
    for (const server of serverActions.orderedServers()) {
      if (
        (server.kind === "local" || (server.state === "online" && !server.capabilitiesPending)) &&
        serverSupportsCapability(server, "sidebar-layout")
      ) {
        ids.add(server.id);
      }
    }
    return ids;
  });
  const allMachinesFoldersServerIds = createMemo(() => {
    if (!allMachinesOn()) return new Set<string>();
    const ids = new Set<string>();
    for (const server of serverActions.orderedServers()) {
      if (allMachinesMutableServerIds().has(server.id) && serverSupportsCapability(server, "sidebar-folders-v1")) {
        ids.add(server.id);
      }
    }
    return ids;
  });
  // Sidebar rows share the same machine data between updates.
  const allMachinesProps = createMemo<SidebarAllMachines | undefined>(() => {
    const view = allMachinesSidebar();
    return view
      ? {
          machines: allMachines.machines(),
          activeServerId: activeServerId(),
          filter: allMachines.filter(),
          onFilterChange: allMachines.setFilter,
          attention: roomRows.attention(view.attention),
          agentServers: view.agentServers,
          channelServers: roomRows.channelServers(),
          sectionServers: view.sectionServers,
          mutableServerIds: allMachinesMutableServerIds(),
          foldersSupportedServerIds: allMachinesFoldersServerIds(),
          onOpenAgent: (serverId, agentId) => void machineAgents.openAgent(serverId, agentId),
          onRetry: allMachines.retry,
          onCreateAgent: (serverId) => void createAgentOn(serverId),
        }
      : undefined;
  });
  async function mutateSidebarLayoutForView(action: SidebarLayoutAction): Promise<void> {
    if (!allMachinesOn()) {
      await mutateSidebarLayout(action);
      return;
    }
    const merged = allMachinesSidebar();
    if (!merged) return;
    const resolved = resolveAllMachinesLayoutAction(merged, action, {
      sectionOrder: allMachines.sectionOrder(),
      mutable: (serverId) => allMachinesMutableServerIds().has(serverId),
      foldersSupported: (serverId) => allMachinesFoldersServerIds().has(serverId),
    });
    if (!resolved) return;
    await Promise.all(
      resolved.edits.map(async (edit) => {
        if (edit.serverId === activeServerId()) await mutateSidebarLayout(edit.action);
        else await allMachines.mutateSidebarLayout(edit.serverId, edit.action);
      }),
    );
    if (resolved.sectionOrder) allMachines.saveSectionOrder(resolved.sectionOrder);
  }
  const sidebarThreadLanes = createMemo(() => {
    const current = threadLanes();
    return {
      ...current,
      threads: current.threads.map((thread) =>
        reconnectingAgentIds().has(thread.agentId) ? { ...thread, reconnecting: true } : thread,
      ),
    };
  });

  return (
    <>
      <Sidebar
        channels={allMachinesOn() ? roomRows.channels() : visibleChannels()}
        deletedChannels={allMachinesOn() ? [] : sidebarChannels().filter((channel) => channel.archived)}
        activeChannelId={channels.state.selectedId}
        onSelectChannel={(id) => (allMachinesOn() ? roomRows.open(id) : void channels.open(id))}
        onEditChannel={(id) => (allMachinesOn() ? roomRows.open(id, true) : void channels.editChannel(id))}
        onDeleteChannel={channels.deletionSupported() ? channels.remove : undefined}
        onRestoreChannel={channels.deletionSupported() ? channels.restore : undefined}
        showingArchivedChannels={channelsListed() && !allMachinesOn() && channels.state.archived}
        onToggleArchivedChannels={channelsListed() && !allMachinesOn() ? channels.toggleArchived : undefined}
        onCreateChannel={channelsListed() && !allMachinesOn() ? channels.create : undefined}
        sharedRooms={
          allMachinesOn() ? roomRows.sharedRooms() : channelsListed() ? sidebarSharedRooms(channels) : undefined
        }
        onJoinSharedChannel={
          channelsListed() && !allMachinesOn() && channels.bridgeJoinTargets().length ? channels.join : undefined
        }
        onMarkAllRead={() => {
          // In "All machines", Mark all read reads the chats that the chips show: every server, or
          // the one chosen. A chosen server that is not open keeps the chats of the open one.
          const filter = allMachinesOn() ? allMachines.filter() : null;
          if (filter === null || filter === activeServerId()) {
            void markAllAgentMessagesRead();
            if (filter === null) void channels.markAllRead();
          }
          if (allMachinesOn()) void roomRows.markAllRead();
          if (allMachinesOn() && filter !== activeServerId()) void allMachines.markAllRead(activeServerId(), filter);
        }}
        hasUnread={(() => {
          const filter = allMachinesOn() ? allMachines.filter() : null;
          const ownUnread = agentList().some(
            (agent) => !userPausedAgentIds().has(agent.id) && (agentUnreadReplies()[agent.id] ?? 0) > 0,
          );
          const roomUnread = allMachinesOn() && roomRows.hasUnread();
          if (filter === activeServerId()) return ownUnread || roomUnread;
          if (filter !== null) return allMachines.hasUnread(activeServerId(), filter) || roomUnread;
          return (
            ownUnread ||
            channels.hasUnread() ||
            roomUnread ||
            (allMachinesOn() && allMachines.hasUnread(activeServerId()))
          );
        })()}
        view={layout.sidebarView()}
        serverName={
          allMachinesOn()
            ? (servers().find((server) => server.id === allMachines.filter())?.name ?? t("server.allMachines.title"))
            : (activeServer()?.name ?? t("sidebar.topbar.localServer"))
        }
        onOpenServerSettings={(trigger) => {
          const server = activeServer();
          if (server) openServerSettings(server.id, trigger);
        }}
        chatHistory={{
          back: backTarget(),
          forward: chatName(chatHistory.next()),
          keys: chatHistoryKeys(platform.appInfo()?.platform === "darwin"),
          onBack: chatHistory.goBack,
          onForward: chatHistory.goForward,
        }}
        serverUpdate={(() => {
          // The open sidebar shows server updates in its one Updates row. The compact sidebar has no
          // footer, so its header keeps the update of the active server.
          if (!layout.leftPanelCompact()) return undefined;
          const server = activeServer();
          const badge = server ? serverUpdateBadge(server.id) : null;
          return server && badge ? { ...badge, onOpen: () => void showServerUpdate(server.id) } : undefined;
        })()}
        reconnect={
          props.reconnect.length > 0
            ? { count: props.reconnect.length, name: props.reconnect[0]?.name ?? "", onRetry: props.onRetryReconnect }
            : undefined
        }
        topbarDetail={<DevWorktreeLabel />}
        serverMenu={
          platform.appInfo()
            ? {
                servers: serverActions.orderedServers(),
                view: layout.serverView(),
                onViewChange: layout.setServerView,
                // A server row leaves the "All machines" view, the row of the open server too.
                onSelect: (serverId: string) => {
                  allMachines.setActive(false);
                  if (serverId !== activeServerId()) serverActions.select(serverId);
                },
                allMachines: {
                  active: allMachinesOn() && allMachines.filter() === null,
                  onSelect: () => {
                    allMachines.setFilter(null);
                    allMachines.setActive(true);
                  },
                },
                onAdd: serverActions.add,
                onCreateLocal: serverActions.addMenuCreateLocal(),
                onInstallServer: serverActions.addMenuInstallServer(),
                addCreatesServer: serverActions.addCreatesServer(),
                hiddenLocal: serverActions.hiddenLocal(),
                ...serverActions.callbacks,
              }
            : undefined
        }
        allMachines={allMachinesProps()}
        agents={allMachinesSidebar()?.agents ?? agentList()}
        activeAgentId={activeAgentId()}
        showPeople={props.peopleEnabled && !allMachinesOn()}
        people={directPeople()}
        directThreads={directThreads()}
        activeDirectMemberId={activeDirectMemberId()}
        agentStates={allMachinesSidebar()?.agentStates ?? sidebarAgentStates()}
        channelWaits={channelWaits()}
        channelPreviewsPending={!allMachinesOn() && !channels.state.listed}
        agentMoods={allMachinesSidebar()?.agentMoods ?? agentMoods()}
        layout={allMachinesSidebar()?.layout ?? sidebarLayout()}
        layoutMutable={
          allMachinesOn() ? allMachinesMutableServerIds().size > 0 : activeServerSupportsCapability("sidebar-layout")
        }
        chatOrder={layout.sidebarChatOrder()}
        onChatOrderChange={layout.setSidebarChatOrder}
        foldersSupported={
          allMachinesOn()
            ? allMachinesFoldersServerIds().size > 0
            : activeServerSupportsCapability("sidebar-folders-v1")
        }
        topOrder={topOrders.topOrder(topOrderView())}
        onTopOrderChange={(order) => topOrders.saveTopOrder(topOrderView(), order)}
        collapsedSectionIds={allMachinesOn() ? allMachines.collapsedSectionIds() : collapsedSidebarSectionIds()}
        onMutateLayout={mutateSidebarLayoutForView}
        sectionDuplicateSupported={
          !allMachinesOn() &&
          activeServerSupportsCapability("agent-duplication") &&
          activeServerSupportsCapability("sidebar-layout")
        }
        duplicatingSectionIds={duplicatingSectionIds()}
        onDuplicateSection={duplicateSection}
        onToggleSection={allMachinesOn() ? allMachines.toggleSection : toggleSidebarSection}
        pinnedItems={allMachinesOn() ? [] : pinnedSidebarItems()}
        peopleOrder={sidebarPeopleOrder()}
        onPin={pinSidebarItem}
        onUnpin={unpinSidebarItem}
        onReorderPinned={reorderPinnedSidebarItems}
        onReorderPeople={reorderSidebarPeople}
        onSelectAgent={selectAgent}
        onSelectPerson={(memberId) => void selectDirectMember(memberId)}
        onPreloadDirectConversation={props.peopleEnabled ? () => void DirectConversation.preload() : undefined}
        onCreateAgent={createAgentHere}
        onEditAgent={editAgent}
        onCopyAgentLink={(agentId) => copyEntityLink({ serverId: activeServerId(), agentId })}
        onCopyChannelLink={(channelId) =>
          copyEntityLink(roomRows.channelServers().get(channelId) ?? { serverId: activeServerId(), channelId })
        }
        duplicateSupported={activeServerSupportsCapability("agent-duplication")}
        duplicatingAgentIds={duplicatingAgentIds()}
        onDuplicateAgent={duplicateAgent}
        onDeleteAgent={deleteAgent}
        userHiddenAgents={allMachinesOn() ? [] : userHiddenAgents()}
        userHiddenAgentsWork={userHiddenAgentsWork()}
        threadLanes={sidebarThreadLanes()}
        activeThreads={{
          ...shelfPreferences,
          main: (id) => {
            const merged = allMachinesSidebar();
            const ref = merged?.agentServers.get(id);
            if (ref && ref.serverId !== activeServerId()) return merged?.mainThreads.get(id);
            return mainThreadActivity().get(id) ?? merged?.mainThreads.get(id);
          },
          reconnecting: (serverId) =>
            (serverId === undefined || serverId === activeServerId()) && activeServerReloading(),
        }}
        unreadAgentIds={unreadAgentIds()}
        onMarkAgentRead={(agentId) => void markAgentChatRead(agentId)}
        onMarkAgentUnread={
          activeServerSupportsCapability(CONVERSATION_UNREAD_FROM_CAPABILITY)
            ? (agentId) => void markAgentChatUnread(agentId)
            : undefined
        }
        mutedAgentIds={muteSupported() ? mutedAgentIds() : undefined}
        onSetAgentMuted={muteSupported() ? (agentId, muted) => void setAgentMuted(agentId, muted) : undefined}
        onHideAgent={hideAllowed() ? (agentId) => void setAgentHiddenByUser(agentId, true) : undefined}
        onRestoreAgent={hideAllowed() ? (agentId) => void setAgentHiddenByUser(agentId, false) : undefined}
        onNewAgentThread={newAgentThread()}
        onStopChat={allMachinesOn() ? undefined : stopChat}
        onShortcut={onShortcutCommand}
        agentThreads={sidebarThreads()}
        reconnectingAgentIds={reconnectingAgentIds()}
        onOpenAgentWindow={
          platform.landingPreview
            ? undefined
            : (agentId) => void appPort().openChatWindow({ serverId: activeServerId(), agentId })
        }
        windowAgentIds={windowAgentIds()}
        compact={layout.leftPanelCompact()}
        pages={{ ...pages(), accountRoomsCode: accountRoomsCode.code(), onOpenAccountMenu: accountRoomsCode.load }}
        onExpand={layout.expandSidebar}
        onCollapse={() => layout.setSidebarClosed(true)}
        onOpenSearch={() => setGlobalSearchVisibility(true)}
        footer={
          /* One alert card at a time: a machine over its alert level comes first, then a disk that is
           * almost full. Updates live beside Connect apps in the footer; mobile app and community
           * links live in the profile menu. */
          <>
            <SidebarAlertCards
              cards={alertCards}
              serverName={activeServer()?.name ?? ""}
              members={teamPresence().members}
              onOpenStorage={(serverId) => openServerSettings(serverId, null, "storage")}
            />
            <ComputerActivityRows
              activity={props.computerActivity}
              isMac={platform.appInfo()?.platform === "darwin"}
              resolveAvatar={(entry) => resolveComputerActivityAvatar(entry, activityAvatarLookup())}
            />
          </>
        }
        onOpenMarketplace={() => setSkillsMarketplaceOpen(true)}
        agentsConnecting={agentListConnecting() && !allMachinesSidebar()?.agents.length}
        emptyAction={
          agentList().length === 0 && agentListSettled()
            ? {
                label: t("sidebar.empty.firstAgent"),
                avatarSeed: agentSetupDraft().avatarSeed,
                avatarHue: agentSetupDraft().avatarHue,
                avatarColor: agentSetupDraft().avatarColor ?? null,
                onSelect: () => {
                  channels.close();
                  openAgentSetup();
                },
              }
            : undefined
        }
      />
      {/* A compact sidebar hides the footer card, so the offer is outside the footer. */}
      <ServerUpgradeOffer
        billing={appPort().billing}
        card={alertCards.storageCard.card()}
        server={activeServer()}
        blocked={serverSettingsOpen()}
        onFreeUpSpace={(serverId) => openServerSettings(serverId, null, "storage")}
      />
    </>
  );
}
