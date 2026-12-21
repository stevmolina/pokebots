import type {
  ClientAgentSummary,
  ConversationReadState,
  ServerSummary,
  SidebarLayoutAction,
  SidebarLayoutSnapshot,
} from "@pokebots/contracts/ipc";
import type { Machine, MachineAgents, MachineState } from "@pokebots/ui/features/servers/MachinesPage";
import { errorReference } from "@pokebots/user-errors";
import { createEffect, createMemo, createStore, onCleanup, onSettled, untrack } from "solid-js";
import { serversPort } from "./servers-port";

/** What the Machines page read from one server. */
interface MachineEntry {
  status: "loading" | "failed" | "ready";
  /**
   * The last agent read failed for a short time. The agents stay, and the store reads again with the
   * reload that a new message already uses.
   */
  stale: boolean;
  agents: readonly ClientAgentSummary[];
  reads: Record<string, ConversationReadState>;
  /**
   * The agents that a user hid on this server. A joined server tells them apart only through
   * `agent-hidden-v1`; `hiddenAt` on the agent is set on this computer's server alone.
   */
  hiddenIds: readonly string[];
  /** The folders of the server, for the "All machines" view. Null for a server that keeps none. */
  layout: SidebarLayoutSnapshot | null;
}

/** What the "All machines" view reads of one server that answered. */
export interface MachineSidebarEntry {
  /** The agents that the server shows, without the hidden ones. */
  agents: readonly ClientAgentSummary[];
  reads: Readonly<Record<string, ConversationReadState>>;
  layout: SidebarLayoutSnapshot | null;
  /** The agents are from the last good read or the saved frame. A new read is on its way. */
  stale: boolean;
}

const EMPTY_ENTRY = { stale: false, agents: [], reads: {}, hiddenIds: [], layout: null } as const;

/**
 * A read that can succeed on the next try. Access that ended, and a host that needs an update, are
 * not in this set: those stay a failure even when saved agents exist.
 */
const TRANSIENT_AGENT_READ = new Set([
  "http/504/remote_timeout",
  "http/503/remote_disconnected",
  "signal/host_unavailable",
  "transport/connect_failed",
]);

/** Whether a failed agent read should keep the saved agents and try again. */
function transientAgentListError(error: unknown): boolean {
  const reference = errorReference(error);
  if (!reference) return false;
  return TRANSIENT_AGENT_READ.has(reference) || reference.startsWith("network/");
}

/** Whether the store shows an agent: one that nobody hid, on this computer or on its joined server. */
function agentShown(entry: MachineEntry, agent: ClientAgentSummary): boolean {
  return !agent.hiddenAt && !entry.hiddenIds.includes(agent.id);
}

/**
 * A new message reads the list of its server again after this wait. The wait does not restart, so a
 * busy server is read at most once in this time and its list does not stay old while it works.
 */
const RELOAD_DELAY_MS = 2000;

/** A joined server must be online to answer. The server of this computer always answers. */
function serverReachable(server: ServerSummary): boolean {
  return server.kind === "local" || server.state === "online";
}

/** The reference of the issue when Signal says that the host is not connected to it. */
const HOST_NOT_ON_SIGNAL = "signal/host_unavailable";

/**
 * Main shows a joined server as "offline" or "error" between its reconnect attempts too. Only a host
 * that Signal says is not connected is offline; a server that main tries again is "reconnecting". A
 * failure that no retry fixes, and a stopped local server on this computer, keep their state.
 */
export function machineState(server: ServerSummary): MachineState {
  if (server.hostedSleep) return "sleeping";
  if (server.kind === "local") return "online";
  if (server.state === "online" || server.state === "incompatible") return server.state;
  if (server.issue?.reference === HOST_NOT_ON_SIGNAL) return "offline";
  if (server.state === "connecting" || server.thisComputer) return server.state;
  if (server.state === "offline" || server.issue?.retryable === true) return "reconnecting";
  return server.state;
}

/**
 * Whether a message for this server can go out now. A server that is offline, connecting or trying
 * again cannot answer: a message for it waits. Other states send as before, so their failures show.
 */
export function serverAcceptsSends(server: ServerSummary): boolean {
  if (server.capabilitiesPending) return false;
  const state = machineState(server);
  return state !== "offline" && state !== "connecting" && state !== "reconnecting";
}

