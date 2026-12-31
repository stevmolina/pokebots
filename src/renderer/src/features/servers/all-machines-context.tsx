import type { SharedRoomsResult } from "@pokebots/contracts/shared-rooms";
import { AGENT_TASKS_SUMMARIES_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-tasks-summaries-v1";
import { AGENT_THREAD_PURPOSE_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-purpose-v1";
import {
  createEffect,
  createMemo,
  createSignal,
  createStore,
  onCleanup,
  onSettled,
  type StoreReturn,
  untrack,
} from "solid-js";
import { toAgentProfile } from "../../app-message-projection";
import { usePlatform } from "../../platform";
import { createSimpleContext } from "../../simple-context";
import { useAuth } from "../account/account-context";
import { agentTasksPort } from "../agent-tasks/agent-tasks-port";
import { type AgentTaskLists, taskUnreadKey } from "../agent-tasks/agent-tasks-state";
import { createBackgroundReads } from "../agent-tasks/background-reads";
import { createBackgroundTaskEvents } from "../agent-tasks/background-task-events";
import { useDynamicIsland } from "../dynamic-island/dynamic-island-context";
import { createQueueWaits } from "../queue-waits/queue-waits";
import { createMachineRooms } from "../shared-rooms/all-machines-rooms-store";
import { receiveThreadSettlement } from "../sidebar/sidebar-thread-settlement";
import { createAllMachinesSectionOrder } from "./all-machines-section-order";
import { type AllMachinesSource, machineAgentActivity } from "./all-machines-sidebar";
import { createMachineActivity } from "./machine-activity";
import { createMachinesStore, machineState } from "./machines-store";
import { readRemoteWorkspaceFrame } from "./remote-workspace-frame";
import { serverSupportsCapability } from "./server-capabilities";
import { orderServers } from "./server-order";
import { useServers } from "./servers-context";
import { serversPort } from "./servers-port";

/** The choices of the view are choices of this computer, like the server view. */
const ALL_MACHINES_STORAGE_KEY = "openbot:sidebar-all-machines";
/** The machine that the view shows, or empty for all of them. */
const FILTER_STORAGE_KEY = "openbot:sidebar-all-machines-filter";
/** The open group of the dock and the closed folders of the view, one id per line. */
const SECTIONS_STORAGE_KEY = "openbot:sidebar-all-machines-sections";
/** The order of the top folders of the view, one id per line. */
const SECTION_ORDER_STORAGE_KEY = "openbot:sidebar-all-machines-section-order";

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Blocked or full storage keeps the choice for this window only.
  }
}

/**
 * The "All machines" view of the sidebar: the chats of every server in one list, with a chip per
 * machine that shows that machine alone.
 *
 * It lives above the server scope. A click on an agent of another server switches to that server,
 * and the switch rebuilds the sidebar; the view, its filter, its open groups and the agents it read
 * stay, so the list does not load again after each click. Only the main window shows the view: a chat
 * window shows one chat.
 *
 * The open server's chats come from its own live state in the sidebar. This context gives the other
 * servers: their agents, unread counts and folders (`createMachinesStore`), and what their agents do
 * now (`createMachineActivity`).
 */
/**
 * A shared room of another server that opens once the switch to that server lands, as
 * `pendingCreateServerId` does for the new agent form.
 */
interface PendingRoom {
  serverId: string;
  channelId: string;
  /** Open the room settings too. */
  edit?: boolean | undefined;
  /** People who got no invitation when the room was made. */
  failed?: SharedRoomsResult["failed"];
}

