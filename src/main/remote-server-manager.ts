import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { open } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { isValidAvatarImage } from "@pokebots/contracts/avatar-images";
import { type InviteLinkOptions, type InviteLinkPayload, parseInviteUrl } from "@pokebots/contracts/invite-links";
import type {
  AgentEvent,
  AgentImportPreview,
  AttachmentDownloadProgress,
  AttachmentImportProgress,
  AvatarImageInput,
  ClientAgentSummary,
  ConversationPage,
  ConversationPageAnchor,
  ConversationReadState,
  ConversationSearchPage,
  ConversationWithReadState,
  DirectConversationPage,
  DirectConversationPageAnchor,
  DirectConversationReadState,
  DirectConversationSnapshot,
  DirectMessage,
  DirectMessageRealtimeEvent,
  DirectThreadSummary,
  DirectTypingInput,
  DirectTypingRealtimeEvent,
  DraftAttachment,
  DuplicateAgentResult,
  ExportInstanceInput,
  HostedServerIssue,
  HostedServerStartStep,
  InstanceTransferPreview,
  InvitePreview,
  InviteSummary,
  JoinServerInput,
  LoginServerInput,
  MarkConversationReadInput,
  MarkDirectReadInput,
  RemoteDesktopSession,
  SendDirectMessageInput,
  ServerNotificationLevel,
  ServerSummary,
  SetAgentChatColorInput,
  SetAgentColorInput,
  SetAgentNotificationLevelInput,
  SetTeamTypingInput,
  TeamInviteSummary,
  TeamMemberSummary,
  TeamPresenceSnapshot,
  TeamRealtimeEvent,
  TeamRole,
  UpdateTeamMemberInput,
} from "@pokebots/contracts/ipc";
import {
  type AgentNotificationLevelsSnapshot,
  type AgentStatus,
  type BrowserComputerSharing,
  type Channel,
  decodeBrowserProxyComputer,
  decodeChannel,
  decodeHostUpdateStatus,
  decodeRemoteAgentImportPreview,
  decodeRemoteInstanceTransferPreview,
  EMPTY_AGENT_NOTIFICATION_LEVELS,
  LOCAL_SERVER_ID,
  REMOTE_DESKTOP_SETUP_CAPABILITY,
  type RemoteComputerServer,
  type RemoteDesktopTestInput,
  type SessionRunnerServer,
  type SidebarLayoutSnapshot,
  withModelSources,
} from "@pokebots/contracts/ipc";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import { AGENT_COLORS_CAPABILITY, AGENT_COLORS_ROUTES } from "@pokebots/contracts/team-protocol/agent-colors-v1";
import { AGENT_IMPORT_ROUTES } from "@pokebots/contracts/team-protocol/agent-import-v1";
import {
  AGENT_IMPORT_V2_CHUNK_BYTES,
  AGENT_IMPORT_V2_ROUTES,
  agentImportV2ChunkPath,
} from "@pokebots/contracts/team-protocol/agent-import-v2";
import {
  AGENT_NOTIFICATION_LEVELS_CAPABILITY,
  AGENT_NOTIFICATION_LEVELS_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-notification-levels-v1";
import { AGENT_TASKS_ROUTES } from "@pokebots/contracts/team-protocol/agent-tasks-v1";
import {
  AGENT_THREAD_PAGES_CAPABILITY,
  AGENT_THREAD_PAGES_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-thread-pages-v1";
import { AGENT_USAGE_LIMIT_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-usage-limit-v1";
import {
  ATTACHMENT_POSTER_CAPABILITY,
  type AttachmentPoster,
  decodeAttachmentPoster,
} from "@pokebots/contracts/team-protocol/attachment-poster-v1";
import { ATTACHMENT_PREVIEW_CAPABILITY } from "@pokebots/contracts/team-protocol/attachment-preview-v1";
import {
  ATTACHMENT_RANGES_CAPABILITY,
  decodeAttachmentRangeName,
} from "@pokebots/contracts/team-protocol/attachment-ranges-v1";
import { BROWSER_EGRESS_CAPABILITY } from "@pokebots/contracts/team-protocol/browser-egress-v1";
import { BROWSER_PROXIES_ROUTES } from "@pokebots/contracts/team-protocol/browser-proxies-v1";
import { decodeBrowserViewSessionResponse } from "@pokebots/contracts/team-protocol/browser-view-v1";
import {
  CHANNEL_PICTURE_CAPABILITY,
  CHANNEL_PICTURE_ROUTES,
} from "@pokebots/contracts/team-protocol/channel-picture-v1";
import { CHAT_COLORS_CAPABILITY, CHAT_COLORS_ROUTES } from "@pokebots/contracts/team-protocol/chat-colors-v1";
import {
  COMPUTER_ACTIVITY_CAPABILITY,
  COMPUTER_ACTIVITY_ROUTES,
} from "@pokebots/contracts/team-protocol/computer-activity-v1";
import {
  CONVERSATION_PREVIEW_CAPABILITY,
  conversationPreviewPath,
} from "@pokebots/contracts/team-protocol/conversation-preview-v1";
import { TEAM_MEMBER_LEAVE_CAPABILITY, type TeamCurrentCapability } from "@pokebots/contracts/team-protocol/current";
import { DEVICE_VIEW_ROUTES, decodeDeviceViewSession } from "@pokebots/contracts/team-protocol/device-view-v1";
import { FOCUS_USE_CAPABILITY, FOCUS_USE_ROUTES } from "@pokebots/contracts/team-protocol/focus-use-v1";
import type { HostAppearanceEvent, ServerAppearance } from "@pokebots/contracts/team-protocol/host-appearance-v1";
import {
  HOST_MEMBER_UPDATE_CAPABILITY,
  HOST_MEMBER_UPDATE_ROUTES,
} from "@pokebots/contracts/team-protocol/host-member-update-v1";
import type { HostRestartEvent } from "@pokebots/contracts/team-protocol/host-update-v1";
import { HOST_UPDATE_CAPABILITY, HOST_UPDATE_ROUTES } from "@pokebots/contracts/team-protocol/host-update-v1";
import { INSTANCE_TRANSFER_CHUNKS_ROUTES } from "@pokebots/contracts/team-protocol/instance-transfer-chunks-v1";
import { INSTANCE_TRANSFER_ROUTES } from "@pokebots/contracts/team-protocol/instance-transfer-v1";
import type { LiveVoiceEvent } from "@pokebots/contracts/team-protocol/live-voice-v1";
import type { MachineAlertEvent } from "@pokebots/contracts/team-protocol/machine-resources-v1";
import { PROVIDER_MODEL_SOURCE_CAPABILITY } from "@pokebots/contracts/team-protocol/provider-model-source-v1";
import { REMOTE_COMPUTER_TERMINAL_CAPABILITY } from "@pokebots/contracts/team-protocol/remote-computer-terminal-v1";
import {
  REMOTE_COMPUTER_USE_CAPABILITY,
  type RemoteComputerCallEvent,
} from "@pokebots/contracts/team-protocol/remote-computer-use-v1";
import { SESSION_RUNNER_PAUSE_CAPABILITY } from "@pokebots/contracts/team-protocol/session-runner-pause-v1";
import {
  SESSION_RUNNER_CAPABILITY,
  type SessionRunnerCallEvent,
} from "@pokebots/contracts/team-protocol/session-runner-v1";
import { SESSION_RUNNER_V2_CAPABILITY } from "@pokebots/contracts/team-protocol/session-runner-v2";
import { teamSideRouteCodec } from "@pokebots/contracts/team-protocol/side-routes";
import {
  decodeThreadMessageSearchResponse,
  THREAD_MESSAGE_SEARCH_CAPABILITY,
  THREAD_MESSAGE_SEARCH_PAGE_LIMIT,
  THREAD_MESSAGE_SEARCH_ROUTES,
  type ThreadMessageSearchRequest,
} from "@pokebots/contracts/team-protocol/thread-message-search-v1";
import { decodeTeamProtocolV1CurrentHttpResponse } from "@pokebots/contracts/team-protocol/v1-adapter";
import {
  WORKSPACE_BOOTSTRAP_CAPABILITY,
  WORKSPACE_BOOTSTRAP_ROUTES,
  type WorkspaceBootstrap,
} from "@pokebots/contracts/team-protocol/workspace-bootstrap-v1";
import { sourceText } from "@pokebots/i18n/source";
import { previewBytes } from "@pokebots/team-client/conversation-preview";
import { createFocusUsePing } from "@pokebots/team-client/focus-use";
import { followHostKeyHandovers } from "@pokebots/team-client/host-key-handover";
import {
  HOSTED_HOST_READY_LIMIT_MS,
  HOSTED_START_FAILED_READS,
  HOSTED_START_POLL_MS,
  hostedStartStep,
  WAKE_RECONNECT_STATES,
} from "@pokebots/team-client/hosted-server-wake";
import { PLANNED_RESTART_WINDOW_MS, PlannedRestartWindow } from "@pokebots/team-client/planned-restart-window";
import { retryOperationIds } from "@pokebots/team-client/retry-operation-id";
import { Deferred, Effect, Exit, Fiber, Layer, Result, Scope, Semaphore } from "effect";
import type { CentralAuthOperationError } from "./central-auth-effects";
import { ComputerActivityReport } from "./computer-activity-report";
import type { ConnectionDrop } from "./connection-drop-log";
import { contentDispositionFileName } from "./content-disposition";
import type { HostedServerDesktopService } from "./hosted-server-service";
import type { PreferenceFileFailure } from "./preference-file";
import {
  decodeAgentNotificationLevelsFromHost,
  decodeAgentSummary,
  decodeDraftAttachment,
  decodeDuplicateAgentResultFromHost,
  decodeRemoteAgentColors,
  decodeRemoteChatColors,
  decodeRemoteTaskConversation,
  decodeRemoteTaskPage,
  decodeWorkspaceBootstrap,
} from "./remote-agent-decoding";
import {
  AttachmentDownloadStopped,
  REMOTE_ATTACHMENT_POSTER_LIMITS,
  REMOTE_ATTACHMENT_PREVIEW_LIMITS,
  type RemoteAttachment,
  RemoteAttachmentCache,
} from "./remote-attachment-cache";
import type { RemoteConnectTrace } from "./remote-connect-trace";
import {
  isThreadListRoute,
  RemoteConversationCache,
  type SavedConversationCipher,
  savedConversationPage,
  savedConversationRoster,
  savedConversationRoute,
  savedThreadLists,
} from "./remote-conversation-cache";
import {
  decodeConversationPageFromHost,
  decodeConversationReadState,
  decodeConversationReadStates,
  decodeConversationSearchPageFromHost,
  decodeConversationWithReadState,
  decodeDirectConversationPage,
  decodeDirectConversationReadState,
  decodeDirectConversationSnapshot,
  decodeDirectMessage,
  decodeDirectThreadSummaries,
} from "./remote-conversation-decoding";
import {
  RemoteConversationFreshness,
  type RemoteConversationFreshnessLimits,
  type SavedCopy,
  type SavedCopyEntry,
} from "./remote-conversation-freshness";
import { decodeRemoteDesktopSetupFromHost, decodeRemoteDesktopTestFromHost } from "./remote-desktop-setup-decoding";
import { decodeRemoteDesktopSession } from "./remote-device-decoding";
import { acceptEmpty, decodeComputerActivityReply, decodeVoid, type ResponseDecoder } from "./remote-host-decoding";
import { type RemoteMediaPart, RemoteMediaStreams } from "./remote-media-stream";
import { type RemotePicture, RemotePictureCache } from "./remote-picture-cache";
import { type RemoteRequestInit, RemoteServerClient } from "./remote-server-client";
import { RemoteServerConnections } from "./remote-server-connections";
import { RemoteProtocolError, RemoteRequestError } from "./remote-server-errors";
import { RemoteEventRefresh } from "./remote-server-event-refresh";
import { RemoteEventStream } from "./remote-server-event-stream";
import {
  followedHostKeyHandovers,
  hostKeyChangeTimes,
  reconcileWebRtcHosts,
  verifyHostKeySignature,
} from "./remote-server-host-directory";
import { requestJson, throwRemoteResponseError } from "./remote-server-http";
import { RemotePresenceCache } from "./remote-server-presence";
import { RemoteServerStore, type TokenCipher } from "./remote-server-store";
import type { StoredRemoteServer } from "./remote-server-stored-shape";
import { remoteServerSummaries } from "./remote-server-summaries";
import { addRemotePreviewUrls, isLocalDevelopmentApi, pageQuery } from "./remote-server-urls";
import {
  type RemoteFileProgress,
  RemoteRequest,
  RemoteWorkflowError,
  remoteCall,
  remoteDecode,
  toRemoteWorkflowError,
} from "./remote-service-effects";
import { decodeInvitePreview, decodeJoinResult, decodeTeamPresenceSnapshot } from "./remote-team-decoding";
import { RemoteTeamDirectory } from "./remote-team-directory";
import { RemoteViewerProxy } from "./remote-viewer-proxy";
import { fingerprint } from "./team-store";
import {
  TEAM_WEBRTC_REMOTE_REQUEST_TIMEOUT_MILLISECONDS,
  type TeamWebRtcClientTransport,
} from "./team-webrtc-client-transport";

/** Where a stopped local server points: port 0 accepts no connection, so no request leaves this app. */
const STOPPED_LOCAL_SERVER_URL = "http://127.0.0.1:0";

export interface LocalServerAttachInput {
  serverId: string;
  apiUrl: string;
  fingerprint: string;
  publicKey: string;
  username: string;
  password: string;
}

interface RemoteServerEvents {
  directoryInvalidated: [];
  /** An online server lost its connection. The connection log keeps the cause. */
  connectionDropped: [serverId: string, drop: ConnectionDrop];
  changed: [servers: ServerSummary[]];
  agent: [serverId: string, event: AgentEvent, bufferedLive?: boolean];
  presence: [serverId: string, snapshot: TeamPresenceSnapshot];
  directMessage: [serverId: string, event: DirectMessageRealtimeEvent];
  directTyping: [serverId: string, event: DirectTypingRealtimeEvent];
  machineAlert: [serverId: string, event: MachineAlertEvent];
  liveVoice: [serverId: string, event: LiveVoiceEvent];
  remoteComputerCall: [serverId: string, event: RemoteComputerCallEvent];
  sessionRunnerCall: [serverId: string, event: SessionRunnerCallEvent];
  attachmentDownload: [progress: AttachmentDownloadProgress];
  attachmentImportProgress: [progress: AttachmentImportProgress];
}

// The renderer redraws a progress ring; more than about ten updates a second show nothing more.
const ATTACHMENT_PROGRESS_INTERVAL_MS = 100;

interface CentralAccountSession {
  createTeamAuthTicket: (serverId: string) => Effect.Effect<string, CentralAuthOperationError>;
  getEmail: () => string;
  sendTeamInviteEmail?: (input: {
    email: string;
    serverName: string;
    inviteUrl: string;
    role: "admin" | "member";
  }) => Effect.Effect<void, CentralAuthOperationError>;
}

interface RemoteServerManagerOptions {
  allowLocalDevelopmentInvites?: boolean;
  /** The origin of the self-hosted account service that this app is configured to use. */
  selfHostedApiOrigin?: string | undefined;
  appVersion?: string;
  webrtcTransport?: TeamWebRtcClientTransport;
  getLocalHostId?: () => string | null;
  /** The account service's hosted servers. Each joined host can be one. */
  hostedServers?: HostedServerWakeHooks;
  /** Times each WebRTC connection for the local trace. */
  connectTrace?: RemoteConnectTrace;
  /** Encrypts the saved chats on disk. Absent: they stay in memory. */
  savedConversationCipher?: SavedConversationCipher;
  /** When the saved chats are compared with their hosts. Absent: the times of the app. */
  savedConversationFreshness?: RemoteConversationFreshnessLimits;
  /**
   * The account's first load. The host list needs only the saved token, so it can arrive before the
   * account says who is signed in; the first read of it waits for this.
   */
  accountReady?: Effect.Effect<unknown, RemoteWorkflowError>;
  /** The notification levels that the owner of this computer chose on its own server. */
  localNotificationLevels?: LocalNotificationLevels;
  /** Tells each joined host when this computer had input (`computer-activity-v1`). */
  computerActivity?: ComputerActivityOptions;
}

interface ComputerActivityOptions {
  /** The time without input after which a host lets the member's phone notify. */
  awayAfterMs: number;
  /** Whole seconds since the last keyboard or mouse input on this computer. */
  idleSeconds(): number;
  /** Whether this desktop shows the events of the server now, in a focused window or as notifications. */
  showsEvents(server: ServerSummary): boolean;
}

/** The levels of the owner on the server of this computer, which the host also reads for the owner's phones. */
export interface LocalNotificationLevels {
  snapshot(): AgentNotificationLevelsSnapshot;
  setServer(
    level: ServerNotificationLevel | null,
  ): Effect.Effect<AgentNotificationLevelsSnapshot, PreferenceFileFailure>;
  setAgent(
    input: SetAgentNotificationLevelInput,
  ): Effect.Effect<AgentNotificationLevelsSnapshot, PreferenceFileFailure>;
  /** Calls `listener` after each change, also one that the owner's phone made through the host. */
  subscribe(listener: () => void): () => void;
}

export interface HostedServerWakeHooks {
  /**
   * Signal answered that the host is not connected. Tells whether it is a hosted server that sleeps, and
   * starts a stopped server that does not sleep when `wake` is true.
   */
  unavailable: OmitThisParameter<HostedServerDesktopService["unavailableHost"]>;
  /** The user's input starts a sleeping server. */
  wake: OmitThisParameter<HostedServerDesktopService["wake"]>;
  /** The state of a server that starts, read while the client waits for it. */
  status: OmitThisParameter<HostedServerDesktopService["status"]>;
}

export interface DevelopmentRemoteServerConnection {
  serverId: string;
  serverName: string;
  apiUrl: string;
  fingerprint: string;
  publicKey: string;
  username: string;
  sessionToken: string;
  /** The role that the host gives the technical member. A file from an older host has none. */
  role?: TeamRole | undefined;
}

const REMOTE_DUPLICATION_TIMEOUT_MS = TEAM_WEBRTC_REMOTE_REQUEST_TIMEOUT_MILLISECONDS;
// The 30 seconds that a host can ask its user, and the time that it needs to start the runtime.
const REMOTE_DESKTOP_SESSION_HTTP_TIMEOUT_MS = 60_000;
/** An export of up to 100 MB goes up and is read in one request, and apply creates many agents. */
export const AGENT_IMPORT_UPLOAD_TIMEOUT_MS = TEAM_WEBRTC_REMOTE_REQUEST_TIMEOUT_MILLISECONDS;
/** One part of 8 MiB of a transfer file, at 64 KB/s with time to spare. A part that fails is sent again. */
const INSTANCE_TRANSFER_PART_TIMEOUT_MS = 3 * 60_000;
// How long a host that restarts into an update keeps the fast retry after Signal first misses it. A
// host that is not back by then is offline, as any other host. A hosted server restarts its whole
// machine and restores its disk; one took 18 minutes.
const HOST_RESTART_RETRY_MS = 30 * 60_000;
/** Beside the server list, in the app's data directory. */
const REMOTE_PICTURES_DIRECTORY = "remote-pictures";
const REMOTE_CONVERSATIONS_DIRECTORY = "remote-conversations";
/** How long a workspace bootstrap response remains consumable by sibling initial reads. */
const WORKSPACE_BOOTSTRAP_TTL_MS = 2_000;

type WorkspaceBootstrapField = "status" | "agents" | "conversationReads" | "sidebarLayout";

interface WorkspaceBootstrapCacheEntry {
  fetchedAt: number;
  data: WorkspaceBootstrap;
  consumed: Set<WorkspaceBootstrapField>;
}
/** What the freshness check asks the host about. */
function savedCopy(taskId: string | null, page: ConversationPage): SavedCopy {
  const { agentId, threadId, revision, messages } = page;
  return { agentId, taskId, threadId, revision, newestMessageId: messages.at(-1)?.id ?? null };
}

function previewKey(serverId: string, agentId: string): string {
  return JSON.stringify([serverId, agentId]);
}

/** The host answered that the chat is gone or not for this person. A thread that is gone has no status of its own. */
function isMissingChat(cause: unknown): boolean {
  return (
    cause instanceof RemoteRequestError &&
    (cause.status === 403 || cause.status === 404 || cause.message === sourceText("error.backend.threadNotFound"))
  );
}

export class RemoteServerManager extends EventEmitter<RemoteServerEvents> {
  readonly #scope = Scope.makeUnsafe();
  readonly #platform: Layer.Layer<RemoteRequest>;
  #stopped = false;
  readonly #operations = new Set<Deferred.Deferred<void>>();
  #stopping: Deferred.Deferred<void, RemoteWorkflowError> | null = null;
  readonly #store: RemoteServerStore;
  readonly #connections: RemoteServerConnections;
  readonly #client: RemoteServerClient;
  readonly #refresh: RemoteEventRefresh;
  readonly #events: RemoteEventStream;
  readonly #presence: RemotePresenceCache;
  readonly #attachments = new RemoteAttachmentCache();
  /** The small copies of pictures (`attachment-preview-v1`), apart so a large file does not push them out. */
  readonly #attachmentPreviews = new RemoteAttachmentCache(Date.now, REMOTE_ATTACHMENT_PREVIEW_LIMITS);
  /** The parts of the videos and audio files that play (`attachment-ranges-v1`). */
  readonly #media = new RemoteMediaStreams({
    read: (serverId, attachmentId, start, length) => this.#readAttachmentPart(serverId, attachmentId, start, length),
    afterChat: (serverId) => this.#client.afterChat(serverId),
  });
  readonly #attachmentPosters = new RemoteAttachmentCache(Date.now, REMOTE_ATTACHMENT_POSTER_LIMITS);
  /** The agent and channel pictures of joined servers, on disk, so they show while a host is offline. */
  readonly #pictures: RemotePictureCache;
  /** The newest page of each chat of joined servers that this computer read. */
  readonly #conversations: RemoteConversationCache;
  /** The chat previews that are not sent yet. The full page of the same chat goes after them. */
  readonly #previewsToSend = new Map<string, Deferred.Deferred<void>>();
  /** Compares those copies with their hosts, so a delete on another device reaches them. */
  readonly #freshness: RemoteConversationFreshness;
  /** The downloads that `stopAttachmentDownload` can end, by server and attachment. */
  readonly #attachmentStops = new Map<string, Deferred.Deferred<never, RemoteWorkflowError>>();
  readonly #localLevels: LocalNotificationLevels | null;
  /**
   * The notification levels that the user chose on each joined server, as each server last gave them.
   * Each connection reads them, and `agent-notification-levels-changed` and each change from this
   * computer keep them current.
   */
  readonly #syncedLevels = new Map<string, AgentNotificationLevelsSnapshot>();
  readonly #team: RemoteTeamDirectory;
  readonly #centralAccount: CentralAccountSession;
  readonly #allowLocalDevelopmentInvites: boolean;
  readonly #inviteLinks: InviteLinkOptions;
  readonly #appVersion: string | null;
  // A duplicate whose answer got lost sends its id again and gets the first copy.
  #duplicateIds = retryOperationIds(randomUUID);
  /** When Signal first missed each host that restarts into an update. */
  readonly #hostRestartAway = new Map<string, number>();
  /** The planned restart of each host, which lasts through a short return on the old build. */
  readonly #plannedRestarts = new PlannedRestartWindow(Date.now, (serverId) => {
    if (this.#connections.setHostRestart(serverId, null)) this.#emitChanged();
  });
  readonly #webrtcTransport: TeamWebRtcClientTransport | null;
  readonly #getLocalHostId: () => string | null;
  /** From the last host list. Null before one, or when this computer hosts nothing that the account lists. */
  #localMemberLimit: number | null = null;
  /** When each listed host last changed its key, by server id. The local host is `LOCAL_SERVER_ID`. */
  #keyChangedAt = new Map<string, number>();
  /** The local servers that this app runs as its child processes. See `local-servers/`. */
  #thisComputerServers: ReadonlySet<string> = new Set();
  /** The servers on this computer that are registered for the signed-in account. */
  #registeredThisComputerServers: ReadonlySet<string> = new Set();
  /** Gives a server on this computer its new members after a change here. */
  #thisComputerMembersChanged: (serverId: string) => void = () => undefined;
  readonly #hostedServers: HostedServerWakeHooks | null;
  /** When each hosted server that starts after a wake request started. */
  readonly #hostedStartAt = new Map<string, number>();
  /** When the account server first reported each starting server `running`: Pokebots on it starts. */
  readonly #hostedRunningSince = new Map<string, number>();
  /** The status reads in a row that failed, for each starting server. */
  readonly #hostedFailedReads = new Map<string, number>();
  readonly #hostedWakePending = new Set<string>();
  readonly #hostedStartRevision = new Map<string, number>();
  /** The next status read of each hosted server that starts. */
  readonly #hostedStartTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Hosted servers whose host did not connect in the start time. Only the user's next wake starts them again. */
  readonly #hostedStartExpired = new Set<string>();
  #appFocused = true;
  /** The selected hosted server keeps running while this window has focus (`focus-use-v1`). */
  readonly #focusUse = createFocusUsePing((serverId) =>
    this.#background(this.request(serverId, FOCUS_USE_ROUTES.ping, acceptEmpty, { method: "POST", body: {} })),
  );
  readonly #computerActivity: ComputerActivityReport | null;
  readonly #remoteViewerProxy: RemoteViewerProxy | null;
  #selections = Semaphore.makeUnsafe(1);
  readonly #lastServerByAccount = new Map<string, string>();
  #directoryAccount: string | null = null;
  /** One read of the account's host list at a time, so an older answer cannot replace a newer one. */
  readonly #directorySync = Semaphore.makeUnsafe(1);
  /** Done when the first read of the account's host list after `initialize` ends, either way. */
  readonly #initialDirectory = Deferred.makeUnsafe<void>();
  readonly #connectTrace: RemoteConnectTrace | null;
  readonly #accountReady: Effect.Effect<unknown, RemoteWorkflowError>;
  #muteExpiryTimer: ReturnType<typeof setTimeout> | null = null;
  /** The conversation currently open in each renderer WebContents, keyed by webContents.id. */
  readonly #viewedConversations = new Map<number, { serverId: string; agentId: string }>();
  readonly #workspaceBootstrap = new Map<string, WorkspaceBootstrapCacheEntry>();
  readonly #workspaceBootstrapInFlight = new Map<string, Deferred.Deferred<WorkspaceBootstrap, RemoteWorkflowError>>();
  readonly #memberChatColorsRead = new Set<string>();

  constructor(
    path: string,
    cipher: TokenCipher,
    centralAccount: CentralAccountSession,
    options: RemoteServerManagerOptions = {},
  ) {
    super();
    this.#store = new RemoteServerStore({ path, cipher });
    this.#pictures = new RemotePictureCache(join(dirname(path), REMOTE_PICTURES_DIRECTORY));
    this.#conversations = new RemoteConversationCache(
      join(dirname(path), REMOTE_CONVERSATIONS_DIRECTORY),
      options.savedConversationCipher ?? null,
    );
    this.#freshness = new RemoteConversationFreshness(
      {
        copies: (serverId) => this.#savedCopies(serverId),
        copy: (serverId, agentId) => this.#savedCopy(serverId, agentId),
        unchanged: (serverId, copy) => this.#savedCopyUnchanged(serverId, copy),
        refresh: (serverId, copy) => this.#refreshSavedCopy(serverId, copy),
        online: (serverId) => this.#store.has(serverId) && this.#connections.statusFor(serverId).state === "online",
        background: (step) => this.#background(this.#owned(step)),
      },
      options.savedConversationFreshness,
    );
    this.#appVersion = options.appVersion ?? null;
    this.#connections = new RemoteServerConnections({
      appVersion: this.#appVersion,
      onChanged: () => this.#emitChanged(),
      // The registry never names the event stream. It reports that reconnecting is pointless and the
      // manager decides what that costs -- which is what keeps the socket out of the error path.
      onReconnectSuspended: (serverId) => this.#suspendServer(serverId),
    });
    this.#centralAccount = centralAccount;
    this.#allowLocalDevelopmentInvites = options.allowLocalDevelopmentInvites ?? false;
    this.#inviteLinks = {
      allowLocalDevelopmentApiUrl: this.#allowLocalDevelopmentInvites,
      selfHostedApiOrigin: options.selfHostedApiOrigin,
    };
    this.#webrtcTransport = options.webrtcTransport ?? null;
    this.#getLocalHostId = options.getLocalHostId ?? (() => null);
    this.#hostedServers = options.hostedServers ?? null;
    this.#connectTrace = options.connectTrace ?? null;
    this.#accountReady = options.accountReady ?? Effect.void;
    this.#localLevels = options.localNotificationLevels ?? null;
    const activity = options.computerActivity;
    this.#computerActivity = activity
      ? new ComputerActivityReport({
          awayAfterMs: activity.awayAfterMs,
          idleSeconds: () => activity.idleSeconds(),
          // A server whose events this desktop does not show tells the member's phone.
          targets: () =>
            this.list()
              .filter(
                (server) =>
                  server.id !== LOCAL_SERVER_ID &&
                  this.#connections.stateFor(server.id) === "online" &&
                  this.supportsCapability(server.id, COMPUTER_ACTIVITY_CAPABILITY) &&
                  activity.showsEvents(server),
              )
              .map((server) => server.id),
          send: (serverId, idleSeconds) =>
            this.request(serverId, COMPUTER_ACTIVITY_ROUTES.report, decodeComputerActivityReply, {
              method: "POST",
              body: { idleSeconds },
            }),
          run: (operation) => this.#background(operation),
        })
      : null;
    // A change from the owner's phone shows at once in the server list and in Settings › Notifications.
    this.#localLevels?.subscribe(() => {
      this.#emitChanged();
      const snapshot = this.cachedNotificationLevels(LOCAL_SERVER_ID);
      this.emit("agent", LOCAL_SERVER_ID, { type: "agent-notification-levels-changed", ...snapshot });
    });
    this.#client = new RemoteServerClient({
      appVersion: this.#appVersion,
      servers: this.#store,
      connections: this.#connections,
      transport: this.#webrtcTransport,
    });
    this.#platform = Layer.succeed(
      RemoteRequest,
      RemoteRequest.of({
        request: (serverId, path, decoder, init) => this.#hostRequest(serverId, path, decoder, init),
      }),
    );
    this.#refresh = new RemoteEventRefresh({
      request: (serverId, path, decoder, init) => this.#hostRequest(serverId, path, decoder, init),
      hasServer: (serverId) => this.#store.has(serverId),
      onMemberChatColors: (serverId) => {
        if (this.#presence.has(serverId)) this.emit("presence", serverId, this.getPresence(serverId));
      },
      hasUsageLimits: (serverId) => this.supportsCapability(serverId, AGENT_USAGE_LIMIT_CAPABILITY),
      hasModelSources: (serverId) => this.supportsCapability(serverId, PROVIDER_MODEL_SOURCE_CAPABILITY),
      shouldRefreshConversation: (serverId, agentId) => this.isViewedConversation(serverId, agentId),
      emit: (serverId, event, bufferedLive) => {
        if (
          event.type === "agents-changed" ||
          event.type === "sidebar-layout-changed" ||
          event.type === "status" ||
          event.type === "conversation" ||
          event.type === "conversation-page" ||
          event.type === "conversation-invalidated"
        ) {
          this.invalidateWorkspaceBootstrap(serverId);
        }
        this.#followSavedChats(serverId, event);
        // Another device of the user changed their levels: the server list shows the new server level.
        if (event.type === "agent-notification-levels-changed")
          this.#rememberLevels(serverId, { server: event.server, agents: event.agents });
        if (bufferedLive) this.emit("agent", serverId, event, true);
        else this.emit("agent", serverId, event);
      },
    });
    this.#presence = new RemotePresenceCache({
      fetchSnapshot: (serverId) => this.request(serverId, TEAM_API_ROUTES.team.presence, decodeTeamPresenceSnapshot),
      onSnapshot: (serverId, snapshot) => {
        if (!this.#memberChatColorsRead.has(serverId) && this.supportsCapability(serverId, CHAT_COLORS_CAPABILITY)) {
          this.#memberChatColorsRead.add(serverId);
          this.#background(
            this.readChatColors(serverId).pipe(
              Effect.catch(() =>
                Effect.sync(() => {
                  this.#memberChatColorsRead.delete(serverId);
                }),
              ),
            ),
          );
        }
        this.emit("presence", serverId, this.#withMemberChatColors(serverId, snapshot));
      },
    });
    this.#team = new RemoteTeamDirectory({
      servers: this.#store,
      request: (serverId, path, decoder, init) => this.#client.request(serverId, path, decoder, init),
      transport: this.#webrtcTransport,
      isRegisteredThisComputer: (serverId) => this.#registeredThisComputerServers.has(serverId),
      allowLocalDevelopmentApiUrl: this.#allowLocalDevelopmentInvites,
      sendInviteEmail: (input) => {
        if (!this.#centralAccount.sendTeamInviteEmail)
          throw new Error(sourceText("error.remote.emailDeliveryUnavailable"));
        return this.#centralAccount.sendTeamInviteEmail(input);
      },
    });
    this.#events = new RemoteEventStream({
      appVersion: this.#appVersion,
      servers: this.#store,
      client: this.#client,
      connections: this.#connections,
      agents: this.#refresh,
      transport: this.#webrtcTransport,
      // The stream reports facts and this is where they become state: an identity is written, a
      // presence snapshot is cached, and the rest are forwarded to the renderer.
      onServerIdentity: (serverId, identity) => this.#applyServerIdentity(serverId, identity),
      onPresence: (serverId, snapshot) => this.#presence.accept(serverId, snapshot),
      onDirectMessage: (serverId, event) => this.emit("directMessage", serverId, event),
      onDirectTyping: (serverId, event) => this.emit("directTyping", serverId, event),
      onHostRestart: (serverId, event) => this.#applyHostRestart(serverId, event),
      onHostAppearance: (serverId, event) => this.#applyHostAppearance(serverId, event),
      onMachineAlert: (serverId, event) => this.emit("machineAlert", serverId, event),
      onLiveVoice: (serverId, event) => this.emit("liveVoice", serverId, event),
      onRemoteComputerCall: (serverId, event) => this.emit("remoteComputerCall", serverId, event),
      onSessionRunnerCall: (serverId, event) => this.emit("sessionRunnerCall", serverId, event),
      onOffline: (serverId) => this.#presence.markOffline(serverId),
      onConnected: (serverId) => this.#freshness.connected(serverId),
      onChanged: () => this.#emitChanged(),
    });
    this.#remoteViewerProxy = this.#webrtcTransport
      ? new RemoteViewerProxy({
          transport: this.#webrtcTransport,
          fetchResource: (serverId, path, init) => this.fetchRemoteViewerResource(serverId, path, init),
        })
      : null;
    this.#webrtcTransport?.on("connected", (serverId) => {
      this.#events.transportConnected(serverId);
      this.#events.markSeenOnline(serverId);
      this.#webrtcTransport?.setHostReturnWait(serverId, null);
      this.#hostRestartAway.delete(serverId);
      const hostedStartAt = this.#hostedStartAt.get(serverId);
      if (hostedStartAt !== undefined)
        this.#connectTrace?.hostedStart(serverId, Math.max(0, Date.now() - hostedStartAt));
      this.#clearHostedStart(serverId);
      this.#hostedStartExpired.delete(serverId);
      // A host that restarted into an update can be back on the old build for a while. It says nothing
      // more, so the notice stays until the build changes.
      const plannedRestart = this.#plannedRestarts.onConnected(serverId);
      this.#connections.markConnected(serverId);
      if (plannedRestart) this.#connections.setHostRestart(serverId, plannedRestart);
      this.#freshness.connected(serverId);
      const server = this.#store.find(serverId);
      const capabilityRead = server ? this.#connections.startCapabilityRead(serverId) : null;
      this.#emitChanged();
      this.#background(
        this.#owned(
          Effect.gen({ self: this }, function* () {
            if (server && capabilityRead !== null)
              yield* this.#client.refreshWebRtcCompatibility(server).pipe(
                Effect.catch(() => Effect.void),
                // The renderer holds the workspace load until it sees the end of the read, so the end
                // and its event stay together on each exit.
                Effect.ensuring(
                  Effect.sync(() => {
                    this.#connections.endCapabilityRead(serverId, capabilityRead);
                    this.#emitChanged();
                  }),
                ),
              );
            this.#connectTrace?.mark(serverId, "compatibility");
            if (
              plannedRestart &&
              !this.#plannedRestarts.onBuild(
                serverId,
                this.#connections.statusFor(serverId).compatibility?.hostAppVersion ?? null,
              ) &&
              this.#connections.setHostRestart(serverId, null)
            )
              this.#emitChanged();
            const memberUpdate = this.supportsCapability(serverId, HOST_MEMBER_UPDATE_CAPABILITY);
            const adminUpdate = server?.role !== "member" && this.supportsCapability(serverId, HOST_UPDATE_CAPABILITY);
            if (this.#plannedRestarts.onConnected(serverId) && (memberUpdate || adminUpdate)) {
              const path = memberUpdate ? HOST_MEMBER_UPDATE_ROUTES.status : HOST_UPDATE_ROUTES.status;
              const status = yield* this.request(serverId, path, decodeHostUpdateStatus, {
                method: "POST",
                body: {},
              }).pipe(Effect.catch(() => Effect.succeed(null)));
              if (
                status &&
                !this.#plannedRestarts.onReleaseVersion(serverId, status.currentVersion) &&
                this.#connections.setHostRestart(serverId, null)
              )
                this.#emitChanged();
            }
            if (capabilityRead === null) this.#emitChanged();
            // The roster first, alone: a slow host answers it before the reads that no chat waits for.
            yield* this.#refresh.refreshAgentRoster(serverId).pipe(
              Effect.result,
              Effect.map((result) =>
                this.#connectTrace?.mark(serverId, "first-request", Result.isSuccess(result) ? "ok" : "error"),
              ),
            );
            yield* Effect.all(
              [
                // Another device of the user can have changed the levels while this one was away.
                this.notificationLevels(serverId).pipe(Effect.catch(() => Effect.void)),
                server
                  ? Effect.gen({ self: this }, function* () {
                      const remoteDesktopAvailable = yield* this.#client
                        .probeRemoteDesktop(server)
                        .pipe(Effect.catch(() => Effect.succeed(false)));
                      yield* this.#store.update(serverId, { remoteDesktopAvailable });
                      this.#emitChanged();
                    }).pipe(Effect.catch(() => Effect.void))
                  : Effect.void,
              ],
              { concurrency: 2 },
            );
          }),
        ),
      );
    });
    this.#webrtcTransport?.on("path", (serverId, path, iceCandidate) => {
      const candidate = iceCandidate ?? (path === "relay" ? "relay" : "host");
      if (this.#connections.setIceCandidate(serverId, candidate)) this.#emitChanged();
    });
    this.#webrtcTransport?.on("disconnected", (serverId, wasConnected, reason) => {
      const status = this.#connections.statusFor(serverId);
      const wasOnline = status.state === "online";
      // The error of a data channel comes before its close, and it ends the online state.
      if (wasConnected)
        this.emit("connectionDropped", serverId, {
          reason: reason ?? "unknown",
          hostRestarting: status.hostRestart?.state === "restarting",
          iceCandidate: status.iceCandidate ?? "unknown",
        });
      this.#connections.clearIceCandidate(serverId);
      // A host the app has stopped reconnecting to is not merely offline. The recorded failure is
      // the reason it will not come back, and this disconnect is that failure's own tail -- the one
      // `#suspendServer` asked for. Writing "offline" over an "incompatible" would leave the issue
      // sitting behind an ordinary word for it, which is why the HTTPS arm guards the same way.
      if (!this.#events.isReconnectSuspended(serverId)) this.#connections.setState(serverId, "offline");
      this.#presence.markOffline(serverId);
      this.#emitChanged();
      // The stream records a drop of a connected transport as the last time the host was online, also
      // when the state already shows an error. For some minutes, Signal then holds each attempt until
      // the host is back.
      const firstDrop = this.#events.transportDisconnected(serverId);
      this.#webrtcTransport?.setHostReturnWait(serverId, this.#events.hostReturnDeadline(serverId));
      this.#events.scheduleReconnect(serverId);
      // Each read of the host list is a request to the account service. A connection that drops again
      // after a few seconds already read it after its first drop.
      if (wasOnline && firstDrop) this.emit("directoryInvalidated");
    });
    // The network of this computer is away and the connection waits for it. The user sees the same state
    // as after a drop, but nothing connects again: the same connection comes back, or it disconnects.
    this.#webrtcTransport?.on("pathLost", (serverId) => {
      if (this.#events.isReconnectSuspended(serverId)) return;
      this.#connections.setState(serverId, "offline");
      this.#presence.markOffline(serverId);
      this.#emitChanged();
    });
    this.#webrtcTransport?.on("pathRestored", (serverId) => {
      if (this.#events.isReconnectSuspended(serverId)) return;
      this.#events.transportConnected(serverId);
      this.#events.markSeenOnline(serverId);
      this.#connections.setState(serverId, "online");
      this.#connections.clearIssue(serverId);
      this.#emitChanged();
      const transport = this.#webrtcTransport;
      if (transport) this.#background(transport.requestRuntimeSnapshot(serverId).pipe(Effect.catch(() => Effect.void)));
    });
    // A failed attempt can end with no error event, such as a timeout. The server then stayed offline
    // with no issue, and the full-window loading screen waits for an issue to end (#5273).
    // The failure says why, so a host that is online on Signal does not read as "not reachable" (#6873).
    this.#webrtcTransport?.on("connectFailed", (serverId, failure) => {
      if (!this.#store.has(serverId) || this.#connections.hasIssue(serverId)) return;
      this.#connections.reportConnectFailure(serverId, failure);
      this.#emitChanged();
    });
    this.#webrtcTransport?.on("event", (serverId, event) => this.#handleWebRtcEvent(serverId, event));
    this.#webrtcTransport?.on("error", (serverId, code, message) => {
      // Each failure checks the start time, so a start that fails for another reason also ends.
      const hostedStarting = this.#awaitsHostedStart(serverId);
      // A failure to connect also checks the restart time: the workspace shows "Updating" until it ends.
      // An error on a live connection, such as `rate_limited`, does not start that time.
      const hostRestarting =
        (code === "host_unavailable" || !this.#webrtcTransport?.isConnected(serverId)) &&
        this.#awaitsHostRestart(serverId);
      if (code === "host_unavailable" && !hostRestarting && !hostedStarting) {
        this.#events.markHostOffline(serverId);
        // A hosted server that another reason stopped starts again only for the selected server with the
        // app in focus. A server that sleeps waits for the user's input.
        Effect.runFork(
          this.#checkHostedServer(
            serverId,
            !this.#hostedStartExpired.has(serverId) && this.#appFocused && serverId === this.#store.activeServerId,
          ),
        );
      }
      if (!this.#connections.reportTransportError(serverId, code, message)) this.#events.scheduleReconnect(serverId);
      if (code === "session_revoked") this.emit("directoryInvalidated");
    });
  }

  /**
   * What "reconnecting is pointless" costs. Suspending the event stream ends an HTTPS server's
   * socket with it, but a WebRTC host has no socket there: its events arrive on a data channel the
   * transport owns, so without this it keeps pushing them from a host the app has just decided it
   * cannot understand. The suspension is recorded first, so the `disconnected` event this raises
   * finds the pause already in place and does not schedule a reconnect around it.
   */
  /**
   * A self-hosted account service gets the token of each invitation that this app previews or
   * accepts, so it must not see the token of an invitation for another service.
   */
  #parseInvite(inviteUrl: string): InviteLinkPayload {
    const invite = parseInviteUrl(inviteUrl, this.#inviteLinks);
    const service = this.#inviteLinks.selfHostedApiOrigin;
    if (service && new URL(invite.apiUrl).origin !== service) {
      throw new Error(sourceText("error.remote.inviteOtherService"));
    }
    return invite;
  }

  #suspendServer(serverId: string): void {
    this.#events.suspendReconnect(serverId);
    // The host ended this member's access, so its pictures and chats must not stay on this computer.
    if (this.#connections.statusFor(serverId).issue?.code === "authentication_required")
      this.#forgetSavedCopies(serverId);
    if (this.#store.find(serverId)?.transport !== "webrtc-v2") return;
    const transport = this.#webrtcTransport;
    if (transport) this.#background(this.#owned(transport.disconnect(serverId).pipe(Effect.catch(() => Effect.void))));
  }

  /**
   * Starts work for a transport callback in this manager's scope, now, so events keep their order.
   * `stop` interrupts it. A failure is dropped: the callback has nobody to answer.
   */
  #background(operation: Effect.Effect<unknown, RemoteWorkflowError>): void {
    Effect.runFork(
      Effect.forkIn(operation.pipe(Effect.catch(() => Effect.void)), this.#scope, { startImmediately: true }),
    );
  }

  #owned<A>(operation: Effect.Effect<A, RemoteWorkflowError, RemoteRequest>): Effect.Effect<A, RemoteWorkflowError> {
    return Effect.suspend(() => {
      if (this.#stopped)
        return Effect.fail(
          new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.connectionCancelled")) }),
        );
      const done = Deferred.makeUnsafe<void>();
      this.#operations.add(done);
      return operation.pipe(
        Effect.provide(this.#platform),
        Effect.ensuring(
          Effect.sync(() => this.#operations.delete(done)).pipe(Effect.andThen(Deferred.succeed(done, undefined))),
        ),
      );
    });
  }

  /**
   * Loads the stored servers. The read of the account's host list goes on in the background, so the
   * window does not wait for the account service: `awaitHostDirectory` waits for it. A stored host
   * keeps the key it pinned before, and the directory never replaces a pinned key, so that key is
   * pinned now. A host without one waits in the transport until the directory pins it.
   */
  readonly initialize = Effect.fn("RemoteManager.initialize")(
    function* (this: RemoteServerManager): Effect.fn.Return<void, RemoteWorkflowError, RemoteRequest> {
      const transport = this.#webrtcTransport;

      yield* this.#store.load();
      this.#scheduleMuteExpiry();
      this.#initializeConnectionStates();
      // Consume a clean shutdown's notices before the first connection attempt. Only
      // updates still in progress at the next shutdown will be saved again.
      if (this.#store.servers.some((server) => server.plannedRestart)) {
        const servers = this.#store.servers.map(({ plannedRestart, ...server }) => {
          if (plannedRestart) {
            this.#plannedRestarts.restore(server.id, plannedRestart);
            const restart = this.#plannedRestarts.onConnected(server.id);
            if (restart) {
              this.#connections.setHostRestart(server.id, restart);
              const until = plannedRestart.since + PLANNED_RESTART_WINDOW_MS;
              this.#events.waitForHostReturn(server.id, until);
              transport?.setHostReturnWait(server.id, until);
            }
          }
          return server;
        });
        yield* this.#store.replaceServers(servers).pipe(Effect.catch(() => Effect.void));
      }
      if (!transport) {
        Deferred.doneUnsafe(this.#initialDirectory, Effect.void);
        return;
      }
      for (const server of this.#store.servers) {
        if (server.transport === "webrtc-v2" && server.publicKey) transport.pinHostKey(server.id, server.publicKey);
      }
      transport.beginHostKeySync();
      const startedAt = performance.now();
      this.#background(
        this.#owned(
          this.#accountReady.pipe(
            Effect.andThen(this.#syncWebRtcHosts()),
            Effect.tap(() => Effect.sync(() => this.#initializeConnectionStates())),
            // A host the directory added after the event connections started has no connection yet.
            Effect.tap(() => (this.#events.enabled ? this.startEventConnections() : Effect.void)),
            Effect.tap(() => Effect.sync(() => this.#emitChanged())),
            Effect.onExit((exit) =>
              Effect.sync(() => {
                this.#connectTrace?.directory(performance.now() - startedAt, Exit.isSuccess(exit) ? "ok" : "error");
                transport.endHostKeySync();
                Deferred.doneUnsafe(this.#initialDirectory, Effect.void);
              }),
            ),
          ),
        ),
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /** Waits for the first read of the account's host list. It ends also when the read fails. */
  readonly awaitHostDirectory = Effect.fn("RemoteManager.awaitHostDirectory")(function* (this: RemoteServerManager) {
    yield* Deferred.await(this.#initialDirectory);
  }).bind(this);

  /**
   * Starts the connection to the selected WebRTC server before the window loads. The other servers
   * start with the event connections, after the window loads. A failure is dropped here: the event
   * connections try again and report it.
   */
  connectActiveServer(): void {
    const transport = this.#webrtcTransport;
    const server = this.#store.find(this.#store.activeServerId);
    if (!transport || server?.transport !== "webrtc-v2") return;
    this.#background(this.#owned(transport.connect(server.id)));
  }

  /** A server that has no connection state yet starts offline, with its compatibility unknown. */
  #initializeConnectionStates(): void {
    for (const server of this.#store.servers) {
      if (this.#connections.stateFor(server.id) !== null) continue;
      this.#connections.setState(server.id, "offline");
      if (server.transport === "webrtc-v2") this.#connections.startCheckingCompatibility(server.id);
    }
  }

  // The stored directory can still name the last account while the new directory loads or is offline.
  #belongsToAccount(server: Readonly<StoredRemoteServer>, email: string | null): boolean {
    return server.transport !== "webrtc-v2" || server.username === email;
  }

  list(): ServerSummary[] {
    const email = this.#copyAccount();
    return remoteServerSummaries(
      this.#store.servers.filter((server) => this.#belongsToAccount(server, email)),
      this.activeServerId,
      (serverId) => this.#connections.statusFor(serverId),
      this.#localMemberLimit,
      (serverId) => this.#thisComputerServers.has(serverId),
      (serverId) => this.#keyChangedAt.get(serverId),
    ).map((server) => {
      const mute = this.#store.muteState(server.id);
      return {
        ...server,
        notificationsMuted: mute.muted,
        notificationsMutedUntil: mute.mutedUntil,
        // The level that the user chose for all devices wins over the level of this computer.
        notificationLevel: this.cachedNotificationLevels(server.id).server ?? this.#store.notificationLevel(server.id),
      };
    });
  }

  /** The levels that the user chose on a server for all of their devices, as last read. */
  cachedNotificationLevels(serverId: string): AgentNotificationLevelsSnapshot {
    if (serverId === LOCAL_SERVER_ID) return this.#localLevels?.snapshot() ?? EMPTY_AGENT_NOTIFICATION_LEVELS;
    return this.#syncedLevels.get(serverId) ?? EMPTY_AGENT_NOTIFICATION_LEVELS;
  }

  /**
   * The levels of a joined server that this computer has read, or `null` before the first read
   * succeeds. A server without `agent-notification-levels-v1` has none to read.
   */
  knownNotificationLevels(serverId: string): AgentNotificationLevelsSnapshot | null {
    if (serverId === LOCAL_SERVER_ID) return this.cachedNotificationLevels(serverId);
    return this.#syncedLevels.get(serverId) ?? null;
  }

  /**
   * Reads the levels that the user chose on a server for all of their devices. A joined server without
   * `agent-notification-levels-v1` has none, so the level of this computer applies.
   */
  readonly notificationLevels = Effect.fn("RemoteManager.notificationLevels")(function* (
    this: RemoteServerManager,
    serverId: string,
  ) {
    if (serverId === LOCAL_SERVER_ID || !this.supportsCapability(serverId, AGENT_NOTIFICATION_LEVELS_CAPABILITY))
      return this.cachedNotificationLevels(serverId);
    const snapshot = yield* this.request(
      serverId,
      AGENT_NOTIFICATION_LEVELS_ROUTES.read,
      decodeAgentNotificationLevelsFromHost,
      { method: "POST", body: {} },
    );
    this.#rememberLevels(serverId, snapshot);
    return snapshot;
  }).bind(this);

  readonly setAgentNotificationLevel = Effect.fn("RemoteManager.setAgentNotificationLevel")(function* (
    this: RemoteServerManager,
    serverId: string,
    input: SetAgentNotificationLevelInput,
  ) {
    if (serverId === LOCAL_SERVER_ID) {
      const local = this.#localLevels;
      if (!local) return yield* this.#levelsUnsupported();
      return yield* local.setAgent(input).pipe(Effect.mapError((cause) => new RemoteWorkflowError({ cause })));
    }
    if (!this.supportsCapability(serverId, AGENT_NOTIFICATION_LEVELS_CAPABILITY))
      return yield* this.#levelsUnsupported();
    const snapshot = yield* this.request(
      serverId,
      AGENT_NOTIFICATION_LEVELS_ROUTES.set,
      decodeAgentNotificationLevelsFromHost,
      { method: "POST", body: { agentId: input.agentId, level: input.level } },
    );
    this.#rememberLevels(serverId, snapshot);
    return snapshot;
  }).bind(this);

  /**
   * The agents with the last colours and chat colours of the server. A server without `agent-colors-v1`
   * or `chat-colors-v1` has none.
   */
  withAgentColors(serverId: string, agents: ClientAgentSummary[]): ClientAgentSummary[] {
    return this.#refresh.withAgentColors(serverId, agents);
  }

  /** One agent with the last colour and chat colour of the server. */
  agentWithColor(serverId: string, agent: ClientAgentSummary): ClientAgentSummary {
    return this.#refresh.agentWithColor(serverId, agent);
  }

  /** Records which conversation a renderer window is actively viewing, so invalidations refresh only open chats. */
  setViewedConversation(senderId: number, serverId: string, agentId: string): void {
    this.#viewedConversations.set(senderId, { serverId, agentId });
  }

  clearViewedConversation(senderId: number): void {
    this.#viewedConversations.delete(senderId);
  }

  isViewedConversation(serverId: string, agentId: string): boolean {
    for (const viewed of this.#viewedConversations.values()) {
      if (viewed.serverId === serverId && viewed.agentId === agentId) return true;
    }
    return false;
  }

  invalidateWorkspaceBootstrap(serverId: string): void {
    this.#workspaceBootstrap.delete(serverId);
  }

  readonly #fetchWorkspaceBootstrap = Effect.fn("RemoteManager.fetchWorkspaceBootstrap")(function* (
    this: RemoteServerManager,
    serverId: string,
  ): Effect.fn.Return<WorkspaceBootstrap, RemoteWorkflowError> {
    const existing = this.#workspaceBootstrapInFlight.get(serverId);
    if (existing) return yield* Deferred.await(existing);
    const deferred = Deferred.makeUnsafe<WorkspaceBootstrap, RemoteWorkflowError>();
    this.#workspaceBootstrapInFlight.set(serverId, deferred);
    return yield* Effect.gen({ self: this }, function* () {
      const data = yield* this.request(serverId, WORKSPACE_BOOTSTRAP_ROUTES.read, decodeWorkspaceBootstrap, {
        method: "POST",
        body: {},
      });
      this.#refresh.rememberAgentColors(serverId, data.agentColors);
      this.#refresh.rememberAgentChatColors(serverId, data.agentChatColors);
      this.#keepSavedChatsOf(serverId, data.agents);
      this.#workspaceBootstrap.set(serverId, { fetchedAt: Date.now(), data, consumed: new Set() });
      return data;
    }).pipe(
      Effect.onExit((exit) => Deferred.done(deferred, exit)),
      Effect.ensuring(
        Effect.sync(() => {
          if (this.#workspaceBootstrapInFlight.get(serverId) === deferred)
            this.#workspaceBootstrapInFlight.delete(serverId);
        }),
      ),
    );
  });

  #extractBootstrapField(serverId: string, data: WorkspaceBootstrap, field: "status"): AgentStatus;
  #extractBootstrapField(serverId: string, data: WorkspaceBootstrap, field: "agents"): ClientAgentSummary[];
  #extractBootstrapField(
    serverId: string,
    data: WorkspaceBootstrap,
    field: "conversationReads",
  ): Record<string, ConversationReadState>;
  #extractBootstrapField(serverId: string, data: WorkspaceBootstrap, field: "sidebarLayout"): SidebarLayoutSnapshot;
  #extractBootstrapField(
    serverId: string,
    data: WorkspaceBootstrap,
    field: WorkspaceBootstrapField,
  ): AgentStatus | ClientAgentSummary[] | Record<string, ConversationReadState> | SidebarLayoutSnapshot {
    switch (field) {
      case "status":
        return withModelSources(data.status, data.modelSources);
      case "agents":
        return this.#refresh.withAgentColors(serverId, data.agents);
      case "conversationReads":
        return data.conversationReads;
      case "sidebarLayout":
        return data.sidebarLayout;
    }
  }

  #takeCachedBootstrap(serverId: string, field: WorkspaceBootstrapField): WorkspaceBootstrap | null {
    const entry = this.#workspaceBootstrap.get(serverId);
    if (!entry) return null;
    if (Date.now() - entry.fetchedAt > WORKSPACE_BOOTSTRAP_TTL_MS) {
      this.#workspaceBootstrap.delete(serverId);
      return null;
    }
    if (entry.consumed.has(field)) return null;
    entry.consumed.add(field);
    return entry.data;
  }

  /** Reads one field via the coalesced `workspace-bootstrap-v1` route (initiating it if none is in flight). */
  readWorkspaceBootstrapField(serverId: string, field: "status"): Effect.Effect<AgentStatus, RemoteWorkflowError>;
  readWorkspaceBootstrapField(
    serverId: string,
    field: "agents",
  ): Effect.Effect<ClientAgentSummary[], RemoteWorkflowError>;
  readWorkspaceBootstrapField(
    serverId: string,
    field: "status" | "agents",
  ): Effect.Effect<AgentStatus | ClientAgentSummary[], RemoteWorkflowError> {
    return Effect.gen({ self: this }, function* () {
      const cached = this.#takeCachedBootstrap(serverId, field);
      if (cached)
        return field === "status"
          ? this.#extractBootstrapField(serverId, cached, "status")
          : this.#extractBootstrapField(serverId, cached, "agents");
      const data = yield* this.#fetchWorkspaceBootstrap(serverId);
      this.#workspaceBootstrap.get(serverId)?.consumed.add(field);
      return field === "status"
        ? this.#extractBootstrapField(serverId, data, "status")
        : this.#extractBootstrapField(serverId, data, "agents");
    });
  }

  /** Consumes a sibling field from an already in-flight or fresh `workspace-bootstrap-v1` read, or returns null. */
  takeWorkspaceBootstrapField(
    serverId: string,
    field: "conversationReads",
  ): Effect.Effect<Record<string, ConversationReadState> | null, RemoteWorkflowError>;
  takeWorkspaceBootstrapField(
    serverId: string,
    field: "sidebarLayout",
  ): Effect.Effect<SidebarLayoutSnapshot | null, RemoteWorkflowError>;
  takeWorkspaceBootstrapField(
    serverId: string,
    field: "conversationReads" | "sidebarLayout",
  ): Effect.Effect<Record<string, ConversationReadState> | SidebarLayoutSnapshot | null, RemoteWorkflowError> {
    return Effect.gen({ self: this }, function* () {
      if (!this.supportsCapability(serverId, WORKSPACE_BOOTSTRAP_CAPABILITY)) return null;
      const cached = this.#takeCachedBootstrap(serverId, field);
      if (cached)
        return field === "conversationReads"
          ? this.#extractBootstrapField(serverId, cached, "conversationReads")
          : this.#extractBootstrapField(serverId, cached, "sidebarLayout");
      const inFlight = this.#workspaceBootstrapInFlight.get(serverId);
      if (!inFlight) return null;
      const data = yield* Deferred.await(inFlight).pipe(Effect.catch(() => Effect.succeed(null)));
      if (!data) return null;
      this.#workspaceBootstrap.get(serverId)?.consumed.add(field);
      return field === "conversationReads"
        ? this.#extractBootstrapField(serverId, data, "conversationReads")
        : this.#extractBootstrapField(serverId, data, "sidebarLayout");
    });
  }

  /** Reads the colours of a server with `agent-colors-v1`. A server without it has none to read. */
  readonly readAgentColors = Effect.fn("RemoteManager.readAgentColors")(function* (
    this: RemoteServerManager,
    serverId: string,
  ) {
    if (!this.supportsCapability(serverId, AGENT_COLORS_CAPABILITY)) return;
    const colors = yield* this.request(serverId, AGENT_COLORS_ROUTES.read, decodeRemoteAgentColors, {
      method: "POST",
      body: {},
    });
    this.#refresh.rememberAgentColors(serverId, colors);
  }).bind(this);

  /** Sets or removes the colour of one agent. The caller checks `agent-colors-v1` first. */
  readonly setAgentColor = Effect.fn("RemoteManager.setAgentColor")(function* (
    this: RemoteServerManager,
    serverId: string,
    input: SetAgentColorInput,
  ) {
    const colors = yield* this.request(serverId, AGENT_COLORS_ROUTES.set, decodeRemoteAgentColors, {
      method: "POST",
      body: { agentId: input.agentId, color: input.color },
    });
    this.#refresh.rememberAgentColors(serverId, colors);
  }).bind(this);

  /** Reads the chat colours of a server with `chat-colors-v1`. A server without it has none to read. */
  readonly readChatColors = Effect.fn("RemoteManager.readChatColors")(function* (
    this: RemoteServerManager,
    serverId: string,
  ) {
    if (!this.supportsCapability(serverId, CHAT_COLORS_CAPABILITY)) return;
    const colors = yield* this.request(serverId, CHAT_COLORS_ROUTES.read, decodeRemoteChatColors, {
      method: "POST",
      body: {},
    });
    this.#refresh.rememberChatColors(serverId, colors);
  }).bind(this);

  /** Sets or removes the chat colour of one agent. The caller checks `chat-colors-v1` first. */
  readonly setAgentChatColor = Effect.fn("RemoteManager.setAgentChatColor")(function* (
    this: RemoteServerManager,
    serverId: string,
    input: SetAgentChatColorInput,
  ) {
    const colors = yield* this.request(serverId, CHAT_COLORS_ROUTES.set, decodeRemoteChatColors, {
      method: "POST",
      body: { agentId: input.agentId, color: input.color },
    });
    this.#refresh.rememberChatColors(serverId, colors);
  }).bind(this);

  #levelsUnsupported() {
    return new RemoteWorkflowError({ cause: new Error(sourceText("error.team.agentNotificationLevelsUnsupported")) });
  }

  #rememberLevels(serverId: string, snapshot: AgentNotificationLevelsSnapshot): void {
    const before = this.#syncedLevels.get(serverId)?.server ?? null;
    this.#syncedLevels.set(serverId, snapshot);
    // The server level is in the server list, which the rail, the menus and the island read.
    if (before !== snapshot.server) this.#emitChanged();
  }

  /**
   * The account service says this user's server list changed, and it reached this computer through
   * Signal rather than through a poll. The refresh itself belongs to the caller that owns the
   * account check, so this only says the stored list can no longer be trusted.
   */
  readonly invalidateDirectory = Effect.fn("RemoteManager.invalidateDirectory")(function* (this: RemoteServerManager) {
    yield* this.#events.retryOfflineHosts();
    this.emit("directoryInvalidated");
  }).bind(this);

  /** Reads the server list again, for example after this computer's host changed its key. */
  requestDirectoryRefresh(): void {
    this.emit("directoryInvalidated");
  }

  /** Focus retries an offline host at once. After that, it retries each 5 minutes with focus and each 15 without. */
  readonly setAppFocused = Effect.fn("RemoteManager.setAppFocused")(function* (
    this: RemoteServerManager,
    focused: boolean,
  ) {
    this.#appFocused = focused;
    this.#syncFocusUse();
    if (focused) this.#computerActivity?.check();
    // Focus needs a user, so the computer is awake also when no wake event came.
    if (focused && this.#events.suspended) yield* this.wake();
    yield* this.#events.setAppFocused(focused);
  }).bind(this);

  /** The computer woke from sleep. Each host reconnects at once instead of after its backoff. */
  readonly wake = Effect.fn("RemoteManager.wake")(function* (this: RemoteServerManager) {
    this.#webrtcTransport?.resume();
    yield* this.#events.wake();
  }).bind(this);

  /** The network of this computer came back. Each server that waits for its backoff connects at once. */
  networkReturned(): void {
    this.#events.networkReturned();
  }

  /**
   * The screen unlocked or the user became active. After a sleep this is a wake that the user sees,
   * also when the wake event did not come. Without a sleep, nothing changes.
   */
  readonly wakeIfSuspended = Effect.fn("RemoteManager.wakeIfSuspended")(function* (this: RemoteServerManager) {
    if (this.#events.suspended) yield* this.wake();
  }).bind(this);

  /**
   * The computer goes to sleep. A read in flight fails now, as a dropped connection, and the chat
   * reads again after the reconnect at wake. Before, a read stayed open through the sleep, and the
   * deadline did not run, so it ended only at the wake, up to many minutes later. No reconnect
   * starts in the dark wakes between, when the network is often down.
   */
  readonly suspend = Effect.fn("RemoteManager.suspend")(function* (this: RemoteServerManager) {
    this.#events.suspend();
    const transport = this.#webrtcTransport;
    if (transport) yield* transport.suspend().pipe(Effect.ignore);
  }).bind(this);

  /** A file on this server was deleted, so a copy of it must not be shown again. */
  forgetCachedAttachments(serverId: string): void {
    this.#attachments.forget(serverId);
    this.#attachmentPreviews.forget(serverId);
    this.#attachmentPosters.forget(serverId);
    this.#media.forget(serverId);
  }

  readonly syncRemoteHosts = Effect.fn("RemoteManager.syncRemoteHosts")(
    function* (this: RemoteServerManager): Effect.fn.Return<ServerSummary[], RemoteWorkflowError, RemoteRequest> {
      yield* this.#syncWebRtcHosts();
      if (this.#events.enabled) yield* this.startEventConnections();
      this.#emitChanged();
      return this.list();
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  get activeServerId(): string {
    const id = this.#store.activeServerId;
    const server = this.#store.find(id);
    return server && this.#belongsToAccount(server, this.#copyAccount()) ? id : LOCAL_SERVER_ID;
  }

  /** The servers that a chat window shows. Their hosts keep sending chat events. */
  setChatWindowServers(serverIds: ReadonlySet<string>): void {
    this.#events.setChatWindowServers(serverIds);
  }

  // What the host on the other end negotiated it can do. An IPC handler asks before calling a route
  // an older host does not serve, so this answers false until compatibility is known rather than
  // waiting for it -- a capability nobody has confirmed is one you cannot use yet.
  supportsCapability(serverId: string, capability: TeamCurrentCapability): boolean {
    return this.#connections.compatibilityFor(serverId)?.capabilities.includes(capability) ?? false;
  }

  /**
   * Whether this computer shares its connection with a joined server (`browser-egress-v1`). Null when
   * it cannot: this computer's own server, a server over HTTPS, or a host without the capability.
   */
  browserComputerSharing(serverId: string): BrowserComputerSharing | null {
    if (serverId === LOCAL_SERVER_ID || this.#store.find(serverId)?.transport !== "webrtc-v2") return null;
    if (!this.supportsCapability(serverId, BROWSER_EGRESS_CAPABILITY)) return null;
    return { sharing: this.#store.sharesBrowserEgress(serverId) };
  }

  /**
   * The joined servers whose agents could use Computer Use on this computer (`remote-computer-use-v1`),
   * with the switch of each. This computer's own server is not one: its agents already use it.
   */
  remoteComputerServers(): RemoteComputerServer[] {
    return this.list()
      .filter((server) => server.id !== LOCAL_SERVER_ID && this.#store.has(server.id))
      .map((server) => ({
        serverId: server.id,
        serverName: server.name,
        enabled: this.#store.sharesComputer(server.id),
        supported: this.supportsCapability(server.id, REMOTE_COMPUTER_USE_CAPABILITY),
        connected: this.#connections.stateFor(server.id) === "online",
        terminalSupported: this.supportsCapability(server.id, REMOTE_COMPUTER_TERMINAL_CAPABILITY),
        terminalEnabled: this.#store.sharesComputer(server.id) && this.#store.sharesTerminal(server.id),
      }));
  }

  /**
   * The joined servers whose bots could run sessions on this computer (`session-runner-v1`), with the
   * switch of each. This computer's own server is not one.
   */
  sessionRunnerServers(): SessionRunnerServer[] {
    return this.list()
      .filter((server) => server.id !== LOCAL_SERVER_ID && this.#store.has(server.id))
      .map((server) => ({
        serverId: server.id,
        serverName: server.name,
        enabled: this.#store.sharesSessions(server.id),
        supported: this.supportsCapability(server.id, SESSION_RUNNER_CAPABILITY),
        v2: this.supportsCapability(server.id, SESSION_RUNNER_V2_CAPABILITY),
        pause: this.supportsCapability(server.id, SESSION_RUNNER_PAUSE_CAPABILITY),
        connected: this.#connections.stateFor(server.id) === "online",
      }));
  }

  readonly setSessionRunnerServer = Effect.fn("RemoteManager.setSessionRunnerServer")(
    function* (
      this: RemoteServerManager,
      serverId: string,
      enabled: boolean,
    ): Effect.fn.Return<void, RemoteWorkflowError> {
      if (serverId === LOCAL_SERVER_ID)
        return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.team.agentSettingsUnsupported")) });
      yield* this.#store.setSessionSharing(serverId, enabled);
      this.#emitChanged();
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /** The agents of this server may run commands here and copy files, only while the main switch is on. */
  readonly setRemoteComputerTerminal = Effect.fn("RemoteManager.setRemoteComputerTerminal")(
    function* (
      this: RemoteServerManager,
      serverId: string,
      enabled: boolean,
    ): Effect.fn.Return<void, RemoteWorkflowError> {
      if (serverId === LOCAL_SERVER_ID)
        return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.team.agentSettingsUnsupported")) });
      yield* this.#store.setTerminalSharing(serverId, enabled);
      this.#emitChanged();
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly setRemoteComputerServer = Effect.fn("RemoteManager.setRemoteComputerServer")(
    function* (
      this: RemoteServerManager,
      serverId: string,
      enabled: boolean,
    ): Effect.fn.Return<void, RemoteWorkflowError> {
      if (serverId === LOCAL_SERVER_ID)
        return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.team.agentSettingsUnsupported")) });
      yield* this.#store.setComputerSharing(serverId, enabled);
      this.#emitChanged();
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /** Whether the egress channel to a server must be open now: sharing is on and the server is connected. */
  browserEgressWanted(serverId: string): boolean {
    return (
      this.browserComputerSharing(serverId)?.sharing === true && this.#webrtcTransport?.isConnected(serverId) === true
    );
  }

  /** Turning sharing on also adds this member's computer to the proxies of the host. */
  readonly setBrowserComputerSharing = Effect.fn("RemoteManager.setBrowserComputerSharing")(
    function* (
      this: RemoteServerManager,
      serverId: string,
      sharing: boolean,
    ): Effect.fn.Return<void, RemoteWorkflowError, RemoteRequest> {
      if (this.browserComputerSharing(serverId) === null)
        return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.team.agentSettingsUnsupported")) });
      if (sharing)
        yield* RemoteRequest.use((service) =>
          service.request(serverId, BROWSER_PROXIES_ROUTES.computer, decodeBrowserProxyComputer, {
            method: "POST",
            body: {},
          }),
        );
      yield* this.#store.setBrowserEgress(serverId, sharing);
      this.#emitChanged();
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly startEventConnections = Effect.fn("RemoteManager.startEventConnections")(function* (
    this: RemoteServerManager,
  ) {
    this.#computerActivity?.start();
    yield* this.#events.start();
  }).bind(this);

  readonly refreshRuntimeSnapshots = Effect.fn("RemoteManager.refreshRuntimeSnapshots")(function* (
    this: RemoteServerManager,
  ) {
    yield* this.#events.refreshRuntimeSnapshots();
  }).bind(this);

  select(serverId: string, { save = true } = {}): Effect.Effect<ServerSummary[], RemoteWorkflowError> {
    return this.#owned(this.#selections.withPermit(Effect.uninterruptible(this.#selectEffect(serverId, save))));
  }

  readonly #selectEffect = Effect.fn("RemoteManager.select")(function* (
    this: RemoteServerManager,
    serverId: string,
    save: boolean,
  ) {
    const server = this.#store.find(serverId);
    if (serverId !== LOCAL_SERVER_ID && (!server || !this.#belongsToAccount(server, this.#copyAccount())))
      return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.serverNotFound")) });
    if (save) {
      const previousSelection = this.#store.selection;
      const selectionRevision = this.#store.setActiveServerId(serverId);
      this.#events.syncScopes();
      yield* this.#store.persist().pipe(
        Effect.tapError(() =>
          Effect.sync(() => {
            if (this.#store.activeServerRevision === selectionRevision) {
              this.#store.restoreSelection(previousSelection);
              this.#events.syncScopes();
            }
          }),
        ),
      );
      this.#emitChanged();
    }
    yield* this.startEventConnections();
    if (this.#connections.hostedSleepFor(serverId) === "sleeping") yield* this.#wakeHostedServer(serverId);
    else {
      if (this.#events.isHostOffline(serverId)) yield* this.#checkHostedServer(serverId, true);
      // A host that dropped recently waits on its reconnect backoff, up to minutes. Without this the
      // selected server showed "Connecting" until that timer fired.
      yield* this.#events.retryNow(serverId);
    }
    return this.list();
  });

  // No duration mutes until the user unmutes.

  readonly setMuted = Effect.fn("RemoteManager.setMuted")(
    function* (
      this: RemoteServerManager,
      serverId: string,
      muted: boolean,
      durationMs?: number,
    ): Effect.fn.Return<ServerSummary[], RemoteWorkflowError, RemoteRequest> {
      yield* this.#store.setMuted(serverId, muted, durationMs === undefined ? null : Date.now() + durationMs);
      this.#scheduleMuteExpiry();
      this.#emitChanged();
      return this.list();
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly setNotificationLevel = Effect.fn("RemoteManager.setNotificationLevel")(
    function* (
      this: RemoteServerManager,
      serverId: string,
      level: ServerNotificationLevel,
    ): Effect.fn.Return<ServerSummary[], RemoteWorkflowError, RemoteRequest> {
      // The level of this computer stays as the fallback for a server that cannot keep the user's level.
      yield* this.#store.setNotificationLevel(serverId, level);
      if (serverId === LOCAL_SERVER_ID && this.#localLevels) {
        yield* this.#localLevels.setServer(level).pipe(Effect.mapError((cause) => new RemoteWorkflowError({ cause })));
      } else if (
        serverId !== LOCAL_SERVER_ID &&
        this.supportsCapability(serverId, AGENT_NOTIFICATION_LEVELS_CAPABILITY)
      ) {
        const snapshot = yield* this.request(
          serverId,
          AGENT_NOTIFICATION_LEVELS_ROUTES.server,
          decodeAgentNotificationLevelsFromHost,
          { method: "POST", body: { level } },
        );
        this.#syncedLevels.set(serverId, snapshot);
      }
      this.#emitChanged();
      return this.list();
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  // The rail shows a muted server until its timed mute ends, so the end has to reach the renderer as a
  // change. One timer covers the earliest end; each run schedules the next one.
  #scheduleMuteExpiry(): void {
    if (this.#muteExpiryTimer) clearTimeout(this.#muteExpiryTimer);
    this.#muteExpiryTimer = null;
    const expiry = this.#store.nextMuteExpiry();
    if (expiry === null) return;
    // setTimeout overflows above 2^31-1 ms; a later run reschedules until the end is reached.
    const delay = Math.min(Math.max(expiry - Date.now(), 0) + 1, 2_147_483_647);
    this.#muteExpiryTimer = setTimeout(() => {
      this.#scheduleMuteExpiry();
      this.#emitChanged();
    }, delay);
    this.#muteExpiryTimer.unref?.();
  }

  readonly reorder = Effect.fn("RemoteManager.reorder")(
    function* (
      this: RemoteServerManager,
      serverIds: string[],
    ): Effect.fn.Return<ServerSummary[], RemoteWorkflowError, RemoteRequest> {
      if (yield* this.#store.reorder(serverIds)) this.#emitChanged();
      return this.list();
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly join = Effect.fn("RemoteManager.join")(
    function* (
      this: RemoteServerManager,
      input: JoinServerInput,
      select = true,
    ): Effect.fn.Return<ServerSummary, RemoteWorkflowError, RemoteRequest> {
      const transport = this.#webrtcTransport;

      const invite = yield* remoteDecode(() => this.#parseInvite(input.inviteUrl));
      if (transport && !isLocalDevelopmentApi(invite.apiUrl)) {
        const preview = yield* transport.previewInvite(invite.token);
        if (preview.hostId !== invite.serverId)
          return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.inviteHostMismatch")) });
        const publicKey = preview.devicePublicKey;
        const hostFingerprint = publicKey ? yield* remoteDecode(() => fingerprint(publicKey)) : "";
        // The invitation names the key that the host had when it made the invitation. A signed handover
        // chain from that key to the current one keeps the invitation valid after a key rotation.
        if (
          !publicKey ||
          (hostFingerprint !== invite.fingerprint &&
            !(yield* followHostKeyHandovers({
              hostId: invite.serverId,
              trustedFingerprint: invite.fingerprint,
              advertisedPublicKey: publicKey,
              handovers: preview.keyHandovers,
              verify: verifyHostKeySignature,
            })))
        ) {
          return yield* new RemoteWorkflowError({
            cause: new Error(sourceText("error.remote.inviteIdentityMismatch")),
          });
        }
        const accepted = yield* transport.acceptInvite(invite.token);
        if (accepted.hostId !== invite.serverId)
          return yield* new RemoteWorkflowError({
            cause: new Error(sourceText("error.remote.inviteAcceptedOtherHost")),
          });
        yield* this.#store.unhideHost(accepted.hostId);
        yield* this.#syncWebRtcHosts();
        const synchronized = this.#store.find(accepted.hostId);
        if (!synchronized || synchronized.fingerprint !== hostFingerprint) {
          return yield* new RemoteWorkflowError({
            cause: new Error(sourceText("error.remote.inviteIdentityChanged")),
          });
        }
        // The identity checked out, so an entry for this host that this build could not read is now
        // superseded. `#syncWebRtcHosts` above deliberately kept it -- reconciliation is not a join.
        yield* this.#store.retireUnreadable(accepted.hostId);
        if (select) this.#store.setActiveServerId(accepted.hostId);
        this.#connections.setState(accepted.hostId, "connecting");
        yield* this.#store.persist();
        yield* transport.connect(accepted.hostId);
        this.#emitChanged();
        return yield* remoteDecode(() => requiredServerSummary(this.list(), accepted.hostId));
      }
      const verifiedIdentity = yield* this.#client.verifyIdentity(invite.apiUrl, invite.serverId, invite.fingerprint);
      const accountTicket = yield* this.#centralAccount
        .createTeamAuthTicket(invite.serverId)
        .pipe(toRemoteWorkflowError);
      const result = yield* requestJson(invite.apiUrl, TEAM_API_ROUTES.join.account, decodeJoinResult, {
        method: "POST",
        body: {
          inviteToken: invite.token,
          accountTicket,
        },
        ...this.#client.requestProtocol(verifiedIdentity.compatibility),
      }).pipe(
        Effect.mapError(
          (failure) =>
            new RemoteWorkflowError({
              cause:
                failure instanceof RemoteRequestError || failure instanceof RemoteProtocolError
                  ? failure
                  : failure.cause,
            }),
        ),
      );
      const stored: StoredRemoteServer = {
        id: invite.serverId,
        name: verifiedIdentity.serverName,
        apiUrl: invite.apiUrl,
        fingerprint: invite.fingerprint,
        publicKey: verifiedIdentity.publicKey,
        username: this.#centralAccount.getEmail().trim().toLowerCase(),
        encryptedToken: yield* remoteDecode(() => this.#store.sealToken(result.sessionToken)),
        remoteDesktopAvailable: false,
        logoVersion: verifiedIdentity.logoVersion,
        role: result.member.role,
      };
      this.#connections.setCompatibility(stored.id, verifiedIdentity.compatibility);
      this.#connections.clearIssue(stored.id);
      this.#connections.setState(stored.id, "online");
      // Probed before the server is stored, not after: a probe that fails outright now leaves the list
      // as it was, instead of an entry that is in memory but was never written.
      stored.remoteDesktopAvailable = yield* this.#client.probeRemoteDesktop(stored);
      yield* this.#store.adopt(stored, select);
      this.#events.syncScopes();
      this.#emitChanged();
      yield* this.#events.restart(stored.id, true);
      return yield* remoteDecode(() => requiredServerSummary(this.list(), stored.id));
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly connectDevelopmentServer = Effect.fn("RemoteManager.connectDevelopmentServer")(
    function* (
      this: RemoteServerManager,
      input: DevelopmentRemoteServerConnection,
    ): Effect.fn.Return<ServerSummary, RemoteWorkflowError, RemoteRequest> {
      // A published dev host answers over WebRTC, and that membership belongs to an account the
      // control plane keeps across restarts. The technical member this connection carries does not:
      // publishing reconciles it away, so adopting an HTTP entry over the WebRTC one -- same host, so
      // same id -- would replace a working server with one the host answers 401 to. The host role
      // writes the file either way; which of the two connections wins is decided here.
      const adopted = this.#store.find(input.serverId);
      if (adopted?.transport === "webrtc-v2")
        return yield* remoteDecode(() => requiredServerSummary(this.list(), input.serverId));
      const verifiedIdentity = yield* this.#client.verifyIdentity(input.apiUrl, input.serverId, input.fingerprint);
      if (verifiedIdentity.publicKey !== input.publicKey || verifiedIdentity.serverName !== input.serverName) {
        return yield* new RemoteWorkflowError({ cause: new Error("The local development server identity changed.") });
      }
      const stored: StoredRemoteServer = {
        id: input.serverId,
        name: input.serverName,
        apiUrl: input.apiUrl,
        fingerprint: input.fingerprint,
        publicKey: input.publicKey,
        username: input.username,
        encryptedToken: yield* remoteDecode(() => this.#store.sealToken(input.sessionToken)),
        remoteDesktopAvailable: false,
        logoVersion: verifiedIdentity.logoVersion,
        role: input.role ?? "member",
      };
      this.#connections.setCompatibility(stored.id, verifiedIdentity.compatibility);
      this.#connections.clearIssue(stored.id);
      this.#connections.setState(stored.id, "online");
      // Probed before the server is stored, not after: a probe that fails outright now leaves the list
      // as it was, instead of an entry that is in memory but was never written.
      stored.remoteDesktopAvailable = yield* this.#client.probeRemoteDesktop(stored);
      yield* this.#store.adopt(stored);
      this.#events.syncScopes();
      this.#emitChanged();
      yield* this.#events.restart(stored.id, true);
      return yield* remoteDecode(() => requiredServerSummary(this.list(), stored.id));
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /** Called by the local servers before they start, so that the directory sync keeps their entries. */
  setThisComputerServers(serverIds: Iterable<string>): void {
    this.#thisComputerServers = new Set(serverIds);
    this.#emitChanged();
  }

  /**
   * Before a server is registered, or while the app is signed out, its members and invitations stay
   * with the server's own Team API, which lists its owner without an account.
   */
  setRegisteredThisComputerServers(serverIds: Iterable<string>): void {
    this.#registeredThisComputerServers = new Set(serverIds);
  }

  setThisComputerMembersListener(listener: (serverId: string) => void): void {
    this.#thisComputerMembersChanged = listener;
  }

  /**
   * The child cannot read the account directory, so a change made here must reach it. Also after a
   * failure: the account service can have changed the member before a later step failed.
   */
  #membersChanged(serverId: string): Effect.Effect<void> {
    return Effect.sync(() => {
      if (this.#thisComputerServers.has(serverId)) this.#thisComputerMembersChanged(serverId);
    });
  }

  /**
   * A local server that started: it proves the key pinned when it was made, then this app logs in as
   * its owner. A new session at each start, so no session can expire while the server runs.
   */
  readonly attachLocalServer = Effect.fn("RemoteManager.attachLocalServer")(
    function* (
      this: RemoteServerManager,
      input: LocalServerAttachInput,
    ): Effect.fn.Return<ServerSummary, RemoteWorkflowError, RemoteRequest> {
      const verifiedIdentity = yield* this.#client.verifyIdentity(input.apiUrl, input.serverId, input.fingerprint);
      if (verifiedIdentity.publicKey !== input.publicKey)
        return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.identityNotVerified")) });
      const result = yield* requestJson(input.apiUrl, TEAM_API_ROUTES.auth.login, decodeJoinResult, {
        method: "POST",
        body: { username: input.username, password: input.password },
        ...this.#client.requestProtocol(verifiedIdentity.compatibility),
      }).pipe(
        Effect.mapError(
          (failure) =>
            new RemoteWorkflowError({
              cause:
                failure instanceof RemoteRequestError || failure instanceof RemoteProtocolError
                  ? failure
                  : failure.cause,
            }),
        ),
      );
      const stored: StoredRemoteServer = {
        id: input.serverId,
        name: verifiedIdentity.serverName,
        apiUrl: input.apiUrl,
        fingerprint: input.fingerprint,
        publicKey: input.publicKey,
        username: input.username,
        encryptedToken: yield* remoteDecode(() => this.#store.sealToken(result.sessionToken)),
        remoteDesktopAvailable: false,
        logoVersion: verifiedIdentity.logoVersion,
        role: result.member.role,
      };
      this.#connections.setCompatibility(stored.id, verifiedIdentity.compatibility);
      this.#connections.clearIssue(stored.id);
      this.#connections.setState(stored.id, "online");
      yield* this.#store.attachLocal(stored);
      this.#events.syncScopes();
      this.#emitChanged();
      yield* this.#events.restart(stored.id, true);
      return yield* remoteDecode(() => requiredServerSummary(this.list(), stored.id));
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /**
   * A local server stopped (`forget` false) or was deleted (`forget` true). A stopped one keeps its
   * slot, but not its port or its session: another process can take the port before the next start.
   */
  readonly detachLocalServer = Effect.fn("RemoteManager.detachLocalServer")(
    function* (
      this: RemoteServerManager,
      serverId: string,
      forget: boolean,
    ): Effect.fn.Return<void, RemoteWorkflowError> {
      const current = this.#store.find(serverId);
      if (!current) return;
      this.#clearServerConnectionState(serverId);
      if (forget) {
        this.#forgetSavedCopies(serverId);
        yield* this.#store.remove(serverId);
      } else {
        const encryptedToken = yield* remoteDecode(() => this.#store.sealToken(""));
        yield* this.#store.attachLocal({ ...current, apiUrl: STOPPED_LOCAL_SERVER_URL, encryptedToken });
        this.#connections.setState(serverId, "offline");
        this.#events.suspendReconnect(serverId);
      }
      this.#emitChanged();
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly previewInvite = Effect.fn("RemoteManager.previewInvite")(
    function* (
      this: RemoteServerManager,
      input: JoinServerInput,
    ): Effect.fn.Return<InvitePreview, RemoteWorkflowError, RemoteRequest> {
      const transport = this.#webrtcTransport;

      const invite = yield* remoteDecode(() => this.#parseInvite(input.inviteUrl));
      if (transport && !isLocalDevelopmentApi(invite.apiUrl)) {
        const preview = yield* transport.previewInvite(invite.token);
        if (preview.hostId !== invite.serverId)
          return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.inviteHostMismatch")) });
        const publicKey = preview.devicePublicKey;
        if (!publicKey || (yield* remoteDecode(() => fingerprint(publicKey))) !== invite.fingerprint) {
          return yield* new RemoteWorkflowError({
            cause: new Error(sourceText("error.remote.inviteIdentityMismatch")),
          });
        }
        return {
          serverId: preview.hostId,
          serverName: preview.hostName,
          apiHostname: new URL(invite.apiUrl).hostname,
          role: preview.role,
          expiresAt: new Date(preview.expiresAt).toISOString(),
          emailBound: preview.emailBound,
          permanent: preview.permanent,
        };
      }
      const identity = yield* this.#client.verifyIdentity(invite.apiUrl, invite.serverId, invite.fingerprint);
      const preview = yield* requestJson(invite.apiUrl, TEAM_API_ROUTES.join.invitationPreview, decodeInvitePreview, {
        method: "POST",
        body: { inviteToken: invite.token },
        ...this.#client.requestProtocol(identity.compatibility),
      }).pipe(
        Effect.mapError(
          (failure) =>
            new RemoteWorkflowError({
              cause:
                failure instanceof RemoteRequestError || failure instanceof RemoteProtocolError
                  ? failure
                  : failure.cause,
            }),
        ),
      );
      return {
        serverId: invite.serverId,
        serverName: identity.serverName,
        apiHostname: new URL(invite.apiUrl).hostname,
        ...preview,
      };
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly login = Effect.fn("RemoteManager.login")(
    function* (
      this: RemoteServerManager,
      input: LoginServerInput,
    ): Effect.fn.Return<ServerSummary, RemoteWorkflowError, RemoteRequest> {
      const server = yield* remoteDecode(() => this.#store.require(input.serverId));
      this.#connections.setState(server.id, "connecting");
      this.#emitChanged();
      const attempt0 = yield* Effect.gen({ self: this }, function* () {
        const identity = yield* this.#client.verifyIdentity(server.apiUrl, server.id, server.fingerprint);
        const accountTicket = yield* this.#centralAccount.createTeamAuthTicket(server.id).pipe(toRemoteWorkflowError);
        const result = yield* requestJson(server.apiUrl, TEAM_API_ROUTES.auth.account, decodeJoinResult, {
          method: "POST",
          body: { accountTicket },
          ...this.#client.requestProtocol(identity.compatibility),
        }).pipe(
          Effect.mapError(
            (failure) =>
              new RemoteWorkflowError({
                cause:
                  failure instanceof RemoteRequestError || failure instanceof RemoteProtocolError
                    ? failure
                    : failure.cause,
              }),
          ),
        );
        this.#connections.setCompatibility(server.id, identity.compatibility);
        this.#connections.clearIssue(server.id);
        const signedIn = yield* this.#store.update(server.id, {
          username: this.#centralAccount.getEmail().trim().toLowerCase(),
          role: result.member.role,
          encryptedToken: yield* remoteDecode(() => this.#store.sealToken(result.sessionToken)),
          name: identity.serverName,
          logoVersion: identity.logoVersion,
        });
        this.#connections.setState(server.id, "online");
        // The stream restarts before the probe, not after. `restart(id, true)` lifts the suspension a
        // previous failure left, and opening the socket clears the recorded issue -- so with the probe
        // first, a host answering the capabilities route with something no build can read had its
        // protocol failure wiped by the restart that followed it, and the sign-in ended online. Last
        // writer wins, so the probe has to be the last writer.
        yield* this.#events.restart(server.id, true);
        // The probe authenticates with the session token this sign-in just replaced, so it has to run
        // against the stored server rather than the one `login` was handed. It is also the one step
        // here that may not fail the sign-in: the credentials are already on disk and the user is
        // signed in, so letting a screen-sharing probe reject `login` would report a failure that did
        // not happen and leave the server in `error` with a working token. The flag keeps its previous
        // value and `#refreshRemoteDesktop` corrects it later.
        if (signedIn) {
          // Best effort in both halves. The probe may not reject the sign-in, and neither may writing
          // its answer: the session token is already on disk, so a failure here would report a
          // sign-in that did not fail and leave the server in `error` with working credentials. A
          // probe that rejects leaves the flag untouched; a write that fails leaves the new flag in
          // memory and off disk, which is what every store mutation does and is the direction that
          // keeps the token this sign-in just minted usable.
          yield* this.#client.probeRemoteDesktop(signedIn).pipe(
            Effect.flatMap((remoteDesktopAvailable) => this.#store.update(server.id, { remoteDesktopAvailable })),
            Effect.catch(() => Effect.void),
          );
        }
      }).pipe(Effect.result);
      if (Result.isFailure(attempt0)) {
        const error = attempt0.failure.cause;
        this.#connections.reportError(server.id, error, "error");
        return yield* new RemoteWorkflowError({ cause: error });
      }
      this.#emitChanged();
      return yield* remoteDecode(() => requiredServerSummary(this.list(), server.id));
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly retryConnection = Effect.fn("RemoteManager.retryConnection")(
    function* (
      this: RemoteServerManager,
      serverId: string,
    ): Effect.fn.Return<ServerSummary, RemoteWorkflowError, RemoteRequest> {
      const transport = this.#webrtcTransport;

      const server = yield* remoteDecode(() => this.#store.require(serverId));
      if (
        this.#connections.hostedSleepFor(serverId) === "sleeping" ||
        this.#connections.statusFor(serverId).hostedIssue
      ) {
        this.#clearHostedStart(serverId);
        this.#hostedStartExpired.delete(serverId);
        yield* this.#wakeHostedServer(serverId);
      }
      const blockedState = this.#connections.hasIssue(serverId)
        ? (this.#connections.stateFor(serverId) ?? "error")
        : "error";
      // A Retry after a failed read also comes here for a server that reads online (#5912). The server
      // stays online while the check runs. Only a host that does not answer replaces the connection.
      const online = this.#connections.stateFor(serverId) === "online" && !this.#connections.hasIssue(serverId);
      const attempt1 = yield* Effect.gen({ self: this }, function* () {
        if (server.transport === "webrtc-v2") {
          if (!transport)
            return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.webRtcUnavailable")) });
          // The user retrying is what lifts the suspension a protocol or credential failure left
          // behind. Without this the connection comes up and the next disconnect never reconnects,
          // because `scheduleReconnect` still sees the host paused -- the HTTPS arm below gets the
          // same reset from `restart(serverId, true)`.
          this.#events.resumeReconnect(serverId);
          if (!online || !transport.isConnected(serverId)) {
            this.#connections.setState(serverId, "connecting");
            this.#emitChanged();
          }
          yield* transport.retry(serverId);
          // The `connected` handler is what turns that "connecting" back into "online", and a host
          // that was already connected raises no such event -- the session it would announce is the
          // one still running. Retrying a host whose channel had never actually dropped therefore
          // left it reading as reconnecting until it next went offline for real.
          if (this.#connections.stateFor(serverId) === "connecting" && transport.isConnected(serverId)) {
            // The same session continues, so the host does not send its restart state again.
            const hostRestart = this.#connections.hostRestartFor(serverId);
            this.#connections.markConnected(serverId);
            this.#connections.setHostRestart(serverId, hostRestart);
            this.#emitChanged();
          }
          return yield* remoteDecode(() => requiredServerSummary(this.list(), serverId));
        }
        // The check is for a WebRTC connection. An online HTTPS server keeps its state and event stream.
        if (online) return yield* remoteDecode(() => requiredServerSummary(this.list(), serverId));
        this.#connections.setState(serverId, "connecting");
        this.#emitChanged();
        yield* this.#client.ensureCompatibility(server, true);
        yield* this.#events.restart(serverId, true);
      }).pipe(Effect.result);
      if (Result.isFailure(attempt1)) {
        const error = attempt1.failure.cause;
        this.#connections.reportError(serverId, error, blockedState);
        // A failed check can leave the old event socket open. Replace it so a later
        // successful connection can restore the state, with the existing backoff.
        if (!this.#events.isReconnectSuspended(serverId)) yield* this.#events.restart(serverId);
        return yield* new RemoteWorkflowError({ cause: error });
      } else if (attempt1.success !== undefined) return attempt1.success;
      return yield* remoteDecode(() => requiredServerSummary(this.list(), serverId));
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly remove = Effect.fn("RemoteManager.remove")(
    function* (
      this: RemoteServerManager,
      serverId: string,
    ): Effect.fn.Return<void, RemoteWorkflowError, RemoteRequest> {
      const transport = this.#webrtcTransport;

      if (serverId === LOCAL_SERVER_ID)
        return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.localServerRemove")) });
      const server = this.#store.find(serverId);
      if (server?.transport === "webrtc-v2") {
        if (!transport)
          return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.webRtcUnavailable")) });
        // An owner cannot leave their own host. The owner removes it from the account service, so the
        // next directory sync on each device of each member does not list it again.
        if (server.role === "owner") yield* transport.removeOwnedHost(serverId);
        else yield* transport.leaveHost(serverId);
        yield* transport.disconnect(serverId).pipe(Effect.catch(() => Effect.void));
      } else if (server && this.#connections.compatibilityFor(serverId)?.negotiatedProtocol) {
        // An HTTP host with `member-leave-v1` removes the membership as an admin removal does. An
        // older host has no such route, so logging out is the most it can do: this computer's token
        // stops working, and the membership stays for an admin to remove. Only a host that has already
        // answered the negotiation is asked, so leaving never waits for one still being negotiated,
        // and a failure is ignored, as the WebRTC disconnect is: a host that is gone for good must not
        // keep the server in the list.
        const path = this.supportsCapability(serverId, TEAM_MEMBER_LEAVE_CAPABILITY)
          ? TEAM_API_ROUTES.team.leave
          : TEAM_API_ROUTES.auth.logout;
        yield* this.request(serverId, path, decodeVoid, { method: "POST" }).pipe(Effect.catch(() => Effect.void));
      }
      this.#clearServerConnectionState(serverId);
      this.#forgetSavedCopies(serverId);
      yield* this.#store.remove(serverId);
      this.#emitChanged();
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /**
   * A wake request started this hosted server: show that it starts, and reconnect each few seconds
   * until it answers. The account client calls it for each wake, also one from settings, with the reply.
   */
  hostedServerStarting(serverId: string, server?: Parameters<typeof hostedStartStep>[0]): void {
    if (this.#stopping || !this.#store.has(serverId) || this.#connections.stateFor(serverId) === "online") return;
    this.#hostedStartRevision.set(serverId, (this.#hostedStartRevision.get(serverId) ?? 0) + 1);
    if (this.#connections.statusFor(serverId).hostedIssue === "plan_ended") this.#events.resumeReconnect(serverId);
    // Automatic wakes stop after an expired start, so this wake came from the user.
    this.#hostedStartExpired.delete(serverId);
    this.#connections.setHostedIssue(serverId, null);
    if (!this.#hostedStartAt.has(serverId)) {
      this.#hostedStartAt.set(serverId, Date.now());
      this.#scheduleHostedStartRead(serverId);
    }
    this.#events.setHostStarting(serverId, true);
    // Signal holds the next attempt until the host connects, so the connection starts at once.
    this.#webrtcTransport?.setWaitForHost(serverId, true);
    const sleepChanged = this.#connections.setHostedSleep(serverId, "waking");
    const step = (server && hostedStartStep(server)) ?? this.#connections.statusFor(serverId).hostedStart?.step;
    if (this.#applyHostedStartStep(serverId, step ?? "machine") || sleepChanged) this.#emitChanged();
  }

  /**
   * The client waits while the account server reports that the server starts. Only Pokebots on a running
   * machine has a time limit, `HOSTED_HOST_READY_LIMIT_MS`. Answers whether the visible step changed.
   */
  #applyHostedStartStep(serverId: string, step: HostedServerStartStep): boolean {
    const startedAt = this.#hostedStartAt.get(serverId);
    if (startedAt === undefined) return false;
    if (step !== "openbot") this.#hostedRunningSince.delete(serverId);
    else if (!this.#hostedRunningSince.has(serverId)) this.#hostedRunningSince.set(serverId, Date.now());
    const runningSince = this.#hostedRunningSince.get(serverId);
    if (runningSince !== undefined && Date.now() - runningSince >= HOSTED_HOST_READY_LIMIT_MS) {
      this.#expireHostedStart(serverId);
      return false;
    }
    return this.#connections.setHostedStart(serverId, { step, startedAt });
  }

  #scheduleHostedStartRead(serverId: string): void {
    clearTimeout(this.#hostedStartTimers.get(serverId));
    this.#hostedStartTimers.set(
      serverId,
      setTimeout(() => {
        this.#hostedStartTimers.delete(serverId);
        Effect.runFork(
          Effect.forkIn(
            this.#owned(this.#readHostedStart(serverId)).pipe(Effect.catch(() => Effect.void)),
            this.#scope,
          ),
        );
      }, HOSTED_START_POLL_MS),
    );
  }

  readonly #readHostedStart = Effect.fn("RemoteManager.readHostedStart")(function* (
    this: RemoteServerManager,
    serverId: string,
  ) {
    const hosted = this.#hostedServers;
    if (!hosted || this.#stopping || !this.#hostedStartAt.has(serverId)) return;
    const revision = this.#hostedStartRevision.get(serverId) ?? 0;
    const status = yield* hosted.status(serverId).pipe(Effect.catch(() => Effect.succeed(null)));
    if (this.#stopping || !this.#hostedStartAt.has(serverId) || this.#connections.stateFor(serverId) === "online")
      return;
    // A late wake reply can start a server after its removal cleared the start state but before the
    // store dropped it. Nothing else ends that start, and it hides the next start of the same id.
    if (!this.#store.has(serverId)) {
      this.#clearHostedStart(serverId);
      this.#events.setHostStarting(serverId, false);
      this.#connections.setHostedSleep(serverId, null);
      return;
    }
    // A wake during the read changed the start. Its state is read again later.
    if ((this.#hostedStartRevision.get(serverId) ?? 0) !== revision) {
      this.#scheduleHostedStartRead(serverId);
      return;
    }
    // A failed read is also a reason the host is offline. The client reads again, up to a limit.
    const failedReads = status ? 0 : (this.#hostedFailedReads.get(serverId) ?? 0) + 1;
    this.#hostedFailedReads.set(serverId, failedReads);
    if (failedReads >= HOSTED_START_FAILED_READS) {
      this.#expireHostedStart(serverId);
      return;
    }
    const step = status && !status.sleeping ? hostedStartStep(status) : null;
    if (status && !step) {
      this.#clearHostedStart(serverId);
      this.#events.setHostStarting(serverId, false);
      if (status.sleeping) {
        this.#connections.setHostedSleep(serverId, "sleeping");
      } else {
        this.#connections.setHostedSleep(serverId, null);
        this.#connections.setHostedIssue(serverId, status.error === "plan_ended" ? "plan_ended" : "wake_failed");
        if (status.error === "plan_ended") this.#events.suspendReconnect(serverId);
      }
      this.#emitChanged();
      return;
    }
    // A wake starts a stopped server, and sends a refused start again when its delay ends.
    if (step === "provider_limit" || status?.state === "stopped")
      yield* Effect.forkIn(hosted.wake(serverId).pipe(Effect.ignore), this.#scope);
    if (step && this.#applyHostedStartStep(serverId, step)) this.#emitChanged();
    if (this.#hostedStartAt.has(serverId)) this.#scheduleHostedStartRead(serverId);
  });

  #wakeHostedServer(serverId: string): Effect.Effect<void> {
    const hosted = this.#hostedServers;
    if (!hosted || this.#stopping || this.#hostedWakePending.has(serverId)) return Effect.void;
    this.#hostedWakePending.add(serverId);
    const revision = this.#hostedStartRevision.get(serverId) ?? 0;
    const failed = (issue: HostedServerIssue = "wake_failed") => {
      if (
        this.#stopping ||
        !this.#store.has(serverId) ||
        this.#connections.stateFor(serverId) === "online" ||
        (this.#hostedStartRevision.get(serverId) ?? 0) !== revision
      )
        return;
      this.#clearHostedStart(serverId);
      this.#connections.setHostedSleep(serverId, null);
      this.#connections.setHostedIssue(serverId, issue);
      if (issue === "plan_ended") this.#events.suspendReconnect(serverId);
      this.#emitChanged();
    };
    this.#connections.setHostedSleep(serverId, "waking");
    this.#emitChanged();
    return Effect.forkIn(
      this.#owned(
        hosted.wake(serverId).pipe(
          Effect.tap((server) =>
            Effect.sync(() => {
              if (WAKE_RECONNECT_STATES.has(server.state)) this.hostedServerStarting(serverId);
              else failed();
            }),
          ),
          Effect.catch((failure) =>
            Effect.sync(() =>
              failed(isDynamicRecord(failure.cause) && failure.cause.status === 402 ? "plan_ended" : "wake_failed"),
            ),
          ),
          Effect.ensuring(Effect.sync(() => this.#hostedWakePending.delete(serverId))),
        ),
      ),
      this.#scope,
    ).pipe(Effect.asVoid);
  }

  #checkHostedServer(serverId: string, wake: boolean): Effect.Effect<void> {
    return Effect.forkIn(
      this.#owned(this.#checkHostedServerEffect(serverId, wake).pipe(Effect.catch(() => Effect.void))),
      this.#scope,
    ).pipe(Effect.asVoid);
  }

  readonly #checkHostedServerEffect = Effect.fn("RemoteManager.checkHostedServer")(function* (
    this: RemoteServerManager,
    serverId: string,
    wake: boolean,
  ) {
    const hosted = this.#hostedServers;
    if (!hosted) return;
    const revision = this.#hostedStartRevision.get(serverId) ?? 0;
    const availability = yield* hosted.unavailable(serverId, wake);
    if (
      this.#stopping ||
      this.#hostedWakePending.has(serverId) ||
      (this.#hostedStartRevision.get(serverId) ?? 0) !== revision
    )
      return;
    // A later wake or connection owns the current state.
    if (availability === "waking" || this.#hostedStartAt.has(serverId) || !this.#store.has(serverId)) return;
    if (this.#connections.stateFor(serverId) === "online") return;
    this.#connections.setHostedSleep(serverId, availability === "sleeping" ? "sleeping" : null);
    if (availability === "ended") {
      this.#connections.setHostedIssue(serverId, "plan_ended");
      this.#events.suspendReconnect(serverId);
    }
    this.#emitChanged();
  });

  /** A hosted server starts after a wake request, so a missed connection is not news until the start ends. */
  #awaitsHostedStart(serverId: string): boolean {
    return this.#hostedStartAt.has(serverId);
  }

  #clearHostedStart(serverId: string): void {
    clearTimeout(this.#hostedStartTimers.get(serverId));
    this.#hostedStartTimers.delete(serverId);
    this.#hostedStartAt.delete(serverId);
    this.#hostedRunningSince.delete(serverId);
    this.#hostedFailedReads.delete(serverId);
    this.#connections.setHostedStart(serverId, null);
    this.#webrtcTransport?.setWaitForHost(serverId, false);
  }

  #expireHostedStart(serverId: string): void {
    this.#clearHostedStart(serverId);
    if (!this.#store.has(serverId) || this.#connections.stateFor(serverId) === "online") return;
    this.#hostedStartExpired.add(serverId);
    this.#events.setHostStarting(serverId, false);
    this.#connections.setHostedSleep(serverId, null);
    this.#connections.setHostedIssue(serverId, "start_timeout");
    this.#emitChanged();
  }

  #clearServerConnectionState(serverId: string): void {
    this.#plannedRestarts.end(serverId);
    this.#hostRestartAway.delete(serverId);
    this.#hostedStartRevision.set(serverId, (this.#hostedStartRevision.get(serverId) ?? 0) + 1);
    this.#clearHostedStart(serverId);
    this.#hostedStartExpired.delete(serverId);
    this.#events.forget(serverId);
    this.#refresh.forget(serverId);
    this.#workspaceBootstrap.delete(serverId);
    this.#workspaceBootstrapInFlight.delete(serverId);
    this.#memberChatColorsRead.delete(serverId);
    this.#connections.forget(serverId);
    this.#client.forget(serverId);
    this.#presence.forget(serverId);
    this.#attachments.forget(serverId);
    this.#attachmentPreviews.forget(serverId);
    this.#attachmentPosters.forget(serverId);
    this.#media.forget(serverId);
  }

  /**
   * Deletes the copies of the pictures and chats of a server that leaves the list. A server that stops
   * or changes its transport keeps them: they show its agents while it is offline.
   */
  #forgetSavedCopies(serverId: string): void {
    this.#freshness.forget(serverId);
    this.#background(this.#owned(this.#pictures.forget(serverId)));
    this.#background(this.#owned(this.#conversations.forget(serverId)));
  }

  /** The signed-in account, or null. A copy of a picture or a chat belongs to one account. */
  #copyAccount(): string | null {
    try {
      return this.#centralAccount.getEmail().trim().toLowerCase() || null;
    } catch {
      return null;
    }
  }

  /** Changes the saved chats as an event says: also a change that the user made on another device. */
  #followSavedChats(serverId: string, event: AgentEvent): void {
    if (event.type === "agents-changed") this.#keepSavedChatsOf(serverId, event.agents);
    else if (event.type === "agent-tasks-changed") this.#keepSavedThreadsOf(serverId, event);
    // The chat on show reads its page at once, and never sends this.
    else if (event.type === "conversation-invalidated")
      this.#freshness.changed(serverId, event.agentId, event.revision);
    // An older host sends the chat itself, with fewer messages than the copy can have.
    else if (event.type === "conversation")
      this.#freshness.changed(serverId, event.snapshot.agentId, event.snapshot.revision);
    else if (event.type === "agent-task-conversation") {
      const account = this.#copyAccount();
      const page = savedConversationPage(event.snapshot);
      if (!account || !page) return;
      const key = { account, serverId, agentId: page.agentId, taskId: event.taskId };
      this.#background(this.#conversations.update(key, page));
    }
  }

  #keepSavedChatsOf(serverId: string, agents: readonly { id: string }[]): void {
    this.#background(
      this.#conversations.keepAgents(
        serverId,
        agents.map((agent) => agent.id),
      ),
    );
  }

  /** `answer` has the side threads of one or more agents, from a request or an event. */
  #keepSavedThreadsOf(serverId: string, answer: unknown): void {
    for (const list of savedThreadLists(answer)) {
      if (list.complete) this.#background(this.#conversations.keepThreads(serverId, list.agentId, list.taskIds));
      else this.#conversations.forgetThreadList(serverId, list.agentId);
    }
  }

  #savedCopies(serverId: string): Effect.Effect<SavedCopyEntry[]> {
    const account = this.#copyAccount();
    if (!account) return Effect.succeed([]);
    return this.#conversations.copies(account, serverId).pipe(
      Effect.map((entries) =>
        entries.map(({ id, open }) => ({
          id,
          open: () => open().pipe(Effect.map((saved) => (saved ? savedCopy(saved.key.taskId, saved.page) : null))),
        })),
      ),
    );
  }

  #savedCopy(serverId: string, agentId: string): Effect.Effect<SavedCopy | null> {
    return this.readSavedConversationPage(agentId, null, serverId).pipe(
      Effect.map((page) => (page ? savedCopy(null, page) : null)),
    );
  }

  /** Asks for one message: its answer has the revision of the whole chat. */
  #savedCopyUnchanged(serverId: string, copy: SavedCopy): Effect.Effect<boolean, RemoteWorkflowError> {
    const { agentId, taskId, newestMessageId } = copy;
    if (taskId === null)
      return this.#hostRequest(
        serverId,
        `${TEAM_API_ROUTES.agent.conversationPage(agentId)}${pageQuery({ type: "latest" }, 1)}`,
        decodeConversationPageFromHost,
        { background: true },
      ).pipe(Effect.map((page) => page.threadId === copy.threadId && page.revision === copy.revision));
    // Without the route, or without a message to ask from, the thread itself is read.
    if (newestMessageId === null || !this.supportsCapability(serverId, AGENT_THREAD_PAGES_CAPABILITY))
      return Effect.succeed(false);
    return this.#hostRequest(serverId, AGENT_THREAD_PAGES_ROUTES.readOlder, decodeRemoteTaskPage, {
      method: "POST",
      body: { agentId, taskId, beforeMessageId: newestMessageId, limit: 1 },
      background: true,
    }).pipe(Effect.map(({ conversation }) => conversation.revision === copy.revision));
  }

  /** The live read of a chat, which also saves it. */
  #refreshSavedCopy(serverId: string, copy: SavedCopy): Effect.Effect<number, RemoteWorkflowError> {
    const { agentId, taskId } = copy;
    const read =
      taskId === null
        ? this.#hostRequest(
            serverId,
            `${TEAM_API_ROUTES.agent.conversationPage(agentId)}${pageQuery({ type: "latest" }, 50)}`,
            decodeConversationPageFromHost,
            { background: true },
          )
        : this.#hostRequest(serverId, AGENT_TASKS_ROUTES.read, decodeRemoteTaskConversation, {
            method: "POST",
            body: { agentId, taskId },
            background: true,
          });
    return read.pipe(Effect.map(({ revision }) => revision));
  }

  /**
   * One request to a host, which keeps the saved chats the same as the host: the newest page of a chat
   * becomes its copy, and a request that deletes messages deletes the copy. It is here, and not at each
   * caller, so a new caller of these routes cannot miss it. The refetch after an event also comes here.
   */
  #hostRequest<T>(
    serverId: string,
    path: string,
    decoder: ResponseDecoder<T>,
    init: RemoteRequestInit = {},
  ): Effect.Effect<T, RemoteWorkflowError> {
    const call = this.#client.request(serverId, path, decoder, init);
    const route = savedConversationRoute(path, init);
    if (!route)
      return call.pipe(
        Effect.tap((answer) =>
          Effect.sync(() => {
            const roster = savedConversationRoster(path, init.method, answer);
            if (roster) this.#background(this.#conversations.keepAgents(serverId, roster));
            else if (isThreadListRoute(path)) this.#keepSavedThreadsOf(serverId, answer);
          }),
        ),
      );
    const { agentId, taskId } = route;
    const forget = Effect.sync(() => {
      // A read that starts now must not join one from before the delete.
      this.#client.startNewChatReads(serverId);
      this.#background(this.#conversations.forgetAgent(serverId, agentId, taskId));
    });
    // Again after the answer, also after a failure: a read between the two can have the old messages,
    // and a request that failed here can be complete on the host.
    if (route.kind === "delete") return forget.pipe(Effect.andThen(call), Effect.ensuring(forget));
    return Effect.suspend(() => {
      const account = this.#copyAccount();
      if (!account) return call;
      const ticket = this.#conversations.ticket({ account, serverId, agentId, taskId: route.taskId });
      return call.pipe(
        Effect.tap((answer) =>
          Effect.sync(() => {
            const page = savedConversationPage(answer);
            if (page) this.#background(this.#conversations.save(ticket, page));
          }),
        ),
        // The host says that this chat is not there, or not for this person. Another failure keeps the copy.
        Effect.tapError(({ cause }) => (isMissingChat(cause) ? forget : Effect.void)),
      );
    });
  }

  /**
   * The saved newest page of a chat, or of a side thread, with no request to the host. Null when there
   * is none. It can be old, so the caller reads the live page too.
   */
  readSavedConversationPage(
    agentId: string,
    taskId: string | null,
    serverId: string,
  ): Effect.Effect<ConversationPage | null> {
    return Effect.suspend(() => {
      const account = this.#copyAccount();
      if (!account || !this.#store.has(serverId)) return Effect.succeed(null);
      return this.#conversations.read({ account, serverId, agentId, taskId });
    });
  }

  // The server comes first because every caller knows which one it means, and the decoder sits next
  // to the path it decodes. `init` is last and optional, so a plain GET reads as three arguments.

  request<T>(
    serverId: string,
    path: string,
    decoder: ResponseDecoder<T>,
    init: RemoteRequestInit = {},
  ): Effect.Effect<T, RemoteWorkflowError> {
    return this.#owned(RemoteRequest.use((service) => service.request(serverId, path, decoder, init))).pipe(
      Effect.withSpan("RemoteManager.request"),
    );
  }

  readonly duplicateAgent = Effect.fn("RemoteManager.duplicateAgent")(
    function* (
      this: RemoteServerManager,
      agentId: string,
      serverId = this.#store.activeServerId,
    ): Effect.fn.Return<DuplicateAgentResult, RemoteWorkflowError, RemoteRequest> {
      const duplicate = this.#duplicateIds([serverId, agentId]);
      return yield* this.request(
        serverId,
        TEAM_API_ROUTES.agent.duplicate(agentId),
        decodeDuplicateAgentResultFromHost,
        { method: "POST", body: { operationId: duplicate.id }, timeoutMs: REMOTE_DUPLICATION_TIMEOUT_MS },
      ).pipe(
        Effect.catch(({ cause: error }) =>
          Effect.suspend(() => {
            // The host refused the request, so it made no copy: a retry is a new duplicate.
            if (!(error instanceof RemoteRequestError && error.status >= 400 && error.status < 500)) duplicate.failed();
            return Effect.fail(new RemoteWorkflowError({ cause: error }));
          }),
        ),
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  listAgentConversationReads(
    serverId = this.#store.activeServerId,
  ): Effect.Effect<Record<string, ConversationReadState>, RemoteWorkflowError> {
    return this.request(serverId, TEAM_API_ROUTES.agents.conversationReads, decodeConversationReadStates);
  }

  readAgentConversation(
    agentId: string,
    serverId = this.#store.activeServerId,
  ): Effect.Effect<ConversationWithReadState, RemoteWorkflowError> {
    return this.request(serverId, TEAM_API_ROUTES.agent.conversation(agentId), decodeConversationWithReadState);
  }

  readAgentConversationPage(
    agentId: string,
    anchor: ConversationPageAnchor = { type: "latest" },
    limit = 50,
    serverId = this.#store.activeServerId,
  ): Effect.Effect<ConversationPage, RemoteWorkflowError> {
    const read = this.request(
      serverId,
      `${TEAM_API_ROUTES.agent.conversationPage(agentId)}${pageQuery(anchor, limit)}`,
      decodeConversationPageFromHost,
    );
    return Effect.suspend(() => {
      const preview = anchor.type === "latest" ? this.#previewsToSend.get(previewKey(serverId, agentId)) : undefined;
      return preview ? Deferred.await(preview).pipe(Effect.andThen(read)) : read;
    });
  }

  /**
   * The small preview of a chat (`conversation-preview-v1`), or null when this server gives none or this
   * computer has a copy to show. The page read that follows waits until this request is sent: on a slow
   * link, a preview after the full page is of no use.
   */
  readConversationPreview(
    agentId: string,
    serverId = this.#store.activeServerId,
  ): Effect.Effect<ConversationPage | null> {
    return Effect.suspend(() => {
      const account = this.#copyAccount();
      if (!account || !this.supportsCapability(serverId, CONVERSATION_PREVIEW_CAPABILITY)) return Effect.succeed(null);
      const key = previewKey(serverId, agentId);
      const sent = Deferred.makeUnsafe<void>();
      this.#previewsToSend.set(key, sent);
      const release = Effect.sync(() => {
        if (this.#previewsToSend.get(key) === sent) this.#previewsToSend.delete(key);
        Deferred.doneUnsafe(sent, Effect.void);
      });
      return Effect.gen({ self: this }, function* () {
        if (yield* this.#conversations.hasCopy({ account, serverId, agentId, taskId: null })) return null;
        const request = yield* Effect.forkChild(
          this.request(serverId, conversationPreviewPath(agentId, previewBytes(true)), decodeConversationPageFromHost),
          { startImmediately: true },
        );
        yield* release;
        // The full read reports a failure.
        return yield* Fiber.join(request).pipe(Effect.catch(() => Effect.succeed(null)));
      }).pipe(Effect.ensuring(release));
    });
  }

  searchAgentConversationMessages(
    query: string,
    agentId?: string,
    cursor?: string,
    limit = 100,
    serverId = this.#store.activeServerId,
    includeSideThreads = false,
  ): Effect.Effect<ConversationSearchPage, RemoteWorkflowError> {
    // Only `thread-message-search-v1` names the side thread of a result. An older host searches the
    // agents' own chats.
    if (includeSideThreads && this.supportsCapability(serverId, THREAD_MESSAGE_SEARCH_CAPABILITY)) {
      const body: ThreadMessageSearchRequest = {
        query,
        agentId: agentId ?? null,
        cursor: cursor ?? null,
        limit: Math.min(Math.max(limit, 1), THREAD_MESSAGE_SEARCH_PAGE_LIMIT),
      };
      return this.request(serverId, THREAD_MESSAGE_SEARCH_ROUTES.search, decodeThreadMessageSearchResponse, {
        method: "POST",
        body,
      });
    }
    const parameters = new URLSearchParams({ q: query, limit: String(limit) });
    // A query parameter never reaches the JSON adapters, so it keeps the released spelling.
    if (agentId) parameters.set("botId", agentId);
    if (cursor) parameters.set("cursor", cursor);
    return this.request(
      serverId,
      `${TEAM_API_ROUTES.messages.search}?${parameters.toString()}`,
      decodeConversationSearchPageFromHost,
    );
  }

  markAgentConversationRead(
    input: MarkConversationReadInput,
    serverId = this.#store.activeServerId,
  ): Effect.Effect<ConversationReadState, RemoteWorkflowError> {
    return this.request(serverId, TEAM_API_ROUTES.agent.conversationRead(input.agentId), decodeConversationReadState, {
      method: "POST",
      body: { throughMessageId: input.throughMessageId },
    });
  }

  getPresence(serverId = this.#store.activeServerId): TeamPresenceSnapshot {
    return this.#withMemberChatColors(serverId, this.#presence.get(serverId));
  }

  getPresenceFor(serverId: string): Effect.Effect<TeamPresenceSnapshot, RemoteWorkflowError> {
    return this.#owned(this.#presence.refresh(serverId)).pipe(
      Effect.map((snapshot) => this.#withMemberChatColors(serverId, snapshot)),
    );
  }

  /** The presence with the last member chat colours of the server. The released presence has none. */
  #withMemberChatColors(serverId: string, snapshot: TeamPresenceSnapshot): TeamPresenceSnapshot {
    return { ...snapshot, members: this.#refresh.withMemberChatColors(serverId, snapshot.members) };
  }

  readonly refreshIdentity = Effect.fn("RemoteManager.refreshIdentity")(
    function* (
      this: RemoteServerManager,
      serverId: string,
    ): Effect.fn.Return<ServerSummary, RemoteWorkflowError, RemoteRequest> {
      const transport = this.#webrtcTransport;

      const server = yield* remoteDecode(() => this.#store.require(serverId));
      if (server.transport === "webrtc-v2" && transport) {
        yield* this.#syncWebRtcHosts();
        this.#connections.clearCompatibility(serverId);
        yield* this.#client.ensureCompatibility(server, true);
        this.#connections.clearIssue(serverId);
        this.#emitChanged();
        return yield* remoteDecode(() => requiredServerSummary(this.list(), serverId));
      }
      const identity = yield* this.#client.verifyIdentity(server.apiUrl, server.id, server.fingerprint);
      this.#connections.setCompatibility(server.id, identity.compatibility);
      this.#connections.clearIssue(server.id);
      yield* this.#store.update(server.id, { name: identity.serverName, logoVersion: identity.logoVersion });
      this.#emitChanged();
      return yield* remoteDecode(() => requiredServerSummary(this.list(), server.id));
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /** Saves the shape and colour that a joined host took, so the change shows before its event arrives. */
  readonly applyAppearance = Effect.fn("RemoteManager.applyAppearance")(
    function* (
      this: RemoteServerManager,
      serverId: string,
      appearance: ServerAppearance | null,
    ): Effect.fn.Return<ServerSummary, RemoteWorkflowError> {
      yield* this.#store.update(serverId, { appearance });
      this.#emitChanged();
      return yield* remoteDecode(() => requiredServerSummary(this.list(), serverId));
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  listMembers(serverId: string): Effect.Effect<TeamMemberSummary[], RemoteWorkflowError> {
    return this.#owned(this.#team.listMembers(serverId)).pipe(
      Effect.map((members) => this.#refresh.withMemberChatColors(serverId, members)),
    );
  }

  updateMember(serverId: string, input: UpdateTeamMemberInput): Effect.Effect<TeamMemberSummary, RemoteWorkflowError> {
    return this.#owned(
      this.#team.updateMember(serverId, input).pipe(Effect.ensuring(this.#membersChanged(serverId))),
    ).pipe(Effect.map((member) => this.#refresh.withMemberChatColors(serverId, [member])[0] ?? member));
  }

  removeMember(serverId: string, memberId: string): Effect.Effect<void, RemoteWorkflowError> {
    return this.#owned(
      this.#team.removeMember(serverId, memberId).pipe(Effect.ensuring(this.#membersChanged(serverId))),
    );
  }

  listInvites(serverId: string): Effect.Effect<TeamInviteSummary[], RemoteWorkflowError> {
    return this.#owned(this.#team.listInvites(serverId));
  }

  revokeInvite(serverId: string, inviteId: string): Effect.Effect<void, RemoteWorkflowError> {
    return this.#owned(this.#team.revokeInvite(serverId, inviteId));
  }

  createInvite(
    serverId: string,
    input: { role: "admin" | "member"; email?: string; permanent?: boolean },
  ): Effect.Effect<InviteSummary, RemoteWorkflowError> {
    return this.#owned(this.#team.createInvite(serverId, input));
  }

  readonly setTyping = Effect.fn("RemoteManager.setTyping")(function* (
    this: RemoteServerManager,
    input: SetTeamTypingInput,
    serverId = this.#store.activeServerId,
  ) {
    const server = this.#store.find(serverId);
    if (server?.transport === "webrtc-v2") {
      const transport = this.#webrtcTransport;
      if (transport)
        yield* Effect.forkIn(
          this.#owned(transport.setTyping(serverId, input.agentId, input.typing).pipe(Effect.catch(() => Effect.void))),
          this.#scope,
        );
      return;
    }
    this.#events.send(serverId, { type: "team-typing", ...input });
  }).bind(this);

  listDirectThreads(serverId = this.#store.activeServerId): Effect.Effect<DirectThreadSummary[], RemoteWorkflowError> {
    return this.request(serverId, TEAM_API_ROUTES.direct.threads, decodeDirectThreadSummaries);
  }

  readDirectConversation(
    memberId: string,
    serverId = this.#store.activeServerId,
  ): Effect.Effect<DirectConversationSnapshot, RemoteWorkflowError> {
    return this.request(serverId, TEAM_API_ROUTES.direct.conversation(memberId), decodeDirectConversationSnapshot);
  }

  readDirectConversationPage(
    memberId: string,
    anchor: DirectConversationPageAnchor = { type: "latest" },
    limit = 50,
    serverId = this.#store.activeServerId,
  ): Effect.Effect<DirectConversationPage, RemoteWorkflowError> {
    return this.request(
      serverId,
      `${TEAM_API_ROUTES.direct.conversationPage(memberId)}${pageQuery(anchor, limit)}`,
      decodeDirectConversationPage,
    );
  }

  sendDirectMessage(
    input: SendDirectMessageInput,
    serverId = this.#store.activeServerId,
  ): Effect.Effect<DirectMessage, RemoteWorkflowError> {
    return this.request(serverId, TEAM_API_ROUTES.direct.messages, decodeDirectMessage, {
      method: "POST",
      body: input,
    });
  }

  markDirectRead(
    input: MarkDirectReadInput,
    serverId = this.#store.activeServerId,
  ): Effect.Effect<DirectConversationReadState, RemoteWorkflowError> {
    return this.request(
      serverId,
      TEAM_API_ROUTES.direct.conversationRead(input.memberId),
      decodeDirectConversationReadState,
      { method: "POST", body: { throughSequence: input.throughSequence } },
    );
  }

  readonly setDirectTyping = Effect.fn("RemoteManager.setDirectTyping")(function* (
    this: RemoteServerManager,
    input: DirectTypingInput,
    serverId = this.#store.activeServerId,
  ) {
    const server = this.#store.find(serverId);
    if (server?.transport === "webrtc-v2") {
      const transport = this.#webrtcTransport;
      if (transport)
        yield* Effect.forkIn(
          this.#owned(
            transport.setDirectTyping(serverId, input.memberId, input.typing).pipe(Effect.catch(() => Effect.void)),
          ),
          this.#scope,
        );
      return;
    }
    this.#events.send(serverId, {
      type: "team-direct-typing",
      recipientMemberId: input.memberId,
      typing: input.typing,
    });
  }).bind(this);

  checkRemoteDesktopSetup(serverId: string) {
    if (!this.supportsCapability(serverId, REMOTE_DESKTOP_SETUP_CAPABILITY))
      throw new Error(sourceText("error.remote.desktopSetupHostUpdate"));
    return this.request(serverId, TEAM_API_ROUTES.remoteScreen.setup, decodeRemoteDesktopSetupFromHost, {
      method: "POST",
      body: {},
    });
  }

  testRemoteDesktop(input: RemoteDesktopTestInput) {
    if (!this.supportsCapability(input.serverId, REMOTE_DESKTOP_SETUP_CAPABILITY))
      throw new Error(sourceText("error.remote.desktopTestHostUpdate"));
    return this.request(input.serverId, TEAM_API_ROUTES.remoteScreen.test, decodeRemoteDesktopTestFromHost, {
      method: "POST",
      body: { sessionId: input.sessionId, action: input.action },
    });
  }

  readonly createRemoteDesktopSession = Effect.fn("RemoteManager.createRemoteDesktopSession")(
    function* (
      this: RemoteServerManager,
      serverId: string,
    ): Effect.fn.Return<RemoteDesktopSession, RemoteWorkflowError, RemoteRequest> {
      const viewerProxy = this.#remoteViewerProxy;
      const webRtc = (yield* remoteDecode(() => this.#store.require(serverId))).transport === "webrtc-v2";
      // The host can wait for its user to allow the session. A WebRTC request already waits longer.
      const session = yield* this.request(serverId, TEAM_API_ROUTES.remoteScreen.sessions, decodeRemoteDesktopSession, {
        method: "POST",
        body: {},
        ...(webRtc ? {} : { timeoutMs: REMOTE_DESKTOP_SESSION_HTTP_TIMEOUT_MS }),
      });
      if (!webRtc) return session;
      if (!viewerProxy)
        return yield* new RemoteWorkflowError({
          cause: new Error(sourceText("error.remote.viewerProxyUnavailable")),
        });
      return {
        ...session,
        viewerUrl: yield* viewerProxy.viewerUrl(serverId, TEAM_API_ROUTES.remoteScreen.viewer(session.id)),
      };
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly fetchRemoteViewerResource = Effect.fn("RemoteManager.fetchRemoteViewerResource")(
    function* (
      this: RemoteServerManager,
      serverId: string,
      path: string,
      init: RequestInit,
    ): Effect.fn.Return<Response, RemoteWorkflowError, RemoteRequest> {
      const server = yield* remoteDecode(() => this.#store.require(serverId));
      if (server.transport !== "webrtc-v2")
        return yield* new RemoteWorkflowError({
          cause: new Error(sourceText("error.remote.viewerTransportInvalid")),
        });
      return yield* this.#client.fetch(server, new URL(path, server.apiUrl), init, false);
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /**
   * Asks a host for a live view of one tab and answers where its frames are. A WebRTC host has no
   * address the client can reach, so the socket goes through the same local proxy the remote screen
   * uses; a host on the network is opened directly, with the member's token as the subprotocol.
   */

  readonly openBrowserViewStream = Effect.fn("RemoteManager.openBrowserViewStream")(
    function* (
      this: RemoteServerManager,
      serverId: string,
      tabId: string,
    ): Effect.fn.Return<{ sessionId: string; url: string; protocols: string[] }, RemoteWorkflowError, RemoteRequest> {
      const viewerProxy = this.#remoteViewerProxy;

      const server = yield* remoteDecode(() => this.#store.require(serverId));
      const session = yield* this.request(
        serverId,
        TEAM_API_ROUTES.browser.viewSessions,
        decodeBrowserViewSessionResponse,
        { method: "POST", body: { tabId } },
      );
      if (server.transport === "webrtc-v2") {
        const attempt3 = yield* Effect.gen({ self: this }, function* () {
          if (!viewerProxy)
            return yield* new RemoteWorkflowError({
              cause: new Error(sourceText("error.remote.viewerProxyUnavailable")),
            });
          const url = new URL(yield* viewerProxy.viewerUrl(serverId, session.streamPath));
          url.protocol = "ws:";
          return { sessionId: session.id, url: url.toString(), protocols: [] };
        }).pipe(Effect.result);
        if (Result.isFailure(attempt3)) {
          const error = attempt3.failure.cause;
          // The host counts this session against its limit until it is deleted.
          yield* this.closeBrowserViewSession(serverId, session.id).pipe(Effect.catch(() => Effect.void));
          return yield* new RemoteWorkflowError({ cause: error });
        } else return attempt3.success;
      }
      const url = new URL(session.streamPath, server.apiUrl);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      return {
        sessionId: session.id,
        url: url.toString(),
        protocols: [`openbot-token.${this.#store.token(server)}`],
      };
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /**
   * Asks a host for a live view of one device (`device-view-v1`) and answers where its socket is, the
   * same way as `openBrowserViewStream`: through the local viewer proxy for a WebRTC host, and
   * directly with the member's token for a host on the network.
   */
  readonly openDeviceViewStream = Effect.fn("RemoteManager.openDeviceViewStream")(
    function* (
      this: RemoteServerManager,
      serverId: string,
      deviceId: string,
    ): Effect.fn.Return<{ sessionId: string; url: string; protocols: string[] }, RemoteWorkflowError, RemoteRequest> {
      const viewerProxy = this.#remoteViewerProxy;
      const server = yield* remoteDecode(() => this.#store.require(serverId));
      const session = yield* this.request(serverId, DEVICE_VIEW_ROUTES.open, decodeDeviceViewSession, {
        method: "POST",
        body: { deviceId },
      });
      if (server.transport === "webrtc-v2") {
        const proxied = yield* Effect.gen({ self: this }, function* () {
          if (!viewerProxy)
            return yield* new RemoteWorkflowError({
              cause: new Error(sourceText("error.remote.viewerProxyUnavailable")),
            });
          const url = new URL(yield* viewerProxy.viewerUrl(serverId, session.streamPath));
          url.protocol = "ws:";
          return { sessionId: session.id, url: url.toString(), protocols: [] };
        }).pipe(Effect.result);
        if (Result.isFailure(proxied)) {
          // The host counts this session against its limit until it is closed.
          yield* this.closeDeviceViewSession(serverId, session.id).pipe(Effect.catch(() => Effect.void));
          return yield* new RemoteWorkflowError({ cause: proxied.failure.cause });
        }
        return proxied.success;
      }
      const url = new URL(session.streamPath, server.apiUrl);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      return {
        sessionId: session.id,
        url: url.toString(),
        protocols: [`openbot-token.${this.#store.token(server)}`],
      };
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  closeDeviceViewSession(serverId: string, sessionId: string): Effect.Effect<void, RemoteWorkflowError> {
    return this.request(serverId, DEVICE_VIEW_ROUTES.close, decodeVoid, {
      method: "POST",
      body: { sessionId },
    });
  }

  closeBrowserViewSession(serverId: string, sessionId: string): Effect.Effect<void, RemoteWorkflowError> {
    return this.request(serverId, TEAM_API_ROUTES.browser.viewSession(sessionId), decodeVoid, { method: "DELETE" });
  }

  closeRemoteDesktopSession(serverId: string, sessionId: string): Effect.Effect<void, RemoteWorkflowError> {
    return this.request(serverId, TEAM_API_ROUTES.remoteScreen.session(sessionId), decodeVoid, { method: "DELETE" });
  }

  selectRemoteDesktopDisplay(serverId: string, displayId: string): Effect.Effect<void, RemoteWorkflowError> {
    return this.request(serverId, TEAM_API_ROUTES.remoteScreen.display, decodeVoid, {
      method: "PUT",
      body: { displayId },
    });
  }

  readonly uploadAttachment = Effect.fn("RemoteManager.uploadAttachment")(
    function* (
      this: RemoteServerManager,
      name: string,
      mimeType: string,
      bytes: Uint8Array,
      serverId = this.#store.activeServerId,
      // With it, the bytes that the host confirms go to the renderer as `attachmentImportProgress`.
      requestId?: string,
    ): Effect.fn.Return<DraftAttachment, RemoteWorkflowError, RemoteRequest> {
      const server = yield* remoteDecode(() => this.#store.require(serverId));
      const keep = this.#attachments.holdUpload(server.id);
      const url = new URL(TEAM_API_ROUTES.attachments, server.apiUrl);
      url.searchParams.set("name", name);
      url.searchParams.set("mime", mimeType || "application/octet-stream");
      const response = yield* this.#client.fetch(
        server,
        url,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/octet-stream",
          },
          body:
            bytes.buffer instanceof ArrayBuffer
              ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
              : Buffer.from(bytes),
        },
        true,
        undefined,
        undefined,
        requestId === undefined ? undefined : this.#importProgress(serverId, requestId),
      );
      const json = yield* remoteCall(() => response.json());
      const draft = yield* remoteDecode(() =>
        addRemotePreviewUrls(
          decodeDraftAttachment(decodeTeamProtocolV1CurrentHttpResponse("POST", url.pathname, response.status, json)),
          server.id,
        ),
      );
      // The thumbnail shows these bytes at once. Without them, it waited for the same image to come back
      // from the host. The host keeps the name and the type that it answers, as a download of it gives.
      if (draft.kind === "image") keep(draft.id, { bytes, name: draft.name, mimeType: draft.mimeType });
      return draft;
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /** Sends a Grok Bot export to the host with `agent-import-v1` and answers its preview. */

  readonly stageAgentImport = Effect.fn("RemoteManager.stageAgentImport")(
    function* (
      this: RemoteServerManager,
      serverId: string,
      bytes: Uint8Array,
    ): Effect.fn.Return<AgentImportPreview, RemoteWorkflowError, RemoteRequest> {
      const server = yield* remoteDecode(() => this.#store.require(serverId));
      const url = new URL(AGENT_IMPORT_ROUTES.stage, server.apiUrl);
      const response = yield* this.#client.fetch(
        server,
        url,
        { method: "POST", headers: { "Content-Type": "application/zip" }, body: Buffer.from(bytes) },
        true,
        AGENT_IMPORT_UPLOAD_TIMEOUT_MS,
      );
      const value = yield* remoteCall(() => response.json());
      return yield* remoteDecode(() => decodeRemoteAgentImportPreview(value));
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /**
   * Sends a Grok Bot export of any size to the host in parts with `agent-import-v2`, and answers its
   * preview. The file is read one part at a time.
   */
  readonly stageAgentImportInParts = Effect.fn("RemoteManager.stageAgentImportInParts")(
    function* (
      this: RemoteServerManager,
      serverId: string,
      path: string,
      size: number,
    ): Effect.fn.Return<AgentImportPreview, RemoteWorkflowError, RemoteRequest> {
      const server = yield* remoteDecode(() => this.#store.require(serverId));
      const post = (route: string, contentType: string, body: string | Buffer<ArrayBuffer>) =>
        Effect.gen({ self: this }, function* () {
          const url = new URL(route, server.apiUrl);
          const response = yield* this.#client.fetch(
            server,
            url,
            { method: "POST", headers: { "Content-Type": contentType }, body },
            true,
            AGENT_IMPORT_UPLOAD_TIMEOUT_MS,
          );
          yield* this.#rejectHostError(response, url);
          return yield* remoteCall(() => response.json());
        });
      const opened = yield* post(AGENT_IMPORT_V2_ROUTES.open, "application/json", JSON.stringify({ size }));
      const uploadId = yield* remoteDecode(() => {
        if (!isDynamicRecord(opened) || typeof opened.uploadId !== "string")
          throw new Error("The server answered an invalid upload.");
        return opened.uploadId;
      });
      yield* Effect.acquireUseRelease(
        remoteCall(() => open(path, "r")),
        (file) =>
          Effect.gen(function* () {
            for (let offset = 0; offset < size; ) {
              const part = Buffer.alloc(Math.min(AGENT_IMPORT_V2_CHUNK_BYTES, size - offset));
              const { bytesRead } = yield* remoteCall(() => file.read(part, 0, part.length, offset));
              // The file became shorter after it was chosen.
              if (bytesRead === 0)
                return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.import.exportChanged")) });
              yield* post(agentImportV2ChunkPath(uploadId, offset), "application/zip", part.subarray(0, bytesRead));
              offset += bytesRead;
            }
          }),
        (file) => remoteCall(() => file.close()).pipe(Effect.ignore),
      );
      const value = yield* post(AGENT_IMPORT_V2_ROUTES.stage, "application/json", JSON.stringify({ uploadId }));
      return yield* remoteDecode(() => decodeRemoteAgentImportPreview(value));
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /** Sends a Pokebots transfer file to the host with `instance-transfer-v1` and answers its preview. */
  readonly stageInstanceTransfer = Effect.fn("RemoteManager.stageInstanceTransfer")(
    function* (
      this: RemoteServerManager,
      serverId: string,
      bytes: Uint8Array,
    ): Effect.fn.Return<InstanceTransferPreview, RemoteWorkflowError, RemoteRequest> {
      const server = yield* remoteDecode(() => this.#store.require(serverId));
      const url = new URL(INSTANCE_TRANSFER_ROUTES.stage, server.apiUrl);
      const response = yield* this.#client.fetch(
        server,
        url,
        { method: "POST", headers: { "Content-Type": "application/zip" }, body: Buffer.from(bytes) },
        true,
        AGENT_IMPORT_UPLOAD_TIMEOUT_MS,
      );
      yield* this.#rejectHostError(response, url);
      const value = yield* remoteCall(() => response.json());
      return yield* remoteDecode(() => decodeRemoteInstanceTransferPreview(value));
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /** The host's transfer file, made with `instance-transfer-v1`. */
  readonly downloadInstanceTransfer = Effect.fn("RemoteManager.downloadInstanceTransfer")(
    function* (
      this: RemoteServerManager,
      serverId: string,
      input: ExportInstanceInput,
    ): Effect.fn.Return<Uint8Array, RemoteWorkflowError, RemoteRequest> {
      const server = yield* remoteDecode(() => this.#store.require(serverId));
      const url = new URL(INSTANCE_TRANSFER_ROUTES.export, server.apiUrl);
      const response = yield* this.#client.fetch(
        server,
        url,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) },
        true,
        AGENT_IMPORT_UPLOAD_TIMEOUT_MS,
      );
      yield* this.#rejectHostError(response, url);
      return new Uint8Array(yield* remoteCall(() => response.arrayBuffer()));
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /** Sends one part of a transfer file with `instance-transfer-chunks-v1`. */
  readonly sendInstanceTransferPart = Effect.fn("RemoteManager.sendInstanceTransferPart")(
    function* (
      this: RemoteServerManager,
      serverId: string,
      part: { uploadId: string; index: number; sha256: string },
      bytes: Uint8Array,
      /** The bytes of this part that the host has confirmed. Only the WebRTC transport reports them. */
      onProgress?: (sent: number) => void,
    ): Effect.fn.Return<void, RemoteWorkflowError, RemoteRequest> {
      const server = yield* remoteDecode(() => this.#store.require(serverId));
      const url = new URL(INSTANCE_TRANSFER_CHUNKS_ROUTES.uploadChunk, server.apiUrl);
      url.searchParams.set("uploadId", part.uploadId);
      url.searchParams.set("index", String(part.index));
      url.searchParams.set("sha256", part.sha256);
      const response = yield* this.#client.fetch(
        server,
        url,
        { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: Buffer.from(bytes) },
        true,
        INSTANCE_TRANSFER_PART_TIMEOUT_MS,
        undefined,
        onProgress,
      );
      yield* this.#rejectHostError(response, url);
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /** One part of the host's transfer file, made with `instance-transfer-chunks-v1`. */
  readonly readInstanceTransferPart = Effect.fn("RemoteManager.readInstanceTransferPart")(
    function* (
      this: RemoteServerManager,
      serverId: string,
      part: { exportId: string; index: number },
    ): Effect.fn.Return<Uint8Array, RemoteWorkflowError, RemoteRequest> {
      const server = yield* remoteDecode(() => this.#store.require(serverId));
      const url = new URL(INSTANCE_TRANSFER_CHUNKS_ROUTES.exportChunk, server.apiUrl);
      const response = yield* this.#client.fetch(
        server,
        url,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(part) },
        true,
        INSTANCE_TRANSFER_PART_TIMEOUT_MS,
      );
      yield* this.#rejectHostError(response, url);
      return new Uint8Array(yield* remoteCall(() => response.arrayBuffer()));
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /**
   * The WebRTC path of `fetch` answers a host error as a response, not a failure. A transfer must not
   * read that error as a file or a preview.
   */
  #rejectHostError(response: Response, url: URL) {
    return response.ok
      ? Effect.void
      : throwRemoteResponseError(response, "POST", url.pathname).pipe(
          Effect.mapError((cause) => new RemoteWorkflowError({ cause })),
        );
  }

  readonly setAgentAvatar = Effect.fn("RemoteManager.setAgentAvatar")(
    function* (
      this: RemoteServerManager,
      agentId: string,
      image: AvatarImageInput | null,
      serverId = this.#store.activeServerId,
    ): Effect.fn.Return<ClientAgentSummary, RemoteWorkflowError, RemoteRequest> {
      const server = yield* remoteDecode(() => this.#store.require(serverId));
      const url = new URL(TEAM_API_ROUTES.agent.avatar(agentId), server.apiUrl);
      const headers = new Headers();
      if (image) headers.set("Content-Type", image.mimeType);
      const response = yield* this.#client.fetch(server, url, {
        method: image ? "PUT" : "DELETE",
        headers,
        ...(image ? { body: Buffer.from(image.bytes) } : {}),
      });
      const json = yield* remoteCall(() => response.json());
      const value = yield* remoteDecode(() =>
        decodeTeamProtocolV1CurrentHttpResponse(image ? "PUT" : "DELETE", url.pathname, response.status, json),
      );
      const agent = addRemotePreviewUrls(yield* remoteDecode(() => decodeAgentSummary(value)), server.id);
      return this.#refresh.agentWithColor(server.id, agent);
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /**
   * The bytes of an agent's picture. A picture with a version comes from this computer's copy when
   * it has one, so it shows while the host is offline.
   */
  readonly downloadAgentAvatar = Effect.fn("RemoteManager.downloadAgentAvatar")(
    function* (
      this: RemoteServerManager,
      agentId: string,
      serverId = this.#store.activeServerId,
      version?: string,
    ): Effect.fn.Return<RemotePicture, RemoteWorkflowError, RemoteRequest> {
      const server = yield* remoteDecode(() => this.#store.require(serverId));
      const download = Effect.gen({ self: this }, function* () {
        const url = new URL(TEAM_API_ROUTES.agent.avatar(agentId), server.apiUrl);
        if (version) url.searchParams.set("v", version);
        const response = yield* this.#client.fetch(server, url);
        // The protocol handler answers 404 for any failure, so the host's error text is not read.
        if (!response.ok)
          return yield* new RemoteWorkflowError({
            cause: new RemoteRequestError(
              response.status,
              sourceText("error.remote.requestFailedStatus", { status: response.status }),
            ),
          });
        return {
          bytes: new Uint8Array(yield* remoteCall(() => response.arrayBuffer())),
          mimeType: response.headers.get("content-type")?.split(";", 1)[0]?.trim() || "application/octet-stream",
        };
      });
      return version ? yield* this.#savedPicture(server.id, "agent", agentId, version, download) : yield* download;
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /**
   * A picture from this computer's copy, or from `download`, which then becomes the copy. With no
   * signed-in account there is no copy: a copy belongs to one account.
   */
  readonly #savedPicture = Effect.fn("RemoteManager.savedPicture")(function* (
    this: RemoteServerManager,
    serverId: string,
    kind: "agent" | "channel",
    id: string,
    version: string,
    download: Effect.Effect<RemotePicture, RemoteWorkflowError, RemoteRequest>,
  ): Effect.fn.Return<RemotePicture, RemoteWorkflowError, RemoteRequest> {
    const account = this.#copyAccount();
    if (!account) return yield* download;
    const key = { account, serverId, kind, id, version };
    const saved = yield* this.#pictures.read(key);
    if (saved) return saved;
    const token = this.#pictures.token(serverId);
    const picture = yield* download;
    yield* this.#pictures.write(key, picture, token);
    return picture;
  });

  /**
   * Sets or removes the image of a channel of a server with `channel-picture-v1`: `PUT
   * /v1/channels/image` sends the bytes, and `DELETE` removes them. The host answers the channel.
   */
  readonly setChannelImage = Effect.fn("RemoteManager.setChannelImage")(
    function* (
      this: RemoteServerManager,
      channelId: string,
      image: AvatarImageInput | null,
      serverId: string,
    ): Effect.fn.Return<Channel, RemoteWorkflowError, RemoteRequest> {
      if (!this.supportsCapability(serverId, CHANNEL_PICTURE_CAPABILITY))
        return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.team.channelPictureUnsupported")) });
      const server = yield* remoteDecode(() => this.#store.require(serverId));
      const url = this.#channelImageUrl(server.apiUrl, channelId);
      const method = image ? "PUT" : "DELETE";
      const headers = new Headers();
      if (image) headers.set("Content-Type", image.mimeType);
      const response = yield* this.#client.fetch(server, url, {
        method,
        headers,
        ...(image ? { body: Buffer.from(image.bytes) } : {}),
      });
      const path = `${url.pathname}${url.search}`;
      const json = yield* remoteCall(() => response.json());
      const value = yield* remoteDecode(() =>
        teamSideRouteCodec(path)?.response(path, response.status, json, {
          channelIsolation: true,
          channelPicture: true,
          channelBrowser: true,
          channelBridge: true,
          sharedRooms: true,
          sharedRoomBotPermissions: true,
          roomThreads: true,
        }),
      );
      if (!response.ok) {
        const error = isDynamicRecord(value) && isString(value.error) ? value.error : null;
        const code = isDynamicRecord(value) && isString(value.code) ? value.code : null;
        return yield* new RemoteWorkflowError({
          cause: new RemoteRequestError(
            response.status,
            error ?? sourceText("error.remote.requestFailedStatus", { status: response.status }),
            code,
          ),
        });
      }
      return addRemotePreviewUrls(yield* remoteDecode(() => decodeChannel(value)), server.id);
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /**
   * The bytes of a channel image of a server with `channel-picture-v1`, by the version in its URL
   * (`GET /v1/channels/image`). The bytes are checked as an avatar image before the renderer gets them.
   */
  readonly downloadChannelImage = Effect.fn("RemoteManager.downloadChannelImage")(
    function* (
      this: RemoteServerManager,
      channelId: string,
      serverId: string,
      version: string,
    ): Effect.fn.Return<{ bytes: Uint8Array; mimeType: string }, RemoteWorkflowError, RemoteRequest> {
      if (!this.supportsCapability(serverId, CHANNEL_PICTURE_CAPABILITY))
        return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.team.channelPictureUnsupported")) });
      const server = yield* remoteDecode(() => this.#store.require(serverId));
      const download = Effect.gen({ self: this }, function* () {
        const url = this.#channelImageUrl(server.apiUrl, channelId);
        url.searchParams.set("v", version);
        const response = yield* this.#client.fetch(server, url);
        // The protocol handler answers 404 for any failure, so the host's error text is not read.
        if (!response.ok)
          return yield* new RemoteWorkflowError({
            cause: new RemoteRequestError(
              response.status,
              sourceText("error.remote.requestFailedStatus", { status: response.status }),
            ),
          });
        const picture = {
          bytes: new Uint8Array(yield* remoteCall(() => response.arrayBuffer())),
          mimeType: response.headers.get("content-type")?.split(";", 1)[0]?.trim() ?? "",
        };
        if (!isValidAvatarImage(picture.mimeType, picture.bytes))
          return yield* new RemoteWorkflowError({ cause: new Error("Channel image response is invalid.") });
        return picture;
      });
      return yield* this.#savedPicture(server.id, "channel", channelId, version, download);
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  #channelImageUrl(apiUrl: string, channelId: string): URL {
    const url = new URL(CHANNEL_PICTURE_ROUTES.image, apiUrl);
    url.searchParams.set("channelId", channelId);
    return url;
  }

  readonly downloadServerLogo = Effect.fn("RemoteManager.downloadServerLogo")(
    function* (
      this: RemoteServerManager,
      serverId: string,
      version: string,
    ): Effect.fn.Return<{ bytes: Uint8Array; mimeType: string }, RemoteWorkflowError, RemoteRequest> {
      const transport = this.#webrtcTransport;

      const server = yield* remoteDecode(() => this.#store.require(serverId));
      if (server.logoVersion !== version)
        return yield* new RemoteWorkflowError({ cause: new Error("Server logo version is not current.") });
      if (server.transport === "webrtc-v2" && transport) {
        const logo = yield* transport.downloadHostLogo(serverId, version);
        if (!isValidAvatarImage(logo.mimeType, logo.bytes))
          return yield* new RemoteWorkflowError({ cause: new Error("Server logo response is invalid.") });
        return logo;
      }
      const url = new URL(TEAM_API_ROUTES.team.logo, server.apiUrl);
      url.searchParams.set("v", version);
      const response = yield* this.#client.fetch(server, url);
      const bytes = new Uint8Array(yield* remoteCall(() => response.arrayBuffer()));
      const mimeType = response.headers.get("content-type")?.split(";", 1)[0]?.trim() ?? "";
      if (!isValidAvatarImage(mimeType, bytes))
        return yield* new RemoteWorkflowError({ cause: new Error("Server logo response is invalid.") });
      return { bytes, mimeType };
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly downloadAttachment = Effect.fn("RemoteManager.downloadAttachment")(
    function* (
      this: RemoteServerManager,
      attachmentId: string,
      serverId = this.#store.activeServerId,
      preview = false,
      // The size that the message names. With it, the download reports its bytes. Only a click, not a
      // preview, can be stopped.
      size?: number,
    ): Effect.fn.Return<RemoteAttachment, RemoteWorkflowError, RemoteRequest> {
      const server = yield* remoteDecode(() => this.#store.require(serverId));
      const progress = size === undefined ? undefined : this.#attachmentProgress(server.id, attachmentId, size);
      const stoppable = progress !== undefined && !preview;
      const load = this.#attachments.get(
        server.id,
        attachmentId,
        () =>
          this.#owned(
            Effect.gen({ self: this }, function* () {
              const response = yield* this.#client.fetch(
                server,
                new URL(TEAM_API_ROUTES.attachment(attachmentId), server.apiUrl),
                {},
                true,
                undefined,
                progress,
              );
              return {
                bytes: yield* remoteCall((signal) =>
                  // A WebRTC answer holds the whole file already, and its bytes were reported.
                  progress && server.transport !== "webrtc-v2"
                    ? countedResponseBytes(response, progress, signal)
                    : response.arrayBuffer().then((buffer) => new Uint8Array(buffer)),
                ),
                name: contentDispositionFileName(response.headers.get("content-disposition"), attachmentId),
                mimeType: response.headers.get("content-type") ?? "application/octet-stream",
              };
            }).pipe((download) => (stoppable ? this.#stoppable(server.id, attachmentId, download) : download)),
          ),
        preview,
      );
      // A click can wait for a load that a preview or a ZIP started. Its stop then ends only its wait.
      // A click that starts the load stops the load itself, above, so the callers that wait get an error.
      return yield* stoppable ? this.#stoppable(server.id, attachmentId, load) : load;
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /**
   * A small copy of a picture on a joined server, for a card that shows it small. A host without
   * `attachment-preview-v1` sends the whole file, as `downloadAttachment` does. When the host has no
   * copy (a large WebP or GIF file), or the copy fails, the whole file comes through the file cache,
   * at its own pace.
   */
  readonly downloadAttachmentPreview = Effect.fn("RemoteManager.downloadAttachmentPreview")(
    function* (
      this: RemoteServerManager,
      attachmentId: string,
      serverId: string,
    ): Effect.fn.Return<RemoteAttachment, RemoteWorkflowError, RemoteRequest> {
      const server = yield* remoteDecode(() => this.#store.require(serverId));
      // If the full attachment is already cached in memory (e.g. just uploaded in the composer or
      // already opened in the lightbox), return it immediately without a round trip to the host.
      const cachedFull = this.#attachments.peek(server.id, attachmentId);
      if (cachedFull) return cachedFull;
      if (!this.supportsCapability(serverId, ATTACHMENT_PREVIEW_CAPABILITY))
        return yield* this.downloadAttachment(attachmentId, serverId, true);
      return yield* this.#attachmentPreviews
        .get(
          server.id,
          attachmentId,
          () =>
            this.#owned(
              Effect.gen({ self: this }, function* () {
                const response = yield* this.#client.fetch(
                  server,
                  new URL(TEAM_API_ROUTES.attachmentPreview(attachmentId), server.apiUrl),
                );
                return {
                  bytes: yield* remoteCall(() => response.arrayBuffer().then((buffer) => new Uint8Array(buffer))),
                  name: attachmentId,
                  mimeType: response.headers.get("content-type") ?? "application/octet-stream",
                };
              }),
            ),
          true,
        )
        .pipe(Effect.catch(() => this.downloadAttachment(attachmentId, serverId, true)));
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /**
   * The small picture of a video on a joined server, with its size and its length. It fails when the host
   * has no `attachment-poster-v1` or no poster. It never reads the whole file.
   */
  readonly downloadAttachmentPoster = Effect.fn("RemoteManager.downloadAttachmentPoster")(
    function* (
      this: RemoteServerManager,
      attachmentId: string,
      serverId: string,
    ): Effect.fn.Return<RemoteAttachment, RemoteWorkflowError, RemoteRequest> {
      const server = yield* remoteDecode(() => this.#store.require(serverId));
      return yield* this.#attachmentPosters.get(
        server.id,
        attachmentId,
        () =>
          this.#owned(
            Effect.gen({ self: this }, function* () {
              if (!this.supportsCapability(server.id, ATTACHMENT_POSTER_CAPABILITY))
                return yield* new RemoteWorkflowError({ cause: new Error("The server has no video posters.") });
              yield* this.#media.whenFed(server.id);
              const poster = yield* this.#client.request(
                server.id,
                TEAM_API_ROUTES.attachmentPoster(attachmentId),
                decodeAttachmentPoster,
              );
              return {
                bytes: Buffer.from(JSON.stringify(poster satisfies AttachmentPoster)),
                name: attachmentId,
                mimeType: "application/json",
              };
            }),
          ),
        true,
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /**
   * Answers a player of a video or an audio file of a joined server while the file arrives. Null when the
   * host has no `attachment-ranges-v1`, when this computer already has the file, or when no player plays it:
   * the caller then uses `downloadAttachment`.
   */
  readonly streamAttachment = Effect.fn("RemoteManager.streamAttachment")(function* (
    this: RemoteServerManager,
    attachmentId: string,
    serverId: string,
    range: string,
    headers: (mimeType: string) => Record<string, string>,
  ): Effect.fn.Return<Response | null, RemoteWorkflowError> {
    const server = yield* remoteDecode(() => this.#store.require(serverId));
    if (!this.supportsCapability(server.id, ATTACHMENT_RANGES_CAPABILITY)) return null;
    if (this.#attachments.peek(server.id, attachmentId)) return null;
    return yield* this.#media.response(server.id, attachmentId, range, headers);
  }).bind(this);

  readonly #readAttachmentPart = Effect.fn("RemoteManager.readAttachmentPart")(
    function* (
      this: RemoteServerManager,
      serverId: string,
      attachmentId: string,
      start: number,
      length: number,
    ): Effect.fn.Return<RemoteMediaPart, RemoteWorkflowError, RemoteRequest> {
      const server = yield* remoteDecode(() => this.#store.require(serverId));
      const response = yield* this.#client.fetch(
        server,
        new URL(TEAM_API_ROUTES.attachmentRange(attachmentId, start, length), server.apiUrl),
      );
      const bytes = yield* remoteCall(() => response.arrayBuffer().then((buffer) => new Uint8Array(buffer)));
      const name = contentDispositionFileName(response.headers.get("content-disposition"), "");
      return {
        size: yield* remoteDecode(() => decodeAttachmentRangeName(name)),
        mimeType: response.headers.get("content-type") ?? "application/octet-stream",
        bytes,
      };
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /** Ends a download that an open or a save started. The open or the save answers without a file. */
  stopAttachmentDownload(attachmentId: string, serverId: string): void {
    const stop = this.#attachmentStops.get(JSON.stringify([serverId, attachmentId]));
    if (stop)
      Deferred.doneUnsafe(stop, Effect.fail(new RemoteWorkflowError({ cause: new AttachmentDownloadStopped() })));
  }

  #stoppable<A>(
    serverId: string,
    attachmentId: string,
    download: Effect.Effect<A, RemoteWorkflowError, RemoteRequest>,
  ): Effect.Effect<A, RemoteWorkflowError, RemoteRequest> {
    return Effect.suspend(() => {
      const key = JSON.stringify([serverId, attachmentId]);
      const stop = Deferred.makeUnsafe<never, RemoteWorkflowError>();
      this.#attachmentStops.set(key, stop);
      // The stop interrupts the download, and the WebRTC transfer then refuses the file.
      return Effect.raceFirst(download, Deferred.await(stop)).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (this.#attachmentStops.get(key) === stop) this.#attachmentStops.delete(key);
          }),
        ),
      );
    });
  }

  #importProgress(serverId: string, requestId: string): (sent: number, total: number) => void {
    let reportedAt = 0;
    return (sent, total) => {
      const now = Date.now();
      if (sent < total && now - reportedAt < ATTACHMENT_PROGRESS_INTERVAL_MS) return;
      reportedAt = now;
      this.emit("attachmentImportProgress", { serverId, requestId, sent, total });
    };
  }

  #attachmentProgress(serverId: string, attachmentId: string, size: number): RemoteFileProgress {
    let reportedAt = 0;
    return {
      size,
      onProgress: (received, total) => {
        const now = Date.now();
        if (received < total && now - reportedAt < ATTACHMENT_PROGRESS_INTERVAL_MS) return;
        reportedAt = now;
        this.emit("attachmentDownload", { serverId, attachmentId, received, total });
      },
    };
  }

  readonly downloadSharedFile = Effect.fn("RemoteManager.downloadSharedFile")(
    function* (
      this: RemoteServerManager,
      sharedPath: string,
      serverId = this.#store.activeServerId,
      maxBytes?: number,
    ): Effect.fn.Return<{ bytes: Uint8Array; name: string }, RemoteWorkflowError, RemoteRequest> {
      const server = yield* remoteDecode(() => this.#store.require(serverId));
      const url = new URL(TEAM_API_ROUTES.sharedFiles, server.apiUrl);
      url.searchParams.set("path", sharedPath);
      const response = yield* this.#client.fetch(server, url);
      return {
        bytes: yield* remoteCall(() => fileResponseBytes(response, maxBytes)),
        name: contentDispositionFileName(response.headers.get("content-disposition"), basename(sharedPath)),
      };
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly downloadWorkspaceFile = Effect.fn("RemoteManager.downloadWorkspaceFile")(
    function* (
      this: RemoteServerManager,
      agentId: string,
      workspacePath: string,
      serverId = this.#store.activeServerId,
      maxBytes?: number,
    ): Effect.fn.Return<{ bytes: Uint8Array; name: string }, RemoteWorkflowError, RemoteRequest> {
      const server = yield* remoteDecode(() => this.#store.require(serverId));
      const url = new URL(TEAM_API_ROUTES.workspaceFiles, server.apiUrl);
      // A query parameter never reaches the JSON adapters, so it keeps the released spelling.
      url.searchParams.set("botId", agentId);
      url.searchParams.set("path", workspacePath);
      const response = yield* this.#client.fetch(server, url);
      return {
        bytes: yield* remoteCall(() => fileResponseBytes(response, maxBytes)),
        name: contentDispositionFileName(response.headers.get("content-disposition"), basename(workspacePath)),
      };
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly stop = Effect.fn("RemoteManager.stop")(function* (this: RemoteServerManager) {
    if (this.#stopping) return yield* Deferred.await(this.#stopping);
    const done = Deferred.makeUnsafe<void, RemoteWorkflowError>();
    this.#stopping = done;
    return yield* Effect.gen({ self: this }, function* () {
      for (const serverId of [...this.#hostedStartAt.keys()]) this.#clearHostedStart(serverId);
      this.#focusUse.dispose();
      this.#computerActivity?.dispose();
      yield* this.#events.stop();
      this.#refresh.clear();
      this.#workspaceBootstrap.clear();
      this.#workspaceBootstrapInFlight.clear();
      this.#memberChatColorsRead.clear();
      this.#viewedConversations.clear();
      this.#client.clear();
      this.#attachments.clear();
      this.#attachmentPreviews.clear();
      this.#attachmentPosters.clear();
      this.#media.clear();
      if (this.#remoteViewerProxy) yield* this.#remoteViewerProxy.stop().pipe(Effect.catch(() => Effect.void));
      if (this.#webrtcTransport) yield* this.#webrtcTransport.stop().pipe(Effect.catch(() => Effect.void));
      yield* Scope.close(this.#scope, Exit.void);
      while (this.#operations.size)
        yield* Effect.forEach([...this.#operations], Deferred.await, { concurrency: "unbounded" });
      yield* this.#selections.withPermit(Effect.void);
      this.#freshness.clear();
      yield* this.#conversations.finish();
      this.#stopped = true;
      // Wait for directory and selection writes to finish before saving the final list.
      const servers = this.#store.servers.map((server) => {
        const plannedRestart = this.#plannedRestarts.snapshot(server.id);
        return plannedRestart ? { ...server, plannedRestart } : server;
      });
      this.#plannedRestarts.dispose();
      if (servers.some((server) => server.plannedRestart))
        yield* this.#store.replaceServers(servers).pipe(Effect.catch(() => Effect.void));
    }).pipe(Effect.onExit((exit) => Deferred.done(done, exit)));
  }).bind(this);

  /** Whether a client-side file transfer is moving right now, either direction. */
  hasActiveTransfers(): boolean {
    return this.#webrtcTransport?.hasActiveTransfers() ?? false;
  }

  /** Whether a request to a joined server that started in the last `maxAgeMs` still waits for its answer. */
  hasPendingRequests(maxAgeMs: number): boolean {
    return this.#webrtcTransport?.hasPendingRequests(maxAgeMs) ?? false;
  }

  /** Deletes the copies of the pictures and chats of every server. A signed-out app keeps none. */
  forgetSavedCopies(): Effect.Effect<void> {
    // The state of each changes before the first file is deleted.
    return Effect.suspend(() => {
      this.#freshness.clear();
      return Effect.all([this.#pictures.clear(), this.#conversations.clear()], { discard: true });
    });
  }

  readonly disconnectRemoteSessions = Effect.fn("RemoteManager.disconnectRemoteSessions")(
    function* (this: RemoteServerManager): Effect.fn.Return<void, RemoteWorkflowError, RemoteRequest> {
      const transport = this.#webrtcTransport;

      // A copy skips the host's check of the account, so the next account must not see it.
      this.#attachments.clear();
      this.#attachmentPreviews.clear();
      this.#attachmentPosters.clear();
      this.#media.clear();
      yield* this.forgetSavedCopies();
      if (!transport) return;
      yield* Effect.gen({ self: this }, function* () {
        // First: a session kept for the next run belongs to the account that leaves.
        yield* transport.forgetStoredSessions();
        yield* Effect.forEach(
          this.#store.servers.filter((server) => server.transport === "webrtc-v2"),
          (server) => transport.disconnect(server.id),
          { concurrency: "unbounded", discard: true },
        );
        // Again, because until here a host could still answer a read that started after the first time.
        // A player that asked again in this time must not leave its parts behind either.
      }).pipe(Effect.ensuring(Effect.sync(() => this.#media.clear())), Effect.ensuring(this.forgetSavedCopies()));
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly #syncWebRtcHosts = Effect.fn("RemoteManager.syncWebRtcHosts")(function* (
    this: RemoteServerManager,
  ): Effect.fn.Return<void, RemoteWorkflowError, RemoteRequest> {
    const transport = this.#webrtcTransport;
    if (!transport) return;
    yield* this.#directorySync.withPermit(this.#syncWebRtcHostsOnce(transport));
  });

  readonly #syncWebRtcHostsOnce = Effect.fn("RemoteManager.syncWebRtcHostsOnce")(function* (
    this: RemoteServerManager,
    transport: TeamWebRtcClientTransport,
  ): Effect.fn.Return<void, RemoteWorkflowError, RemoteRequest> {
    const email = yield* remoteDecode(() => this.#centralAccount.getEmail().trim().toLowerCase());
    const hosts = yield* transport.listHosts();
    // A reply to a request from the previous account must not become the new account's directory.
    if (email !== this.#copyAccount()) return;
    const localHostId = this.#getLocalHostId();
    this.#localMemberLimit = hosts.find((host) => host.hostId === localHostId)?.memberLimit ?? null;
    const followedHandovers = yield* followedHostKeyHandovers({
      hosts,
      servers: this.#store.servers,
      preservedIdentities: this.#store.preservedIdentities,
    });
    const { servers, removedHostIds, staleTransportHostIds, pinnedKeys } = reconcileWebRtcHosts({
      hosts,
      followedHandovers,
      isConnected: (hostId) => transport.isConnected(hostId),
      servers: this.#store.servers,
      preservedIdentities: this.#store.preservedIdentities,
      localHostId,
      isHiddenHost: (hostId) => this.#store.isHiddenHost(hostId),
      username: email.trim().toLowerCase(),
      keepOtherTransports: this.#allowLocalDevelopmentInvites,
      isThisComputer: (serverId) => this.#thisComputerServers.has(serverId),
    });
    for (const { hostId, publicKey } of pinnedKeys) transport.pinHostKey(hostId, publicKey);
    // This computer's own host uses the key that it lists. A joined host uses the key that is pinned.
    const keys = new Map(servers.map((server) => [server.id, server.publicKey]));
    const changeTimes = yield* hostKeyChangeTimes(hosts, (host) =>
      host.hostId === localHostId ? host.devicePublicKey : keys.get(host.hostId),
    );
    this.#keyChangedAt = new Map(
      [...changeTimes].map(([hostId, changedAt]) => [hostId === localHostId ? LOCAL_SERVER_ID : hostId, changedAt]),
    );
    for (const serverId of removedHostIds) {
      yield* transport.disconnect(serverId).pipe(Effect.catch(() => Effect.void));
      this.#clearServerConnectionState(serverId);
      this.#forgetSavedCopies(serverId);
    }
    // Before the store changes, because after it `ensure` answers for the new entry: it branches on
    // the transport it finds and starts the WebRTC one beside an HTTPS controller it never aborts,
    // so both would deliver the same events and the socket for an entry that no longer exists could
    // still mark a healthy host offline. No `disconnect` -- see `staleTransportHostIds`.
    for (const serverId of staleTransportHostIds) this.#clearServerConnectionState(serverId);
    if (email !== this.#copyAccount()) return;
    const selected = this.#store.find(this.#store.activeServerId);
    const previous = this.#directoryAccount ?? (selected?.transport === "webrtc-v2" ? selected.username : null);
    if (previous && previous !== email && this.#store.selection.unreadableActiveServerId === null) {
      this.#lastServerByAccount.set(previous, this.#store.activeServerId);
      const remembered = this.#lastServerByAccount.get(email);
      const allowed = remembered && servers.some((server) => server.id === remembered && server.username === email);
      this.#store.setActiveServerId(allowed && remembered ? remembered : LOCAL_SERVER_ID);
    }
    this.#directoryAccount = email;
    yield* this.#store.replaceServers(servers);
  });

  #handleWebRtcEvent(serverId: string, event: AgentEvent | TeamRealtimeEvent): void {
    if (event.type === "team-identity") {
      this.#applyServerIdentity(serverId, event);
    } else if (event.type === "team-presence") {
      this.#presence.accept(serverId, event.snapshot);
    } else if (event.type === "team-direct-message") this.emit("directMessage", serverId, event);
    else if (event.type === "team-direct-typing") this.emit("directTyping", serverId, event);
    else if (event.type === "host-restart") this.#applyHostRestart(serverId, event);
    else if (event.type === "host-appearance") this.#applyHostAppearance(serverId, event);
    else if (event.type === "machine-alert") this.emit("machineAlert", serverId, event);
    else if (event.type === "live-voice") this.emit("liveVoice", serverId, event);
    else if (event.type === "remote-computer-call") this.emit("remoteComputerCall", serverId, event);
    else if (event.type === "session-runner-call") this.emit("sessionRunnerCall", serverId, event);
    else this.#background(this.#owned(this.#refresh.forward(serverId, event)));
  }

  /** A host that restarts into an update is away for a short time: it keeps the fast retry for a limited time. */
  #awaitsHostRestart(serverId: string): boolean {
    if (!this.#connections.hostRestartFor(serverId)) return false;
    const now = Date.now();
    const since = this.#hostRestartAway.get(serverId) ?? now;
    this.#hostRestartAway.set(serverId, since);
    if (now - since < HOST_RESTART_RETRY_MS) return true;
    this.#hostRestartAway.delete(serverId);
    this.#plannedRestarts.end(serverId);
    if (this.#connections.setHostRestart(serverId, null)) this.#emitChanged();
    return false;
  }

  #applyHostRestart(serverId: string, { state, version }: HostRestartEvent): void {
    if (state === "restarting")
      this.#plannedRestarts.announce(
        serverId,
        this.#connections.statusFor(serverId).compatibility?.hostAppVersion ?? null,
        version,
      );
    else this.#plannedRestarts.end(serverId);
    if (this.#connections.setHostRestart(serverId, state === "none" ? null : { state, version })) this.#emitChanged();
  }

  // Best effort, the same as the screen sharing flag. The host sends an identity whenever it changes,
  // so a store that cannot be written must not turn one of them into an uncaught exception in the main
  // process. The new name stays in memory and the next write of any field saves it.
  #applyServerIdentity(serverId: string, identity: { serverName: string; logoVersion: string | null }): void {
    this.#background(
      this.#owned(
        this.#store.update(serverId, { name: identity.serverName, logoVersion: identity.logoVersion }).pipe(
          Effect.tap(() => Effect.sync(() => this.#emitChanged())),
          Effect.catch(() => Effect.void),
        ),
      ),
    );
  }

  // Best effort, as the identity is: the host sends the appearance at each connect and change.
  #applyHostAppearance(serverId: string, { appearance }: HostAppearanceEvent): void {
    if (sameAppearance(this.#store.find(serverId)?.appearance, appearance)) return;
    this.#background(
      this.#owned(
        this.#store.update(serverId, { appearance }).pipe(
          Effect.tap(() => Effect.sync(() => this.#emitChanged())),
          Effect.catch(() => Effect.void),
        ),
      ),
    );
  }

  #emitChanged(): void {
    this.#syncFocusUse();
    this.emit("changed", this.list());
  }

  #syncFocusUse(): void {
    const serverId = this.#store.activeServerId;
    const focused =
      !this.#stopping &&
      this.#appFocused &&
      this.#connections.stateFor(serverId) === "online" &&
      this.supportsCapability(serverId, FOCUS_USE_CAPABILITY);
    this.#focusUse.setTarget(focused ? serverId : null);
  }
}

function sameAppearance(left: ServerAppearance | null | undefined, right: ServerAppearance | null): boolean {
  if (!left || !right) return (left ?? null) === right;
  return left.shape === right.shape && left.color === right.color;
}

function requiredServerSummary(servers: ServerSummary[], serverId: string): ServerSummary {
  const server = servers.find((candidate) => candidate.id === serverId);
  if (!server) throw new Error(sourceText("error.remote.serverNotLoaded"));
  return server;
}

/**
 * The body of a host file, read in parts so that `progress` gets the bytes as they arrive. The total
 * is the length that the host names, or the size that the message names.
 */
async function countedResponseBytes(
  response: Response,
  progress: RemoteFileProgress,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array(await response.arrayBuffer());
  const stop = () => void reader.cancel().catch(() => undefined);
  signal.addEventListener("abort", stop, { once: true });
  try {
    const named = Number(response.headers.get("content-length"));
    const total = Number.isSafeInteger(named) && named > 0 ? named : progress.size;
    const parts: Uint8Array[] = [];
    let received = 0;
    progress.onProgress(0, total);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      received += value.byteLength;
      progress.onProgress(Math.min(received, total), total);
    }
    const bytes = new Uint8Array(received);
    let offset = 0;
    for (const part of parts) {
      bytes.set(part, offset);
      offset += part.byteLength;
    }
    return bytes;
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

/**
 * The body of a host file. With `maxBytes`, a preview that names a larger size stops before it reads
 * the body. A host that names no size is read, and the result is checked.
 */
async function fileResponseBytes(response: Response, maxBytes: number | undefined): Promise<Uint8Array> {
  if (maxBytes !== undefined && Number(response.headers.get("content-length")) > maxBytes) {
    await response.body?.cancel();
    throw new Error(sourceText("error.attachment.previewTooLarge"));
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (maxBytes !== undefined && bytes.byteLength > maxBytes)
    throw new Error(sourceText("error.attachment.previewTooLarge"));
  return bytes;
}
