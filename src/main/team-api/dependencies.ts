import type { SharedRoomsRequest, SharedRoomsResult } from "@pokebots/contracts/shared-rooms";
import type { AttachmentPoster } from "@pokebots/contracts/team-protocol/attachment-poster-v1";
import type { Effect } from "effect";
import type { BrainService } from "../../backend/brain-service";
import type { ChannelService } from "../../backend/channel-service";
import type { AcpRegistry } from "../acp-registry";
import type { AgentAccessStore } from "../agent-access-store";
import type { AgentAdminSettingsService } from "../agent-admin-settings";
import type { AgentDefaultsSettingsService } from "../agent-defaults-settings";
import type { AgentFolders } from "../agent-folders";
import type { AgentHostSettingsService } from "../agent-host-settings";
import type { AgentInstructionsFiles } from "../agent-instructions-files";
import type { AgentMarketplaceService } from "../agent-marketplace-service";
import type { AgentMemoryLimitSetting } from "../agent-memory-limit-preference-store";
import type { AgentTemplateService } from "../agent-template-service";
import type { PreviewFile } from "../attachment-previews";
import type { listBackgroundProcesses, stopBackgroundProcess } from "../background-processes";
import type { BrowserProfileService } from "../browser-profile-service";
import type { BrowsingMemoryPreferenceStore } from "../browsing-memory-preference-store";
import type { ChannelBridgeService } from "../channel-bridge-service";
import type { ChatPulls } from "../chat-pulls";
import type { ClaudeAiToolsControl } from "../claude-ai-tools-preference-store";
import type { ClaudeCompactWindowControl } from "../claude-compact-window-preference-store";
import type { ClaudeUserSetupControl } from "../claude-user-setup-preference-store";
import type { CustomAgentChanges } from "../custom-agent-changes";
import type { PeerCustomProviderChanges } from "../custom-provider-changes";
import type { WorkflowGitHubDirectory } from "../github-rest";
import type { HostEventsApi } from "../host-events-api";
import type { HostEventsService } from "../host-events-service";
import type { HostReleaseService } from "../host-release-service";
import type { HostService } from "../host-service";
import type { HostTurnLimitsPreferenceStore } from "../host-turn-limits-preference-store";
import type { MachineAlertMonitor } from "../machine-alerts";
import type { MemoryReviewPreferenceStore } from "../memory-review-preference-store";
import type { ModelVisibility } from "../model-visibility";
import type { PreferenceFileFailure } from "../preference-file";
import type { PromptCacheTtlPreferenceStore } from "../prompt-cache-ttl-preference-store";
import type { ProviderCredentialStore } from "../provider-credential-store";
import type { ProviderDetection } from "../provider-detection";
import type { ProviderDetectionSettingsStore } from "../provider-detection-settings-store";
import type { ProviderEnvironmentControl } from "../provider-environment-store";
import type { ProviderRuntimeManager } from "../provider-runtime-manager";
import type { RemoteWorkflowError } from "../remote-service-effects";
import type { RequestedUpdate } from "../requested-update";
import type { RoomsService } from "../rooms-service";
import type { RunnerPrograms } from "../runner-programs";
import type { ServerAuditStore } from "../server-audit-store";
import type { ServerPersonalityPreferenceStore } from "../server-personality-preference-store";
import type { ServerTimezonePreferenceStore } from "../server-timezone-preference-store";
import type { SkillLearningPreferenceStore } from "../skill-learning-preference-store";
import type { SkillMarketplaceService } from "../skill-marketplace-service";
import type { PokebotsIntegrationRoutes } from "./route-pokebots-integrations";
import type { ShiplyConversations, TeamApiShiply } from "./route-shiply";
import type { TeamApiVoiceDictionary } from "./route-voice-dictionary";
// What `TeamApiServer` needs from the rest of the main process, and nothing else.
//
// Every service arrives as a `Pick<>` of the real class. The point is not brevity: the Team API is
// reachable from outside the machine, so the narrow type is the written-down list of what a remote
// caller can eventually reach, and widening one to the whole store is how something that was never
// meant to be remote becomes remote. The route modules under this directory each declare their own
// still-narrower `*RouteDependencies` over these.

import type {
  AgentEvent,
  AgentModelId,
  AgentNotificationLevelsSnapshot,
  AgentProviderId,
  CentralAuthUser,
  DirectMessageRealtimeEvent,
  DirectTypingRealtimeEvent,
  IntegrationStatus,
  McpAccessLevel,
  RemoteControlAccess,
  RoutineResultConnectionOption,
  RoutineResultDestination,
  RoutineResultRoutineInput,
  SaveSetupInput,
  ServerNotificationLevel,
  SetAgentNotificationLevelInput,
  SetRoutineResultDestinationInput,
  SidebarLayoutSnapshot,
  SidebarPin,
  SidebarPinsSnapshot,
  TeamMemberSummary,
  TeamPresenceSnapshot,
  ThreadSettlementPatch,
  ThreadSettlementSnapshot,
  UpdateHostIdentityInput,
  VoiceLiveEvent,
} from "@pokebots/contracts/ipc";
import type { Logger } from "@pokebots/logging";
import type { AgentService } from "../../backend/agent-service";
import type { BrowserHost } from "../../backend/browser-host";
import type { CrmPeopleOperations } from "../../backend/crm/crm-handle";
import type { IntegrationCredential } from "../../backend/integration-credential";
import type { MailboxStore } from "../../backend/mailbox-store";
import type { MessagingService } from "../../backend/messaging/messaging-service";
import type { RoutineFlowsHandle } from "../../backend/routine-flows/routine-flows";
import type { SidebarLayoutStore } from "../../backend/sidebar-layout-store";
import type { StorageUsageService } from "../../backend/storage-usage";
import type { TeamChatStore } from "../../backend/team-chat-store";
import type { WorkflowsHandle } from "../../backend/workflows/workflows";
import type { AgentComputerService } from "../agent-computer-service";
import type { AgentImportService } from "../agent-import-service";
import type { BitwardenConnectorService } from "../bitwarden-connector-service";
import type { BrainContextControl } from "../brain-context-preference-store";
import type { BrowserViewGateway } from "../browser-view-gateway";
import type { DeviceViewGateway } from "../device-view-gateway";
import type { GitHubConnectorService } from "../github-connector-service";
import type { HermesImportService } from "../hermes-import-service";
import type { HomeAgentRulesControl } from "../home-agent-rules-preference-store";
import type { HostedSiteDesktopService } from "../hosted-site-service";
import type { InstanceTransferService } from "../instance-transfer-service";
import type { McpToolRuntimePreparation } from "../ipc/mcp-server-handlers";
import type { LibraryFoldersService } from "../library-folders-service";
import type { LiveActivityPushService } from "../live-activity-push";
import type { McpAccessControl } from "../mcp-access-store";
import type { McpHostSignIns } from "../mcp-host-sign-ins";
import type { McpServerOwnersStore } from "../mcp-server-owners-store";
import type { OnePasswordConnectorService } from "../onepassword-connector-service";
import type { PasswordManagersService } from "../password-managers/password-managers-service";
import type { ProviderAccountsHost } from "../provider-accounts-host";
import type { ProviderHostSignIns } from "../provider-host-sign-ins";
import type { PushNotificationService } from "../push-notifications";
import type { RemoteComputerHost } from "../remote-computer-host";
import type { RemoteScreenGateway } from "../remote-screen-gateway";
import type { RoomsListeningControl } from "../rooms-listening-preference-store";
import type { SessionRunnerHost } from "../session-runner-host";
import type { SignInRelayHost } from "../sign-in-relay-host";
import type { TeamStore } from "../team-store";
import type { ThreadAutoArchiveControl } from "../thread-auto-archive";
import type { VaultService } from "../vault-service";

