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
import type { RemoteWorkspaceFrame } from "./remote-workspace-frame";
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
const TRANSIENT_READ_ERRORS = new Set([
  "http/504/remote_timeout",
  "http/503/remote_disconnected",
  "signal/host_unavailable",
  "transport/connect_failed",
]);

/** Whether a failed read should keep the last good value and try again. */
export function transientReadError(error: unknown): boolean {
  const reference = errorReference(error);
  if (!reference) return false;
  return TRANSIENT_READ_ERRORS.has(reference) || reference.startsWith("network/");
}

/** Whether the store shows an agent: one that nobody hid, on this computer or on its joined server. */
function agentShown(entry: MachineEntry, agent: ClientAgentSummary): boolean {
  return !agent.hiddenAt && !entry.hiddenIds.includes(agent.id);
}

/**
 * A transient read failure retries after this wait. The wait does not restart, so a busy server is
 * read at most once in this time and its list does not stay old while it works.
 */
const RELOAD_DELAY_MS = 2000;
/**
 * Background conversation events coalesce their read-count refresh over this window so active
 * background servers do not trigger a `listConversationReads` RPC on every message tick.
 */
const EVENT_READ_DELAY_MS = 5000;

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
 * Whether a message for this joined server may wait in the outbox while the server is not ready. True
 * for a server that connects, reconnects or is offline. False for a server that is asleep (waking it is
 * a choice), has an incompatible version or has failed with an error that no retry fixes.
 */
export function serverHoldsSends(server: ServerSummary): boolean {
  if (server.kind !== "remote") return false;
  const state = machineState(server);
  return state !== "incompatible" && state !== "error" && state !== "sleeping";
}

type ServerRead = "agents" | "reads" | "hiddenIds" | "layout";

type SavedMachineFrame = Pick<RemoteWorkspaceFrame, "agents" | "sidebarLayout" | "hiddenAgents">;

