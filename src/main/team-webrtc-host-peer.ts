import { createHash, randomBytes, verify } from "node:crypto";
import { createReadStream, openAsBlob } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { deflateRaw } from "node:zlib";
import { BROWSER_SECRET_RESPONSE_PATH } from "@pokebots/contracts/ipc";
import { type DynamicRecord, isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import { AGENT_BACKGROUND_WORK_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-background-work-v1";
import { AGENT_PENDING_RUNTIME_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-pending-runtime-v1";
import { AGENT_TASK_ACTIVITY_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-task-activity-v1";
import { AGENT_TASK_SUBAGENTS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-task-subagents-v1";
import { AGENT_TASK_UI_BLOCKS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-task-ui-blocks-v1";
import { browserViewStreamSessionId } from "@pokebots/contracts/team-protocol/browser-view-v1";
import { TEAM_PROTOCOL_CAPABILITY_LIMITS } from "@pokebots/contracts/team-protocol/capability-limits";
import { CHANNEL_BRIDGE_CAPABILITY } from "@pokebots/contracts/team-protocol/channel-bridge-v1";
import {
  COMPACT_RPC_MAX_KEPT_LISTS,
  COMPACT_RPC_MIN_COMPRESSED_BYTES,
  COMPACT_RPC_UNKNOWN_KEY_CODE,
  isCompactRpcKey,
} from "@pokebots/contracts/team-protocol/compact-rpc-v1";
import {
  CONVERSATION_DELTA_TYPE_CAPABILITY,
  withDeltaItemType,
} from "@pokebots/contracts/team-protocol/conversation-delta-type-v1";
import { isLatestAgentPage, isPageTag } from "@pokebots/contracts/team-protocol/conversation-page-reuse-v1";
import {
  BROWSER_SIGN_IN_CAPABILITY,
  BROWSER_VAULT_SKIP_CAPABILITY,
  CHANNEL_BROWSER_CAPABILITY,
  CHANNEL_ISOLATION_CAPABILITY,
  CHANNEL_PICTURE_CAPABILITY,
  CHANNEL_SEEN_SUBTASKS_CAPABILITY,
  CHANNEL_TASK_WAITS_CAPABILITY,
  encodeTeamCapabilitiesV10,
  expandTeamCapabilitiesV10,
  isAgentProfileRoute,
  isTeamCurrentCapability,
  supportsTeamSemanticTags,
  TEAM_AGENT_CREATE_MODEL_CAPABILITY,
  TEAM_CHANNEL_ATTENTION_CAPABILITY,
  TEAM_CONTEXT_USAGE_CAPABILITY,
  TEAM_CURRENT_CAPABILITIES,
  TEAM_HISTORY_EXTENT_CAPABILITY,
  TEAM_MEMORY_CHANGES_CAPABILITY,
  TEAM_PROMPT_MULTI_SELECT_CAPABILITY,
  TEAM_SUBAGENTS_CAPABILITY,
  TEAM_UI_BLOCKS_CAPABILITY,
  TEAM_USAGE_TERTIARY_CAPABILITY,
  TEAM_VIDEO_GENERATION_CAPABILITY,
} from "@pokebots/contracts/team-protocol/current";
import { toWireAgentKeysObjectForPath } from "@pokebots/contracts/team-protocol/current-agent-keys";
import { deviceViewStreamSessionId } from "@pokebots/contracts/team-protocol/device-view-v1";
import { MCP_MANY_SERVERS_CAPABILITY } from "@pokebots/contracts/team-protocol/mcp-many-servers-v1";
import { optionalTeamEvent } from "@pokebots/contracts/team-protocol/optional-events";
import { ROOM_THREADS_CAPABILITY } from "@pokebots/contracts/team-protocol/room-threads-v1";
import { ROUTINE_RESULTS_WHATSAPP_CAPABILITY } from "@pokebots/contracts/team-protocol/routine-results-whatsapp-v1";
import { SHARED_ROOMS_CAPABILITY } from "@pokebots/contracts/team-protocol/shared-rooms-v1";
import { teamSideRouteCodec } from "@pokebots/contracts/team-protocol/side-routes";
import {
  addSkillSuggestionNames,
  SKILL_LEARNING_CAPABILITY,
  withSkillSuggestionNames,
} from "@pokebots/contracts/team-protocol/skill-learning-v1";
import {
  addUiBlockAutoAnswers,
  TEAM_UI_BLOCK_AUTO_ANSWER_CAPABILITY,
  withUiBlockAutoAnswers,
} from "@pokebots/contracts/team-protocol/ui-block-auto-answer-v1";
import {
  addUiBlockVaultRequests,
  TEAM_UI_BLOCK_VAULT_CAPABILITY,
  withUiBlockVaultRequests,
} from "@pokebots/contracts/team-protocol/ui-block-vault-v1";
import { encodeTeamProtocolV1ClientEvent } from "@pokebots/contracts/team-protocol/v1";
import {
  decodeTeamProtocolV2AuthFrame,
  decodeTeamProtocolV2EventFrame,
  decodeTeamProtocolV2RpcFrame,
  encodeTeamProtocolV2Frame,
  encodeTeamProtocolV2TrustedFrame,
  TEAM_PROTOCOL_V2_MAX_JSON_FRAME_BYTES,
  type TeamProtocolV2AuthFrame,
  type TeamProtocolV2Json,
  type TeamProtocolV2RpcFrame,
  teamProtocolV2AuthenticationTranscript,
} from "@pokebots/contracts/team-protocol/v2";
import { createTeamProtocolV2Event } from "@pokebots/contracts/team-protocol/v2-adapter";
import {
  createTeamProtocolV4Event,
  decodeTeamProtocolV4WebRtcHttpRequest,
  encodeTeamProtocolV4WebRtcHttpResponse,
} from "@pokebots/contracts/team-protocol/v4-webrtc-adapter";
import { TEAM_LOCAL_PROVIDERS_CAPABILITY } from "@pokebots/contracts/team-protocol/v5";
import {
  createTeamProtocolV5Event,
  decodeTeamProtocolV5WebRtcHttpRequest,
  encodeTeamProtocolV5WebRtcHttpResponse,
} from "@pokebots/contracts/team-protocol/v5-webrtc-adapter";
import { TEAM_CURSOR_CLINE_CAPABILITY } from "@pokebots/contracts/team-protocol/v6";
import {
  createTeamProtocolV6Event,
  decodeTeamProtocolV6WebRtcHttpRequest,
  encodeTeamProtocolV6WebRtcHttpResponse,
} from "@pokebots/contracts/team-protocol/v6-webrtc-adapter";
import { TEAM_PI_MUSE_CAPABILITY } from "@pokebots/contracts/team-protocol/v7";
import {
  createTeamProtocolV7Event,
  decodeTeamProtocolV7WebRtcHttpRequest,
  encodeTeamProtocolV7WebRtcHttpResponse,
} from "@pokebots/contracts/team-protocol/v7-webrtc-adapter";
import { TEAM_OPEN_PROVIDERS_CAPABILITY } from "@pokebots/contracts/team-protocol/v8";
import {
  createTeamProtocolV8Event,
  decodeTeamProtocolV8WebRtcHttpRequest,
  encodeTeamProtocolV8WebRtcHttpResponse,
} from "@pokebots/contracts/team-protocol/v8-webrtc-adapter";
import {
  decodeTeamProtocolSupportV9,
  TEAM_LONG_CAPABILITY_LISTS_CAPABILITY,
} from "@pokebots/contracts/team-protocol/v9";
import { decodeTeamProtocolV9WebRtcHttpRequest } from "@pokebots/contracts/team-protocol/v9-webrtc-adapter";
import {
  decodeTeamProtocolSupportV10,
  readTeamCapabilitiesV10,
  TEAM_ABSENT_CAPABILITIES_HEADER,
  TEAM_CAPABILITY_BASELINE_CAPABILITY,
  TEAM_PROTOCOL_V10,
  TEAM_PROTOCOL_V10_ABSENT_LIMIT,
} from "@pokebots/contracts/team-protocol/v10";
import { sourceText } from "@pokebots/i18n/source";
import { createOpenBotLogger, type Logger } from "@pokebots/logging";
import type { DirectLeaseTable } from "@pokebots/team-client/direct-phone-resume";
import {
  buildTimingResponseHeaders,
  evaluateServerSlowRpc,
  toServerSlowRpcLogData,
} from "@pokebots/team-client/slow-call-timing";
import { Context, Deferred, Effect, Exit, Fiber, Layer, ManagedRuntime } from "effect";
import type * as Ws from "ws";
import type { VerifiedRemoteSessionTicket } from "./central-auth-manager";
import { contentDispositionFileName } from "./content-disposition";
import { pageChanges, pageTagOf, SentConversationPages, sentPage } from "./conversation-page-delta";
import {
  type DevicePeerAuthStep,
  noteDevicePeerAuthenticated,
  noteDevicePeerAuthFailed,
  noteDevicePeerConnection,
} from "./device-peer-log";
import {
  decodeRemoteDesktopSignalBinary,
  decodeRemoteDesktopSignalControl,
  encodeRemoteDesktopSignalBinary,
  encodeRemoteDesktopSignalControl,
} from "./remote-desktop-signal";
import { RemoteWorkflowError, remoteCall, remoteDecode } from "./remote-service-effects";
import { COMPRESSED_REPLY_HEADER } from "./team-api/conversation-preview";
import { JSON_LIMIT } from "./team-api/request-helpers";
import type { InternalTeamApiResponse, TeamApiInternalDispatch } from "./team-api-server";
import type { TeamStore } from "./team-store";
import type { TeamWebRtcBridge, TeamWebRtcChannel } from "./team-webrtc-bridge";
import { type ReceivedWebRtcFile, TeamFileTooLargeError, TeamWebRtcFileTransfer } from "./team-webrtc-file-transfer";
import { rawDataBytes, sendableCloseCode } from "./ws-raw-data";

const requireModule = createRequire(import.meta.url);
const webSockets: typeof Ws = requireModule(join(dirname(requireModule.resolve("ws/package.json")), "index.js"));
const MAXIMUM_BUFFERED_EVENTS = 2_000;
/**
 * The total length of the event frames that wait to be sent to one device. One frame can be about
 * 1 MB, so the count limit alone let a device that does not take its events, such as one on a slow
 * relay, keep about 2 GB in the main process (#11429).
 */
const MAXIMUM_BUFFERED_EVENT_CHARACTERS = 32 * 1024 * 1024;
/** A Moonlight session and a few browser views, which is more than a member watches at once. */
const MAXIMUM_DESKTOP_STREAMS = 6;

const slowCallLogger = createOpenBotLogger("slow-call");

function directReplyRequestId(payload: string): string | null {
  try {
    const parsed: unknown = JSON.parse(payload);
    if (!isDynamicRecord(parsed) || !isString(parsed.requestId)) return null;
    return parsed.requestId;
  } catch {
    return null;
  }
}

export interface TeamWebRtcHostPeerOptions {
  bridge: TeamWebRtcBridge;
  store: TeamStore;
  appVersion: string;
  transferDirectory: string;
  /** Optional in-process Team API dispatcher (eliminates 127.0.0.1 loopback TCP + HTTP framing). */
  dispatchLocalApi?: TeamApiInternalDispatch | undefined;
  logger?: Logger | undefined;
  closeSession?: (sessionId: string) => Effect.Effect<void, RemoteWorkflowError>;
  /** The path of the session failed or came back. The peer and the session stay open. */
  pathChanged?: (sessionId: string, lost: boolean) => void;
  /** A session opened for a membership that this host has not read from the account directory yet. */
  unknownMemberConnected?: (membershipId: string) => void;
  /** The peer is signed in as a membership, or (`null`) it is not signed in any more. */
  peerMemberChanged?: (peerId: string, membershipId: string | null) => void;
  verifyClientTicket?:
    | ((ticket: string) => Effect.Effect<VerifiedRemoteSessionTicket, RemoteWorkflowError>)
    | undefined;
  /** Set only when the host opted in to the direct phone resume. */
  directLeases?: DirectLeaseTable | undefined;
  /** False while the host is private-network only. The direct route stays closed. */
  allowDirect?: () => boolean;
}

export interface IncomingConnection {
  hostId: string;
  connectionId: string;
  sessionId: string;
  userId: string;
  membershipId: string;
  role: "owner" | "admin" | "member";
  sessionExpiresAt: number;
}

class HostPeerTransport extends Context.Service<
  HostPeerTransport,
  {
    send(...args: Parameters<TeamWebRtcBridge["send"]>): Effect.Effect<void, RemoteWorkflowError>;
    fetch(input: URL, init: RequestInit): Effect.Effect<Response, RemoteWorkflowError>;
  }
>()("openbot/main/HostPeerTransport") {}

export class TeamWebRtcHostPeer {
  readonly #bridge: TeamWebRtcBridge;
  readonly #runtime: ManagedRuntime.ManagedRuntime<HostPeerTransport, never>;
  readonly #operations = new Set<Fiber.Fiber<void, RemoteWorkflowError>>();
  readonly #closingSessions = new Set<Fiber.Fiber<void>>();
  #disposal: Fiber.Fiber<void> | null = null;
  readonly #store: TeamStore;
  readonly #appVersion: string;
  readonly #dispatchLocalApi: TeamApiInternalDispatch | null;
  readonly #logger: Logger;
  readonly #files: TeamWebRtcFileTransfer;
  readonly #closeSession: (sessionId: string) => Effect.Effect<void, RemoteWorkflowError>;
  readonly #pathChanged: (sessionId: string, lost: boolean) => void;
  readonly #unknownMemberConnected: (membershipId: string) => void;
  readonly #peerMemberChanged: (peerId: string, membershipId: string | null) => void;
  /** The membership of the open session. */
  #sessionMembershipId: string | null = null;
  readonly #verifyClientTicket:
    | ((ticket: string) => Effect.Effect<VerifiedRemoteSessionTicket, RemoteWorkflowError>)
    | null;
  /** Encoded response frames, so a retry sends the same bytes and an oversized result is not kept. */
  readonly #responses = new Map<string, string>();
  #responseCharacters = 0;
  readonly #responsesInFlight = new Map<string, Fiber.Fiber<string, RemoteWorkflowError>>();
  readonly #events = new Map<number, string>();
  #eventCharacters = 0;
  #peerCapabilities = new Set<string>();
  #peerId: string | null = null;
  readonly #hostId: string;
  #localApiPort: number | null = null;
  #localSessionToken: string | null = null;
  #localSessionId: string | null = null;
  #eventsSocket: Ws.WebSocket | null = null;
  #eventsReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  #eventsReconnectAttempts = 0;
  #nextEventSequence = 1;
  // The highest sequence that the event sender sent, skipped, or found dropped.
  #eventsSentThrough = 0;
  // An event did not reach the client, so it must get `event-reset` before the next event.
  #eventResetPending = false;
  // The session that an event sender serves. One sender keeps the events in sequence order.
  #eventSender: string | null = null;
  readonly #desktopSockets = new Map<string, Ws.WebSocket>();
  #sessionExpirationTimer: ReturnType<typeof setTimeout> | null = null;
  #sessionPreparation: Deferred.Deferred<void, RemoteWorkflowError> | null = null;
  // compact-rpc-v1: set when `auth-complete` arrives, done after `auth-confirmed` is sent. A frame that
  // the client sent with `auth-complete` waits for it, so no answer goes out before the confirmation.
  #sessionReady: Deferred.Deferred<void, RemoteWorkflowError> | null = null;
  // compact-rpc-v1: the capability lists that this connection named by key, kept in arrival order.
  readonly #capabilityLists = new Map<string, { capabilities: string[]; absent: string[] | undefined }>();
  readonly #sentPages = new SentConversationPages();
  #pendingConnection: IncomingConnection | null = null;
  #peerBinding: { localFingerprint: string; remoteFingerprint: string } | null = null;
  #sessionBinding: { localFingerprint: string; remoteFingerprint: string } | null = null;
  #authenticationCompletion: {
    claims: VerifiedRemoteSessionTicket;
    clientNonce: string;
    hostNonce: string;
  } | null = null;
  readonly #directLeases: DirectLeaseTable | null;
  readonly #allowDirect: () => boolean;
  /** Replies for RPC frames that arrived on the direct socket, keyed by request id. */
  readonly #directReplies = new Map<string, (payload: string | null) => void>();

  constructor(options: TeamWebRtcHostPeerOptions, input: { peerId: string; hostId: string; localApiPort: number }) {
    this.#peerId = input.peerId;
    this.#hostId = input.hostId;
    this.#localApiPort = input.localApiPort;
    this.#bridge = options.bridge;
    this.#runtime = ManagedRuntime.make(
      Layer.succeed(
        HostPeerTransport,
        HostPeerTransport.of({
          send: (...args) => options.bridge.send(...args),
          fetch: (input, init) =>
            Effect.tryPromise({
              try: (signal) => fetch(input, { ...init, signal }),
              catch: (cause) => new RemoteWorkflowError({ cause }),
            }),
        }),
      ),
    );
    this.#store = options.store;
    this.#appVersion = options.appVersion;
    this.#dispatchLocalApi = options.dispatchLocalApi ?? null;
    this.#logger = options.logger ?? slowCallLogger;
    this.#files = new TeamWebRtcFileTransfer(
      options.bridge,
      join(options.transferDirectory, createHash("sha256").update(input.peerId).digest("hex")),
      undefined,
      (peerId) => peerId === this.#peerId && this.#localSessionToken !== null,
    );
    this.#closeSession = options.closeSession ?? (() => Effect.void);
    this.#pathChanged = options.pathChanged ?? (() => undefined);
    this.#unknownMemberConnected = options.unknownMemberConnected ?? (() => undefined);
    this.#peerMemberChanged = options.peerMemberChanged ?? (() => undefined);
    this.#verifyClientTicket = options.verifyClientTicket ?? null;
    this.#directLeases = options.directLeases ?? null;
    this.#allowDirect = options.allowDirect ?? (() => false);
    this.#bridge.on("connected", this.#onConnected);
    this.#bridge.on("data", this.#onData);
    this.#bridge.on("disconnected", this.#onDisconnected);
    this.#bridge.on("pathLost", this.#onPathLost);
    this.#bridge.on("pathRestored", this.#onPathRestored);
  }

  readonly revokeSession = Effect.fn("TeamHostPeer.revokeSession")(function* (
    this: TeamWebRtcHostPeer,
    sessionId: string,
  ) {
    if (sessionId !== this.#localSessionId && sessionId !== this.#pendingConnection?.sessionId) return;
    const peerId = this.#peerId;
    // An RPC can revoke itself. Start disposal without waiting for that RPC's response.
    yield* this.#beginDisposal();
    if (peerId) yield* this.#bridge.disconnectPeer(peerId).pipe(Effect.catch(() => Effect.void));
  }).bind(this);

  #setPeerAuthenticated(peerId: string, authenticated: boolean): void {
    this.#files.setPeerAuthenticated(peerId, authenticated);
    this.#peerMemberChanged(peerId, authenticated ? this.#sessionMembershipId : null);
  }

  /** Whether this device has a file transfer moving right now, either direction. */
  hasActiveTransfers(): boolean {
    return this.#files.hasActiveTransfers();
  }

  // Execution is limited to native bridge and WebSocket callbacks.
  #dispatch(operation: Effect.Effect<void, RemoteWorkflowError, HostPeerTransport>): void {
    const fiber = this.#runtime.runFork(operation);
    this.#operations.add(fiber);
    fiber.addObserver(() => this.#operations.delete(fiber));
  }

  readonly dispose = Effect.fn("TeamHostPeer.dispose")(function* (this: TeamWebRtcHostPeer) {
    const fiber = yield* this.#beginDisposal();
    yield* Fiber.join(fiber);
  }, Effect.uninterruptible).bind(this);

  readonly #beginDisposal = Effect.fn("TeamHostPeer.beginDisposal")(function* (this: TeamWebRtcHostPeer) {
    if (this.#disposal) return this.#disposal;
    this.#bridge.off("connected", this.#onConnected);
    this.#bridge.off("data", this.#onData);
    this.#bridge.off("disconnected", this.#onDisconnected);
    this.#bridge.off("pathLost", this.#onPathLost);
    this.#bridge.off("pathRestored", this.#onPathRestored);
    // Transport teardown must not revoke a logical session resumed by another peer.
    yield* this.#closeLocalSession(false);
    this.#peerId = null;
    this.#pendingConnection = null;
    this.#peerBinding = null;
    const disposal = yield* Effect.forkDetach(
      Effect.gen({ self: this }, function* () {
        yield* this.#files.stop().pipe(Effect.catch(() => Effect.void));
        yield* Fiber.awaitAll([...this.#operations, ...this.#closingSessions]);
        yield* this.#runtime.disposeEffect;
      }),
      { startImmediately: false },
    );
    this.#disposal = disposal;
    return disposal;
  }, Effect.uninterruptible);

  readonly incoming = Effect.fn("TeamHostPeer.incoming")(function* (
    this: TeamWebRtcHostPeer,
    connection: IncomingConnection,
  ) {
    if (!this.#peerId || connection.hostId !== this.#hostId) return;
    noteDevicePeerConnection(this.#peerId, connection.connectionId);
    if (connection.sessionId === this.#localSessionId && this.#localSessionToken) {
      this.#pendingConnection = connection;
      return;
    }
    yield* this.#closeLocalSession();
    this.#pendingConnection = connection;
  }).bind(this);

  readonly #onConnected = (peerId: string, binding?: { localFingerprint: string; remoteFingerprint: string }): void => {
    if (peerId !== this.#peerId) return;
    this.#peerBinding = binding ?? null;
    if (
      !this.#pendingConnection ||
      this.#pendingConnection.sessionId !== this.#localSessionId ||
      !this.#localSessionToken
    )
      return;
    if (
      this.#sessionBinding &&
      binding &&
      this.#sessionBinding.localFingerprint === binding.localFingerprint &&
      this.#sessionBinding.remoteFingerprint === binding.remoteFingerprint
    ) {
      this.#pendingConnection = null;
      this.#setPeerAuthenticated(peerId, true);
      noteDevicePeerAuthenticated(peerId);
      return;
    }
    this.#dispatch(this.#closeLocalSession(false));
  };

  readonly #openIncomingSession = Effect.fn("TeamHostPeer.openIncomingSession")(function* (
    this: TeamWebRtcHostPeer,
    peerId: string,
    connection: Omit<IncomingConnection, "connectionId">,
  ): Effect.fn.Return<void, RemoteWorkflowError, HostPeerTransport> {
    if (peerId !== this.#peerId) return;
    if (connection.sessionId === this.#localSessionId && this.#localSessionToken) return;
    // incoming already cleared the prior session; retain the active authentication gate.
    this.#events.clear();
    this.#eventCharacters = 0;
    this.#responses.clear();
    this.#responseCharacters = 0;
    this.#nextEventSequence = 1;
    this.#eventsSentThrough = 0;
    this.#eventResetPending = false;
    const expiresAt = connection.sessionExpiresAt * 1_000;
    if (expiresAt <= Date.now()) return;
    const session = yield* remoteDecode(() => this.#store.openRemoteSession({ ...connection, expiresAt }));
    this.#localSessionToken = session.sessionToken;
    this.#localSessionId = connection.sessionId;
    this.#sessionMembershipId = connection.membershipId;
    this.#scheduleSessionExpiration(expiresAt);
    if (!this.#store.getMember(connection.membershipId)) this.#unknownMemberConnected(connection.membershipId);
  });

  #scheduleSessionExpiration(expiresAt: number): void {
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) {
      this.#dispatch(this.#closeLocalSession());
      return;
    }
    // Persistent sessions exceed Node's signed 32-bit timer range. Recheck in
    // bounded intervals instead of overflowing to an immediate disconnect.
    this.#sessionExpirationTimer = setTimeout(
      () => this.#scheduleSessionExpiration(expiresAt),
      Math.min(remaining, 2_147_483_647),
    );
    this.#sessionExpirationTimer.unref?.();
  }

  readonly #onData = (peerId: string, channel: TeamWebRtcChannel, data: string | ArrayBuffer): void => {
    if (peerId !== this.#peerId) return;
    if (channel === "rpc" || channel === "rpc-bulk") {
      if (!isString(data)) {
        this.#dispatch(this.#failProtocol(peerId));
        return;
      }
      // Single-pass parse + frame-type dispatch: avoids throwing/catching an Error on every RPC frame
      // and eliminates 2 redundant JSON.parse passes in `#keepCapabilityList` and `#handleRpc`.
      const reqBytes = Buffer.byteLength(data, "utf8");
      if (reqBytes > TEAM_PROTOCOL_V2_MAX_JSON_FRAME_BYTES) {
        this.#dispatch(this.#failProtocol(peerId));
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(data);
      } catch {
        this.#dispatch(this.#failProtocol(peerId));
        return;
      }
      if (!isDynamicRecord(parsed)) {
        this.#dispatch(this.#failProtocol(peerId));
        return;
      }
      const frameType = parsed.type;
      const authFrame = isAuthFrameType(frameType) ? authenticationFrame(parsed) : null;
      if (channel === "rpc-bulk" && authFrame) {
        this.#dispatch(this.#failProtocol(peerId));
        return;
      }
      if (authFrame?.type === "auth-init") {
        const check: { step: DevicePeerAuthStep } = { step: "overlapping-init" };
        this.#dispatch(
          this.#handleAuthentication(peerId, authFrame, check).pipe(
            Effect.catchCause(() => this.#failProtocol(peerId, check.step)),
          ),
        );
        return;
      }
      if (authFrame?.type === "auth-complete") {
        const check: { step: DevicePeerAuthStep } = { step: "check-completion" };
        const ready = Deferred.makeUnsafe<void, RemoteWorkflowError>();
        this.#sessionReady = ready;
        this.#dispatch(
          this.#completeAuthentication(peerId, authFrame, check).pipe(
            Effect.onExit((exit) => Effect.sync(() => Deferred.doneUnsafe(ready, exit))),
            Effect.catchCause(() => this.#failProtocol(peerId, check.step)),
          ),
        );
        return;
      }
      if (!this.#localSessionToken && !this.#sessionReady) {
        this.#dispatch(this.#failProtocol(peerId));
        return;
      }
      this.#keepCapabilityListFromFrame(parsed);
      this.#dispatch(
        this.#handleRpc(parsed, reqBytes, channel).pipe(Effect.catchCause(() => this.#failProtocol(peerId))),
      );
      return;
    }
    if (!this.#localSessionToken && !this.#sessionReady) {
      this.#dispatch(this.#failProtocol(peerId));
      return;
    }
    if (channel === "desktop") {
      this.#dispatch(
        this.#handleDesktopSignal(data).pipe(Effect.catchCause(() => Effect.sync(() => this.#closeDesktopSockets()))),
      );
      return;
    }
    if (!isString(data)) {
      if (channel === "events") this.#dispatch(this.#failProtocol(peerId));
      return;
    }
    if (channel === "events")
      this.#dispatch(this.#handleEventControl(data).pipe(Effect.catchCause(() => this.#failProtocol(peerId))));
  };

  readonly #onDisconnected = (peerId: string): void => {
    if (peerId === this.#peerId) {
      this.#setPeerAuthenticated(peerId, false);
      this.#sessionPreparation = null;
      this.#sessionReady = null;
      this.#capabilityLists.clear();
      this.#sentPages.clear();
      this.#pendingConnection = null;
      this.#peerBinding = null;
      this.#peerCapabilities.clear();
      this.#authenticationCompletion = null;
      this.#dispatch(this.#closeLocalSession(false));
    }
  };

  readonly #onPathLost = (peerId: string): void => {
    if (peerId === this.#peerId && this.#localSessionId) this.#pathChanged(this.#localSessionId, true);
  };

  readonly #onPathRestored = (peerId: string): void => {
    if (peerId === this.#peerId && this.#localSessionId) this.#pathChanged(this.#localSessionId, false);
  };

  /** compact-rpc-v1: keeps a named capability list when its frame arrives, before any frame after it runs. */
  #keepCapabilityListFromFrame(frame: DynamicRecord): void {
    const payload = frame.payload;
    if (!isDynamicRecord(payload) || !isCompactRpcKey(payload.capabilitiesKey)) return;
    const list = payload.capabilities;
    const absent = payload.absent;
    // The same bounds as a request's own lists (`isHttpRequest`). A protocol 10 peer also names its
    // `absent` list, which is kept with the key.
    if (
      !Array.isArray(list) ||
      list.length > TEAM_PROTOCOL_CAPABILITY_LIMITS[TEAM_PROTOCOL_V10] ||
      !list.every((capability) => isString(capability) && capability.length <= 128) ||
      (absent !== undefined &&
        (!Array.isArray(absent) || absent.length > TEAM_PROTOCOL_V10_ABSENT_LIMIT || !absent.every(isString)))
    )
      return;
    const key = payload.capabilitiesKey;
    if (!this.#capabilityLists.has(key) && this.#capabilityLists.size >= COMPACT_RPC_MAX_KEPT_LISTS) return;
    this.#capabilityLists.set(key, { capabilities: list, absent });
  }

  readonly #handleAuthentication = Effect.fn("TeamHostPeer.handleAuthentication")(function* (
    this: TeamWebRtcHostPeer,
    peerId: string,
    frame: Extract<TeamProtocolV2AuthFrame, { type: "auth-init" }>,
    check: { step: DevicePeerAuthStep },
  ): Effect.fn.Return<void, RemoteWorkflowError, HostPeerTransport> {
    const pending = this.#pendingConnection;
    const binding = this.#peerBinding;
    const verifyClientTicket = this.#verifyClientTicket;
    if (!pending || !binding || !verifyClientTicket || this.#authenticationCompletion || this.#sessionPreparation) {
      if (!pending) check.step = "missing-incoming";
      else if (!binding) check.step = "missing-binding";
      else if (!verifyClientTicket) check.step = "missing-verifier";
      return yield* new RemoteWorkflowError({ cause: new Error("Remote authentication is not ready.") });
    }
    check.step = "verify-ticket";
    const claims = yield* verifyClientTicket(frame.ticket);
    if (this.#peerId !== peerId || this.#pendingConnection !== pending || this.#peerBinding !== binding) {
      check.step = "connection-changed";
      return yield* new RemoteWorkflowError({ cause: new Error("Remote authentication was cancelled.") });
    }
    check.step = "match-claims";
    if (
      claims.hostId !== this.#hostId ||
      claims.sessionId !== pending.sessionId ||
      claims.userId !== pending.userId ||
      claims.membershipId !== pending.membershipId ||
      claims.role !== pending.role ||
      claims.clientPublicKey !== frame.clientPublicKey ||
      claims.sessionExpiresAt !== pending.sessionExpiresAt
    ) {
      return yield* new RemoteWorkflowError({
        cause: new Error("The client ticket does not match the Signal connection."),
      });
    }
    check.step = "verify-proof";
    const transcript = teamProtocolV2AuthenticationTranscript({
      hostId: this.#hostId,
      sessionId: claims.sessionId,
      ticket: frame.ticket,
      clientPublicKey: frame.clientPublicKey,
      clientNonce: frame.clientNonce,
      clientFingerprint: binding.remoteFingerprint,
      hostFingerprint: binding.localFingerprint,
    });
    if (
      !(yield* remoteDecode(() =>
        verify(null, Buffer.from(transcript), frame.clientPublicKey, Buffer.from(frame.signature, "base64url")),
      ))
    ) {
      return yield* new RemoteWorkflowError({ cause: new Error("The client proof of possession is invalid.") });
    }
    check.step = "send-challenge";
    const hostNonce = randomBytes(32).toString("base64url");
    const responseTranscript = teamProtocolV2AuthenticationTranscript({
      hostId: this.#hostId,
      sessionId: claims.sessionId,
      ticket: frame.ticket,
      clientPublicKey: frame.clientPublicKey,
      clientNonce: frame.clientNonce,
      hostNonce,
      clientFingerprint: binding.remoteFingerprint,
      hostFingerprint: binding.localFingerprint,
    });
    this.#authenticationCompletion = { claims, clientNonce: frame.clientNonce, hostNonce };
    yield* HostPeerTransport.use((transport) =>
      transport.send(
        peerId,
        "rpc",
        encodeTeamProtocolV2Frame({
          version: 2,
          type: "auth-ready",
          clientNonce: frame.clientNonce,
          hostNonce,
          signature: this.#store.signRemoteAuthentication(responseTranscript),
        }),
      ),
    );
  });

  readonly #completeAuthentication = Effect.fn("TeamHostPeer.completeAuthentication")(function* (
    this: TeamWebRtcHostPeer,
    peerId: string,
    frame: Extract<TeamProtocolV2AuthFrame, { type: "auth-complete" }>,
    check: { step: DevicePeerAuthStep },
  ): Effect.fn.Return<void, RemoteWorkflowError, HostPeerTransport> {
    const completion = this.#authenticationCompletion;
    if (
      !completion ||
      frame.clientNonce !== completion.clientNonce ||
      frame.hostNonce !== completion.hostNonce ||
      this.#sessionPreparation
    ) {
      return yield* new RemoteWorkflowError({ cause: new Error("The authentication completion is invalid.") });
    }
    this.#authenticationCompletion = null;
    const preparation = Deferred.makeUnsafe<void, RemoteWorkflowError>();
    this.#sessionPreparation = preparation;
    check.step = "open-session";
    yield* this.#openIncomingSession(peerId, completion.claims).pipe(
      Effect.onExit((exit) => Effect.sync(() => Deferred.doneUnsafe(preparation, exit))),
    );
    this.#sessionPreparation = null;
    if (!this.#localSessionToken) {
      if (completion.claims.sessionExpiresAt * 1_000 <= Date.now()) check.step = "session-expired";
      return yield* new RemoteWorkflowError({ cause: new Error("The remote session did not open.") });
    }
    if (!this.#peerBinding) {
      check.step = "missing-binding";
      return yield* new RemoteWorkflowError({ cause: new Error("The WebRTC fingerprint binding is unavailable.") });
    }
    check.step = "send-confirmation";
    this.#sessionBinding = { ...this.#peerBinding };
    this.#setPeerAuthenticated(peerId, true);
    this.#grantDirectLease(completion.claims);
    noteDevicePeerAuthenticated(peerId);
    yield* HostPeerTransport.use((transport) =>
      transport.send(
        peerId,
        "rpc",
        encodeTeamProtocolV2Frame({
          version: 2,
          type: "auth-confirmed",
          clientNonce: frame.clientNonce,
          hostNonce: frame.hostNonce,
        }),
      ),
    );
    this.#pendingConnection = null;
  });

  /** The WebRTC handshake is the only grant. A direct proof cannot create this lease. */
  #grantDirectLease(claims: VerifiedRemoteSessionTicket): void {
    const leases = this.#directLeases;
    if (!leases || !this.#allowDirect()) return;
    const identity = this.#store.getIdentity();
    if (!identity) return;
    const sessionExpiresAt = claims.sessionExpiresAt * 1_000;
    if (sessionExpiresAt <= Date.now()) return;
    leases.grant({
      hostId: this.#hostId,
      sessionId: claims.sessionId,
      membershipId: claims.membershipId,
      authEpoch: claims.authEpoch,
      clientPublicKey: claims.clientPublicKey,
      hostPublicKey: identity.publicKey,
      sessionExpiresAt,
      deliver: (frame, reply) => this.submitDirectFrame(frame, reply),
    });
  }

  /**
   * One Team RPC frame from the direct socket. A bad frame does not close the WebRTC peer.
   * The reply runs once: the response, or null when the authorizer refuses.
   */
  submitDirectFrame(frameText: string, reply: (payload: string | null) => void): void {
    let answered = false;
    const once = (payload: string | null) => {
      if (answered) return;
      answered = true;
      try {
        reply(payload);
      } catch {
        // The direct socket must not take down the signed-in peer.
      }
    };
    let parsed: unknown;
    try {
      parsed = JSON.parse(frameText);
    } catch {
      once(null);
      return;
    }
    if (!isDynamicRecord(parsed) || parsed.type !== "request" || !isString(parsed.requestId)) {
      once(null);
      return;
    }
    const body = parsed.payload;
    if (isDynamicRecord(body) && body.bodyTransferId !== undefined) {
      once(null);
      return;
    }
    const requestId = parsed.requestId;
    if (this.#directReplies.has(requestId)) {
      once(null);
      return;
    }
    this.#directReplies.set(requestId, once);
    this.#dispatch(
      this.#handleRpc(parsed, Buffer.byteLength(frameText, "utf8"), "rpc").pipe(
        Effect.ensuring(
          Effect.sync(() => {
            this.#directReplies.delete(requestId);
            once(null);
          }),
        ),
        Effect.catchCause(() => Effect.void),
      ),
    );
  }

  readonly #handleRpc = Effect.fn("TeamHostPeer.handleRpc")(function* (
    this: TeamWebRtcHostPeer,
    parsedFrame: DynamicRecord,
    reqBytes: number,
    channel: "rpc" | "rpc-bulk" = "rpc",
  ): Effect.fn.Return<void, RemoteWorkflowError, HostPeerTransport> {
    if (this.#sessionReady) yield* Deferred.await(this.#sessionReady);
    if (this.#sessionPreparation) yield* Deferred.await(this.#sessionPreparation);
    const peerId = this.#peerId;
    if (!peerId) return;
    const request = yield* remoteDecode(() => {
      try {
        const decoded = decodeTeamProtocolV2RpcFrame(parsedFrame);
        if (decoded.type !== "request") throw new Error("The RPC frame is not a request.");
        return decoded;
      } catch (cause) {
        throw new Error("The client sent an invalid RPC frame.", { cause });
      }
    });
    const cached = this.#responses.get(request.requestId);
    if (cached) {
      yield* this.#sendRpcResponse(peerId, channel, cached);
      return;
    }
    const sessionId = this.#localSessionId;
    const startedAt = performance.now();
    const inFlightKey = `${sessionId}\0${request.requestId}`;
    let responseOperation = this.#responsesInFlight.get(inFlightKey);
    if (!responseOperation) {
      responseOperation = yield* Effect.forkIn(
        this.#createRpcResponse(request, startedAt, reqBytes).pipe(
          Effect.map((frame) => {
            const encoded = encodeRpcResponse(frame);
            const handlerMs = performance.now() - startedAt;
            const resBytes = Buffer.byteLength(encoded, "utf8");
            const status =
              "error" in frame
                ? (frame.error.status ?? 500)
                : "result" in frame && isDynamicRecord(frame.result) && typeof frame.result.status === "number"
                  ? frame.result.status
                  : 200;
            const method = isHttpRequest(request.payload) ? request.payload.method : request.operation;
            const path = isHttpRequest(request.payload) ? request.payload.path : "/rpc";
            const slow = evaluateServerSlowRpc({
              method,
              path,
              transport: "webrtc",
              handlerMs,
              reqBytes,
              resBytes,
              status,
              ok: !("error" in frame) && status < 400,
              wireBytes: resBytes,
            });
            if (slow) {
              this.#logger.warn("Slow WebRTC RPC call", toServerSlowRpcLogData(slow));
            }
            return encoded;
          }),
          Effect.tap((response) =>
            Effect.sync(() => {
              if (this.#localSessionId === sessionId) {
                const previous = this.#responses.get(request.requestId);
                if (previous !== undefined) this.#responseCharacters -= previous.length;
                this.#responses.set(request.requestId, response);
                this.#responseCharacters += response.length;
                while (
                  this.#responses.size > 1_000 ||
                  (this.#responseCharacters > 8 * 1024 * 1024 && this.#responses.size > 1)
                ) {
                  const oldest = this.#responses.entries().next().value;
                  if (!oldest) break;
                  this.#responses.delete(oldest[0]);
                  this.#responseCharacters -= oldest[1].length;
                }
              }
            }),
          ),
        ),
        this.#runtime.scope,
        { startImmediately: false },
      );
      this.#responsesInFlight.set(inFlightKey, responseOperation);
      const pending = responseOperation;
      pending.addObserver(() => {
        if (this.#responsesInFlight.get(inFlightKey) === pending) this.#responsesInFlight.delete(inFlightKey);
      });
    }
    const response = yield* Fiber.join(responseOperation);
    if (this.#peerId !== peerId || this.#localSessionId !== sessionId) return;
    yield* this.#sendRpcResponse(peerId, channel, response);
  });

  readonly #sendRpcResponse = Effect.fn("TeamHostPeer.sendRpcResponse")(function* (
    this: TeamWebRtcHostPeer,
    peerId: string,
    channel: "rpc" | "rpc-bulk",
    payload: string,
  ): Effect.fn.Return<void, RemoteWorkflowError, HostPeerTransport> {
    const requestId = directReplyRequestId(payload);
    const directReply = requestId ? this.#directReplies.get(requestId) : undefined;
    if (directReply) {
      this.#directReplies.delete(requestId);
      directReply(payload);
      return;
    }
    if (channel === "rpc") {
      yield* HostPeerTransport.use((transport) => transport.send(peerId, "rpc", payload));
      return;
    }
    // `rpc-bulk` is optional: losing it mid-flight falls back to `rpc` without dropping the peer.
    yield* HostPeerTransport.use((transport) => transport.send(peerId, "rpc-bulk", payload)).pipe(
      Effect.catch(() => HostPeerTransport.use((transport) => transport.send(peerId, "rpc", payload))),
      Effect.ignore,
    );
  });

  readonly #createRpcResponse = Effect.fn("TeamHostPeer.createRpcResponse")(function* (
    this: TeamWebRtcHostPeer,
    request: Extract<TeamProtocolV2RpcFrame, { type: "request" }>,
    startedAt: number,
    reqBytes: number,
  ): Effect.fn.Return<TeamProtocolV2RpcFrame, RemoteWorkflowError, HostPeerTransport> {
    return yield* Effect.gen({ self: this }, function* () {
      if (request.operation !== "http.request" || !isHttpRequest(request.payload)) {
        return yield* new RemoteWorkflowError({
          cause: new GatewayError(400, "unsupported_operation", "The Team API operation is not supported."),
        });
      }
      const answer = yield* this.#dispatchHttpEffect(request.payload, reqBytes);
      const payload = request.payload;
      const resultBody =
        payload.compressResponse || payload.pageTag !== undefined
          ? yield* Effect.promise(() => rpcBody(answer, payload, this.#sentPages))
          : answer;
      const result = withRpcTimingHeaders(resultBody, Math.max(0, performance.now() - startedAt));
      return { version: 2, type: "response", requestId: request.requestId, result } as const;
    }).pipe(
      Effect.catch(({ cause: error }) =>
        Effect.gen({ self: this }, function* () {
          // A file above the protocol limit is a refusal that the peer can show, not a host failure.
          const status =
            error instanceof GatewayError ? error.status : error instanceof TeamFileTooLargeError ? 413 : 500;
          return yield* remoteDecode(() =>
            decodeTeamProtocolV2RpcFrame({
              version: 2,
              type: "response",
              requestId: request.requestId,
              error: {
                code:
                  error instanceof GatewayError
                    ? error.code
                    : error instanceof TeamFileTooLargeError
                      ? "file_too_large"
                      : "host_error",
                message: error instanceof Error ? error.message : sourceText("error.remote.hostRequestFailed"),
                retryable: status >= 500,
                status,
              },
            }),
          );
        }),
      ),
    );
  });

  readonly #dispatchHttpEffect = Effect.fn("TeamHostPeer.dispatchHttp")(function* (
    this: TeamWebRtcHostPeer,
    input: HttpRequestPayload,
    reqBytes: number,
  ): Effect.fn.Return<TeamProtocolV2Json, RemoteWorkflowError, HostPeerTransport> {
    if (!this.#localApiPort || !this.#localSessionToken)
      return yield* new RemoteWorkflowError({
        cause: new GatewayError(401, "remote_session_missing", sourceText("error.remote.sessionNotReady")),
      });
    const url = yield* remoteDecode(() => new URL(input.path, `http://127.0.0.1:${this.#localApiPort}`));
    if (url.origin !== `http://127.0.0.1:${this.#localApiPort}` || !url.pathname.startsWith("/v1/")) {
      return yield* new RemoteWorkflowError({
        cause: new GatewayError(400, "invalid_operation_path", "The Team API path is invalid."),
      });
    }
    const peerId = this.#peerId;
    if (!peerId)
      return yield* new RemoteWorkflowError({
        cause: new GatewayError(503, "remote_disconnected", sourceText("error.remote.peerDisconnected")),
      });
    // compact-rpc-v1: a request can name lists that an earlier frame of this connection sent.
    const kept =
      input.capabilities === undefined && input.capabilitiesKey !== undefined
        ? this.#capabilityLists.get(input.capabilitiesKey)
        : undefined;
    if (input.capabilities === undefined && input.capabilitiesKey !== undefined && !kept)
      return yield* new RemoteWorkflowError({
        cause: new GatewayError(409, COMPACT_RPC_UNKNOWN_KEY_CODE, "The capability list of this request is unknown."),
      });
    const listed = input.capabilities ?? kept?.capabilities;
    const listedAbsent = kept ? kept.absent : input.absent;
    // A protocol 10 peer sends two lists (`v10.ts`). A malformed list fails closed.
    const baseline = listed?.includes(TEAM_CAPABILITY_BASELINE_CAPABILITY) ?? false;
    const lists = baseline ? readTeamCapabilitiesV10(listed, listedAbsent ?? []) : null;
    if (baseline && !lists)
      return yield* new RemoteWorkflowError({
        cause: new GatewayError(400, "protocol_error", "Invalid Team API protocol headers."),
      });
    const peerCapabilities = new Set(lists ? expandTeamCapabilitiesV10(lists) : (listed ?? []));
    // A request with no protocol marker comes from a release before v0.7.0 (2026-09-09), which is
    // outside the support window. The HTTP gate refuses a request with no protocol header in the same way.
    const protocol = webRtcPeerProtocol(peerCapabilities);
    if (protocol === null)
      return yield* new RemoteWorkflowError({
        cause: new GatewayError(426, "client_update_required", sourceText("error.team.clientUpdateRequired")),
      });
    const capabilitiesChanged =
      peerCapabilities.size !== this.#peerCapabilities.size ||
      [...peerCapabilities].some((capability) => !this.#peerCapabilities.has(capability));
    this.#peerCapabilities = peerCapabilities;
    if (capabilitiesChanged) this.#sendAgentEventScope();
    const request = {
      url,
      peerId,
      peerCapabilities,
      protocol,
      preserveSemanticTags: supportsTeamSemanticTags(peerCapabilities),
    };
    // An uploaded body stays on disk: the request reads it from the file, and the file is removed
    // after the response is complete.
    if (input.bodyTransferId) {
      return yield* this.#files.useReceived(peerId, input.bodyTransferId, (uploaded) =>
        this.#forwardHttpEffect(input, request, uploaded, reqBytes),
      );
    }
    return yield* this.#forwardHttpEffect(input, request, null, reqBytes);
  });

  readonly #forwardHttpEffect = Effect.fn("TeamHostPeer.forwardHttp")(function* (
    this: TeamWebRtcHostPeer,
    input: HttpRequestPayload,
    {
      url,
      peerId,
      peerCapabilities,
      protocol,
      preserveSemanticTags,
    }: { url: URL; peerId: string; peerCapabilities: Set<string>; protocol: number; preserveSemanticTags: boolean },
    uploaded: ReceivedWebRtcFile | null,
    reqBytes: number,
  ): Effect.fn.Return<TeamProtocolV2Json, RemoteWorkflowError, HostPeerTransport> {
    const sideRoute = teamSideRouteCodec(input.path);
    const decodeRequest =
      protocol >= 9
        ? decodeTeamProtocolV9WebRtcHttpRequest
        : protocol === 8
          ? decodeTeamProtocolV8WebRtcHttpRequest
          : protocol === 7
            ? decodeTeamProtocolV7WebRtcHttpRequest
            : protocol === 6
              ? decodeTeamProtocolV6WebRtcHttpRequest
              : protocol === 5
                ? decodeTeamProtocolV5WebRtcHttpRequest
                : decodeTeamProtocolV4WebRtcHttpRequest;
    const decodeWireBody = () => {
      if (sideRoute)
        return sideRoute.request(input.path, input.body, {
          channelIsolation: peerCapabilities.has(CHANNEL_ISOLATION_CAPABILITY),
          channelPicture: peerCapabilities.has(CHANNEL_PICTURE_CAPABILITY),
          channelBrowser: peerCapabilities.has(CHANNEL_BROWSER_CAPABILITY),
          channelBridge: peerCapabilities.has(CHANNEL_BRIDGE_CAPABILITY),
          sharedRooms: peerCapabilities.has(SHARED_ROOMS_CAPABILITY),
          roomThreads: peerCapabilities.has(ROOM_THREADS_CAPABILITY),
        });
      const decoded = decodeRequest(input.method, input.path, input.body, {
        preserveSemanticTags,
        agentCreateModel: peerCapabilities.has(TEAM_AGENT_CREATE_MODEL_CAPABILITY),
      });
      // The local Team API decodes the body again, and with semantic tags its frozen projection
      // reads only the wire keys: `ownerAgentId` is dropped where `ownerBotId` is kept. So the
      // decoded frame goes back to the wire key names first. The secure authentication answer and
      // the agent profile routes read `agentId` on the wire, so they keep their keys.
      const currentKeysOnWire =
        (input.method === "POST" && input.path === BROWSER_SECRET_RESPONSE_PATH) ||
        isAgentProfileRoute(input.method, input.path);
      return decoded !== null && typeof decoded === "object" && !Array.isArray(decoded) && !currentKeysOnWire
        ? toWireAgentKeysObjectForPath(input.path, decoded)
        : decoded;
    };
    // A variable, not a literal: only the V7 and V8 encoders declare `historyExtent`, `uiBlocks`,
    // `subagents`, `promptMultiSelect` and `videoGeneration`.
    const responseOptions = {
      preserveSemanticTags,
      historyExtent: peerCapabilities.has(TEAM_HISTORY_EXTENT_CAPABILITY),
      channelAttention: peerCapabilities.has(TEAM_CHANNEL_ATTENTION_CAPABILITY),
      channelIsolation: peerCapabilities.has(CHANNEL_ISOLATION_CAPABILITY),
      channelPicture: peerCapabilities.has(CHANNEL_PICTURE_CAPABILITY),
      channelBrowser: peerCapabilities.has(CHANNEL_BROWSER_CAPABILITY),
      channelBridge: peerCapabilities.has(CHANNEL_BRIDGE_CAPABILITY),
      sharedRooms: peerCapabilities.has(SHARED_ROOMS_CAPABILITY),
      roomThreads: peerCapabilities.has(ROOM_THREADS_CAPABILITY),
      channelSeenSubtasks: peerCapabilities.has(CHANNEL_SEEN_SUBTASKS_CAPABILITY),
      channelTaskWaits: peerCapabilities.has(CHANNEL_TASK_WAITS_CAPABILITY),
      mcpManyServers: peerCapabilities.has(MCP_MANY_SERVERS_CAPABILITY),
      routineResultsWhatsApp: peerCapabilities.has(ROUTINE_RESULTS_WHATSAPP_CAPABILITY),
      agentTaskUiBlocks: peerCapabilities.has(AGENT_TASK_UI_BLOCKS_CAPABILITY),
      agentTaskSubagents: peerCapabilities.has(AGENT_TASK_SUBAGENTS_CAPABILITY),
      agentTaskActivity: peerCapabilities.has(AGENT_TASK_ACTIVITY_CAPABILITY),
      uiBlocks: peerCapabilities.has(TEAM_UI_BLOCKS_CAPABILITY),
      subagents: peerCapabilities.has(TEAM_SUBAGENTS_CAPABILITY),
      promptMultiSelect: peerCapabilities.has(TEAM_PROMPT_MULTI_SELECT_CAPABILITY),
      videoGeneration: peerCapabilities.has(TEAM_VIDEO_GENERATION_CAPABILITY),
      memoryChanges: peerCapabilities.has(TEAM_MEMORY_CHANGES_CAPABILITY),
      usageTertiary: peerCapabilities.has(TEAM_USAGE_TERTIARY_CAPABILITY),
      agentPendingRuntime: peerCapabilities.has(AGENT_PENDING_RUNTIME_CAPABILITY),
    };
    const encodeJsonReply = (status: number, body: unknown) =>
      remoteDecode(() => ({
        status,
        body: withBlockExtensions(
          peerCapabilities,
          body,
          sideRoute
            ? sideRoute.response(input.path, status, body, responseOptions)
            : // A protocol 9 peer reads more capabilities than the protocol 7 and 8 encoders allow.
              // A protocol 10 peer reads the two lists of the protocol 10 answer.
              protocol >= TEAM_PROTOCOL_V10 && isCompatibilityRead(input.method, input.path, status)
              ? { ...decodeTeamProtocolSupportV10(body) }
              : peerCapabilities.has(TEAM_LONG_CAPABILITY_LISTS_CAPABILITY) &&
                  isCompatibilityRead(input.method, input.path, status)
                ? { ...decodeTeamProtocolSupportV9(body) }
                : webRtcResponseEncoder(protocol)(input.method, input.path, status, body, responseOptions),
        ),
      }));

    const dispatchLocalApi = this.#dispatchLocalApi;
    if (dispatchLocalApi) {
      const internalHeaders: Record<string, string> = {
        Authorization: `Bearer ${this.#localSessionToken}`,
        "Content-Type": uploaded?.mimeType ?? input.contentType ?? "application/json",
        "OpenBot-Protocol-Version": String(protocol),
        "OpenBot-App-Version": this.#appVersion,
        ...(this.#localSessionId ? { "X-OpenBot-WebRTC-Session": this.#localSessionId } : {}),
        ...(input.compressResponse ? { [COMPRESSED_REPLY_HEADER]: "1" } : {}),
      };
      const filteredCapabilities = new Set<string>();
      for (const capability of peerCapabilities) {
        if (isTeamCurrentCapability(capability)) filteredCapabilities.add(capability);
      }
      let internalBody: Uint8Array | string | ReturnType<typeof createReadStream> | undefined;
      let parsedJsonBody: { value: unknown; byteLength: number } | undefined;
      if (input.method !== "GET") {
        if (uploaded) {
          if (uploaded.bytes) {
            internalBody = uploaded.bytes;
            internalHeaders["Content-Length"] = String(uploaded.bytes.byteLength);
          } else {
            internalBody = createReadStream(uploaded.path);
            internalHeaders["Content-Length"] = String(uploaded.size);
          }
        } else if (input.body !== null) {
          const wireBody = yield* remoteDecode(decodeWireBody);
          if (reqBytes <= JSON_LIMIT) {
            parsedJsonBody = { value: wireBody, byteLength: reqBytes };
          } else {
            const serialized = JSON.stringify(wireBody);
            parsedJsonBody = { value: wireBody, byteLength: Buffer.byteLength(serialized ?? "", "utf8") };
          }
        }
      }
      return yield* Effect.acquireUseRelease(
        Effect.tryPromise({
          try: (signal) =>
            dispatchLocalApi({
              method: input.method,
              path: `${url.pathname}${url.search}`,
              headers: internalHeaders,
              protocol,
              capabilities: filteredCapabilities,
              ...(internalBody === undefined ? {} : { body: internalBody }),
              ...(parsedJsonBody === undefined ? {} : { parsedJsonBody }),
              signal,
            }),
          catch: (cause) => new RemoteWorkflowError({ cause }),
        }),
        (response: InternalTeamApiResponse) =>
          Effect.gen({ self: this }, function* () {
            const contentType = response.headers.get("content-type") ?? "";
            const contentDisposition = response.headers.get("content-disposition");
            const isFile = contentDisposition?.startsWith("attachment;") ?? false;
            const jsonText = response.jsonText;
            let body: unknown = null;
            if (response.status === 204) {
              body = {};
            } else if (contentType.includes("json") && !isFile) {
              const text =
                jsonText !== undefined ? jsonText : yield* remoteCall(() => readInternalTextStream(response.body));
              body = text === null ? null : yield* remoteDecode(() => JSON.parse(text));
            }
            if (!response.ok) {
              const record = isDynamicRecord(body) ? body : null;
              return yield* new RemoteWorkflowError({
                cause: new GatewayError(
                  response.status,
                  isString(record?.code) ? record.code : "team_api_error",
                  isString(record?.error) ? record.error : `The host returned ${response.status}.`,
                ),
              });
            }
            if (response.status !== 204 && (isFile || !contentType.includes("json"))) {
              const name = contentDispositionFileName(contentDisposition ?? null, "remote-file");
              const { transferId, size } = yield* this.#files.sendStream(peerId, {
                name,
                mimeType: contentType || "application/octet-stream",
                body: response.body ?? [],
              });
              return {
                status: response.status,
                body: null,
                file: { transferId, name, mimeType: contentType || "application/octet-stream", size },
              };
            }
            return yield* encodeJsonReply(response.status, body);
          }),
        (response) => Effect.sync(() => response.cancel()),
      );
    }

    const requestBody =
      input.method === "GET"
        ? undefined
        : uploaded
          ? uploaded.bytes
            ? new Blob([
                uploaded.bytes.buffer instanceof ArrayBuffer
                  ? Buffer.from(uploaded.bytes.buffer, uploaded.bytes.byteOffset, uploaded.bytes.byteLength)
                  : Buffer.from(uploaded.bytes),
              ])
            : yield* remoteCall(() => openAsBlob(uploaded.path))
          : input.body === null
            ? undefined
            : yield* remoteDecode(() => JSON.stringify(decodeWireBody()));
    // This request's own list. The connection's list changes with each frame: a connection check sent
    // at the same time carries the bootstrap list, which would refuse this request.
    const forwarded =
      protocol >= TEAM_PROTOCOL_V10
        ? encodeTeamCapabilitiesV10([...peerCapabilities])
        : { capabilities: [...peerCapabilities], absent: [] };
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.#localSessionToken}`,
      "Content-Type": uploaded?.mimeType ?? input.contentType ?? "application/json",
      "OpenBot-Protocol-Version": String(protocol),
      "OpenBot-App-Version": this.#appVersion,
      "OpenBot-Capabilities": forwarded.capabilities.join(","),
      ...(forwarded.absent.length ? { [TEAM_ABSENT_CAPABILITIES_HEADER]: forwarded.absent.join(",") } : {}),
      ...(this.#localSessionId ? { "X-OpenBot-WebRTC-Session": this.#localSessionId } : {}),
      ...(input.compressResponse ? { [COMPRESSED_REPLY_HEADER]: "1" } : {}),
    };
    return yield* Effect.acquireUseRelease(
      HostPeerTransport.use((transport) =>
        transport.fetch(url, {
          method: input.method,
          headers,
          ...(requestBody === undefined ? {} : { body: requestBody }),
        }),
      ),
      (response) =>
        Effect.gen({ self: this }, function* () {
          const contentType = response.headers.get("content-type") ?? "";
          const isFile = response.headers.get("content-disposition")?.startsWith("attachment;") ?? false;
          const body =
            response.status === 204
              ? {}
              : contentType.includes("json") && !isFile
                ? yield* remoteCall(() => response.json())
                : null;
          if (!response.ok) {
            const record = isDynamicRecord(body) ? body : null;
            return yield* new RemoteWorkflowError({
              cause: new GatewayError(
                response.status,
                isString(record?.code) ? record.code : "team_api_error",
                isString(record?.error) ? record.error : `The host returned ${response.status}.`,
              ),
            });
          }
          if (response.status !== 204 && (isFile || !contentType.includes("json"))) {
            const name = contentDispositionFileName(response.headers.get("content-disposition"), "remote-file");
            // The body goes to disk in chunks and not to one buffer, so a 100 MB download does not stay in
            // main for the minutes that the data channel needs to send it.
            const { transferId, size } = yield* this.#files.sendStream(peerId, {
              name,
              mimeType: contentType || "application/octet-stream",
              body: response.body ?? [],
            });
            return {
              status: response.status,
              body: null,
              file: { transferId, name, mimeType: contentType || "application/octet-stream", size },
            };
          }
          return yield* encodeJsonReply(response.status, body);
        }),
      (response) =>
        remoteCall(() => (response.body ? response.body.cancel() : Promise.resolve())).pipe(
          Effect.catch(() => Effect.void),
        ),
    );
  });

  #connectLocalEvents(token: string): void {
    if (!this.#localApiPort) return;
    this.#eventsSocket?.close();
    const socket = new webSockets.WebSocket(`ws://127.0.0.1:${this.#localApiPort}${TEAM_API_ROUTES.events}`, [
      "openbot-team-v1",
      `openbot-token.${token}`,
    ]);
    this.#eventsSocket = socket;
    socket.once("open", () => {
      this.#eventsReconnectAttempts = 0;
      this.#sendAgentEventScope();
    });
    socket.on("message", (data, binary) => {
      if (binary || !this.#peerId) return;
      let frame: string;
      try {
        // `channels-changed` is outside the frozen v1 vocabulary, so the base event adapter
        // rejects it and the catch below would drop it without a trace: a remote client would
        // stop seeing incoming messages and task updates until its next refresh. The optional
        // protocol validates and envelopes its own event, exactly as the request path does. The
        // `host-update-v1`, `skills-events-v1`, and `quiet-turn-v1` events take the same path.
        const event = JSON.parse(data.toString());
        const channel = optionalTeamEvent(event, {
          agentTaskUiBlocks: this.#peerCapabilities.has(AGENT_TASK_UI_BLOCKS_CAPABILITY),
          agentTaskSubagents: this.#peerCapabilities.has(AGENT_TASK_SUBAGENTS_CAPABILITY),
          agentTaskActivity: this.#peerCapabilities.has(AGENT_TASK_ACTIVITY_CAPABILITY),
        });
        frame = encodeTeamProtocolV2Frame(
          channel
            ? decodeTeamProtocolV2EventFrame({
                version: 2,
                type: "event",
                sequence: this.#nextEventSequence,
                payload: channel,
              })
            : (this.#peerCapabilities.has(TEAM_OPEN_PROVIDERS_CAPABILITY)
                ? createTeamProtocolV8Event
                : this.#peerCapabilities.has(TEAM_PI_MUSE_CAPABILITY)
                  ? createTeamProtocolV7Event
                  : this.#peerCapabilities.has(TEAM_CURSOR_CLINE_CAPABILITY)
                    ? createTeamProtocolV6Event
                    : this.#peerCapabilities.has(TEAM_LOCAL_PROVIDERS_CAPABILITY)
                      ? createTeamProtocolV5Event
                      : this.#peerCapabilities.has("opencode")
                        ? createTeamProtocolV4Event
                        : createTeamProtocolV2Event)(this.#nextEventSequence, event, {
                preserveSemanticTags: supportsTeamSemanticTags(this.#peerCapabilities),
                preserveBrowserSecrets: this.#peerCapabilities.has("browser-secret-handoff"),
                // Only the V8 event reads them.
                browserSignIn: this.#peerCapabilities.has(BROWSER_SIGN_IN_CAPABILITY),
                browserVaultSkip: this.#peerCapabilities.has(BROWSER_VAULT_SKIP_CAPABILITY),
                contextUsage: this.#peerCapabilities.has(TEAM_CONTEXT_USAGE_CAPABILITY),
                backgroundWork: this.#peerCapabilities.has(AGENT_BACKGROUND_WORK_CAPABILITY),
                usageTertiary: this.#peerCapabilities.has(TEAM_USAGE_TERTIARY_CAPABILITY),
                agentPendingRuntime: this.#peerCapabilities.has(AGENT_PENDING_RUNTIME_CAPABILITY),
                // Only the V7 and V8 events read them.
                uiBlocks: this.#peerCapabilities.has(TEAM_UI_BLOCKS_CAPABILITY),
                subagents: this.#peerCapabilities.has(TEAM_SUBAGENTS_CAPABILITY),
                promptMultiSelect: this.#peerCapabilities.has(TEAM_PROMPT_MULTI_SELECT_CAPABILITY),
                videoGeneration: this.#peerCapabilities.has(TEAM_VIDEO_GENERATION_CAPABILITY),
                memoryChanges: this.#peerCapabilities.has(TEAM_MEMORY_CHANGES_CAPABILITY),
              }),
        );
        if (this.#peerCapabilities.has(TEAM_UI_BLOCK_AUTO_ANSWER_CAPABILITY))
          frame = withUiBlockAutoAnswers(frame, event);
        if (this.#peerCapabilities.has(TEAM_UI_BLOCK_VAULT_CAPABILITY)) frame = withUiBlockVaultRequests(frame, event);
        if (this.#peerCapabilities.has(SKILL_LEARNING_CAPABILITY)) frame = withSkillSuggestionNames(frame, event);
        if (this.#peerCapabilities.has(CONVERSATION_DELTA_TYPE_CAPABILITY)) frame = withDeltaItemType(frame, event);
      } catch {
        return;
      }
      const sequence = this.#nextEventSequence++;
      // If this removes events that the sender did not send, the sender resets the client.
      if (
        this.#events.size >= MAXIMUM_BUFFERED_EVENTS ||
        this.#eventCharacters + frame.length > MAXIMUM_BUFFERED_EVENT_CHARACTERS
      ) {
        this.#events.clear();
        this.#eventCharacters = 0;
      }
      this.#events.set(sequence, frame);
      this.#eventCharacters += frame.length;
      const sessionId = this.#localSessionId;
      if (sessionId && this.#eventSender !== sessionId) {
        this.#eventSender = sessionId;
        this.#dispatch(this.#sendEvents(sessionId));
      }
    });
    socket.once("error", () => socket.close());
    socket.once("close", () => {
      if (this.#eventsSocket !== socket) return;
      this.#eventsSocket = null;
      this.#scheduleLocalEventsReconnect();
    });
  }

  #sendAgentEventScope(): void {
    if (this.#eventsSocket?.readyState !== webSockets.WebSocket.OPEN) return;
    this.#eventsSocket.send(
      encodeTeamProtocolV1ClientEvent({
        type: "agent-event-scope",
        includeConversations: true,
        capabilities: TEAM_CURRENT_CAPABILITIES.filter((capability) => this.#peerCapabilities.has(capability)),
      }),
    );
  }

  #scheduleLocalEventsReconnect(): void {
    if (this.#eventsReconnectTimer || !this.#localSessionToken || !this.#localSessionId || !this.#peerId) return;
    const delay = Math.min(10_000, 250 * 2 ** this.#eventsReconnectAttempts++);
    this.#eventsReconnectTimer = setTimeout(() => {
      this.#eventsReconnectTimer = null;
      const token = this.#localSessionToken;
      if (token) this.#connectLocalEvents(token);
    }, delay);
  }

  readonly #handleEventControl = Effect.fn("TeamHostPeer.handleEventControl")(function* (
    this: TeamWebRtcHostPeer,
    data: string,
  ): Effect.fn.Return<void, RemoteWorkflowError, HostPeerTransport> {
    if (this.#sessionReady) yield* Deferred.await(this.#sessionReady);
    if (this.#sessionPreparation) yield* Deferred.await(this.#sessionPreparation);
    const frame = yield* remoteDecode(() => decodeTeamProtocolV2EventFrame(data));
    if (!this.#eventsSocket && this.#localSessionToken) this.#connectLocalEvents(this.#localSessionToken);
    if (frame.type === "event-control") {
      if (this.#eventsSocket?.readyState === webSockets.WebSocket.OPEN) {
        this.#eventsSocket.send(encodeTeamProtocolV1ClientEvent(frame.control));
      }
      return;
    }
    if (frame.type !== "event-ack")
      return yield* new RemoteWorkflowError({ cause: new Error("The event frame is not client control data.") });
    // Do not send `event-reset` here. The client can acknowledge an old event after the stream
    // already reset it, and a second reset would move it back before the newer events it has.
    // The sender already removed each event that it read, so the acknowledgement frees nothing.
  });

  readonly #sendEvents = Effect.fn("TeamHostPeer.sendEvents")(function* (
    this: TeamWebRtcHostPeer,
    sessionId: string,
  ): Effect.fn.Return<void, never, HostPeerTransport> {
    const send = (peerId: string, data: string) =>
      Effect.exit(HostPeerTransport.use((transport) => transport.send(peerId, "events", data))).pipe(
        Effect.map(Exit.isSuccess),
      );
    while (this.#localSessionId === sessionId && this.#peerId) {
      const peerId = this.#peerId;
      const sequence = this.#eventsSentThrough + 1;
      if (sequence >= this.#nextEventSequence) break;
      this.#eventsSentThrough = sequence;
      const frame = this.#events.get(sequence);
      // No path sends an event again, so the buffer keeps only the events that are not sent yet.
      this.#events.delete(sequence);
      if (frame !== undefined) this.#eventCharacters -= frame.length;
      // The buffer limit removed this event before it was sent.
      if (frame === undefined) {
        this.#eventResetPending = true;
        continue;
      }
      if (this.#eventResetPending) {
        // The client loads its state again after the reset, so only the newest event must follow it.
        if (sequence + 1 < this.#nextEventSequence) continue;
        const reset = encodeTeamProtocolV2Frame({ version: 2, type: "event-reset", nextSequence: sequence });
        if (!(yield* send(peerId, reset))) continue;
        if (this.#localSessionId !== sessionId) break;
        this.#eventResetPending = false;
      }
      // A client disconnects on a sequence gap, so a failed event must be followed by a reset.
      const sent = yield* send(peerId, frame);
      if (this.#localSessionId !== sessionId) break;
      if (!sent) this.#eventResetPending = true;
    }
    if (this.#eventSender === sessionId) this.#eventSender = null;
  });

  readonly #failProtocol = Effect.fn("TeamHostPeer.failProtocol")(function* (
    this: TeamWebRtcHostPeer,
    peerId: string,
    step?: DevicePeerAuthStep,
  ) {
    if (peerId !== this.#peerId) return;
    if (step || this.#localSessionToken === null) noteDevicePeerAuthFailed(peerId, step ?? "unexpected-frame");
    this.#setPeerAuthenticated(peerId, false);
    yield* this.#closeLocalSession();
    yield* this.#bridge.disconnectPeer(peerId).pipe(Effect.catch(() => Effect.void));
  });

  readonly #handleDesktopSignal = Effect.fn("TeamHostPeer.handleDesktopSignal")(function* (
    this: TeamWebRtcHostPeer,
    data: string | ArrayBuffer,
  ): Effect.fn.Return<void, RemoteWorkflowError, HostPeerTransport> {
    if (this.#sessionReady) yield* Deferred.await(this.#sessionReady);
    if (this.#sessionPreparation) yield* Deferred.await(this.#sessionPreparation);
    const peerId = this.#peerId;
    if (!peerId || !this.#localApiPort || !this.#localSessionId) return;
    if (!isString(data)) {
      const frame = yield* remoteDecode(() => decodeRemoteDesktopSignalBinary(data));
      const socket = this.#desktopSockets.get(frame.streamId);
      if (socket?.readyState !== webSockets.WebSocket.OPEN) return;
      socket.send(frame.bytes, { binary: true });
      return;
    }
    const control = yield* remoteDecode(() => decodeRemoteDesktopSignalControl(data));
    if (control.type === "open") {
      yield* this.#openDesktopSocket(peerId, control.streamId, control.path);
      return;
    }
    const socket = this.#desktopSockets.get(control.streamId);
    if (!socket) return;
    if (control.type === "text" && socket.readyState === webSockets.WebSocket.OPEN) {
      socket.send(control.data);
    } else if (control.type === "close") {
      socket.close(sendableCloseCode(control.code), control.reason);
    }
  });

  /**
   * The tunnel carries more than one stream at a time: a member can watch a browser tab while a
   * Moonlight session runs. Each stream keeps its own socket, and only the paths named here are
   * reachable -- the tunnel opens sockets on the host's own port, so its allowlist is the boundary.
   */
  readonly #openDesktopSocket = Effect.fn("TeamHostPeer.openDesktopSocket")(function* (
    this: TeamWebRtcHostPeer,
    peerId: string,
    streamId: string,
    path: string,
  ) {
    const url = yield* remoteDecode(() => new URL(path, `ws://127.0.0.1:${this.#localApiPort}`));
    const allowed =
      url.origin === `ws://127.0.0.1:${this.#localApiPort}` &&
      (/^\/v1\/remote-screen\/sessions\/[A-Za-z0-9-]+\/stream$/u.test(url.pathname) ||
        browserViewStreamSessionId(url.pathname) !== null ||
        deviceViewStreamSessionId(url.pathname) !== null);
    if (!allowed || this.#desktopSockets.size >= MAXIMUM_DESKTOP_STREAMS) {
      yield* HostPeerTransport.use((transport) =>
        transport.send(
          peerId,
          "desktop",
          encodeRemoteDesktopSignalControl({
            type: "error",
            streamId,
            message: allowed ? sourceText("error.remote.tooManyStreams") : "The remote desktop signal path is invalid.",
          }),
        ),
      ).pipe(Effect.catch(() => Effect.void));
      return;
    }
    this.#closeDesktopSocket(streamId);
    const sessionId = this.#localSessionId ?? "";
    const socket = yield* remoteDecode(
      () => new webSockets.WebSocket(url, { headers: { "X-OpenBot-WebRTC-Session": sessionId } }),
    );
    this.#desktopSockets.set(streamId, socket);
    socket.once("open", () => {
      this.#sendRecoverable(peerId, "desktop", encodeRemoteDesktopSignalControl({ type: "opened", streamId }));
    });
    socket.on("message", (message, binary) => {
      if (this.#desktopSockets.get(streamId) !== socket) return;
      if (binary) {
        this.#sendRecoverable(peerId, "desktop", encodeRemoteDesktopSignalBinary(streamId, rawDataBytes(message)));
      } else {
        this.#sendRecoverable(
          peerId,
          "desktop",
          encodeRemoteDesktopSignalControl({ type: "text", streamId, data: message.toString() }),
        );
      }
    });
    socket.once("close", (code, reason) => {
      if (this.#desktopSockets.get(streamId) !== socket) return;
      this.#desktopSockets.delete(streamId);
      this.#sendRecoverable(
        peerId,
        "desktop",
        encodeRemoteDesktopSignalControl({ type: "close", streamId, code, reason: reason.toString() }),
      );
    });
    socket.once("error", () => {
      this.#sendRecoverable(
        peerId,
        "desktop",
        encodeRemoteDesktopSignalControl({
          type: "error",
          streamId,
          message: sourceText("error.remote.streamSocketFailed"),
        }),
      );
    });
  });

  readonly #closeLocalSession = Effect.fn("TeamHostPeer.closeLocalSession")(function* (
    this: TeamWebRtcHostPeer,
    endLogicalSession = true,
  ) {
    const closingSessionId = this.#localSessionId;
    if (closingSessionId) this.#directLeases?.drop(closingSessionId);
    if (this.#peerId) this.#setPeerAuthenticated(this.#peerId, false);
    if (this.#sessionExpirationTimer) clearTimeout(this.#sessionExpirationTimer);
    this.#sessionExpirationTimer = null;
    this.#closeDesktopSockets();
    if (this.#eventsReconnectTimer) clearTimeout(this.#eventsReconnectTimer);
    this.#eventsReconnectTimer = null;
    this.#eventsReconnectAttempts = 0;
    this.#eventsSocket?.close();
    this.#eventsSocket = null;
    if (this.#localSessionId) {
      this.#store.closeRemoteSession(this.#localSessionId);
    }
    this.#localSessionId = null;
    this.#localSessionToken = null;
    this.#sessionMembershipId = null;
    this.#sessionBinding = null;
    this.#sessionPreparation = null;
    this.#sessionReady = null;
    this.#capabilityLists.clear();
    this.#sentPages.clear();
    this.#authenticationCompletion = null;
    if (endLogicalSession && closingSessionId) {
      // Invalidate local access immediately. Remote logout must not delay the next handshake.
      const closing = yield* Effect.forkIn(
        this.#closeSession(closingSessionId).pipe(Effect.catch(() => Effect.void)),
        this.#runtime.scope,
        { startImmediately: false },
      );
      this.#closingSessions.add(closing);
      closing.addObserver(() => this.#closingSessions.delete(closing));
    }
  });

  // Events use #sendEvents, which keeps their sequence order.
  #sendRecoverable(peerId: string, channel: "desktop", data: string | ArrayBuffer): void {
    if (peerId !== this.#peerId) return;
    this.#dispatch(
      HostPeerTransport.use((transport) => transport.send(peerId, channel, data)).pipe(Effect.catch(() => Effect.void)),
    );
  }

  #closeDesktopSocket(streamId: string): void {
    const socket = this.#desktopSockets.get(streamId);
    this.#desktopSockets.delete(streamId);
    socket?.close(1000, "Remote desktop signal stopped");
  }

  #closeDesktopSockets(): void {
    for (const streamId of [...this.#desktopSockets.keys()]) this.#closeDesktopSocket(streamId);
  }
}

interface HttpRequestPayload {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  body: TeamProtocolV2Json;
  bodyTransferId?: string;
  contentType?: string;
  capabilities?: string[];
  /** compact-rpc-v1 */
  capabilitiesKey?: string;
  /** compact-rpc-v1 */
  compressResponse?: boolean;
  /** conversation-page-reuse-v1 */
  pageTag?: string;
  /** conversation-page-delta-v1 */
  pageDelta?: boolean;
  /** The baseline capabilities that a protocol 10 peer does not serve. Released hosts ignore it. */
  absent?: string[];
}

/**
 * The protocol of a WebRTC request, from the markers in its capability list. Protocol 9 is the
 * protocol 8 wire. Its marker is in the bootstrap list too, so the first compatibility read of a
 * protocol 9 peer gets the full capability list. Protocol 10 is the protocol 9 wire with the two
 * capability lists. A list with no marker gives `null`: each release since v0.7.0 sends one.
 */
function webRtcPeerProtocol(capabilities: ReadonlySet<string>): number | null {
  if (capabilities.has(TEAM_CAPABILITY_BASELINE_CAPABILITY)) return TEAM_PROTOCOL_V10;
  if (capabilities.has(TEAM_LONG_CAPABILITY_LISTS_CAPABILITY)) return 9;
  if (capabilities.has(TEAM_OPEN_PROVIDERS_CAPABILITY)) return 8;
  if (capabilities.has(TEAM_PI_MUSE_CAPABILITY)) return 7;
  if (capabilities.has(TEAM_CURSOR_CLINE_CAPABILITY)) return 6;
  if (capabilities.has(TEAM_LOCAL_PROVIDERS_CAPABILITY)) return 5;
  return capabilities.has("opencode") ? 4 : null;
}

/**
 * The response encoder of a peer protocol from `webRtcPeerProtocol`. Protocols 9 and 10 use the
 * protocol 8 encoder; each other protocol uses its own. A request of protocols 1-3 gets 426 before this.
 */
function webRtcResponseEncoder(protocol: number) {
  if (protocol >= 8) return encodeTeamProtocolV8WebRtcHttpResponse;
  if (protocol === 7) return encodeTeamProtocolV7WebRtcHttpResponse;
  if (protocol === 6) return encodeTeamProtocolV6WebRtcHttpResponse;
  if (protocol === 5) return encodeTeamProtocolV5WebRtcHttpResponse;
  return encodeTeamProtocolV4WebRtcHttpResponse;
}

function isCompatibilityRead(method: string, path: string, status: number): boolean {
  return method === "GET" && path === TEAM_API_ROUTES.compatibility && status === 200;
}

function isHttpRequest(value: TeamProtocolV2Json): value is TeamProtocolV2Json & HttpRequestPayload {
  if (!isDynamicRecord(value)) return false;
  const method = value.method;
  return (
    (method === "GET" || method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE") &&
    isString(value.path) &&
    value.path.length <= 2_048 &&
    Object.hasOwn(value, "body") &&
    (value.capabilities === undefined ||
      (Array.isArray(value.capabilities) &&
        value.capabilities.length <=
          TEAM_PROTOCOL_CAPABILITY_LIMITS[
            value.capabilities.includes(TEAM_CAPABILITY_BASELINE_CAPABILITY)
              ? TEAM_PROTOCOL_V10
              : value.capabilities.includes(TEAM_LONG_CAPABILITY_LISTS_CAPABILITY)
                ? 9
                : value.capabilities.includes(TEAM_PI_MUSE_CAPABILITY) ||
                    value.capabilities.includes(TEAM_OPEN_PROVIDERS_CAPABILITY)
                  ? 7
                  : 1
          ] &&
        value.capabilities.every(isString))) &&
    (value.capabilitiesKey === undefined || isCompactRpcKey(value.capabilitiesKey)) &&
    (value.pageTag === undefined || value.pageTag === "" || isPageTag(value.pageTag)) &&
    (value.pageDelta === undefined || typeof value.pageDelta === "boolean") &&
    (value.compressResponse === undefined || typeof value.compressResponse === "boolean") &&
    (value.absent === undefined ||
      (Array.isArray(value.absent) &&
        value.absent.length <= TEAM_PROTOCOL_V10_ABSENT_LIMIT &&
        value.absent.every(isString))) &&
    (value.bodyTransferId === undefined || isString(value.bodyTransferId)) &&
    (value.contentType === undefined || isString(value.contentType))
  );
}

// Always authorize and project for the requesting member first. Revision alone cannot distinguish
// a thread switch, a deletion, or a change in the fields that this client is allowed to see.
async function rpcBody(
  answer: TeamProtocolV2Json,
  request: HttpRequestPayload,
  sentPages: SentConversationPages,
): Promise<TeamProtocolV2Json> {
  if (
    request.pageTag !== undefined &&
    isLatestAgentPage(request.method, request.path) &&
    answer &&
    typeof answer === "object" &&
    !Array.isArray(answer) &&
    answer.status === 200 &&
    answer.body &&
    typeof answer.body === "object" &&
    !Array.isArray(answer.body) &&
    Array.isArray(answer.body.messages)
  ) {
    const { readState, ...page } = answer.body;
    const text = JSON.stringify(page);
    if (text.length >= COMPACT_RPC_MIN_COMPRESSED_BYTES) {
      const pageTag = pageTagOf(text);
      if (request.pageTag === pageTag)
        return { status: 200, samePage: pageTag, body: readState === undefined ? {} : { readState } };
      const next = sentPage(page);
      const base = request.pageDelta && request.pageTag ? sentPages.get(request.pageTag) : undefined;
      const changes = base ? pageChanges(answer.body, next, base) : null;
      sentPages.remember(pageTag, next);
      const result = changes ? { status: 200, body: changes } : answer;
      const sent = request.compressResponse ? await compressedRpcResult(result) : result;
      if (sent && typeof sent === "object" && !Array.isArray(sent))
        return { ...sent, pageTag, ...(changes ? { basePage: request.pageTag } : {}) };
    }
  }
  return request.compressResponse ? compressedRpcResult(answer) : answer;
}

/**
 * compact-rpc-v1: a JSON body of `COMPACT_RPC_MIN_COMPRESSED_BYTES` or more goes as raw DEFLATE in
 * base64url. A fresh data channel sends little in its first round trips, so the first reads of a far
 * client wait for every byte. A file result stays as it is.
 */
async function compressedRpcResult(result: TeamProtocolV2Json): Promise<TeamProtocolV2Json> {
  if (!isDynamicRecord(result) || Object.keys(result).length !== 2 || !Object.hasOwn(result, "body")) return result;
  const status = result.status;
  if (typeof status !== "number") return result;
  const text = JSON.stringify(result.body);
  // A body above the JSON frame limit keeps its `response_too_large` answer, for that request only.
  if (
    text === undefined ||
    text.length < COMPACT_RPC_MIN_COMPRESSED_BYTES ||
    Buffer.byteLength(text) > TEAM_PROTOCOL_V2_MAX_JSON_FRAME_BYTES
  )
    return result;
  try {
    const buffer = await new Promise<Buffer>((resolve, reject) => {
      deflateRaw(Buffer.from(text), { level: 3 }, (error, output) => {
        if (error) reject(error);
        else resolve(output);
      });
    });
    return { status, body: null, deflated: buffer.toString("base64url") };
  } catch {
    return result;
  }
}

function withRpcTimingHeaders(result: TeamProtocolV2Json, handlerMs: number): TeamProtocolV2Json {
  if (typeof result !== "object" || result === null || Array.isArray(result)) return result;
  return {
    ...result,
    headers: buildTimingResponseHeaders(handlerMs),
  };
}

function encodeRpcResponse(response: TeamProtocolV2RpcFrame): string {
  try {
    return encodeTeamProtocolV2TrustedFrame(response);
  } catch {
    return encodeTeamProtocolV2TrustedFrame({
      version: 2,
      type: "response",
      requestId: response.requestId,
      error: {
        code: "response_too_large",
        message: sourceText("error.remote.responseTooLarge"),
        retryable: false,
        status: 413,
      },
    });
  }
}

function isAuthFrameType(type: unknown): boolean {
  return type === "auth-init" || type === "auth-ready" || type === "auth-complete" || type === "auth-confirmed";
}

function authenticationFrame(data: DynamicRecord): TeamProtocolV2AuthFrame | null {
  try {
    return decodeTeamProtocolV2AuthFrame(data);
  } catch {
    return null;
  }
}

async function readInternalTextStream(body: AsyncIterable<Uint8Array> | null): Promise<string | null> {
  if (!body) return null;
  const chunks: Buffer[] = [];
  for await (const chunk of body) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

class GatewayError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * A response body with the automatic answer of each block, for a peer with `ui-block-auto-answer-v1`,
 * its Vault request, for a peer with `ui-block-vault-v1`, and the skill name of each skill question,
 * for a peer with `skill-learning-v1`.
 */
function withBlockExtensions(
  capabilities: ReadonlySet<string>,
  source: unknown,
  encoded: TeamProtocolV2Json,
): TeamProtocolV2Json {
  if (capabilities.has(TEAM_UI_BLOCK_AUTO_ANSWER_CAPABILITY)) addUiBlockAutoAnswers(encoded, source);
  if (capabilities.has(TEAM_UI_BLOCK_VAULT_CAPABILITY)) addUiBlockVaultRequests(encoded, source);
  if (capabilities.has(SKILL_LEARNING_CAPABILITY)) addSkillSuggestionNames(encoded, source);
  return encoded;
}