type TeamApiAgentMethods = Pick<
  AgentService,
  | "preferredProvider"
  | "newAgentProvider"
  | "getStatus"
  | "getRuntimeSnapshot"
  | "getUsage"
  | "getAnalytics"
  | "getHostAnalytics"
  | "listModels"
  | "listAgents"
  | "sidebarChatIds"
  | "listConversationReads"
  | "generateProfile"
  | "askSideQuestion"
  | "saveSkillSuggestion"
  | "withdrawFeedback"
  | "saveProfile"
  | "createAgent"
  | "committedAgentDuplication"
  | "duplicateAgent"
  | "commitAgentDuplication"
  | "updateAgent"
  | "deleteAgent"
  | "getMemorySelection"
  | "setMemoryInclusion"
  | "listMemories"
  | "createMemory"
  | "updateMemory"
  | "deleteMemory"
  | "clearMemories"
  | "listRoutines"
  | "createRoutine"
  | "updateRoutine"
  | "deleteRoutine"
  | "testRoutine"
  | "listRoutineRuns"
  | "listChannelMemories"
  | "createChannelMemory"
  | "updateChannelMemory"
  | "deleteChannelMemory"
  | "clearChannelMemories"
  | "listChannelRoutines"
  | "createChannelRoutine"
  | "updateChannelRoutine"
  | "deleteChannelRoutine"
  | "testChannelRoutine"
  | "listChannelRoutineRuns"
  | "setAvatar"
  | "resolveAvatar"
  | "readConversation"
  | "readConversationFor"
  | "readConversationPageFor"
  | "searchConversationMessages"
  | "searchConversationFiles"
  | "markConversationRead"
  | "markConversationUnread"
  | "prepareImportedAttachments"
  | "discardDraftAttachment"
  | "resolveSharedFile"
  | "resolveWorkspaceFile"
  | "resolveLocalWorkspaceFile"
  | "listWorkspaceDirectory"
  | "sendMessage"
  | "listQueue"
  | "listActiveQueues"
  | "listQueueWaits"
  | "listSteerWaits"
  | "sendSteerNow"
  | "acknowledgeFailedTurn"
  | "setMessageReaction"
  | "deleteConversationMessage"
  | "listPinnedMessages"
  | "setMessagePinned"
  | "cancelQueuedMessage"
  | "listWaits"
  | "cancelWait"
  | "steerQueuedMessage"
  | "updateQueuedMessage"
  | "editQueuedMessage"
  | "reorderQueue"
  | "interrupt"
  | "clearAgentContext"
  | "deleteAgentHistory"
  | "clearChannelContext"
  | "compactChannelContext"
  | "deleteChannelHistory"
  | "compactAgentContext"
  | "compactTaskContext"
  | "agentIdForRequest"
  | "threadIdForRequest"
  | "pendingApproval"
  | "respondToPrompt"
  | "respondToApproval"
  | "respondToBrowserSecret"
  | "respondToBrowserTakeover"
>;

export type TeamApiAgents = TeamApiAgentMethods &
  Partial<ShiplyConversations> & {
    /** With `memberId`, the event is only for the connections of that member. */
    on: (event: "event", listener: (event: AgentEvent, memberId?: string) => void) => void;
    off: (event: "event", listener: (event: AgentEvent, memberId?: string) => void) => void;
  };

/**
 * The MCP half of `AgentService`, kept as its own option rather than folded into `TeamApiAgents`:
 * its presence is what `#protocolSupport` advertises the capability on, exactly as `channels` is.
 */
export type TeamApiMcpServers = Pick<
  AgentService,
  "listMcpServers" | "saveMcpServer" | "removeMcpServer" | "setMcpServerEnabled" | "testMcpServer"
>;

/**
 * Who added each MCP server. Its presence, beside `mcpServers`, is what `#protocolSupport` advertises
 * `mcp-member-access-v1` on.
 */
export type TeamApiMcpServerOwners = Pick<McpServerOwnersStore, "addedBy" | "add" | "remove"> & {
  /**
   * The level of a member for an MCP server (`mcp-access-v1`). Absent on a host without the access
   * entries: a member then manages a server that the member added, and uses each other one.
   */
  level?(mcpServerId: string, memberId: string): McpAccessLevel;
};