interface MachineConnection {
  account: string | null | undefined;
  sequence: number | undefined;
  pending: Partial<Record<ServerRead, symbol>>;
  timers: Partial<Record<ServerRead, ReturnType<typeof setTimeout>>>;
  loaded: Set<ServerRead>;
  liveLayout?: SidebarLayoutSnapshot;
  readUpdates?: Map<string, ConversationReadState>;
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
  /** The active server owned by `ServerScope`, which skips redundant reads here. */
  activeServerId?: (() => string) | undefined;
  /** The last workspace frame of this account and server. */
  savedFrame?: ((serverId: string) => SavedMachineFrame | null) | undefined;
}) {
  const enabled = () => options.enabled?.() !== false;
  const isActiveServer = (serverId: string) => options.activeServerId?.() === serverId;
  const [entries, setEntries] = createStore<Record<string, MachineEntry>>({});
  const connections = new Map<string, MachineConnection>();

  function serverAccount(serverId: string) {
    return serverId === "local" ? null : options.accountId?.();
  }

  function clearConnection(serverId: string): void {
    for (const timer of Object.values(connections.get(serverId)?.timers ?? {})) clearTimeout(timer);
    connections.delete(serverId);
  }

  function isCurrent(serverId: string, connection: MachineConnection): boolean {
    return untrack(
      () =>
        connections.get(serverId) === connection &&
        serverAccount(serverId) === connection.account &&
        options
          .servers()
          .some(
            (server) =>
              server.id === serverId && serverReachable(server) && server.connectionSequence === connection.sequence,
          ),
    );
  }

  function connectionFor(serverId: string): MachineConnection | undefined {
    return untrack(() => {
      const server = options.servers().find((candidate) => candidate.id === serverId);
      if (!server || !serverReachable(server)) return undefined;
      const account = serverAccount(serverId);
      const current = connections.get(serverId);
      if (current && current.account === account && current.sequence === server.connectionSequence) return current;
      clearConnection(serverId);
      if (current && current.account !== account) {
        setEntries((draft) => {
          delete draft[serverId];
        });
      }
      const connection: MachineConnection = {
        account,
        sequence: server.connectionSequence,
        pending: {},
        timers: {},
        loaded: new Set(),
      };
      connections.set(serverId, connection);
      return connection;
    });
  }

  function supersede(connection: MachineConnection, field: ServerRead): void {
    delete connection.pending[field];
    clearTimeout(connection.timers[field]);
    delete connection.timers[field];
  }

  /** A newer read or update supersedes only the field it changes. */
  function beginRead(serverId: string, connection: MachineConnection, field: ServerRead): () => boolean {
    supersede(connection, field);
    const read = Symbol();
    connection.pending[field] = read;
    return () => enabled() && isCurrent(serverId, connection) && connection.pending[field] === read;
  }

  function scheduleRead(
    serverId: string,
    connection: MachineConnection,
    field: ServerRead,
    loadField: () => void,
    delayMs = RELOAD_DELAY_MS,
  ) {
    if (connection.timers[field] || !enabled() || !isCurrent(serverId, connection)) return;
    connection.timers[field] = setTimeout(() => {
      delete connection.timers[field];
      if (enabled() && isCurrent(serverId, connection)) loadField();
    }, delayMs);
  }

  function ensureEntry(serverId: string): void {
    setEntries((draft) => {
      // Workspace and read counts can arrive in one turn. Only the draft sees the pending roster.
      if (draft[serverId]) return;
      const frame = serverId === "local" ? null : untrack(() => options.savedFrame?.(serverId));
      draft[serverId] = {
        ...EMPTY_ENTRY,
        status: "loading",
        layout: frame?.sidebarLayout ?? null,
        hiddenIds: frame?.hiddenAgents.map((agent) => agent.agentId) ?? [],
      };
    });
  }

  async function loadAgents(serverId: string, connection: MachineConnection): Promise<void> {
    const current = beginRead(serverId, connection, "agents");
    try {
      const agents = await serversPort().agent.listAgents(serverId);
      if (current()) rememberWorkspace(serverId, agents);
    } catch (error) {
      if (!current()) return;
      const previous = entries[serverId];
      const transient = transientReadError(error);
      const agents = previous?.status === "ready" ? previous.agents : (options.savedFrame?.(serverId)?.agents ?? []);
      setEntries((draft) => {
        const entry = draft[serverId];
        if (!entry) return;
        if (transient && agents.length > 0) {
          entry.status = "ready";
          entry.stale = true;
          entry.agents = agents;
        } else if (entry.status !== "ready") {
          entry.status = "failed";
        }
      });
      if (transient) scheduleRead(serverId, connection, "agents", () => void loadAgents(serverId, connection));
    }
  }

  async function loadReads(serverId: string, connection: MachineConnection): Promise<void> {
    const current = beginRead(serverId, connection, "reads");
    const updates = new Map<string, ConversationReadState>();
    connection.readUpdates = updates;
    // The server can still show its agents if it cannot give the unread counts.
    const reads = await serversPort()
      .agent.listConversationReads(serverId)
      .catch((error) => {
        if (current() && transientReadError(error))
          scheduleRead(serverId, connection, "reads", () => void loadReads(serverId, connection));
        return undefined;
      });
    if (connection.readUpdates === updates) delete connection.readUpdates;
    if (current() && reads) rememberReads(serverId, { ...reads, ...Object.fromEntries(updates) });
  }

  async function loadHiddenIds(serverId: string, connection: MachineConnection): Promise<void> {
    const current = beginRead(serverId, connection, "hiddenIds");
    // An older host has no hidden agents to give.
    const hidden = await serversPort()
      .agent.listHiddenAgents(serverId)
      .catch((error) => {
        if (current() && transientReadError(error))
          scheduleRead(serverId, connection, "hiddenIds", () => void loadHiddenIds(serverId, connection));
        return undefined;
      });
    if (!current() || !hidden) return;
    connection.loaded.add("hiddenIds");
    setEntries((draft) => {
      const entry = draft[serverId];
      if (entry) entry.hiddenIds = hidden.agents.map((agent) => agent.agentId);
    });
  }

  function receiveLayout(serverId: string, connection: MachineConnection, layout: SidebarLayoutSnapshot): void {
    // A saved frame can come from an earlier connection. Compare only live revisions on this connection.
    if (connection.liveLayout && layout.revision < connection.liveLayout.revision) return;
    connection.liveLayout = layout;
    connection.loaded.add("layout");
    clearTimeout(connection.timers.layout);
    delete connection.timers.layout;
    setEntries((draft) => {
      const entry = draft[serverId];
      if (entry) entry.layout = layout;
    });
  }

  async function loadLayout(serverId: string, connection: MachineConnection): Promise<void> {
    const current = beginRead(serverId, connection, "layout");
    const previous = connection.liveLayout;
    try {
      const layout = await serversPort().agent.getSidebarLayout(serverId);
      if (current()) receiveLayout(serverId, connection, layout);
    } catch (error) {
      if (current() && connection.liveLayout === previous && transientReadError(error))
        scheduleRead(serverId, connection, "layout", () => void loadLayout(serverId, connection));
    }
  }

  function load(serverId: string): void {
    const connection = connectionFor(serverId);
    if (!enabled() || !connection) return;
    ensureEntry(serverId);
    void loadAgents(serverId, connection);
    void loadReads(serverId, connection);
    void loadHiddenIds(serverId, connection);
    void loadLayout(serverId, connection);
  }

  /** Reads only the fields of a server that have not already been populated on this connection. */
  function loadMissing(serverId: string): void {
    const connection = connectionFor(serverId);
    if (!enabled() || !connection) return;
    ensureEntry(serverId);
    if (!connection.loaded.has("agents")) void loadAgents(serverId, connection);
    if (!connection.loaded.has("reads")) void loadReads(serverId, connection);
    if (!connection.loaded.has("hiddenIds")) void loadHiddenIds(serverId, connection);
    if (!connection.loaded.has("layout")) void loadLayout(serverId, connection);
  }

  onSettled(() =>
    serversPort().agent.onScopedEvent(({ serverId, event }) => {
      const connection = connections.get(serverId);
      if (!connection || !isCurrent(serverId, connection)) return;
      if (event.type === "agents-changed") {
        rememberWorkspace(serverId, event.agents);
      } else if (event.type === "sidebar-layout-changed") {
        receiveLayout(serverId, connection, event.layout);
      } else if (event.type === "hidden-agents-changed") {
        supersede(connection, "hiddenIds");
        connection.loaded.add("hiddenIds");
        setEntries((draft) => {
          const entry = draft[serverId];
          if (entry) entry.hiddenIds = event.agents.map((agent) => agent.agentId);
        });
      } else if (event.type === "conversation-page" && event.page.readState) {
        rememberRead(serverId, event.page.agentId, event.page.readState);
      } else if (
        event.type === "conversation" ||
        event.type === "conversation-page" ||
        event.type === "conversation-invalidated"
      ) {
        // The active server updates its own read state via `ServerScope` and `rememberRead`.
        if (untrack(() => isActiveServer(serverId))) return;
        if (connection.pending.reads) return;
        scheduleRead(serverId, connection, "reads", () => void loadReads(serverId, connection), EVENT_READ_DELAY_MS);
      }
    }),
  );

  createEffect(
    () => ({
      enabled: enabled(),
      account: options.accountId?.(),
      servers: options.servers().map((server) => ({
        id: server.id,
        reachable: serverReachable(server),
        sequence: server.connectionSequence,
      })),
    }),
    (current, previous) => {
      const servers = new Map(current.servers.map((server) => [server.id, server]));
      const previousServers = new Map(previous?.servers.map((server) => [server.id, server]));
      for (const [serverId, before] of previousServers) {
        const server = servers.get(serverId);
        const accountChanged = serverId !== "local" && current.account !== previous?.account;
        if (!server || accountChanged) {
          clearConnection(serverId);
          setEntries((draft) => {
            delete draft[serverId];
          });
        } else if (!server.reachable || before.sequence !== server.sequence || !current.enabled) {
          clearConnection(serverId);
        }
      }
      if (!current.enabled) return;
      for (const server of current.servers) {
        const before = previousServers.get(server.id);
        const accountChanged = server.id !== "local" && current.account !== previous?.account;
        if (
          server.reachable &&
          !untrack(() => isActiveServer(server.id)) &&
          (!previous?.enabled || !before?.reachable || before.sequence !== server.sequence || accountChanged)
        ) {
          load(server.id);
        }
      }
    },
  );

  onCleanup(() => {
    for (const serverId of connections.keys()) clearConnection(serverId);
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
    for (const serverId of serverIds) load(serverId);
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
    const connection = connectionFor(serverId);
    if (!connection) return;
    supersede(connection, "agents");
    connection.loaded.add("agents");
    ensureEntry(serverId);
    setEntries((draft) => {
      const previous = draft[serverId];
      draft[serverId] = { ...EMPTY_ENTRY, ...previous, status: "ready", stale: false, agents };
    });
  }

  function rememberReads(serverId: string, reads: Record<string, ConversationReadState>): void {
    const connection = connectionFor(serverId);
    if (!connection) return;
    supersede(connection, "reads");
    connection.loaded.add("reads");
    delete connection.readUpdates;
    ensureEntry(serverId);
    setEntries((draft) => {
      const entry = draft[serverId];
      if (entry) entry.reads = reads;
    });
  }

  function rememberRead(serverId: string, agentId: string, read: ConversationReadState): void {
    const connection = connectionFor(serverId);
    if (!connection) return;
    connection.readUpdates?.set(agentId, read);
    setEntries((draft) => {
      const entry = draft[serverId];
      if (entry) entry.reads[agentId] = read;
    });
  }

  async function mutateSidebarLayout(serverId: string, action: SidebarLayoutAction): Promise<SidebarLayoutSnapshot> {
    const connection = connectionFor(serverId);
    const layout = await serversPort().agent.mutateSidebarLayout(action, serverId);
    if (connection && isCurrent(serverId, connection)) receiveLayout(serverId, connection, layout);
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
    reload: load,
    /** Reads only fields not yet populated on the current connection. */
    reloadMissing: loadMissing,
    markAllRead,
    hasUnread,
  };
}
