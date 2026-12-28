import { addDeltaItemType } from "@pokebots/contracts/team-protocol/conversation-delta-type-v1";
import type { HostAppearanceEvent } from "@pokebots/contracts/team-protocol/host-appearance-v1";
import type { HostRestartEvent } from "@pokebots/contracts/team-protocol/host-update-v1";
import type { LiveVoiceEvent } from "@pokebots/contracts/team-protocol/live-voice-v1";
import type { MachineAlertEvent } from "@pokebots/contracts/team-protocol/machine-resources-v1";
import { optionalTeamEvent, optionalTeamEventToCurrent } from "@pokebots/contracts/team-protocol/optional-events";
import type { RemoteComputerCallEvent } from "@pokebots/contracts/team-protocol/remote-computer-use-v1";
import type { SessionRunnerCallEvent } from "@pokebots/contracts/team-protocol/session-runner-v1";
import {
  addSkillSuggestionNames,
  SKILL_LEARNING_CAPABILITY,
} from "@pokebots/contracts/team-protocol/skill-learning-v1";
import { decodeTeamProtocolV8BaseCurrentEvent } from "@pokebots/contracts/team-protocol/v8-base-adapter";
import { Effect, Exit, Fiber, Result, Scope } from "effect";
import { RemoteWorkflowError, remoteDecode } from "./remote-service-effects";
// The live event channel for HTTPS servers, and the reconnect policy both transports share.
//
// This is the only part of the remote-server family that owns a clock. Everything it does -- the
// exponential backoff with jitter, the thirty seconds of health that forgive the backoff, the pause
// that stops retrying credentials the host already rejected, and the abort/generation races between
// a socket that is closing and a connect that is still negotiating -- is timing, and timing is why
// it lives alone. It was moved here verbatim: a rewrite of any of it is a separate change with its
// own reasoning, not a tidy-up.
//
// It depends on exactly what `RemoteEventStreamOptions` lists: a server directory, a compatibility
// source, a connection registry, an agent-state refresher, an optional live transport, and six
// callbacks that hand facts back rather than writing anywhere. If that interface grows beyond these
// items, the state machine has absorbed the manager again -- that is the signal to stop and split,
// not to add a seventh dependency.
//
// Two things it deliberately does not do. It never writes persisted state: a `team-identity` event
// is reported through `onServerIdentity` and the manager decides to store it, which is what keeps
// the socket layer out of `servers.json`. And it never classifies a failure: it hands the error to
// the registry, which owns the single error-to-issue table, and hears back through
// `suspendReconnect` when retrying is pointless.

import type {
  AgentEvent,
  DirectMessageRealtimeEvent,
  DirectTypingRealtimeEvent,
  ServerCompatibility,
  ServerSummary,
  TeamPresenceSnapshot,
} from "@pokebots/contracts/ipc";
import { decodeRecord } from "@pokebots/contracts/ipc-decoding";
import { isString } from "@pokebots/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import {
  supportsTeamCapability,
  type TeamCurrentCapability,
  teamCapabilitiesForProtocol,
} from "@pokebots/contracts/team-protocol/current";
import { TEAM_PROTOCOL_V1_WEBSOCKET } from "@pokebots/contracts/team-protocol/v1";
import {
  encodeTeamProtocolV1CurrentClientEvent,
  type TeamProtocolV1CurrentClientEvent,
} from "@pokebots/contracts/team-protocol/v1-adapter";
import { sourceText } from "@pokebots/i18n/source";
import { referenceFrom } from "@pokebots/user-errors";
import { RemoteProtocolError, RemoteRequestError } from "./remote-server-errors";
import { requestJson } from "./remote-server-http";
import type { RemoteServerDirectory, StoredRemoteServerView } from "./remote-server-store";

const REMOTE_EVENT_RECONNECT_BASE_MS = 1_000;
const REMOTE_EVENT_RECONNECT_MAX_MS = 60_000;
const REMOTE_EVENT_RECONNECT_JITTER = 0.2;
// Signal said the host is not connected. The account directory keeps hosts that went away for good,
// so a one-minute retry ran all day against them, and each retry spent a Signal ticket. An offline
// host retries each five minutes while an app window has focus, and each fifteen minutes without
// focus. Focus and a manual retry still retry at once.
const REMOTE_HOST_OFFLINE_RETRY_MS = 5 * 60_000;
const REMOTE_HOST_OFFLINE_UNFOCUSED_RETRY_MS = 15 * 60_000;
// A host that this app saw online within this time did not go away for good: its computer or its
// network restarted, and it comes back soon. It keeps the normal backoff, so it reconnects within a
// minute after it comes back, not after the offline delay (#4132). The backoff stops after this time.
// For the same time after a connected host drops, each attempt asks Signal to hold it until the host
// is back, so a host that restarts is connected again within seconds of its return.
const REMOTE_HOST_RECENTLY_ONLINE_MS = 10 * 60_000;
// A hosted server that starts after a wake request comes online in about a minute. It retries at
// this delay, not with the backoff, so the user does not wait for a long delay after the start.
const HOSTED_SERVER_START_RETRY_MS = 5_000;
const REMOTE_EVENT_HEALTHY_MS = 30_000;
// After the network returns, DNS and the address can need a moment more. A link that comes and goes
// starts at most one round of attempts in the gap, because each attempt spends a ticket.
const NETWORK_RETURN_SETTLE_MS = 300;
const NETWORK_RETURN_GAP_MS = 15_000;
/** How many of the other joined servers connect at once at a cold start. */
const COLD_CONNECT_LIMIT = 3;
/** The longest head start of the open server at a cold start. Its attempt continues after this time. */
const COLD_CONNECT_HEAD_START_MS = 3_000;
const REMOTE_EVENT_PAYLOAD_LIMIT = 1024 * 1024;
const REMOTE_EVENT_INITIAL_BUFFER_LIMIT = 1_000;
const REMOTE_EVENT_PROTOCOL = "openbot-events";
const REMOTE_EVENT_SNAPSHOT_PROTOCOL = "openbot-events-v2";