/**
 * Which agents get each MCP server, and the level of each role for it. Its presence, beside
 * `mcpServers`, is what `#protocolSupport` advertises `mcp-access-v1` on.
 */
export type TeamApiMcpAccess = McpAccessControl;

/** Its presence, beside `mcpServers`, is what `#protocolSupport` advertises `mcp-sign-in-v1` on. */
export type TeamApiMcpSignIns = Pick<
  McpHostSignIns,
  "start" | "status" | "cancel" | "signOut" | "list" | "app" | "saveApp" | "removeApp"
>;

/**
 * `connectors-v1`: the GitHub connection and the messaging connections of this host. The WhatsApp
 * methods serve `whatsapp-connector-v1`.
 */
/** The shared rooms of this server's owner (`shared-rooms-service.ts`). */
export interface TeamApiSharedRooms {
  execute(
    request: SharedRoomsRequest,
    owner: { id: string; name: string },
  ): Effect.Effect<SharedRoomsResult, { readonly cause: unknown }>;
}

export interface TeamApiConnectors {
  github: Pick<GitHubConnectorService, "status" | "pages" | "connect" | "cancel" | "disconnect" | "repositories">;
  messaging: Pick<
    MessagingService,
    | "slackOverview"
    | "discordOverview"
    | "telegramOverview"
    | "connectSlackWorkspace"
    | "connectDiscordGuild"
    | "connectTelegramChat"
    | "completeSlackWorkspace"
    | "completeDiscordGuild"
    | "disconnectSlackWorkspace"
    | "disconnectDiscordGuild"
    | "disconnectTelegramChat"
    | "reconnect"
    | "setEnabled"
    | "addOrchestrator"
    | "addTelegramOrchestrator"
    | "discordAccess"
    | "listDiscordRoles"
    | "setDiscordAccess"
    | "whatsappOverview"
    | "whatsappLinkState"
    | "startWhatsAppLink"
    | "cancelWhatsAppLink"
    | "disconnectWhatsAppNumber"
    | "addWhatsAppOrchestrator"
    | "listWhatsAppGroups"
    | "addWhatsAppSender"
    | "removeWhatsAppSender"
    | "answerWhatsAppRequest"
    | "setWhatsAppOwnNumber"
    | "setWhatsAppWorkingMessage"
    | "setWhatsAppStatusReactions"
  >;
}

/**
 * Its presence, beside `mcpServers`, is what `#protocolSupport` advertises `sign-in-relay-v1` on, and
 * beside `providerAccounts` too, `provider-account-relay-v1`.
 */
export type TeamApiSignInRelay = Pick<
  SignInRelayHost,
  "startMcp" | "startProvider" | "startProviderAccount" | "startLink" | "status" | "complete" | "cancel"
>;

/**
 * Its presence is what `#protocolSupport` advertises `provider-host-sign-in-v1` on. Only a Linux host
 * passes it: there the Gemini CLI prints its sign-in page instead of opening a browser.
 */
export type TeamApiProviderHostSignIns = Pick<ProviderHostSignIns, "start" | "status" | "cancel">;

/** Its presence is what `#protocolSupport` advertises `provider-accounts-v1` on. The routes are admin-only. */
export type TeamApiProviderAccounts = Pick<
  ProviderAccountsHost,
  | "list"
  | "models"
  | "pools"
  | "setPool"
  | "usage"
  | "startSignIn"
  | "signInStatus"
  | "cancelSignIn"
  | "connectKey"
  | "startCodeSignIn"
  | "submitCodeSignIn"
  | "codeSignInStatus"
  | "cancelCodeSignIn"
  | "rename"
  | "remove"
  | "setAgentAccount"
>;

/** Its presence is what `#protocolSupport` advertises `provider-usage-reset-v1` on. The routes are admin-only. */
export type TeamApiProviderUsageResets = Pick<AgentService, "providerUsageResets" | "resetProviderUsage">;

/** Its presence is what `#protocolSupport` advertises `provider-sign-out-v1` on. The route is admin-only. */
export type TeamApiProviderSignOut = Pick<AgentService, "signOutProvider">;

/** Its presence is what `#protocolSupport` advertises `storage-v1`, `storage-disk-v1` and `storage-user-files-v1` on. */
export type TeamApiStorage = Pick<StorageUsageService, "usage" | "deleteFile" | "clear" | "disk" | "diskUse">;
/** Its presence is what `#protocolSupport` advertises `library-folders-v1` on. Each member reads and changes the folders. */
export type TeamApiLibraryFolders = Pick<LibraryFoldersService, "snapshot" | "change" | "removeAgent" | "removeFiles">;
/** `machine-resources-v1`: the machine use and its alerts. The routes are admin-only. */
export type TeamApiMachine = Pick<
  MachineAlertMonitor,
  "metrics" | "alerts" | "setAlerts" | "canBeResponsible" | "pending" | "subscribe"
>;
/**
 * `background-processes-v1`: the programs that the host's agents left running. The routes are
 * admin-only. The list redacts each command line, as Server Settings > Storage on this computer does.
 */
export interface TeamApiBackgroundProcesses {
  list(): ReturnType<typeof listBackgroundProcesses>;
  stop(id: string): ReturnType<typeof stopBackgroundProcess>;
}
/** `hosted-sites-v1`: the openbot.site sites of this server. Members list; only admins delete. */
export type TeamApiHostedSites = Pick<HostedSiteDesktopService, "listServerSites" | "deleteServerSite">;

/** Its presence is what `#protocolSupport` advertises `agent-hidden-v1` on. Any member can use it. */
export type TeamApiHiddenAgents = Pick<AgentService, "listHiddenAgents" | "setAgentHidden">;

/**
 * `routine-run-place-v1` and `routine-pause-reasons-v1`: the routine records of each agent, of every
 * trigger kind.
 */
export type TeamApiRoutineRunPlaces = Pick<AgentService["routineRecords"], "list" | "get" | "save">;

/**
 * `agent-notification-levels-v1`: the level that each member chose for this server and for each agent.
 * The host keeps the levels of the owner under one key, so its desktop app and its phones read the
 * same levels.
 */
