import {
  type AgentEvent,
  type AgentNotificationLevelsSnapshot,
  type AgentRuntimeSnapshot,
  type AgentTaskReadState,
  type AgentTasksSnapshot,
  type ClientAgentSummary,
  isClientAgentSummary,
  isSidebarLayoutSnapshot,
  type ServerNotificationLevel,
  type SetAgentNotificationLevelInput,
  type SidebarLayoutAction,
  type SidebarLayoutSnapshot,
  type TeamRealtimeEvent,
  type ThreadSettlementSnapshot,
  type UpdateThreadSettlementInput,
} from "@pokebots/contracts/ipc";
import { guardedDecoder, guardedListDecoder } from "@pokebots/contracts/ipc-decoding";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import { AGENT_NOTIFICATION_LEVELS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-notification-levels-v1";
import { AGENT_TASKS_SUMMARIES_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-tasks-summaries-v1";
import {
  AGENT_TASKS_SUMMARY_CAPABILITY,
  AGENT_TASKS_SUMMARY_ROUTES,
  isAgentTasksSummary,
  mergeAgentTasksSummary,
} from "@pokebots/contracts/team-protocol/agent-tasks-summary-v1";
import { AGENT_TASKS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-tasks-v1";
import { AGENT_THREAD_PURPOSE_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-purpose-v1";
import { AGENT_THREAD_READS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-reads-v1";
import { SERVER_SAFE_MODE_CAPABILITY } from "@pokebots/contracts/team-protocol/server-safe-mode-v1";
import {
  SIDEBAR_FOLDERS_CAPABILITY,
  SIDEBAR_FOLDERS_ROUTES,
} from "@pokebots/contracts/team-protocol/sidebar-folders-v1";
import type { TeamProtocolV2Json } from "@pokebots/contracts/team-protocol/v2";
import { runTeamEffect } from "@pokebots/team-client";
import { agentEventCanNotify } from "@pokebots/team-client/agent-notifications";
import { AgentThreadLists, readAgentTasksSummaries } from "@pokebots/team-client/agent-thread-lists";
import type { RemoteTeamHost } from "@pokebots/team-client/remote-directory";
import type { createRemoteTeamPeer, RemoteTeamPeerActions } from "@pokebots/team-client/remote-peer";
import { createRemoteConnectionRecovery } from "@pokebots/team-client/remote-recovery";
import {
  listAgentNotificationLevels,
  readThreadSettlement,
  setAgentNotificationLevel,
  setOwnServerNotificationLevel,
  updateThreadSettlement,
} from "@pokebots/team-client/team-admin-requests";
import {
  listAgentTasks,
  listAgentThreadReads,
  readAgentThreadPurposes,
  type TeamApiRequest,
} from "@pokebots/team-client/team-api-requests";
import { currentText } from "@pokebots/ui/text";
import { referenceFrom } from "@pokebots/user-errors";
import { Effect } from "effect";
import { recordWebConnection } from "./web-connection-log";
import { readWebHostCompatibility } from "./web-host-compatibility";
import {
  type acquireWebHostLock,
  decodeWebHostTabMessage,
  type WebHostState,
  type WebHostTabMessage,
} from "./web-host-lock";

const decodeTasksSummary = guardedDecoder(isAgentTasksSummary, "agent tasks summary response");

/** After another tab asks for a host, this tab does not ask for its lock again for this long. */
const RELEASED_HOST_REST_MS = 30_000;

type Peer = ReturnType<typeof createRemoteTeamPeer>;
type PeerActions = Parameters<typeof createRemoteTeamPeer>[0];

/** A live status connection that the opened host takes over, with the host's tab lock. */
interface WebHostHandover {
  peer: Peer;
  /** Set `current` to the opened host's actions: the status connection no longer hears the peer. */
  actions: PeerActions;
  releaseLock: () => void;
  capabilities: readonly string[];
}

/** A host request that failed. `reference` names the status or the transport failure. */
export class WebHostRequestError extends Error {
  constructor(
    message: string,
    readonly reference: string | null,
  ) {
    super(message);
  }
}

interface HostEntry {
  host: RemoteTeamHost;
  stop: AbortController;
  releaseLock: (() => void) | null;
  peer: Peer | null;
  actions: PeerActions | null;
  recovery: ReturnType<typeof createRemoteConnectionRecovery> | null;
  /** The connect command in progress. Its bootstrap can still end the session after `dispose`. */
  connecting: Promise<unknown> | null;
  /** Session ends in progress. The peer starts some without waiting, for example after a protocol error. */
  endingSessions: Set<Promise<void>>;
  incompatible: boolean;
  /** The capabilities of the host, or null until it has answered on this connection. */
  capabilities: readonly string[] | null;
  /** The host's agents, for the name and the notification switch of an event's agent. */
  agents: ClientAgentSummary[];
  /** Counts `agents-changed` events, so a list read that started before one is dropped. */
  agentsRevision: number;
  /**
   * Signal said that the host is not connected to it. The host stays "offline" until it is online again;
   * without this word, a host between two attempts is "reconnecting", not offline.
   */
  hostOffline: boolean;
}

/** The events of a host that this tab has not opened that a notification can show or withdraw. */
export type WebHostNotice = Extract<
  AgentEvent,
  {
    type:
      | "prompt"
      | "approval"
      | "browser-takeover-requested"
      | "turn-completed"
      | "error"
      | "agent-input-resolved"
      | "browser-takeover-resolved";
  }
>;

/** Whether a host event can show a notification, or resolves the request of one. */
export function isWebHostNotice(event: AgentEvent | TeamRealtimeEvent): event is WebHostNotice {
  return (
    agentEventCanNotify(event) || event.type === "agent-input-resolved" || event.type === "browser-takeover-resolved"
  );
}

export interface WebHostConnections {
  /** The hosts of the account. Every host that this tab has not opened gets a status connection. */
  setHosts(hosts: readonly RemoteTeamHost[]): void;
  /** The host this tab opens, or null. Resolves when its status connection has ended. */
  select(hostId: string | null): Promise<void>;
  /**
   * Takes the online status connection of a host that this tab opens, with its lock, so the open needs
   * no new session or path. Returns null when the host has no online status connection. Call before `select`.
   */
  handOver(hostId: string): WebHostHandover | null;
  /**
   * Returns a live opened-host connection back to the warm background pool instead of closing it.
   * Returns true if accepted into the pool (caller should NOT retire/close it).
   */
  returnHandover(hostId: string, handover: WebHostHandover, agents?: readonly ClientAgentSummary[]): boolean;
  /** Latest known agent summaries for every background host. */
  agentsByHost(): Record<string, ClientAgentSummary[]>;
  /** The host says what an agent made each thread for: the `agent-thread-purpose-v1` routes. */
  purposed?(hostId: string): boolean;
  listTasks?(hostId: string, agentId: string): Promise<AgentTasksSnapshot | undefined>;
  listTaskReads?(hostId: string, agentId: string): Promise<readonly AgentTaskReadState[]>;
  updateThreadSettlement?(hostId: string, input: UpdateThreadSettlementInput): Promise<ThreadSettlementSnapshot>;
  readThreadSettlement?(hostId: string): Promise<ThreadSettlementSnapshot>;
  readSidebarLayout?(hostId: string): Promise<SidebarLayoutSnapshot | null>;
  mutateSidebarLayout?(hostId: string, action: SidebarLayoutAction): Promise<SidebarLayoutSnapshot>;
  onSidebarLayout?(listener: (hostId: string, layout: SidebarLayoutSnapshot) => void): () => void;
  onThreadSettlement?(listener: (hostId: string, snapshot: ThreadSettlementSnapshot) => void): () => void;
  onTaskList?(listener: (hostId: string, snapshot: AgentTasksSnapshot) => void): () => void;
  /** Whether this tab holds the lock of the opened host. Only then does it speak for that host. */
  holdSelected(hostId: string, held: boolean): void;
  /** The state of the opened host, for the other tabs. */
  reportSelected(hostId: string, state: WebHostState): void;
  refresh(): void;
  /**
   * The user's own level for each agent of a host that this tab has not opened. A host without
   * `agent-notification-levels-v1` has none. Rejects while the host has no connection.
   */
  agentNotificationLevels(hostId: string): Promise<AgentNotificationLevelsSnapshot>;
  /** The capabilities of a host that this tab has not opened, or null until it answered on its connection. */
  capabilities(hostId: string): readonly string[] | null;
  /** A Team API request to a host that this tab has not opened. Throws while the host has no connection. */
  request(hostId: string): TeamApiRequest;
  /**
   * Posts one Web Push registration request (`push-notifications-web-v1`) to a host that this tab has not
   * opened. Rejects while the host has no connection.
   */
  postWebPush(hostId: string, path: string, body: TeamProtocolV2Json): Promise<void>;
  /**
   * The agents and the user's own levels of a host that this tab has not opened, for the notification
   * settings. `levels` is null on a host without `agent-notification-levels-v1`.
   */
  notificationSettings(hostId: string): Promise<WebHostNotificationSettings>;
  /** Sets the user's own level for one agent of a host that this tab has not opened. */
  setAgentNotificationLevel(
    hostId: string,
    input: SetAgentNotificationLevelInput,
  ): Promise<AgentNotificationLevelsSnapshot>;
  /** Sets the user's own level of a host that this tab has not opened, for all of their devices. */
  setOwnServerNotificationLevel(
    hostId: string,
    level: ServerNotificationLevel | null,
  ): Promise<AgentNotificationLevelsSnapshot>;
  dispose(): Promise<void>;
}

/** What the notification settings show for one host. `levels` is null when the host keeps none. */
export interface WebHostNotificationSettings {
  agents: ClientAgentSummary[];
  levels: AgentNotificationLevelsSnapshot | null;
}

/**
 * One status connection for each host that this tab has not opened, as the mobile app keeps one for
 * each server. A connection holds the host's tab lock, so one browser has at most one peer for each
 * host; the tabs share one logical session for it. Other tabs learn the state from the channel.
 */
export function createWebHostConnections(options: {
  accountId: string;
  channel: BroadcastChannel;
  actions: Pick<RemoteTeamPeerActions, "getBootstrap" | "endSession" | "requestIntegrationGrant">;
  createPeer: typeof createRemoteTeamPeer;
  /**
   * The opened host's peer options apart from `waitForHost`, so a status connection can become it. A
   * status connection also waits for the host, as the opened host does.
   */
  peerOptions?: Pick<NonNullable<Parameters<typeof createRemoteTeamPeer>[1]>, "hostProtocols" | "clientProtocol">;
  acquireHostLock: typeof acquireWebHostLock;
  /** Throws when the host identity differs from the pinned one. */
  pinHostKey(host: RemoteTeamHost): void;
  onState(hostId: string, state: WebHostState): void;
  /** The host revoked the session. The membership may have ended. */
  onSessionRevoked(hostId: string): void;
  /** An event of a host this tab has not opened, with the host's agents, for a notification. */
  onNotice?(hostId: string, event: WebHostNotice, agents: ClientAgentSummary[]): void;
  /** Called whenever a background host's agent summary list updates. */
  onAgentsChanged?(hostId: string, agents: ClientAgentSummary[]): void;
  onBackgroundWork?(hostId: string, work: AgentRuntimeSnapshot["backgroundWork"]): void;
}): WebHostConnections {
  const { channel } = options;
  const entries = new Map<string, HostEntry>();
  const states = new Map<string, WebHostState>();
  const taskListListeners = new Set<(hostId: string, snapshot: AgentTasksSnapshot) => void>();
  const settlementListeners = new Set<(hostId: string, snapshot: ThreadSettlementSnapshot) => void>();
  const sidebarLayoutListeners = new Set<(hostId: string, layout: SidebarLayoutSnapshot) => void>();
  function applySidebarEvent(hostId: string, event: AgentEvent | TeamRealtimeEvent): void {
    if (event.type === "runtime-snapshot") options.onBackgroundWork?.(hostId, event.snapshot.backgroundWork);
    if (event.type === "sidebar-layout-changed") {
      for (const listener of sidebarLayoutListeners) listener(hostId, event.layout);
      return;
    }
    if (event.type === "thread-settlement-changed") {
      for (const listener of settlementListeners)
        listener(hostId, { threads: event.threads, updatedAt: event.updatedAt });
      return;
    }
    if (event.type !== "agent-tasks-changed") return;
    for (const listener of taskListListeners) listener(hostId, event.snapshot);
  }
  const restingUntil = new Map<string, number>();
  const restTimers = new Set<ReturnType<typeof setTimeout>>();
  let hosts: readonly RemoteTeamHost[] = [];
  let selected: { hostId: string; state: WebHostState; held: boolean } | null = null;
  let disposed = false;

  function post(message: WebHostTabMessage): void {
    try {
      channel.postMessage(message);
    } catch {
      // A closed channel only costs the other tabs a state.
    }
  }
  function setState(hostId: string, state: WebHostState, local = true): void {
    if (states.get(hostId) === state) return;
    states.set(hostId, state);
    options.onState(hostId, state);
    if (local) post({ type: "state", hostId, state });
  }
  function holds(hostId: string): boolean {
    return Boolean(entries.get(hostId)?.releaseLock) || (selected?.hostId === hostId && selected.held);
  }

  function start(host: RemoteTeamHost): void {
    const entry: HostEntry = {
      host,
      stop: new AbortController(),
      releaseLock: null,
      peer: null,
      actions: null,
      recovery: null,
      connecting: null,
      endingSessions: new Set(),
      incompatible: false,
      capabilities: null,
      agents: [],
      agentsRevision: 0,
      hostOffline: false,
    };
    entries.set(host.hostId, entry);
    options.acquireHostLock(options.accountId, host.hostId, { wait: entry.stop.signal }).then(
      (release) => {
        if (entries.get(host.hostId) !== entry) {
          release();
          return;
        }
        entry.releaseLock = release;
        connect(entry);
      },
      () => undefined,
    );
  }

  function connect(entry: HostEntry): void {
    const { host } = entry;
    // The peer's code goes with its text, so the recovery keeps both.
    const failed = (message: string | null | undefined, reference: string | undefined) =>
      new WebHostRequestError(message ?? currentText().t("webClient.error.connectionUnavailable"), reference ?? null);
    const actions: PeerActions = {
      current: {
        getBootstrap: options.actions.getBootstrap,
        ...(options.actions.requestIntegrationGrant && {
          requestIntegrationGrant: options.actions.requestIntegrationGrant,
        }),
        endSession(sessionId) {
          const ending = options.actions.endSession(sessionId);
          entry.endingSessions.add(ending);
          void ending.then(
            () => entry.endingSessions.delete(ending),
            () => entry.endingSessions.delete(ending),
          );
          return ending;
        },
        async onConnectionUpdate(update) {
          if (entries.get(host.hostId) !== entry) return;
          // A resync can follow lost events, an `agents-changed` among them.
          if (
            update.state === "online" &&
            update.resync &&
            !entry.incompatible &&
            (options.onNotice || options.onAgentsChanged)
          )
            void readAgents(entry);
          // Signal holds the attempt until the host connects. The attempt continues, so the recovery
          // reports no state for this wait.
          if (update.hostOffline) {
            entry.hostOffline = true;
            setState(host.hostId, "offline");
          }
          if (update.state !== "offline") return;
          if (update.code === "session_revoked") options.onSessionRevoked(host.hostId);
          if (update.code === "protocol_error") entry.recovery?.suspend(failed(update.message, update.reference));
          else entry.recovery?.offline(failed(update.message, update.reference));
        },
        // The background connection keeps sidebar rows and notifications current.
        async onTeamEvent(_hostId, event) {
          if (entries.get(host.hostId) !== entry) return;
          applySidebarEvent(host.hostId, event);
          if (event.type === "agents-changed") {
            entry.agents = event.agents;
            entry.agentsRevision += 1;
            options.onAgentsChanged?.(host.hostId, entry.agents);
          } else if (isWebHostNotice(event)) options.onNotice?.(host.hostId, event, entry.agents);
        },
      },
    };
    // Signal holds the attempt while the host is offline, as for the opened host. Without the hold,
    // each attempt failed at once, and the recovery asked for a new ticket five times in each
    // 70 seconds for as long as the tab stayed open. The held attempt asks for a ticket only when
    // the host can be on another Signal machine, at most each 5 minutes.
    const peer = options.createPeer(actions, { ...options.peerOptions, waitForHost: true });
    entry.actions = actions;
    entry.peer = peer;
    const recovery = createRemoteConnectionRecovery(
      async () => {
        entry.incompatible = false;
        entry.capabilities = null;
        try {
          options.pinHostKey(host);
        } catch (error) {
          recovery.suspend(error);
          return;
        }
        const connecting = peer.execute({
          id: crypto.randomUUID(),
          type: "connect",
          hostId: host.hostId,
          hostPublicKey: host.devicePublicKey,
        });
        entry.connecting = connecting;
        const connected = await connecting;
        if (!connected.ok) throw failed(connected.error, connected.reference);
        const { support, negotiated } = await readWebHostCompatibility(async () => {
          const response = await peer.execute({
            id: crypto.randomUUID(),
            type: "request",
            method: "GET",
            path: TEAM_API_ROUTES.compatibility,
            body: {},
          });
          if (!response.ok || (response.status ?? 500) >= 400)
            throw failed(
              response.error,
              response.status === undefined
                ? response.reference
                : (referenceFrom("http", response.status) ?? undefined),
            );
          return response.body;
        });
        // The same rule as opening the host, so the rail and the open agree. A host in safe mode
        // answers only with its reason, which the open host shows.
        if (negotiated.update || support.capabilities.includes(SERVER_SAFE_MODE_CAPABILITY)) {
          entry.incompatible = true;
          recovery.suspend();
        } else {
          entry.capabilities = support.capabilities;
          if (options.onNotice || options.onAgentsChanged) void readAgents(entry);
        }
      },
      () => undefined,
      (status) => {
        if (entries.get(host.hostId) !== entry) return;
        if (status.phase === "online") entry.hostOffline = false;
        setState(
          host.hostId,
          status.phase === "online"
            ? "online"
            : status.phase === "suspended"
              ? entry.incompatible
                ? "incompatible"
                : "error"
              : // A slow attempt and the wait for the next one are not offline. Only Signal says that.
                entry.hostOffline
                ? "offline"
                : status.phase === "connecting"
                  ? "connecting"
                  : "reconnecting",
        );
      },
      undefined,
      false,
      {
        client: "web",
        serverId: host.hostId,
        onRecord: recordWebConnection,
        blocked: () => false,
        cached: () => entry.agents.length > 0,
      },
    );
    entry.recovery = recovery;
    // Unlike mobile, a hidden tab keeps retrying: it holds the lock, so no other tab can take its place.
    recovery.setActive(true);
  }

  /** A Team API request on the status connection of a host. Throws while the host has no connection. */
  function hostRequest(hostId: string): { entry: HostEntry; request: TeamApiRequest } {
    const entry = entries.get(hostId);
    const peer = entry?.peer;
    if (!entry?.capabilities || !peer)
      throw new WebHostRequestError(currentText().t("webClient.error.connectionUnavailable"), null);
    const request: TeamApiRequest = async (method, path, decode, body = {}) => {
      const response = await peer.execute({ id: crypto.randomUUID(), type: "request", method, path, body });
      if (!response.ok || (response.status ?? 500) >= 400)
        throw new WebHostRequestError(
          response.error ?? currentText().t("webClient.error.requestIncomplete"),
          response.status === undefined ? (response.reference ?? null) : referenceFrom("http", response.status),
        );
      return decode(response.body);
    };
    return { entry, request };
  }

  const threadLists = new WeakMap<HostEntry, AgentThreadLists>();
  /** The thread lists of one status connection. A new connection starts with no reads that wait. */
  function threadListsOf(entry: HostEntry): AgentThreadLists {
    const known = threadLists.get(entry);
    if (known) return known;
    const has = (capability: string) => entry.capabilities?.includes(capability) ?? false;
    const request: TeamApiRequest = (...input) => {
      const current = hostRequest(entry.host.hostId);
      // The answer of a later connection is not for a call on this one.
      if (current.entry !== entry)
        throw new WebHostRequestError(currentText().t("webClient.error.connectionUnavailable"), null);
      return current.request(...input);
    };
    const lists = new AgentThreadLists({
      paged: () => has(AGENT_TASKS_SUMMARIES_CAPABILITY),
      readsWithList: () => has(AGENT_TASKS_SUMMARY_CAPABILITY),
      readsAfterList: true,
      page: async (body) => readAgentTasksSummaries(request, body),
      list: async (agentId) => {
        const listed = has(AGENT_TASKS_SUMMARY_CAPABILITY)
          ? mergeAgentTasksSummary(
              await request("POST", AGENT_TASKS_SUMMARY_ROUTES.summary, decodeTasksSummary, { agentId }),
            )
          : {
              snapshot: await runTeamEffect(
                listAgentTasks(request, agentId).pipe(Effect.mapError((error) => error.cause)),
              ),
            };
        if (!has(AGENT_THREAD_PURPOSE_CAPABILITY)) return listed;
        const snapshot = await runTeamEffect(
          readAgentThreadPurposes(request, listed.snapshot).pipe(Effect.mapError((error) => error.cause)),
        );
        return { ...listed, snapshot };
      },
      reads: async (agentId) =>
        runTeamEffect(listAgentThreadReads(request, agentId).pipe(Effect.mapError((error) => error.cause))),
    });
    threadLists.set(entry, lists);
    return lists;
  }

  /** The status stays online without the list. Notifications then wait for the next `agents-changed`. */
  async function readAgents(entry: HostEntry): Promise<void> {
    const revision = entry.agentsRevision;
    try {
      const response = await entry.peer?.execute({
        id: crypto.randomUUID(),
        type: "request",
        method: "GET",
        path: TEAM_API_ROUTES.agents.all,
        body: {},
      });
      if (entries.get(entry.host.hostId) !== entry || !response?.ok || (response.status ?? 500) >= 400) return;
      // An `agents-changed` that arrived during the read is newer than the read.
      if (entry.agentsRevision !== revision) return;
      entry.agents = guardedListDecoder(isClientAgentSummary, "teammates")(response.body);
      options.onAgentsChanged?.(entry.host.hostId, entry.agents);
    } catch {
      // As above: the status does not depend on the list.
    }
  }

  async function stop(hostId: string): Promise<void> {
    const entry = entries.get(hostId);
    if (!entry) return;
    entries.delete(hostId);
    entry.stop.abort();
    entry.recovery?.dispose();
    try {
      await entry.peer?.dispose();
      // A bootstrap that was still pending ends its session when it returns. The tab that asked for the
      // host would reuse that session, so the lock waits for it.
      await entry.connecting?.catch(() => undefined);
      await Promise.allSettled([...entry.endingSessions]);
    } finally {
      entry.releaseLock?.();
    }
  }

  function sync(): void {
    if (disposed) return;
    const listed = new Map(hosts.map((host) => [host.hostId, host]));
    for (const [hostId, entry] of entries) {
      const host = listed.get(hostId);
      if (!host || hostId === selected?.hostId || host.devicePublicKey !== entry.host.devicePublicKey)
        void stop(hostId);
    }
    const now = Date.now();
    for (const host of hosts) {
      if (host.hostId === selected?.hostId || entries.has(host.hostId)) continue;
      if ((restingUntil.get(host.hostId) ?? 0) > now) continue;
      restingUntil.delete(host.hostId);
      start(host);
    }
  }

  function listen(event: MessageEvent): void {
    const message = decodeWebHostTabMessage(event.data);
    if (!message || disposed) return;
    if (message.type === "query") {
      for (const [hostId, entry] of entries) {
        const state = states.get(hostId);
        if (entry.releaseLock && state) post({ type: "state", hostId, state });
      }
      if (selected?.held) post({ type: "state", hostId: selected.hostId, state: selected.state });
    } else if (message.type === "state") {
      if (!holds(message.hostId)) setState(message.hostId, message.state, false);
    } else if ((message.type === "release" || message.type === "take") && entries.has(message.hostId)) {
      // Also leave the queue: a queued request here would take the lock before the tab that asked.
      restingUntil.set(message.hostId, Date.now() + RELEASED_HOST_REST_MS);
      const timer = setTimeout(() => {
        restTimers.delete(timer);
        sync();
      }, RELEASED_HOST_REST_MS);
      restTimers.add(timer);
      void stop(message.hostId);
    }
  }
  channel.addEventListener("message", listen);
  post({ type: "query" });

  return {
    setHosts(next) {
      hosts = [...next];
      for (const hostId of states.keys()) {
        if (!hosts.some((host) => host.hostId === hostId)) states.delete(hostId);
      }
      sync();
    },
    async select(hostId) {
      const previous = selected?.hostId ?? null;
      selected = hostId === null ? null : { hostId, state: "connecting", held: false };
      if (hostId !== null) await stop(hostId);
      if (previous !== hostId) {
        // Its status connection reports again once it holds the lock, unless it was returned warm.
        if (previous && !entries.has(previous)) {
          states.delete(previous);
          options.onState(previous, "unknown");
        }
        sync();
      }
    },
    handOver(hostId) {
      const entry = entries.get(hostId);
      const { peer, actions, releaseLock } = entry ?? {};
      if (!entry || !peer || !actions || !releaseLock || !entry.capabilities || states.get(hostId) !== "online")
        return null;
      // The peer keeps its session and path. Its own session ends still finish before it reconnects.
      entries.delete(hostId);
      entry.stop.abort();
      entry.recovery?.dispose();
      return { peer, actions, releaseLock, capabilities: entry.capabilities };
    },
    returnHandover(hostId, handover, agents) {
      if (disposed || entries.has(hostId)) return false;
      const host = hosts.find((item) => item.hostId === hostId);
      if (!host) return false;
      const entry: HostEntry = {
        host,
        stop: new AbortController(),
        releaseLock: handover.releaseLock,
        peer: handover.peer,
        actions: handover.actions,
        recovery: null,
        connecting: null,
        endingSessions: new Set(),
        incompatible: false,
        capabilities: handover.capabilities,
        agents: agents ? [...agents] : [],
        agentsRevision: 0,
        hostOffline: false,
      };
      const failed = (message: string | null | undefined, reference: string | undefined) =>
        new WebHostRequestError(message ?? currentText().t("webClient.error.connectionUnavailable"), reference ?? null);
      handover.actions.current = {
        getBootstrap: options.actions.getBootstrap,
        ...(options.actions.requestIntegrationGrant && {
          requestIntegrationGrant: options.actions.requestIntegrationGrant,
        }),
        endSession(sessionId) {
          const ending = options.actions.endSession(sessionId);
          entry.endingSessions.add(ending);
          void ending.then(
            () => entry.endingSessions.delete(ending),
            () => entry.endingSessions.delete(ending),
          );
          return ending;
        },
        async onConnectionUpdate(update) {
          if (entries.get(host.hostId) !== entry) return;
          if (
            update.state === "online" &&
            update.resync &&
            !entry.incompatible &&
            (options.onNotice || options.onAgentsChanged)
          )
            void readAgents(entry);
          if (update.hostOffline) {
            entry.hostOffline = true;
            setState(host.hostId, "offline");
          }
          if (update.state !== "offline") return;
          if (update.code === "session_revoked") options.onSessionRevoked(host.hostId);
          if (update.code === "protocol_error") entry.recovery?.suspend(failed(update.message, update.reference));
          else entry.recovery?.offline(failed(update.message, update.reference));
        },
        async onTeamEvent(_hostId, event) {
          if (entries.get(host.hostId) !== entry) return;
          applySidebarEvent(host.hostId, event);
          if (event.type === "agents-changed") {
            entry.agents = event.agents;
            entry.agentsRevision += 1;
            options.onAgentsChanged?.(host.hostId, entry.agents);
          } else if (isWebHostNotice(event)) options.onNotice?.(host.hostId, event, entry.agents);
        },
      };
      entries.set(hostId, entry);
      setState(hostId, "online");
      if (entry.agents.length > 0) options.onAgentsChanged?.(hostId, entry.agents);
      else if (options.onNotice || options.onAgentsChanged) void readAgents(entry);
      return true;
    },
    agentsByHost() {
      const result: Record<string, ClientAgentSummary[]> = {};
      for (const [hostId, entry] of entries) {
        if (entry.agents.length > 0) result[hostId] = entry.agents;
      }
      return result;
    },
    purposed: (hostId) => entries.get(hostId)?.capabilities?.includes(AGENT_THREAD_PURPOSE_CAPABILITY) ?? false,
    async listTasks(hostId, agentId) {
      const { entry } = hostRequest(hostId);
      if (!entry.capabilities?.includes(AGENT_TASKS_CAPABILITY)) return undefined;
      return threadListsOf(entry).listTasks(agentId);
    },
    async listTaskReads(hostId, agentId) {
      const { entry } = hostRequest(hostId);
      if (!entry.capabilities?.includes(AGENT_THREAD_READS_CAPABILITY)) return [];
      return threadListsOf(entry).listTaskReads(agentId);
    },
    async updateThreadSettlement(hostId, input) {
      const { request } = hostRequest(hostId);
      return runTeamEffect(updateThreadSettlement(request, input).pipe(Effect.mapError((error) => error.cause)));
    },
    async readThreadSettlement(hostId) {
      const { request } = hostRequest(hostId);
      return runTeamEffect(readThreadSettlement(request).pipe(Effect.mapError((error) => error.cause)));
    },
    async readSidebarLayout(hostId) {
      const { entry, request } = hostRequest(hostId);
      if (!entry.capabilities?.includes("sidebar-layout")) return null;
      const folders = entry.capabilities.includes(SIDEBAR_FOLDERS_CAPABILITY);
      return request(
        folders ? "POST" : "GET",
        folders ? SIDEBAR_FOLDERS_ROUTES.read : TEAM_API_ROUTES.sidebarLayout.state,
        (value) => {
          if (!isSidebarLayoutSnapshot(value)) throw new Error(currentText().t("error.remote.invalidData"));
          return value;
        },
      );
    },
    async mutateSidebarLayout(hostId, action) {
      const { entry, request } = hostRequest(hostId);
      if (!entry.capabilities?.includes("sidebar-layout")) {
        throw new Error(currentText().t("sidebar.section.layoutUnsupported"));
      }
      const folders = entry.capabilities.includes(SIDEBAR_FOLDERS_CAPABILITY);
      if (!folders && (action.type === "nest" || (action.type === "create" && action.parentId !== undefined))) {
        throw new Error(currentText().t("error.team.sidebarFoldersUnsupported"));
      }
      const layout = await request(
        "POST",
        folders ? SIDEBAR_FOLDERS_ROUTES.actions : TEAM_API_ROUTES.sidebarLayout.actions,
        (value) => {
          if (!isSidebarLayoutSnapshot(value)) throw new Error(currentText().t("error.remote.invalidData"));
          return value;
        },
        { ...action },
      );
      for (const listener of sidebarLayoutListeners) listener(hostId, layout);
      return layout;
    },
    onSidebarLayout(listener) {
      sidebarLayoutListeners.add(listener);
      return () => {
        sidebarLayoutListeners.delete(listener);
      };
    },
    onThreadSettlement(listener) {
      settlementListeners.add(listener);
      return () => {
        settlementListeners.delete(listener);
      };
    },
    onTaskList(listener) {
      taskListListeners.add(listener);
      return () => {
        taskListListeners.delete(listener);
      };
    },
    holdSelected(hostId, held) {
      if (selected?.hostId !== hostId || selected.held === held) return;
      selected.held = held;
      if (held) post({ type: "state", hostId, state: selected.state });
    },
    reportSelected(hostId, state) {
      if (selected?.hostId !== hostId || selected.state === state) return;
      selected.state = state;
      // A tab whose open failed does not hold the host, so another tab speaks for it.
      if (selected.held) post({ type: "state", hostId, state });
    },
    refresh() {
      for (const entry of entries.values()) entry.recovery?.refresh();
    },
    async agentNotificationLevels(hostId) {
      const { entry, request } = hostRequest(hostId);
      if (!entry.capabilities?.includes(AGENT_NOTIFICATION_LEVELS_CAPABILITY)) return { server: null, agents: [] };
      return runTeamEffect(listAgentNotificationLevels(request).pipe(Effect.mapError((error) => error.cause)));
    },
    request: (hostId) => hostRequest(hostId).request,
    capabilities(hostId) {
      return entries.get(hostId)?.capabilities ?? null;
    },
    async postWebPush(hostId, path, body) {
      const { request } = hostRequest(hostId);
      await request("POST", path, () => undefined, body);
    },
    async notificationSettings(hostId) {
      const { entry, request } = hostRequest(hostId);
      // The status connection reads the list once; a read that failed then is made again here.
      if (entry.agents.length === 0) await readAgents(entry);
      const levels = entry.capabilities?.includes(AGENT_NOTIFICATION_LEVELS_CAPABILITY)
        ? await runTeamEffect(listAgentNotificationLevels(request).pipe(Effect.mapError((error) => error.cause)))
        : null;
      return { agents: entry.agents, levels };
    },
    async setAgentNotificationLevel(hostId, input) {
      const { entry, request } = hostRequest(hostId);
      if (!entry.capabilities?.includes(AGENT_NOTIFICATION_LEVELS_CAPABILITY))
        throw new Error(currentText().t("error.team.agentNotificationLevelsUnsupported"));
      return runTeamEffect(setAgentNotificationLevel(request, input).pipe(Effect.mapError((error) => error.cause)));
    },
    async setOwnServerNotificationLevel(hostId, level) {
      const { entry, request } = hostRequest(hostId);
      if (!entry.capabilities?.includes(AGENT_NOTIFICATION_LEVELS_CAPABILITY))
        throw new Error(currentText().t("error.team.agentNotificationLevelsUnsupported"));
      return runTeamEffect(setOwnServerNotificationLevel(request, level).pipe(Effect.mapError((error) => error.cause)));
    },
    async dispose() {
      disposed = true;
      channel.removeEventListener("message", listen);
      for (const timer of restTimers) clearTimeout(timer);
      restTimers.clear();
      await Promise.all([...entries.keys()].map(stop));
    },
  };
}