// What the stream needs of the request client: the negotiated range, and the headers that carry it.
export interface RemoteEventCompatibilitySource {
  ensureCompatibility(
    server: StoredRemoteServerView,
    refresh?: boolean,
  ): Effect.Effect<ServerCompatibility, RemoteWorkflowError>;
  requestProtocol(compatibility: ServerCompatibility): {
    protocol?: number | undefined;
    appVersion?: string | undefined;
    capabilities?: readonly TeamCurrentCapability[] | undefined;
    preserveSemanticTags?: boolean | undefined;
  };
}

// Reporting only. The stream records what happened and never decides what it means.
export interface RemoteEventConnectionSink {
  markConnected(serverId: string): void;
  setState(serverId: string, state: ServerSummary["state"]): void;
  setCompatibility(serverId: string, compatibility: ServerCompatibility): void;
  compatibilityFor(serverId: string): ServerCompatibility | null;
  reportError(serverId: string, error: unknown): void;
  reportUnreachable(serverId: string, reference?: string): void;
}

export interface RemoteEventAgentState {
  refreshAgentState(serverId: string): Effect.Effect<void, RemoteWorkflowError>;
  forward(serverId: string, event: AgentEvent, bufferedLive?: boolean): Effect.Effect<void, RemoteWorkflowError>;
}

// The WebRTC half of the same channel. Hosts on that transport have no socket of their own, so the
// stream only starts them and asks for snapshots; their events arrive through the manager.
export interface RemoteEventLiveTransport {
  connect(hostId: string): Effect.Effect<void, RemoteWorkflowError>;
  requestRuntimeSnapshot(hostId: string): Effect.Effect<void, RemoteWorkflowError>;
}

export interface RemoteEventStreamOptions {
  appVersion: string | null;
  servers: RemoteServerDirectory;
  client: RemoteEventCompatibilitySource;
  connections: RemoteEventConnectionSink;
  agents: RemoteEventAgentState;
  transport: RemoteEventLiveTransport | null;
  onServerIdentity: (serverId: string, identity: { serverName: string; logoVersion: string | null }) => void;
  onPresence: (serverId: string, snapshot: TeamPresenceSnapshot) => void;
  onDirectMessage: (serverId: string, event: DirectMessageRealtimeEvent) => void;
  onDirectTyping: (serverId: string, event: DirectTypingRealtimeEvent) => void;
  onHostRestart: (serverId: string, event: HostRestartEvent) => void;
  onHostAppearance: (serverId: string, event: HostAppearanceEvent) => void;
  onMachineAlert: (serverId: string, event: MachineAlertEvent) => void;
  onLiveVoice: (serverId: string, event: LiveVoiceEvent) => void;
  onRemoteComputerCall: (serverId: string, event: RemoteComputerCallEvent) => void;
  onSessionRunnerCall: (serverId: string, event: SessionRunnerCallEvent) => void;
  onOffline: (serverId: string) => void;
  /** The event socket of a server opened. */
  onConnected: (serverId: string) => void;
  onChanged: () => void;
}

export class RemoteEventStream {
  readonly #scope = Scope.makeUnsafe();
  readonly #appVersion: string | null;
  readonly #servers: RemoteServerDirectory;
  #chatWindowServerIds: ReadonlySet<string> = new Set();
  readonly #client: RemoteEventCompatibilitySource;
  readonly #connections: RemoteEventConnectionSink;
  readonly #agents: RemoteEventAgentState;
  readonly #transport: RemoteEventLiveTransport | null;
  readonly #onServerIdentity: RemoteEventStreamOptions["onServerIdentity"];
  readonly #onPresence: RemoteEventStreamOptions["onPresence"];
  readonly #onDirectMessage: RemoteEventStreamOptions["onDirectMessage"];
  readonly #onDirectTyping: RemoteEventStreamOptions["onDirectTyping"];
  readonly #onHostRestart: RemoteEventStreamOptions["onHostRestart"];
  readonly #onHostAppearance: RemoteEventStreamOptions["onHostAppearance"];
  readonly #onMachineAlert: RemoteEventStreamOptions["onMachineAlert"];
  readonly #onLiveVoice: RemoteEventStreamOptions["onLiveVoice"];
  readonly #onRemoteComputerCall: RemoteEventStreamOptions["onRemoteComputerCall"];
  readonly #onSessionRunnerCall: RemoteEventStreamOptions["onSessionRunnerCall"];
  readonly #onOffline: RemoteEventStreamOptions["onOffline"];
  readonly #onConnected: RemoteEventStreamOptions["onConnected"];
  readonly #onChanged: RemoteEventStreamOptions["onChanged"];
  readonly #controllers = new Map<string, AbortController>();
  readonly #sockets = new Map<string, WebSocket>();
  readonly #reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #reconnectAttempts = new Map<string, number>();
  readonly #transportAttempts = new Set<string>();
  readonly #authenticationPaused = new Set<string>();
  /** When Signal last reported each host offline. */
  readonly #offlineHosts = new Map<string, number>();
  /** When this app last saw each host online. */
  readonly #seenOnlineAt = new Map<string, number>();
  /** When the WebRTC transport last connected to each host. */
  readonly #transportConnectedAt = new Map<string, number>();
  /** Until when attempts to each host that dropped while connected ask Signal to hold them for the host. */
  readonly #hostReturnUntil = new Map<string, number>();
  /** When the current WebRTC attempt to each host started. */
  readonly #attemptStartedAt = new Map<string, number>();
  /** The WebRTC connections to each host in a sequence that dropped before they were healthy. */
  readonly #transportDrops = new Map<string, number>();
  /** Hosted servers that start after a wake request. */
  readonly #startingHosts = new Set<string>();
  #networkReturnTimer: ReturnType<typeof setTimeout> | null = null;
  /** When the last round of attempts after a network return started. */
  #networkReturnedAt = 0;
  #appFocused = true;
  #enabled = false;
  /** The computer sleeps or is in a dark wake. No reconnect starts until `wake`. */
  #suspended = false;