export interface TeamApiAgentNotificationLevels {
  snapshot(memberId: string, hidden: ReadonlySet<string>): AgentNotificationLevelsSnapshot;
  set(memberId: string, input: SetAgentNotificationLevelInput): Effect.Effect<unknown, PreferenceFileFailure>;
  setServer(memberId: string, level: ServerNotificationLevel | null): Effect.Effect<unknown, PreferenceFileFailure>;
  /** Calls `listener` with the member after each change of their levels, from any of their devices. */
  subscribe(listener: (memberId: string) => void): () => void;
}

/**
 * `thread-settlement-v1`: where the sidebar puts each chat of each member. The host keeps the states of
 * the owner under one key, so its desktop app and its phones read the same states.
 */
export interface TeamApiThreadSettlement {
  snapshot(memberId: string, hidden: ReadonlySet<string>): ThreadSettlementSnapshot;
  update(
    memberId: string,
    patches: readonly ThreadSettlementPatch[],
    hidden: ReadonlySet<string>,
    seed: boolean,
    // An unsettle of an archived side thread restores it, and the restore can fail (`thread-settlement-archived-v1`).
  ): Effect.Effect<ThreadSettlementSnapshot, PreferenceFileFailure | { readonly cause: unknown }>;
  /** Calls `listener` with the member after each change of their states, from a device or the host. */
  subscribe(listener: (memberId: string) => void): () => void;
}

/**
 * `sidebar-pins-v1`: the chats that each member pinned on this server, in their order. The host keeps
 * the pins of the owner under one key, so its desktop app and its phones read the same pins.
 */
export interface TeamApiSidebarPins {
  snapshot(memberId: string, hidden: ReadonlySet<string>): SidebarPinsSnapshot;
  set(
    memberId: string,
    items: SidebarPin[],
    hidden: ReadonlySet<string>,
  ): Effect.Effect<SidebarPinsSnapshot, PreferenceFileFailure>;
  seed(
    memberId: string,
    items: SidebarPin[],
    hidden: ReadonlySet<string>,
  ): Effect.Effect<SidebarPinsSnapshot, PreferenceFileFailure>;
  /** Calls `listener` with the member after each change of their pins, from any of their devices. */
  subscribe(listener: (memberId: string) => void): () => void;
}

/**
 * Its presence is what `#protocolSupport` advertises `agent-tasks-v1` and `agent-threads-v1` on. A member
 * who can send a message to the agent can use it. It also moves a queued message into a task, under
 * `agent-queue-task-v1`.
 */
export type TeamApiAgentTasks = Pick<
  AgentService,
  | "listAgents"
  | "listTasks"
  | "taskLists"
  | "launchedTaskIds"
  | "orphanTaskIds"
  | "readTask"
  | "readTaskPage"
  | "readTaskAround"
  | "startTask"
  | "sendMessage"
  | "stopTask"
  | "closeTask"
  | "reopenTask"
  | "renameTask"
  | "promoteTask"
  | "updateTaskRuntime"
  | "deleteTask"
  | "listTaskReads"
  | "markTaskRead"
  | "branchTask"
  | "runQueuedMessageAsTask"
  | "listSessionPlacements"
  | "updateSessionPlacement"
>;

/**
 * Its presence is what `#protocolSupport` advertises `browser-profiles-v1` on. Only admins change
 * profiles; any member reads the profile labels of the tabs they can see.
 */
export type TeamApiBrowserProfiles = BrowserProfileService;

/** Its presence is what `#protocolSupport` advertises `agent-import-v1` on. Any member can use it. */
export type TeamApiAgentImport = Pick<
  AgentImportService,
  "stageUpload" | "openUpload" | "writeUpload" | "stageParts" | "apply" | "discard"
>;

/**
 * Its presence is what `#protocolSupport` advertises `hermes-import-v1` on. Only owners and admins use
 * it. `read` reads the Hermes folder of the host; the client cannot name a folder.
 */
export interface TeamApiHermesImport extends Pick<HermesImportService, "apply" | "discard"> {
  read: () => ReturnType<HermesImportService["stage"]>;
}

/**
 * Its presence is what `#protocolSupport` advertises `instance-transfer-v1` and
 * `instance-transfer-chunks-v1` on. Only admins use it.
 */
export type TeamApiInstanceTransfer = Pick<
  InstanceTransferService,
  "summary" | "exportForMember" | "stageUpload" | "apply" | "discard" | "chunks"
>;

/**
 * Its presence is what `#protocolSupport` advertises `routine-flows-v1` on. Any member who can see
 * every agent a flow touches can use it.
 */
export type TeamApiRoutineFlows = Pick<
  RoutineFlowsHandle,
  "canvas" | "savePosition" | "removePosition" | "connect" | "disconnect" | "updateLink" | "agentsOf" | "stopRun"
>;

/**
 * Its presence is what `#protocolSupport` advertises `workflows-v1` on. Any member who can see every
 * agent of a workflow can use it; see `workflows-v1.ts` for the grant.
 */
export type TeamApiWorkflows = Pick<
  WorkflowsHandle,
  | "list"
  | "listWithGraphs"
  | "get"
  | "create"
  | "rename"
  | "remove"
  | "saveGraph"
  | "versions"
  | "restoreVersion"
  | "versionGraph"
  | "startRun"
  | "runStep"
  | "stopStep"
  | "stopRun"
  | "retryStep"
  | "decide"
  | "runs"
  | "run"
  | "workflowOf"
  | "githubHistory"
  | "githubLastEvent"
  | "keepPicture"
  | "mediaProviders"
  | "mediaCredits"
  | "mediaCatalog"
  | "mediaPrice"
> &
  Pick<HostEventsService, "rotateWorkflowSecret"> & {
    /**
     * Its presence is what `#protocolSupport` advertises `workflows-github-v1` on; see
     * `workflows-github-v1.ts` for the grant.
     */
    github?: WorkflowGitHubDirectory;
  };

/**
 * Its presence is what `#protocolSupport` advertises `crm-v1` on. Only owners and admins use it; see
 * `crm-v1.ts` for the grant.
 */