/**
 * The agents of every server, for the Machines page and the "All machines" view of the sidebar. Main
 * keeps one connection to each joined server, so the store reads each one without a switch. A server
 * is read when it comes online and again when its agents change; one that does not answer keeps its
 * state, and the other servers still show. While `enabled` is false the store reads nothing; it reads
 * every server again when it turns on.
 */
export function createMachinesStore(options: {
  servers: () => readonly ServerSummary[];
  enabled?: (() => boolean) | undefined;
  accountId?: (() => string | null) | undefined;
  /** Agents from the last load of a joined server, used when a short failure has nothing newer. */
  savedAgents?: ((serverId: string) => readonly ClientAgentSummary[] | null) | undefined;
}) {
  const enabled = () => options.enabled?.() !== false;
  const [entries, setEntries] = createStore<Record<string, MachineEntry>>({});
  /** Bumped for each read of a server, so an answer of an earlier read is dropped. */
  const generations = new Map<string, number>();
  /**
   * The newest layout that an event gave for each server. A read that started before the event can
   * answer an older revision; the newer one wins.
   */
  const eventLayouts = new Map<string, SidebarLayoutSnapshot>();
  const reloads = new Map<string, ReturnType<typeof setTimeout>>();
  const readsReloads = new Map<string, ReturnType<typeof setTimeout>>();
  // A result belongs to the account and server that asked for it.
  createEffect(
    () => ({ account: options.accountId?.(), ids: options.servers().map((server) => server.id) }),
    ({ account, ids }, previous) => {
      const removed = (previous?.ids ?? []).filter(
        (id) => id !== "local" && (account !== previous?.account || !ids.includes(id)),
      );
      for (const id of removed) {
        generations.delete(id);
        eventLayouts.delete(id);
        clearTimeout(reloads.get(id));
        reloads.delete(id);
        clearTimeout(readsReloads.get(id));
        readsReloads.delete(id);
      }
      setEntries((draft) => {
        for (const id of removed) delete draft[id];
      });
    },
  );
  onCleanup(() => {
    for (const timer of reloads.values()) clearTimeout(timer);
    for (const timer of readsReloads.values()) clearTimeout(timer);
    readsReloads.clear();
  });

  let nextGeneration = 0;
  async function load(serverId: string): Promise<void> {
    if (!untrack(() => options.servers().some((server) => server.id === serverId && serverReachable(server)))) return;
    const generation = ++nextGeneration;
    generations.set(serverId, generation);
    setEntries((draft) => {
      const previous = draft[serverId];
      // A read again keeps the agents on screen; only the first read shows the loading line.
      draft[serverId] = previous?.status === "ready" ? previous : { status: "loading", ...EMPTY_ENTRY };
    });
    const port = serversPort().agent;
    try {
      const [agents, reads, hidden, layout] = await Promise.all([
        port.listAgents(serverId),
        // The unread counts are extra: a server that cannot give them still shows its agents.
        port.listConversationReads(serverId).catch(() => undefined),
        // An older host has no hidden agents to give.
        port.listHiddenAgents(serverId).catch(() => undefined),
        // The folders are extra too: without them, every agent of the server shows in "Settled".
        port.getSidebarLayout(serverId).catch(() => undefined),
      ]);
      if (generations.get(serverId) !== generation) return;
      const eventLayout = eventLayouts.get(serverId);
      const newestLayout = eventLayout && (!layout || eventLayout.revision > layout.revision) ? eventLayout : layout;
      setEntries((draft) => {
        const previous = draft[serverId];
        draft[serverId] = {
          status: "ready",
          stale: false,
          agents,
          reads: reads ?? previous?.reads ?? {},
          hiddenIds: hidden?.agents.map((agent) => agent.agentId) ?? previous?.hiddenIds ?? [],
          layout: newestLayout === undefined ? (previous?.layout ?? null) : newestLayout,
        };
      });
    } catch (error) {
      if (generations.get(serverId) !== generation) return;
      const previous = untrack(() => entries[serverId]);
      const saved = options.savedAgents?.(serverId) ?? null;
      const agents = previous?.status === "ready" && previous.agents.length > 0 ? previous.agents : (saved ?? []);
      // A short failure keeps a usable list. A failure that does not pass, or a server with nothing
      // saved, shows the failure line.
      if (transientAgentListError(error) && agents.length > 0) {
        setEntries((draft) => {
          const current = draft[serverId];
          draft[serverId] = {
            status: "ready",
            stale: true,
            agents,
            reads: current?.reads ?? {},
            hiddenIds: current?.hiddenIds ?? [],
            layout: current?.layout ?? null,
          };
        });
        scheduleReload(serverId);
        return;
      }
      setEntries((draft) => {
        if (draft[serverId]?.status !== "ready") draft[serverId] = { status: "failed", ...EMPTY_ENTRY };
      });
    }
  }

  function scheduleReload(serverId: string): void {
    if (reloads.has(serverId)) return;
    reloads.set(
      serverId,
      setTimeout(() => {
        reloads.delete(serverId);
        void load(serverId);
      }, RELOAD_DELAY_MS),
    );
  }

  function scheduleReadsReload(serverId: string): void {
    if (readsReloads.has(serverId) || reloads.has(serverId)) return;
    readsReloads.set(
      serverId,
      setTimeout(() => {
        readsReloads.delete(serverId);
        void serversPort()
          .agent.listConversationReads(serverId)
          .then((reads) => {
            setEntries((draft) => {
              const entry = draft[serverId];
              if (entry?.status === "ready") entry.reads = reads;
            });
          })
          .catch(() => undefined);
      }, RELOAD_DELAY_MS),
    );
  }

  onSettled(() =>
    serversPort().agent.onScopedEvent(({ serverId, event }) => {
      if (event.type === "agents-changed") {
        // The event is newer than a read that is still on its way, so that read is dropped.
        generations.set(serverId, ++nextGeneration);
        setEntries((draft) => {
          const entry = draft[serverId];
          if (entry) {
            entry.status = "ready";
            entry.stale = false;
            entry.agents = event.agents;
          }
        });
        return;
      }
      // A folder that changes on its server changes in the view at once.
      if (event.type === "sidebar-layout-changed") {
        eventLayouts.set(serverId, event.layout);
        setEntries((draft) => {
          const entry = draft[serverId];
          if (entry?.status === "ready") entry.layout = event.layout;
        });
        return;
      }
      if (event.type === "hidden-agents-changed") {
        setEntries((draft) => {
          const entry = draft[serverId];
          if (entry?.status === "ready") entry.hiddenIds = event.agents.map((agent) => agent.agentId);
        });
        return;
      }
      // A new message can change its unread count; agents, hidden ids and sidebar layout arrive on their own push events.
      if ((event.type === "conversation" || event.type === "conversation-page") && enabled() && entries[serverId])
        scheduleReadsReload(serverId);
    }),
  );

  // Each server that is reachable is read once; one that comes online again is read again.
  const reachableIds = createMemo(() =>
    enabled()
      ? options
          .servers()
          .filter(serverReachable)
          .map((server) => server.id)
          .join("\n")
      : "",
  );
  createEffect(reachableIds, (ids, previous) => {
    const before = new Set(previous ? previous.split("\n") : []);
    for (const serverId of ids ? ids.split("\n") : []) {
      if (!before.has(serverId)) void load(serverId);
    }
  });

  function machineAgents(server: ServerSummary): MachineAgents {
    const entry = entries[server.id];
    if (!entry || entry.status === "loading") return { status: "loading" };
    if (entry.status === "failed") return { status: "failed" };
    return {
      status: "ready",
      agents: entry.agents
        .filter((agent) => agentShown(entry, agent))
        .map((agent) => ({
          id: agent.id,
          name: agent.name,
          title: agent.title,
          avatarSeed: agent.avatarSeed,
          avatarHue: agent.avatarHue,
          avatarColor: agent.avatarColor ?? null,
          avatarUrl: agent.avatarUrl,
          updatedAt: agent.updatedAt,
          unread: entry.reads[agent.id]?.unreadCount ?? 0,
          preview: agent.preview,
        })),
    };
  }

  const machines = createMemo((): Machine[] =>
    options.servers().map((server) => ({
      id: server.id,
      name: server.name,
      logoUrl: server.logoUrl,
      ...(server.appearance !== undefined ? { appearance: server.appearance } : {}),
      ...(server.hosted !== undefined ? { hosted: server.hosted } : {}),
      state: machineState(server),
      current: server.active,
      thisComputer: server.kind === "local" || server.thisComputer === true,
      agents: machineAgents(server),
    })),
  );

  /**
   * The read servers that the app still lists, but `skipServerId`. A server the user left keeps its
   * entry, and its old unread counts must not count.
   */
  function listedEntries(skipServerId: string | null, onlyServerId: string | null = null): [string, MachineEntry][] {
    const listed = new Set(options.servers().map((server) => server.id));
    return Object.entries(entries).filter(
      ([serverId, entry]) =>
        serverId !== skipServerId &&
        (onlyServerId === null || serverId === onlyServerId) &&
        listed.has(serverId) &&
        entry.status === "ready",
    );
  }

  /**
   * Marks each unread agent chat of the servers read through its newest message, then reads those
   * servers again. The open server is left out: its own read state marks it, so its rows change at once.
   */
  async function markAllRead(skipServerId: string | null, onlyServerId: string | null = null): Promise<void> {
    const port = serversPort().agent;
    const marked = listedEntries(skipServerId, onlyServerId).flatMap(([serverId, entry]) =>
      entry.agents
        .filter((agent) => agentShown(entry, agent) && (entry.reads[agent.id]?.unreadCount ?? 0) > 0)
        .map(async (agent) => {
          const page = await port.readConversationPage(
            { agentId: agent.id, anchor: { type: "latest" }, limit: 1 },
            serverId,
          );
          const latestMessageId = page.messages.at(-1)?.id;
          if (latestMessageId) {
            await port.markConversationRead({ agentId: agent.id, throughMessageId: latestMessageId }, serverId);
          }
          return serverId;
        }),
    );
    const results = await Promise.allSettled(marked);
    const serverIds = new Set(results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : [])));
    for (const serverId of serverIds) void load(serverId);
  }

  /** Whether an agent of a server other than `skipServerId` has a message that the user did not read. */
  function hasUnread(skipServerId: string | null, onlyServerId: string | null = null): boolean {
    return listedEntries(skipServerId, onlyServerId).some(([, entry]) =>
      entry.agents.some((agent) => agentShown(entry, agent) && (entry.reads[agent.id]?.unreadCount ?? 0) > 0),
    );
  }

  /** The agents, unread counts and folders that a server gave, or null while it gave none. */
  function sidebarEntry(serverId: string): MachineSidebarEntry | null {
    const entry = entries[serverId];
    if (entry?.status !== "ready") return null;
    return {
      agents: entry.agents.filter((agent) => agentShown(entry, agent)),
      reads: entry.reads,
      layout: entry.layout,
      stale: entry.stale,
    };
  }

  function rememberWorkspace(serverId: string, agents: ClientAgentSummary[]): void {
    setEntries((draft) => {
      const previous = draft[serverId];
      draft[serverId] = { ...EMPTY_ENTRY, ...previous, status: "ready", stale: false, agents };
    });
  }

  function rememberReads(serverId: string, reads: Record<string, ConversationReadState>): void {
    setEntries((draft) => {
      const entry = draft[serverId];
      if (entry) entry.reads = reads;
    });
  }

  function rememberRead(serverId: string, agentId: string, read: ConversationReadState): void {
    setEntries((draft) => {
      const entry = draft[serverId];
      if (entry) entry.reads[agentId] = read;
    });
  }

  async function mutateSidebarLayout(serverId: string, action: SidebarLayoutAction): Promise<SidebarLayoutSnapshot> {
    const layout = await serversPort().agent.mutateSidebarLayout(action, serverId);
    eventLayouts.set(serverId, layout);
    setEntries((draft) => {
      const entry = draft[serverId];
      if (entry?.status === "ready") entry.layout = layout;
    });
    return layout;
  }

  return {
    machines,
    mutateSidebarLayout,
    rememberRead,
    rememberReads,
    rememberWorkspace,
    sidebarEntry,
    /** Reads the agents of a server again. */
    reload: (serverId: string) => void load(serverId),
    markAllRead,
    hasUnread,
  };
}