  constructor(options: RemoteEventStreamOptions) {
    this.#appVersion = options.appVersion;
    this.#servers = options.servers;
    this.#client = options.client;
    this.#connections = options.connections;
    this.#agents = options.agents;
    this.#transport = options.transport;
    this.#onServerIdentity = options.onServerIdentity;
    this.#onPresence = options.onPresence;
    this.#onDirectMessage = options.onDirectMessage;
    this.#onDirectTyping = options.onDirectTyping;
    this.#onHostRestart = options.onHostRestart;
    this.#onHostAppearance = options.onHostAppearance;
    this.#onMachineAlert = options.onMachineAlert;
    this.#onLiveVoice = options.onLiveVoice;
    this.#onRemoteComputerCall = options.onRemoteComputerCall;
    this.#onSessionRunnerCall = options.onSessionRunnerCall;
    this.#onOffline = options.onOffline;
    this.#onConnected = options.onConnected;
    this.#onChanged = options.onChanged;
  }

  get enabled(): boolean {
    return this.#enabled;
  }

  readonly start = Effect.fn("RemoteEventStream.start")(function* (this: RemoteEventStream) {
    this.#enabled = true;
    const servers = [...this.#servers.servers];
    // One server starts as before. Several servers start the open one first, then the rest a few at a time,
    // so a slow link is not shared by every first attempt.
    if (servers.length <= 1) {
      for (const server of servers) yield* this.ensure(server.id);
      return;
    }
    const activeId = this.#servers.activeServerId;
    yield* Effect.forkIn(this.#startCold(servers, activeId), this.#scope, { startImmediately: true });
  }).bind(this);

  /**
   * Connects the open server and waits for that attempt for a short time, then connects the other
   * servers {@link COLD_CONNECT_LIMIT} at a time. A later retry still uses `ensure`.
   */
  readonly #startCold = Effect.fn("RemoteEventStream.startCold")(function* (
    this: RemoteEventStream,
    servers: readonly StoredRemoteServerView[],
    activeId: string,
  ) {
    const active = servers.find((server) => server.id === activeId);
    const rest = servers.filter((server) => server.id !== activeId);
    if (active) {
      // The attempt is not stopped when the head start ends: only the wait ends.
      const attempt = yield* Effect.forkIn(this.#coldConnect(active), this.#scope, { startImmediately: true });
      yield* Fiber.join(attempt).pipe(Effect.timeoutOption(COLD_CONNECT_HEAD_START_MS));
    }
    yield* Effect.forEach(rest, (server) => this.#coldConnect(server), { concurrency: COLD_CONNECT_LIMIT });
  }).bind(this);

  readonly #coldConnect = Effect.fn("RemoteEventStream.coldConnect")(function* (
    this: RemoteEventStream,
    server: StoredRemoteServerView,
  ) {
    if (!this.#enabled) return;
    if (server.transport === "webrtc-v2") yield* this.#startTransport(server.id);
    else yield* this.ensure(server.id);
  }).bind(this);

  /** One WebRTC connect attempt. The caller waits. A failure keeps the existing reconnect wait. */
  readonly #startTransport = Effect.fn("RemoteEventStream.startTransport")(function* (
    this: RemoteEventStream,
    serverId: string,
  ) {
    if (
      !this.#enabled ||
      this.#suspended ||
      this.#reconnectTimers.has(serverId) ||
      this.#authenticationPaused.has(serverId) ||
      this.#transportAttempts.has(serverId)
    )
      return;
    const transport = this.#transport;
    if (!transport) return;
    this.#transportAttempts.add(serverId);
    this.#attemptStartedAt.set(serverId, Date.now());
    yield* transport.connect(serverId).pipe(
      Effect.catch(() => Effect.sync(() => this.scheduleReconnect(serverId))),
      Effect.ensuring(
        Effect.sync(() => {
          this.#transportAttempts.delete(serverId);
        }),
      ),
    );
  }).bind(this);

  readonly stop = Effect.fn("RemoteEventStream.stop")(function* (this: RemoteEventStream) {
    this.#enabled = false;
    for (const controller of this.#controllers.values()) controller.abort();
    this.#controllers.clear();
    for (const timer of this.#reconnectTimers.values()) clearTimeout(timer);
    this.#reconnectTimers.clear();
    if (this.#networkReturnTimer) clearTimeout(this.#networkReturnTimer);
    this.#networkReturnTimer = null;
    this.#reconnectAttempts.clear();
    this.#offlineHosts.clear();
    this.#seenOnlineAt.clear();
    this.#transportConnectedAt.clear();
    this.#hostReturnUntil.clear();
    this.#attemptStartedAt.clear();
    this.#transportDrops.clear();
    this.#transportAttempts.clear();
    this.#authenticationPaused.clear();
    yield* Scope.close(this.#scope, Exit.void);
  }).bind(this);

  readonly refreshRuntimeSnapshots = Effect.fn("RemoteEventStream.refreshRuntimeSnapshots")(function* (
    this: RemoteEventStream,
  ) {
    for (const server of this.#servers.servers) {
      if (server.transport === "webrtc-v2") {
        const transport = this.#transport;
        if (transport)
          yield* Effect.forkIn(
            transport.requestRuntimeSnapshot(server.id).pipe(Effect.catch(() => Effect.void)),
            this.#scope,
            { startImmediately: true },
          );
        continue;
      }
      const socket = this.#sockets.get(server.id);
      if (socket?.readyState !== WebSocket.OPEN) {
        yield* this.ensure(server.id);
        continue;
      }
      if (this.#supportsRuntimeSnapshots(server.id, socket)) {
        socket.send(encodeTeamProtocolV1CurrentClientEvent({ type: "runtime-snapshot-request" }));
      } else {
        yield* Effect.forkIn(
          this.#agents.refreshAgentState(server.id).pipe(Effect.catch(() => Effect.void)),
          this.#scope,
          { startImmediately: true },
        );
      }
    }
  }).bind(this);

  // A client event only reaches a host over an open socket. WebRTC hosts are the caller's problem:
  // they have their own transport method, and no socket here to hold.
  send(serverId: string, event: TeamProtocolV1CurrentClientEvent): void {
    const socket = this.#sockets.get(serverId);
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(encodeTeamProtocolV1CurrentClientEvent(event));
  }

  syncScopes(): void {
    for (const [serverId, socket] of this.#sockets) this.#sendEventScope(serverId, socket);
  }

  /**
   * A chat window stays on its server while the main window selects another (#2964), so the host
   * of each such server also sends chat events.
   */
  setChatWindowServers(serverIds: ReadonlySet<string>): void {
    this.#chatWindowServerIds = serverIds;
    this.syncScopes();
  }

  /**
   * The WebRTC transport connected. A pending retry is not necessary now. The backoff starts again from
   * the connections that dropped before they were healthy, not from the failed attempts of an outage.
   * Before, each connection cleared it, so a connection that dropped after some seconds was tried again
   * after one second, and again after each drop.
   */
  transportConnected(serverId: string): void {
    this.#cancelPendingReconnect(serverId);
    const drops = this.#transportDrops.get(serverId);
    if (drops) this.#reconnectAttempts.set(serverId, drops);
    else this.#reconnectAttempts.delete(serverId);
    this.#transportConnectedAt.set(serverId, Date.now());
    this.#hostReturnUntil.delete(serverId);
    this.#attemptStartedAt.delete(serverId);
  }

  /**
   * The WebRTC transport disconnected. A connection that stayed healthy clears the backoff. The result
   * is true for the first drop since the last healthy connection: only that drop reads the host list
   * again, not each drop of a connection that cannot stay up.
   */
  transportDisconnected(serverId: string): boolean {
    const connectedAt = this.#transportConnectedAt.get(serverId);
    this.#transportConnectedAt.delete(serverId);
    if (connectedAt === undefined) return !this.#transportDrops.has(serverId);
    // The transport was connected until now. The state that the user sees is often an error already:
    // a data channel error or a Signal renewal comes before the drop. The host was online all the same,
    // so it keeps the normal backoff, and Signal holds the next attempts until the host is back.
    const now = Date.now();
    this.#seenOnlineAt.set(serverId, now);
    this.waitForHostReturn(serverId, now + REMOTE_HOST_RECENTLY_ONLINE_MS);
    if (now - connectedAt >= REMOTE_EVENT_HEALTHY_MS) {
      this.#transportDrops.delete(serverId);
      this.#reconnectAttempts.delete(serverId);
      return true;
    }
    const drops = (this.#transportDrops.get(serverId) ?? 0) + 1;
    this.#transportDrops.set(serverId, drops);
    return drops === 1;
  }

  // The backoff no longer applies: the computer woke, or the user asked for the server again.
  clearReconnectBackoff(serverId: string): void {
    this.#cancelPendingReconnect(serverId);
    this.#reconnectAttempts.delete(serverId);
    this.#transportDrops.delete(serverId);
  }

  #cancelPendingReconnect(serverId: string): void {
    const reconnectTimer = this.#reconnectTimers.get(serverId);
    if (reconnectTimer) clearTimeout(reconnectTimer);
    this.#reconnectTimers.delete(serverId);
    this.#offlineHosts.delete(serverId);
    this.#startingHosts.delete(serverId);
  }

  /**
   * A hosted server starts after a wake request: it retries every few seconds until it connects, or
   * until the caller ends the start. The first retry replaces a longer one already set.
   */
  setHostStarting(serverId: string, starting: boolean): void {
    if (!starting) {
      this.#startingHosts.delete(serverId);
      return;
    }
    this.#startingHosts.add(serverId);
    this.#offlineHosts.delete(serverId);
    const reconnectTimer = this.#reconnectTimers.get(serverId);
    if (reconnectTimer) clearTimeout(reconnectTimer);
    this.#reconnectTimers.delete(serverId);
    this.scheduleReconnect(serverId);
  }

  /** Signal said that this host is not connected, and no retry has run since. */
  isHostOffline(serverId: string): boolean {
    return this.#offlineHosts.has(serverId);
  }

  /** The host is online now, or was online until now. */
  markSeenOnline(serverId: string): void {
    this.#seenOnlineAt.set(serverId, Date.now());
  }

  /** Restore the same retry timing when the desktop restarts during an announced host update. */
  waitForHostReturn(serverId: string, until: number): void {
    this.#hostReturnUntil.set(serverId, until);
  }

  /**
   * Until when an attempt to this host asks Signal to hold it until the host connects, or null. It ends
   * on connection, after the recent drop interval, or at the restored update deadline.
   * Then the offline delay applies, as for a host that went away for good.
   */
  hostReturnDeadline(serverId: string): number | null {
    const until = this.#hostReturnUntil.get(serverId);
    if (until === undefined) return null;
    if (until > Date.now()) return until;
    this.#hostReturnUntil.delete(serverId);
    return null;
  }

  /**
   * The next retry for this host waits the offline delay, also over a shorter one already set. A host
   * seen online recently keeps the normal backoff.
   */
  markHostOffline(serverId: string): void {
    this.#offlineHosts.set(serverId, Date.now());
    const reconnectTimer = this.#reconnectTimers.get(serverId);
    if (!reconnectTimer) return;
    clearTimeout(reconnectTimer);
    this.#reconnectTimers.delete(serverId);
    this.scheduleReconnect(serverId);
  }

  /** Focus retries the active offline host at once, leaving unselected offline hosts on their backoff. */
  readonly setAppFocused = Effect.fn("RemoteEventStream.setAppFocused")(function* (
    this: RemoteEventStream,
    focused: boolean,
  ) {
    this.#appFocused = focused;
    if (focused) yield* this.retryOfflineHosts(this.#servers.activeServerId);
  }).bind(this);

  /**
   * The computer woke from sleep. A socket from before the sleep can be dead with no close event,
   * and the backoff was earned on a network that is gone, so each HTTPS host opens a new socket and
   * each waiting WebRTC host connects at once. A WebRTC host that still shows as connected keeps its
   * channel: the transport finds a dead one itself. A host whose credentials were rejected stays
   * paused.
   */
  readonly wake = Effect.fn("RemoteEventStream.wake")(function* (this: RemoteEventStream) {
    this.#suspended = false;
    if (!this.#enabled) return;
    for (const server of this.#servers.servers) {
      if (this.#authenticationPaused.has(server.id)) continue;
      this.clearReconnectBackoff(server.id);
      if (server.transport === "webrtc-v2") yield* this.ensure(server.id);
      else yield* this.restart(server.id);
    }
  }).bind(this);

  /**
   * The network of this computer came back. Each server that waits for its backoff connects once now, and
   * its backoff starts again: the network caused it, not the host. A host that Signal reported offline
   * keeps its long delay, because the network of this computer says nothing about it.
   */
  networkReturned(): void {
    if (!this.#enabled || this.#networkReturnTimer) return;
    const gapEnds = this.#networkReturnedAt + NETWORK_RETURN_GAP_MS;
    this.#networkReturnTimer = setTimeout(
      () => {
        this.#networkReturnTimer = null;
        if (!this.#enabled || this.#suspended) return;
        this.#networkReturnedAt = Date.now();
        void Effect.runPromise(this.#retryAfterNetworkReturn()).catch(() => undefined);
      },
      Math.max(NETWORK_RETURN_SETTLE_MS, gapEnds - Date.now()),
    );
  }

  readonly #retryAfterNetworkReturn = Effect.fn("RemoteEventStream.retryAfterNetworkReturn")(function* (
    this: RemoteEventStream,
  ) {
    for (const { id } of this.#servers.servers) {
      if (this.#offlineHosts.has(id)) continue;
      // A connection that cannot stay up keeps the backoff of its drops.
      const drops = this.#transportDrops.get(id);
      if (drops) this.#reconnectAttempts.set(id, drops);
      else this.#reconnectAttempts.delete(id);
      yield* this.retryNow(id);
    }
  }).bind(this);

  /**
   * The computer goes to sleep. macOS wakes it in the background about each 15 minutes (a dark wake),
   * often with no network, and each reconnect then failed. Until `wake`, a retry that comes due does
   * not connect: `wake` connects each host at once.
   */
  suspend(): void {
    this.#suspended = true;
  }

  get suspended(): boolean {
    return this.#suspended;
  }

  /**
   * The user opened this host, so a reconnect that waits on its backoff runs now. The backoff keeps
   * growing, and a suspended host stays suspended.
   */
  readonly retryNow = Effect.fn("RemoteEventStream.retryNow")(function* (this: RemoteEventStream, serverId: string) {
    const reconnectTimer = this.#reconnectTimers.get(serverId);
    if (!reconnectTimer || this.#authenticationPaused.has(serverId)) return;
    clearTimeout(reconnectTimer);
    this.#reconnectTimers.delete(serverId);
    this.#offlineHosts.delete(serverId);
    yield* this.ensure(serverId);
  }).bind(this);

  /** Retries offline hosts once (or only `onlyServerId` when given), unless Signal reported them offline within the last minute. */
  readonly retryOfflineHosts = Effect.fn("RemoteEventStream.retryOfflineHosts")(function* (
    this: RemoteEventStream,
    onlyServerId?: string,
  ) {
    const now = Date.now();
    for (const [serverId, markedAt] of this.#offlineHosts) {
      if (onlyServerId !== undefined && serverId !== onlyServerId) continue;
      if (now - markedAt < REMOTE_EVENT_RECONNECT_MAX_MS) continue;
      this.#offlineHosts.delete(serverId);
      const reconnectTimer = this.#reconnectTimers.get(serverId);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      this.#reconnectTimers.delete(serverId);
      yield* this.ensure(serverId);
    }
  }).bind(this);

  // Whether this server's retries are suspended. The manager asks before it records a WebRTC
  // disconnect as a plain "offline": the HTTPS arm has the same guard inline (`!protocolFailed`
  // above the `setState` in `#connect`), and the two must agree or the same failure reads as two
  // different things depending on which transport carried it.
  isReconnectSuspended(serverId: string): boolean {
    return this.#authenticationPaused.has(serverId);
  }

  // The user asked for this server again, which is the act the suspension was waiting for. `restart`
  // does this for an HTTPS server on its way to reopening the socket; a WebRTC server has no socket
  // here, so its manual retry calls this on its own and the two must not drift.
  resumeReconnect(serverId: string): void {
    this.#authenticationPaused.delete(serverId);
    this.clearReconnectBackoff(serverId);
  }

  // What a suspended reconnect costs the event stream. The registry decides that a failure is not
  // worth retrying; this is the only place that knows there is a socket to tear down for it.
  suspendReconnect(serverId: string): void {
    this.#authenticationPaused.add(serverId);
    this.#controllers.get(serverId)?.abort();
    this.#controllers.delete(serverId);
    this.#sockets.delete(serverId);
  }

  forget(serverId: string): void {
    this.#controllers.get(serverId)?.abort();
    this.#controllers.delete(serverId);
    const reconnectTimer = this.#reconnectTimers.get(serverId);
    if (reconnectTimer) clearTimeout(reconnectTimer);
    this.#reconnectTimers.delete(serverId);
    this.#reconnectAttempts.delete(serverId);
    this.#offlineHosts.delete(serverId);
    this.#seenOnlineAt.delete(serverId);
    this.#transportConnectedAt.delete(serverId);
    this.#hostReturnUntil.delete(serverId);
    this.#attemptStartedAt.delete(serverId);
    this.#transportDrops.delete(serverId);
    this.#startingHosts.delete(serverId);
    this.#authenticationPaused.delete(serverId);
    this.#sockets.delete(serverId);
  }

  readonly ensure = Effect.fn("RemoteEventStream.ensure")(function* (this: RemoteEventStream, serverId: string) {
    if (this.#suspended) return;
    const server = this.#servers.find(serverId);
    if (server?.transport === "webrtc-v2") {
      yield* Effect.forkIn(this.#startTransport(serverId), this.#scope, { startImmediately: true });
      return;
    }
    if (
      !server ||
      !this.#enabled ||
      this.#controllers.has(serverId) ||
      this.#reconnectTimers.has(serverId) ||
      this.#authenticationPaused.has(serverId)
    ) {
      return;
    }
    yield* Effect.forkIn(this.#connectEvents(serverId), this.#scope, { startImmediately: true });
  }).bind(this);

  readonly restart = Effect.fn("RemoteEventStream.restart")(function* (
    this: RemoteEventStream,
    serverId: string,
    resetBackoff = false,
  ) {
    this.#controllers.get(serverId)?.abort();
    this.#controllers.delete(serverId);
    const reconnectTimer = this.#reconnectTimers.get(serverId);
    if (reconnectTimer) clearTimeout(reconnectTimer);
    this.#reconnectTimers.delete(serverId);
    if (resetBackoff) this.resumeReconnect(serverId);
    yield* this.ensure(serverId);
  }).bind(this);

  scheduleReconnect(serverId: string): void {
    if (!this.#enabled || this.#reconnectTimers.has(serverId)) return;
    if (!this.#servers.has(serverId)) return;
    if (this.#authenticationPaused.has(serverId)) return;
    const attempt = (this.#reconnectAttempts.get(serverId) ?? 0) + 1;
    this.#reconnectAttempts.set(serverId, attempt);
    const seenOnlineAt = this.#seenOnlineAt.get(serverId);
    const recentlyOnline = seenOnlineAt !== undefined && Date.now() - seenOnlineAt < REMOTE_HOST_RECENTLY_ONLINE_MS;
    const hostOffline = this.#offlineHosts.has(serverId) && !recentlyOnline;
    const offlineDelay = this.#appFocused ? REMOTE_HOST_OFFLINE_RETRY_MS : REMOTE_HOST_OFFLINE_UNFOCUSED_RETRY_MS;
    const maximumDelay = hostOffline ? offlineDelay : REMOTE_EVENT_RECONNECT_MAX_MS;
    const exponentialDelay = hostOffline
      ? offlineDelay
      : Math.min(REMOTE_EVENT_RECONNECT_MAX_MS, REMOTE_EVENT_RECONNECT_BASE_MS * 2 ** (attempt - 1));
    const jitter = exponentialDelay * REMOTE_EVENT_RECONNECT_JITTER * (Math.random() * 2 - 1);
    // While a host that dropped comes back, Signal holds each attempt for up to a minute. The backoff
    // counts from the start of the failed attempt, so the next attempt holds again at once. An older
    // Signal that refuses at once keeps the normal backoff, and each attempt still spends one ticket.
    const attemptStartedAt = this.#attemptStartedAt.get(serverId);
    this.#attemptStartedAt.delete(serverId);
    const attemptMs =
      attemptStartedAt !== undefined && this.hostReturnDeadline(serverId) !== null ? Date.now() - attemptStartedAt : 0;
    const delay = this.#startingHosts.has(serverId)
      ? HOSTED_SERVER_START_RETRY_MS
      : Math.min(
          maximumDelay,
          Math.max(REMOTE_EVENT_RECONNECT_BASE_MS, Math.round(exponentialDelay + jitter) - attemptMs),
        );
    const timer = setTimeout(() => {
      this.#reconnectTimers.delete(serverId);
      // Only the attempt that follows was delayed. When it fails for another reason, for example
      // while the host starts again, the normal retry applies.
      this.#offlineHosts.delete(serverId);
      void Effect.runPromise(this.ensure(serverId)).catch(() => undefined);
    }, delay);
    this.#reconnectTimers.set(serverId, timer);
  }

  readonly #connectEvents = Effect.fn("RemoteEventStream.connectEvents")(function* (
    this: RemoteEventStream,
    serverId: string,
  ): Effect.fn.Return<void, RemoteWorkflowError> {
    if (!this.#enabled || this.#controllers.has(serverId)) return;
    const server = yield* remoteDecode(() => this.#servers.require(serverId));
    if (server.transport === "webrtc-v2") return;
    const controller = new AbortController();
    this.#controllers.set(serverId, controller);
    let opened = false;
    let openedAt = 0;
    let authenticationFailed = false;
    let protocolFailed = false;
    // The close code of a socket that failed. It goes in the reference of the issue.
    const closed: { code?: number } = {};
    const attempt0 = yield* Effect.gen({ self: this }, function* () {
      const compatibility = yield* this.#client.ensureCompatibility(server, true);
      if (controller.signal.aborted || !this.#enabled || !this.#servers.has(serverId)) {
        if (this.#controllers.get(serverId) === controller) this.#controllers.delete(serverId);
        return;
      }
      const eventsUrl = new URL(TEAM_API_ROUTES.events, server.apiUrl);
      eventsUrl.protocol = eventsUrl.protocol === "https:" ? "wss:" : "ws:";
      const socketProtocols = this.#appVersion
        ? [TEAM_PROTOCOL_V1_WEBSOCKET, `openbot-token.${this.#servers.token(server)}`]
        : [REMOTE_EVENT_SNAPSHOT_PROTOCOL, REMOTE_EVENT_PROTOCOL, `openbot-token.${this.#servers.token(server)}`];
      const socket = yield* remoteDecode(() => new WebSocket(eventsUrl, socketProtocols));
      let agentEventsReady = false;
      const bufferedAgentEvents: AgentEvent[] = [];
      const abort = () => socket.close(1000, "Client stopped");
      controller.signal.addEventListener("abort", abort, {
        once: true,
      });
      yield* Effect.callback<void, RemoteWorkflowError>((resume) => {
        const resolve = () => resume(Effect.void);
        const reject = (cause: unknown) => resume(Effect.fail(new RemoteWorkflowError({ cause })));
        socket.addEventListener(
          "open",
          () => {
            opened = true;
            openedAt = Date.now();
            this.#sockets.set(serverId, socket);
            this.#sendEventScope(serverId, socket);
            this.#connections.markConnected(serverId);
            this.#connections.setCompatibility(serverId, compatibility);
            this.#authenticationPaused.delete(serverId);
            this.#onChanged();
            this.#onConnected(serverId);
            if (this.#supportsRuntimeSnapshots(serverId, socket)) {
              agentEventsReady = true;
            } else {
              void Effect.runPromise(
                Effect.forkIn(
                  Effect.gen({ self: this }, function* () {
                    yield* this.#agents.refreshAgentState(serverId);
                    if (this.#sockets.get(serverId) !== socket) return;
                    agentEventsReady = true;
                    for (const event of bufferedAgentEvents) yield* this.#agents.forward(serverId, event, true);
                    bufferedAgentEvents.length = 0;
                  }).pipe(
                    Effect.catch(() => Effect.sync(() => socket.close(1000, "Initial agent state is unavailable"))),
                  ),
                  this.#scope,
                ),
              ).catch(() => undefined);
            }
          },
          { once: true },
        );
        socket.addEventListener("message", (message) => {
          if (!isString(message.data)) {
            protocolFailed = true;
            this.#connections.reportError(
              serverId,
              new RemoteProtocolError("protocol_error", sourceText("error.remote.binaryEvent")),
            );
            socket.close(1000, "Text event payloads are required");
            return;
          }
          if (Buffer.byteLength(message.data) > REMOTE_EVENT_PAYLOAD_LIMIT) {
            protocolFailed = true;
            this.#connections.reportError(
              serverId,
              new RemoteProtocolError("protocol_error", sourceText("error.remote.eventTooLarge")),
            );
            socket.close(1000, "Event payload is too large");
            return;
          }
          try {
            const value = JSON.parse(message.data);
            const optional = optionalTeamEvent(value, {
              agentTaskUiBlocks: true,
              agentTaskSubagents: true,
              agentTaskActivity: true,
            });
            const decoded = optional
              ? { kind: "known" as const, event: optionalTeamEventToCurrent(optional) }
              : decodeTeamProtocolV8BaseCurrentEvent(value);
            if (decoded.kind === "unknown") return;
            if (decoded.kind === "invalid") {
              protocolFailed = true;
              this.#connections.reportError(
                serverId,
                new RemoteProtocolError("protocol_error", sourceText("error.remote.invalidKnownEvent")),
              );
              socket.close(1000, "Invalid known event payload");
              return;
            }
            const event = decoded.event;
            // The frozen event codec leaves the skill name of a skill question out; the wire value has it.
            if (this.#advertises(serverId, SKILL_LEARNING_CAPABILITY)) addSkillSuggestionNames(event, value);
            addDeltaItemType(event, value);
            if (event.type === "team-identity") {
              this.#onServerIdentity(serverId, { serverName: event.serverName, logoVersion: event.logoVersion });
            } else if (event.type === "team-presence") {
              this.#onPresence(serverId, event.snapshot);
            } else if (event.type === "team-direct-message") {
              this.#onDirectMessage(serverId, event);
            } else if (event.type === "team-direct-typing") {
              this.#onDirectTyping(serverId, event);
            } else if (event.type === "host-restart") {
              this.#onHostRestart(serverId, event);
            } else if (event.type === "host-appearance") {
              this.#onHostAppearance(serverId, event);
            } else if (event.type === "machine-alert") {
              this.#onMachineAlert(serverId, event);
            } else if (event.type === "live-voice") {
              this.#onLiveVoice(serverId, event);
            } else if (event.type === "remote-computer-call") {
              this.#onRemoteComputerCall(serverId, event);
            } else if (event.type === "session-runner-call") {
              this.#onSessionRunnerCall(serverId, event);
            } else {
              if (!agentEventsReady) {
                if (bufferedAgentEvents.length >= REMOTE_EVENT_INITIAL_BUFFER_LIMIT) {
                  socket.close(1000, "Initial agent event buffer is full");
                  return;
                }
                bufferedAgentEvents.push(event);
              } else {
                void Effect.runPromise(
                  Effect.forkIn(this.#agents.forward(serverId, event), this.#scope, { startImmediately: true }),
                ).catch(() => undefined);
              }
            }
          } catch {
            protocolFailed = true;
            this.#connections.reportError(
              serverId,
              new RemoteProtocolError("protocol_error", sourceText("error.remote.invalidJson")),
            );
            socket.close(1000, "Invalid event payload");
          }
        });
        socket.addEventListener(
          "error",
          () => {
            socket.close(1000, "Remote events are unavailable");
            reject(new Error(sourceText("error.remote.eventsUnavailable")));
          },
          { once: true },
        );
        socket.addEventListener(
          "close",
          (event) => {
            closed.code = event.code;
            if (this.#sockets.get(serverId) === socket) {
              this.#sockets.delete(serverId);
            }
            resolve();
          },
          { once: true },
        );
        return Effect.sync(() => {
          controller.signal.removeEventListener("abort", abort);
          socket.close(1000, "Client stopped");
        });
      });
      if (!controller.signal.aborted && !protocolFailed) {
        this.#connections.setState(serverId, "offline");
        this.#onOffline(serverId);
        this.#onChanged();
      }
    }).pipe(Effect.result);
    if (Result.isFailure(attempt0)) {
      const error = attempt0.failure.cause;
      if (!controller.signal.aborted) {
        if (error instanceof RemoteProtocolError) {
          protocolFailed = true;
          this.#connections.reportError(serverId, error);
        } else {
          const refused = opened ? null : yield* this.#eventCredentialsRefusalEffect(server);
          authenticationFailed = refused !== null && (refused.status === 401 || refused.status === 403);
          if (authenticationFailed) {
            this.#connections.reportError(
              serverId,
              new RemoteRequestError(
                401,
                sourceText("error.remote.signInAgain"),
                null,
                referenceFrom("http", refused?.status, refused?.code),
              ),
            );
          } else {
            this.#connections.reportUnreachable(
              serverId,
              (refused ? referenceFrom("http", refused.status, refused.code) : null) ??
                (closed.code === undefined ? undefined : `ws/close/${closed.code}`),
            );
            this.#onOffline(serverId);
            this.#onChanged();
          }
        }
      }
    }
    if (this.#controllers.get(serverId) === controller) this.#controllers.delete(serverId);
    if (openedAt > 0 && Date.now() - openedAt >= REMOTE_EVENT_HEALTHY_MS) {
      this.#reconnectAttempts.delete(serverId);
    }
    if (!controller.signal.aborted && !authenticationFailed && !protocolFailed) this.scheduleReconnect(serverId);
  });

  #sendEventScope(serverId: string, socket: WebSocket): void {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (
      this.#appVersion
        ? socket.protocol !== TEAM_PROTOCOL_V1_WEBSOCKET
        : !this.#supportsRuntimeSnapshots(serverId, socket)
    ) {
      return;
    }
    socket.send(
      encodeTeamProtocolV1CurrentClientEvent({
        type: "agent-event-scope",
        includeConversations: this.#servers.activeServerId === serverId || this.#chatWindowServerIds.has(serverId),
        ...(this.#appVersion
          ? {
              capabilities: this.#negotiatedCapabilities(serverId),
            }
          : {}),
      }),
    );
  }

  // Whether the socket died because the host rejected these credentials, which is the one failure a
  // reconnect cannot fix. Asked over HTTP because a closed socket carries no status.
  // The host's refusal of the event credentials, read from `/me`. Null when `/me` answers, or when
  // the host cannot be reached at all.
  readonly #eventCredentialsRefusalEffect = Effect.fn("RemoteEventStream.eventCredentialsRefusal")(function* (
    this: RemoteEventStream,
    server: StoredRemoteServerView,
  ): Effect.fn.Return<RemoteRequestError | null, RemoteWorkflowError> {
    return yield* Effect.gen({ self: this }, function* () {
      const compatibility = yield* this.#client.ensureCompatibility(server);
      yield* requestJson(server.apiUrl, TEAM_API_ROUTES.me, (value) => decodeRecord(value, "team member"), {
        token: this.#servers.token(server),
        ...this.#client.requestProtocol(compatibility),
      }).pipe(
        Effect.mapError(
          (error) =>
            new RemoteWorkflowError({
              cause: error instanceof RemoteRequestError || error instanceof RemoteProtocolError ? error : error.cause,
            }),
        ),
      );
      return null;
    }).pipe(Effect.catch(({ cause: error }) => Effect.succeed(error instanceof RemoteRequestError ? error : null)));
  });

  /** Whether the `agent-event-scope` message of this server names `capability`. */
  #advertises(serverId: string, capability: TeamCurrentCapability): boolean {
    if (!this.#appVersion) return false;
    return supportsTeamCapability(this.#negotiatedCapabilities(serverId), capability);
  }

  /** What this client names to the host: what both ends know, within the host limit. */
  #negotiatedCapabilities(serverId: string): readonly TeamCurrentCapability[] {
    const compatibility = this.#connections.compatibilityFor(serverId);
    return teamCapabilitiesForProtocol(compatibility?.negotiatedProtocol, compatibility?.capabilities);
  }

  /** Whether the host serves `capability`. A protocol 10 host's compatibility is already expanded. */
  #supportsCapability(serverId: string, capability: TeamCurrentCapability): boolean {
    const capabilities = this.#connections.compatibilityFor(serverId)?.capabilities;
    return capabilities ? supportsTeamCapability(capabilities, capability) : false;
  }

  // The pre-`appVersion` hosts predate capability negotiation, so the subprotocol they accepted is
  // the only thing that says whether they can replay a snapshot. Kept as it shipped.
  #supportsRuntimeSnapshots(serverId: string, socket: WebSocket): boolean {
    return this.#appVersion
      ? this.#supportsCapability(serverId, "agent-runtime-snapshots")
      : socket.protocol === REMOTE_EVENT_SNAPSHOT_PROTOCOL;
  }
}