export type TeamApiCrm = CrmPeopleOperations;

/** The setup choice of this computer: the same file and the same service step as the local Settings save. */
interface TeamApiDefaultProvider {
  get(): Effect.Effect<ProviderDefaultSetting, { readonly cause: unknown }>;
  set(input: SaveSetupInput): Effect.Effect<ProviderDefaultSetting, { readonly cause: unknown }>;
}

export interface ProviderDefaultSetting {
  provider: AgentProviderId | null;
  model: AgentModelId | null;
}

/** A server on this computer, as `local-servers-v1` sends it. */
interface TeamApiLocalServer {
  serverId: string;
  name: string;
  /** Registered for the owner's account, so the owner's devices list it. */
  published: boolean;
}

interface TeamApiLocalServerList {
  servers: TeamApiLocalServer[];
  limit: number;
}

/**
 * The admin routes, one member per optional capability. A member's presence is what
 * `#protocolSupport` advertises its capability on; every route behind it requires an owner or admin.
 */
export interface TeamApiAdmin {
  acpRegistry?: {
    [Method in "search" | "listInstalled" | "status" | "install" | "cancel" | "uninstall"]: OmitThisParameter<
      AcpRegistry[Method]
    >;
  };
  /** `custom-agents-v1`: the custom ACP agents of this host. */
  customAgents?: Pick<CustomAgentChanges, "list" | "save" | "remove">;
  /** Read-only release discovery, independent of permission to install. */
  release?: Pick<HostReleaseService, "snapshot" | "check">;
  /** `agent-admin-v1`: access and auto-approve of one agent. */
  agents?: AgentAdminSettingsService;
  /**
   * `agent-host-settings-v1`: Computer Use, local scripts and the busy-message mode of one agent.
   * `agent-backup-models-v1`: its backup models.
   * `agent-task-limit-v1`: how many of its tasks run at the same time.
   * `agent-new-chat-v1`: whether it starts a new chat itself when its chat gets long.
   * `agent-plan-card-v1`: whether it shows its plan card before a long task.
   */
  agentHost?: AgentHostSettingsService;
  /** `agent-defaults-v1`: the agent defaults of this computer, and which agents follow them. */
  agentDefaults?: AgentDefaultsSettingsService;
  /** `agent-folders-v1`: the folders that one agent can change besides its workspace. */
  folders?: Omit<AgentFolders, "requireAgent">;
  /** `agent-instructions-v1`: read and save the instruction file of one agent. */
  instructions?: Pick<AgentInstructionsFiles, "listAgents" | "read" | "save">;
  sessionSettings?: Pick<
    AgentService,
    "readAgentSessionSettings" | "setAgentSessionSetting" | "resetAgentSessionSetting"
  >;
  /**
   * `skills-admin-v1`: list, install, remove and enable the skills of one agent. `github-skills-v1`:
   * read the skills under a GitHub link.
   */
  skills?: Pick<SkillMarketplaceService, "listInstalled" | "install" | "uninstall" | "setEnabled" | "readGithub">;
  /** `shared-tables-v1`: list and delete the tables the agents share. */
  sharedTables?: Pick<AgentService, "listTables" | "deleteTable">;
  /**
   * `agent-install-v1`: add an agent from a marketplace listing or a shared template. Both must be set.
   * `agent-update-v1`: update an agent from a listing; needs only `marketplaceAgents`.
   * `agent-publish-v1`: publish, update and unpublish an agent's share link; needs only `agentTemplates`.
   */
  marketplaceAgents?: Pick<AgentMarketplaceService, "install">;
  agentTemplates?: Pick<AgentTemplateService, "install" | "preview" | "publish" | "unpublish">;
  /** `providers-v1`: code sign-in, provider API keys, managed CLI runtimes and custom endpoints. */
  providers?: TeamApiProviders;
  /** `host-admin-v1`: the server name and logo. */
  identity?: TeamApiHostIdentity;
  /** `host-runners-v1`: the paired headless runners, their program versions and updates. */
  runners?: RunnerPrograms;
  /** `host-update-v1`: the app update of this computer. Advertised also when the host user turned it off. */
  update?: Pick<
    RequestedUpdate,
    "snapshot" | "progress" | "check" | "start" | "requestWhenIdle" | "cancel" | "changeSettings"
  >;
  /**
   * `host-provider-update-v1`: the "Update providers automatically" switch of this computer. Needs only the
   * update service, so a host advertises it with `update`.
   */
  providerUpdate?: Pick<RequestedUpdate, "providerUpdates" | "changeProviderUpdates">;
  /**
   * `host-restart-v1`: restart this host now. Only a self-hosted server has it: its service manager
   * starts the app again after it quits. The host answers before it closes.
   */
  restart?: { request(memberId: string): void };
  /** `host-timezone-v1`: the server timezone. */
  timezone?: Pick<ServerTimezonePreferenceStore, "get" | "set">;
  /** `host-turn-limits-v1`: the total turn limit and the default task limit of each agent. */
  turnLimits?: Pick<HostTurnLimitsPreferenceStore, "get" | "set">;
  /** `host-personality-v1`: how the server's agents talk while they work. Any member reads it. */
  personality?: Pick<ServerPersonalityPreferenceStore, "get" | "set">;
  /** `host-key-rotation-v1`: the owner changes this host's key. Resolves with the new public key. */
  hostKey?: { rotate(): Effect.Effect<{ publicKey: string }, RemoteWorkflowError> };
  /**
   * `local-servers-v1`: the servers that the desktop app runs on this computer. Only the desktop app's
   * own server has it, not a server on this computer, a hosted server or a server mode host.
   */
  localServers?: {
    list(): Effect.Effect<TeamApiLocalServerList, RemoteWorkflowError>;
    create(name: string): Effect.Effect<TeamApiLocalServer, RemoteWorkflowError>;
    /** Moves the server's data to the Trash and removes it from the account. */
    delete(serverId: string): Effect.Effect<void, RemoteWorkflowError>;
  };
  /** `agent-memory-limit-v1`: how many memories each agent of this computer can keep. */
  memoryLimit?: AgentMemoryLimitSetting;
  /** `memory-review-v1`: how often this computer's agents review their memories in the background. */
  memoryReview?: MemoryReviewPreferenceStore;
  /** `skill-learning-v1`: what this computer's memory reviews do when a chat teaches an agent a skill. */
  skillLearning?: SkillLearningPreferenceStore;
  /** `browsing-memory-v1`: whether this computer learns from what people do in agent tabs they hold. */
  browsingMemory?: BrowsingMemoryPreferenceStore;
  /** `prompt-cache-ttl-v1`: how long the provider keeps the prompt cache of this computer's agents. */
  promptCacheTtl?: Pick<PromptCacheTtlPreferenceStore, "get" | "set">;
  /** `claude-user-setup-v1`: whether this computer's Claude agents load the Claude Code setup of its user. */
  claudeUserSetup?: ClaudeUserSetupControl;
  homeAgentRules?: HomeAgentRulesControl;
  /** `brain-context-v1`: whether this computer's agents start a new chat with Second Brain context. */
  brainContext?: BrainContextControl;
  /** `rooms-listening-v1`: for which agents this computer listens to Rooms. */
  roomsListening?: Pick<RoomsListeningControl, "get" | "set">;
  /** `thread-auto-archive-v1`: when this computer archives the side threads of its agents by itself. */
  threadAutoArchive?: ThreadAutoArchiveControl;
  /** `claude-ai-tools-v1`: whether this computer's Claude agents get the claude.ai tools of its Claude sign-in. */
  claudeAiTools?: ClaudeAiToolsControl;
  /** `claude-compact-window-v1`: the size at which Claude Code compacts the chats of this computer's agents. */
  claudeCompactWindow?: ClaudeCompactWindowControl;
  /** `provider-environment-v1`: the variables that each process of a provider of this computer starts with. */
  providerEnvironment?: Pick<ProviderEnvironmentControl, "get" | "set">;
  /** `provider-detection-v1`: the local model servers and ACP agent commands that this computer finds. */
  providerDetection?: {
    detection: Pick<ProviderDetection, "scanModelServers" | "scanAgents" | "discoverModels">;
    settings: Pick<ProviderDetectionSettingsStore, "get" | "set">;
  };
  /** `model-visibility-v1`: which models the model picker of this computer shows, for each provider. */
  modelVisibility?: Pick<ModelVisibility, "settings" | "set" | "picker" | "listings">;
  /** `provider-default-v1`: the provider and model that a new agent of this computer starts on. */
  defaultProvider?: TeamApiDefaultProvider;
  /** `routine-results-v1`: the place where an agent routine sends its answers. */
  routineResults?: TeamApiRoutineResults;
  /** `routine-run-command-v1`: the command that runs one routine from a script on this computer. */
  routineRunCommand?: Pick<AgentService, "listAgents" | "automationRunCommand">;
}