const AllMachines = createSimpleContext({
  name: "All machines",
  init: () => {
    const platform = usePlatform();
    const { servers, activeServerId, localServerHidden, retryServerConnection } = useServers();
    const { dynamicIslandCoordinator } = useDynamicIsland();
    const { centralAuth } = useAuth();
    const savedView = read(ALL_MACHINES_STORAGE_KEY);
    const [chosen, setChosen] = createSignal(savedView !== "false");
    // A legacy filter is deliberate only when All machines was deliberately enabled.
    const [chosenFilter, setChosenFilter] = createSignal(
      savedView === "true" ? read(FILTER_STORAGE_KEY) || null : null,
    );
    const { sectionOrder, saveSectionOrder } = createAllMachinesSectionOrder(SECTION_ORDER_STORAGE_KEY);
    const [collapsedSectionIds, setCollapsedSectionIds] = createSignal<string[]>(
      (read(SECTIONS_STORAGE_KEY) ?? "").split("\n").filter(Boolean),
    );
    /**
     * The server whose new agent form opens once the switch to it lands. New in the view can name a
     * server that is not open, and the sidebar that opens the form is the one of the next scope.
     */
    const [pendingCreateServerId, setPendingCreateServerId] = createSignal<string | null>(null);
    const [pendingRoom, setPendingRoom] = createSignal<PendingRoom | null>(null);
    const orderedServers = createMemo(() => orderServers(servers(), localServerHidden()));
    const active = () => chosen() && platform.chatWindow === null && orderedServers().length > 0;
    const accountId = () => {
      const auth = centralAuth();
      return auth.status === "signed_in" ? auth.user.id : null;
    };
    const store = createMachinesStore({
      servers: orderedServers,
      enabled: active,
      accountId,
      activeServerId,
      savedFrame: (serverId) => {
        const account = untrack(accountId);
        return account ? readRemoteWorkspaceFrame(account, serverId) : null;
      },
    });
    const rooms = createMachineRooms({ servers: orderedServers, enabled: active, accountId, activeServerId });
    const taskLists = new Map<string, StoreReturn<AgentTaskLists>>();
    /** Agents whose task lists were already loaded on each server's current connection sequence. */
    const loadedTaskAgents = new Map<string, { sequence: number | undefined; agentIds: Set<string> }>();
    let cacheAccount = untrack(accountId);
    function listsFor(serverId: string): StoreReturn<AgentTaskLists> {
      const account = untrack(accountId);
      if (cacheAccount !== account) {
        taskLists.clear();
        loadedTaskAgents.clear();
        cacheAccount = account;
      }
      let lists = taskLists.get(serverId);
      if (!lists) {
        lists = createStore<AgentTaskLists>({ snapshots: {}, unread: {} });
        taskLists.set(serverId, lists);
      }
      return lists;
    }
    createEffect(
      () => ({ account: accountId(), ids: new Set(servers().map((server) => server.id)) }),
      ({ account, ids }) => {
        if (account !== cacheAccount) {
          taskLists.clear();
          loadedTaskAgents.clear();
        }
        cacheAccount = account;
        for (const id of taskLists.keys()) if (id !== "local" && !ids.has(id)) taskLists.delete(id);
        for (const id of loadedTaskAgents.keys()) if (id !== "local" && !ids.has(id)) loadedTaskAgents.delete(id);
      },
    );
    const applyTaskList = createBackgroundTaskEvents({
      snapshots: (serverId) => taskLists.get(serverId)?.[0].snapshots,
      store: (serverId, snapshot) =>
        taskLists.get(serverId)?.[1]((draft) => {
          draft.snapshots[snapshot.agentId] = snapshot;
        }),
      read: async (serverId, agentId) => {
        const cache = taskLists.get(serverId);
        const snapshot = await agentTasksPort(serverId).listTasks(agentId);
        return taskLists.get(serverId) === cache && serverId !== activeServerId() ? snapshot : undefined;
      },
    });
    // Keep a known thread list current after the user leaves that server.
    onSettled(() =>
      serversPort().agent.onScopedEvent(({ serverId, event }) => {
        if (serverId === activeServerId()) return;
        if (event.type === "thread-settlement-changed") {
          receiveThreadSettlement(serverId, { threads: event.threads, updatedAt: event.updatedAt });
          return;
        }
        if (event.type !== "agent-tasks-changed") return;
        const cache = taskLists.get(serverId);
        if (!cache) return;
        const [lists, setLists] = cache;
        const { snapshot } = event;
        const previous = lists.snapshots[snapshot.agentId];
        const unreadChanged = !previous || taskUnreadKey(previous) !== taskUnreadKey(snapshot);
        const server = servers().find((item) => item.id === serverId);
        const purposed = serverId === "local" || serverSupportsCapability(server, AGENT_THREAD_PURPOSE_CAPABILITY);
        applyTaskList(serverId, snapshot, purposed);
        if (!unreadChanged || !serverSupportsCapability(server, "agent-thread-reads-v1")) return;
        const key = taskUnreadKey(snapshot);
        void agentTasksPort(serverId)
          .listTaskReads?.(snapshot.agentId)
          .then((reads) => {
            if (taskLists.get(serverId) !== cache || serverId === activeServerId()) return;
            const current = lists.snapshots[snapshot.agentId];
            if (!current || taskUnreadKey(current) !== key) return;
            setLists((draft) => {
              draft.unread[snapshot.agentId] = Object.fromEntries(reads.map((read) => [read.taskId, read.unreadCount]));
            });
          })
          .catch(() => undefined);
      }),
    );
    const activity = createMachineActivity({ coordinator: dynamicIslandCoordinator, enabled: active, activeServerId });
    const queueWaits = createQueueWaits();
    /** The chosen machine. One that the app no longer lists shows all of them. */
    const filter = createMemo(() => {
      const serverId = chosenFilter();
      return serverId !== null && orderedServers().some((server) => server.id === serverId) ? serverId : null;
    });

    /**
     * When leaving a server, preserve the agents and read counts that `ServerScope` and
     * `ConversationContext` already pushed via `rememberWorkspace` / `rememberReads` / `rememberRead`,
     * and only read any missing fields (such as layout or hidden ids) if not yet populated.
     */
    createEffect(activeServerId, (serverId, previousId) => {
      if (previousId && previousId !== serverId && active()) store.reloadMissing(previousId);
    });

    // The view asks each server for what its agents do now when it opens and when a server comes
    // online, so its "Needs you" and "Working" do not wait for the next turn.
    const reachable = createMemo(() =>
      active()
        ? orderedServers()
            .filter((server) => server.kind === "local" || server.state === "online")
            .map((server) => server.id)
            .join("\n")
        : "",
    );
    createEffect(reachable, (ids, previous) => {
      const before = new Set(previous ? previous.split("\n") : []);
      const added = (ids ? ids.split("\n") : []).filter((serverId) => !before.has(serverId));
      const remote = new Set(
        untrack(orderedServers)
          .filter((server) => server.kind === "remote")
          .map((server) => server.id),
      );
      for (const serverId of added) if (!remote.has(serverId)) activity.refresh(serverId);
      // Main asks every joined server for its snapshot at once, so one request covers all of them.
      const firstRemote = added.find((serverId) => remote.has(serverId));
      if (firstRemote) activity.refresh(firstRemote);
    });

    const threadReads = createBackgroundReads(() => 3);
    onCleanup(threadReads.clear);
    // Main puts these reads in one request for each server, so they start together.
    const pagedThreadReads = createBackgroundReads(() => Number.POSITIVE_INFINITY);
    onCleanup(pagedThreadReads.clear);
    createEffect(
      () =>
        active()
          ? orderedServers().flatMap((server) => {
              if (server.id === activeServerId() || (server.kind !== "local" && server.state !== "online")) return [];
              if (server.kind !== "local" && !serverSupportsCapability(server, "agent-tasks-v1")) return [];
              const agentIds = store.sidebarEntry(server.id)?.agents.map((agent) => agent.id) ?? [];
              return [{ server, agentIds }];
            })
          : [],
      (sources) => {
        for (const { server, agentIds } of sources) {
          let record = loadedTaskAgents.get(server.id);
          if (!record || record.sequence !== server.connectionSequence) {
            record = { sequence: server.connectionSequence, agentIds: new Set() };
            loadedTaskAgents.set(server.id, record);
          }
          const cache = listsFor(server.id);
          const [lists, setLists] = cache;
          const backgroundReads =
            server.kind !== "local" && serverSupportsCapability(server, AGENT_TASKS_SUMMARIES_CAPABILITY)
              ? pagedThreadReads
              : threadReads;
          for (const agentId of agentIds) {
            // Preserve task lists already populated (either previously in background or while this server was active).
            if (record.agentIds.has(agentId)) continue;
            if (untrack(() => lists.snapshots[agentId] !== undefined)) {
              record.agentIds.add(agentId);
              continue;
            }
            record.agentIds.add(agentId);
            const trackedRecord = record;
            const current = () =>
              taskLists.get(server.id) === cache &&
              activeServerId() !== server.id &&
              orderedServers().some(
                (entry) => entry.id === server.id && entry.connectionSequence === server.connectionSequence,
              );
            backgroundReads.queue(JSON.stringify([server.id, agentId]), async () => {
              if (!current()) {
                trackedRecord.agentIds.delete(agentId);
                return;
              }
              const port = agentTasksPort(server.id);
              const previousList = lists.snapshots[agentId];
              const snapshot = await port.listTasks(agentId).catch((error) => {
                trackedRecord.agentIds.delete(agentId);
                throw error;
              });
              if (!current()) return;
              if (lists.snapshots[agentId] === previousList) {
                setLists((draft) => {
                  draft.snapshots[agentId] = snapshot;
                });
              }
              if (server.kind !== "local" && !serverSupportsCapability(server, "agent-thread-reads-v1")) return;
              const heldList = lists.snapshots[agentId];
              const reads = await port.listTaskReads?.(agentId);
              if (!reads || !current() || lists.snapshots[agentId] !== heldList) return;
              setLists((draft) => {
                draft.unread[agentId] = Object.fromEntries(reads.map((read) => [read.taskId, read.unreadCount]));
              });
            });
          }
        }
      },
    );

    /** The chats and folders of each server but the open one, by server. */
    const otherSources = createMemo(() => {
      const sources = new Map<string, AllMachinesSource>();
      if (!active()) return sources;
      for (const server of orderedServers()) {
        const serverId = server.id;
        const entry = store.sidebarEntry(serverId);
        if (!entry) continue;
        const agents = entry.agents.map(toAgentProfile);
        const lists = taskLists.get(serverId)?.[0];
        const unreadReplies = Object.fromEntries(
          Object.entries(entry.reads).map(([agentId, readState]) => [agentId, readState.unreadCount]),
        );
        const threadActivity = machineAgentActivity({
          agents,
          activity: activity.activity(serverId),
          unreadReplies,
          lists,
          serverId,
          queueWaits: queueWaits.waits(serverId),
        });
        const state = machineState(server);
        const reconnecting =
          state === "connecting" ||
          state === "reconnecting" ||
          entry.stale ||
          server.hostRestart?.state === "restarting";
        sources.set(serverId, { serverId, agents, ...threadActivity, layout: entry.layout, reconnecting });
      }
      return sources;
    });

    /**
     * The source of every server in the order of the server menu, with `own` for the open server. An
     * offline server keeps its agents, from its last read or its saved frame.
     */
    function sources(own: AllMachinesSource, ready: boolean): AllMachinesSource[] {
      const others = otherSources();
      return orderedServers().flatMap((server) => {
        const offline = machineState(server) === "offline";
        const read = others.get(server.id);
        const source =
          server.id === own.serverId
            ? ready || !read
              ? own
              : { ...read, reconnecting: own.reconnecting }
            : (read ?? (offline ? lastKnownSources().get(server.id) : undefined));
        if (!source) return [];
        return [offline ? { ...source, offline: true } : source];
      });
    }

    /**
     * The agents that a joined server gave before it went offline or while it reconnects: the last read
     * of this window, else the saved frame of its last load (`remote-workspace-frame`). Search finds them,
     * and a result switches to the server, which shows the same frame until the host answers.
     */
    const lastKnownSources = createMemo(() => {
      const known = new Map<string, AllMachinesSource>();
      if (!active()) return known;
      const auth = centralAuth();
      const account = auth.status === "signed_in" ? auth.user.id : null;
      for (const server of orderedServers()) {
        if (server.kind !== "remote" || server.state === "online" || server.id === activeServerId()) continue;
        const entry = store.sidebarEntry(server.id);
        const frame = entry || !account ? null : untrack(() => readRemoteWorkspaceFrame(account, server.id));
        const hidden = new Set(frame?.hiddenAgents.map((agent) => agent.agentId) ?? []);
        const agents = (
          entry?.agents ??
          frame?.agents.filter((agent) => !agent.hiddenAt && !hidden.has(agent.id)) ??
          []
        ).map(toAgentProfile);
        if (agents.length === 0) continue;
        known.set(server.id, {
          serverId: server.id,
          agents,
          agentStates: {},
          agentMoods: {},
          layout: entry?.layout ?? frame?.sidebarLayout ?? null,
        });
      }
      return known;
    });

    /**
     * The sources that search reads: those of `sources`, and the last known agents of each joined server
     * that is offline or reconnects, so a server that does not answer does not hide its agents.
     */
    function searchSources(own: AllMachinesSource): AllMachinesSource[] {
      const others = otherSources();
      const known = lastKnownSources();
      return orderedServers().flatMap((server) => {
        if (server.id === own.serverId) return [own];
        const source = others.get(server.id) ?? known.get(server.id);
        return source ? [source] : [];
      });
    }

    function setActive(on: boolean): void {
      setChosen(on);
      save(ALL_MACHINES_STORAGE_KEY, String(on));
    }

    function setFilter(serverId: string | null): void {
      setChosenFilter(serverId);
      save(FILTER_STORAGE_KEY, serverId ?? "");
    }

    /**
     * The updater form: one click of the dock toggles several ids, and a read of the signal returns the
     * old list until the next flush, so each toggle must build on the one before.
     */
    function toggleSection(sectionId: string): void {
      setCollapsedSectionIds((current) => {
        const next = current.includes(sectionId) ? current.filter((id) => id !== sectionId) : [...current, sectionId];
        save(SECTIONS_STORAGE_KEY, next.join("\n"));
        return next;
      });
    }

    /** Connects to a joined server that is not online, or reads the agents of an online server again. */
    function retry(serverId: string): void {
      const server = servers().find((candidate) => candidate.id === serverId);
      if (server?.kind === "remote" && server.state !== "online") void retryServerConnection(serverId);
      else store.reload(serverId);
    }

    return {
      active,
      setActive,
      machines: store.machines,
      activity: activity.activity,
      listsFor,
      sidebarEntry: store.sidebarEntry,
      rememberRead: store.rememberRead,
      rememberReads: store.rememberReads,
      rememberWorkspace: store.rememberWorkspace,
      filter,
      setFilter,
      sources,
      searchSources,
      collapsedSectionIds,
      toggleSection,
      sectionOrder,
      saveSectionOrder,
      retry,
      markAllRead: store.markAllRead,
      mutateSidebarLayout: store.mutateSidebarLayout,
      hasUnread: store.hasUnread,
      pendingCreateServerId,
      setPendingCreateServerId,
      rooms,
      pendingRoom,
      setPendingRoom,
    };
  },
});

export const AllMachinesProvider = AllMachines.provider;
export const useAllMachines = AllMachines.use;