/** A failure keeps its cause; a `RoutineResultError` cause is a refusal that the reader sees. */
interface TeamApiRoutineResults {
  options(): Effect.Effect<RoutineResultConnectionOption[]>;
  destination(
    input: RoutineResultRoutineInput,
  ): Effect.Effect<RoutineResultDestination | null, { readonly cause: unknown }>;
  setDestination(
    input: SetRoutineResultDestinationInput,
  ): Effect.Effect<RoutineResultDestination | null, { readonly cause: unknown }>;
}

interface TeamApiHostIdentity {
  updateIdentity(input: UpdateHostIdentityInput): Effect.Effect<void, RemoteWorkflowError>;
}

interface TeamApiProviders {
  service: Pick<
    AgentService,
    | "startProviderCodeLogin"
    | "submitProviderCodeLogin"
    | "cancelProviderCodeLogin"
    | "changeProviderCredential"
    | "clearProviderCredential"
    | "signInCodexWithApiKey"
    | "getStatus"
    | "setProviderOn"
  >;
  credentials: Pick<ProviderCredentialStore, "status" | "set" | "clear">;
  runtimes: Pick<
    ProviderRuntimeManager,
    "getStatus" | "download" | "cancel" | "checkForUpdates" | "startKeyProviderCli"
  >;
  customProviders: PeerCustomProviderChanges;
  /**
   * Whether this host can run the Claude pasted-code sign-in. `providers-v3` promises it, so a host
   * that cannot does not advertise `providers-v3`, and its clients keep the Codex-only `providers-v1`.
   */
  pasteSignIn: boolean;
}

export type TeamApiMailbox = Pick<MailboxStore, "resolveAttachment"> & {
  /**
   * Cheap existence check for a preview. It does not hash the file. Absent on test doubles,
   * which keep the full resolve path.
   */
  locateAttachment?(id: string): { mimeType: string; deleted: boolean } | null;
};
/** `attachment-preview-v1`: the file to send as the small copy of an image attachment (`AttachmentPreviews`). */
export interface TeamApiAttachmentPreviews {
  /** Null when the host has no copy and the file is too large to send as its own preview. */
  file(attachmentId: string, source: PreviewFile): Effect.Effect<PreviewFile | null>;
  /**
   * A small copy already on disk, or null. Absent on test doubles, which keep the full resolve path.
   * It does not read the original image.
   */
  cachedCopy?(attachmentId: string): Effect.Effect<PreviewFile | null>;
}
/** `attachment-poster-v1`: the small picture of a video attachment (`VideoPosters`). */
export interface TeamApiAttachmentPosters {
  /** Null when the host cannot decode the video. Fails when it cannot make the picture now. */
  poster(attachmentId: string, source: PreviewFile): Effect.Effect<AttachmentPoster | null, unknown>;
  /** The poster on disk, with no read of the video. Undefined when it is not made yet. */
  kept(attachmentId: string): Effect.Effect<AttachmentPoster | null | undefined>;
}
export type TeamApiSidebarLayout = Pick<
  SidebarLayoutStore,
  "getSnapshot" | "mutate" | "removeAgent" | "placeDuplicateAfter" | "withProfileAssignment"
> & {
  on: (event: "changed", listener: (layout: SidebarLayoutSnapshot) => void) => void;
  off: (event: "changed", listener: (layout: SidebarLayoutSnapshot) => void) => void;
};
export type TeamApiBrowser = Pick<
  BrowserHost,
  | "listTabs"
  | "getControlState"
  | "open"
  | "activate"
  | "navigate"
  | "reload"
  | "close"
  | "capturePreview"
  | "setVisible"
  | "getDisplayState"
  | "loadUrl"
  | "isPrivate"
  // A person's control of a tab, behind `browser-user-control`.
  | "takeUserControl"
  | "releaseUserControl"
  | "releaseUserControlHeldBy"
  | "releaseUserControlRefused"
  // A task that a person shows, behind `browser-teach-v1`.
  | "startTeach"
  | "stopTeach"
  // Behind `browser-page-state`.
  | "stop"
  // Behind `browser-color-scheme-v1`.
  | "setColorScheme"
  // Behind `browser-sign-in` and `browser-sign-in-storage-v1`.
  | "importSignIn"
  // The live view, behind `browser-view`. `browser-view-gateway.ts` is what reaches these; a route
  // cannot, because frames outlive the request that asked for them.
  | "startView"
  | "dispatchViewInput"
  | "copyViewSelection"
>;
export type TeamApiBrowserView = Pick<
  BrowserViewGateway,
  | "handlesUpgrade"
  | "handleUpgrade"
  | "stop"
  | "createSession"
  | "closeMemberSession"
  | "revokeTeamSession"
  | "closeRefusedSessions"
>;
/** `device-view-v1`: the devices of this host, and the sockets that show them. */
export type TeamApiDeviceView = Pick<
  DeviceViewGateway,
  "handlesUpgrade" | "handleUpgrade" | "stop" | "list" | "createSession" | "closeMemberSession" | "revokeTeamSession"
>;
export type TeamApiRemoteScreen = Pick<
  RemoteScreenGateway,
  | "handlesUpgrade"
  | "handleUpgrade"
  | "handlesHttp"
  | "handleHttp"
  | "stop"
  | "capabilities"
  | "createSession"
  | "selectDisplay"
  | "closeMemberSession"
  | "revokeTeamSession"
  | "revokeMember"
> &
  Partial<Pick<RemoteScreenGateway, "checkSetup" | "test">>;

/** `onepassword-connector-v1`: the 1Password connection of this host, by a service account token. */
export type TeamApiOnePasswordConnector = Pick<
  OnePasswordConnectorService,
  "status" | "refreshLogins" | "connectWithToken" | "disconnect"
>;

/** `agent-computer-v1`: the Agent Computer account of this host, by an API key. */
export type TeamApiAgentComputer = Pick<
  AgentComputerService,
  "status" | "connect" | "test" | "disconnect" | "machines" | "manage"
>;

/**
 * `computer-live-view-v1`: the live view link of one machine for the member who asks. The host decides
 * who may open which machine (`computerLiveViewUrl`).
 */
export type TeamApiComputerLiveView = (
  member: TeamMemberSummary,
  machineId: string,
) => Effect.Effect<string | null, { readonly cause: unknown }>;

/** `bitwarden-connector-v1`: the Bitwarden connection of this host, by an API key and the master password. */
export type TeamApiBitwardenConnector = Pick<BitwardenConnectorService, "status" | "connectWithApiKey" | "disconnect">;

/** `password-managers-v1`: the password managers of this host, such as Proton Pass. */
export type TeamApiPasswordManagers = Pick<
  PasswordManagersService,
  "list" | "refusal" | "connect" | "cancel" | "disconnect"
>;

/** `vault-v1`: the Vault of this host, for an owner or admin. The route uses no CSV import. */
export type TeamApiVault = VaultService;

/**
 * `live-voice-v1`: Codex live voice for a member. The host starts the Codex process; the audio goes
 * between the member's client and OpenAI. `subscribe` gives each transcript and end with its owner.
 */
export type TeamApiLiveVoice = Pick<AgentService, "startLiveVoice" | "stopLiveVoice"> & {
  reserveVoiceThread?: AgentService["reserveVoiceThread"];
  gemini?: {
    send: AgentService["sendGeminiVoiceRequest"];
    reply: AgentService["geminiVoiceReply"];
  };
  subscribe(listener: (event: VoiceLiveEvent, memberId: string | null) => void): () => void;
};

export type TeamApiAgentAccess = Pick<AgentAccessStore, "copyAgent" | "get" | "levels" | "set" | "subscribe">;
export type TeamApiServerAudit = Pick<ServerAuditStore, "read">;

type TeamApiRemoteComputers = Pick<
  RemoteComputerHost,
  "attach" | "detach" | "setState" | "reply" | "sessionDisconnected"
>;

type TeamApiSessionRunners = Pick<
  SessionRunnerHost,
  "attach" | "detach" | "setState" | "receive" | "pause" | "sessionDisconnected" | "machines" | "onChanged"
> &
  Partial<
    Pick<SessionRunnerHost, "independentServers" | "runnerPairing" | "sendPaired" | "touchRunner" | "forgetRunner">
  >;

export interface TeamApiOptions {
  /** `events-v1`: admin-only event source and routine management. */
  events?: HostEventsApi | undefined;
  channels?: ChannelService | undefined;
  brain?: BrainService | undefined;
  mcpServers?: TeamApiMcpServers | undefined;
  mcpServerOwners?: TeamApiMcpServerOwners | undefined;
  mcpAccess?: TeamApiMcpAccess | undefined;
  mcpSignIns?: TeamApiMcpSignIns | undefined;
  signInRelay?: TeamApiSignInRelay | undefined;
  connectors?: TeamApiConnectors | undefined;
  onePasswordConnector?: TeamApiOnePasswordConnector | undefined;
  bitwardenConnector?: TeamApiBitwardenConnector | undefined;
  rooms?: RoomsService;
  /** `channel-bridge-v1`: the links of channels to rooms on Rooms. */
  channelBridge?: ChannelBridgeService;
  /** `shared-rooms-v1`: the shared rooms of the server's owner. */
  sharedRooms?: TeamApiSharedRooms;
  pokebotsIntegrations?: PokebotsIntegrationRoutes;
  /** `integration-status-v1`: whether the Pokebots account integrations of this host work now. */
  integrationStatus?: () => IntegrationStatus;
  voiceDictionary?: TeamApiVoiceDictionary;
  agentComputer?: TeamApiAgentComputer | undefined;
  /** `computer-live-view-v1`: the live view link of one machine that this member may open, or null. */
  computerLiveView?: TeamApiComputerLiveView | undefined;
  computerAccountCredential?: ((memberId: string) => IntegrationCredential<"computer"> | undefined) | undefined;
  passwordManagers?: TeamApiPasswordManagers | undefined;
  vault?: TeamApiVault | undefined;
  providerHostSignIns?: TeamApiProviderHostSignIns | undefined;
  providerAccounts?: TeamApiProviderAccounts | undefined;
  providerUsageResets?: TeamApiProviderUsageResets | undefined;
  providerSignOut?: TeamApiProviderSignOut | undefined;
  /** Starts and waits for the managed tool runtimes behind the MCP save, enable, and test routes. */
  mcpToolRuntimePreparation?: McpToolRuntimePreparation;
  storage?: TeamApiStorage;
  libraryFolders?: TeamApiLibraryFolders;
  machine?: TeamApiMachine;
  /** `remote-computer-use-v1`: members' own computers, for the agents that only that member can use. */
  remoteComputers?: TeamApiRemoteComputers;
  /** `session-runner-v1` and `agent-thread-placement-v1`: sessions that run on members' own computers. */
  sessionRunners?: TeamApiSessionRunners;
  backgroundProcesses?: TeamApiBackgroundProcesses;
  liveVoice?: TeamApiLiveVoice;
  hostedSites?: TeamApiHostedSites;
  agentImport?: TeamApiAgentImport;
  hermesImport?: TeamApiHermesImport;
  instanceTransfer?: TeamApiInstanceTransfer;
  routineFlows?: TeamApiRoutineFlows;
  workflows?: TeamApiWorkflows;
  crm?: TeamApiCrm;
  hiddenAgents?: TeamApiHiddenAgents;
  routineRunPlaces?: TeamApiRoutineRunPlaces;
  agentNotificationLevels?: TeamApiAgentNotificationLevels;
  sidebarPins?: TeamApiSidebarPins;
  threadSettlement?: TeamApiThreadSettlement;
  /** `agent-access-v1`: the roles that limit what a member can do with each agent. */
  agentAccess?: TeamApiAgentAccess;
  /** `server-audit-v1`: the changes to members, roles and agent access, for owners and admins. */
  serverAudit?: TeamApiServerAudit;
  agentTasks?: TeamApiAgentTasks;
  browserProfiles?: TeamApiBrowserProfiles;
  admin?: TeamApiAdmin;
  appVersion?: string;
  store: TeamStore;
  agents: TeamApiAgents;
  /**
   * Waits until the agent initialization in progress has loaded the agents. A host that wakes
   * publishes before its agents load, and an empty roster then would tell a peer that the server has
   * no agents. The later startup steps, such as the routine sweeps, do not hold the list.
   */
  agentsReady?: (() => Effect.Effect<void>) | undefined;
  skills?: Pick<SkillMarketplaceService, "listInstalledForChatTags"> | undefined;
  sidebarLayout?: TeamApiSidebarLayout | undefined;
  mailbox: TeamApiMailbox;
  /** Present, so the host advertises `attachment-preview-v1` and serves small copies of its pictures. */
  attachmentPreviews?: TeamApiAttachmentPreviews | undefined;
  attachmentPosters?: TeamApiAttachmentPosters | undefined;
  browser: TeamApiBrowser;
  browserView?: TeamApiBrowserView | undefined;
  /** Set only on a host that can show devices: its presence advertises `device-view-v1`. */
  deviceView?: TeamApiDeviceView | undefined;
  /** Present, so the host advertises `shiply-v1`: each member links their own Shiply account. */
  chatPulls?: Pick<ChatPulls, "run"> | undefined;
  shiply?: TeamApiShiply | undefined;
  remoteScreen?: TeamApiRemoteScreen | undefined;
  /** The roles that may control this computer through remote desktop. Every member when not set. */
  remoteControlAccess?: (() => RemoteControlAccess) | undefined;
  redeemCentralTicket?: (
    ticket: string,
    serverId: string,
  ) => Effect.Effect<CentralAuthUser | null, RemoteWorkflowError>;
  onPresence?: ((snapshot: TeamPresenceSnapshot) => void) | undefined;
  chat?: TeamChatStore | undefined;
  onDirectMessage?: ((event: DirectMessageRealtimeEvent) => void) | undefined;
  onDirectTyping?: ((event: DirectTypingRealtimeEvent) => void) | undefined;
  createInvite?: OmitThisParameter<HostService["createInvite"]> | undefined;
  /**
   * Changes and removes members as the desktop app does. With an OpenBot account, the account
   * directory holds the membership; a change only in the team file has no effect there.
   */
  updateMember?: OmitThisParameter<HostService["updateMember"]> | undefined;
  removeMember?: OmitThisParameter<HostService["removeMember"]> | undefined;
  onSessionRevoked?: ((sessionId: string) => Effect.Effect<void, RemoteWorkflowError>) | undefined;
  /** Sends Live Activity updates to members' phones. Absent when this host has no account credential. */
  liveActivityPush?: LiveActivityPushService | undefined;
  /** Sends notifications to members' phones. Absent when this host has no account credential. */
  pushNotifications?: PushNotificationService | undefined;
  /** `focus-use-v1`: true on a hosted server, where a focused app keeps the server running. */
  focusUse?: boolean | undefined;
  rateLimitCapacity?: number | undefined;
  now?: (() => number) | undefined;
  logger?: Logger | undefined;
}
