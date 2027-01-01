import { createHash, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  AGENT_PROVIDERS,
  agentProviderDescriptor,
  agentSteersTurns,
  customAgentIdOfModel,
} from "@pokebots/contracts/agent-providers";
import { sortConversationMessages } from "@pokebots/contracts/conversation-order";
import { developmentStartingModel } from "@pokebots/contracts/development-defaults";
import type { FeedbackFacts } from "@pokebots/contracts/feedback";
import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import type {
  AgentAccessLevel,
  AgentAnalyticsInput,
  AgentApproval,
  AgentEvent,
  AgentMemory,
  AgentMemorySelectionState,
  AgentModelId,
  AgentModelOption,
  AgentPendingRuntime,
  AgentQueueWait,
  AgentReasoningEffort,
  AgentRuntimeSnapshot,
  AgentSessionPlacements,
  AgentSessionSettings,
  AgentStatus,
  AgentSteerWait,
  AgentSummary,
  AgentTask,
  AgentTaskInput,
  AgentTaskPage,
  AgentTaskReadState,
  AgentTaskRuntime,
  AgentTasksSnapshot,
  AgentTaskWindow,
  AgentTurnCompletedEvent,
  AgentWaitsSnapshot,
  AskSideQuestionInput,
  AttachmentDataInput,
  AvatarImageInput,
  BranchAgentTaskInput,
  CancelMcpSignInInput,
  CapabilityState,
  ChannelMemory,
  ChannelRoutine,
  ChannelRoutineRun,
  CodexLiveVoice,
  ConversationFileSearchPage,
  ConversationMessage,
  ConversationMessageSender,
  ConversationPage,
  ConversationPageAnchor,
  ConversationReadState,
  ConversationSearchPage,
  ConversationSnapshot,
  ConversationWithReadState,
  CreateAgentInput,
  CreateAgentMemoryInput,
  CreateChannelMemoryInput,
  CreateChannelRoutineInput,
  CreateRoutineInput,
  CustomProviderHarness,
  CustomProviderRestart,
  DeleteAgentMemoryInput,
  DeleteChannelMemoryInput,
  DeleteChannelRoutineInput,
  DeleteConversationMessageInput,
  DeleteRoutineInput,
  DeleteSharedTableInput,
  DraftAttachment,
  DuplicateAgentResult,
  GenerateAgentProfileInput,
  HiddenAgentsSnapshot,
  HomeAgentRulesPreference,
  HostAnalyticsInput,
  ListChannelRoutineRunsInput,
  ListRoutineRunsInput,
  LocalBrowserSecretResponse,
  MarkAgentTaskReadInput,
  McpServerConfig,
  McpSignInAppInput,
  McpSignInAppState,
  McpSignInState,
  McpTestResult,
  MessagePinner,
  PinnedMessagesSnapshot,
  ProviderAccountCodeLoginStart,
  ProviderAccountCodeLoginStatus,
  ProviderCodeLoginStart,
  ProviderUsageResets,
  QueuedMessageReceipt,
  QueueSnapshot,
  ReadAgentTaskAroundInput,
  ReadAgentTaskPageInput,
  RemoveMcpServerInput,
  ReorderQueueInput,
  ResetAgentSessionSettingInput,
  RespondToApprovalInput,
  RespondToBrowserTakeoverInput,
  RespondToPromptInput,
  Routine,
  RoutineRun,
  RunQueuedMessageAsTaskInput,
  SaveAgentProfileInput,
  SaveAgentProfileResult,
  SaveMcpServerInput,
  SaveMcpSignInAppInput,
  SaveSkillSuggestionInput,
  SendMessageInput,
  SendSteerNowInput,
  SentMessageStats,
  SessionPlacementResult,
  SetAgentHiddenInput,
  SetAgentMemoryInclusionInput,
  SetAgentSessionSettingInput,
  SetMcpServerEnabledInput,
  SetMessagePinnedInput,
  SetMessageReactionInput,
  SharedTable,
  SidebarLayoutSnapshot,
  SidebarSection,
  SignOutMcpServerInput,
  StartAgentTaskInput,
  SteerQueuedMessageInput,
  TestChannelRoutineInput,
  TestMcpServerInput,
  TestRoutineInput,
  ThreadSettlementFacts,
  UpdateAgentInput,
  UpdateAgentMemoryInput,
  UpdateAgentTaskRuntimeInput,
  UpdateChannelMemoryInput,
  UpdateChannelRoutineInput,
  UpdateQueuedMessageInput,
  UpdateRoutineInput,
  UpdateSessionPlacementInput,
  VoiceLiveEvent,
  VoiceLiveSession,
  VoiceLiveStart,
  WithdrawFeedbackInput,
  WithdrawFeedbackResult,
} from "@pokebots/contracts/ipc";
import {
  AGENT_TASK_LIMIT_DEFAULT,
  type AgentDefaults,
  type AgentModelChoice,
  AUTO_MACHINE_ID,
  agentAutomationAllowed,
  agentBrowserProfile,
  agentComputerUseEnabled,
  agentNewChatAllowed,
  agentTaskLimit,
  type BusyMessageMode,
  CODING_SENDER_ID,
  CONTEXT_RESET_ITEM_TYPE,
  DEFAULT_BUSY_MESSAGE_MODE,
  DEFAULT_CUSTOM_PROVIDER_HARNESS,
  DEFAULT_PROVIDER_ACCOUNT_ID,
  DEFAULT_RESPONSE_STYLE,
  GITHUB_CONNECTOR_MCP_SERVER_ID,
  HOME_MACHINE_ID,
  isContextResetMarker,
  isCustomProviderHarness,
  isReservedMcpServerName,
  MODEL_SWITCH_ITEM_TYPES,
  type ModelSwitchReason,
  type QueueSteerFallback,
  type ResponseStyle,
  readArtifactRequest,
  type SkillLearningMode,
  sameAgentBrowserProfile,
  sameAgentModelChoice,
  threadSettlementKey,
  WORKFLOWS_USAGE_ID,
  type WorkflowCatalogProvider,
  type WorkflowMediaCatalog,
  type WorkflowMediaCredits,
  type WorkflowMediaPrice,
  type WorkflowMediaPriceRequest,
  type WorkflowMediaProvider,
  type WorkflowMediaProviders,
  type WorkflowMediaSpecs,
  workspaceAccessEnforced,
} from "@pokebots/contracts/ipc";
import { storedSharedRoom } from "@pokebots/contracts/shared-rooms-stored";
import { AGENT_THREAD_READS_LIMIT } from "@pokebots/contracts/team-protocol/agent-thread-reads-v1";
import { CLAUDE_API_KEY_ACCOUNT_ID } from "@pokebots/contracts/team-protocol/claude-api-key-v1";
import { ContextCompactRefusedError } from "@pokebots/contracts/team-protocol/context-compact-v1";
import { ContextResetBusyError } from "@pokebots/contracts/team-protocol/context-reset-v1";
import type { QueueEditRequest } from "@pokebots/contracts/team-protocol/queue-edit-v1";
import type { ShiplySession } from "@pokebots/contracts/team-protocol/shiply-v1";
import { sourceText } from "@pokebots/i18n/source";
import { createPokebotsLogger, redactText, toLogValue } from "@pokebots/logging";
import { type CauseCode, classifyFailure, isCauseCode } from "@pokebots/telemetry";
import { Cause, Deferred, Effect, Exit, Fiber, Result, Schema, Scope, Semaphore } from "effect";
import { AgentMemories } from "./agent/agent-memories";
import { AgentRemoval, AgentRemovalFailed } from "./agent/agent-removal";
import { AgentSettingsRefused } from "./agent/agent-settings-refused";
import type { ApprovalAutomationPolicy } from "./agent/approval-automation";
import { AttachmentGateway } from "./agent/attachment-gateway";
import {
  type ApprovalResponder,
  AttentionRegistry,
  type LocalAttentionResponse,
  type PromptResponder,
} from "./agent/attention-registry";
import { isAutomaticSender } from "./agent/automatic-senders";
import { backgroundModel, withBackgroundEffort } from "./agent/background-model";
import { BootRecovery } from "./agent/boot-recovery";
import type { BrainStartContextSource } from "./agent/brain-start-context";
import type { AgentBrowserProfiles } from "./agent/browser-profile-tool";
import { BrowserUploads } from "./agent/browser-uploads";
import type { ChatVisualPreviewHost } from "./agent/chat-visual-preview";
import { CodexIdleSessions } from "./agent/codex-idle-sessions";
import type { SetCommitCoAuthor } from "./agent/commit-co-author-tool";
import { ContextCompaction, compactsOnRequest } from "./agent/context-compaction";
import { ConversationReader } from "./agent/conversation-reader";
import { ConversationRuntime, withDatabaseTransaction } from "./agent/conversation-runtime";
import { CustomEndpoints, toEndpointChangeFailed } from "./agent/custom-endpoints";
import { agentNamesById, displayMessageReferences, type TagReferenceSource } from "./agent/delivery-content";
import { DeltaBuffer } from "./agent/delta-buffer";
import type { SectionTeammates } from "./agent/developer-instructions";
import { DrainScheduler } from "./agent/drain-scheduler";
import { DuplicationGate, toAgentDuplicationFailed } from "./agent/duplication-gate";
import type { FailureContext, FailureSignal } from "./agent/failure-signal";
import { FeedbackWithdrawal } from "./agent/feedback-withdrawal";
import { generateGuestAnswer } from "./agent/guest-answer";
import { answerForGuest } from "./agent/guest-provider";
import { type AgentHostedSites, HostedSiteCoordinator } from "./agent/hosted-site-coordinator";
import { ImageGenRuntime } from "./agent/image-gen-runtime";
import {
  decodeGeneratedImage,
  type GeneratedMediaKind,
  generatedImageName,
  generatedMediaKind,
  generatedVideoName,
  imageGenerationFailure,
} from "./agent/image-generation";
import type { ImageFitter } from "./agent/image-reader";
import { InstructionsChanges } from "./agent/instructions-changes";
import type { AgentLibraryFolders } from "./agent/library-folder-tools";
import { LiveVoice, type LiveVoiceOwner, type LiveVoiceReply } from "./agent/live-voice";
import { MailboxSync } from "./agent/mailbox-sync";
import { type GitHubConnectorSource, McpGateway, type TestMcpServerOptions } from "./agent/mcp-gateway";
import { type MarketplaceAppServer, mcpFallbackRunsServer, mcpServersFromGateway } from "./agent/mcp-tools";
import { MemoryHold } from "./agent/memory-hold";
import { MEMORY_REVIEW_MESSAGES, MemoryReview } from "./agent/memory-review";
import { MemoryReviewCursors } from "./agent/memory-review-cursors";
import type { ReviewSkill } from "./agent/memory-review-prompt";
import { MessageDeletion } from "./agent/message-deletion";
import { MessagePins } from "./agent/message-pins";
import {
  creationModel,
  developmentDefaultsApply,
  type ModelChoice,
  modelUnavailableError,
  type ProviderPreference,
  startingChoice,
  startingModel,
  workflowProvider,
} from "./agent/model-choice";
import { defaultBackupModels } from "./agent/model-tools";
import { PlanContinuation } from "./agent/plan-continuation";
import {
  type AgentFeedback,
  type AgentMessageSteer,
  type AgentServerClaims,
  PokebotsToolRouter,
} from "./agent/pokebots-tool-router";
import { ProfileClients } from "./agent/profile-clients";
import {
  GenerationUsageLimitError,
  generateProfile,
  generateTextWithoutTools,
  ProfileGenerationFailed,
} from "./agent/profile-generation";
import { ProfileSave, standingProfileChanged, toProfileSaveFailed } from "./agent/profile-save";
import { pickPoolAccount } from "./agent/provider-account-pool";
import type { ProviderAccountStore } from "./agent/provider-account-store";
import { isBalanceDiagnostic, isPlanLimitDiagnostic, providerResetDelayMs } from "./agent/provider-diagnostics";
import { type AgentClientFactory, ProviderRuntime, toProviderOperationFailed } from "./agent/provider-runtime";
import { QueueControls } from "./agent/queue-controls";
import { QueueWaitTracker } from "./agent/queue-waits";
import {
  type AgentResume,
  type CheckpointWork,
  openTurnsResume,
  type RestartThread,
  restartThreadKey,
} from "./agent/restart-checkpoint";
import { quietRoutineRun } from "./agent/routine-quiet-runs";
import {
  type RoutineMutationOptions,
  RoutineScheduler,
  type ScriptRunInput,
  toRoutineOperationFailed,
} from "./agent/routine-scheduler";
import { localTimezone } from "./agent/routine-tools";
import { RunnerHandoff } from "./agent/runner-handoff";
import { buildRuntimeSnapshot } from "./agent/runtime-snapshot";
import type { ScreenCaptureHost } from "./agent/screen-capture";
import { SessionSettings } from "./agent/session-settings";
import { SIDE_QUESTION_CHAT_MESSAGES, sideQuestionPrompt } from "./agent/side-question";
import type { AgentSidebar } from "./agent/sidebar-tools";
import type { SkillLearner } from "./agent/skill-learning";
import type { LocalSkillTools } from "./agent/skill-tools";
import {
  agentProviderAccount,
  isRequestTimeout,
  providerForAgent,
  providerLabel,
  type ToolUsageSignal,
} from "./agent/thread-items";
import { type RuntimeRefreshReason, ThreadLifecycle } from "./agent/thread-lifecycle";
import { showAgentComputerTools, showDeviceTools } from "./agent/tool-catalog";
import { ToolOperationFailed, toToolOperationFailed } from "./agent/tool-operation";
import { TurnContext } from "./agent/turn-context";
import {
  type AgentBrowserHost,
  FAILOVER_CAUSES,
  isStreamingDelta,
  reportsCutTurn,
  TurnLifecycle,
} from "./agent/turn-lifecycle";
import { sideSessionUsageObserver, workflowUsageObserver } from "./agent/usage-collection";
import { toUsageReadFailed, UsageLimitGate, type UsageLimitKey } from "./agent/usage-limit-gate";
import { UsageLimitFile } from "./agent/usage-limit-store";
import type { VideoReaderHost } from "./agent/video-reader";
import { WarmGenerations } from "./agent/warm-generations";
import { removeWebhookSecretKey, type WebhookRoutineWriter } from "./agent/webhook-routine-tool";
import { workflowGenerationError } from "./agent/workflow-generation-error";
import { confinedWritesAllowed } from "./agent/workspace-sandbox";
import type { AgentApiKeys } from "./agent-api-keys";
import type { AgentClient, AgentProvider } from "./agent-client";
import { AgentComputerApi } from "./agent-computer/agent-computer-api";
import type { AgentTables } from "./agent-data/agent-tables";
import type { AgentDeviceHost, AgentDeviceOrigin } from "./agent-devices/device-host";
import {
  AgentHistoryTransfer,
  AgentHistoryTransferFailed,
  HISTORY_IMPORTED_EVENT,
  type HistoryThread,
  type ImportHistoryThreadInput,
} from "./agent-history-transfer";
import type { AgentStore } from "./agent-store";
import {
  type AgentTaskBranchFailed,
  AgentTasks,
  type AgentThreadSettlement,
  type AgentThreadSettleReason,
} from "./agent-tasks/agent-tasks";
import { codingComputer } from "./agent-tasks/coding-computer";
import { CodingJobs } from "./agent-tasks/coding-jobs";
import {
  buildTaskTitlePrompt,
  looksLikeRawTaskTitle,
  parseGeneratedTaskTitle,
  taskTitle,
} from "./agent-tasks/task-title";
import {
  type PullRequestClosure,
  type PullRequestRef,
  type PullRequestStates,
  pullRequestKey,
  threadPullRequests,
} from "./agent-tasks/thread-pull-requests";
import {
  agentForThread,
  agentWithThreadRuntime,
  ownChatSession,
  processSlot,
  sessionPlacementOf,
  threadAccountOf,
  threadRuntime,
} from "./agent-tasks/thread-runtime";
import { WorkerReports } from "./agent-tasks/worker-reports";
import { type AgentThreadRecord, AgentThreadStore } from "./agent-threads/agent-thread-store";
import {
  migrateNativeConversation,
  requireNativeWriter,
  type StageConversation,
} from "./agent-threads/independent-migration";
import { isOwnerThread, newThreadId } from "./agent-threads/owner-thread";
import {
  autoPlacedThreads,
  chatUsesAuto,
  listThreadRunOn,
  sessionRunOn,
  setChatRunOn,
  setThreadAutoWaiting,
  setThreadRunOn,
  threadAutoIsDefault,
} from "./agent-threads/session-placement";
import { AgentWaitStore } from "./agent-waits/agent-wait-store";
import { AgentWaits } from "./agent-waits/agent-waits";
import { WaitCheckins, type WaitCheckTimes } from "./agent-waits/wait-checkins";
import { automationRunCommand } from "./automation-command";
import { channelSync, toChannelOperationError } from "./channel-effects";
import { type ChannelImageFile, ChannelImages } from "./channel-images";
import { ChannelRoutineScheduler } from "./channel-routine-scheduler";
import { ChannelService } from "./channel-service";
import type { BundledProviderExecutables } from "./cli";
import { CodingChats, type CodingCompletionSetup, isCodingSender } from "./coding-completion/coding-chats";
import type { CodingChat, CodingHost } from "./coding-completion/types";
import type { ConversationMarkerExclusions, ConversationPageOptions } from "./conversation-read-store";
import type { CrmHandle } from "./crm/crm";
import { HistoryReferenceUnavailable } from "./database/agent-history-queries";
import type { ProviderSession } from "./database/provider-sessions";
import { reportOriginalFailure } from "./effect-boundary";
import { encodedModelId } from "./encoded-model-id";
import { readGuestWebPage } from "./guest-web";
import type { HostMemory } from "./host-memory";
import type { IntegrationCredential } from "./integration-credential";
import type { SignInRegion } from "./kimi-region";
import type { LinkWallet } from "./link-wallet";
import { type DeliveryContext, interruptedByRestart, type MailboxStore, MESSAGING_LANE } from "./mailbox-store";
import { toMcpOperationError } from "./mcp-effects";
import type { McpSignInOpener } from "./mcp-oauth-provider";
import type { McpServerAudience } from "./mcp-provider-shapes";
import { McpServerStore } from "./mcp-server-store";
import type { MessageDeleteAccess, MessageDeleteRefused } from "./message-delete";
import type { MessagePinRefused } from "./message-pins";
import { isAnswer, MessagingThreads, toMessagingThreadFailed } from "./messaging/messaging-threads";
import type { NativeIntegrationSource } from "./native-integrations";
import type { CustomProviderConfig } from "./opencode-config";
import type { PasswordVault } from "./password-vault";
import { canConfineProcesses } from "./process-confinement";
import {
  type AppServerNotification,
  decodeRecordResponse,
  getRecord,
  getString,
  isRecord,
  type ThreadItem,
} from "./protocol";
import { NO_PROVIDER_CREDENTIALS, type ProviderClientContext, requireProviderDriver } from "./provider-drivers";
import { providerHistoryPersistence } from "./provider-history-persistence";
import { remoteComputerMcpServerAgentId } from "./remote-computer-mcp";
import { recordAgentRestartActivity } from "./restart-activity";
import { queuedWorkHoldsRestart } from "./restart-holds";
import type { RoutineFlowTools } from "./routine-flows/routine-flow-tools";
import { RoutineRecords } from "./routine-records";
import type { ImportedRoutineRun, RoutineHoldWindow } from "./routine-store";
import { type RoutineDueSource, RoutineTimer } from "./routine-timer";
import { BrokerAgentClient } from "./runner-client/broker-agent-client";
import type { AutoPlacement, SessionRunnerPort } from "./session-runner/session-runner-port";
import { readSharedRoomLaunchMark } from "./shared-room-proposals";
import type { SidebarLayoutStore } from "./sidebar-layout-store";
import { shortenDiagnostic } from "./stderr-diagnostics";
import type { UserBrowsingLog } from "./user-browsing-log";
import type { VaultItems } from "./vault-items";
import { generateHiggsfieldMedia, HIGGSFIELD_MCP_HOST, readHiggsfieldCredits } from "./workflows/higgsfield-media";
import { WorkflowMediaCatalogCache } from "./workflows/media-catalog";
import { generateSunraMedia, readSunraCredits, SUNRA_MCP_HOST } from "./workflows/sunra-media";
import type { WorkflowTools } from "./workflows/workflow-tools";
import { type MediaImageRole, mediaInputText } from "./workflows/workflow-walk";
import type { WorkflowRunEnd } from "./workflows/workflows";
import {
  listWorkspaceDirectory,
  type ResolvedSharedFile,
  resolveSharedFile,
  resolveWorkspaceFile,
} from "./workspace-paths";

const logger = createPokebotsLogger("agent-service");
const slowCallLogger = createPokebotsLogger("slow-call");

/** Its lines also go to `main.log`, so a support report can show why channel routing failed (#3041). */
const routingLogger = createPokebotsLogger("channel-routing");
/** Its lines also go to `providers.log`: the screen can show a general sentence in place of the cause (#5222). */
const errorLogger = createPokebotsLogger("agent-error");

/**
 * Only the application knows which managed CLIs it downloaded, so a caller that says nothing gets
 * none of them. Codex is left out on purpose: it is the one provider that can also ship inside the
 * application, and an unset entry keeps that copy in the search.
 */
const DEFAULT_BUNDLED_EXECUTABLES: BundledProviderExecutables = { claude: null, grok: null };

export type { TestMcpServerOptions } from "./agent/mcp-gateway";
export type { RoutineMutationOptions } from "./agent/routine-scheduler";
export type { ResolvedSharedFile } from "./workspace-paths";

interface AgentServiceEvents {
  failure: [failure: FailureSignal];
  /** With `memberId`, the event is only for the connections of that member, such as a read mark change. */
  event: [event: AgentEvent, memberId?: string];
  /** Finished tool steps for the local host's product analytics. Never forwarded to a client. */
  toolUsage: [usage: ToolUsageSignal];
  /** A workflow run ended, for the local host's product analytics. Never forwarded to a client. */
  workflowRun: [end: WorkflowRunEnd];
  /**
   * A Codex live voice transcript or end. `memberId` is null for a session of this computer, whose
   * windows get it; a member's session goes only to that member's Team API connections.
   */
  liveVoice: [event: VoiceLiveEvent, memberId: string | null];
}

export interface AgentServiceOptions {
  /** The file that keeps plan limits over a restart. Without it they are kept in memory only. */
  usageLimitsPath?: string;
  homeAgentRules?: () => HomeAgentRulesPreference;
  /** The Second Brain context for the first message of a chat. See `brain-start-context.ts`. */
  brainStartContext?: BrainStartContextSource;
  store: AgentStore;
  mailbox: MailboxStore;
  browser: AgentBrowserHost;
  requestTimeoutMs?: number;
  /** When the host checks open waits. Tests make it short. */
  waitCheckTimes?: Partial<WaitCheckTimes>;
  /**
   * How long a provider takes to start a context compaction before Pokebots stops it. A started
   * compaction runs ten times as long. Tests make it short.
   */
  contextCompactionTimeoutMs?: number;
  /** How long a call of an agent waits for a person (`PERSON_WAIT_MS`). Tests make it short. */
  personWaitMs?: number;
  /** The words of the button that ends a browser takeover, in the language of this computer. */
  takeoverDoneText?: () => string;
  /** The pause with no turn before a conversation's memory review runs early. Tests make it short. */
  memoryReviewIdleMs?: number;
  preferredProvider?: AgentProvider;
  /** The model chosen beside `preferredProvider`, or `null` for that provider's own default. */
  preferredModel?: AgentModelId | null;
  clientFactory?: AgentClientFactory | null;
  bundledExecutables?: BundledProviderExecutables;
  /**
   * Writes what Pokebots keeps in an agent's workspace, such as the bundled skills. It runs when an agent is
   * made and before each provider start, so it returns at once for a workspace that is current.
   */
  prepareAgentWorkspace?: (agent: AgentSummary) => Effect.Effect<void>;
  hostedSites?: AgentHostedSites | null;
  /** Draws pages for `html_preview`. Without it the tool tells the agent to show the page unchecked. */
  visualPreview?: ChatVisualPreviewHost | null;
  /** Saves the `commitCoAuthor` agent default for `set_commit_co_author`. Without it the tool fails. */
  setCommitCoAuthor?: SetCommitCoAuthor | undefined;
  /**
   * Decodes a picture, makes its flat background clear (`clearFlatBackground`) and gives it back as a
   * PNG; null when the picture has no flat background. Without it a transparent Grok image keeps the
   * flat colour that the step asks for.
   */
  clearPictureBackground?: ((bytes: Uint8Array) => Uint8Array | null) | undefined;
  /** Captures the desktop for `capture_screen`; null where this process has no desktop. */
  screenCapture?: ScreenCaptureHost | null;
  /** Downloads and reads online videos for `read_video`; null where this process cannot decode them. */
  videoReader?: VideoReaderHost | null;
  /** Decodes and fits pictures for `read_image`; null where this process cannot decode them. */
  fitImage?: ImageFitter | null;
  /**
   * What an agent's MCP server test waits for first, as the Test button does: the managed tool
   * runtimes a stdio command may need. Without it the test runs with what this machine holds.
   */
  prepareMcpTest?: (config: McpServerConfig) => Effect.Effect<void, unknown>;
  /**
   * Whether an agent gets an MCP server (`mcp-access-v1`). `null` is a session with no known agent.
   * Absent, each agent gets each enabled server.
   */
  mcpAgentAccess?: (mcpServerId: string, agentId: string | null) => boolean;
  /** The saved server that a Marketplace app installs, for an agent that suggests the app. */
  marketplaceAppServer?: (appId: string) => MarketplaceAppServer | null;
  /** This build's version and system, which `send_feedback` adds to a bug report or an idea. */
  feedbackFacts?: FeedbackFacts | null;
  /** Sends approved `send_feedback` text to the account service. */
  feedback?: AgentFeedback | null;
  /** Makes one-time claims for `create_server_install_command` with the account session. */
  serverClaims?: AgentServerClaims | null;
  /** The named browser profiles, for `read_agent` and `set_browser_profile`. */
  browserProfiles?: (() => AgentBrowserProfiles | null) | undefined;
  /** The CRM, for the `crm_*` tools; null until it starts. */
  crm?: (() => CrmHandle | null) | undefined;
  /** Whether a member who is not an owner or admin can see the agent; the `crm_*` tools then refuse it. */
  crmAgentVisibleToMembers?: ((agentId: string) => boolean) | undefined;
  /** Whether a person who sent a message can change the server settings: an owner or admin. */
  personCanAdminister?: ((personId: string) => boolean) | undefined;
  sidebarLayout?: AgentSidebar | null;
  /** The Library folders of this host, for the `folder` of an attach call, `list_library_folders` and `organize_library`. */
  libraryFolders?: AgentLibraryFolders | null;
  /**
   * What a spawned CLI is given beyond its own binary: the stored keys, and the user's own model
   * endpoints. The main process owns both, because they carry secrets that must not reach the
   * renderer or the database.
   */
  credentials?: ProviderClientContext;
  offProviders?: readonly AgentProvider[];
  /** The provider accounts after the first. Omitted, each provider holds its own sign-in only. */
  providerAccounts?: ProviderAccountStore;
  saveProviderUse?: (provider: AgentProvider, on: boolean) => Effect.Effect<void, AgentLifecycleFailed>;
  /** The managed CLIs that run in the user's own install also when Pokebots's copy is newer. */
  installedCliProviders?: readonly AgentProvider[];
  saveInstalledCliChoice?: (provider: AgentProvider, installed: boolean) => Effect.Effect<void, AgentLifecycleFailed>;
  localSkillTools?: (() => LocalSkillTools) | undefined;
  /**
   * The skills that an agent has, read from this computer only. A memory review reads them to suggest
   * a new skill or a change to one. Omitted, a review does not suggest skills.
   */
  reviewSkills?: ((agentId: string) => Effect.Effect<readonly ReviewSkill[], unknown>) | undefined;
  /**
   * The server setting for the skills that a memory review finds: save them, ask first, or do not look
   * for them. The main process owns the preference. Omitted, the review asks first.
   */
  skillLearning?: (() => SkillLearningMode) | undefined;
  /**
   * What people did in agent tabs they held ("Learn from my browsing"). The memory review reads it to
   * learn how sites work, and deletes the steps it read.
   */
  userBrowsing?: Pick<UserBrowsingLog, "pending" | "reviewed" | "forgetAgent"> | undefined;
  /** Saves a skill that a memory review finds. Built after the service, so read at each use. */
  skillLearner?: (() => SkillLearner) | undefined;
  /** Built after the service, so read when a tool call needs it. */
  routineFlowTools?: () => RoutineFlowTools;
  /** Built after the service, so read when a tool call needs it. */
  workflowTools?: () => WorkflowTools;
  /** Built after the service, so read when a tool call needs it. */
  webhookRoutines?: () => WebhookRoutineWriter;
  /**
   * Whose approvals are answered without asking. The main process owns the preference, because it
   * is a property of this computer and never crosses the Team API. Omitted, every approval asks.
   */
  approvalAutomation?: ApprovalAutomationPolicy | undefined;
  /**
   * The app default for a message sent while its agent works. The main process owns the preference.
   * Omitted, such a message waits in the queue, as every one did before the setting existed.
   */
  busyMessageMode?: () => BusyMessageMode;
  /**
   * How the agents talk while they work (the server personality), read at each start and resume of
   * a session. The main process owns the preference. Omitted, the default style.
   */
  responseStyle?: () => ResponseStyle;
  /**
   * How many memories one agent can hold. The main process owns the preference. Omitted, the
   * default cap, which was the only cap before the setting existed.
   */
  agentMemoryLimit?: () => number;
  /**
   * The completed turns between two background memory reviews; `0` is off. The main process owns
   * the preference. Omitted, every 20 turns.
   */
  memoryReviewInterval?: () => number;
  /**
   * The server timezone, for a routine an agent creates without a zone from the tool call or the
   * sender. The main process owns the preference. Omitted, the host system zone.
   */
  timezone?: () => string;
  /**
   * Other owners of scheduled work on the same routine timer, such as workflow triggers. They are
   * read on each arm, because the main process builds them after this service.
   */
  extraRoutineSources?: () => Iterable<RoutineDueSource>;
  /**
   * The access level of the person who asked a channel member to add or remove an agent, for that
   * agent, as the Team API gives it for their own save. Omitted, `manage`.
   */
  channelPersonAgentLevel?: (personId: string, agentId: string) => AgentAccessLevel;
  /** Whether that person uses a remote client, which has only the released routine schedules. Omitted, no. */
  channelRemotePerson?: (personId: string) => boolean;
  deleteWithRevokedApproval?: (
    agentId: string,
    remove: () => Effect.Effect<void, AgentRemovalFailed>,
  ) => Effect.Effect<void, AgentRemovalFailed>;
  /**
   * The shared database agents keep their tables in. Injected because the host child's packaged
   * path is the main process's knowledge, not this class's.
   */
  tables?: AgentTables | null;
  /**
   * Whether a new agent starts on the development default model rather than the built-in one.
   * The main process passes the app variant; only a dev build turns it on.
   */
  developmentDefaults?: boolean;
  /**
   * The Computer Use driver's MCP entry while its daemon runs, or `null`.
   *
   * A function rather than a value because the daemon starts and stops under the user, and the
   * answer is read at each spawn. It is the main process's knowledge: the driver is a child of the
   * main process, not of this class.
   */
  computerUseMcpServer?: (audience: McpServerAudience | null) => McpServerConfig | null;
  /**
   * The entries for members' own computers (`remote-computer-use-v1`), read at each spawn like
   * `computerUseMcpServer`. Each one names the agent it was made for.
   */
  remoteComputerMcpServers?: () => readonly McpServerConfig[];
  /**
   * Told when a turn of any thread starts or ends: the agent's own chat, a task, a routine thread, a
   * channel or a messaging thread. Called before those threads take their own events, which the
   * `event` listeners never see. Computer Use ends the app claims of a turn here.
   */
  observeTurn?: (event: Extract<AgentEvent, { type: "turn-started" | "turn-completed" }>) => void;
  /**
   * The built-in GitHub connection of this computer, or `null`. Read at each spawn and each hand-off,
   * for the same reason as `computerUseMcpServer`: the user connects and disconnects while Pokebots runs.
   */
  githubConnector?: GitHubConnectorSource | null;
  /** Second Brain and Rooms on the Pokebots account, given to every agent while a token can be had. */
  nativeIntegrations?: NativeIntegrationSource | null;
  /** The 1Password vault the user shared with Pokebots, or `null`. The browser fills logins from it. */
  passwordVault?: PasswordVault | null;
  /** The cards and contact info of the Vault, or `null`. The browser fills cards from it. */
  vaultItems?: VaultItems | null;
  /**
   * The Agent Computer API key of this server, read at each call, or `null` while none is connected.
   * The built-in `computer_*` tools and coding jobs use it.
   */
  agentComputerKey?: () => string | null;
  /** Whether an agent can start an Agent Computer: the server key or the user's account. */
  agentComputerConnected?: () => boolean;
  agentComputerCredential?: (memberId: string) => IntegrationCredential<"computer"> | undefined;
  /**
   * The member whose Agent Computer allowance a turn that no person asked for uses (a routine, a
   * workflow, a Rooms turn) while this computer has no key: the person signed in here, or the owner of
   * a server. `null` when there is none.
   */
  agentComputerOwnerId?: () => string | null;
  /** The Shiply devices, for the `device_*` tools. */
  agentDevices?: AgentDeviceHost;
  /** True while the `device_*` tools are listed. */
  deviceToolsShown?: () => boolean;
  /** The Link account of this computer, or `null`. Agents ask it for one-time cards. */
  linkWallet?: LinkWallet | null;
  /** Where the API keys that users enter through `request_api_key` are saved, or `null`. */
  agentApiKeys?: AgentApiKeys | null;
  /**
   * The memory of a server, or `null` on a desktop computer. With it, no new turn starts
   * while memory is low, and only a fixed number of turns run at the same time.
   */
  hostMemory?: HostMemory | null;
  /**
   * The turn limits that an owner or admin set for this host. `turnLimit` is the total, "unlimited"
   * for no limit, or null for automatic (see `hostMemory`); `agentTaskLimit` is the task limit of an agent with no limit of its
   * own. Without it, both keep their defaults. Call `turnLimitsChanged` after a change.
   */
  hostTurnLimits?: { turnLimit(): number | "unlimited" | null; agentTaskLimit(): number };
  /**
   * The plan storage in GB of a hosted server, or null elsewhere and until the account server answers.
   * The agent instructions name the limit.
   */
  hostedStorageGb?: () => number | null;
  /** Pokebots draws the Computer Use agent cursor, because the agents share the display of its windows. */
  agentCursorDrawn?: boolean;
  /** The Computer Use driver drives a native Wayland desktop, where video can have no route (#9127). */
  computerUseOnWayland?: boolean;
  /** The Computer Use driver refuses keys and clicks on this Wayland desktop (#9703). Read at each start of a session. */
  computerUseInputRefused?: () => boolean;
  /** When an idle Codex session is unloaded, and how many idle sessions one app server keeps. Tests make it short. */
  codexIdleSessions?: { releaseAfterMs: number; idleLimit: number };
}

/** How long a user send's `clientMessageId` answers a retry. A retry follows a lost reply, not a day. */
const USER_SEND_RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The key that makes a retry of one user message, with the same client id, a no-op. */
function userSendKey(sender: ConversationMessageSender | undefined, agentId: string, clientMessageId: string): string {
  return `user-send:${createHash("sha256")
    .update(JSON.stringify([sender?.id ?? null, agentId, clientMessageId]))
    .digest("hex")}`;
}

/** The mailbox key of a create that a Team API client can send again (`agent-create-operation-v1`). */
function agentCreateKey(sender: ConversationMessageSender | undefined, operationId: string): string {
  return `agent-create:${createHash("sha256")
    .update(JSON.stringify([sender?.id ?? null, operationId]))
    .digest("hex")}`;
}
/** The `send_message` recipient limit, so one message can reach every section-mate the prompt names. */
const MAX_SECTION_TEAMMATES = 32;
/** How long an archive waits for the provider to end the turn that it stopped. After it, the archive is refused. */
const TASK_STOP_WAIT_MS = 15_000;
/** A web search for another person of a shared room: how long it can run, and how much of it is read. */
const GUEST_SEARCH_MS = 60_000;
const GUEST_SEARCH_CHARACTERS = 8_000;
/** How long a chat whose last turn left open steps in its plan shows as work. After it, the plan counts as left behind. */
const UNFINISHED_PLAN_WAIT_MS = 24 * 60 * 60_000;
/** The side threads whose linked pull requests the automatic archive keeps in memory. */
const PULL_REQUEST_SCAN_CACHE_LIMIT = 2_000;
/**
 * How long after a list that lacks an agent's model a `catalog.partialListAtStart` provider is asked
 * again. Grok 1.0.70 has its whole catalogue about a second after it starts on an expired sign-in.
 * Mistral Vibe 3.1.0 saves its account catalogue while its probe session is open (`probeCloseDelayMs`).
 * OpenCode 2.2.5 and 2.3.0 list their new catalogue about 3 s after they start (#6185).
 */
const PARTIAL_LIST_RECHECK_MS = 5_000;
/**
 * How long a Codex session with no turn stays loaded in its app server. The app server keeps the
 * MCP servers of each loaded thread, and stops all of them only when the whole process is idle.
 */
const CODEX_SESSION_IDLE_RELEASE_MS = 5 * 60_000;
/** How many idle Codex sessions one app server keeps loaded before the timeout. */
const CODEX_IDLE_SESSION_LIMIT = 1;

/** The user's update, and the browser profile choice that the profile operations set after their checks. */
export type AgentUpdate = UpdateAgentInput & {
  ownBrowserSession?: boolean;
  browserProfileId?: string | null;
  /** Only the local `agentFolders` handler sets it. The IPC and Team API parsers drop it. */
  additionalFolders?: string[];
  /** Only the local `agentFolders` handler sets it, like `additionalFolders`. */
  excludedFolders?: string[];
};

/** One chat as the settle rules see it, with the thread that keeps its messages. */
type ChatFacts = ThreadSettlementFacts & {
  storageThreadId: string;
  parentStorageId?: string | undefined;
  launchedAt?: number | undefined;
};

/** The app saved what this event changed, so `pokebots-runner` can drop the turns before it. */
function acknowledge(client: AgentClient, notification: AppServerNotification): void {
  if (client instanceof BrokerAgentClient) client.handled(notification);
}

export class AgentService extends EventEmitter<AgentServiceEvents> {
  readonly channels: ChannelService;
  readonly messaging: MessagingThreads;
  readonly #profileSave: ProfileSave;
  readonly #profileClients = new ProfileClients();
  readonly #warmGenerations = new WarmGenerations({
    ownerFor: (provider) => this.#providers.currentClient(provider),
    createClient: (provider) => this.#providers.createProfileClient(provider),
    profileClients: this.#profileClients,
  });
  #scope = Scope.makeUnsafe();
  /** User sends still before their mailbox write, by idempotency key: a retry joins the first call. */
  readonly #pendingUserSends = new Map<string, Deferred.Deferred<QueuedMessageReceipt, AgentLifecycleFailed>>();
  readonly #pendingTaskStarts = new Map<string, Deferred.Deferred<AgentTask, AgentLifecycleFailed>>();
  readonly #pendingAgentCreates = new Map<string, Deferred.Deferred<AgentSummary, AgentLifecycleFailed>>();
  readonly #store: AgentStore;
  readonly #mailbox: MailboxStore;
  readonly #browser: AgentBrowserHost;
  readonly #reader: ConversationReader;
  readonly #memories: AgentMemories;
  readonly #instructionChanges = new InstructionsChanges();
  readonly #memoryReview: MemoryReview;
  readonly #waits: AgentWaits;
  readonly #waitCheckins: WaitCheckins;
  /** The side threads with an unfinished plan that the last snapshot named, by agent. */
  readonly #planWaits = new Map<string, string>();
  /** The chats with internal work at the last sent snapshot, as `#planWaitsChanged` compares them. */
  #delegating = "";
  readonly #tasks: AgentTasks;
  readonly #history: AgentHistoryTransfer;
  readonly #messageDeletion: MessageDeletion;
  readonly #feedbackWithdrawal: FeedbackWithdrawal;
  readonly #messagePins: MessagePins;
  readonly #tables: AgentTables | null;
  readonly #routines: RoutineScheduler;
  readonly #routineTimer: RoutineTimer;
  readonly #channelRoutines: ChannelRoutineScheduler;
  /** Agent and channel routines of every trigger kind, with their webhook routes. */
  readonly routineRecords: RoutineRecords;
  readonly #mcp: McpGateway;
  readonly #codingJobs: CodingJobs;
  readonly #mediaCatalog: WorkflowMediaCatalogCache;
  readonly #mcpAgentAccess: AgentServiceOptions["mcpAgentAccess"];
  readonly #clearPictureBackground: AgentServiceOptions["clearPictureBackground"];
  readonly #providers: ProviderRuntime;
  #sessionRunners: SessionRunnerPort | null = null;
  readonly #providerUseChanges = Semaphore.makeUnsafe(1);
  readonly #endpoints: CustomEndpoints;
  readonly #prepareAgentWorkspace: (agent: AgentSummary) => Effect.Effect<void>;
  readonly #hostedSites: HostedSiteCoordinator;
  readonly #conversation: ConversationRuntime;
  readonly #attention: AttentionRegistry;
  readonly #coding: CodingChats;
  /** The pull requests that each side thread links, by thread id, with the activity time that they were read at. */
  readonly #pullRequestScans = new Map<string, { updatedAt: string; refs: PullRequestRef[] | null }>();
  /** The settle state of each person, on a host that settles side threads instead of archiving them. */
  #threadSettlement: AgentThreadSettlement | null = null;
  readonly #images: ImageGenRuntime;
  readonly #threads: ThreadLifecycle;
  readonly #codexIdleSessions: CodexIdleSessions;
  readonly #memoryHold: MemoryHold;
  readonly #usageLimits: UsageLimitGate;
  readonly #drain: DrainScheduler;
  readonly #queueWaits = new QueueWaitTracker({
    read: () => this.#drain.queueWaits(),
    changed: () => this.#emit({ type: "queue-waits-changed" }),
  });
  readonly #sessionSettings: SessionSettings;
  readonly #liveVoice: LiveVoice;
  readonly #voiceDrafts = new Map<
    string,
    { input: Pick<StartAgentTaskInput, "agentId" | "runtime" | "runOn">; memberId: string | null; expires: number }
  >();
  readonly #voiceStarts = Semaphore.makeUnsafe(1);
  readonly #queue: QueueControls;
  readonly #attachments: AttachmentGateway;
  readonly #browserUploads: BrowserUploads;
  readonly #mailboxSync: MailboxSync;
  readonly #boot: BootRecovery;
  readonly #deltas: DeltaBuffer;
  readonly #turn: TurnLifecycle;
  readonly #workerReports: WorkerReports;
  readonly #compaction: ContextCompaction;
  readonly #duplication: DuplicationGate;
  readonly #removal: AgentRemoval;
  readonly #tools: PokebotsToolRouter;
  readonly #sidebarLayout: AgentSidebar | null;
  readonly #libraryFolders: AgentLibraryFolders | null;
  readonly #localSkillTools: (() => LocalSkillTools) | undefined;
  readonly #routineFlowTools: (() => RoutineFlowTools) | undefined;
  readonly #workflowTools: (() => WorkflowTools) | undefined;
  readonly #developmentDefaults: boolean;
  readonly #observeTurn: (event: Extract<AgentEvent, { type: "turn-started" | "turn-completed" }>) => void;
  readonly #busyMessageMode: () => BusyMessageMode;
  /** The task limit of an agent that has no limit of its own on this host. */
  readonly #defaultTaskLimit: () => number;
  /** The last turn of each agent's chat that the user stopped. One per agent, so it needs no clean-up. */
  readonly #stoppedTurns = new Map<string, string>();
  /** Each turn that the user stopped, in any thread, so a restart into an update does not continue it. */
  readonly #userStoppedTurns = new Set<string>();

  /** The agents that asked for a new chat with `start_new_chat`. A restart forgets the request. */
  readonly #requestedNewChats = new Set<string>();
  /** The tasks whose thread moves to a backup model for a usage limit now, by agent and task id. */
  readonly #threadLimitMoves = new Set<string>();
  /** A turn that ends with open plan steps runs again, at most 3 times for one request. */
  readonly #planContinuation = new PlanContinuation({ limit: 8 });
  /** When the service last asked for each pool's usage, in epoch milliseconds, and the pools whose read runs. */
  readonly #poolReads = new Map<AgentProvider, number>();
  readonly #poolReading = new Set<AgentProvider>();
  #initialized = false;
  #stopping = false;
  #turnsContinueAfterStop = false;
  readonly #handoff: RunnerHandoff;
  /** The handlers of provider events that still run. */
  #eventsInWork = 0;
  #refreshUpdateCheckpoint: (() => void) | undefined;

  constructor(options: AgentServiceOptions) {
    super();
    this.#mcpAgentAccess = options.mcpAgentAccess;
    this.#clearPictureBackground = options.clearPictureBackground;
    const {
      store,
      mailbox,
      browser,
      requestTimeoutMs = 30_000,
      preferredProvider = "codex",
      preferredModel = null,
      clientFactory = null,
      bundledExecutables = DEFAULT_BUNDLED_EXECUTABLES,
      prepareAgentWorkspace = () => Effect.void,
      hostedSites = null,
      sidebarLayout = null,
      libraryFolders = null,
      credentials = NO_PROVIDER_CREDENTIALS,
      localSkillTools,
      routineFlowTools,
      workflowTools,
      developmentDefaults = false,
      computerUseMcpServer = () => null,
      remoteComputerMcpServers = () => [],
      githubConnector = null,
      hostMemory = null,
      hostTurnLimits,
      busyMessageMode = () => DEFAULT_BUSY_MESSAGE_MODE,
      observeTurn = () => undefined,
    } = options;
    this.#observeTurn = observeTurn;
    // The `computer_*` tools show only while an agent can start an Agent Computer.
    const agentComputerConnected = options.agentComputerConnected;
    if (agentComputerConnected) showAgentComputerTools(agentComputerConnected);
    if (options.deviceToolsShown) showDeviceTools(options.deviceToolsShown);
    this.#developmentDefaults = developmentDefaults;
    this.#busyMessageMode = busyMessageMode;
    this.#defaultTaskLimit = () => hostTurnLimits?.agentTaskLimit() ?? AGENT_TASK_LIMIT_DEFAULT;
    this.#localSkillTools = localSkillTools;
    this.#routineFlowTools = routineFlowTools;
    this.#workflowTools = workflowTools;
    this.#store = store;
    // First of the sub-objects, because `#emitError` reads it to redact and every one of them is
    // given that callback.
    this.#mcp = new McpGateway({
      servers: new McpServerStore(store.database),
      credentials,
      computerUseMcpServer,
      remoteComputerMcpServers,
      githubConnector,
      nativeIntegrations: options.nativeIntegrations ?? null,
      agentAllowed: (mcpServerId, agentId) => this.#mcpAgentAccess?.(mcpServerId, agentId) ?? true,
      agents: () => store.list(),
      logger,
      hooks: {
        emitError: (code, error) => this.#emitError(code, error),
        // Read late: the threads are built further down this constructor.
        refreshAllAgentRuntimes: (reason) => this.#threads.refreshAllAgentRuntimes(reason),
      },
    });
    this.#mediaCatalog = new WorkflowMediaCatalogCache({
      signIn: (provider) => this.#mediaSignIn(provider),
      warn: (message, details) => logger.warn(message, details),
    });
    this.#sidebarLayout = sidebarLayout;
    this.#libraryFolders = libraryFolders;
    this.#profileSave = new ProfileSave(store, {
      create: (input, configure, sender) =>
        this.createAgent(
          { ...input.draft, initialMessage: input.initialMessage ?? "" },
          (agent) =>
            configure(agent).pipe(
              Effect.mapError(
                (failure) => new AgentLifecycleFailed({ operation: "configure profile", cause: failure.cause }),
              ),
            ),
          input.operationId,
          sender,
        ).pipe(toProfileSaveFailed),
      changed: (agent, previous) => {
        if (standingProfileChanged(previous, agent, this.#store.agentDefaults()))
          this.#conversation.unloadAgentThreads(agent.id);
        this.#emit({ type: "agents-changed", agents: this.listAgents() });
        this.#drain.scheduleDrain(agent.id);
      },
      delete: (agent) =>
        this.#removal.deleteData(agent).pipe(
          toProfileSaveFailed,
          Effect.tap(() => Effect.sync(() => this.#emit({ type: "agents-changed", agents: this.listAgents() }))),
        ),
    });
    this.#mailbox = mailbox;
    this.#browser = browser;
    this.#prepareAgentWorkspace = prepareAgentWorkspace;
    this.#conversation = new ConversationRuntime(
      store,
      (event) => this.#emit(event),
      () => this.listAgents(),
    );
    const agentComputer = new AgentComputerApi({ key: options.agentComputerKey ?? (() => null) });
    this.#codingJobs = new CodingJobs(
      codingComputer(agentComputer),
      (agentId, taskId) => {
        this.#tasks.failed(taskId, sourceText("error.backend.taskStartFailed"));
        this.#tasks.changed(agentId);
      },
      {
        computerForMember: (memberId) => {
          const credential = options.agentComputerCredential?.(memberId);
          return credential && codingComputer(agentComputer.forAccount(credential));
        },
        originalBrief: (agentId, taskId) => mailbox.originalTaskBrief(agentId, taskId),
      },
    );
    this.#history = new AgentHistoryTransfer({
      database: store.database,
      threads: new AgentThreadStore(store.database),
      mailbox,
      mainThread: (agentId) => store.ensureThreadIdNow(agentId),
      registerTaskThread: (agentId, threadId) => this.#conversation.registerTaskThread(agentId, threadId),
    });
    this.#tasks = new AgentTasks({
      codingJobs: this.#codingJobs,
      store: new AgentThreadStore(store.database),
      mailbox,
      conversation: this.#conversation,
      hooks: {
        emit: (event) => {
          this.#emit(event);
          if (event.type === "agent-tasks-changed") this.#planWaitsChanged(event.snapshot.agentId);
        },
        agent: (agentId) => store.get(agentId),
        resolveRuntime: (agent, input) =>
          this.#resolveTaskRuntime(agent, input, true).pipe(
            Effect.mapError(({ cause }) =>
              cause instanceof AgentSettingsRefused ? cause.message : sourceText("error.backend.taskStartFailed"),
            ),
          ),
        showsMessage: (agentId, threadId, messageId) =>
          this.#store.database.readConversationMessages(agentId, threadId, [messageId]).length > 0,
        applyMachine: (task, machine) =>
          lifecycleStep("choose thread machine", () => this.#namedMachine(task.agentId, machine)).pipe(
            Effect.flatMap((runOn) =>
              this.updateSessionPlacement({ agentId: task.agentId, taskId: task.taskId, runOn }),
            ),
            Effect.asVoid,
            Effect.mapError(({ cause }) =>
              cause instanceof AgentSettingsRefused ? cause.message : sourceText("error.backend.taskStartFailed"),
            ),
          ),
        applyRuntime: (task, runtime) =>
          this.#applyTaskRuntime(task, runtime, true).pipe(
            Effect.mapError(({ cause, operation }) =>
              operation === "validate thread runtime" && cause instanceof Error
                ? cause.message
                : sourceText("error.backend.taskStartFailed"),
            ),
          ),
        ...(options.channelPersonAgentLevel ? { personAgentLevel: options.channelPersonAgentLevel } : {}),
        autoApproves: (agentId) => options.approvalAutomation?.autoApproves(agentId) ?? false,
        appendLaunchResult: (agentId, request, result, wake) => {
          const { threadId, messageId: originMessageId, turnId } = request;
          // A deleted chat cannot receive a late result. The result ID makes repeat delivery safe.
          const database = this.#store.database;
          const known = database.readConversationMessages(agentId, threadId, [originMessageId, result.id]);
          if (known.length !== 1 || known[0]?.id !== originMessageId) return;
          if (database.deletedConversationMessageIds(threadId).has(result.id)) return;
          const taskId = this.#tasks.taskForThread(threadId);
          const origin = this.#mailbox.getDelivery(originMessageId);
          const resume =
            wake &&
            origin &&
            origin.delivery.recipientAgentId === agentId &&
            origin.delivery.status !== "cancelled" &&
            // A restart also ends the turn that launched the work. Only a person's Stop ends the request.
            (origin.delivery.status !== "interrupted" || interruptedByRestart(origin.delivery)) &&
            this.#stoppedTurn(agentId, taskId) !== turnId &&
            (taskId
              ? this.#tasks.threadId(taskId) === threadId
              : !this.#requestedNewChats.has(agentId) && this.#currentChatMessage(agentId, threadId, originMessageId));
          // The chat entry and its work must survive a restart together. Never run an archived
          // thread's result in the main chat, even when the two chats have the same owner.
          withDatabaseTransaction(
            database,
            () => {
              this.#appendThreadMessage(agentId, threadId, result, "thread.agent-task-result");
              if (resume) this.#mailbox.queueAgentTaskResult(agentId, taskId, request, result);
            },
            () => this.#mailbox.restorePersistedState(),
            () => {
              if (!resume) return;
              this.#mailboxSync.emitQueue(agentId);
              this.#drain.scheduleDrain(agentId);
            },
          );
        },
        defaultTaskLimit: () => this.#defaultTaskLimit(),
        // Read late: the drain is built further down this constructor.
        hold: (agentId, taskId) => this.#drain.taskHold(agentId, taskId),
        queued: (agentId) => {
          this.#mailboxSync.emitQueue(agentId);
          this.#drain.scheduleDrain(agentId);
        },
        turnActive: (agentId, threadId) => this.#store.database.readActiveTurnId(agentId, threadId) !== null,
        archived: (agentId, tasks) => this.#archivedThreadsFollowUp(agentId, tasks),
        archivedInBackground: (agentId, tasks) =>
          Effect.runFork(this.#archivedThreadsFollowUp(agentId, tasks).pipe(Effect.forkIn(this.#scope))),
        // Read late: the attention registry is built further down this constructor.
        waitsForPerson: (agentId, threadId) => this.#attention.hasAttentionForThread(agentId, threadId),
        neededForUserOrRoutine: ({ agentId, threadId, routineId }) => {
          // Nobody opens internal work to read it: it shows in the chat that asked for it.
          const unread = !this.#tasks.isInternalThread(threadId) && this.#reader.hasUnreadOutput(threadId);
          if (unread || store.database.pinnedThreadMessageCount(threadId) > 0) return true;
          if (routineId === null) return false;
          const routine = this.#routines.getRecord(agentId, routineId);
          return routine?.active === true && routine.runIn === "thread" && routine.trigger.kind === "schedule";
        },
        backgroundWorkCheck: () => {
          let chats: ReturnType<AgentWaits["waitingChats"]> | undefined;
          return ({ agentId, taskId, threadId }) => {
            if (this.#turn.threadHasTrackedBackgroundWork(agentId, threadId)) return true;
            chats ??= [...this.#waits.waitingChats(), ...this.#coding.heldChats()];
            return chats.some((chat) => chat.agentId === agentId && chat.taskId === taskId);
          };
        },
        backgroundWorkRunning: (threadId) => this.#threads.threadRunsBackgroundWork(threadId),
        agentActivityChanged: () => this.#emit({ type: "agents-changed", agents: this.listAgents() }),
        threadSettlement: () => this.#threadSettlement,
      },
    });
    this.#messageDeletion = new MessageDeletion({
      store,
      mailbox,
      conversation: this.#conversation,
      tasks: this.#tasks,
    });
    this.#feedbackWithdrawal = new FeedbackWithdrawal({
      store,
      conversation: this.#conversation,
      tasks: this.#tasks,
      feedback: options.feedback ?? null,
    });
    this.#messagePins = new MessagePins({
      store,
      tasks: this.#tasks,
      changed: (agentId) => this.#emit({ type: "message-pins-changed", agentId }),
    });
    this.#tables = options.tables ?? null;
    this.#memories = new AgentMemories({
      store,
      conversation: this.#conversation,
      emit: (event) => this.#emit(event),
      emitError: (code, error, agentId) => this.#emitError(code, error, agentId),
      ...(options.agentMemoryLimit ? { limit: options.agentMemoryLimit } : {}),
    });
    const reviewSkills = options.reviewSkills;
    const skillLearner = options.skillLearner;
    this.#memoryReview = new MemoryReview({
      memories: this.#memories,
      profileClients: this.#profileClients,
      listAgents: () => this.listAgents(),
      models: (agent) =>
        this.#providers.ensureProvider(agent.provider).pipe(Effect.map(() => this.#agentModels(agent))),
      createProfileClient: (agent) => this.#providers.createProfileClient(agent.provider, agent.providerAccountId),
      usageObserver: (agent, model) =>
        sideSessionUsageObserver("memory-review", this.#store.database.usage, agent.id, agent.provider, model.id),
      chat: (agentId, sideThreadId) => {
        const loaded = sideThreadId
          ? this.#conversation.loadedExecutionSnapshot(sideThreadId)
          : this.#conversation.loadedSnapshot(agentId);
        // The next turn can start before the review reads: it reads that turn after it ends.
        if (loaded)
          return loaded.activeTurnId
            ? loaded.messages.filter((message) => message.turnId !== loaded.activeTurnId)
            : loaded.messages;
        const threadId = sideThreadId ?? this.#store.get(agentId)?.threadId;
        return threadId
          ? this.#store.database.readConversationPage(agentId, threadId, { type: "latest" }, MEMORY_REVIEW_MESSAGES)
              .messages
          : [];
      },
      turnActive: (agentId, sideThreadId) =>
        Boolean(
          (sideThreadId
            ? this.#conversation.loadedExecutionSnapshot(sideThreadId)
            : this.#conversation.loadedSnapshot(agentId)
          )?.activeTurnId,
        ),
      appendSystemMessage: (agentId, sideThreadId, message) =>
        sideThreadId
          ? this.#appendThreadMessage(agentId, sideThreadId, message, "thread.memory-reviewed")
          : this.#appendSystemMessage(agentId, message, "thread.memory-reviewed"),
      ...(reviewSkills ? { skills: reviewSkills } : {}),
      ...(options.skillLearning ? { skillLearning: options.skillLearning } : {}),
      ...(options.userBrowsing ? { browsing: options.userBrowsing } : {}),
      ...(skillLearner
        ? {
            skillLearner: {
              read: (skillId) => Effect.suspend(() => skillLearner().read(skillId)),
              save: (agentId, draft) => Effect.suspend(() => skillLearner().save(agentId, draft)),
            },
          }
        : {}),
      redact: (text) => this.#mcp.redact(text),
      stopping: () => this.#stopping,
      ...(options.memoryReviewIdleMs === undefined ? {} : { idleMs: options.memoryReviewIdleMs }),
      ...(options.memoryReviewInterval ? { interval: options.memoryReviewInterval } : {}),
      cursors: new MemoryReviewCursors(join(store.database.userDataPath, "memory-review-cursors.json")),
    });
    // One timer for every routine owner. The sources are read lazily because `channels` and its
    // scheduler are built further down, and because an owner's earliest routine changes constantly.
    this.#routineTimer = new RoutineTimer(
      () => [this.#routines, this.#channelRoutines, ...(options.extraRoutineSources?.() ?? [])],
      () => this.#initialized && !this.#stopping,
      (code, error) => this.#emitError(code, error),
    );
    const waitStore = new AgentWaitStore({ database: store.database });
    this.#waitCheckins = new WaitCheckins({
      store: waitStore,
      mailbox,
      ...(options.waitCheckTimes ? { times: options.waitCheckTimes } : {}),
      knowsAgent: (agentId) => this.#store.get(agentId) !== undefined && this.#routines.mayDrain(agentId),
      // The run has no routine: its name is what the agent waits for, and it ends quiet as a scheduled run.
      wake: ({ runId, title, ...wake }) =>
        this.#routines.enqueueHandoff({
          run: { id: runId, routineId: "wait-check", routineName: title, scheduledFor: new Date().toISOString() },
          ...wake,
        }),
      changed: (agentId) => this.#emit({ type: "waits-changed", snapshot: this.#waits.list(agentId) }),
      failed: (error, agentId) => this.#emitError("wait_check_failed", error, agentId),
    });
    this.#waits = new AgentWaits({
      store: waitStore,
      mailbox,
      hooks: {
        emit: (event) => {
          this.#emit(event);
          // The snapshot names the chats that wait, so the lists of the clients move with the wait.
          this.#emitRuntimeSnapshot();
        },
        ownsRoutine: (agentId, routineId) => this.#routines.getRecord(agentId, routineId) !== null,
        hasRoutine: (agentId) => this.#routines.listRecordsFor(agentId).length > 0,
        requireKnownAgent: (agentId) => {
          this.#conversation.requireKnownAgent(agentId);
        },
      },
    });
    this.#routines = new RoutineScheduler({
      timer: this.#routineTimer,
      waits: this.#waits,
      ...(options.timezone ? { timezone: options.timezone } : {}),
      webhookRoutines: options.webhookRoutines,
      store,
      mailbox,
      conversation: this.#conversation,
      hooks: {
        emit: (event) => this.#emit(event),
        emitError: (code, error, agentId) => this.#emitError(code, error, agentId),
        emitQueue: (agentId) => this.#mailboxSync.emitQueue(agentId),
        scheduleDrain: (agentId) => this.#drain.scheduleDrain(agentId),
        // A run in the routine's side thread stops in that thread's lane, not in the agent's chat.
        interrupt: (agentId, turnId) => {
          const threadId = this.#conversation.snapshotWithTurn(agentId, turnId)?.threadId ?? null;
          const taskThreadId = threadId !== null && this.#conversation.isTaskThread(threadId) ? threadId : undefined;
          return this.#stopTurn(agentId, turnId, taskThreadId).pipe(toRoutineOperationFailed);
        },
        awaitDrain: (agentId) => this.#drain.taskFor(agentId)?.pipe(toRoutineOperationFailed),
        syncMailboxMessages: (snapshot) => this.#mailboxSync.syncMailboxMessages(snapshot),
        listAgents: () => this.listAgents(),
        excludedAgents: () => new Set([...this.#duplication.pendingAgents(), ...this.#removal.deleting()]),
        isRunning: () => this.#initialized && !this.#stopping,
        // A ready backup model or pool account takes the run: the drain moves the agent to it, as it
        // does for a chat message. Only an agent with no ready backup skips the run (#11785).
        usageLimited: (agentId) => !this.#usageLimits.mayDrain(agentId) && this.#waitsForLimit(agentId),
        routineThread: (agentId, routineId, routineName) =>
          this.#tasks.routineThread(agentId, routineId, routineName).pipe(toRoutineOperationFailed),
        openThread: (taskId) => {
          const threadId = this.#tasks.threadId(taskId);
          return threadId === null ? null : { taskId, threadId };
        },
        routineDeleted: (agentId, routineId) => {
          const keys = options.agentApiKeys;
          const removeKey = keys ? removeWebhookSecretKey(keys, agentId, routineId) : Effect.void;
          const thread = this.#tasks.threadOfRoutine(agentId, routineId);
          if (thread?.closedAt !== null) return removeKey;
          // Deleting the routine also retires its thread if the user and provider no longer need it.
          return this.#tasks.autoArchive(agentId, [thread]).pipe(
            Effect.flatMap((archived) =>
              archived.length > 0 ? this.#archivedThreadsFollowUp(agentId, archived) : Effect.void,
            ),
            Effect.catchCause((cause) =>
              Effect.sync(() => this.#emitError("routine_thread_archive_failed", Cause.squash(cause), agentId)),
            ),
            Effect.andThen(removeKey),
          );
        },
      },
    });
    this.#hostedSites = new HostedSiteCoordinator({
      store,
      conversation: this.#conversation,
      hostedSites,
      emitError: (code, error, agentId) => this.#emitError(code, error, agentId),
      isStopping: () => this.#stopping,
      redact: (text) => this.#mcp.redact(text),
    });
    this.#providers = new ProviderRuntime({
      offProviders: options.offProviders ?? [],
      ...(options.providerAccounts ? { accounts: options.providerAccounts } : {}),
      saveProviderUse: (provider, on) =>
        (options.saveProviderUse?.(provider, on) ?? Effect.void).pipe(toProviderOperationFailed),
      installedCliProviders: options.installedCliProviders ?? [],
      saveInstalledCliChoice: (provider, installed) =>
        (options.saveInstalledCliChoice?.(provider, installed) ?? Effect.void).pipe(toProviderOperationFailed),
      conversation: this.#conversation,
      hooks: {
        bindClient: (client) => {
          client.on("notification", (notification) => {
            if (this.#turnsHeldForRestart() && reportsCutTurn(notification)) return;
            if (
              client.provider === "codex" &&
              (notification.method === "turn/started" || notification.method === "turn/completed")
            ) {
              const threadId = getString(notification.params, "threadId");
              if (threadId && notification.method === "turn/started") this.#codexIdleSessions.busy(threadId, client);
              else if (threadId) this.#codexIdleSessions.idle(threadId, client);
            }
            if (notification.method === "openbot/sessionSettings/updated") {
              const threadId = getString(notification.params, "threadId");
              const agentId = threadId ? this.#conversation.agentForThread(threadId) : undefined;
              if (agentId) this.#emit({ type: "agent-session-settings-changed", agentId });
              return;
            }
            // Streamed text is most notifications, and its work is synchronous: a fiber for each one cost
            // more than the work. As with the fiber, nothing runs after a stop closed the scope, and a
            // failure is logged as an unhandled fiber failure was.
            if (isStreamingDelta(notification.method)) {
              if (this.#scope.state._tag === "Closed") return;
              try {
                this.#turn.handleStreamingDelta(notification, client);
                acknowledge(client, notification);
              } catch (error) {
                Effect.runFork(Effect.logError(Cause.die(error)));
              }
              return;
            }
            this.#eventsInWork += 1;
            Effect.runFork(
              this.#turn.handleNotification(notification, client).pipe(
                Effect.tap(() => Effect.sync(() => acknowledge(client, notification))),
                Effect.ensuring(Effect.sync(() => (this.#eventsInWork -= 1))),
                Effect.forkIn(this.#scope, { startImmediately: true }),
              ),
            );
          });
          client.on("request", (request) =>
            Effect.runFork(
              this.#tools.handle(client, request).pipe(Effect.forkIn(this.#scope, { startImmediately: true })),
            ),
          );
        },
        onProvidersReady: () =>
          Effect.gen({ self: this }, function* () {
            // Work of a deleted task must not run or settle in the agent's own chat.
            yield* this.#tasks.endWorkOfGoneTasks().pipe(
              Effect.tap((agentIds) =>
                Effect.sync(() => {
                  for (const id of agentIds) this.#mailboxSync.emitQueue(id);
                }),
              ),
              Effect.catchCause((cause) =>
                Cause.hasInterruptsOnly(cause)
                  ? Effect.failCause(cause)
                  : reportOriginalFailure(cause, (failure) => this.#emitError("delivery_reconcile_failed", failure)),
              ),
            );
            // A runner that no provider took over must not run a chat beside the recovery.
            yield* this.#handoff.abandonUnused();
            // A failed reconcile must not skip the channels and drains below (#2214).
            yield* this.#boot
              .reconcileUnresolvedDeliveries()
              .pipe(
                Effect.catchCause((cause) =>
                  Cause.hasInterruptsOnly(cause)
                    ? Effect.failCause(cause)
                    : reportOriginalFailure(cause, (failure) => this.#emitError("delivery_reconcile_failed", failure)),
                ),
              );
            // Before the drains: a result that the last run of the host did not send goes first.
            yield* this.#workerReports.check();
            yield* this.channels.recover();
            this.#channelRoutines.reconcileAll();
            // One after the other, so the two background passes do not compete with the start. A failed
            // backfill (a typed error or a defect) must not stop the compaction at each start.
            yield* this.#boot.backfillProviderHistory().pipe(
              Effect.catchCause((cause) => (Cause.hasInterruptsOnly(cause) ? Effect.failCause(cause) : Effect.void)),
              Effect.tap(() => this.#workerReports.historyRead()),
              Effect.andThen(this.#boot.compactThreadEvents()),
              Effect.forkIn(this.#scope),
            );
          }).pipe(
            // Limits are not kept over a restart, so an agent on a backup model goes back first.
            // The drains also run when a step above fails, so no settled lane stays idle.
            Effect.ensuring(
              Effect.sync(() => {
                this.#drain.scheduleDrains(this.#store.list().map((agent) => agent.id));
                // An edit from before the restart holds its message for a new time.
                for (const agentId of this.#mailbox.agentsWithEditHolds()) this.#queue.wakeAfterEditHold(agentId);
              }),
            ),
            toProviderOperationFailed,
          ),
        onProviderLost: (client) => {
          this.#boot.orphanDeliveriesOf(({ id, turnId }) => this.#turn.deliveryClient(id, turnId) === client);
          this.#compaction.clientEnded(client);
          this.#codexIdleSessions.clientStopped(client);
          this.#attention.clearPrompts(client);
          this.#attention.clearBrowserTakeovers(client);
          this.#attention.clearApprovals(client);
          Effect.runFork(
            this.#turn
              .interruptTurnsOf(client, { keepRecoverable: true })
              .pipe(Effect.forkIn(this.#scope, { startImmediately: true })),
          );
        },
        onClientStopped: (client) =>
          Effect.gen({ self: this }, function* () {
            this.#attention.clearPrompts(client);
            this.#attention.clearBrowserTakeovers(client);
            this.#attention.clearApprovals(client);
            this.#compaction.clientEnded(client);
            this.#codexIdleSessions.clientStopped(client);
            yield* this.#warmGenerations.ownerStopped(client);
            yield* this.#turn.interruptTurnsOf(client);
          }),
        onAgentClientLost: (agentId, client) => {
          this.#boot.orphanDeliveriesOf(({ id, turnId }) => this.#turn.deliveryClient(id, turnId) === client);
          return this.#recoverTurnsOf(agentId, client);
        },
        onRunnerAway: (agentId, client) => {
          const stopped = this.restartSnapshot(client);
          return Effect.gen({ self: this }, function* () {
            this.#codexIdleSessions.clientStopped(client);
            yield* this.#warmGenerations.ownerStopped(client);
            this.#boot.continueDeliveriesOf(({ id, turnId }) => this.#turn.deliveryClient(id, turnId) === client);
            this.#boot.continueRunnerWork(stopped);
            for (const { agentId: owner, work } of stopped)
              this.#turn.forgetSubagents(
                owner,
                work.flatMap((item) => (item.turnId ? [item.turnId] : [])),
              );
            yield* this.#recoverTurnsOf(agentId, client);
          });
        },
        restartsIntoUpdate: () => this.#turnsContinueAfterStop,
        sharedRoot: () => this.#store.sharedRoot,
        prepareWorkspace: prepareAgentWorkspace,
        isStopping: () => this.#stopping,
        isProviderBusy: (provider, exceptDeliveryId) => this.#isProviderBusy(provider, exceptDeliveryId),
        isClientBusy: (client) =>
          this.#eventsInWork > 0 ||
          !this.#turn.settled ||
          this.#mailbox
            .unresolvedDeliveries()
            .some(({ delivery }) => this.#turn.deliveryClient(delivery.id, delivery.turnId) === client),
        isAgentBusy: (agentId, provider) =>
          this.#drain.hasStartingDeliveries(provider, { agentId }) || this.#runsProviderTurn(provider, agentId),
        isProviderAssigned: (provider) => this.#store.list().some((agent) => providerForAgent(agent) === provider),
        captureConfigRevision: () => this.#endpoints.committedRevision(),
        endpointsPending: (harness) => this.#endpoints.pending(harness),
        onProviderActivated: (provider, configRevision) =>
          Effect.gen({ self: this }, function* () {
            if (isCustomProviderHarness(provider)) {
              this.#endpoints.clearReleased(provider, configRevision);
              logUnlistedEndpoints(
                provider,
                credentials.customProviders().filter((endpoint) => !this.#endpoints.waits(provider, endpoint.id)),
                this.#providers.listModels(),
              );
            }
            // A CLI that can list part of its models at start is asked once more, outside the lock,
            // before an agent leaves a model. A second list that is not fresh moves nobody, and
            // neither does one from a process that replaced this one: its own activation decides.
            let listConfirmed = true;
            const catalog = requireProviderDriver(provider).catalog;
            if (
              catalog?.partialListAtStart &&
              (catalog.relistAfterStart || this.#endpoints.hasAgentsOffList(provider))
            ) {
              const client = this.#providers.currentClient(provider);
              yield* Effect.sleep(PARTIAL_LIST_RECHECK_MS);
              const fresh = yield* this.#providers.refreshModels();
              listConfirmed = fresh.has(provider) && this.#providers.currentClient(provider) === client;
            }
            yield* this.#endpoints.runExclusive(() =>
              Effect.gen({ self: this }, function* () {
                if (isCustomProviderHarness(provider)) yield* this.#endpoints.moveAgentsToHarness(provider);
                if (listConfirmed) yield* this.#endpoints.moveAgentsOffUnlistedModels(provider);
              }),
            );
          }),
        // A CLI that lists part of its models at start gives the check of a new account process such a
        // list (#6318), which is no proof that a model is gone; its agents move at the provider's start.
        onAccountModelsListed: (provider, accountId) =>
          requireProviderDriver(provider).catalog?.partialListAtStart
            ? Effect.void
            : this.#endpoints.moveAccountAgentsOffUnlistedModels(provider, accountId),
        onProviderResumed: (provider) => {
          this.#drain.providerResumed(provider);
          this.#drain.scheduleDrains(
            this.#store
              .list()
              .filter((agent) => providerForAgent(agent) === provider)
              .map((agent) => agent.id),
          );
          this.#retryHeldMoves();
        },
        onAccountsChanged: () => this.#retryHeldMoves(),
        onProvidersUnready: () => this.#refreshHeldAgents(),
      },
      emit: (event) => this.#emit(event),
      emitError: (code, error, agentId, context) => this.#emitError(code, error, agentId, context),
      requestTimeoutMs,
      preferredProvider,
      preferredModel,
      clientFactory,
      bundledExecutables,
      // The exclusion travels with the credentials, so the client that holds a session on a removed
      // endpoint can refuse the prompt itself, after the waits every caller above it makes.
      credentials: {
        ...credentials,
        // The server variables reach Claude and the ACP providers with the agent environment. The
        // thread lifecycle below gets the agent environment without them, so the fingerprint of a
        // Codex session stays the same; Codex reads them from the spawn environment of its app-server.
        ...(credentials.serverEnvironment
          ? {
              agentEnvironment: (inherited) => ({
                ...credentials.serverEnvironment,
                ...credentials.agentEnvironment?.(inherited),
              }),
            }
          : {}),
        history: (provider) => {
          const history = credentials.history
            ? credentials.history(provider)
            : providerHistoryPersistence(this.#store.database, provider);
          const append = history?.append;
          // A routine run's own session is not saved: its items reach the chat live, and nothing
          // reads its history after the run.
          return append
            ? {
                ...history,
                append: (threadId, fragment) =>
                  this.#conversation.isRoutineSession(threadId) ? Effect.void : append(threadId, fragment),
              }
            : history;
        },
        // Of the clients that read this, only OpenCode runs custom endpoints.
        servesModel: (modelId) => this.#endpoints.serves(modelId, "opencode"),
        // One for the service, not for each client: the idle release replaces the Codex client, and
        // its threads hold the blocks that they were sent (#6963).
        codexTurnContext: new TurnContext(),
        // Every MCP set that leaves for a provider is remembered, so its secrets stay redactable
        // after the user edits them. This is the second of the two ways one leaves; the other is
        // `enabledMcpServers`, which the Codex thread configuration reads.
        mcpServers: (agentId, audience) => {
          if (agentId) this.#threads.keepRuntimeRefresh(agentId);
          return this.#mcp.record(this.#mcpServersFor(credentials.mcpServers(undefined, audience), agentId));
        },
        reportMcpDrops: (provider, drops) => this.#mcp.reportDrops(provider, drops),
        mcpEndpoint: (config, agentId) => this.#mcp.endpoint(config, agentId).pipe(toMcpOperationError),
        mcpSignInOffer: (config) => this.#mcp.signInOffer(config),
      },
      mcpHandoff: this.#mcp.handoffLog(),
      redactMcp: (text) => this.#mcp.redact(text),
    });
    this.#endpoints = new CustomEndpoints({
      store,
      mailbox: this.#mailbox,
      conversation: this.#conversation,
      providers: this.#providers,
      hooks: {
        applyAgentUpdate: (input) => this.#applyAgentUpdate(input).pipe(toEndpointChangeFailed),
        queueAgentUpdate: (input) => this.#applyAgentUpdate(input, undefined, null, true).pipe(toEndpointChangeFailed),
        endpointHarness: (endpointId) => {
          const endpoint = credentials.customProviders().find((provider) => provider.id === endpointId);
          return endpoint ? (endpoint.harness ?? DEFAULT_CUSTOM_PROVIDER_HARNESS) : null;
        },
        savedEndpoints: () =>
          new Map(
            credentials.customProviders().map((endpoint) => [
              endpoint.id,
              {
                harness: endpoint.harness ?? DEFAULT_CUSTOM_PROVIDER_HARNESS,
                models: endpoint.models.map((model) => encodedModelId(`${endpoint.id}/`, model.id)),
              },
            ]),
          ),
        // The model list reaches the renderer by pull, refreshed on a status event, and an exclusion
        // changes what that pull answers while no provider state moves.
        modelsChanged: () => this.#emit({ type: "status", status: this.getStatus() }),
        stopProfileClients: () =>
          this.#profileClients
            .stopEndpointClients()
            .pipe(
              Effect.andThen(this.#warmGenerations.stopIdle("opencode")),
              Effect.andThen(this.#warmGenerations.stopIdle("pi")),
            ),
        emitError: (code, error, agentId) => this.#emitError(code, error, agentId),
        providerAvailable: (provider) => this.#providerAvailable(provider),
        preference: () => this.#preference(),
      },
    });
    this.#compaction = new ContextCompaction({
      agentForThread: (agent, threadId) =>
        agentForThread(this.#store.database, agent, this.#conversation.publicThreadId(agent.id, threadId)),
      timeoutMs: options.contextCompactionTimeoutMs,
      changed: () => this.#emitRuntimeSnapshot(),
      store,
      providers: this.#providers,
      emitError: (code, error, agentId) => this.#emitError(code, error, agentId),
      scheduleDrain: (agentId) => this.#drain.scheduleDrain(agentId),
      rotateSession: (agentId, client, threadId) => this.#threads.rotateProviderSession(agentId, client, threadId),
      loadSession: (agentId, client, threadId) => this.#threads.loadSessionForCompaction(agentId, client, threadId),
      rotatesSession: (agentId, threadId) => this.#threads.rotatesSession(agentId, threadId),
      isStopping: () => this.#stopping,
      compacted: (threadId) => {
        this.#memories.recall.forget(threadId);
        this.channels.contextCompacted(threadId);
        this.messaging.contextCompacted(threadId);
        this.#coding.contextCompacted(threadId);
      },
    });
    this.#attention = new AttentionRegistry({
      conversation: this.#conversation,
      browser: this.#browser,
      hostedSites: this.#hostedSites,
      routines: this.#routines,
      ...(options.approvalAutomation === undefined ? {} : { approvalAutomation: options.approvalAutomation }),
      workspaceSandboxed: (agentId) => {
        const agent = store.get(agentId);
        return agent !== undefined && workspaceAccessEnforced(agent);
      },
      confinedWritesAllowed: (agentId, paths) => {
        const agent = store.get(agentId);
        return agent !== undefined && confinedWritesAllowed(agent, store.sharedRoot, paths);
      },
      messagingThread: (threadId) => this.messaging.store.linkForThread(threadId) !== null,
      messagingRequestTurn: (agentId, turnId) => this.#mailbox.answersMessagingRequest(agentId, turnId),
      emit: (event) => this.#emit(event),
      emitError: (code, error, agentId) => this.#emitError(code, error, agentId),
      emitRuntimeSnapshot: () => this.#emitRuntimeSnapshot(),
      ...(options.passwordVault === undefined ? {} : { passwordVault: options.passwordVault }),
      ...(options.vaultItems === undefined ? {} : { vaultItems: options.vaultItems }),
      linkWallet: options.linkWallet ?? null,
      agentName: (agentId) => store.get(agentId)?.name,
      // The router is made later; a note comes only from a tool call, after both exist.
      noteVaultChange: (agentId, threadId, turnId, text) => this.#tools.postVaultNote(agentId, threadId, turnId, text),
      apiKeys: options.agentApiKeys ?? null,
      // The turn lifecycle is made later; a request comes only from a running turn, after both exist.
      codexSubagentParent: (childThreadId) => this.#turn.codexSubagentParent(childThreadId),
      // A routine thread takes runs, not messages, so its questions wait in their calls.
      lateAnswerTarget: (agentId, publicThreadId) => {
        if (store.get(agentId)?.threadId === publicThreadId) return {};
        const taskId = this.#tasks.taskForThread(publicThreadId);
        return taskId && !this.#tasks.isRoutineThreadId(publicThreadId) ? { taskId } : null;
      },
      sendLateAnswer: (agentId, target, text, sender) =>
        Effect.runFork(
          this.sendMessage({ agentId, text, ...target }, sender, undefined, true).pipe(
            Effect.catch((failure) => Effect.sync(() => this.#emitError("late_answer_failed", failure.cause, agentId))),
            Effect.forkIn(this.#scope, { startImmediately: true }),
          ),
        ),
      storedMessage: (agentId, threadId, messageId) =>
        store.database.readConversationMessages(agentId, threadId, [messageId])[0],
      ...(options.personWaitMs === undefined ? {} : { personWaitMs: options.personWaitMs }),
      ...(options.takeoverDoneText === undefined ? {} : { takeoverDoneText: options.takeoverDoneText }),
      routineTurn: (turnId) => this.#mailbox.findDeliveryByTurn(turnId)?.delivery.sender.kind === "routine",
      hostQuestionSkipped: (agentId, target) => this.#coding.questionSkipped(agentId, target.taskId ?? null),
    });
    this.#coding = new CodingChats({
      store,
      database: store.database,
      mailbox,
      attention: () => this.#attention,
      turnState: (agentId, taskId) => this.#turnState(agentId, taskId),
      pullRequestTexts: (threadId, opened, from) => this.#tasks.pullRequestTextsOf(threadId, opened, { from }),
      send: ({ agentId, taskId, text, key, name, requesterIds }) =>
        this.#sendUserMessage(
          { agentId, text, queueOnly: true, ...(taskId === null ? {} : { taskId }) },
          { id: CODING_SENDER_ID, name },
          undefined,
          key,
          false,
          false,
          false,
          requesterIds,
        ),
      changed: () => this.#codingChanged(),
      completed: (taskId, ended) => this.#codingCompleted(taskId, { type: "turn-completed", ...ended, origin: "user" }),
    });
    this.#duplication = new DuplicationGate({
      store,
      mailbox,
      conversation: this.#conversation,
      memories: this.#memories,
      routines: this.#routines,
      hooks: {
        emit: (event) => this.#emit(event),
        listAgents: () => this.listAgents(),
        deleteAgentData: (agent) => this.#removal.deleteData(agent).pipe(toAgentDuplicationFailed),
        hasAttentionFor: (agentId) => this.#attention.hasAttentionFor(agentId),
        scheduleDrain: (agentId) => this.#drain.scheduleDrain(agentId),
      },
    });
    // The Team API sends the held list as its own event; the frozen tab projection drops the flag.
    let userControlTabIds = "";
    // `browser-page-state` sends the history state the same way.
    let browserPageStates = "";
    this.#browser.onChanged((tabs, activeTabId) => {
      this.#attention.cancelTakeoversForMissingTabs(tabs);
      Effect.runFork(this.#browserUploads.retainTabs(tabs).pipe(Effect.forkIn(this.#scope)));
      this.#emit({ type: "browser-changed", tabs, activeTabId });
      const pageStates = tabs.map((tab) => ({
        tabId: tab.id,
        canGoBack: tab.canGoBack === true,
        canGoForward: tab.canGoForward === true,
      }));
      const pageStateKey = JSON.stringify(pageStates);
      if (pageStateKey !== browserPageStates) {
        browserPageStates = pageStateKey;
        this.#emit({ type: "browser-page-state-changed", tabs: pageStates });
      }
      const held = tabs.filter((tab) => tab.userControl).map((tab) => tab.id);
      if (held.join("\n") === userControlTabIds) return;
      userControlTabIds = held.join("\n");
      this.#emit({ type: "browser-user-control-changed", tabIds: held });
    });
    this.#browser.onDocumentChanged((tabId, documentIds) =>
      Effect.runFork(this.#browserUploads.retainDocuments(tabId, documentIds).pipe(Effect.forkIn(this.#scope))),
    );
    this.#images = new ImageGenRuntime({
      conversation: this.#conversation,
      mailbox,
      hooks: {
        trackItem: (itemId, turnId) => {
          this.#turn.trackItem(itemId, turnId);
        },
      },
    });
    this.#deltas = new DeltaBuffer({
      conversation: this.#conversation,
      database: store.database,
      hooks: { emit: (event) => this.#emit(event) },
    });
    this.#mailboxSync = new MailboxSync({
      database: store.database,
      mailbox,
      conversation: this.#conversation,
      routines: this.#routines,
      scope: () => this.#scope,
      hooks: {
        emit: (event) => this.#emit(event),
        emitError: (code, error, agentId) => this.#emitError(code, error, agentId),
        // Read late: `channels` is built after this. A channel turn runs beside the agent's own chat,
        // so it holds the chat's queue only on a provider that runs one turn at a time.
        queueHold: (agentId) => (this.#tasks.oneTurnAtATime(agentId) ? this.channels.queueHold(agentId) : null),
        threadRequestsChanged: (agentId) => this.#tasks.changed(agentId),
      },
    });
    this.#reader = new ConversationReader({
      store,
      conversation: this.#conversation,
      mailboxSync: this.#mailboxSync,
      hooks: {
        emit: (event, memberId) => this.#emit(event, memberId),
        listAgents: () => this.listAgents(),
      },
    });
    this.#attachments = new AttachmentGateway({
      conversation: this.#conversation,
      mailbox,
      sharedRoot: store.sharedRoot,
      libraryFolders,
      hooks: {
        emit: (event) => this.#emit(event),
        emitError: (code, error, agentId) => this.#emitError(code, error, agentId),
      },
    });
    this.#browserUploads = new BrowserUploads({
      browser,
      attachments: this.#attachments,
      isStopping: () => this.#stopping,
      hasTakeover: (agentId, threadId, tabId) => this.#attention.browserTakeoverBlocks(agentId, threadId, tabId),
    });
    this.#threads = new ThreadLifecycle({
      prepareWorkspace: prepareAgentWorkspace,
      ...(options.homeAgentRules ? { homeAgentRules: options.homeAgentRules } : {}),
      store,
      mailbox,
      conversation: this.#conversation,
      memories: this.#memories,
      compaction: this.#compaction,
      mcpServers: (agentId, audience) => this.#mcpServersFor(this.#mcp.enabled(audience), agentId),
      mcpToolRuntimes: () => this.#mcp.toolRuntimes(),
      mcpEndpoint: (config, agentId) => this.#mcp.endpoint(config, agentId).pipe(toMcpOperationError),
      mcpProxyFingerprint: (configs) => this.#mcp.proxyFingerprint(configs).pipe(toMcpOperationError),
      mcpProxiedServerIds: (configs) => this.#mcp.proxiedServerIds(configs),
      ...(credentials.agentEnvironment ? { agentEnvironment: credentials.agentEnvironment } : {}),
      passwordVaultConnected: () => options.passwordVault?.connected() ?? false,
      agentComputerConnected: () => options.agentComputerConnected?.() ?? options.agentComputerKey?.() != null,
      vaultItems: (agentId) => ({
        available: options.vaultItems?.ready() ?? false,
        cards: options.vaultItems?.hasCards(agentId) ?? false,
        contacts: options.vaultItems?.hasContacts(agentId) ?? false,
        link: options.linkWallet?.connected() ?? false,
      }),
      // Only a server has a memory reading.
      serverHost: hostMemory !== null,
      ...(options.hostedStorageGb ? { hostedStorageGb: options.hostedStorageGb } : {}),
      ...(options.agentCursorDrawn ? { agentCursorDrawn: true } : {}),
      ...(options.computerUseOnWayland ? { computerUseOnWayland: true } : {}),
      ...(options.computerUseInputRefused ? { computerUseInputRefused: options.computerUseInputRefused } : {}),
      ...(options.responseStyle ? { responseStyle: options.responseStyle } : {}),
      memoryReview: () => this.#memoryReview.running(),
      skillRevision: () => options.skillLearning?.() === "automatic",
      sectionTeammates: (agentId) => this.sectionTeammates(agentId),
      channelThread: (threadId) => this.channels.store.channelForThread(threadId) !== null,
      sharedRoomChannel: (channelId) =>
        this.channels.store.exists(channelId) && storedSharedRoom(this.channels.store.get(channelId)) !== null,
      branchThread: (threadId) => this.#tasks.isBranchThread(threadId),
      importedHistory: (threadId) => store.database.threadHasEvent(threadId, HISTORY_IMPORTED_EVENT),
      hooks: {
        logRecovery: (agentId, provider, outcome) =>
          logger.warn("Recovered an unavailable provider session.", { agentId, provider, outcome }),
        logReleaseFailure: (provider, error) =>
          logger.warn("Could not close a replaced provider session.", { provider, error }),
        reportMcpDrops: (provider, drops) => this.#mcp.reportDrops(provider, drops),
        logHandoffReadFailure: (provider, error) =>
          logger.warn("Could not read the work steps of an earlier provider session.", { provider, error }),
      },
    });
    this.#codexIdleSessions = new CodexIdleSessions({
      releaseAfterMs: options.codexIdleSessions?.releaseAfterMs ?? CODEX_SESSION_IDLE_RELEASE_MS,
      idleLimit: options.codexIdleSessions?.idleLimit ?? CODEX_IDLE_SESSION_LIMIT,
      scope: () => this.#scope,
      tracks: (threadId, client) =>
        this.#conversation.loadedClientFor(threadId) === client &&
        this.#conversation.agentForThread(threadId) !== undefined &&
        !this.#conversation.isRoutineSession(threadId),
      release: (threadId, client) =>
        this.#threads.releaseIdleSession(
          threadId,
          client,
          (agentId) =>
            this.#stopping ||
            this.#runsTurn(agentId) ||
            this.#attention.hasAttentionFor(agentId) ||
            this.#turn.holdsBackgroundLaunch(agentId, threadId),
        ),
    });
    this.#boot = new BootRecovery({
      store,
      mailbox,
      providers: this.#providers,
      conversation: this.#conversation,
      mailboxSync: this.#mailboxSync,
      threads: this.#threads,
      planContinuation: this.#planContinuation,
      hooks: {
        emitError: (code, error, agentId) => this.#emitError(code, error, agentId),
        turnFailed: (agentId, turnId) => this.#turn.markFailedTurn(agentId, turnId),
        requeueChannelWork: (deliveryId) =>
          this.channels.store.assignmentForDelivery(deliveryId) === null ||
          this.channels.requeueForContinuation(deliveryId),
        continuesAfterProviderExit: (agentId, turnId, deliveryIds) =>
          this.#turn.continuesAfterProviderExit(agentId, turnId, deliveryIds),
        // A deleted routine takes its runs with it, so a run without a record counts as quiet:
        // otherwise the import would bring back the answers that its quiet turns settled.
        quietRoutineDelivery: (deliveryId) => {
          const run = this.#routines.runForDelivery(deliveryId);
          return run === null || quietRoutineRun(run);
        },
        quietRunDelivery: (deliveryId) => this.#routines.quietRunForDelivery(deliveryId),
        isRoutineThread: (threadId) => this.#tasks.isRoutineThreadId(threadId),
        executionThreads: () => [...this.channels.store.executionThreads(), ...this.messaging.store.executionThreads()],
        taskThreads: () => this.#tasks.executionThreads(),
        deliveryThreadId: (deliveryId) => this.#deliveryThreadId(deliveryId),
        deliverySettled: (deliveryId, terminal) => this.messaging.deliverySettled(deliveryId, terminal),
        postAgentTaskResult: (delivery, text) => this.#postAgentTaskResult(delivery, text),
        taskOpen: (taskId) => this.#tasks.threadId(taskId) !== null,
        expectRunner: (delivery) => {
          const agent = this.#store.list().find((candidate) => candidate.id === delivery.recipientAgentId);
          const threadId = this.#deliveryThreadId(delivery.id) ?? agent?.threadId ?? null;
          const placement = agent ? sessionPlacementOf(agentForThread(this.#store.database, agent, threadId)) : null;
          if (placement) this.#sessionRunners?.expect?.(placement.runOn);
        },
      },
    });
    this.channels = new ChannelService(store.database, mailbox, new ChannelImages(store.channelImagesRoot), {
      agents: () => this.listAgents(),
      answerWithoutTools: (agent, prompt) => this.#answerWithoutTools(agent, prompt),
      sharedRoomWeb: {
        read: (url) => readGuestWebPage(url),
        search: (query) => this.#guestSearch(query),
        canSearch: () => this.#guestSearchModel() !== null,
      },
      // Read late: the attention registry is built further up or down this constructor.
      sharedRoomOwner: {
        approve: (approval) => Effect.suspend(() => this.#attention.awaitOwnerApproval(approval)),
        cancel: (requestId) => this.#attention.cancelOwnerApproval(requestId),
        start: (agentId, mark, action) => Effect.suspend(() => this.#tasks.launchApproved(agentId, mark, action)),
      },
      generate: (lead, prompt, fallbacks = [], background = false) =>
        Effect.gen({ self: this }, function* () {
          const modelOf = (agent: AgentSummary) =>
            (background
              ? backgroundModel(agent, this.#agentModels(agent))
              : this.#agentModels(agent).find((item) => item.provider === agent.provider && item.id === agent.model)) ??
            undefined;
          const leadStarted = yield* Effect.result(this.#providers.ensureProvider(lead.provider));
          let selected = lead;
          let model = Result.isSuccess(leadStarted) ? modelOf(lead) : undefined;
          for (const fallback of fallbacks) {
            if (model) break;
            // A provider of a fallback that does not start leaves the next fallback to try.
            if (Result.isFailure(yield* Effect.result(this.#providers.ensureProvider(fallback.provider)))) continue;
            model = modelOf(fallback);
            selected = fallback;
          }
          if (!model) {
            // With no member to take over, the lead's own failure is the reason.
            if (Result.isFailure(leadStarted)) return yield* Effect.fail(leadStarted.failure);
            return yield* new ProfileGenerationFailed({
              cause: new Error(sourceText("error.backend.channelLeadModelUnavailable")),
            });
          }
          if (selected !== lead)
            logger.info("A channel used a member's model because the lead's model is unavailable.", {
              leadProvider: lead.provider,
              leadModel: lead.model,
              provider: selected.provider,
              model: selected.model,
            });
          if (model.id !== selected.model)
            logger.info("A channel summary uses the provider's smaller model.", {
              provider: selected.provider,
              model: model.id,
              memberModel: selected.model,
            });
          // A summary runs at the least effort. A routing turn keeps the member's effort, which fits
          // only the member's model, not the provider's smaller one.
          const turnModel = background
            ? withBackgroundEffort(model)
            : model.id === selected.model
              ? { ...model, defaultReasoningEffort: selected.reasoningEffort }
              : model;
          const client = this.#providers.createProfileClient(selected.provider, selected.providerAccountId);
          // A routing turn uses the one try that a person's message gave the lead, before it starts, so the
          // other lanes stay held. The member that it picks gets its own. A summary is not that turn.
          if (!background) this.#usageLimits.tryStarted(selected.id);
          // The cause of the provider error that ended the turn, read as a member turn reads it.
          let providerError: { causeCode: CauseCode; message: string } | null = null;
          const observe = (notification: AppServerNotification) => {
            const params = notification.params;
            if (notification.method !== "error" || !isRecord(params) || params.willRetry === true) return;
            const error = getRecord(params, "error");
            const message = getString(params, "message") ?? getString(error, "message") ?? "";
            const causeCode = isCauseCode(params.causeCode) ? params.causeCode : classifyFailure(error ?? message);
            providerError = { causeCode, message };
          };
          return yield* this.#profileClients
            .run(client, (cancelled) => generateTextWithoutTools(client, turnModel, prompt, cancelled, observe))
            .pipe(
              // A routing turn can be the first one a spent plan refuses: in its completion, or as the
              // error of the `turn/start` request. It holds the model that ran it the way a refused member turn
              // does, and the channel keeps the task queued for the reset.
              Effect.tapError((failure) => {
                const resetsAt =
                  failure instanceof GenerationUsageLimitError
                    ? failure.resetsAt
                    : failure.cause instanceof Error && isPlanLimitDiagnostic(failure.cause.message)
                      ? null
                      : undefined;
                if (resetsAt !== undefined) return this.#usageLimits.reached(selected.id, resetsAt, selected.model);
                // A provider error that moves a member turn to a backup model, such as a spent Gemini quota,
                // passes over the routing turn's model too. The channel keeps the task queued, and the move
                // to the backup routes it again (#11389). With no ready backup, the error shows as before. A
                // member whose model ran the turn in place of the lead keeps its model: the channel waits for the lead.
                const failed: { causeCode: CauseCode; message: string } | null = providerError;
                if (
                  !background &&
                  selected === lead &&
                  failed &&
                  FAILOVER_CAUSES.has(failed.causeCode) &&
                  (this.#usageLimitBackup(lead.id) !== undefined || this.#poolBackup(lead.id))
                ) {
                  logger.info("A provider error stopped a routing turn, so the lead moves to its backup model.", {
                    provider: lead.provider,
                    model: lead.model,
                    cause: failed.causeCode,
                  });
                  // A spent balance names no reset, so the lead does not go back to it by itself (#5220).
                  const resetDelayMs = providerResetDelayMs(failed.message);
                  const spent = resetDelayMs === null && isBalanceDiagnostic(failed.message);
                  this.#usageLimits.failed(lead.id, lead.model, resetDelayMs, spent);
                }
                return Effect.void;
              }),
            );
        }).pipe(toChannelOperationError),
      schedule: (agentId) => this.#drain.scheduleDrain(agentId),
      spareGeneration: () => this.#profileClients.hasSpare(),
      awaitDrain: (agentId) => this.#drain.taskFor(agentId)?.pipe(toChannelOperationError),
      contextCharacters: (agentId, threadId) => {
        const agent = this.#store.get(agentId);
        const session = agent ? this.#store.database.activeProviderSession(threadId, agent.provider) : null;
        return session ? this.#compaction.contextInputCharacters(session.externalSessionId) : 120_000;
      },
      reportsCompactions: (agentId) => this.#reportsCompactions(agentId),
      quietTurn: (turnId) => this.#turn.quietChannelTurn(turnId),
      provisionalAnswers: (agentId) => {
        const agent = this.#store.get(agentId);
        return (agent ? this.#providers.clientForAgent(agent)?.provisionalAnswers : undefined) === true;
      },
      forgetThread: (threadId) => this.#forgetExecutionThread(threadId).pipe(toChannelOperationError),
      loadedSnapshot: (threadId) => this.#conversation.loadedExecutionSnapshot(threadId),
      // A held agent gets no channel assignment: one that waited for the reset would hold its
      // resources. A channel turn runs in its own lane, beside the agent's own chat and its tasks,
      // and the agent runs one channel turn at a time. A provider that runs one turn of the agent at
      // a time waits for the own chat and the tasks too. A delivery of its own chat that starts has
      // no turn ID yet, and it makes such an agent busy: otherwise the assignment waits as
      // "starting" for that turn (#4761).
      busy: (agentId) =>
        this.#channelHeld(agentId) ||
        this.#mailbox.channelLanes(agentId).length > 0 ||
        this.#conversation.workingChannelSnapshots(agentId).length > 0 ||
        (this.#tasks.oneTurnAtATime(agentId) &&
          (Boolean(this.#conversation.workingSnapshot(agentId)?.activeTurnId || this.#mailbox.nextQueued(agentId)) ||
            this.#mailbox.laneActive(agentId, null) ||
            this.#conversation.workingTaskSnapshots(agentId).some((snapshot) => snapshot.activeTurnId))),
      usageLimited: (agentId) => this.#channelHeld(agentId),
      roomTaskStartFailure: (agentId) => {
        const agent = this.#store.get(agentId);
        if (!agent) return null;
        const choice = agentModelChoice(agent);
        const accountId = choice.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID;
        const provider = this.getStatus().providers?.find((status) => status.id === choice.provider);
        const account = provider?.accounts?.find((status) => status.id === accountId);
        if (this.#mayFailOver(agentId)) return null;
        if (
          accountId === DEFAULT_PROVIDER_ACCOUNT_ID
            ? provider?.state === "sign-in-required"
            : account?.state === "signed-out"
        )
          return sourceText("error.provider.signInExpired", { provider: providerLabel(choice.provider) });
        if (provider?.off || provider?.state === "not-installed" || provider?.state === "outdated")
          return sourceText("error.backend.roomTaskProviderUnavailable");
        return null;
      },
      retry: (agentId) => this.#usageLimits.retry(agentId),
      skipAtLimit: (task) => this.#channelRoutines.skipAtLimit(task.channelId, task.requestMessageId),
      quietRoutineRequest: (requestMessageId) => this.#channelRoutines.quietRun(requestMessageId),
      usageLimitBackup: (agentId) => this.#usageLimitBackup(agentId) !== undefined || this.#poolBackup(agentId),
      failedOver: (agentId) => {
        const agent = this.#store.get(agentId);
        return (
          agent !== undefined &&
          this.#usageLimits.passesOver(agentId) &&
          (this.#usageLimitBackup(agentId) !== undefined || this.#poolBackup(agentId))
        );
      },
      steersWhenBusy: (agentId) => {
        const agent = this.#store.get(agentId);
        return (
          agent !== undefined &&
          (agent.busyMessageMode ?? this.#busyMessageMode()) === "steer" &&
          agentSteersTurns({ provider: providerForAgent(agent), model: agent.model }, this.#endpoints.available())
        );
      },
      steer: (agentId, threadId, turnId, messageId, text) =>
        Effect.gen({ self: this }, function* () {
          // A person's correction joins the turn and waits for its answer.
          this.#turn.keepChannelTurnAnswers(turnId);
          const agent = this.#store.get(agentId);
          const session = agent ? this.#store.database.activeProviderSession(threadId, agent.provider) : null;
          // The process that loaded the session, which can run on a runner (`session-runner-v1`).
          const client =
            agent && session
              ? (this.#conversation.loadedClientFor(session.externalSessionId) ?? this.#providers.clientForAgent(agent))
              : null;
          if (!agent || !session || !client) return "rejected" as const;
          // A turn that waits on a question reads no steer until the question is answered, as in the
          // agent's own chat, so the question closes in the same order as there (#11467).
          const releaseQuestions = Effect.sync(() => this.#attention.releaseForUserMessage(agentId, threadId, turnId));
          const steerFirst = providerForAgent(agent) === "claude";
          if (!steerFirst) yield* releaseQuestions;
          return yield* client
            .request(
              "turn/steer",
              {
                threadId: session.externalSessionId,
                expectedTurnId: turnId,
                clientUserMessageId: messageId,
                input: [{ type: "text", text }],
              },
              decodeRecordResponse,
            )
            .pipe(
              Effect.match({
                onSuccess: () => "accepted" as const,
                onFailure: (failure) =>
                  isRequestTimeout(failure.cause, "turn/steer") ? ("uncertain" as const) : ("rejected" as const),
              }),
              Effect.ensuring(steerFirst ? releaseQuestions : Effect.void),
            );
        }),
      releaseQuestions: (agentId, threadId, turnId) => this.#attention.releaseForUserMessage(agentId, threadId, turnId),
      interrupt: (agentId, turnId, threadId) => this.interrupt(agentId, turnId, threadId).pipe(toChannelOperationError),

      // Every channel state change ends in `publish`, so this is the complete trigger surface for
      // reconciling a channel routine run. It does not depend on `turn-completed`, which never
      // reaches the agent event forwarder for a channel thread.
      // A change of messages alone moves no task, so it skips both: a streamed reply writes one on
      // each flush of each member.
      changed: (channelId, revision, messagesOnly) => {
        if (!messagesOnly) {
          this.#channelRoutines.reconcile(channelId);
          this.#routineTimer.arm();
        }
        this.#emit({ type: "channels-changed", channelId, revision });
      },
      memoriesChanged: (channelId) => this.#emit({ type: "channel-memories-changed", channelId }),
      ...(options.channelPersonAgentLevel ? { personAgentLevel: options.channelPersonAgentLevel } : {}),
      ...(options.channelRemotePerson ? { remotePerson: options.channelRemotePerson } : {}),
      routines: {
        list: (channelId) => this.#channelRoutines.list(channelId),
        create: (input) => this.#channelRoutines.create(input),
        update: (input) => this.#channelRoutines.update(input),
        delete: (input) => this.#channelRoutines.delete(input),
        timezone: options.timezone ?? localTimezone,
      },
      // A held agent starts nothing, so its queue has no event of its own while the reservation
      // moves. Without this its panel keeps naming the channel task that has already ended.
      queueHoldChanged: () => {
        for (const agent of this.#store.list())
          if (this.#mailbox.queuedDeliveryIds(agent.id).length) this.#mailboxSync.emitQueue(agent.id);
      },
      error: (error) => this.#emitError("channel_coordination_failed", error),
      routingFailed: ({ channelId, taskId, lead, error }) =>
        routingLogger.warn("channel_coordination_failed", {
          channelId,
          taskId,
          ...(lead ? { provider: lead.provider, model: lead.model, effort: lead.reasoningEffort } : {}),
          // Redacted as the error event is: a provider text can quote a header or a key that only
          // the MCP gateway knows. The logger redacts again and limits the length.
          cause: failureMessages(error).map((message) => this.#mcp.redact(message)),
        }),
    });
    this.#channelRoutines = new ChannelRoutineScheduler({
      channels: this.channels,
      hooks: {
        changed: (channelId) => {
          this.#emit({ type: "channel-routines-changed", channelId });
          this.#routineTimer.arm();
        },
        emitError: (code, error) => this.#emitError(code, error),
        excludedChannels: () => new Set(),
        usageLimited: (channelId) => {
          const lead = this.channels.store.get(channelId).leadAgentId;
          return lead !== null && !this.#usageLimits.mayDrain(lead);
        },
      },
    });
    this.routineRecords = new RoutineRecords({
      database: store.database,
      agentRoutines: this.#routines,
      channelRoutines: this.#channelRoutines,
      agentExists: (agentId) => this.listAgents().some((agent) => agent.id === agentId),
      channelExists: (channelId) => this.channels.store.exists(channelId),
      channelRoutinesChanged: (channelId) => this.#emit({ type: "channel-routines-changed", channelId }),
      routinesHeld: () => this.#routineTimer.held,
    });
    this.messaging = new MessagingThreads(store.database, mailbox, {
      schedule: (agentId) => this.#drain.scheduleDrain(agentId),
      queueChanged: (agentId) => this.#mailboxSync.emitQueue(agentId),
      // A conversation in the messaging lane waits for that lane only. The others wait in the own chat's lane.
      // A turn that the provider started itself has no delivery, but the lane still waits for it.
      busy: (agentId, linkId) =>
        this.#mailbox.inMessagingLane(agentId, linkId)
          ? this.#mailbox.laneActive(agentId, MESSAGING_LANE) ||
            this.#mailbox.laneQueuedIds(agentId, MESSAGING_LANE).length > 0 ||
            this.#drain.messagingTurnActive(agentId)
          : Boolean(this.#conversation.workingSnapshot(agentId)?.activeTurnId || this.#mailbox.nextQueued(agentId)),
      interrupt: (agentId, turnId, threadId) => this.interrupt(agentId, turnId, threadId).pipe(toMessagingThreadFailed),
      forgetThread: (threadId) => this.#forgetExecutionThread(threadId).pipe(toMessagingThreadFailed),
      ownChat: (threadId) => this.#store.ownsThread(threadId),
      contextSession: (agentId, threadId) => {
        const agent = this.#store.get(agentId);
        if (!agent || !this.#reportsCompactions(agentId)) return null;
        return this.#store.database.activeProviderSession(threadId, agent.provider)?.externalSessionId ?? null;
      },
      progressUpdates: (agentId) =>
        (options.responseStyle?.() ?? DEFAULT_RESPONSE_STYLE) === "natural"
          ? (this.#store.get(agentId)?.provider ?? null)
          : null,
    });
    this.#memoryHold = new MemoryHold({
      memory: hostMemory,
      chosenTurnLimit: () => hostTurnLimits?.turnLimit() ?? null,
      hooks: {
        scheduleAll: () => this.#drain.scheduleDrains(this.#store.list().map((agent) => agent.id)),
        retryWaiting: () => this.#drain.retrySlotWaiters(),
        releaseIdleThreads: () =>
          Effect.sync(() => this.#codexIdleSessions.releaseIdle()).pipe(
            Effect.andThen(this.#providers.releaseIdleThreads()),
          ),
        releaseQuietBackgroundThreads: () => this.#providers.releaseQuietBackgroundThreads(),
        emitError: (code, error, agentId) => this.#emitError(code, error, agentId),
      },
    });
    this.#usageLimits = new UsageLimitGate({
      store,
      ...(options.usageLimitsPath ? { storage: new UsageLimitFile(options.usageLimitsPath) } : {}),
      hooks: {
        emit: (event) => this.#emit(event),
        emitRuntimeSnapshot: () => this.#emitRuntimeSnapshot(),
        scheduleDrain: (agentId) => this.#drain.scheduleDrain(agentId),
        readUsage: (provider, model, accountId) =>
          this.#providers.usage({ provider, model, ...(accountId ? { accountId } : {}) }).pipe(toUsageReadFailed),
        // The refused turn's drain must not wait for the queues, so the owned scope settles them. An
        // agent set to switch without asking keeps its queue for the backup model; an idle one moves now,
        // and the refused one at the end of its turn. Work that a limit stopped after it started keeps
        // its queue for a backup in the order of an agent set to ask too.
        held: (agentIds) =>
          Effect.sync(() => {
            for (const agentId of agentIds) this.#drain.scheduleDrain(agentId);
          }).pipe(
            Effect.andThen(
              this.#settleHeldQueues(
                agentIds.filter(
                  (agentId) =>
                    !this.#usageLimitBackup(agentId, this.#queuedContinuation(agentId)) && !this.#poolBackup(agentId),
                ),
              ),
            ),
            Effect.catch((failure) => Effect.sync(() => this.#emitError("usage_limit_hold_failed", failure.cause))),
            Effect.forkIn(this.#scope, { startImmediately: true }),
            Effect.asVoid,
          ),
        // A channel task that went back to its queue is assigned again only by a pump. An agent that
        // left this model for a backup goes back to it, and an agent held on another model can move to it.
        released: (limit) =>
          this.channels.wake().pipe(
            Effect.catch((failure) => Effect.sync(() => this.#emitError("usage_limit_release_failed", failure.cause))),
            Effect.andThen(
              Effect.forEach(
                this.#store
                  .list()
                  .filter((agent) => agent.usageLimitReturn && sameUsageLimit(agent.usageLimitReturn, limit)),
                (agent) => Effect.sync(() => this.#drain.scheduleDrain(agent.id)),
                { discard: true },
              ),
            ),
            Effect.andThen(Effect.sync(() => this.#retryHeldMoves())),
            // A thread with its own model waits for a limit on that model, which no agent's model names.
            Effect.andThen(
              Effect.sync(() =>
                this.#drain.scheduleDrains(
                  this.#store
                    .list()
                    .filter((agent) => this.#mailbox.queuedTaskIds(agent.id).length > 0)
                    .map((agent) => agent.id),
                ),
              ),
            ),
            Effect.forkIn(this.#scope, { startImmediately: true }),
            Effect.asVoid,
          ),
      },
    });
    this.#drain = new DrainScheduler({
      channels: this.channels,
      messaging: this.messaging,
      store,
      mailbox,
      mailboxSync: this.#mailboxSync,
      conversation: this.#conversation,
      providers: this.#providers,
      duplication: this.#duplication,
      profileSave: this.#profileSave,
      compaction: this.#compaction,
      memoryRecall: this.#memories.recall,
      routines: this.#routines,
      threads: this.#threads,
      memory: this.#memoryHold,
      usageLimits: this.#usageLimits,
      planContinuation: this.#planContinuation,
      tasks: this.#tasks,
      hooks: {
        emitError: (code, error, agentId) => this.#emitError(code, error, agentId),
        redactMcp: (text) => this.#mcp.redact(text),
        requestStarts: (context) => this.#coding.requestStarts(context),
        codingBlock: (agentId, taskId, session) => this.#coding.turnBlock(agentId, taskId, session),
        mayRunAgentTask: ({ delivery, agentTaskRequest, agentTaskResult, taskRequesterIds }) => {
          if (delivery.sender.kind !== "agent") return false;
          if (agentTaskResult) {
            const origin = delivery.replyToMessageId && this.#mailbox.getDelivery(delivery.replyToMessageId);
            return (
              !!origin &&
              (origin.delivery.status !== "interrupted" || interruptedByRestart(origin.delivery)) &&
              origin.delivery.status !== "cancelled" &&
              this.#tasks.canReceiveResult(delivery.recipientAgentId, delivery.sender.agentId, taskRequesterIds ?? [])
            );
          }
          return (
            agentTaskRequest !== undefined &&
            this.#tasks.canLaunch(delivery.sender.agentId, delivery.recipientAgentId, agentTaskRequest.requesterIds)
          );
        },
        backgroundLaunchStopping: (threadId) => this.#turn.backgroundLaunchStopping(threadId),
        interruptStoppedLaunch: (delivery, threadId, turnId) =>
          this.#interruptStoppedLaunch(delivery, threadId, turnId),
        postAgentTaskResult: (delivery, text) => this.#postAgentTaskResult(delivery, text),
        tagReferences: (agentId, threadId) => this.#tagReferences(agentId, threadId),
        isStopping: () => this.#stopping,
        turnsHeldForRestart: () => this.#turnsHeldForRestart(),
        runnerAway: (agent) => {
          const placement = sessionPlacementOf(agent);
          return (
            placement !== null && this.#sessionRunners?.awaits?.(placement.runOn, providerForAgent(agent)) === true
          );
        },
        isDeleting: (agentId) => this.#removal.deleting().has(agentId),
        servesModel: (model, provider) => this.#endpoints.serves(model, provider),
        requeueChannelDelivery: (deliveryId, continueWork) => this.#requeueChannelDelivery(deliveryId, continueWork),
        mayContinueOnBackup: (agentId) => this.#mayContinueStoppedWork(agentId),
        mayFailOver: (agentId) => this.#mayFailOver(agentId),
        turnEnded: (turnId) => this.#turn.hasEnded(turnId),
        turnRestarting: (turnId) => this.#turn.forgetEnded(turnId),
        deliveriesStarting: (deliveryIds, start) => this.#turn.deliveriesStarting(deliveryIds, start),
        startRequestedNewChat: (agentId, queuedRuns) => this.#startRequestedNewChat(agentId, queuedRuns),
        mainPlacement: (agentId) => {
          const agent = this.#store.list().find((item) => item.id === agentId);
          const head = this.#mailbox.nextQueued(agentId, null);
          if (
            !agent ||
            !head ||
            !this.#sessionRunners?.hasSharedWorkspace?.(agentId) ||
            (agent.threadId && this.#attention.hasAttentionForThread(agentId, agent.threadId)) ||
            !chatUsesAuto(this.#store.database, agentId)
          )
            return null;
          const placement = this.#autoPlacementFor(agent, {
            memberId: this.#runnerMember(agentId, head.senderMember),
            ...this.#mailbox.queuedWork(agentId, null),
            needsWorkspace: true,
          });
          return placement.state === "unavailable" ? null : placement;
        },
        placeMain: (agentId, runOn) =>
          Effect.gen({ self: this }, function* () {
            const current = sessionRunOn(this.#store.database, agentId, null);
            if (current === runOn) return true;
            const threadId = this.#store.get(agentId)?.threadId;
            // Leave a process that still owns work on its current machine.
            if (threadId && (yield* this.#threads.threadRunsBackgroundWork(threadId))) return true;
            if (!chatUsesAuto(this.#store.database, agentId)) return false;
            const move = yield* Effect.result(this.updateSessionPlacement({ agentId, taskId: null, runOn }, true));
            // A failed transfer leaves the old session intact. Never spin on a failed move.
            if (Result.isFailure(move)) logger.warn("Auto kept the chat on its current machine.", { agentId });
            return true;
          }),
        autoPlacement: (agentId, taskId) => this.#waitingAutoPlacement(agentId, taskId),
        commitAutoPlacement: (agentId, taskId, runOn) => {
          const { threadId } = this.#tasks.require(agentId, taskId);
          setThreadRunOn(this.#store.database, threadId, runOn, true);
          this.#tasks.changed(agentId);
        },
        runnerStartRoom: (runOn) => this.#sessionRunners?.startRoom?.(runOn) ?? Number.POSITIVE_INFINITY,
        reserveHostTurn: (runOn) => this.#sessionRunners?.reserveTurn?.(runOn) ?? (() => {}),
        turnRefusedAsFull: (runOn) => this.#sessionRunners?.turnRefusedAsFull?.(runOn),
        dropRequestedNewChat: (agentId) => {
          if (this.#requestedNewChats.delete(agentId))
            logger.info(`Agent ${agentId} dropped its new chat request: a turn in its chat started first.`);
        },
        ...(options.brainStartContext ? { brainStartContext: options.brainStartContext } : {}),
        followPendingRuntime: (agentId) => this.#startPendingRuntime(agentId),
        pendingRuntimeTaskIds: (agentId) => this.#tasks.pendingRuntimeTaskIds(agentId),
        followPendingTaskRuntime: (agentId, taskId) => this.#startPendingTaskRuntime(agentId, taskId),
        followThreadUsageLimit: (agentId, taskId) => this.#followThreadUsageLimit(agentId, taskId),
        followUsageLimit: (agentId) => {
          if (this.#startPendingRuntime(agentId)) return true;
          if (!this.#usageLimitMove(agentId)) return false;
          Effect.runFork(
            this.#followUsageLimit(agentId).pipe(
              // The `held` hook kept the queue for this move, so a move that failed settles it.
              Effect.tap((moved) =>
                moved || this.#usageLimits.mayDrain(agentId)
                  ? Effect.void
                  : this.#settleHeldQueues([agentId]).pipe(
                      Effect.catch((failure) =>
                        Effect.sync(() => this.#emitError("usage_limit_hold_failed", failure.cause, agentId)),
                      ),
                    ),
              ),
              // A channel task waits in its channel, and only a pump assigns it to the new model.
              Effect.tap((moved) =>
                moved
                  ? this.channels
                      .wake()
                      .pipe(
                        Effect.catch((failure) =>
                          Effect.sync(() => this.#emitError("channel_coordination_failed", failure.cause, agentId)),
                        ),
                      )
                  : Effect.void,
              ),
              Effect.andThen((moved) => Effect.sync(() => this.#drain.scheduleDrain(agentId, moved))),
              Effect.forkIn(this.#scope, { startImmediately: true }),
            ),
          );
          return true;
        },
      },
    });
    this.#sessionSettings = new SessionSettings({
      store,
      providers: this.#providers,
      threads: this.#threads,
      drain: this.#drain,
      busy: (agentId) => this.#runsTurn(agentId),
      exclusive: (run) => this.#endpoints.runExclusive(run),
      changed: (agentId) => this.#emit({ type: "agent-session-settings-changed", agentId }),
    });
    this.#liveVoice = new LiveVoice({
      agent: (agentId) => {
        const agent = this.#store.get(agentId);
        if (!agent) throw new Error(sourceText("error.agent.selectedGone"));
        return agent;
      },
      thread: (agentId, taskId, memberId) => {
        if (this.#voiceDraft(agentId, taskId, memberId)) return;
        this.#tasks.require(agentId, taskId);
        if (this.#tasks.isRoutineThread(taskId)) throw new Error(sourceText("error.backend.threadNotFound"));
      },
      relay: (agent) => this.#liveVoiceRelay(agent),
      send: (agentId, taskId, text, sender, memberId) =>
        this.#sendVoiceMessage(agentId, taskId, text, sender, memberId),
      reply: (agentId, deliveryId) => this.#liveVoiceReply(agentId, deliveryId),
      // The rule of the drain for the agent's own chat: a task or a channel turn runs beside it. A side
      // thread has its own hold.
      busy: (agentId, taskId) =>
        (taskId === null ? this.#drain.ownChatHold(agentId) : this.#drain.taskHold(agentId, taskId)) !== null,
      answer: (agentId, taskId, threadId, turnId) =>
        (taskId === null ? this.#store.get(agentId)?.threadId : this.#tasks.threadId(taskId)) === threadId
          ? this.#turnAnswer(agentId, taskId, turnId)
          : null,
      summarize: (agentId, prompt) => this.#liveVoiceSummary(agentId, prompt),
      emit: (event, memberId) => this.emit("liveVoice", event, memberId),
      redact: (text) => this.#mcp.redact(text),
    });
    this.#browser.onControlChanged((state) => {
      this.#emit({ type: "browser-control-changed", state });
    });
    this.#queue = new QueueControls({
      store,
      mailbox,
      mailboxSync: this.#mailboxSync,
      conversation: this.#conversation,
      providers: this.#providers,
      endpoints: this.#endpoints,
      drain: this.#drain,
      routines: this.#routines,
      hooks: {
        channelAssignment: (deliveryId) => this.channels.store.assignmentForDelivery(deliveryId),
        taskThreadId: (deliveryId) => {
          // A steer must not reach the agent's own chat for a message of a deleted task.
          if (this.#tasks.deliveryTaskGone(deliveryId)) throw new Error(sourceText("error.backend.threadNotFound"));
          return this.#tasks.threadForDelivery(deliveryId);
        },
        tagReferences: (agentId, threadId) => this.#tagReferences(agentId, threadId),
        requestStarts: (context) => this.#coding.requestStarts(context),
        codingBlock: (agentId, taskId, session) => this.#coding.turnBlock(agentId, taskId, session),
      },
    });
    this.#turn = new TurnLifecycle({
      store,
      mailbox,
      mailboxSync: this.#mailboxSync,
      conversation: this.#conversation,
      providers: this.#providers,
      memories: this.#memories,
      instructions: this.#instructionChanges,
      attention: this.#attention,
      browser,
      compaction: this.#compaction,
      images: this.#images,
      deltas: this.#deltas,
      usageLimits: this.#usageLimits,
      planContinuation: this.#planContinuation,
      hooks: {
        emitFailure: (failure) => this.emit("failure", failure),
        emit: (event) => this.#emit(event),
        taskReasoningChanged: (threadId, turnId, reasoning) =>
          this.#tasks.reasoningChanged(threadId, turnId, reasoning),
        emitError: (code, error, agentId, context, link) => this.#emitError(code, error, agentId, context, link),
        emitRuntimeSnapshot: () => this.#emitRuntimeSnapshot(),
        scheduleDrain: (agentId) => this.#drain.scheduleDrain(agentId),
        holdFinishingLane: (agentId, laneId) => this.#drain.holdFinishingLane(agentId, laneId),
        steerAgentMessage: (recipientAgentId, deliveryId) =>
          this.#steerAgentMessage(recipientAgentId, deliveryId, false).pipe(Effect.asVoid),
        dropRefusedSession: (agentId, externalThreadId) =>
          this.#threads.dropRefusedProviderSession(agentId, externalThreadId),
        listAgents: () => this.listAgents(),
        redactMcp: (text) => this.#mcp.redact(text),
        emitToolUsage: (usage) => this.emit("toolUsage", usage),
        turnModel: (agentId, turnId) => this.#drain.modelForTurn(agentId, turnId),
        mayFailOver: (agentId) => this.#mayFailOver(agentId),
        poolHasOtherAccount: (agentId) => this.#poolHasOtherAccount(agentId),
        mayContinueOnBackup: (agentId) => this.#mayContinueStoppedWork(agentId),
        requeueChannelDelivery: (deliveryId, continueWork) => this.#requeueChannelDelivery(deliveryId, continueWork),
        quietRoutineDelivery: (deliveryId) => this.#routines.quietRunForDelivery(deliveryId),
        closeRoutineSession: (externalThreadId, archive) => this.#threads.closeRoutineThread(externalThreadId, archive),
        conversationTurnEnded: (agentId, sideThreadId, counts, memoryCommitted) =>
          this.#memoryReview.turnEnded(agentId, sideThreadId, counts, memoryCommitted),
        turnStopped: (agentId, taskId, turnId) =>
          this.#stoppedTurn(agentId, taskId) === turnId || (taskId === null && this.#requestedNewChats.has(agentId)),
        endsDelegation: (agentId, taskId, deliveries) => this.#tasks.endsDelegation(agentId, taskId, deliveries),
        endsQuietly: (deliveries, turn, editedCode) => this.#coding.endsQuietly(deliveries, turn, editedCode),
        requestToAnswer: (taskId, turnId, deliveries) => this.#tasks.requestToAnswer(taskId, turnId, deliveries),
        isInternalThread: (threadId) => this.#tasks.isInternalThread(threadId),
        hasOpenWait: (agentId, deliveryIds) =>
          this.#waits.list(agentId).waits.some((wait) => deliveryIds.includes(wait.requestMessageId)),
        routineAnswered: (agentId, deliveryId, answer) => {
          const agent = this.#store.get(agentId);
          const run = this.#routines.runForDelivery(deliveryId);
          if (!agent || !run) return Effect.void;
          // Only a run in the routine's own thread tells that thread's session. A run in the chat does not,
          // also when an earlier run made the thread or the user changed the place during the run.
          const thread = this.#tasks.threadOfRoutine(agentId, run.routineId);
          const routineThread = thread && thread.taskId === this.#mailbox.taskIdForDelivery(deliveryId) ? thread : null;
          return this.#threads
            .addRoutineDigest(agent, run.routineName, answer, routineThread?.threadId)
            .pipe(
              Effect.catch((failure) =>
                Effect.sync(() => this.#emitError("routine_digest_failed", failure.cause, agentId)),
              ),
            );
        },
        attachAnswerFiles: (agentId, snapshot, answer, paths) =>
          this.#attachments
            .attachAnswerFiles(agentId, snapshot, answer, paths)
            .pipe(
              Effect.catch((failure) =>
                Effect.sync(() => this.#emitError("answer_attachments_failed", failure.cause, agentId)),
              ),
            ),
        taskForThread: (threadId) => this.#tasks.taskForThread(threadId),
        inMessagingLane: (agentId, threadId) => this.messaging.inMessagingLane(agentId, threadId),
        isRoutineThread: (threadId) => this.#tasks.isRoutineThreadId(threadId),
        taskOpen: (taskId) => this.#tasks.threadId(taskId) !== null,
        taskFailed: (taskId, message) => this.#tasks.failed(taskId, this.#mcp.redact(message)),
        postAgentTaskResult: (delivery, text, laterTurnId) => this.#postAgentTaskResult(delivery, text, laterTurnId),
        interruptStoppedLaunch: (delivery, threadId, turnId) =>
          this.#interruptStoppedLaunch(delivery, threadId, turnId),
      },
    });
    this.#workerReports = new WorkerReports({
      database: store.database,
      mailbox,
      tasks: this.#tasks,
      worksInBackground: (agentId, threadId) => this.#turn.threadHasTrackedBackgroundWork(agentId, threadId),
      send: (request, turnId, text, later) => this.#turn.sendWorkerResult(request, turnId, text, later),
    });
    this.#removal = new AgentRemoval({
      store,
      mailbox,
      conversation: this.#conversation,
      browser,
      channels: this.channels,
      messaging: this.messaging,
      routines: this.#routines,
      duplication: this.#duplication,
      drain: this.#drain,
      threads: this.#threads,
      turn: this.#turn,
      hostedSites: this.#hostedSites,
      compaction: this.#compaction,
      apiKeys: options.agentApiKeys ?? null,
      deleteWithRevokedApproval: options.deleteWithRevokedApproval ?? ((_agentId, remove) => remove()),
      logger: createPokebotsLogger("agent-removal"),
      hooks: {
        emit: (event) => this.#emit(event),
        listAgents: () => this.listAgents(),
        deleteTasks: (agentId) =>
          Effect.gen({ self: this }, function* () {
            // A deleted agent takes no message, so its questions that wait for one expire.
            this.#attention.expireDetached(agentId, null);
            this.#attention.cancelOwnerApprovals(agentId);
            const threadIds = yield* lifecycleStep("list agent tasks", () => this.#tasks.threadIdsForAgent(agentId));
            for (const threadId of threadIds) yield* this.#forgetExecutionThread(threadId);
            yield* lifecycleStep("delete agent tasks", () => this.#tasks.deleteForAgent(agentId));
          }).pipe(Effect.mapError((failure) => new AgentRemovalFailed({ cause: failure.cause }))),
        parentAgentDeleted: (agentId) => this.#tasks.parentAgentDeleted(agentId),
        cancelMemoryReview: (agentId) => this.#memoryReview.cancel(agentId),
        stopAgentProcess: (agentId) =>
          Effect.gen({ self: this }, function* () {
            yield* this.#providers
              .stopAgentProcess(agentId)
              .pipe(Effect.mapError((failure) => new AgentRemovalFailed({ cause: failure.cause })));
            if (process.platform !== "win32") return false;
            const providers = yield* Effect.try({
              try: () => this.#sharedProcessesToRelease(agentId),
              catch: (cause) => new AgentRemovalFailed({ cause }),
            });
            return providers.includes("opencode") ? yield* this.#providers.releaseSharedProcess("opencode") : false;
          }),
        releaseFolderHolders: (agentId) =>
          Effect.gen({ self: this }, function* () {
            if (process.platform !== "win32") return false;
            const providers = yield* Effect.try({
              try: () => this.#sharedProcessesToRelease(agentId),
              catch: (cause) => new AgentRemovalFailed({ cause }),
            });
            let kept = false;
            // `stopAgentProcess` already released OpenCode. The delete archives each Codex thread, and the
            // archive ends the processes of that thread (#6266), while a release of Codex would end the
            // background terminals of the other agents.
            for (const provider of providers)
              if (
                provider !== "opencode" &&
                provider !== "codex" &&
                (yield* this.#providers.releaseSharedProcess(provider))
              )
                kept = true;
            return kept;
          }),
        currentClient: (provider) => this.#providers.currentClient(provider),
        usageLimitHolds: (agentId) => !this.#usageLimits.mayDrain(agentId),
        // Both moves run under this lock and check the deletion there.
        settleModelMoves: () => this.#endpoints.runExclusive(() => Effect.void),
      },
    });
    this.#handoff = new RunnerHandoff({
      runner: credentials.providerRunner,
      database: store.database,
      mailbox,
      conversation: this.#conversation,
      attention: this.#attention,
      turn: this.#turn,
      clients: (provider) => this.#providers.runnerClients(provider),
      working: () => this.#eventsInWork > 0 || this.#drain.pendingTasks().length > 0,
      adopted: (thread, client) => {
        if (client.provider === "codex") this.#codexIdleSessions.busy(thread.externalThreadId, client);
      },
      abandoned: (turnIds, client) => {
        if (!client) {
          this.#boot.continueDeliveriesOf(({ turnId }) => turnId !== null && turnIds.has(turnId));
          return;
        }
        Effect.runFork(
          this.#turn
            .interruptTurnsOf(client, { keepRecoverable: true })
            .pipe(Effect.forkIn(this.#scope, { startImmediately: true })),
        );
      },
    });
    this.#tools = new PokebotsToolRouter({
      answerAgain: (request) => this.#handoff.answerAgain(request),
      capturedSteps: (session) => this.#threads.capturedWorkSteps(session).pipe(toToolOperationFailed),
      store,
      mailbox,
      mailboxSync: this.#mailboxSync,
      conversation: this.#conversation,
      attention: this.#attention,
      browser,
      browserUploads: this.#browserUploads,
      attachments: this.#attachments,
      channels: this.channels,
      messaging: this.messaging,
      hostedSites: this.#hostedSites,
      routines: this.#routines,
      memories: this.#memories,
      waits: this.#waits,
      coding: this.#coding,
      tasks: this.#tasks,
      messagePins: this.#messagePins,
      drain: this.#drain,
      tables: this.#tables,
      sidebarLayout: this.#sidebarLayout,
      libraryFolders: this.#libraryFolders,
      ...(this.#localSkillTools === undefined ? {} : { localSkillTools: this.#localSkillTools }),
      ...(this.#routineFlowTools === undefined ? {} : { routineFlowTools: this.#routineFlowTools }),
      ...(this.#workflowTools === undefined ? {} : { workflowTools: this.#workflowTools }),
      ...(options.approvalAutomation === undefined ? {} : { approvalAutomation: options.approvalAutomation }),
      ...(options.visualPreview === undefined ? {} : { visualPreview: options.visualPreview }),
      ...(options.setCommitCoAuthor === undefined ? {} : { setCommitCoAuthor: options.setCommitCoAuthor }),
      ...(options.screenCapture === undefined ? {} : { screenCapture: options.screenCapture }),
      ...(options.videoReader === undefined ? {} : { videoReader: options.videoReader }),
      ...(options.fitImage === undefined ? {} : { fitImage: options.fitImage }),
      // The saved rows that the agent gets, and the GitHub connection, whose bearer the gateway gets
      // from the main process (#12035). A remote computer entry belongs to one agent.
      // Pokebots gives local Computer Use tools another way.
      // `mcpFallbackRunsServer` leaves out a stdio server of a Workspace only agent.
      mcpServers: mcpServersFromGateway(
        this.#mcp,
        options.prepareMcpTest,
        (agentId) => {
          // An agent that is not found gets only the http rows, as a Workspace only agent does.
          const agent = this.#store.get(agentId);
          const computerUse = agent !== null && agent !== undefined && agentComputerUseEnabled(agent);
          const saved = new Set(this.#mcp.list().map((config) => config.id));
          return this.enabledMcpServers(agentId).filter(
            (config) =>
              (config.id === GITHUB_CONNECTOR_MCP_SERVER_ID ||
                (saved.has(config.id)
                  ? !isReservedMcpServerName(config.name)
                  : computerUse && remoteComputerMcpServerAgentId(config.id) === agentId)) &&
              mcpFallbackRunsServer(config, agent ?? { access: "workspace" }),
          );
        },
        (mcpServerId, agentId) => this.#mcpAgentAccess?.(mcpServerId, agentId) ?? true,
      ),
      ...(options.marketplaceAppServer === undefined ? {} : { marketplaceAppServer: options.marketplaceAppServer }),
      githubConnected: () => Boolean(githubConnector?.mcpServer()),
      agentComputer,
      agentComputerCredential: options.agentComputerCredential,
      agentDevices: options.agentDevices,
      ...(options.agentComputerOwnerId ? { agentComputerOwnerId: options.agentComputerOwnerId } : {}),
      feedbackFacts: options.feedbackFacts ?? null,
      feedback: options.feedback ?? null,
      feedbackWithdrawal: this.#feedbackWithdrawal,
      serverClaims: options.serverClaims ?? null,
      ...(options.browserProfiles === undefined ? {} : { browserProfiles: options.browserProfiles }),
      ...(options.crm === undefined ? {} : { crm: options.crm }),
      ...(options.crmAgentVisibleToMembers === undefined
        ? {}
        : { crmAgentVisibleToMembers: options.crmAgentVisibleToMembers }),
      ...(options.personCanAdminister === undefined ? {} : { personCanAdminister: options.personCanAdminister }),
      apiKeys: options.agentApiKeys ?? null,
      vaultItems: options.vaultItems ?? null,
      codexSubagentParent: (childThreadId) => this.#turn.codexSubagentParent(childThreadId),
      hooks: {
        listAgents: () => this.listAgents(),
        listModels: () => this.listModels(),
        agentModels: (choice) => this.#agentModels(choice),
        providerAccounts: (provider) => this.getStatus().providers?.find((row) => row.id === provider)?.accounts,
        providerStatuses: () => this.getStatus().providers ?? [],
        customEndpoints: () =>
          credentials.customProviders().map((endpoint) => {
            const provider = endpoint.harness ?? DEFAULT_CUSTOM_PROVIDER_HARNESS;
            return {
              id: endpoint.id,
              name: endpoint.name,
              provider,
              loading: this.#endpoints.waits(provider, endpoint.id),
            };
          }),
        preferredProvider: () => this.preferredProvider(),
        createAgent: (input, configure) =>
          this.createAgent(
            input,
            configure
              ? (agent) =>
                  configure(agent).pipe(
                    Effect.mapError(
                      (failure) =>
                        new AgentLifecycleFailed({ operation: "configure tool agent", cause: failure.cause }),
                    ),
                  )
              : undefined,
            undefined,
            undefined,
            false,
            // agentSetup: another agent wrote the first message, so its turn can end with no answer.
            true,
          ).pipe(toToolOperationFailed),
        updateAgent: (input, initiatingAgentId) =>
          this.updateAgent(input, initiatingAgentId).pipe(toToolOperationFailed),
        setAvatar: (agentId, image) => this.setAvatar(agentId, image).pipe(toToolOperationFailed),
        ensureAgentDeletable: (agentId) => this.ensureAgentDeletable(agentId).pipe(toToolOperationFailed),
        // The same steps as the app's Delete agent and the Team API: the agent, then its sidebar and Library
        // places. After the agent is gone, a failed place cleanup is only logged, so the tool does not say that
        // the agent stays. The next start removes the places of agents that the host no longer has.
        deleteAgent: (agentId) =>
          this.deleteAgent(agentId).pipe(
            toToolOperationFailed,
            Effect.andThen(() =>
              Effect.all([
                this.#sidebarLayout?.removeAgent(agentId) ?? Effect.void,
                this.#libraryFolders?.removeAgent(agentId) ?? Effect.void,
              ]).pipe(
                Effect.catch((failure) =>
                  Effect.sync(() =>
                    logger.warn("Could not remove the places of a deleted agent.", { agentId, error: failure.cause }),
                  ),
                ),
              ),
            ),
            Effect.asVoid,
          ),
        enabledMcpServers: (agentId) => this.enabledMcpServers(agentId),
        emitError: (code, error, agentId) => this.#emitError(code, error, agentId),
        redactMcp: (text) => this.#mcp.redact(text),
        redactMcpForAgent: (text) => this.#mcp.redactForAgent(text),
        runsTurn: (agentId) => this.#runsTurn(agentId),
        interrupt: (agentId, turnId, mayStop) =>
          this.#interruptTurn(agentId, turnId, undefined, mayStop).pipe(toToolOperationFailed),
        stopLaunchedTask: (agentId, threadId, deliveryId) =>
          this.#stopLaunchedTask(agentId, threadId, deliveryId).pipe(toToolOperationFailed),
        turnActivity: (agentId, turnId) => ({
          startedAt: turnId ? this.#turn.turnStartedAt(turnId) : null,
          lastEventAt: this.#turn.lastEventAt(agentId),
        }),
        requestNoUpdate: (agentId, threadId, turnId, channelRun) =>
          this.#turn.requestNoUpdate(agentId, threadId, turnId, channelRun),
        reportRoutineFailure: (agentId, turnId, reason, channelRun) =>
          this.#turn.reportRoutineFailure(agentId, turnId, reason, channelRun),
        requestNewChat: (agentId) => {
          this.#requestedNewChats.add(agentId);
        },
        steerAgentMessage: (recipientAgentId, deliveryId) =>
          this.#steerAgentMessage(recipientAgentId, deliveryId, true),
        searchWeb: (agentId, query) => this.#searchWeb(agentId, query),
        providerVersion: (provider) => this.getStatus().providers?.find((row) => row.id === provider)?.version ?? null,
      },
    });
  }

  /** See `ProviderRuntime.createSessionRunnerClient`. */
  createSessionRunnerClient(provider: AgentProvider): AgentClient {
    return this.#providers.createSessionRunnerClient(provider);
  }

  /** See `ProviderRuntime.sessionRunnerProviders`. */
  sessionRunnerProviders(): AgentProvider[] {
    return this.#providers.sessionRunnerProviders();
  }

  getStatus(): AgentStatus {
    return this.#providers.status();
  }

  getProviderAccountKind(provider: AgentProvider): { type: string; planType: string | null } | null {
    return this.#providers.accountKind(provider);
  }

  getAnalytics(input: AgentAnalyticsInput) {
    if (!this.listAgents().some((agent) => agent.id === input.agentId))
      throw new Error(sourceText("error.team.agentNotFound"));
    return this.#store.database.usage.read(input);
  }

  getHostAnalytics(input: HostAnalyticsInput) {
    if (
      input.agentId &&
      input.agentId !== WORKFLOWS_USAGE_ID &&
      !this.listAgents().some((agent) => agent.id === input.agentId)
    )
      throw new Error(sourceText("error.team.agentNotFound"));
    return this.#store.database.usage.readHost(input);
  }

  /** The provider-reported token counts of one turn by provider and model, for host analytics. */
  getTurnUsage(agentId: string, turnId: string, since: string) {
    return this.#store.database.usage.readTurn(agentId, turnId, since);
  }

  /** Where the time of a finished turn went, for host analytics. Once per turn. */
  takeTurnTiming(turnId: string) {
    return this.#turn.takeTurnTiming(turnId);
  }

  readonly getUsage = Effect.fn("AgentService.getUsage")(function* (this: AgentService, agentId?: string) {
    const agent = yield* lifecycleStep("find usage agent", () => {
      if (!agentId) return null;
      const found = this.listAgents().find((candidate) => candidate.id === agentId);
      if (!found) throw new Error(sourceText("error.team.agentNotFound"));
      return found;
    });
    return yield* this.#providers
      .usage(
        agent
          ? {
              provider: agent.provider,
              model: agent.model,
              ...(agent.providerAccountId ? { accountId: agent.providerAccountId } : {}),
            }
          : undefined,
      )
      .pipe(Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "get usage", cause: failure.cause })));
  }).bind(this);

  /** The readings of the provider accounts after the first. The provider's own sign-ins are not read. */
  getProviderAccountUsage() {
    return this.#providers.accountUsage();
  }

  listAgents(): AgentSummary[] {
    const threadTimes = this.#tasks?.latestUpdatedAtByAgent();
    return this.#duplication.visibleAgents(this.#store.list()).map((agent) => {
      const threadUpdatedAt = threadTimes?.get(agent.id);
      if (!threadUpdatedAt) return agent;
      if (agent.updatedAt) {
        const agentMs = Date.parse(agent.updatedAt);
        const threadMs = Date.parse(threadUpdatedAt);
        if (!Number.isNaN(agentMs) && (Number.isNaN(threadMs) || threadMs <= agentMs)) return agent;
      }
      return { ...agent, updatedAt: threadUpdatedAt };
    });
  }

  /** The folder that every local agent can change, beside its own workspace. */
  get sharedRoot(): string {
    return this.#store.sharedRoot;
  }

  /**
   * After the account defaults changed from `previous`: each agent that follows a changed one loads
   * its sessions again before its next turn, so its instructions say what it may do now, as after a
   * change of its own setting. The listeners of `agents-changed`, such as the automation server, read
   * the new defaults.
   */
  agentDefaultsChanged(previous: AgentDefaults): void {
    const defaults = this.#store.agentDefaults();
    for (const agent of this.#store.list()) {
      if (standingProfileChanged(agent, agent, defaults, previous)) this.#conversation.unloadAgentThreads(agent.id);
    }
    this.#emit({ type: "agents-changed", agents: this.listAgents() });
  }

  /**
   * The server personality changed. Each agent's next turn opens its session again, with the
   * instructions of the new style. A running turn keeps its instructions.
   */
  responseStyleChanged(): void {
    for (const agent of this.#store.list()) this.#conversation.unloadAgentThreads(agent.id);
  }

  /**
   * Skill learning moved into or out of Automatic, which adds or removes the skill revision line.
   * Each agent's next turn opens its session again with the new instructions.
   */
  skillRevisionChanged(): void {
    for (const agent of this.#store.list()) this.#conversation.unloadAgentThreads(agent.id);
  }

  /**
   * The other agents in the agent's sidebar section, in sidebar order, for its instructions. Null when
   * the agent has no section of the user's, or is in the Integrations section: the orchestrators there
   * serve unrelated integrations and choose teammates by fit.
   */
  sectionTeammates(agentId: string): SectionTeammates | null {
    const layout = this.#sidebarLayout?.getSnapshot();
    const section = layout?.sections.find((entry) => entry.id === layout.agentAssignments[agentId]);
    if (!layout || !section || section.name === sourceText("status.messaging.integrationsSection")) return null;
    const rank = (id: string) => {
      const index = layout.agentOrder.indexOf(id);
      return index === -1 ? Number.MAX_SAFE_INTEGER : index;
    };
    const members = this.listAgents()
      // A hidden agent works as each other agent does, so it stays a teammate.
      .filter((agent) => agent.id !== agentId && layout.agentAssignments[agent.id] === section.id)
      .sort((a, b) => rank(a.id) - rank(b.id))
      .slice(0, MAX_SECTION_TEAMMATES)
      .map((agent) => ({ id: agent.id, name: agent.name, title: agent.title }));
    return members.length > 0 ? { name: section.name, members } : null;
  }

  /**
   * Every id the sidebar layout may place: agents and channels alike, because the user files and
   * orders both in the same sections. An id missing from this set is pruned as gone the next time
   * the layout is reconciled, which would silently drop where the user put a channel.
   *
   * Channels come first. The layout store appends the ids that `agentOrder` does not hold yet in this
   * order, and the sidebar shows those channels above those agents. In another order, the first drop
   * after a chat was filed with "Move to" lands in a different place than the sidebar showed (#3229).
   */
  sidebarChatIds(): Set<string> {
    const ids = new Set(this.channels.store.ids());
    for (const agent of this.listAgents()) ids.add(agent.id);
    return ids;
  }

  /**
   * The chats that are not done and that nothing runs for now: an open wait (`await_event`), a last turn
   * that ended with open steps in its plan, work that another agent or thread still does for the chat, or a
   * coding request that is not merged yet. Clients show them in Working with `backgroundWork`.
   */
  #waitingChats(agentIds: ReadonlySet<string>): Array<{ agentId: string; taskId: string | null; since: number }> {
    const plansSince = new Date(Date.now() - UNFINISHED_PLAN_WAIT_MS).toISOString();
    return [
      ...this.#waits.waitingChats().filter(({ agentId }) => agentIds.has(agentId)),
      ...this.#tasks.chatsWithOpenWork().filter(({ agentId }) => agentIds.has(agentId)),
      ...this.#tasks.unfinishedPlans(agentIds, plansSince),
      ...this.#coding.heldChats().filter(({ agentId }) => agentIds.has(agentId)),
    ];
  }

  #codingChanged(): void {
    if (this.#initialized && !this.#stopping) this.#emitRuntimeSnapshot();
  }

  /**
   * The last turn of finished coding work ended with no notification, so its end goes out once more, and
   * only to the listeners that tell the person: the turn itself is over.
   */
  #codingCompleted(taskId: string | null, turn: AgentTurnCompletedEvent): void {
    if (!this.#initialized || this.#stopping || this.#tasks.isInternalThread(turn.threadId)) return;
    this.emit("event", taskId === null ? turn : { type: "thread-turn-completed", taskId, routine: false, turn });
  }

  /** Sends the snapshot when a turn left or closed the open plan of a side thread, or a chat got or ended internal work. */
  #planWaitsChanged(agentId: string): void {
    if (!this.#initialized || this.#stopping) return;
    const plansSince = new Date(Date.now() - UNFINISHED_PLAN_WAIT_MS).toISOString();
    const plans = this.#tasks.unfinishedPlans(new Set([agentId]), plansSince);
    const key = plans.map(({ taskId, since }) => `${taskId}@${since}`).join(",");
    // The chat can belong to another agent than the worker that changed.
    const delegating = this.#tasks
      .chatsWithOpenWork()
      .map((chat) => `${chat.agentId}/${chat.taskId ?? ""}@${chat.since}`)
      .join(",");
    if ((this.#planWaits.get(agentId) ?? "") === key && this.#delegating === delegating) return;
    // The last internal work of a worker can end with no more turn of that worker.
    if (this.#delegating !== delegating) this.#workerReports.checkSoon();
    this.#delegating = delegating;
    if (key) this.#planWaits.set(agentId, key);
    else this.#planWaits.delete(agentId);
    this.#emitRuntimeSnapshot();
  }

  getRuntimeSnapshot(): AgentRuntimeSnapshot {
    const agents = this.listAgents();
    return buildRuntimeSnapshot({
      contextStates: this.#compaction.snapshot(),
      threadContextStates: this.#compaction.threadSnapshot(this.#tasks.openExecutionThreads()),
      agents,
      waitingChats: this.#waitingChats(new Set(agents.map(({ id }) => id))),
      conversation: this.#conversation,
      database: this.#store.database,
      mailbox: this.#mailbox,
      turn: this.#turn,
      attention: this.#attention,
      usageLimits: this.#usageLimits,
      waitsForLimit: (agentId) => this.#waitsForLimit(agentId),
    });
  }

  agentIdForRequest(requestId: string | number): string | undefined {
    return this.#attention.agentIdForRequest(requestId);
  }

  threadIdForRequest(requestId: string | number): string | undefined {
    return this.#attention.threadIdForRequest(requestId);
  }

  pendingApproval(requestId: string | number): AgentApproval | undefined {
    return this.#attention.pendingApproval(requestId);
  }

  getLocalAttention(agentId: string) {
    return this.#attention.localAttention(agentId);
  }

  respondToLocalAttention(agentId: string, input: LocalAttentionResponse): Effect.Effect<void, AgentLifecycleFailed> {
    return this.#attention
      .respondToLocalAttention(agentId, input)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "respondToLocalAttention", cause: failure.cause }),
        ),
      );
  }

  /**
   * Why this instance must not restart right now, or empty when nothing holds it. Read-only:
   * every source below is also what the drain loop and the shutdown path consult, so the answer
   * agrees with what stopping would interrupt. Scheduled future routine runs do not count; they
   * resume from durable rows after a restart.
   */
  /** The next scheduled routine run of any agent or channel, or null when none is scheduled. */
  nextRoutineDueAt(): string | null {
    return this.#routineTimer.nextDueAt();
  }

  /**
   * The agents that run a turn now, in any thread (their chat, a channel, a routine or a task), and
   * the agents with a delivery whose turn has not started. A quit stops this work, so `Cmd + Q` asks
   * for a hold or a second press only while this is not empty.
   */
  workingAgents({ background = false } = {}): AgentSummary[] {
    const working = new Set<string>(
      background
        ? this.#turn
            .liveSessions()
            .filter((session) => session.background)
            .map((session) => session.agentId)
        : [],
    );
    for (const [agentId, snapshot] of this.#conversation.activeSnapshots()) {
      if (snapshot.activeTurnId) working.add(agentId);
    }
    return this.listAgents().filter((agent) => working.has(agent.id) || this.#mailbox.hasUnfinishedDelivery(agent.id));
  }

  /** Whether the agent runs a turn now, in any thread, or has a delivery whose turn has not started. */
  isAgentWorking(agentId: string): boolean {
    return this.#conversation.anyWorkingSnapshot(agentId) !== undefined || this.#mailbox.hasUnfinishedDelivery(agentId);
  }

  /**
   * With `besidesRunnerTurns`, the Codex turns that `pokebots-runner` keeps over a restart into an
   * update do not count, nor the messages that they answer. All other work counts.
   */
  hasActiveWork({ besidesRunnerTurns = false } = {}): string[] {
    const reasons: string[] = [];
    const inRunner = besidesRunnerTurns ? this.#handoff.kept() : null;
    const kept: ReadonlySet<string> = inRunner?.turns ?? new Set();
    for (const [, snapshot] of this.#conversation.activeSnapshots()) {
      // Side threads can run independently of the main chat and its delivery queue.
      if (snapshot.activeTurnId && !kept.has(snapshot.activeTurnId)) {
        reasons.push("agent-turn");
        break;
      }
    }
    const limitHeld = (agentId: string) => this.#queueHeldByLimit(agentId);
    if (
      queuedWorkHoldsRestart(
        this.listAgents().map((agent) => agent.id),
        { hasUnfinishedDelivery: (agentId) => this.#mailbox.hasUnfinishedDelivery(agentId, kept), limitHeld },
      )
    ) {
      reasons.push("queued-delivery");
    }
    // A scheduled drain with nothing behind it is a no-op microtask, not work: only an
    // in-flight drain carrying an unfinished delivery or a live turn holds the restart.
    for (const agent of this.listAgents()) {
      if (!this.#drain.taskFor(agent.id)) continue;
      const working = this.#conversation.anyWorkingSnapshot(agent.id)?.activeTurnId;
      if (this.#mailbox.hasUnfinishedDelivery(agent.id, kept) || (working && !kept.has(working))) {
        reasons.push("drain-task");
        break;
      }
    }
    if (this.#routines.hasActiveRuns(limitHeld) || this.#channelRoutines.hasActiveRuns()) reasons.push("routine-run");
    if (this.channels.hasActiveWork()) reasons.push("channel-work");
    if (this.#providers.activeProcessCount() > 0) reasons.push("provider-process");
    if (
      this.#turn
        .liveSessions()
        .some(
          (session) =>
            session.background && session.turnId === null && !inRunner?.threads.has(session.providerThreadId),
        )
    )
      reasons.push("background-work");
    // A detached job of an open wait, which no provider session shows.
    else if (this.#waitCheckins.hasLiveJob()) reasons.push("background-work");
    return reasons;
  }

  /** Whether a live voice call runs. */
  hasLiveVoice(): boolean {
    return this.#liveVoice.active;
  }

  /**
   * What a restart into an update stops in each chat: the turn, its deliveries, and the subagents and
   * commands that run. Synchronous, because the restart follows. Ids and titles only, no prompt or output.
   */
  restartSnapshot(only?: AgentClient): RestartThread[] {
    const threads = new Map<string, RestartThread>();
    const agents = new Map(this.#store.list().map((agent) => [agent.id, agent]));
    const thread = (agentId: string, threadId: string): RestartThread | null => {
      const agent = agents.get(agentId);
      if (!agent) return null;
      const key = restartThreadKey({ agentId, threadId });
      const found = threads.get(key);
      if (found) return found;
      const provider = agentForThread(this.#store.database, agent, threadId).provider;
      const added: RestartThread = {
        agentId,
        threadId,
        provider,
        sessionId: this.#store.database.activeProviderSession(threadId, provider)?.externalSessionId ?? null,
        turnId: null,
        deliveryIds: [],
        work: [],
      };
      threads.set(key, added);
      return added;
    };
    const stopped = (agentId: string, threadId: string, turnIds: readonly string[]) => {
      const taskId = this.#tasks.taskForThread(threadId);
      const turnId = taskId === null ? this.#stoppedTurns.get(agentId) : this.#tasks.stoppedTurn(taskId);
      return (
        (turnId !== undefined && turnId !== null && turnIds.includes(turnId)) ||
        turnIds.some((id) => this.#userStoppedTurns.has(id)) ||
        this.#turn.backgroundLaunchStopping(threadId)
      );
    };
    for (const { delivery } of this.#mailbox.unresolvedDeliveries()) {
      if (only && (!delivery.turnId || this.#turn.deliveryClient(delivery.id, delivery.turnId) !== only)) continue;
      const threadId = this.#deliveryThreadId(delivery.id) ?? agents.get(delivery.recipientAgentId)?.threadId;
      const entry = threadId ? thread(delivery.recipientAgentId, threadId) : null;
      if (!entry) continue;
      entry.deliveryIds.push(delivery.id);
      entry.turnId = delivery.turnId;
      if (delivery.turnId && stopped(entry.agentId, entry.threadId, [delivery.turnId])) entry.stopped = true;
    }
    for (const session of this.#turn.liveSessions()) {
      if (only && this.#conversation.openClientFor(session.providerThreadId) !== only) continue;
      const entry = thread(
        session.agentId,
        this.#conversation.publicThreadId(session.agentId, session.providerThreadId),
      );
      if (!entry) continue;
      entry.sessionId = session.providerThreadId;
      entry.turnId = session.turnId ?? entry.turnId;
      if (session.background) entry.background = true;
      if (stopped(entry.agentId, entry.threadId, session.turnIds)) entry.stopped = true;
      const messages = this.#conversation.ensureSnapshot(session.agentId, session.providerThreadId).messages;
      const cards = messages.flatMap((message) =>
        (message.subagents ?? [])
          .filter((subagent) => subagent.status === "running")
          .map((subagent) => ({ subagent, turnId: message.turnId ?? null })),
      );
      const client = this.#conversation.openClientFor(session.providerThreadId);
      const reported: CheckpointWork[] = (client?.runningBackgroundWork?.(session.providerThreadId) ?? []).map(
        (item) => ({
          ...item,
          turnId: cards.find((card) => card.subagent.id === item.toolUseId)?.turnId ?? null,
        }),
      );
      // A card that the provider does not name is all that a provider without that report has.
      const unreported: CheckpointWork[] = cards
        .filter(({ subagent }) => !reported.some((item) => item.toolUseId === subagent.id))
        .map(({ subagent, turnId }) => ({
          kind: "subagent",
          taskId: subagent.id,
          toolUseId: subagent.id,
          title: subagent.title,
          turnId,
          // The id of a Codex subagent's card is its thread id.
          ...(entry.provider === "codex" ? {} : { unnamed: true as const }),
        }));
      for (const item of [...reported, ...unreported])
        if (!entry.work.some((known) => known.taskId === item.taskId))
          entry.work.push({ ...item, title: redactText(this.#mcp.redact(item.title)).slice(0, 300) });
    }
    return [...threads.values()];
  }

  /**
   * The user starts to save the agent's instruction file: a turn that runs now does not show the
   * save as the agent's change. Call the result when the save ends.
   */
  instructionsSaving(agentId: string, text: string): (written: boolean) => void {
    return this.#instructionChanges.saving(agentId, text);
  }

  listMemories(agentId: string): AgentMemory[] {
    return this.#memories.list(agentId);
  }

  getMemorySelection(agentId: string): AgentMemorySelectionState {
    return this.#memories.selectionState(agentId);
  }

  setMemoryInclusion(input: SetAgentMemoryInclusionInput): AgentMemorySelectionState {
    return this.#memories.setInclusions(input);
  }

  initializeMemorySelection(agentId: string): void {
    this.#memories.initializeSelection(agentId);
  }

  /** How many memories one agent can hold now. */
  memoryLimit(): number {
    return this.#memories.limit();
  }

  /**
   * The turn limits of this host changed. A higher limit can start a waiting turn now; a lower one
   * stops no running turn, and the next turn waits.
   */
  turnLimitsChanged(): void {
    const agentIds = this.#store.list().map((agent) => agent.id);
    for (const agentId of agentIds) this.#tasks.changed(agentId);
    this.#drain.scheduleDrains(agentIds);
    this.#drain.retrySlotWaiters();
  }

  /** The developer instructions state the limit, so a new limit reloads every agent's threads. */
  memoryLimitChanged(): void {
    for (const agent of this.listAgents()) this.#conversation.unloadAgentThreads(agent.id);
  }

  createMemory(input: CreateAgentMemoryInput): AgentMemory {
    return this.#memories.create(input);
  }

  updateMemory(input: UpdateAgentMemoryInput): AgentMemory {
    return this.#memories.update(input);
  }

  deleteMemory(input: DeleteAgentMemoryInput): void {
    this.#memories.delete(input);
  }

  clearMemories(agentId: string): void {
    this.#memories.clear(agentId);
  }

  listTables(): Effect.Effect<SharedTable[], AgentLifecycleFailed> {
    return (
      this.#tables
        ?.listShared()
        .pipe(Effect.mapError((cause) => new AgentLifecycleFailed({ operation: "list tables", cause }))) ??
      Effect.succeed([])
    );
  }

  readonly deleteTable = Effect.fn("AgentService.deleteTable")(function* (
    this: AgentService,
    input: DeleteSharedTableInput,
  ) {
    if (!this.#tables)
      return yield* new AgentLifecycleFailed({
        operation: "delete table",
        cause: new Error(sourceText("error.backend.sharedDataUnavailable")),
      });
    yield* this.#tables
      .removeAsUser(input.name)
      .pipe(Effect.mapError((cause) => new AgentLifecycleFailed({ operation: "delete table", cause })));
  }).bind(this);

  /** Plans the routine timer again, after an outside source changed its next due time. */
  armRoutines(): void {
    this.#routineTimer.arm();
  }

  /** Holds routine firing while the system sleeps. See RoutineTimer.suspend. */
  suspendRoutines(): void {
    this.#routineTimer.suspend();
  }

  resumeRoutines(): void {
    this.#routineTimer.resume();
  }

  /** Holds routine firing while a restart of the app waits for the agents. See RoutineTimer.hold. */
  holdRoutines(): void {
    this.#routineTimer.hold();
  }

  releaseRoutines(): void {
    this.#routineTimer.release();
  }

  listRoutines(agentId: string): Routine[] {
    return this.#routines.list(agentId);
  }

  createRoutine(input: CreateRoutineInput, options: RoutineMutationOptions = {}): Routine {
    return this.#routines.create(input, options);
  }

  updateRoutine(input: UpdateRoutineInput, options: RoutineMutationOptions = {}): Routine {
    return this.#routines.update(input, options);
  }

  deleteRoutine(
    input: DeleteRoutineInput,
    options: RoutineMutationOptions = {},
  ): Effect.Effect<void, AgentLifecycleFailed> {
    return this.#routines
      .delete(input, options)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "deleteRoutine", cause: failure.cause })),
      );
  }

  testRoutine(input: TestRoutineInput): Effect.Effect<RoutineRun, AgentLifecycleFailed> {
    return this.#routines
      .test(input)
      .pipe(Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "testRoutine", cause: failure.cause })));
  }

  /** The user's Stop for one routine run that has not ended; see `RoutineScheduler.stopRun`. */
  stopRoutineRun(input: {
    agentId: string;
    routineId: string;
    runId: string;
  }): Effect.Effect<void, AgentLifecycleFailed> {
    return this.#routines
      .stopRun(input)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "stopRoutineRun", cause: failure.cause })),
      );
  }

  /** Hands a routine run's work on to the next agent of its flow; answers the delivery id. */
  enqueueRoutineHandoff(input: {
    run: Pick<RoutineRun, "id" | "routineId" | "routineName" | "scheduledFor">;
    agentId: string;
    text: string;
    /** Stored files that the message carries, such as the pictures of a workflow's image steps. */
    sourcePaths?: readonly string[];
    idempotencyKey: string;
  }): Effect.Effect<string, AgentLifecycleFailed> {
    return this.#routines
      .enqueueHandoff(input)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "enqueueRoutineHandoff", cause: failure.cause }),
        ),
      );
  }

  /** A run that a local script starts through the automation server. Only for agents that allow it. */
  readonly runRoutineFromAutomation = Effect.fn("AgentService.runRoutineFromAutomation")(function* (
    this: AgentService,
    input: ScriptRunInput,
  ) {
    yield* lifecycleStep("validate automation run", () => {
      this.#requireAutomationAllowed(input.agentId);
      if (input.payload.length > INPUT_LIMITS.automationPayload) {
        throw new Error(sourceText("error.agent.automationPayloadTooLong", { limit: INPUT_LIMITS.automationPayload }));
      }
    });
    return yield* this.#routines
      .runWithPayload({ ...input, source: "script" })
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "run routine from automation", cause: failure.cause }),
        ),
      );
  }).bind(this);

  /** The command the user copies to run a routine from a local script. */
  automationRunCommand(input: TestRoutineInput): string {
    this.#requireAutomationAllowed(input.agentId);
    if (!this.#routines.list(input.agentId).some((routine) => routine.id === input.routineId)) {
      throw new Error(sourceText("error.backend.routineGone"));
    }
    return automationRunCommand({
      root: this.#store.automationRoot,
      agentId: input.agentId,
      routineId: input.routineId,
      payload: "",
      platform: process.platform,
    });
  }

  #requireAutomationAllowed(agentId: string): void {
    const agent = this.listAgents().find((candidate) => candidate.id === agentId);
    if (!agent || !agentAutomationAllowed(agent, this.#store.agentDefaults()))
      throw new Error(sourceText("error.agent.automationOff"));
  }

  /** Writes the finished runs of an imported routine. Returns the new run ids in order. */
  importRoutineRuns(agentId: string, routineId: string, runs: readonly ImportedRoutineRun[]): string[] {
    return this.#routines.importRuns(agentId, routineId, runs);
  }

  /** Writes the finished runs of an imported channel routine. Returns the new run ids in order. */
  importChannelRoutineRuns(channelId: string, routineId: string, runs: readonly ImportedRoutineRun[]): string[] {
    return this.#channelRoutines.importRuns(channelId, routineId, runs);
  }

  /** `withSkipped` adds the skipped-run records, which only the local history shows. */
  listRoutineRuns(input: ListRoutineRunsInput, withSkipped = false): RoutineRun[] {
    return this.#routines.listRuns(input, withSkipped);
  }

  listChannelMemories(channelId: string): ChannelMemory[] {
    return this.channels.listMemories(channelId);
  }

  createChannelMemory(input: CreateChannelMemoryInput): ChannelMemory {
    return this.channels.createMemory(input);
  }

  updateChannelMemory(input: UpdateChannelMemoryInput): ChannelMemory {
    return this.channels.updateMemory(input);
  }

  deleteChannelMemory(input: DeleteChannelMemoryInput): void {
    this.channels.deleteMemory(input);
  }

  clearChannelMemories(channelId: string): void {
    this.channels.clearMemories(channelId);
  }

  listChannelRoutines(channelId: string): ChannelRoutine[] {
    return this.#channelRoutines.list(channelId);
  }

  createChannelRoutine(input: CreateChannelRoutineInput): ChannelRoutine {
    return this.#channelRoutines.create(input);
  }

  updateChannelRoutine(input: UpdateChannelRoutineInput): ChannelRoutine {
    return this.#channelRoutines.update(input);
  }

  deleteChannelRoutine(input: DeleteChannelRoutineInput): void {
    this.#channelRoutines.delete(input);
  }

  testChannelRoutine(input: TestChannelRoutineInput): Effect.Effect<ChannelRoutineRun, AgentLifecycleFailed> {
    return this.#channelRoutines
      .test(input)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "testChannelRoutine", cause: failure.cause }),
        ),
      );
  }

  listChannelRoutineRuns(input: ListChannelRoutineRunsInput, withSkipped = false): ChannelRoutineRun[] {
    return this.#channelRoutines.listRuns(input, withSkipped);
  }

  /**
   * The MCP servers this machine holds.
   *
   * Configurations only: Pokebots holds no connection of its own to report. A connection is made
   * when the user asks for a test, and when an agent starts - and the second is the provider's own.
   */
  listMcpServers(): McpServerConfig[] {
    return this.#mcp.list();
  }

  saveMcpServer(input: SaveMcpServerInput): Effect.Effect<McpServerConfig[], AgentLifecycleFailed> {
    return this.#mcp
      .save(input)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "saveMcpServer", cause: failure.cause })),
      );
  }

  removeMcpServer(input: RemoveMcpServerInput): Effect.Effect<McpServerConfig[], AgentLifecycleFailed> {
    return this.#mcp
      .remove(input)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "removeMcpServer", cause: failure.cause })),
      );
  }

  setMcpServerEnabled(input: SetMcpServerEnabledInput): Effect.Effect<McpServerConfig[], AgentLifecycleFailed> {
    return this.#mcp
      .setEnabled(input)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "setMcpServerEnabled", cause: failure.cause }),
        ),
      );
  }

  /**
   * Marks every agent's provider session for refresh, spent before its next turn.
   *
   * The mark is what a managed tool runtime becoming ready spends: a session that dropped its
   * `npx` servers before Bun finished downloading is replaced once they can start. Mid-turn
   * sessions keep the mark until the turn ends, and the public threads and their histories stay.
   */
  refreshAllAgentRuntimes(
    reason?: RuntimeRefreshReason | ((agentId: string) => RuntimeRefreshReason),
  ): Effect.Effect<void, AgentLifecycleFailed> {
    return this.#threads.refreshAllAgentRuntimes(reason);
  }

  /** The tools of an `unavailable` refresh are back. */
  restoreUnavailableRuntimes(): Effect.Effect<void, AgentLifecycleFailed> {
    return this.#threads.restoreUnavailableRuntimes();
  }

  testMcpServer(
    input: TestMcpServerInput,
    options: TestMcpServerOptions = {},
  ): Effect.Effect<McpTestResult, AgentLifecycleFailed> {
    return this.#mcp
      .test(input, options)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "testMcpServer", cause: failure.cause })),
      );
  }

  signInMcpServer(
    input: TestMcpServerInput,
    open?: McpSignInOpener,
    deepLinkRedirectUrl?: string,
  ): Effect.Effect<McpTestResult, AgentLifecycleFailed> {
    return this.#mcp
      .signIn(input, open, deepLinkRedirectUrl)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "signInMcpServer", cause: failure.cause })),
      );
  }

  cancelMcpSignIn(input: CancelMcpSignInInput): void {
    this.#mcp.cancelSignIn(input.url);
  }

  mcpSignInLink(input: CancelMcpSignInInput): string | null {
    return this.#mcp.signInLink(input.url);
  }

  signOutMcpServer(input: SignOutMcpServerInput): Effect.Effect<McpSignInState[], AgentLifecycleFailed> {
    return this.#mcp
      .signOut(input)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "signOutMcpServer", cause: failure.cause })),
      );
  }

  listMcpSignIns(): McpSignInState[] {
    return this.#mcp.signIns();
  }

  mcpSignInApp(input: McpSignInAppInput): McpSignInAppState {
    return this.#mcp.signInApp(input);
  }

  saveMcpSignInApp(input: SaveMcpSignInAppInput): Effect.Effect<McpSignInAppState, AgentLifecycleFailed> {
    return this.#mcp
      .saveSignInApp(input)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "saveMcpSignInApp", cause: failure.cause })),
      );
  }

  removeMcpSignInApp(input: McpSignInAppInput): Effect.Effect<McpSignInAppState, AgentLifecycleFailed> {
    return this.#mcp
      .removeSignInApp(input)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "removeMcpSignInApp", cause: failure.cause }),
        ),
      );
  }

  /**
   * The enabled MCP servers. With an agent, only the servers that the agent gets. An audience gets the
   * Computer Use entry of that conversation.
   */
  enabledMcpServers(agentId?: string | null, audience?: McpServerAudience): McpServerConfig[] {
    return this.#mcpServersFor(this.#mcp.enabled(audience), agentId);
  }

  /**
   * Only a saved row has an access entry. A server that Pokebots adds itself, such as Computer Use, goes
   * to each agent: nothing in Settings can open it again if an entry closed it.
   */
  #mcpServersFor(configs: readonly McpServerConfig[], agentId: string | null | undefined): McpServerConfig[] {
    const allows = this.#mcpAgentAccess;
    if (agentId === undefined || !allows) return [...configs];
    const saved = new Set(this.#mcp.list().map((server) => server.id));
    return configs.filter((config) => !saved.has(config.id) || allows(config.id, agentId));
  }

  /**
   * The Computer Use capability, as the main process alone can know it.
   *
   * Here rather than on the runtime directly, so the main process does not reach past this class
   * into the providers it owns.
   */
  setComputerUseCapability(state: CapabilityState): void {
    this.#providers.setComputerUseCapability(state);
  }

  /**
   * The driver appeared or went away, so every loaded provider session now lists the wrong tools.
   *
   * Same treatment as a saved or removed server: the agents are marked for a fresh provider session
   * and the public thread is untouched.
   */
  notifyComputerUseChanged(reason?: RuntimeRefreshReason): Effect.Effect<void, AgentLifecycleFailed> {
    return this.#mcp.changed(reason).pipe(
      Effect.asVoid,
      Effect.mapError(
        (failure) => new AgentLifecycleFailed({ operation: "refresh computer use", cause: failure.cause }),
      ),
    );
  }

  /**
   * When the oldest running agent turn started, or null while none runs. The Computer Use rim is up
   * only for an action made since then.
   */
  earliestRunningTurnStartedAt(): number | null {
    return this.#turn.earliestRunningTurnStartedAt();
  }

  /**
   * GitHub was connected, disconnected or expired. The same treatment as the Computer Use entry,
   * and the processes that read the `gh` and `git` variables only at spawn start again.
   */
  readonly notifyGitHubConnectorChanged = Effect.fn("AgentService.notifyGitHubConnectorChanged")(function* (
    this: AgentService,
    reason?: RuntimeRefreshReason,
  ) {
    yield* this.#mcp
      .changed(reason)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "refresh GitHub tools", cause: failure.cause }),
        ),
      );
    yield* this.#providers.reloadAgentEnvironment();
  }).bind(this);

  /**
   * A setting that lives outside the agent store changed, such as an agent's auto-approve grant.
   * Clients of this host read those settings again when the agent list changes. A grant given now
   * also answers the requests that already wait for it.
   */
  notifyAgentsChanged(): void {
    this.#attention.answerGrantedRequests();
    this.#emit({ type: "agents-changed", agents: this.listAgents() });
  }

  /** The installed skills of one agent changed, so every open skills list reads them again. */
  notifySkillsChanged(agentId: string): void {
    this.#emit({ type: "skills-changed", agentId });
  }

  /** A routine result destination or delivery of one agent changed, so every routine editor reads it again. */
  notifyRoutineResultsChanged(agentId: string): void {
    this.#emit({ type: "routines-changed", agentId });
  }

  /** The routine canvas of one agent changed, so every view showing it reads it again. */
  notifyRoutineFlowsChanged(agentId: string): void {
    this.#emit({ type: "routine-flows-changed", agentId });
  }

  /** The CRM changed, so each open CRM page reads it again. */
  notifyCrmChanged(): void {
    this.#emit({ type: "crm-changed" });
  }

  /**
   * A workflow changed, so every view showing it reads it again. `agentId` names the agent whose tool
   * call changed it; the Team API leaves it out.
   */
  notifyWorkflowsChanged(workflowId: string, agentId?: string): void {
    this.#emit({ type: "workflows-changed", workflowId, ...(agentId === undefined ? {} : { agentId }) });
  }

  /** The Vault of this computer changed. A joined admin's Server settings read it again (`vault-v1`). */
  notifyVaultChanged(): void {
    this.#emit({ type: "vault-changed" });
  }

  /**
   * The named browser profiles, or the profile of an agent, changed. The settings of this window and
   * of each joined client read them again (`browser-profiles-events-v1`).
   */
  notifyBrowserProfilesChanged(): void {
    this.#emit({ type: "browser-profiles-changed" });
  }

  /**
   * A Library folder, or the folder of a file, changed. The Library of this window and of each joined
   * client reads the folders again (`library-folders-events-v1`).
   */
  notifyLibraryFoldersChanged(): void {
    this.#emit({ type: "library-folders-changed" });
  }

  notifyWorkflowRunEnded(end: WorkflowRunEnd): void {
    this.emit("workflowRun", end);
  }

  listModels(): AgentModelOption[] {
    return this.#endpoints.available();
  }

  /**
   * The models one agent can run: the catalogue, and the models that only the agent's account after
   * the first serves (#5217).
   */
  /**
   * A guest answer of a shared room: one turn with no tools, files, memory or accounts. Another
   * signed-in provider writes it when the agent's own cannot run so (`guest-provider.ts`).
   */
  readonly #answerWithoutTools = Effect.fn("AgentService.answerWithoutTools")(function* (
    this: AgentService,
    agent: AgentSummary,
    prompt: string,
  ) {
    return yield* answerForGuest(agent, {
      models: this.#endpoints.available(),
      ready: (choice) => this.#usageLimitReady(choice),
      answer: (choice) => this.#guestTurn(agent, choice, prompt),
    });
  });

  readonly #guestTurn = Effect.fn("AgentService.guestTurn")(function* (
    this: AgentService,
    agent: AgentSummary,
    choice: AgentModelChoice,
    prompt: string,
  ) {
    yield* this.#providers.ensureProvider(choice.provider);
    const model = this.#agentModels(choice).find(
      (item) => item.provider === choice.provider && item.id === choice.model,
    );
    if (!model)
      return yield* new ProfileGenerationFailed({
        cause: new Error(sourceText("error.backend.channelLeadModelUnavailable")),
      });
    return yield* generateGuestAnswer({
      codex: choice.provider === "codex",
      codexHome: this.#providers.codexHome(choice.providerAccountId),
      model: choice.provider === agent.provider ? { ...model, defaultReasoningEffort: agent.reasoningEffort } : model,
      prompt,
      run: (codexHome, generate) => {
        const client = this.#providers.createProfileClient(choice.provider, choice.providerAccountId, codexHome);
        return this.#profileClients.run(client, (cancelled) => generate(client, cancelled));
      },
    });
  });

  /** The model of a web search for a guest answer, or null when Codex cannot run one now. */
  #guestSearchModel(): AgentModelOption | null {
    const model = this.#sideCodexModel();
    return model && this.#usageLimitReady({ provider: "codex", model: model.id }) ? model : null;
  }

  /** A web search for another person of a shared room: a turn with no tool but the search of Codex. */
  readonly #guestSearch = Effect.fn("AgentService.guestSearch")(function* (this: AgentService, query: string) {
    yield* this.#providers.ensureProvider("codex");
    const model = this.#guestSearchModel();
    const failed = () => new ProfileGenerationFailed({ cause: new Error(sourceText("error.agent.webSearchFailed")) });
    if (!model) return yield* failed();
    const answer = yield* generateGuestAnswer({
      codex: true,
      codexHome: this.#providers.codexHome(),
      model,
      prompt: query,
      mode: "webSearch",
      run: (codexHome, generate) => {
        const client = this.#providers.createProfileClient("codex", undefined, codexHome);
        return this.#profileClients.run(client, (cancelled) => generate(client, cancelled));
      },
    }).pipe(Effect.timeoutOrElse({ duration: GUEST_SEARCH_MS, orElse: () => Effect.fail(failed()) }));
    return answer === null ? yield* failed() : answer.slice(0, GUEST_SEARCH_CHARACTERS);
  });

  /** The invitations or the shared rooms of this server changed. Only the owner hears it. */
  sharedRoomsChanged(): void {
    this.#emit({ type: "shared-rooms-changed" });
  }

  #agentModels(agent: { provider: AgentProvider; providerAccountId?: string | undefined }): AgentModelOption[] {
    const models = this.#endpoints.available();
    const own = this.#providers
      .accountModels(agent.provider, agent.providerAccountId)
      .filter((option) => !models.some((model) => model.provider === option.provider && model.id === option.id));
    return own.length ? [...models, ...own] : models;
  }

  /**
   * Tells the renderer and each joined client to read the model list and the provider settings
   * again, after a change to the models that the picker shows or to the prompt cache time. They
   * reach the clients by pull, refreshed on a status event.
   */
  notifyProviderSettingsChanged(): void {
    this.#emit({ type: "status", status: this.getStatus() });
  }

  readonly generateProfile = Effect.fn("AgentService.generateProfile")(
    function* (this: AgentService, input: GenerateAgentProfileInput, sections: SidebarSection[]) {
      const agent = input.agentId ? this.listAgents().find((candidate) => candidate.id === input.agentId) : null;
      if (input.agentId && !agent)
        return yield* new ProfileGenerationFailed({ cause: new Error(sourceText("error.agent.gone")) });
      if (this.#stopping)
        return yield* new ProfileGenerationFailed({ cause: new Error(sourceText("error.backend.shuttingDown")) });
      if (this.#profileClients.busy())
        return yield* new ProfileGenerationFailed({
          cause: new Error(sourceText("error.agent.profileGenerationBusy")),
        });
      const provider = agent?.provider ?? this.#startingChoice()?.provider ?? this.#providers.preferredProvider();
      yield* this.#providers.ensureProvider(provider);
      const models = agent ? this.#agentModels(agent) : this.#endpoints.available();
      const model = agent
        ? models.find((candidate) => candidate.id === agent.model && candidate.provider === provider)
        : startingModel(provider, models, this.#preference());
      if (!model) return yield* new ProfileGenerationFailed({ cause: new Error(sourceText("error.provider.noModel")) });
      if (this.#stopping)
        return yield* new ProfileGenerationFailed({ cause: new Error(sourceText("error.backend.shuttingDown")) });
      if (this.#profileClients.busy())
        return yield* new ProfileGenerationFailed({
          cause: new Error(sourceText("error.agent.profileGenerationBusy")),
        });
      const client = this.#providers.createProfileClient(provider, agent?.providerAccountId);
      return yield* this.#profileClients.run(client, (cancelled) =>
        generateProfile(client, withBackgroundEffort(model), input, sections, cancelled),
      );
    },
    Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "generate profile", cause: failure.cause })),
  ).bind(this);

  /**
   * Answers a question about an agent's chat with the agent's own model. Nothing is kept: the
   * generation has no tools, no session and no thread, and the answer goes back to the caller only.
   */
  readonly askSideQuestion = Effect.fn("AgentService.askSideQuestion")(
    function* (this: AgentService, input: AskSideQuestionInput) {
      const failed = (message: string) => new ProfileGenerationFailed({ cause: new Error(message) });
      const agent = this.listAgents().find((candidate) => candidate.id === input.agentId);
      if (!agent) return yield* failed(sourceText("error.agent.gone"));
      if (this.#stopping) return yield* failed(sourceText("error.backend.shuttingDown"));
      if (this.#profileClients.busy()) return yield* failed(sourceText("error.agent.sideQuestionBusy"));
      yield* this.#providers.ensureProvider(agent.provider);
      const model = this.#agentModels(agent).find(
        (candidate) => candidate.provider === agent.provider && candidate.id === agent.model,
      );
      if (!model) return yield* failed(sourceText("error.provider.noModel"));
      if (this.#stopping) return yield* failed(sourceText("error.backend.shuttingDown"));
      if (this.#profileClients.busy()) return yield* failed(sourceText("error.agent.sideQuestionBusy"));
      const messages =
        this.#conversation.loadedSnapshot(agent.id)?.messages ??
        this.#store.database.readConversationPage(
          agent.id,
          agent.threadId,
          { type: "latest" },
          SIDE_QUESTION_CHAT_MESSAGES,
        ).messages;
      const client = this.#providers.createProfileClient(agent.provider, agent.providerAccountId);
      return yield* this.#profileClients
        .run(client, (cancelled) =>
          generateTextWithoutTools(
            client,
            { ...model, defaultReasoningEffort: agent.reasoningEffort },
            sideQuestionPrompt(agent, messages, input),
            cancelled,
          ),
        )
        .pipe(
          Effect.tapError((failure) =>
            Effect.sync(() =>
              logger.warn("Could not answer a side question.", { provider: agent.provider, error: failure.cause }),
            ),
          ),
          // The generation's own messages name a profile.
          Effect.mapError((failure) =>
            failed(
              failure instanceof GenerationUsageLimitError
                ? sourceText("error.provider.usageLimitReached")
                : sourceText("error.agent.sideQuestionFailed"),
            ),
          ),
        );
    },
    Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "ask side question", cause: failure.cause })),
  ).bind(this);

  /**
   * Save on a skill question of the `ask` mode in the agent's own chat. The memory review writes and
   * saves the skill in the background. `saved: false` tells the card to send the user's yes to the
   * agent instead.
   */
  readonly saveSkillSuggestion = Effect.fn("AgentService.saveSkillSuggestion")(function* (
    this: AgentService,
    input: SaveSkillSuggestionInput,
  ) {
    const agent = this.listAgents().find((candidate) => candidate.id === input.agentId);
    if (!agent || this.#stopping) return { saved: false };
    const saved = yield* this.#memoryReview.saveSuggestion(agent.id, null, input.messageId);
    return { saved };
  }).bind(this);

  /**
   * Answers one model step of a workflow. Like a side question, the generation has no tools, no
   * session and no thread. A missing provider or model falls back to the user's starting choice
   * (see `workflowProvider` for a built-in default that cannot run).
   */
  readonly generateWorkflowText = Effect.fn("AgentService.generateWorkflowText")(
    function* (
      this: AgentService,
      input: {
        provider: AgentProvider | null;
        model: string | null;
        effort: AgentReasoningEffort | null;
        prompt: string;
      },
    ) {
      const failed = (message: string) => new ProfileGenerationFailed({ cause: new Error(message) });
      if (this.#stopping) return yield* failed(sourceText("error.backend.shuttingDown"));
      if (this.#profileClients.busy()) return yield* failed(sourceText("error.workflow.modelBusy"));
      const starting = this.#startingChoice()?.provider ?? this.#providers.preferredProvider();
      const provider =
        input.provider ??
        (input.model === null
          ? workflowProvider(
              starting,
              this.#preference(),
              this.getStatus().providers ?? [],
              this.#endpoints.available(),
            )
          : starting);
      yield* this.#providers.ensureProvider(provider);
      const models = this.#endpoints.available();
      const model =
        (input.model === null
          ? undefined
          : models.find((candidate) => candidate.provider === provider && candidate.id === input.model)) ??
        startingModel(provider, models, this.#preference());
      if (!model) return yield* failed(sourceText("error.provider.noModel"));
      if (this.#stopping) return yield* failed(sourceText("error.backend.shuttingDown"));
      if (this.#profileClients.busy()) return yield* failed(sourceText("error.workflow.modelBusy"));
      return yield* this.#warmGenerations
        .generate(
          provider,
          { ...model, defaultReasoningEffort: input.effort ?? model.defaultReasoningEffort },
          input.prompt,
          workflowUsageObserver(this.#store.database.usage, provider, model.id),
        )
        .pipe(
          Effect.tapError((failure) =>
            Effect.sync(() => logger.warn("Could not answer a workflow step.", { provider, error: failure.cause })),
          ),
          // The generation's own messages name a profile.
          Effect.mapError((failure) =>
            failed(
              failure instanceof GenerationUsageLimitError
                ? sourceText("error.provider.usageLimitReached")
                : workflowGenerationError(failure.cause, provider),
            ),
          ),
        );
    },
    Effect.mapError(
      (failure) => new AgentLifecycleFailed({ operation: "generate workflow text", cause: failure.cause }),
    ),
  ).bind(this);

  #mediaSignIn(provider: WorkflowCatalogProvider) {
    return this.#mcp.serviceSignIn(provider === "sunra" ? SUNRA_MCP_HOST : HIGGSFIELD_MCP_HOST);
  }

  /**
   * The live models of the signed-in media services; with `only`, of that one. It never fails; a
   * service that fails gives its fixed models.
   */
  readonly workflowMediaCatalog = Effect.fn("AgentService.workflowMediaCatalog")(function* (
    this: AgentService,
    only?: WorkflowCatalogProvider,
  ) {
    if (this.#stopping) return { models: [] } satisfies WorkflowMediaCatalog;
    return yield* this.#mediaCatalog.catalog(only);
  }).bind(this);

  /** What one file of a media service model costs with the choices of a step, or null with no quote. */
  readonly workflowMediaPrice = Effect.fn("AgentService.workflowMediaPrice")(function* (
    this: AgentService,
    request: WorkflowMediaPriceRequest,
  ) {
    if (this.#stopping) return { credits: null } satisfies WorkflowMediaPrice;
    return yield* this.#mediaCatalog.price(request);
  }).bind(this);

  /** The media services beyond the agent providers that a workflow step can use now. */
  workflowMediaProviders(): WorkflowMediaProviders {
    return {
      sunra: this.#mcp.serviceSignIn(SUNRA_MCP_HOST) !== null,
      higgsfield: this.#mcp.serviceSignIn(HIGGSFIELD_MCP_HOST) !== null,
    };
  }

  /**
   * The credits of the media services that a workflow step can spend now. A failed read has none.
   * With `only`, it reads that service alone and the other one is null.
   */
  readonly workflowMediaCredits = Effect.fn("AgentService.workflowMediaCredits")(function* (
    this: AgentService,
    only?: keyof WorkflowMediaCredits,
  ) {
    if (this.#stopping) return { sunra: null, higgsfield: null } satisfies WorkflowMediaCredits;
    const sunraSignIn = only === "higgsfield" ? null : this.#mcp.serviceSignIn(SUNRA_MCP_HOST);
    const higgsfieldSignIn = only === "sunra" ? null : this.#mcp.serviceSignIn(HIGGSFIELD_MCP_HOST);
    const orNull = <A>(read: Effect.Effect<A, { readonly message: string }>, service: string) =>
      read.pipe(
        Effect.catch((failure) =>
          Effect.sync(() => {
            logger.warn("Could not read the media credits.", { service, error: failure.message });
            return null;
          }),
        ),
      );
    const [sunra, higgsfield] = yield* Effect.all(
      [
        sunraSignIn ? orNull(readSunraCredits(sunraSignIn), "sunra") : Effect.succeed(null),
        higgsfieldSignIn ? orNull(readHiggsfieldCredits(higgsfieldSignIn), "higgsfield") : Effect.succeed(null),
      ],
      { concurrency: "unbounded" },
    );
    return { sunra, higgsfield } satisfies WorkflowMediaCredits;
  }).bind(this);

  /**
   * Makes the image or video of one workflow step with the media tool of `provider`, in a side turn
   * whose only tools make media. The file goes to Storage with no owner agent. Returns its attachment.
   */
  readonly generateWorkflowMedia = Effect.fn("AgentService.generateWorkflowMedia")(
    function* (
      this: AgentService,
      input: {
        kind: GeneratedMediaKind;
        provider: WorkflowMediaProvider;
        /** The id of the model at its provider. Sunra and Higgsfield read it; Codex and Grok use their default. */
        model: string;
        /** The canvas id of the model ("sunra-…", "higgsfield-…"), which finds its plan in the live list. */
        catalogId: string;
        /** The account of the provider that pays. Null is its own sign-in; Sunra and Higgsfield ignore it. */
        account: string | null;
        specs: WorkflowMediaSpecs;
        prompt: string;
        images: readonly { role: MediaImageRole; attachmentId: string }[];
        voice: string | null;
      },
    ) {
      const failed = (message: string) => new ProfileGenerationFailed({ cause: new Error(message) });
      if (input.provider === "sunra") {
        if (this.#stopping) return yield* failed(sourceText("error.backend.shuttingDown"));
        const plan = yield* this.#mediaCatalog.sunraPlan(input.catalogId, input.kind);
        return yield* generateSunraMedia(
          {
            signIn: () => this.#mcp.serviceSignIn(SUNRA_MCP_HOST),
            resolveAttachment: (attachmentId) => this.#mailbox.resolveAttachment(attachmentId),
            store: (file) => this.#mailbox.storeGeneratedAttachment(file),
          },
          {
            kind: input.kind,
            model: input.model,
            prompt: input.prompt,
            specs: input.specs,
            images: input.images,
            plan,
          },
        ).pipe(
          Effect.tapError((failure) =>
            Effect.sync(() => logger.warn("Could not make workflow media with Sunra.", { error: failure.message })),
          ),
          Effect.mapError((failure) => failed(failure.message)),
        );
      }
      if (input.provider === "higgsfield") {
        if (this.#stopping) return yield* failed(sourceText("error.backend.shuttingDown"));
        const plan = yield* this.#mediaCatalog.higgsfieldPlan(input.catalogId, input.model, input.kind);
        return yield* generateHiggsfieldMedia(
          {
            signIn: () => this.#mcp.serviceSignIn(HIGGSFIELD_MCP_HOST),
            resolveAttachment: (attachmentId) => this.#mailbox.resolveAttachment(attachmentId),
            store: (file) => this.#mailbox.storeGeneratedAttachment(file),
          },
          {
            kind: input.kind,
            model: input.model,
            prompt: input.prompt,
            specs: input.specs,
            images: input.images,
            plan,
          },
        ).pipe(
          Effect.tapError((failure) =>
            Effect.sync(() =>
              logger.warn("Could not make workflow media with Higgsfield.", { error: failure.message }),
            ),
          ),
          Effect.mapError((failure) => failed(failure.message)),
        );
      }
      const provider = input.provider;
      const images: { role: MediaImageRole; path: string }[] = [];
      for (const image of input.images) {
        const file = yield* this.#mailbox
          .resolveAttachment(image.attachmentId)
          .pipe(Effect.mapError(() => failed(sourceText("error.workflow.mediaInputMissing"))));
        if (!file) return yield* failed(sourceText("error.workflow.mediaInputMissing"));
        if (!file.mimeType.startsWith("image/")) return yield* failed(sourceText("error.workflow.mediaInputNotImage"));
        images.push({ role: image.role, path: file.path });
      }
      const prompt = [input.prompt, mediaInputText(provider, input.kind, images, input.voice)]
        .filter(Boolean)
        .join("\n\n");
      const paths = [...new Set(images.map((image) => image.path))];
      if (this.#stopping) return yield* failed(sourceText("error.backend.shuttingDown"));
      if (this.#profileClients.busy()) return yield* failed(sourceText("error.workflow.modelBusy"));
      yield* this.#providers.ensureProvider(provider);
      if (this.#stopping) return yield* failed(sourceText("error.backend.shuttingDown"));
      if (this.#profileClients.busy()) return yield* failed(sourceText("error.workflow.modelBusy"));
      const models = this.#endpoints.available().filter((model) => model.provider === provider);
      const model =
        models.find((candidate) => candidate.id === agentProviderDescriptor(provider).defaultModel) ??
        startingModel(provider, models, this.#preference());
      if (!model) return yield* failed(sourceText("error.provider.noModel"));
      const effort: AgentReasoningEffort = model.supportedReasoningEfforts.includes("low")
        ? "low"
        : model.defaultReasoningEffort;
      // A step on an account that the host no longer has fails: another account must never pay for it.
      const account = input.account;
      if (
        account &&
        !this.getStatus()
          .providers?.find((row) => row.id === provider)
          ?.accounts?.some((row) => row.id === account)
      )
        return yield* failed(sourceText("error.provider.accountNotFound", { provider: providerLabel(provider) }));
      const client = yield* Effect.try({
        try: () => this.#providers.createMediaClient(provider, account ?? undefined),
        catch: () => failed(sourceText("error.workflow.mediaFailed")),
      });
      const usage = workflowUsageObserver(this.#store.database.usage, provider, model.id);
      // A holder, not a `let`: the callback writes it, so TypeScript must not narrow it to null.
      const made: { item: ThreadItem | null } = { item: null };
      const observe = (notification: { method: string; params?: unknown }) => {
        usage(notification);
        if (notification.method !== "item/completed") return;
        const record = getRecord(notification.params, "item");
        const type = getString(record, "type");
        if (!record || !type) return;
        const item: ThreadItem = { ...record, type };
        if (generatedMediaKind(item) === input.kind) made.item = item;
      };
      yield* this.#profileClients
        .run(client, (cancelled) =>
          generateTextWithoutTools(
            client,
            { ...model, defaultReasoningEffort: effort },
            prompt,
            cancelled,
            observe,
            "media",
            paths,
          ),
        )
        .pipe(
          Effect.tapError((failure) =>
            Effect.sync(() => logger.warn("Could not make workflow media.", { provider, error: failure.cause })),
          ),
          Effect.mapError((failure) =>
            failed(
              failure instanceof GenerationUsageLimitError
                ? sourceText("error.provider.usageLimitReached")
                : sourceText("error.workflow.mediaFailed"),
            ),
          ),
        );
      const item = made.item;
      if (!item) return yield* failed(sourceText("error.workflow.mediaFailed"));
      const failure = imageGenerationFailure(item);
      if (failure || item.status === "failed")
        return yield* failed(failure ?? sourceText("error.workflow.mediaFailed"));
      const savedPath = getString(item, "saved_path");
      const result = input.kind === "image" ? getString(item, "result") : null;
      // Grok makes the flat colour that the step asks for; the host makes it clear.
      const clear = this.#clearPictureBackground;
      if (input.specs.transparent && provider === "grok" && clear && (savedPath || result)) {
        const source = savedPath
          ? yield* Effect.tryPromise({ try: () => readFile(savedPath), catch: () => null }).pipe(
              Effect.orElseSucceed(() => null),
            )
          : yield* Effect.try({ try: () => decodeGeneratedImage(result ?? ""), catch: () => null }).pipe(
              Effect.orElseSucceed(() => null),
            );
        const bytes = source
          ? yield* Effect.try({ try: () => clear(source), catch: () => null }).pipe(Effect.orElseSucceed(() => null))
          : null;
        // When the background stays or the clear copy cannot be saved, the step keeps the picture that
        // the model made, as a step with a solid background does.
        const attachment = bytes
          ? yield* Effect.result(
              this.#mailbox.storeGeneratedAttachment({ bytes, name: "generated-image.png", mimeType: "image/png" }),
            )
          : null;
        if (attachment && Result.isSuccess(attachment)) return attachment.success.id;
        logger.warn("Could not make the background of a Grok image clear.");
      }
      const stored = savedPath
        ? yield* Effect.result(
            this.#mailbox.storeGeneratedAttachment({
              sourcePath: savedPath,
              kind: input.kind,
              name:
                input.kind === "video" ? generatedVideoName(savedPath, input.prompt) : generatedImageName(savedPath),
            }),
          )
        : null;
      if (stored && Result.isSuccess(stored)) return stored.success.id;
      if (!result) return yield* failed(sourceText("error.workflow.mediaFailed"));
      const bytes = yield* Effect.try({
        try: () => decodeGeneratedImage(result),
        catch: () => failed(sourceText("error.workflow.mediaFailed")),
      });
      const attachment = yield* this.#mailbox
        .storeGeneratedAttachment({ bytes, name: "generated-image.png", mimeType: "image/png" })
        .pipe(Effect.mapError(() => failed(sourceText("error.workflow.mediaFailed"))));
      return attachment.id;
    },
    Effect.mapError(
      (failure) => new AgentLifecycleFailed({ operation: "generate workflow media", cause: failure.cause }),
    ),
  ).bind(this);

  saveProfile(
    input: SaveAgentProfileInput,
    sidebar: Pick<SidebarLayoutStore, "getSnapshot" | "withProfileAssignment">,
    sender?: ConversationMessageSender,
  ): Effect.Effect<SaveAgentProfileResult, AgentLifecycleFailed> {
    return this.#profileSave
      .save(input, sidebar, sender)
      .pipe(Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "saveProfile", cause: failure.cause })));
  }

  preferredProvider(): AgentProvider {
    return this.#providers.preferredProvider();
  }

  /**
   * The provider that `createAgent` or `createAgentProfile` puts a new agent on: the one of the model
   * or provider that `input` names, else the starting choice. `null` when nothing lists a model, and
   * the record keeps the built-in default.
   */
  newAgentProvider(input: Pick<CreateAgentInput, "provider" | "model"> = {}): AgentProvider | null {
    return (
      (creationModel(input, this.#endpoints.available(), this.#providers.status().providers) ?? this.#startingChoice())
        ?.provider ?? null
    );
  }

  /**
   * Claude and the app-server providers report each compaction. A `handoff` provider is compacted by
   * Pokebots, which gives the new session the complete prompt, and the ACP client reports a compaction
   * that the agent does by itself. Another ACP agent or Pi can compact with no signal, so a prompt
   * that names earlier context instead of repeating it could lose what the summary dropped.
   */
  #reportsCompactions(agentId: string): boolean {
    const agent = this.#store.get(agentId);
    const mode = agent ? this.#providers.clientForAgent(agent)?.contextCompaction : undefined;
    return mode === "native" || mode === "events" || mode === "handoff";
  }

  /** The provider and model setup or Settings recorded. */
  #preference(): ProviderPreference {
    return { provider: this.#providers.preferredProvider(), model: this.#providers.preferredModel() };
  }

  /**
   * `sender` is the person who writes the first message, as `sendMessage` takes it. `welcome` marks
   * that message as the client's setup message (`agent-welcome-v1`): the agent answers it, and no
   * chat, queue or preview shows it.
   *
   * An `operationId` that the same sender used within a day returns the agent of that create, with no
   * second agent and no second initial message. The key goes into the mailbox with the initial
   * message, so it is stored only when the create is complete.
   */
  readonly createAgent = Effect.fn("AgentService.createAgent")(function* (
    this: AgentService,
    input: CreateAgentInput,
    configure?: (agent: AgentSummary) => Effect.Effect<AgentSummary, AgentLifecycleFailed>,
    profileOperationId?: string,
    sender?: ConversationMessageSender,
    welcome = false,
    // Another agent made this agent with `create_agent`, so the first turn can end with no answer.
    agentSetup = false,
  ): Effect.fn.Return<AgentSummary, AgentLifecycleFailed> {
    const create = (key?: string) =>
      this.#createAgent(input, configure, profileOperationId, sender, welcome, agentSetup, key);
    if (!input.operationId) return yield* create();
    const key = agentCreateKey(sender, input.operationId);
    this.#mailbox.forgetIdempotencyKeys("agent-create:", new Date(Date.now() - USER_SEND_RETRY_WINDOW_MS));
    const pending = this.#pendingAgentCreates.get(key);
    if (pending) return yield* Deferred.await(pending);
    const createdId = this.#mailbox.receiptForKey(key)?.deliveries[0]?.recipientAgentId;
    const created = createdId ? this.#store.get(createdId) : undefined;
    if (created) return created;
    // The first create failed, or its agent or its initial message was deleted: this create makes a
    // new one. The key lives with the initial message, so deleting the message forgets it too.
    this.#mailbox.forgetIdempotencyKey(key);
    const start = Deferred.makeUnsafe<AgentSummary, AgentLifecycleFailed>();
    this.#pendingAgentCreates.set(key, start);
    return yield* create(key).pipe(
      Effect.onExit((exit) => Deferred.done(start, exit)),
      Effect.ensuring(Effect.sync(() => this.#pendingAgentCreates.delete(key))),
    );
  }).bind(this);

  readonly #createAgent = Effect.fn("AgentService.createNewAgent")(function* (
    this: AgentService,
    input: CreateAgentInput,
    configure: ((agent: AgentSummary) => Effect.Effect<AgentSummary, AgentLifecycleFailed>) | undefined,
    profileOperationId: string | undefined,
    sender: ConversationMessageSender | undefined,
    welcome: boolean,
    agentSetup: boolean,
    idempotencyKey: string | undefined,
  ) {
    const initialMessage = yield* lifecycleStep("validate initial message", () => {
      const text = input.initialMessage.trim();
      if (!text) throw new Error(sourceText("error.agent.initialMessageRequired"));
      if (input.initialMessage.length > INPUT_LIMITS.messageText)
        throw new Error(sourceText("error.agent.initialMessageTooLong"));
      return text;
    });
    let agent = yield* this.#store
      .createAgent(input, profileOperationId)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "create agent", cause: failure.cause })),
      );
    const result = yield* Effect.result(
      Effect.gen({ self: this }, function* () {
        yield* this.#prepareAgentWorkspace(agent);
        agent = yield* this.#assignNewAgentModel(agent, input, true);
        if (configure) agent = yield* configure(agent);
        agent = yield* this.#giveDefaultBackups(agent);
        // The delivery would make the chat thread only when the turn starts, and no agent update
        // follows that. Clients key a question of the first turn, such as the welcome question, by
        // this thread, so the agent update that the first message sends must hold it.
        yield* this.#store
          .ensureThreadId(agent.id)
          .pipe(
            Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "create agent", cause: failure.cause })),
          );
        yield* this.#sendUserMessage(
          { agentId: agent.id, text: initialMessage, attachmentDraftIds: [] },
          sender,
          undefined,
          idempotencyKey,
          welcome,
          agentSetup,
        );
        return this.#store.get(agent.id) ?? agent;
      }).pipe(
        Effect.catchDefect((cause) => Effect.fail(new AgentLifecycleFailed({ operation: "create agent", cause }))),
      ),
    );
    if (Result.isSuccess(result)) return result.success;
    const rollback = yield* Effect.result(this.#removal.deleteData(agent));
    this.#emit({ type: "agents-changed", agents: this.listAgents() });
    return yield* new AgentLifecycleFailed({
      operation: "create agent",
      cause: Result.isFailure(rollback)
        ? new AggregateError(
            [result.failure.cause, rollback.failure.cause],
            sourceText("error.agent.setupCleanupFailed"),
          )
        : result.failure.cause,
    });
  }, Effect.uninterruptible).bind(this);

  /**
   * Gives a new agent that has no backup models the default order: a ready model of each other
   * provider, switching without asking. Only a new agent gets it: no agent that exists changes.
   */
  #giveDefaultBackups(agent: AgentSummary): Effect.Effect<AgentSummary> {
    if (agent.backupModels) return Effect.succeed(agent);
    // Best effort: a failure here is logged, and the agent is created as it is.
    return Effect.try(() =>
      defaultBackupModels(
        agent.provider,
        (provider) => this.#agentModels({ provider }),
        (choice) => this.#modelChoiceReady(choice),
      ),
    ).pipe(
      Effect.flatMap((backupModels) =>
        backupModels ? this.#store.updateAgent({ agentId: agent.id, backupModels }) : Effect.succeed(agent),
      ),
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          logger.warn("Could not give a new agent default backup models.", {
            agentId: agent.id,
            cause: Cause.pretty(cause),
          });
          return this.#store.get(agent.id) ?? agent;
        }),
      ),
    );
  }

  #assignNewAgentModel(agent: AgentSummary, input: Omit<CreateAgentInput, "initialMessage">, needsModel: boolean) {
    return this.#endpoints
      .runExclusive(() =>
        Effect.gen({ self: this }, function* () {
          const requested = yield* lifecycleStep("select requested model", () =>
            creationModel(input, this.#endpoints.available(), this.#providers.status().providers),
          );
          if (requested) {
            yield* lifecycleStep("check provider switch", () => this.#providers.requireProviderOn(requested.provider));
            // The new agent has no session yet, so its account is set with the model and needs no handover.
            const account = agentProviderAccount(input);
            if (account)
              yield* lifecycleStep("check provider account", () => {
                if (!this.#providers.hasProviderAccount(requested.provider, account))
                  throw new Error(
                    sourceText("error.provider.accountNotFound", { provider: providerLabel(requested.provider) }),
                  );
              });
            // The new-agent form names the development default's model but no effort, so the effort
            // comes from that default, as it does for an agent that names no model.
            const development = developmentStartingModel({
              enabled: developmentDefaultsApply(this.#preference(), this.#developmentDefaults),
              models: [requested.model],
              providerAvailable: () => true,
            });
            return yield* this.#store.updateAgent({
              agentId: agent.id,
              provider: requested.provider,
              model: requested.model.id,
              reasoningEffort:
                input.reasoningEffort && requested.model.supportedReasoningEfforts.includes(input.reasoningEffort)
                  ? input.reasoningEffort
                  : (development?.model ?? requested.model).defaultReasoningEffort,
              ...(account ? { providerAccountId: account } : {}),
            });
          }
          const starting = this.#startingChoice();
          if (starting) return yield* this.#landOnStartingChoice(agent, starting);
          yield* lifecycleStep("check starting model", () => {
            this.#providers.requireProviderOn(agent.provider);
            if (needsModel)
              throw new Error(
                sourceText("error.agent.noStartingModelInSettings", {
                  provider: providerLabel(this.#preference().provider),
                }),
              );
          });
          return agent;
        }),
      )
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "assignNewAgentModel", cause: failure.cause }),
        ),
      );
  }

  /** Where a new agent that names no model starts: the saved choice, else its provider default (Luna 6 for ChatGPT). */
  #startingChoice(): ModelChoice | null {
    return startingChoice(this.#endpoints.available(), this.#preference(), {
      developmentDefaults: this.#developmentDefaults,
      providerAvailable: (provider) => this.#providerAvailable(provider),
    });
  }

  /**
   * Moves a new record onto `starting`. A new record starts on the built-in default provider, so this
   * is the one place a preferred provider lands on a new agent -- and with it the model setup chose,
   * which is how a custom endpoint becomes the default: it is a model of the CLI that runs it, never a
   * provider. A record already on the chosen model keeps its effort, which is the low one a new agent
   * leads with rather than the one the CLI reports.
   */
  readonly #landOnStartingChoice = Effect.fn("AgentService.landOnStartingChoice")(function* (
    this: AgentService,
    agent: AgentSummary,
    starting: ModelChoice,
  ) {
    if (starting.provider === agent.provider && starting.model.id === agent.model) return agent;
    return yield* this.#store
      .updateAgent({
        agentId: agent.id,
        provider: starting.provider,
        model: starting.model.id,
        reasoningEffort: starting.model.defaultReasoningEffort,
      })
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "set starting model", cause: failure.cause }),
        ),
      );
  });

  readonly createAgentProfile = Effect.fn("AgentService.createAgentProfile")(function* (
    this: AgentService,
    input: Omit<CreateAgentInput, "initialMessage"> & { title?: string },
  ) {
    let agent = yield* this.#store
      .createAgent(input)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "create agent profile", cause: failure.cause }),
        ),
      );
    const result = yield* Effect.result(
      Effect.gen({ self: this }, function* () {
        yield* this.#prepareAgentWorkspace(agent);
        agent = yield* this.#assignNewAgentModel(agent, input, false);
        if (input.title)
          agent = yield* this.#store
            .updateAgent({ agentId: agent.id, title: input.title })
            .pipe(
              Effect.mapError(
                (failure) => new AgentLifecycleFailed({ operation: "set profile title", cause: failure.cause }),
              ),
            );
        this.#emit({ type: "agents-changed", agents: this.listAgents() });
        return agent;
      }).pipe(
        Effect.catchDefect((cause) =>
          Effect.fail(new AgentLifecycleFailed({ operation: "create agent profile", cause })),
        ),
      ),
    );
    if (Result.isSuccess(result)) return result.success;
    yield* this.#removal
      .deleteData(agent)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "rollback agent profile", cause: failure.cause }),
        ),
      );
    return yield* result.failure;
  }, Effect.uninterruptible).bind(this);

  committedAgentDuplication(operationId: string, sourceAgentId: string): DuplicateAgentResult | null {
    return this.#store.committedAgentDuplication(operationId, sourceAgentId);
  }

  duplicateAgent(
    sourceAgentId: string,
    operationId: string = randomUUID(),
  ): Effect.Effect<AgentSummary, AgentLifecycleFailed> {
    return this.#duplication
      .duplicate(sourceAgentId, operationId)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "duplicateAgent", cause: failure.cause })),
      );
  }

  commitAgentDuplication(
    agentId: string,
    layout: SidebarLayoutSnapshot,
  ): Effect.Effect<DuplicateAgentResult, AgentLifecycleFailed> {
    return this.#duplication
      .commit(agentId, layout)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "commitAgentDuplication", cause: failure.cause }),
        ),
      );
  }

  /** The agents a user hid, oldest hide first. */
  listHiddenAgents(): HiddenAgentsSnapshot {
    return {
      agents: this.listAgents()
        .flatMap((agent) => (agent.hiddenAt === undefined ? [] : [{ agentId: agent.id, hiddenAt: agent.hiddenAt }]))
        .sort(
          (left, right) => left.hiddenAt.localeCompare(right.hiddenAt) || left.agentId.localeCompare(right.agentId),
        ),
    };
  }

  /**
   * Hides or restores an agent. A request that does not change the state answers the same list. The
   * hide changes only where clients show the agent: it keeps all of its data, its routines run, and
   * it receives messages as each other agent does.
   */
  readonly setAgentHidden = Effect.fn("AgentService.setAgentHidden")(function* (
    this: AgentService,
    input: SetAgentHiddenInput,
  ) {
    const changed = yield* lifecycleStep("set agent hidden", () => {
      if (!this.listAgents().some((agent) => agent.id === input.agentId)) {
        throw new Error(sourceText("error.agent.unknown", { id: input.agentId }));
      }
      if (this.#store.isHidden(input.agentId) === input.hidden) return false;
      this.#store.setHidden(input.agentId, input.hidden ? new Date().toISOString() : null);
      return true;
    });
    const snapshot = this.listHiddenAgents();
    if (!changed) return snapshot;
    this.#emit({ type: "hidden-agents-changed", agents: snapshot.agents });
    this.#emit({ type: "agents-changed", agents: this.listAgents() });
    return snapshot;
  }).bind(this);

  setMarketplaceSource(agentId: string, source: NonNullable<AgentSummary["marketplaceSource"]>): AgentSummary {
    const agent = this.#store.setMarketplaceSource(agentId, source);
    this.#emit({ type: "agents-changed", agents: this.listAgents() });
    return agent;
  }

  readAgentSessionSettings(agentId: string): Effect.Effect<AgentSessionSettings, AgentLifecycleFailed> {
    return this.#sessionSettings
      .read(agentId)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "read session settings", cause: failure.cause }),
        ),
      );
  }

  setAgentSessionSetting(
    input: SetAgentSessionSettingInput,
  ): Effect.Effect<AgentSessionSettings, AgentLifecycleFailed> {
    return this.#sessionSettings
      .set(input)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "set session setting", cause: failure.cause }),
        ),
      );
  }

  resetAgentSessionSetting(
    input: ResetAgentSessionSettingInput,
  ): Effect.Effect<AgentSessionSettings, AgentLifecycleFailed> {
    return this.#sessionSettings
      .reset(input)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "reset session setting", cause: failure.cause }),
        ),
      );
  }

  /**
   * `initiatingAgentId` is set when an agent, not the user, asks for the change. `queueWhileBusy`
   * is false for a Team API client: its released protocol has no `pendingRuntime`, so a provider
   * change during work is refused for it as before.
   */
  updateAgent(
    input: AgentUpdate,
    initiatingAgentId?: string,
    queueWhileBusy = true,
  ): Effect.Effect<AgentSummary, AgentLifecycleFailed> {
    return this.#endpoints
      .runExclusive(() => {
        const before = this.#store.get(input.agentId);
        return this.#applyAgentUpdate(this.#withAccountModel(input), initiatingAgentId, null, queueWhileBusy).pipe(
          Effect.tap((agent) => Effect.sync(() => this.#modelChosen(before, agent))),
        );
      })
      .pipe(Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "updateAgent", cause: failure.cause })));
  }

  /**
   * A requested change moved the agent to another model, now or when it is next idle, so a provider
   * error that holds that model gets one try. Automatic moves do not come through here.
   */
  #modelChosen(before: AgentSummary | undefined, after: AgentSummary): void {
    const chosen = (agent: AgentSummary): AgentModelChoice => agent.pendingRuntime ?? agentModelChoice(agent);
    if (before && !sameAgentModelChoice(chosen(before), chosen(after)))
      this.#usageLimits.chosen(after.id, usageLimitOf(chosen(after)));
  }

  /**
   * The pin of an update, or undefined to keep it (#9116). An agent that names an account of a pooled
   * provider pins it, also the provider's own sign-in as "default", and an agent that names null
   * gives the account back to the pool. A person's change of the provider, model or account in the
   * app, which shows the pool as one choice, ends the pin; a change of effort keeps it. Automatic moves keep it too; the store ends
   * it when the agent moves to another account.
   */
  #accountPin(
    input: AgentUpdate,
    move: ModelMove | null,
    initiatingAgentId: string | undefined,
    next: AgentModelChoice | undefined,
  ): string | null | undefined {
    if (move !== null || input.leaveUsageLimit) return undefined;
    if (initiatingAgentId === undefined)
      return input.provider !== undefined || input.model !== undefined || input.providerAccountId !== undefined
        ? null
        : undefined;
    if (input.providerAccountId === undefined) return undefined;
    if (!next || !this.#pooled(next)) return null;
    // The provider's own sign-in is an account too: an agent that names "default" keeps it (#10661).
    // Only null gives the agent to the pool.
    if (next.providerAccountId) return next.providerAccountId;
    return input.providerAccountId === DEFAULT_PROVIDER_ACCOUNT_ID ? DEFAULT_PROVIDER_ACCOUNT_ID : null;
  }

  /** An update of the account alone also takes the new account's model when `#modelForAccount` gives one. */
  #withAccountModel(input: AgentUpdate): AgentUpdate {
    if (input.providerAccountId === undefined || input.model !== undefined || input.provider !== undefined)
      return input;
    const agent = this.#store.get(input.agentId);
    const model = agent
      ? this.#modelForAccount({ ...agent, provider: providerForAgent(agent) }, input.providerAccountId ?? undefined)
      : null;
    return model ? { ...input, ...model } : input;
  }

  /**
   * The starting model of `accountId` when `choice` runs a model that only its own account serves:
   * that model fails each turn on the other account (#5217). Null when the model stays.
   */
  #modelForAccount(
    choice: AgentModelChoice & { reasoningEffort: AgentReasoningEffort },
    accountId: string | undefined,
  ): { model: AgentModelId; reasoningEffort: AgentReasoningEffort } | null {
    const lists = (models: AgentModelOption[]) =>
      models.some((model) => model.provider === choice.provider && model.id === choice.model);
    const models = this.#agentModels({ provider: choice.provider, providerAccountId: accountId });
    if (lists(models) || !lists(this.#providers.accountModels(choice.provider, choice.providerAccountId))) return null;
    const model = startingModel(choice.provider, models, this.#preference());
    if (!model) return null;
    return {
      model: model.id,
      reasoningEffort: model.supportedReasoningEfforts.includes(choice.reasoningEffort)
        ? choice.reasoningEffort
        : model.defaultReasoningEffort,
    };
  }

  /**
   * The fields of `input` other than its runtime, applied now while its provider change waits for
   * the next turn. The declared type lets `#applyAgentUpdate` call it.
   */
  #applyFieldsNow(
    input: AgentUpdate,
    initiatingAgentId: string | undefined,
  ): Effect.Effect<AgentSummary, AgentLifecycleFailed> {
    return this.#applyAgentUpdate(withoutRuntimeFields(input), initiatingAgentId).pipe(
      Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "updateAgent", cause: failure.cause })),
    );
  }

  /**
   * `move` is "return" for the move back to the model a usage limit or a provider error made the
   * agent leave, "provider-error" for the move away from a model that failed a turn, and "next-turn"
   * for a queued `pendingRuntime` that applies before the next turn. `queueWhileBusy` is set for a
   * change that a user or an agent asks for: while work runs, a handover is stored as
   * `pendingRuntime` instead of refused.
   */
  readonly #applyAgentUpdate = Effect.fn("AgentService.updateAgent")(function* (
    this: AgentService,
    input: AgentUpdate,
    initiatingAgentId?: string,
    move: ModelMove | null = null,
    queueWhileBusy = false,
  ) {
    const returning = move === "return";
    const failingOver = move === "provider-error";
    const handedOverThreads = (
      previous: AgentSummary,
      previousAccount: string | null,
      accountChanged: boolean,
      providerMoved: boolean,
    ) => [
      ...(previous.threadId ? [previous.threadId] : []),
      // A side thread with its own runtime does not move with its agent, except when it shares the
      // agent's previous provider and account (no own account) and that account changes.
      ...this.#tasks.threadIdsForAgent(previous.id).filter((threadId) => {
        const own = threadRuntime(this.#store.database, threadId);
        if (own === null) return true;
        return (
          own.providerAccountId === undefined &&
          own.provider === previous.provider &&
          previousAccount !== null &&
          (accountChanged || providerMoved)
        );
      }),
      ...this.channels.store.contextThreadsForAgent(previous.id),
    ];
    // A provider change waits until the agent has no work. It is checked again after the reads below.
    // The text of the refusal, or null when the agent is idle.
    const idleRefusal = (previous: AgentSummary) => {
      // A spent plan holds the queue until it resets, and a switch to another provider is the way out
      // of that hold. So while the hold lasts, only started work blocks the switch; the queue then
      // runs on the new provider. The move back after the limit takes the queue with it too, and so
      // does the move away from a model that failed: the failed turn's messages wait in the queue.
      // A queued change applies before the next queued message starts, so it takes the queue too.
      const hasPendingWork =
        move === null && this.#usageLimits.mayDrain(input.agentId)
          ? this.#mailbox.hasUnfinishedDelivery(input.agentId)
          : this.#mailbox.hasStartedDelivery(input.agentId);
      const activeTurn =
        this.#conversation.anyWorkingSnapshot(input.agentId)?.activeTurnId ??
        (previous.threadId ? this.#store.database.readActiveTurnId(input.agentId, previous.threadId) : null);
      if (this.#conversation.workingTaskSnapshots(input.agentId).length > 0)
        return sourceText("error.agent.waitForTasksBeforeProviderChange");
      if (hasPendingWork || activeTurn) return sourceText("error.agent.waitBeforeProviderChange");
      return null;
    };
    const requireIdle = (previous: AgentSummary) => {
      const refusal = idleRefusal(previous);
      if (refusal !== null) throw new AgentSettingsRefused(refusal);
    };
    const { previous, requestedModel, requestedProvider, previousAccount, requestedAccount } = yield* lifecycleStep(
      "validate agent update",
      () => {
        this.#conversation.requireKnownAgent(input.agentId);
        const previous = this.#store.get(input.agentId);
        const modelProvider = input.provider ?? (previous ? providerForAgent(previous) : undefined);
        const requestedModel = input.model
          ? (this.#endpoints
              .available()
              .find((model) => model.id === input.model && (!input.provider || model.provider === input.provider)) ??
            // A model that only the agent's account after the first serves (#5217).
            (modelProvider
              ? this.#providers
                  .accountModels(
                    modelProvider,
                    input.providerAccountId !== undefined
                      ? (input.providerAccountId ?? undefined)
                      : previous?.providerAccountId,
                  )
                  .find((model) => model.id === input.model)
              : undefined))
          : undefined;
        if (input.model && !requestedModel) {
          // A change of model alone stays on the agent's provider, so that provider is the one to explain.
          throw new AgentSettingsRefused(
            modelUnavailableError(
              input.model,
              modelProvider,
              this.#endpoints.available(),
              this.#providers.status().providers ?? [],
            ).message,
          );
        }
        const requestedProvider = input.provider ?? requestedModel?.provider ?? previous?.provider;
        if (input.provider && requestedModel && requestedModel.provider !== input.provider) {
          throw new AgentSettingsRefused(sourceText("error.agent.modelProviderMismatch"));
        }
        // Refuse Workspace only now, not at the next turn, when this computer cannot confine the
        // provider's own process: the agent then could not start until the user gives it more access.
        // A requested move to such a provider is refused too while the agent keeps Workspace only, also
        // when it was queued for the next turn.
        const confinedProvider = requestedProvider ?? (previous ? providerForAgent(previous) : undefined);
        const providerMove =
          (move === null || move === "next-turn") &&
          previous !== undefined &&
          confinedProvider !== providerForAgent(previous);
        if (
          (input.access ?? (providerMove ? previous?.access : undefined)) === "workspace" &&
          confinedProvider !== undefined &&
          workspaceOnlyUnavailable(confinedProvider)
        ) {
          throw new AgentSettingsRefused(sourceText("error.agent.workspaceOnlyMacOnly"));
        }
        if (requestedProvider && previous && requestedProvider !== providerForAgent(previous)) {
          if (!input.model || !input.provider) {
            throw new Error("Changing provider requires an atomic provider and model selection.");
          }
          // A change that a user or an agent asks for while work runs is queued below. Automatic moves wait.
          if (!queueWhileBusy) requireIdle(previous);
        }
        // An account belongs to one provider, so a provider change without one returns the agent to
        // the new provider's own sign-in.
        const previousAccount = previous ? agentProviderAccount(previous) : null;
        const requestedAccount =
          input.providerAccountId !== undefined
            ? agentProviderAccount({ providerAccountId: input.providerAccountId ?? undefined })
            : previous && requestedProvider !== providerForAgent(previous)
              ? null
              : previousAccount;
        // Only a requested account is checked: an agent whose account record is lost (a damaged or
        // newer store) can still be renamed or moved to another account.
        if (
          requestedAccount &&
          input.providerAccountId !== undefined &&
          (!requestedProvider || !this.#providers.hasProviderAccount(requestedProvider, requestedAccount))
        )
          throw new AgentSettingsRefused(
            sourceText("error.provider.accountNotFound", {
              provider: requestedProvider ? providerLabel(requestedProvider) : "",
            }),
          );
        // The sessions of one account are not in the folder of another, so an account change is
        // handed over like a provider change. A requested change while work runs is queued below.
        if (previous && requestedAccount !== previousAccount && !queueWhileBusy) requireIdle(previous);
        return { previous, requestedModel, requestedProvider, previousAccount, requestedAccount };
      },
    );
    const accountChanged = previous !== undefined && requestedAccount !== previousAccount;
    const nextModelId = requestedModel?.id ?? previous?.model;
    const customAgentChanged = Boolean(
      previous &&
        requestedProvider === "acp" &&
        providerForAgent(previous) === "acp" &&
        nextModelId !== undefined &&
        customAgentIdOfModel(nextModelId) !== customAgentIdOfModel(previous.model),
    );
    const handoverNeeded = Boolean(
      previous &&
        requestedProvider &&
        (requestedProvider !== providerForAgent(previous) || accountChanged || customAgentChanged),
    );
    const runtimeFields =
      input.provider !== undefined ||
      input.model !== undefined ||
      input.reasoningEffort !== undefined ||
      input.providerAccountId !== undefined;
    // A move to a backup model is refused while work runs, as before: `pendingRuntime` does not keep
    // the model to go back to.
    const queueable = queueWhileBusy && previous !== undefined && !input.leaveUsageLimit;
    const runtimeOnly = Object.keys(input).every((key) => RUNTIME_UPDATE_KEYS.has(key));
    // The provider checks access and resets fast mode, so a provider change with them is refused while
    // work runs, as before, and does not apply them to the provider that the agent leaves.
    const providerBound = Object.keys(input).some((key) => PROVIDER_BOUND_UPDATE_KEYS.has(key));
    const pinnedAccountId = this.#accountPin(
      input,
      move,
      initiatingAgentId,
      previous && requestedProvider
        ? {
            provider: requestedProvider,
            model: requestedModel?.id ?? previous.model,
            ...(requestedAccount ? { providerAccountId: requestedAccount } : {}),
          }
        : undefined,
    );
    const pin = pinnedAccountId === undefined ? {} : { pinnedAccountId };
    const queue = (pendingRuntime: AgentPendingRuntime) =>
      this.#store.updateAgent({ agentId: input.agentId, pendingRuntime, ...pin }, initiatingAgentId).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            this.#emit({ type: "agents-changed", agents: this.listAgents() });
            this.#drain.scheduleDrain(input.agentId);
          }),
        ),
      );
    // An effort that the queued model does not support becomes the model's default.
    const queuedEffort = (effort: AgentReasoningEffort, model = requestedModel) =>
      model && !model.supportedReasoningEfforts.includes(effort) ? model.defaultReasoningEffort : effort;
    if (
      queueable &&
      !providerBound &&
      previous &&
      requestedProvider &&
      runtimeFields &&
      handoverNeeded &&
      idleRefusal(previous)
    ) {
      yield* this.#providers.ensureProvider(requestedProvider);
      if (input.provider || input.model)
        yield* lifecycleStep("check provider switch", () => this.#providers.requireProviderOn(requestedProvider));
      // The other fields of the same update apply now, as they do without a runtime change; only the
      // handover waits (#9628). They are written after the checks above, so a refused provider change
      // leaves them unchanged.
      if (!runtimeOnly) yield* this.#applyFieldsNow(input, initiatingAgentId);
      return yield* queue({
        provider: requestedProvider,
        model: requestedModel?.id ?? previous.model,
        reasoningEffort: queuedEffort(
          input.reasoningEffort ?? previous.pendingRuntime?.reasoningEffort ?? previous.reasoningEffort,
        ),
        ...(requestedAccount ? { providerAccountId: requestedAccount } : {}),
      });
    }
    // An effort change while a queued change waits edits the queued change, also when a hold keeps
    // the change from applying on an idle agent: the pickers show the queued runtime. So does a model
    // change of the same provider when the queued change keeps the provider (an account or a custom
    // agent). A model of another provider names the provider, and is queued or applied above or below.
    const queued = previous?.pendingRuntime;
    if (
      queueable &&
      runtimeOnly &&
      queued &&
      !handoverNeeded &&
      input.provider === undefined &&
      input.providerAccountId === undefined &&
      (requestedModel ? requestedModel.provider === queued.provider : input.reasoningEffort !== undefined)
    ) {
      const queuedModel =
        requestedModel ??
        this.#agentModels(queued).find((model) => model.provider === queued.provider && model.id === queued.model);
      return yield* queue({
        ...queued,
        ...(requestedModel ? { model: requestedModel.id } : {}),
        reasoningEffort: queuedEffort(input.reasoningEffort ?? queued.reasoningEffort, queuedModel),
      });
    }
    const wasHeld = !this.#usageLimits.mayDrain(input.agentId);
    const captures: Array<readonly [ProviderSession, string]> = [];
    if (handoverNeeded && requestedProvider && previous) {
      yield* this.#providers.ensureProvider(requestedProvider);
      // Before the sessions are retired below, while the previous provider still holds them. The
      // steps are saved only once the switch is stored: a switch that fails keeps the session.
      // A task is a conversation of the agent, so it moves to the new provider with the agent's chat.
      const sessions = yield* lifecycleStep("read provider sessions", () =>
        handedOverThreads(
          previous,
          previousAccount,
          accountChanged,
          requestedProvider !== providerForAgent(previous),
        ).flatMap((threadId) => this.#store.database.listProviderSessions(threadId)),
      );
      for (const session of sessions.filter((one) => one.state === "active")) {
        const steps = yield* this.#threads.readWorkSteps(session);
        if (steps !== null) captures.push([session, steps]);
      }
      // The reads and the provider start take time, and a message sent in it can start a turn.
      yield* lifecycleStep("validate agent update", () => requireIdle(previous));
    }
    if (requestedProvider && (input.provider || input.model))
      yield* lifecycleStep("check provider switch", () => this.#providers.requireProviderOn(requestedProvider));
    // Leaving a model at its usage limit or after a provider error keeps the model to go back to:
    // the first one left, when the agent moves on from one backup to the next.
    const previousChoice = previous ? agentModelChoice(previous) : undefined;
    const nextChoice: AgentModelChoice | undefined =
      previous && requestedProvider
        ? {
            provider: requestedProvider,
            model: requestedModel?.id ?? previous.model,
            ...(requestedAccount ? { providerAccountId: requestedAccount } : {}),
          }
        : undefined;
    const moved = previousChoice && nextChoice && !sameAgentModelChoice(previousChoice, nextChoice);
    const leaving = Boolean(moved && input.leaveUsageLimit && (wasHeld || failingOver));
    // A spent balance names no reset, so the agent does not go back to it by itself (#5220).
    const spentBalance =
      failingOver && previousChoice !== undefined && this.#usageLimits.isSpent(usageLimitOf(previousChoice));
    const returnTo =
      leaving && previous && previousChoice
        ? (previous.usageLimitReturn ??
          (spentBalance
            ? null
            : {
                ...previousChoice,
                reasoningEffort: previous.reasoningEffort,
                ...(failingOver ? { cause: "provider-error" as const } : {}),
                // The provider change turns fast mode off, so the return turns it on again.
                ...(previous.fastMode ? { fastMode: true } : {}),
                ...(previous.fastMode && previous.ultrafast ? { ultrafast: true } : {}),
              }))
        : undefined;
    const usageLimitReturn =
      returning || (returnTo && nextChoice && sameAgentModelChoice(returnTo, nextChoice)) ? null : returnTo;
    const agent = yield* this.#store.updateAgent(
      {
        ...input,
        ...(requestedModel && !input.provider ? { provider: requestedModel.provider } : {}),
        ...(previous && (accountChanged || input.providerAccountId !== undefined)
          ? { providerAccountId: requestedAccount }
          : {}),
        ...(usageLimitReturn !== undefined ? { usageLimitReturn } : {}),
        // A Team API client cannot see the queued change, so only a handover from it ends the change.
        ...(runtimeFields && (queueWhileBusy || handoverNeeded) ? { pendingRuntime: null } : {}),
        ...pin,
      },
      initiatingAgentId,
    );
    // A tab keeps the session it opened in, so the agent's next tab opens in the session it chose now.
    if (previous && !sameAgentBrowserProfile(agentBrowserProfile(previous), agentBrowserProfile(agent)))
      yield* this.#removal.closeBrowserTabs(agent);
    if (moved && (leaving || returning))
      this.#appendModelSwitchMarker(
        agent,
        leaving
          ? failingOver
            ? "provider-error"
            : "usage-limit"
          : previous?.usageLimitReturn?.cause === "provider-error"
            ? "provider-error-ended"
            : "usage-limit-ended",
        previousChoice,
        leaving && spentBalance,
      );
    const profileChanged = standingProfileChanged(previous, agent, this.#store.agentDefaults());
    const activeSession = this.#store.activeProviderSession(agent.id);
    const providerChanged = handoverNeeded;
    if (previous && providerChanged) {
      // Retire first, with no wait after the update: a turn that starts while a file is written
      // binds a session of the new provider, and a later retirement would close that one too.
      for (const threadId of handedOverThreads(
        previous,
        previousAccount,
        accountChanged,
        requestedProvider !== providerForAgent(previous),
      ))
        this.#store.database.deactivateProviderSessions(threadId);
      for (const [session, steps] of captures) yield* this.#threads.saveWorkSteps(session, steps);
    } else if (activeSession && (input.model || input.reasoningEffort)) {
      this.#store.database.updateProviderSessionConfig(
        activeSession.id,
        activeSession.threadId,
        agent.model,
        agent.reasoningEffort,
      );
    }
    // Re-resume before the next turn so the provider receives the updated standing instructions.
    // Codex keeps the ones a loaded session started with, so `ThreadLifecycle.ensureThread` replaces
    // that session instead - see `toolFingerprint`. The
    // agent chat is not the only session that holds them: a channel turn runs on a session of its
    // own, and it is written from the same profile.
    if (profileChanged) this.#conversation.unloadAgentThreads(agent.id);
    // A Workspace only agent moved to Full access gets no grant event, and its cards wait for that grant.
    if (previous && workspaceAccessEnforced(previous) && !workspaceAccessEnforced(agent))
      this.#attention.answerGrantedRequests();
    this.#emit({ type: "agents-changed", agents: this.listAgents() });
    // The task limit follows the agent's own setting and its provider. A higher one can start a task now.
    if (
      providerChanged ||
      (previous &&
        agentTaskLimit(previous, this.#defaultTaskLimit()) !== agentTaskLimit(agent, this.#defaultTaskLimit()))
    ) {
      this.#tasks.changed(agent.id);
      this.#drain.scheduleDrain(agent.id);
    }
    // A plan limit belongs to a provider and a model, so a model change can end a hold or start one.
    // Leaving a hold, nothing else would start the queue before the limit it left resets. Entering
    // one, the queue is settled as at any other start of a hold.
    const isHeld = !this.#usageLimits.mayDrain(agent.id);
    if (providerChanged || wasHeld !== isHeld) this.#emitRuntimeSnapshot();
    if (wasHeld && !isHeld) {
      this.#drain.scheduleDrain(agent.id);
      // A channel task that the hold gave back waits in its channel, not in this queue.
      yield* this.channels
        .wake()
        .pipe(
          Effect.catch((failure) =>
            Effect.sync(() => this.#emitError("usage_limit_release_failed", failure.cause, agent.id)),
          ),
        );
    } else if (!wasHeld && isHeld) {
      // Not awaited, as at any other start of a hold.
      yield* this.#settleHeldQueues([agent.id]).pipe(
        Effect.catch((failure) =>
          Effect.sync(() => this.#emitError("usage_limit_hold_failed", failure.cause, agent.id)),
        ),
        Effect.forkIn(this.#scope),
      );
    } else if (providerChanged && !isHeld) {
      // A hold that started during the switch let queued work through the second `requireIdle`, and
      // its release drains only the agents still on the spent model.
      this.#drain.scheduleDrain(agent.id);
    } else if (isHeld && input.backupModels !== undefined) {
      // New backup models can let the held queue move now, and the chat no longer asks.
      this.#drain.scheduleDrain(agent.id);
      this.#emitRuntimeSnapshot();
    }
    return agent;
  }, Effect.uninterruptible);

  /**
   * The model a usage limit or a provider error moves this agent to now, or null. An agent goes back
   * to the model it left once no limit or provider error holds that model. An agent held by a limit,
   * or whose model failed a turn with a provider error, set to switch without asking and with queued
   * work or channel work that waits for it, moves to its first backup model that is ready. An agent
   * set to ask moves too when its next queued work is a continuation of work that a limit stopped:
   * the turn already started, so there is no moment to ask. Only an agent with no started work
   * moves; the end of its turn tries again.
   */
  #usageLimitMove(agentId: string): { input: UpdateAgentInput; move: ModelMove | null } | null {
    const agent = this.#store.get(agentId);
    if (!agent) return null;
    // A pooled provider moves the agent to the account its pool picks before the next work starts.
    const pooled =
      this.#runsTurn(agentId) || this.#mailbox.hasStartedDelivery(agentId) || !this.#hasWaitingWork(agentId)
        ? null
        : this.#poolMove(agent);
    if (pooled)
      return {
        input: {
          agentId,
          provider: pooled.provider,
          model: pooled.model,
          providerAccountId: pooled.providerAccountId ?? null,
        },
        move: "next-turn",
      };
    if (!agent.usageLimitReturn && !agent.backupModels) return null;
    if (this.#runsTurn(agentId) || this.#mailbox.hasStartedDelivery(agentId)) return null;
    // The agent keeps its reasoning effort where the other model has it. It goes back with the effort it left.
    const move = (choice: AgentModelChoice, reasoningEffort = agent.reasoningEffort) => {
      const model = this.#agentModels(choice).find(
        (option) => option.provider === choice.provider && option.id === choice.model,
      );
      return {
        agentId,
        provider: choice.provider,
        model: choice.model,
        providerAccountId: choice.providerAccountId ?? null,
        reasoningEffort:
          model && !model.supportedReasoningEfforts.includes(reasoningEffort)
            ? model.defaultReasoningEffort
            : reasoningEffort,
      };
    };
    if (agent.usageLimitReturn && this.#usageLimitReady(agent.usageLimitReturn))
      return {
        input: {
          ...move(agent.usageLimitReturn, agent.usageLimitReturn.reasoningEffort),
          ...(agent.usageLimitReturn.fastMode ? { fastMode: true } : {}),
          ...(agent.usageLimitReturn.fastMode && agent.usageLimitReturn.ultrafast ? { ultrafast: true } : {}),
        },
        move: "return",
      };
    const limited = !this.#usageLimits.mayDrain(agentId);
    // A message from the user tries the held model first: the limit can have ended outside Pokebots.
    // A refused try holds the agent again, and the drain after it moves (#7068).
    if (limited && this.#usageLimits.mayTry(agentId) && this.#modelChoiceReady(agentModelChoice(agent))) return null;
    // A model that a person or an agent chose gets one turn before the agent leaves it again (#11992).
    const failed = !limited && this.#usageLimits.passesOver(agentId);
    if (!limited && !failed) return null;
    // A channel task that the limit refused went back to its channel, so the queue can be empty.
    if (!this.#hasWaitingWork(agentId)) return null;
    const next = this.#usageLimitBackup(agentId, this.#queuedContinuation(agentId));
    return next ? { input: { ...move(next), leaveUsageLimit: true }, move: failed ? "provider-error" : null } : null;
  }

  /** Whether work waits for the agent: in its chat, a task, a channel lane, its conversations, or a channel. */
  #hasWaitingWork(agentId: string): boolean {
    return (
      Boolean(this.#mailbox.nextQueued(agentId)) ||
      [...this.#mailbox.queuedTaskIds(agentId), ...this.#mailbox.sideLanes(agentId, true)].some((laneId) =>
        this.#mailbox.nextQueued(agentId, laneId),
      ) ||
      this.channels.ownsWaitingWork(agentId)
    );
  }

  /**
   * The account of a pooled provider that the agent moves to before its next work, or null when it
   * stays. The pick also shows as the pool's account in use.
   */
  #poolMove(agent: AgentSummary): AgentModelChoice | null {
    const choice = agentModelChoice(agent);
    if (!this.#pooled(choice) || this.#keepsPinnedAccount(agent)) return null;
    this.#readPoolWhenStale(choice.provider);
    const current = choice.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID;
    const pick = this.#poolPick(choice.provider, choice.model, current);
    if (pick !== null) this.#providers.setPoolInUse(choice.provider, pick);
    if (pick === null || pick === current) return null;
    return {
      provider: choice.provider,
      model: choice.model,
      ...(pick === DEFAULT_PROVIDER_ACCOUNT_ID ? {} : { providerAccountId: pick }),
    };
  }

  /**
   * Whether a pool move waits for the agent's background work. The move closes the Claude session, and
   * its background subagents and commands end with it (#12117). The pool moves early, while the
   * current account can still run the next turn, so that turn runs there, and the drain after the
   * work tries the move again. An account at a limit or after a provider error cannot run it, so the
   * agent moves.
   */
  #poolMoveWaits(agentId: string): Effect.Effect<boolean> {
    const agent = this.#store.get(agentId);
    if (!agent || !this.#usageLimits.mayDrain(agentId) || !this.#usageLimitReady(agentModelChoice(agent)))
      return Effect.succeed(false);
    return this.#threads.mainRunsBackgroundWork(agent);
  }

  /** Whether a provider error moves this agent to a backup model or to another account of its pool. */
  #mayFailOver(agentId: string): boolean {
    return this.#usageLimitBackup(agentId) !== undefined || this.#poolBackup(agentId);
  }

  /**
   * Whether a usage limit on the agent's model makes its work wait for the reset: no backup model that
   * it switches to without asking, and no other account of its pool, is ready now.
   */
  #waitsForLimit(agentId: string): boolean {
    return !this.#mayFailOver(agentId);
  }

  /** Whether the agent's pooled provider has another account to move to now. */
  #poolBackup(agentId: string): boolean {
    const agent = this.#store.get(agentId);
    if (!agent) return false;
    const choice = agentModelChoice(agent);
    if (!this.#pooled(choice) || this.#keepsPinnedAccount(agent)) return false;
    const current = choice.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID;
    const pick = this.#poolPick(choice.provider, choice.model, current);
    return pick !== null && pick !== current;
  }

  /**
   * Whether the agent stays on the account that an agent chose for it: the agent is on it, and it is
   * ready for the model. A limit or a sign-out lets the pool move the agent, and the move ends the pin.
   */
  #keepsPinnedAccount(agent: AgentSummary): boolean {
    const choice = agentModelChoice(agent);
    return (
      agent.pinnedAccountId === (choice.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID) &&
      this.#usageLimitReady(choice)
    );
  }

  /**
   * Whether the pool chooses the account of the agent. An agent that the user put on the Claude API
   * key stays on it: the key is not in the pool.
   */
  #pooled(choice: AgentModelChoice): boolean {
    if (choice.provider === "claude" && choice.providerAccountId === CLAUDE_API_KEY_ACCOUNT_ID) return false;
    return this.#providers.accountPool(choice.provider) !== null;
  }

  /**
   * The account that the provider's pool uses for the model now, or null. Only accounts that are
   * ready for the model and not at a limit or after a provider error count. With no model, as for a
   * pool that no agent uses yet, each account in the pool counts.
   */
  #poolPick(provider: AgentProvider, model: string | null, current: string | null): string | null {
    return pickPoolAccount(this.#readyPoolMembers(provider, model), current, Date.now() / 1000);
  }

  /** The pool's accounts that are ready for the model and not at a limit or after a provider error. */
  #readyPoolMembers(provider: AgentProvider, model: string | null) {
    return this.#providers.poolMembers(provider, model ?? "").filter(
      (member) =>
        model === null ||
        this.#usageLimitReady({
          provider,
          model,
          ...(member.accountId === DEFAULT_PROVIDER_ACCOUNT_ID ? {} : { providerAccountId: member.accountId }),
        }),
    );
  }

  /**
   * Whether the agent's pool has another account that is ready for its model. Unlike `#poolBackup`, it
   * does not keep the account that an agent chose for it: a spent quota ends that choice, as a limit
   * does in `#keepsPinnedAccount`.
   */
  #poolHasOtherAccount(agentId: string): boolean {
    const agent = this.#store.get(agentId);
    if (!agent) return false;
    const choice = agentModelChoice(agent);
    if (!this.#pooled(choice)) return false;
    const current = choice.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID;
    return this.#readyPoolMembers(choice.provider, choice.model).some((member) => member.accountId !== current);
  }

  /** Shows the pool's pick for the model of the provider's first agent in the provider's row. */
  #refreshPoolInUse(provider: AgentProvider): void {
    const pool = this.#providers.accountPool(provider);
    if (!pool) return;
    const model = this.#store.list().find((agent) => agentModelChoice(agent).provider === provider)?.model ?? null;
    this.#providers.setPoolInUse(provider, this.#poolPick(provider, model, pool.inUse));
  }

  /**
   * Reads the usage of the pool's accounts again when the last read is older than the interval of
   * the rail. The work does not wait for the read: the buffer of each window covers a reading that is
   * some minutes old. When the read ends, the agents with work are checked again.
   */
  #readPoolWhenStale(provider: AgentProvider): void {
    const now = Date.now();
    if (this.#poolReading.has(provider) || now - (this.#poolReads.get(provider) ?? 0) < POOL_READ_INTERVAL_MS) return;
    this.#poolReads.set(provider, now);
    this.#poolReading.add(provider);
    Effect.runFork(
      this.#providers.readPoolUsage(provider).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            this.#poolReading.delete(provider);
            this.#refreshPoolInUse(provider);
            for (const agent of this.#store.list())
              if (agentModelChoice(agent).provider === provider && this.#hasWaitingWork(agent.id))
                this.#drain.scheduleDrain(agent.id);
          }),
        ),
        Effect.forkIn(this.#scope, { startImmediately: true }),
      ),
    );
  }

  /** Whether a spent plan holds this agent's channel work: it is held, and no person's message gave it a try. */
  #channelHeld(agentId: string): boolean {
    return !this.#usageLimits.mayDrain(agentId) && !this.#usageLimits.mayTry(agentId);
  }

  /**
   * A spent plan holds this agent's whole queue, and none of its turns runs or starts. Its queued
   * messages and routine runs are saved, and the hold is kept in memory only, so a restart loses
   * nothing: they do not hold an update. A held queue can wait for days, until the user writes.
   */
  #queueHeldByLimit(agentId: string): boolean {
    return (
      this.#channelHeld(agentId) &&
      this.#conversation.anyWorkingSnapshot(agentId) === undefined &&
      !this.#mailbox.hasStartedDelivery(agentId)
    );
  }

  /**
   * The first ready backup model of an agent set to switch without asking, or undefined. With
   * `startedWork`, the work that a limit stopped after it started, an agent set to ask uses its order too.
   */
  #usageLimitBackup(agentId: string, startedWork = false): AgentModelChoice | undefined {
    const agent = this.#store.get(agentId);
    if (!agent?.backupModels || (!agent.backupModels.automatic && !startedWork)) return undefined;
    const current = agentModelChoice(agent);
    // A Workspace only agent skips a backup that `#applyAgentUpdate` would refuse, so a later one is tried.
    return agent.backupModels.order.find(
      (choice) =>
        !sameAgentModelChoice(choice, current) &&
        this.#usageLimitReady(choice) &&
        !(workspaceAccessEnforced(agent) && workspaceOnlyUnavailable(choice.provider)),
    );
  }

  /**
   * Starts the move of a task's thread to a backup model, when the thread runs on its own model, a
   * usage limit holds that model, and its agent switches without asking. True when a move started. The
   * agent's own model does not change: the limit gate keeps the thread's model, and the first
   * ready model of the agent's order takes the thread's next turn, with the note that the chat shows.
   */
  #followThreadUsageLimit(agentId: string, taskId: string): boolean {
    const moveKey = `${agentId}\u0000${taskId}`;
    if (this.#threadLimitMoves.has(moveKey)) return true;
    const move = this.#threadLimitMove(agentId, taskId);
    if (!move) return false;
    this.#threadLimitMoves.add(moveKey);
    let moved = false;
    const release = this.#drain.holdTaskRuntime(agentId, taskId);
    Effect.runFork(
      Effect.gen({ self: this }, function* () {
        // The task can be deleted between the check of the drain and this move.
        if (!this.#tasks.has(agentId, taskId)) return;
        const task = this.#tasks.require(agentId, taskId);
        yield* this.#endpoints.runExclusive(() => this.#applyTaskRuntime(task, move.runtime, false));
        moved = true;
        this.#appendThreadMessage(
          agentId,
          task.threadId,
          {
            id: `model-switch-${randomUUID()}`,
            author: "system",
            source: "system",
            text: sourceText(MODEL_SWITCH_TEXT["usage-limit"], { model: move.name }),
            createdAt: new Date().toISOString(),
            status: "completed",
            itemType: MODEL_SWITCH_ITEM_TYPES["usage-limit"],
          },
          "thread.model-switched",
        );
      }).pipe(
        // A failure or a defect never escapes, and the move is not tried again by itself.
        Effect.catchCause((cause) =>
          Effect.sync(() => this.#emitError("usage_limit_switch_failed", Cause.squash(cause), agentId)),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            this.#threadLimitMoves.delete(moveKey);
            release(moved);
          }),
        ),
        Effect.forkIn(this.#scope, { startImmediately: true }),
      ),
    );
    return true;
  }

  /**
   * The runtime that a task's thread moves to for a usage limit: the first model of its agent's backup
   * order that is ready as the thread would run it, and the name that the note shows. Null when the
   * thread follows its agent, no limit holds its model, or no backup is ready.
   */
  #threadLimitMove(agentId: string, taskId: string): { runtime: AgentTaskRuntime; name: string } | null {
    const agent = this.#store.get(agentId);
    if (!agent?.backupModels?.automatic || !this.#tasks.has(agentId, taskId)) return null;
    const task = this.#tasks.require(agentId, taskId);
    if (threadRuntime(this.#store.database, task.threadId) === null) return null;
    const current = agentForThread(this.#store.database, agent, task.threadId);
    if (!this.#usageLimits.holdsRuntime(current)) return null;
    const ownAccount = threadAccountOf(current);
    // A thread keeps the agent's account on the agent's provider and has the default account on another.
    const asRun = (choice: AgentModelChoice): AgentModelChoice => ({
      provider: choice.provider,
      model: choice.model,
      ...(choice.provider === agent.provider && agent.providerAccountId
        ? { providerAccountId: agent.providerAccountId }
        : {}),
    });
    const running = agentModelChoice(current);
    for (const backup of agent.backupModels.order) {
      // A thread that chose its account stays on it: only another model of that account can take over.
      if (
        ownAccount !== null &&
        (backup.provider !== current.provider ||
          (backup.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID) !== ownAccount)
      )
        continue;
      const choice = ownAccount === null ? asRun(backup) : backup;
      // A Workspace only agent cannot run a thread on another provider (`#applyTaskRuntime` refuses it).
      if (backup.provider !== agent.provider && agent.access === "workspace") continue;
      if (sameAgentModelChoice(choice, running) || !this.#usageLimitReady(choice)) continue;
      if (workspaceAccessEnforced(agent) && workspaceOnlyUnavailable(choice.provider)) continue;
      const option = this.#agentModels(choice).find(
        (candidate) => candidate.provider === choice.provider && candidate.id === choice.model,
      );
      const effort = current.reasoningEffort;
      return {
        runtime: {
          provider: choice.provider,
          model: choice.model,
          reasoningEffort:
            option && !option.supportedReasoningEfforts.includes(effort) ? option.defaultReasoningEffort : effort,
          ...(ownAccount === null ? {} : { providerAccountId: ownAccount }),
        },
        name: option?.name ?? choice.model,
      };
    }
    return null;
  }

  /**
   * Whether a ready model continues work that a usage limit stopped after it started: a backup in the
   * agent's order, or the model the agent left, once no limit holds it. The move after the turn goes
   * back to that model first, so the work goes with it (#6022).
   */
  #mayContinueStoppedWork(agentId: string): boolean {
    const returnTo = this.#store.get(agentId)?.usageLimitReturn;
    return (
      Boolean(returnTo && this.#usageLimitReady(returnTo)) ||
      this.#usageLimitBackup(agentId, true) !== undefined ||
      this.#poolBackup(agentId)
    );
  }

  /**
   * Starts the drain of each agent that a usage limit holds, with waiting work and a backup that is
   * ready now, so the drain moves it. A backup can become ready after the limit started, as when its
   * account connects or its own limit ends; nothing else reads the held queue again before the reset (#9877).
   */
  #retryHeldMoves(): void {
    for (const agent of this.#store.list())
      if (
        !this.#usageLimits.mayDrain(agent.id) &&
        this.#hasWaitingWork(agent.id) &&
        (this.#usageLimitBackup(agent.id, this.#queuedContinuation(agent.id)) !== undefined ||
          this.#poolBackup(agent.id))
      )
        this.#drain.scheduleDrain(agent.id);
    this.#refreshHeldAgents();
  }

  /**
   * Sends the runtime snapshot again while a usage limit holds an agent. A backup that became ready or
   * not ready decides whether an idle held agent shows that it waits for its limit (#12360).
   */
  #refreshHeldAgents(): void {
    if (this.#usageLimits.limitedAgents().length > 0) this.#emitRuntimeSnapshot();
  }

  /**
   * Whether the next queued work of the agent, in its chat, a task or a channel, continues work that
   * a limit stopped.
   */
  #queuedContinuation(agentId: string): boolean {
    return [null, ...this.#mailbox.queuedTaskIds(agentId), ...this.#mailbox.sideLanes(agentId, true)].some(
      (taskId) => this.#mailbox.nextQueued(agentId, taskId)?.resumeAfterUsageLimit !== undefined,
    );
  }

  /** Whether the model is ready, and no usage limit or provider error holds it. */
  #usageLimitReady(choice: AgentModelChoice): boolean {
    const limit = usageLimitOf(choice);
    return this.#modelChoiceReady(choice) && !this.#usageLimits.isLimited(limit) && !this.#usageLimits.isFailed(limit);
  }

  /**
   * Whether the provider is on and signed in, the account is connected, and the model list has the
   * model. The same check as `backupModelOption` in the settings page and the chat card.
   */
  #modelChoiceReady(choice: AgentModelChoice): boolean {
    const accountId = choice.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID;
    const provider = this.getStatus().providers?.find((status) => status.id === choice.provider);
    const accounts = provider?.accounts;
    return (
      provider !== undefined &&
      provider.off !== true &&
      provider.state === "available" &&
      (accounts === undefined
        ? accountId === DEFAULT_PROVIDER_ACCOUNT_ID
        : accounts.some((account) => account.id === accountId && account.state === "connected")) &&
      this.#agentModels(choice).some((model) => model.provider === choice.provider && model.id === choice.model)
    );
  }

  /**
   * True while a provider handover would break a running turn, task, or started delivery. It sees a
   * turn that the database still records too, as the idle check of `#applyAgentUpdate` does, so a
   * queued change waits for that turn and is not dropped as a failure.
   */
  #runtimeHandoverBusy(agentId: string): boolean {
    const threadId = this.#store.get(agentId)?.threadId;
    return (
      this.#runsTurn(agentId) ||
      this.#mailbox.hasStartedDelivery(agentId) ||
      this.#conversation.workingTaskSnapshots(agentId).length > 0 ||
      (threadId ? this.#store.database.readActiveTurnId(agentId, threadId) !== null : false)
    );
  }

  /** A queued provider change is ready to apply: the agent is idle. */
  #pendingRuntimeDue(agentId: string): boolean {
    const agent = this.#store.get(agentId);
    return Boolean(agent?.pendingRuntime) && !this.#runtimeHandoverBusy(agentId);
  }

  /** Starts `#followPendingRuntime` when the queued change is due. True when it started. */
  #startPendingRuntime(agentId: string): boolean {
    if (!this.#pendingRuntimeDue(agentId)) return false;
    Effect.runFork(
      this.#followPendingRuntime(agentId).pipe(
        // A change that is gone, applied or dropped, lets the next drain make a due usage-limit move.
        Effect.andThen((moved) =>
          Effect.sync(() => this.#drain.scheduleDrain(agentId, moved || !this.#pendingRuntimeDue(agentId))),
        ),
        Effect.forkIn(this.#scope, { startImmediately: true }),
      ),
    );
    return true;
  }

  /** Applies `pendingRuntime` once the agent is idle. True when the agent moved. */
  readonly #followPendingRuntime = Effect.fn("AgentService.followPendingRuntime")(function* (
    this: AgentService,
    agentId: string,
  ) {
    return yield* this.#endpoints
      .runExclusive(() =>
        Effect.gen({ self: this }, function* () {
          const agent = this.#store.get(agentId);
          const pending = agent?.pendingRuntime;
          if (!pending || this.#runtimeHandoverBusy(agentId) || this.#removal.deleting().has(agentId)) return false;
          yield* this.#applyAgentUpdate(
            {
              agentId,
              provider: pending.provider,
              model: pending.model,
              reasoningEffort: pending.reasoningEffort,
              providerAccountId: pending.providerAccountId ?? null,
            },
            undefined,
            "next-turn",
          );
          return true;
        }),
      )
      .pipe(
        Effect.catch((failure) =>
          Effect.gen({ self: this }, function* () {
            this.#emitError("pending_runtime_switch_failed", failure, agentId);
            // A change that fails on an idle agent, such as a provider that is now off, would fail again
            // before each turn. The agent stays on its provider, and the header stops showing the change.
            if (this.#runtimeHandoverBusy(agentId)) return false;
            // A pin that the change set for its account ends with it.
            const agent = this.#store.get(agentId);
            const stalePin =
              agent?.pinnedAccountId !== undefined &&
              agent.pinnedAccountId !== (agent.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID);
            const cleared = yield* Effect.exit(
              this.#store.updateAgent({
                agentId,
                pendingRuntime: null,
                ...(stalePin ? { pinnedAccountId: null } : {}),
              }),
            );
            if (Exit.isSuccess(cleared)) this.#emit({ type: "agents-changed", agents: this.listAgents() });
            return false;
          }),
        ),
      );
  });

  /** Makes the move of `#usageLimitMove`, if one is due. True when the agent moved. */
  readonly #followUsageLimit = Effect.fn("AgentService.followUsageLimit")(function* (
    this: AgentService,
    agentId: string,
  ) {
    return yield* this.#endpoints
      .runExclusive(() =>
        Effect.gen({ self: this }, function* () {
          const move = this.#removal.deleting().has(agentId) ? null : this.#usageLimitMove(agentId);
          if (!move) return false;
          if (move.move === "next-turn" && (yield* this.#poolMoveWaits(agentId))) {
            logger.info("A pool move waits: the agent's Claude session still runs background work.", { agentId });
            return false;
          }
          yield* this.#applyAgentUpdate(move.input, undefined, move.move);
          return true;
        }),
      )
      .pipe(
        Effect.catch((failure) =>
          Effect.sync(() => {
            this.#emitError("usage_limit_switch_failed", failure, agentId);
            return false;
          }),
        ),
      );
  });

  /** Appends a system line to the agent's own chat, outside any turn unless the line names one. */
  #appendSystemMessage(agentId: string, message: ConversationMessage, eventType: string): void {
    const database = this.#store.database;
    this.#conversation.withConversationTransaction(agentId, ({ threadId, snapshot }) => {
      snapshot.messages.push(message);
      sortConversationMessages(snapshot.messages);
      snapshot.revision = database.appendConversationMessage({
        agentId,
        threadId,
        activeTurnId: snapshot.activeTurnId,
        message,
        eventType,
      });
      return { result: undefined, snapshot };
    });
  }

  /** Appends a message to one specific thread of the agent. */
  #appendThreadMessage(agentId: string, threadId: string, message: ConversationMessage, eventType: string): void {
    const taskId = this.#tasks.taskForThread(threadId);
    const finishing =
      (taskId !== null || this.#store.get(agentId)?.threadId === threadId) &&
      this.#drain.laneFinishing(agentId, taskId);
    this.#conversation.appendThreadMessage(agentId, threadId, message, eventType, finishing);
  }

  /** A context reset keeps the result with the old turn but must not start work in the new chat. */
  #currentChatMessage(agentId: string, threadId: string, messageId: string): boolean {
    try {
      this.#store.database.readAgentHistory(agentId, threadId, { messageId, limit: 1 });
      return true;
    } catch (error) {
      if (error instanceof HistoryReferenceUnavailable) return false;
      throw error;
    }
  }

  #postAgentTaskResult(context: DeliveryContext, text: string, laterTurnId?: string): boolean {
    const mark = readSharedRoomLaunchMark(context.agentTaskRequest?.messageId);
    if (mark) {
      // The channel closes the action once.
      if (laterTurnId) return true;
      const status = this.#mailbox.getDelivery(context.delivery.id)?.delivery.status;
      this.channels.shared.actionEnded(mark, context.delivery.recipientAgentId, {
        completed: status === "completed",
        text: this.#mcp.redact(text),
      });
      return true;
    }
    // A terminal provider turn won't return again. Retry just its idempotent write once.
    // Explicit stops have their own retry path in stopLaunchedTask.
    const attempts = this.#mailbox.agentTaskStopRequested(context.delivery.id) ? 1 : 2;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        this.#tasks.postLaunchResult(context, this.#mcp.redact(text), laterTurnId);
        return true;
      } catch (error) {
        if (attempt === attempts) this.#emitError("agent_task_result_failed", error, context.delivery.recipientAgentId);
      }
    }
    return false;
  }

  /**
   * A note in the agent's chat that it left its model for a usage limit or a provider error, or went back to it. Each
   * channel whose work waits for the agent gets the same note. `spent` says that the agent left `left` because its
   * balance is spent: the agent does not go back to it by itself, so the note names it and says what to do (#7965).
   * A move to the same model on another account names the account too, as the chat header does: the model name alone
   * reads as no change (#8227). A channel has readers who do not see the provider's accounts, so its note names an
   * account only by the name the user gave it, not by its email.
   */
  #appendModelSwitchMarker(
    agent: AgentSummary,
    reason: ModelSwitchReason,
    left: AgentModelChoice | undefined,
    spent: boolean,
  ): void {
    const joined = agentModelChoice(agent);
    const accountOnly = left !== undefined && left.provider === joined.provider && left.model === joined.model;
    const name = (choice: AgentModelChoice, email: boolean) => {
      const model =
        this.#agentModels(choice).find((option) => option.provider === choice.provider && option.id === choice.model)
          ?.name ?? choice.model;
      if (!accountOnly) return model;
      const id = choice.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID;
      const account = this.getStatus()
        .providers?.find((status) => status.id === choice.provider)
        ?.accounts?.find((candidate) => candidate.id === id);
      const accountName = account?.label || (email ? account?.email : null);
      return accountName ? `${accountName} · ${model}` : model;
    };
    const note = (email: boolean) =>
      spent && left
        ? sourceText("status.agent.modelSwitchedForSpentBalance", {
            previous: name(left, email),
            model: name(joined, email),
          })
        : sourceText(MODEL_SWITCH_TEXT[reason], { model: name(joined, email) });
    const text = note(true);
    try {
      this.channels.noteModelSwitch(agent.id, note(false), MODEL_SWITCH_ITEM_TYPES[reason]);
    } catch (error) {
      this.#emitError("model_switch_marker_failed", error, agent.id);
    }
    // The note goes into the turn of the chat's next message, under its delivery's id until that turn
    // starts (`MailboxSync.syncDeliveryMessage`). A note outside that turn showed after the turn's
    // answer, which the new model wrote after the switch. A continuation and a plan step run in a turn
    // of their own, which starts after the note.
    const next = this.#mailbox.nextQueued(agent.id);
    const turnId = next && !next.resumeAfterUsageLimit && !next.planContinuation ? next.delivery.id : undefined;
    try {
      this.#appendSystemMessage(
        agent.id,
        {
          id: `model-switch-${randomUUID()}`,
          ...(turnId ? { turnId } : {}),
          author: "system",
          source: "system",
          text,
          createdAt: new Date().toISOString(),
          status: "completed",
          itemType: MODEL_SWITCH_ITEM_TYPES[reason],
        },
        "thread.model-switched",
      );
    } catch (error) {
      // The switch is stored; only its note is lost.
      this.#emitError("model_switch_marker_failed", error, agent.id);
    }
  }

  readonly setAvatar = Effect.fn("AgentService.setAvatar")(function* (
    this: AgentService,
    agentId: string,
    image: AvatarImageInput | null,
  ) {
    const agent = yield* this.#store
      .setAvatar(agentId, image)
      .pipe(Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "set avatar", cause: failure.cause })));
    this.#emit({ type: "agents-changed", agents: this.listAgents() });
    return agent;
  }).bind(this);

  refreshAgentRuntime(agentId: string): Effect.Effect<void, AgentLifecycleFailed> {
    return this.#threads.refreshAgentRuntime(agentId);
  }

  /**
   * Starts a new chat with the agent and keeps the agent. A marker goes into the agent's own thread,
   * and its provider sessions end, so the next turn starts a new session that does not see the
   * messages before the marker. The messages stay visible, and the profile, memories, workspace, and
   * browser do not change.
   */
  readonly clearAgentContext = Effect.fn("AgentService.clearAgentContext")(function* (
    this: AgentService,
    agentId: string,
    /** Queued routine runs in their own session that start in the new chat, so they do not hold it. */
    queuedRuns: readonly string[] = [],
  ) {
    // A new chat ends the automatic plan continuation of the agent's own chat.
    yield* this.#drain.endPlanContinuation(agentId, null);
    const threadId = yield* lifecycleStep("clear agent context", () => {
      requireNativeWriter(this.#store.database, agentId, null);
      const agent = this.#conversation.requireKnownAgent(agentId);
      const activeTurn =
        this.#conversation.workingSnapshot(agentId)?.activeTurnId ??
        (agent.threadId ? this.#store.database.readActiveTurnId(agentId, agent.threadId) : null);
      if (
        activeTurn ||
        this.#mailbox.hasUnfinishedDeliveryOutsideTasks(agentId, this.#tasks.oneTurnAtATime(agentId), queuedRuns) ||
        this.#threads.mainContextBusy(agent)
      ) {
        throw new ContextResetBusyError(sourceText("error.agent.waitBeforeClearContext"));
      }
      const database = this.#store.database;
      const threadId = this.#conversation.withConversationTransaction(agentId, ({ threadId, snapshot }) => {
        const last = snapshot.messages.at(-1);
        if (!last || isContextResetMarker(last)) return { result: threadId, snapshot };
        const message: ConversationMessage = {
          id: `context-reset-${randomUUID()}`,
          author: "system",
          source: "system",
          text: sourceText("status.agent.contextCleared"),
          createdAt: new Date().toISOString(),
          status: "completed",
          itemType: CONTEXT_RESET_ITEM_TYPE,
        };
        snapshot.messages.push(message);
        sortConversationMessages(snapshot.messages);
        snapshot.revision = database.appendConversationMessage({
          agentId,
          threadId,
          activeTurnId: snapshot.activeTurnId,
          message,
          eventType: "thread.context-cleared",
        });
        return { result: threadId, snapshot };
      });
      return threadId;
    });
    yield* this.#threads.endThreadContext(threadId);
    yield* this.#memoryReview.chatCleared(agentId);
  }, Effect.uninterruptible).bind(this);

  /**
   * "Delete history": deletes every message of the agent's own chat, with the mailbox copies and the
   * files that no other record uses, and ends its provider sessions, so the agent forgets the chat
   * too. No restart, sync or provider import brings a message back. The side threads, the profile,
   * memories, workspace and browser do not change. Work of the chat that still runs or waits refuses
   * it. A messaging app's conversation runs in its own thread and lane, which the chat does not show,
   * so its work does not (#11358).
   */
  readonly deleteAgentHistory = Effect.fn("AgentService.deleteAgentHistory")(function* (
    this: AgentService,
    agentId: string,
  ) {
    const busy = () => new ContextResetBusyError(sourceText("error.agent.waitBeforeDeleteHistory"));
    // `mainContextBusy` reads the running turn of the chat's own thread. A conversation that is not
    // in the messaging lane, as on a provider that runs one turn at a time, still holds the chat.
    const mainChatBusy = (agent: AgentSummary) => {
      const working = this.#conversation.workingSnapshot(agentId);
      return (
        Boolean(
          working?.activeTurnId && !(working.threadId && this.messaging.inMessagingLane(agentId, working.threadId)),
        ) ||
        this.#mailbox.hasUnfinishedDeliveryOutsideTasks(agentId, this.#tasks.oneTurnAtATime(agentId), [], false) ||
        this.#threads.mainContextBusy(agent)
      );
    };
    const target = yield* lifecycleStep("delete agent history", () => {
      const agent = this.#conversation.requireKnownAgent(agentId);
      if (mainChatBusy(agent)) throw busy();
      return agent.threadId
        ? { threadId: agent.threadId, messageIds: this.#store.database.threadMessageIds(agent.threadId) }
        : null;
    });
    if (!target) return;
    // The history goes with the automatic plan continuation of the chat.
    yield* this.#drain.endPlanContinuation(agentId, null);
    // The mailbox copies go first, as for one message: a failure after them leaves the chat as it
    // was, and a second request completes the work.
    const mailbox = yield* this.#mailbox
      .deleteShownMessages(agentId, target.messageIds)
      .pipe(
        Effect.catchTag("StoredStateFailure", ({ cause }) =>
          Effect.fail(new AgentLifecycleFailed({ operation: "delete agent history", cause })),
        ),
      );
    if (mailbox === "busy")
      return yield* new AgentLifecycleFailed({ operation: "delete agent history", cause: busy() });
    yield* lifecycleStep("delete agent history", () =>
      this.#conversation.withConversationTransaction(agentId, ({ threadId, snapshot }) => {
        // A turn or a move to another chat can start while the mailbox step waits.
        const agent = this.#conversation.requireKnownAgent(agentId);
        if (threadId !== target.threadId || snapshot.activeTurnId || mainChatBusy(agent)) throw busy();
        const revision = this.#store.database.deleteThreadHistory({ agentId, threadId });
        this.#conversation.forgetDeletedHistory(threadId);
        snapshot.messages = [];
        snapshot.revision = revision;
        return { result: undefined, snapshot };
      }),
    );
    // The chat list row loses the text of the last message too.
    yield* this.#store
      .clearPreview(agentId)
      .pipe(
        Effect.catchTag("StoredStateFailure", ({ cause }) =>
          Effect.fail(new AgentLifecycleFailed({ operation: "delete agent history", cause })),
        ),
      );
    this.#emit({ type: "agents-changed", agents: this.listAgents() });
    // "Delete history" removed the pins of the chat.
    this.#messagePins.messagesDeleted(agentId);
    yield* this.#tools.releaseDeviceSessions(target.threadId);
    yield* this.#threads.endThreadContext(target.threadId);
    yield* this.#memoryReview.chatCleared(agentId);
  }, Effect.uninterruptible).bind(this);

  /**
   * Compacts the context of the agent's own chat now, below the automatic threshold too. Only for a
   * provider that Pokebots can ask to compact, and only when no turn or queued message needs the session.
   */
  readonly compactAgentContext = Effect.fn("AgentService.compactAgentContext")(function* (
    this: AgentService,
    agentId: string,
  ) {
    const externalThreadId = yield* lifecycleStep("compact agent context", () => {
      const agent = this.#conversation.requireKnownAgent(agentId);
      const activeTurn =
        this.#conversation.workingSnapshot(agentId)?.activeTurnId ??
        (agent.threadId ? this.#store.database.readActiveTurnId(agentId, agent.threadId) : null);
      if (
        activeTurn ||
        this.#mailbox.hasUnfinishedDeliveryOutsideTasks(agentId, this.#tasks.oneTurnAtATime(agentId)) ||
        this.#threads.mainContextBusy(agent)
      )
        throw new ContextCompactRefusedError(sourceText("error.agent.waitBeforeCompactContext"));
      const session = agent.threadId
        ? this.#store.database.activeProviderSession(agent.threadId, agent.provider)
        : null;
      if (!session || !this.#compaction.reserve(agentId, session.externalSessionId, true))
        throw new ContextCompactRefusedError(sourceText("error.agent.compactContextUnavailable"));
      return session.externalSessionId;
    });
    yield* this.#compaction.request(agentId, externalThreadId);
  }, Effect.uninterruptible).bind(this);

  /** As `compactAgentContext`, for the session of one open side thread of the agent. */
  readonly compactTaskContext = Effect.fn("AgentService.compactTaskContext")(function* (
    this: AgentService,
    input: AgentTaskInput,
  ) {
    const externalThreadId = yield* lifecycleStep("compact task context", () => {
      const agent = this.#conversation.requireKnownAgent(input.agentId);
      const task = this.#tasks.requireOpen(input.agentId, input.taskId);
      const session = this.#store.database.activeProviderSession(
        task.threadId,
        agentForThread(this.#store.database, agent, task.threadId).provider,
      );
      // A compaction that still runs, or a start that the provider refused, holds the session too.
      if (
        this.#conversation.loadedExecutionSnapshot(task.threadId)?.activeTurnId ||
        this.#store.database.readActiveTurnId(agent.id, task.threadId) ||
        this.#mailbox.taskBusy(agent.id, task.taskId) ||
        (session && this.#compaction.heldThreads(agent.id).includes(session.externalSessionId))
      )
        throw new ContextCompactRefusedError(sourceText("error.agent.waitBeforeCompactContext"));
      if (!session || !this.#compaction.reserve(agent.id, session.externalSessionId, true))
        throw new ContextCompactRefusedError(sourceText("error.agent.compactContextUnavailable"));
      return session.externalSessionId;
    });
    yield* this.#compaction.request(input.agentId, externalThreadId);
  }, Effect.uninterruptible).bind(this);

  /**
   * "New conversation" in a channel: the members forget the earlier messages. The channel writes a
   * marker, and the provider session of each member's channel thread ends, so the next turn starts
   * a new session that reads only the messages after the marker. The members, the messages, and
   * the agents' own chats do not change.
   */
  readonly clearChannelContext = Effect.fn("AgentService.clearChannelContext")(function* (
    this: AgentService,
    channelId: string,
    person: { id: string; name: string },
  ) {
    yield* this.channels.clearContext(channelId, person, {
      busy: (contexts) => {
        const agents = new Map(this.#store.list().map((agent) => [agent.id, agent]));
        return contexts.some(({ agentId, threadId }) => this.#channelSessionBusy(agents.get(agentId), threadId));
      },
      end: (threadIds) =>
        Effect.forEach(threadIds, (threadId) => this.#threads.endThreadContext(threadId), { discard: true }),
    });
  }, Effect.uninterruptible).bind(this);

  /**
   * "Delete history" of a channel. Each member's channel thread holds the channel text that its turns
   * read and wrote, so its messages go as for `deleteAgentHistory`; the thread itself stays. The
   * members forget the channel, as for `clearChannelContext`.
   */
  readonly deleteChannelHistory = Effect.fn("AgentService.deleteChannelHistory")(function* (
    this: AgentService,
    channelId: string,
  ) {
    yield* this.channels.deleteHistory(channelId, {
      busy: (contexts) => {
        const agents = new Map(this.#store.list().map((agent) => [agent.id, agent]));
        return contexts.some(({ agentId, threadId }) => this.#channelSessionBusy(agents.get(agentId), threadId));
      },
      forget: (contexts) =>
        Effect.forEach(
          contexts,
          ({ agentId, threadId }) =>
            Effect.gen({ self: this }, function* () {
              // Also for a deleted agent: the channel keeps its thread until the channel goes.
              yield* channelSync(() => this.#deleteChannelThreadHistory(agentId, threadId));
              // The messages are gone, so the files that their turns used open from no other link.
              this.#turn.fileHistory.forgetThread(threadId);
              yield* this.#threads.endThreadContext(threadId);
            }),
          { discard: true },
        ),
    });
  }, Effect.uninterruptible).bind(this);

  /**
   * Deletes the messages of one member's channel thread. A loaded copy in memory loses them too,
   * so no reader shows them again.
   */
  #deleteChannelThreadHistory(agentId: string, threadId: string): void {
    const revision = this.#store.database.deleteThreadHistory({ agentId, threadId });
    this.#conversation.forgetDeletedHistory(threadId);
    const loaded = this.#conversation.loadedExecutionSnapshot(threadId);
    if (!loaded) return;
    const snapshot = { ...loaded, messages: [], revision };
    this.#conversation.setSnapshot(agentId, snapshot);
    this.#conversation.publishConversation(snapshot);
  }

  /** Whether a member's channel session runs a turn, or a compaction or a refused start holds it. */
  #channelSessionBusy(agent: AgentSummary | undefined, threadId: string): boolean {
    if (!agent) return false;
    if (
      this.#conversation.loadedExecutionSnapshot(threadId)?.activeTurnId ||
      this.#store.database.readActiveTurnId(agent.id, threadId)
    )
      return true;
    const session = this.#store.database.activeProviderSession(threadId, agent.provider);
    return session !== null && this.#compaction.heldThreads(agent.id).includes(session.externalSessionId);
  }

  /**
   * Compacts the channel session of each member now, as `compactAgentContext` does for an agent's
   * own chat. A member with no session, or with a provider that Pokebots cannot ask to compact, is
   * skipped; when no member can compact, the request fails.
   */
  readonly compactChannelContext = Effect.fn("AgentService.compactChannelContext")(function* (
    this: AgentService,
    channelId: string,
  ) {
    const contexts = yield* this.channels.compactTargets(channelId);
    // A provider process stops after some minutes with no turn, and only its process compacts a session.
    // It starts again as for a turn; a process that a turn would replace is not touched. A busy channel
    // refuses first, and a provider whose last process could not compact on request does not start.
    const { agents: members, candidates: found } = yield* lifecycleStep("find channel compact members", () =>
      this.#channelCompactCandidates(contexts),
    );
    const stoppedMembers = [...new Set(found.map(({ agentId }) => members.get(agentId)))].filter(
      (agent): agent is AgentSummary =>
        agent !== undefined &&
        this.#mayCompactOnRequest(agent) &&
        !this.#providers.agentClientRunning(agent) &&
        this.#providers.agentClientCurrent(agent),
    );
    yield* Effect.forEach(
      stoppedMembers,
      (agent) =>
        this.#providers.ensureAgentClient(agent).pipe(
          Effect.asVoid,
          Effect.catch(() =>
            Effect.sync(() =>
              logger.warn("A channel member's provider did not start to compact.", { agentId: agent.id }),
            ),
          ),
        ),
      { discard: true },
    );
    const sessions = yield* lifecycleStep("compact channel context", () => {
      // Again: a turn can start while a process starts.
      const { agents, candidates } = this.#channelCompactCandidates(contexts);
      const reserved = candidates.filter(({ agentId, externalSessionId }) =>
        this.#compaction.reserve(agentId, externalSessionId, true),
      );
      if (!reserved.length) throw new ContextCompactRefusedError(this.#channelCompactRefusal(candidates, agents));
      return reserved;
    });
    yield* Effect.forEach(
      sessions,
      ({ agentId, externalSessionId }) => this.#compaction.request(agentId, externalSessionId),
      // Each session compacts on its own; one at a time, a large channel would wait minutes.
      { discard: true, concurrency: "unbounded" },
    );
  }, Effect.uninterruptible).bind(this);

  /** The members' channel sessions that can compact. Throws while one of them is busy. */
  #channelCompactCandidates(contexts: ReadonlyArray<{ agentId: string; threadId: string }>): {
    agents: Map<string, AgentSummary>;
    candidates: Array<{ agentId: string; threadId: string; externalSessionId: string }>;
  } {
    const agents = new Map(this.#store.list().map((agent) => [agent.id, agent]));
    const candidates = contexts.flatMap(({ agentId, threadId }) => {
      const agent = agents.get(agentId);
      const session = agent ? this.#store.database.activeProviderSession(threadId, agent.provider) : null;
      return agent && session ? [{ agentId, threadId, externalSessionId: session.externalSessionId }] : [];
    });
    if (candidates.some(({ agentId, threadId }) => this.#channelSessionBusy(agents.get(agentId), threadId)))
      throw new ContextCompactRefusedError(sourceText("error.backend.channelWaitBeforeCompact"));
    return { agents, candidates };
  }

  /**
   * Why no member of a channel compacts. A member with no session has nothing to compact yet. A member
   * whose provider compacts by itself, or not at all, cannot compact on request. A provider that
   * never started can, so it gets the general refusal.
   */
  #channelCompactRefusal(
    candidates: ReadonlyArray<{ agentId: string }>,
    agents: ReadonlyMap<string, AgentSummary>,
  ): string {
    if (!candidates.length) return sourceText("error.backend.channelCompactNoSession");
    const onRequest = candidates.some(({ agentId }) => {
      const agent = agents.get(agentId);
      return agent !== undefined && this.#mayCompactOnRequest(agent);
    });
    return sourceText(
      onRequest ? "error.backend.channelCompactUnavailable" : "error.backend.channelCompactNotSupported",
    );
  }

  /** False when the last process of the agent's provider could not compact on request. */
  #mayCompactOnRequest(agent: AgentSummary): boolean {
    const mode = this.#providers.lastCompactionMode(agent);
    return mode === undefined || compactsOnRequest(mode);
  }

  /**
   * The new chat that the agent asked for with `start_new_chat`. The drain calls it when the agent's
   * own chat has nothing to start. A turn of a task or a compaction can still run; the request then
   * waits for the next drain, unless a turn in the agent's own chat starts first. Queued routine runs in
   * their own session do not end it: it starts before them, and their answers stay above its marker.
   * The user can turn the setting off while the request waits.
   *
   * The new chat closes the Claude session, and the background subagents and commands of that session
   * end with it (#10743). So the request also waits for them: when the work ends, Claude answers its
   * result in a turn of its own, and the drain after that turn starts the new chat. "New chat" from
   * the user does not wait: a background command such as a dev server can run without end.
   */
  #startRequestedNewChat(agentId: string, queuedRuns: readonly string[] = []): Effect.Effect<void> {
    if (!this.#requestedNewChats.has(agentId)) return Effect.void;
    const agent = this.#store.get(agentId);
    if (!agent || !agentNewChatAllowed(agent, this.#store.agentDefaults())) {
      this.#requestedNewChats.delete(agentId);
      return Effect.void;
    }
    const startNewChat = this.clearAgentContext(agentId, queuedRuns).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          this.#requestedNewChats.delete(agentId);
          logger.info(`Agent ${agentId} started a new chat.`);
        }),
      ),
      Effect.catch((failure) =>
        Effect.sync(() => {
          if (failure.cause instanceof ContextResetBusyError) return;
          this.#requestedNewChats.delete(agentId);
          this.#emitError("agent_new_chat_failed", failure.cause, agentId);
        }),
      ),
    );
    return this.#threads
      .mainRunsBackgroundWork(agent)
      .pipe(Effect.flatMap((background) => (background ? Effect.void : startNewChat)));
  }

  resolveChannelImage(channelId: string): ChannelImageFile | null {
    if (!this.channels.store.exists(channelId)) return null;
    return this.channels.images.resolve(this.channels.store.get(channelId));
  }

  resolveAvatar(agentId: string): { path: string; mimeType: AvatarImageInput["mimeType"]; version: string } | null {
    return this.#store.resolveAvatar(agentId);
  }

  resolveSharedFile(
    inputPath: string,
    options?: { allowDirectory?: boolean; followLinks?: boolean },
  ): Effect.Effect<ResolvedSharedFile, AgentLifecycleFailed> {
    return resolveSharedFile(this.#store.sharedRoot, inputPath, options).pipe(
      Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "resolveSharedFile", cause: failure.cause })),
    );
  }

  /** A file a remote member asks for. It must be inside the agent's workspace. */
  readonly resolveWorkspaceFile = Effect.fn("AgentService.resolveWorkspaceFile")(function* (
    this: AgentService,
    agentId: string,
    inputPath: string,
  ) {
    const agent = yield* lifecycleStep("find workspace agent", () => this.#agentForFile(agentId));
    return yield* resolveWorkspaceFile(agent, inputPath).pipe(
      Effect.mapError(
        (failure) => new AgentLifecycleFailed({ operation: "resolve workspace file", cause: failure.cause }),
      ),
    );
  }).bind(this);

  /**
   * The local user can open files outside a workspace when access is unrestricted, and in the agent's
   * added folders in Workspace only. `exactPath` does not use a file with the same name from the thread's
   * tool history or an added folder, so an inline image shows no older file.
   */
  readonly resolveLocalWorkspaceFile = Effect.fn("AgentService.resolveLocalWorkspaceFile")(function* (
    this: AgentService,
    agentId: string,
    inputPath: string,
    options: { exactPath?: boolean } = {},
  ) {
    const agent = yield* lifecycleStep("find workspace agent", () => this.#agentForFile(agentId));
    return yield* resolveWorkspaceFile(agent, inputPath, {
      ...localWorkspaceAccess(agent),
      ...(options.exactPath
        ? { exactPath: true }
        : {
            fileHistory: this.#turn.fileHistory.paths(agent.id, agent.threadId),
            workFolders: this.#turn.fileHistory.folders(agent.id, agent.threadId),
          }),
    }).pipe(
      Effect.mapError(
        (failure) => new AgentLifecycleFailed({ operation: "resolve local workspace file", cause: failure.cause }),
      ),
    );
  }).bind(this);

  /** A folder a remote member asks for. It must be inside the agent's workspace. */
  readonly listWorkspaceDirectory = Effect.fn("AgentService.listWorkspaceDirectory")(function* (
    this: AgentService,
    agentId: string,
    inputPath: string,
  ) {
    const agent = yield* lifecycleStep("find workspace agent", () => this.#agentForFile(agentId));
    return yield* listWorkspaceDirectory(agent, inputPath).pipe(
      Effect.mapError(
        (failure) => new AgentLifecycleFailed({ operation: "list workspace directory", cause: failure.cause }),
      ),
    );
  }).bind(this);

  /** The local user can list the same folders as {@link resolveLocalWorkspaceFile} opens. */
  readonly listLocalWorkspaceDirectory = Effect.fn("AgentService.listLocalWorkspaceDirectory")(function* (
    this: AgentService,
    agentId: string,
    inputPath: string,
  ) {
    const agent = yield* lifecycleStep("find workspace agent", () => this.#agentForFile(agentId));
    return yield* listWorkspaceDirectory(agent, inputPath, localWorkspaceAccess(agent)).pipe(
      Effect.mapError(
        (failure) => new AgentLifecycleFailed({ operation: "list local workspace directory", cause: failure.cause }),
      ),
    );
  }).bind(this);

  #agentForFile(agentId: string): AgentSummary {
    const agent = this.#store.get(agentId);
    if (!agent) throw new Error(sourceText("error.agent.unknown", { id: agentId }));
    return agent;
  }

  ensureAgentDeletable(agentId: string): Effect.Effect<void, AgentLifecycleFailed> {
    return this.#removal
      .ensureDeletable(agentId)
      .pipe(Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "deleteAgent", cause: failure.cause })));
  }

  deleteAgent(agentId: string): Effect.Effect<void, AgentLifecycleFailed> {
    return Effect.sync(() => this.#planContinuation.cancel(agentId)).pipe(
      Effect.andThen(this.#removal.delete(agentId)),
      Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "deleteAgent", cause: failure.cause })),
    );
  }

  deleteChannel(channelId: string): Effect.Effect<void, AgentLifecycleFailed> {
    return this.channels
      .deleteChannel(channelId)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "deleteChannel", cause: failure.cause })),
      );
  }

  /**
   * `heldRoutines`: routines due while a restart waited run once.
   * `continueTurns`: the turns that the restart stopped continue, after a restart into an update.
   * `rosterLoaded` runs when the agents are restored. The steps after it do not change the roster.
   * `beforeProviderStart` runs just before the providers start, which read the MCP entries when they spawn.
   */
  readonly initialize = Effect.fn("AgentService.initialize")(function* (
    this: AgentService,
    options: {
      heldRoutines?: RoutineHoldWindow | undefined;
      continueTurns?: boolean | AgentResume | undefined;
      rosterLoaded?: Effect.Effect<void> | undefined;
      beforeProviderStart?: Effect.Effect<void> | undefined;
    } = {},
  ) {
    this.#stopping = false;
    // The first agent list of each client waits for these steps, so a slow start names its step.
    const startedAt = Math.round(performance.now());
    const steps: Record<string, number> = {};
    let stepAt = performance.now();
    const step = (name: string) => {
      const now = performance.now();
      steps[name] = Math.round(now - stepAt);
      stepAt = now;
    };
    yield* this.#store
      .initialize()
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "initialize agent store", cause: failure.cause }),
        ),
      );
    step("store");
    yield* this.#mailbox
      .initialize()
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "initialize mailbox", cause: failure.cause }),
        ),
      );
    step("mailbox");
    // Before any drain, so an agent does not go back to a model that its plan still refuses.
    yield* this.#usageLimits.restore();
    yield* lifecycleStep("restore channel links", () => {
      // Before any drain. A conversation whose thread is also the agent's own chat (#2120) runs its turns
      // there, and a provider that runs one turn at a time keeps one queue: both keep the own chat's lane.
      const ownChatLinks = new Set(
        this.#store.list().flatMap((agent) => {
          const link = agent.threadId ? this.messaging.store.linkForThread(agent.threadId) : null;
          return link ? [link.linkId] : [];
        }),
      );
      this.#mailbox.useMessagingLane((agentId, linkId) => {
        const provider = this.#store.providerOf(agentId);
        return !ownChatLinks.has(linkId) && provider !== undefined && agentProviderDescriptor(provider).concurrentTurns;
      });
      this.#mcp.migrateCatalogRows();
      this.channels.restoreDeliveryLinks();
      this.channels.removeDeletedMembers(new Set(this.#store.list().map((agent) => agent.id)));
    });
    step("channelLinks");
    yield* this.#threads
      .reconcileProviderSessionFiles()
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "reconcile provider sessions", cause: failure.cause }),
        ),
      );
    step("sessionFiles");
    yield* this.#codingJobs
      .recover(this.listAgents())
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "recover remote coding jobs", cause: failure.cause }),
        ),
      );
    step("codingJobs");
    // Before the recovery, which must leave the adopted turns open.
    const adopted = yield* this.#handoff.adopt();
    if (adopted.length > 0) yield* this.#mcp.startProxy();
    yield* lifecycleStep("recover agent state", () => {
      step("runnerTurns");
      // Before the recovery loads a chat, so no loaded copy has the old senders.
      this.#repairThreadOwnership();
      step("threadOwners");
      this.#boot.recoverPersistedTurns(
        options.continueTurns === true ? openTurnsResume() : options.continueTurns || undefined,
        adopted,
      );
      step("openTurns");
      this.#hostedSites.restore();
      // Before the timer reads the due routines, so an agent hidden by an earlier version starts none.
      const paused = this.#routines.pauseForAgentsHiddenBeforeWork();
      if (paused > 0)
        logger.info("Routines of agents hidden by an earlier version were turned off.", { count: paused });
      this.#routines.skipMissed(new Date(), options.heldRoutines);
      this.#channelRoutines.skipMissed(new Date(), options.heldRoutines);
      step("routines");
      this.#initialized = true;
      this.#memoryHold.start();
    });
    logger.info("The agents are loaded.", { startedAt, ms: Math.round(performance.now()) - startedAt, steps });
    if (options.rosterLoaded) yield* options.rosterLoaded;
    if (options.beforeProviderStart) yield* options.beforeProviderStart;
    yield* this.#providers
      .start()
      .pipe(Effect.mapError((error) => new AgentLifecycleFailed({ operation: "start providers", cause: error.cause })));
    yield* lifecycleStep("publish queues", () => {
      for (const agent of this.#store.list()) this.#mailboxSync.emitQueue(agent.id);
    });
    yield* this.#routines
      .resumePendingRuns()
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "resume agent routines", cause: failure.cause }),
        ),
      );
    yield* this.#channelRoutines
      .resumePendingRuns()
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "resume channel routines", cause: failure.cause }),
        ),
      );
    yield* lifecycleStep("arm routines", () => {
      this.#channelRoutines.reconcileAll();
      this.#routineTimer.arm();
      this.#waitCheckins.start();
    });
    Effect.runFork(this.#backfillTaskTitles().pipe(Effect.forkIn(this.#scope)));
  }).bind(this);

  setPreferredProvider(
    provider: AgentProvider,
    model: AgentModelId | null = null,
  ): Effect.Effect<void, AgentLifecycleFailed> {
    return this.#providers.setPreferredProvider(provider, this.#initialized, model);
  }

  ensureProvider(provider: AgentProvider): Effect.Effect<void, AgentLifecycleFailed> {
    return this.#providers
      .ensureProvider(provider)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "ensureProvider", cause: failure.cause })),
      );
  }

  setProviderOn(provider: AgentProvider, on: boolean): Effect.Effect<AgentStatus, AgentLifecycleFailed> {
    // Turning on can activate models, which takes this same lock. Only off holds it.
    const change = () => this.#providers.setProviderOn(provider, on);
    return this.#providerUseChanges
      .withPermit(on ? change() : this.#endpoints.runExclusive(change))
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "setProviderOn", cause: failure.cause })),
      );
  }

  refreshProviders(options: { automatic: boolean }): Effect.Effect<AgentStatus, AgentLifecycleFailed> {
    return this.#providers
      .refreshProviders(options)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "refreshProviders", cause: failure.cause })),
      );
  }

  refreshProvider(provider: AgentProvider): Effect.Effect<AgentStatus, AgentLifecycleFailed> {
    return this.#providers
      .refreshProvider(provider)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "refreshProvider", cause: failure.cause })),
      );
  }

  /** See `ProviderRuntime.spawnSettingsChanged`. */
  providerSpawnSettingsChanged(provider: AgentProvider): Effect.Effect<AgentStatus, AgentLifecycleFailed> {
    return this.#providers
      .spawnSettingsChanged(provider)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "providerSpawnSettingsChanged", cause: failure.cause }),
        ),
      );
  }

  /** See `ProviderRuntime.restartProviderWhenIdle`. */
  restartProvider(provider: AgentProvider): Effect.Effect<AgentStatus, AgentLifecycleFailed> {
    return this.#providers
      .restartProviderWhenIdle(provider)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "restartProvider", cause: failure.cause })),
      );
  }

  /** See `ProviderRuntime.chooseInstalledCli`. */
  chooseInstalledCli(provider: AgentProvider, installed: boolean): Effect.Effect<AgentStatus, AgentLifecycleFailed> {
    return this.#providers
      .chooseInstalledCli(provider, installed)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "chooseInstalledCli", cause: failure.cause }),
        ),
      );
  }

  cancelProviderRestart(provider: AgentProvider): AgentStatus {
    return this.#providers.cancelProviderRestart(provider);
  }

  /** `region`: the site of the account, for a provider that has more than one (Kimi). */
  connectProvider(
    provider: AgentProvider,
    openExternal: (url: string) => Promise<void>,
    region: SignInRegion = "global",
  ): Effect.Effect<AgentStatus, AgentLifecycleFailed> {
    return this.#providers
      .connectProvider(provider, openExternal, region)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "connectProvider", cause: failure.cause })),
      );
  }

  /** See `ProviderRuntime.connectProviderAccount`. */
  connectProviderAccount(
    provider: AgentProvider,
    accountId: string | null,
    openExternal: (url: string) => Promise<void>,
  ): Effect.Effect<AgentStatus, AgentLifecycleFailed> {
    return this.#providers
      .connectProviderAccount(provider, accountId, openExternal)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "connectProviderAccount", cause: failure.cause }),
        ),
      );
  }

  /** See `ProviderRuntime.startProviderAccountCodeLogin`. */
  startProviderAccountCodeLogin(
    provider: AgentProvider,
    accountId: string | null,
  ): Effect.Effect<ProviderAccountCodeLoginStart, AgentLifecycleFailed> {
    return this.#providers
      .startProviderAccountCodeLogin(provider, accountId)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "connectProviderAccount", cause: failure.cause }),
        ),
      );
  }

  /** See `ProviderRuntime.submitProviderAccountCodeLogin`. */
  submitProviderAccountCodeLogin(provider: AgentProvider, accountId: string, code: string): void {
    this.#providers.submitProviderAccountCodeLogin(provider, accountId, code);
  }

  /** See `ProviderRuntime.providerAccountCodeLoginStatus`. */
  providerAccountCodeLoginStatus(provider: AgentProvider, accountId: string): ProviderAccountCodeLoginStatus {
    return this.#providers.providerAccountCodeLoginStatus(provider, accountId);
  }

  /** See `ProviderRuntime.connectProviderAccountKey`. */
  connectProviderAccountKey(
    provider: AgentProvider,
    accountId: string | null,
    key: string,
  ): Effect.Effect<AgentStatus, AgentLifecycleFailed> {
    return this.#providers
      .connectProviderAccountKey(provider, accountId, key)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "connectProviderAccount", cause: failure.cause }),
        ),
      );
  }

  /** See `ProviderRuntime.signInProviderAccountOnHost`. */
  signInProviderAccountOnHost(
    provider: AgentProvider,
    accountId: string | null,
    openPage: (url: string) => Promise<void>,
    atHost = false,
  ): Effect.Effect<void, AgentLifecycleFailed> {
    return this.#providers
      .signInProviderAccountOnHost(provider, accountId, openPage, atHost)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "signInProviderAccountOnHost", cause: failure.cause }),
        ),
      );
  }

  /** See `ProviderRuntime.cancelProviderAccountSignIn`. */
  cancelProviderAccountSignIn(
    provider: AgentProvider,
    accountId: string,
  ): Effect.Effect<AgentStatus, AgentLifecycleFailed> {
    return this.#providers
      .cancelProviderAccountSignIn(provider, accountId)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "cancelProviderAccountSignIn", cause: failure.cause }),
        ),
      );
  }

  renameProviderAccount(
    provider: AgentProvider,
    accountId: string,
    label: string | null,
  ): Effect.Effect<AgentStatus, AgentLifecycleFailed> {
    return this.#providers
      .renameProviderAccount(provider, accountId, label)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "renameProviderAccount", cause: failure.cause }),
        ),
      );
  }

  /**
   * Turns the pool of a provider's accounts on or off. The provider's agents move to the pool's
   * account before their next work.
   */
  setProviderAccountPool(
    provider: AgentProvider,
    enabled: boolean,
    leftOut: readonly string[],
  ): Effect.Effect<AgentStatus, AgentLifecycleFailed> {
    return this.#providers.setProviderAccountPool(provider, enabled, leftOut).pipe(
      Effect.map(() => {
        this.#poolReads.delete(provider);
        this.#refreshPoolInUse(provider);
        if (enabled) this.#readPoolWhenStale(provider);
        return this.getStatus();
      }),
      Effect.mapError(
        (failure) => new AgentLifecycleFailed({ operation: "setProviderAccountPool", cause: failure.cause }),
      ),
    );
  }

  /** The usage reset credits of each connected account of a provider. An account that has no count is left out. */
  providerUsageResets(provider: AgentProvider): Effect.Effect<ProviderUsageResets[]> {
    return this.#providers.usageResets(provider);
  }

  /** Spends one usage reset credit of an account. A reset ends the usage limit that holds its agents. */
  readonly resetProviderUsage = Effect.fn("AgentService.resetProviderUsage")(function* (
    this: AgentService,
    provider: AgentProvider,
    accountId: string,
  ) {
    const outcome = yield* this.#providers
      .resetUsage(provider, accountId)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "resetProviderUsage", cause: failure.cause }),
        ),
      );
    // `nothingToReset` says that no limit of the account is spent, so a hold on it is out of date too.
    if (outcome === "reset" || outcome === "nothingToReset")
      yield* this.#usageLimits.accountReset(provider, accountId === DEFAULT_PROVIDER_ACCOUNT_ID ? null : accountId);
    return outcome;
  }).bind(this);

  /**
   * Moves the account's agents to the provider's own sign-in, then removes the account and its
   * credentials. Refused while one of those agents has work, as a provider change is, or while a side
   * thread that chose the account has work. An idle one keeps its choice, and its next turn asks the
   * person for another account.
   */
  removeProviderAccount(provider: AgentProvider, accountId: string): Effect.Effect<AgentStatus, AgentLifecycleFailed> {
    return this.#endpoints
      .runExclusive(() =>
        Effect.gen({ self: this }, function* () {
          const agents = this.#store
            .list()
            .filter((agent) => providerForAgent(agent) === provider && agentProviderAccount(agent) === accountId);
          yield* lifecycleStep("check provider account", () => {
            if (agents.some((agent) => this.#runsTurn(agent.id) || this.#mailbox.hasUnfinishedDelivery(agent.id)))
              throw new Error(sourceText("error.provider.accountInUse"));
            for (const agent of this.#store.list())
              for (const taskId of this.#tasks.openTaskIds(agent.id)) {
                const task = this.#tasks.require(agent.id, taskId);
                if (task.runtime?.provider !== provider || task.runtime.providerAccountId !== accountId) continue;
                if (this.#taskRuntimeBusy(task) || this.#mailbox.nextQueued(agent.id, taskId))
                  throw new Error(sourceText("error.provider.accountInUse"));
              }
          });
          for (const agent of agents)
            yield* this.#applyAgentUpdate({
              agentId: agent.id,
              providerAccountId: null,
              ...this.#modelForAccount({ ...agent, provider }, undefined),
            });
          // A queued change to the account moves to the provider's own sign-in too, so it does not fail
          // before the next turn. The running turn does not use the account, so it can continue.
          const queued = this.#store
            .list()
            .filter(
              (agent) =>
                agent.pendingRuntime?.provider === provider && agentProviderAccount(agent.pendingRuntime) === accountId,
            );
          for (const agent of queued)
            if (agent.pendingRuntime)
              yield* this.#store.updateAgent({
                agentId: agent.id,
                pendingRuntime: {
                  ...agent.pendingRuntime,
                  providerAccountId: undefined,
                  ...this.#modelForAccount(agent.pendingRuntime, undefined),
                },
              });
          if (queued.length > 0) this.#emit({ type: "agents-changed", agents: this.listAgents() });
          return yield* this.#providers.removeProviderAccount(provider, accountId);
        }),
      )
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "removeProviderAccount", cause: failure.cause }),
        ),
      );
  }

  /** Signs the provider's own sign-in out. Its agents keep it and wait until it connects again. */
  signOutProvider(provider: AgentProvider): Effect.Effect<AgentStatus, AgentLifecycleFailed> {
    return this.#providers
      .signOutProvider(provider)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "signOutProvider", cause: failure.cause })),
      );
  }

  /** See `ProviderRuntime.signInProviderOnHost`. */
  signInProviderOnHost(
    provider: AgentProvider,
    openPage: (url: string) => Promise<void>,
    atHost = false,
  ): Effect.Effect<void, AgentLifecycleFailed> {
    return this.#providers
      .signInProviderOnHost(provider, openPage, atHost)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "signInProviderOnHost", cause: failure.cause }),
        ),
      );
  }

  cancelProviderSignIn(provider: AgentProvider): Effect.Effect<AgentStatus, AgentLifecycleFailed> {
    return this.#providers
      .cancelProviderSignIn(provider)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "cancelProviderSignIn", cause: failure.cause }),
        ),
      );
  }

  startProviderCodeLogin(provider: AgentProvider): Effect.Effect<ProviderCodeLoginStart, AgentLifecycleFailed> {
    return this.#providers
      .startProviderCodeLogin(provider)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "startProviderCodeLogin", cause: failure.cause }),
        ),
      );
  }

  /** Saves an OpenAI API key as Codex's login and restarts Codex on it, as a changed key does. */
  signInCodexWithApiKey(apiKey: string): Effect.Effect<AgentStatus, AgentLifecycleFailed> {
    return this.changeProviderCredential("codex", () =>
      this.#providers
        .saveCodexApiKey(apiKey)
        .pipe(
          Effect.mapError(
            (failure) => new AgentLifecycleFailed({ operation: "signInCodexWithApiKey", cause: failure.cause }),
          ),
        ),
    );
  }

  submitProviderCodeLogin(provider: AgentProvider, code: string): AgentStatus {
    return this.#providers.submitProviderCodeLogin(provider, code);
  }

  cancelProviderCodeLogin(provider: AgentProvider): Effect.Effect<AgentStatus, AgentLifecycleFailed> {
    return this.#providers
      .cancelProviderCodeLogin(provider)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "cancelProviderCodeLogin", cause: failure.cause }),
        ),
      );
  }

  /**
   * A stored key serves the provider's own sign-in, and Claude's key also its own account, so a new or
   * removed key ends the limits that hold those agents: they were the old credential's. A limit of the
   * new one holds them again at its first refused turn. Claude's own sign-in uses the key only when it
   * has no claude.ai login, so the limits of that plan stay. A saved Claude key gets its account; a
   * removed one takes its account away, and its agents go back to the provider's own sign-in.
   */
  changeProviderCredential(
    provider: AgentProvider,
    change: () => Effect.Effect<void, AgentLifecycleFailed>,
  ): Effect.Effect<AgentStatus, AgentLifecycleFailed> {
    let usedKey = provider !== "claude";
    return this.#providers
      .changeProviderCredential(provider, () =>
        Effect.suspend(() => {
          usedKey ||= this.#providers.ownSignInUsesKey(provider);
          return change();
        }).pipe(toProviderOperationFailed),
      )
      .pipe(
        Effect.tap(() =>
          usedKey || this.#providers.ownSignInUsesKey(provider)
            ? this.#usageLimits.accountReset(provider, null)
            : Effect.void,
        ),
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "changeProviderCredential", cause: failure.cause }),
        ),
        Effect.flatMap((status) => (provider === "claude" ? this.#claudeKeyChanged() : Effect.succeed(status))),
      );
  }

  /**
   * `changeProviderCredential` for a removed key. Claude's key account goes first, with the idle check
   * of any removed account, so that a refusal keeps the key: an agent left on the account without its
   * key could not run a turn. The key change refuses while the provider is busy, so that is checked
   * before the account goes too.
   */
  clearProviderCredential(
    provider: AgentProvider,
    clear: () => Effect.Effect<void, AgentLifecycleFailed>,
  ): Effect.Effect<AgentStatus, AgentLifecycleFailed> {
    return Effect.suspend(() => {
      if (provider !== "claude" || !this.#providers.hasProviderAccount(provider, CLAUDE_API_KEY_ACCOUNT_ID))
        return Effect.void;
      if (this.#isProviderBusy(provider))
        return Effect.fail(
          new AgentLifecycleFailed({
            operation: "changeProviderCredential",
            cause: new Error(sourceText("error.provider.cliBusyRetry", { provider: providerLabel(provider) })),
          }),
        );
      return this.removeProviderAccount(provider, CLAUDE_API_KEY_ACCOUNT_ID);
    }).pipe(Effect.andThen(this.changeProviderCredential(provider, clear)));
  }

  readonly #claudeKeyChanged = Effect.fn("AgentService.claudeKeyChanged")(function* (this: AgentService) {
    const status = this.#providers.hasProviderKey("claude")
      ? yield* this.#providers.providerKeyChanged("claude")
      : this.#providers.hasProviderAccount("claude", CLAUDE_API_KEY_ACCOUNT_ID)
        ? yield* this.removeProviderAccount("claude", CLAUDE_API_KEY_ACCOUNT_ID)
        : this.#providers.status();
    // After the removal, so that the released work starts on the provider's own sign-in.
    yield* this.#usageLimits.accountReset("claude", CLAUDE_API_KEY_ACCOUNT_ID);
    return status;
  });

  updateProviderCli(
    provider: AgentProvider,
    install: () => Effect.Effect<string, AgentLifecycleFailed>,
    signal: AbortSignal,
    onWait: () => void,
  ): Effect.Effect<AgentStatus, AgentLifecycleFailed> {
    return this.#providers
      .updateProviderCli(provider, () => install().pipe(toProviderOperationFailed), signal, onWait)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "updateProviderCli", cause: failure.cause }),
        ),
      );
  }

  /** Restarts OpenCode or Pi so a saved or removed endpoint reaches it. Reports why, if it did not. */
  reloadCustomProviderConfig(
    harness: CustomProviderHarness,
  ): Effect.Effect<CustomProviderRestart, AgentLifecycleFailed> {
    return this.#providers.reloadCustomProviderConfig(harness);
  }

  /**
   * Starts the harness that an endpoint moved to, when agents wait for it. They move when it
   * activates, and until then they stay on a harness that no longer lists the endpoint. The start is
   * not awaited: a save does not wait for model discovery. A start that fails is reported, and the
   * agents then move to a model that their harness lists.
   */
  startHarnessForMovedAgents(harness: CustomProviderHarness): Effect.Effect<void> {
    return Effect.suspend(() =>
      this.#endpoints.waitsForHarness(harness)
        ? this.#providers.ensureProvider(harness).pipe(
            Effect.catch((failure) =>
              Effect.sync(() => this.#emitError("agent_model_fallback_failed", failure.cause)).pipe(
                Effect.andThen(this.#endpoints.abandonMovesTo(harness)),
              ),
            ),
            Effect.forkIn(this.#scope),
            Effect.asVoid,
          )
        : Effect.void,
    );
  }

  /** Replaces the custom agents' router so a saved or removed agent reaches it. Reports why, if it did not. */
  reloadCustomAgents(): Effect.Effect<CustomProviderRestart, AgentLifecycleFailed> {
    return this.#providers
      .reloadCustomAgents()
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "reloadCustomAgents", cause: failure.cause }),
        ),
      );
  }

  withCustomAgentRuntimeRemoval<T>(
    _customAgentIds: readonly string[],
    operation: () => Effect.Effect<T, AgentLifecycleFailed>,
  ): Effect.Effect<T, AgentLifecycleFailed> {
    return this.#providers
      .withCustomAgentRuntimeRemoval(() => operation().pipe(toProviderOperationFailed))
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "removeCustomAgentRuntime", cause: failure.cause }),
        ),
      );
  }

  /** See `ProviderRuntime.customAgentUsage`. */
  customAgentUsage() {
    return this.#providers.customAgentUsage();
  }

  /** See `CustomEndpoints.saveCustomAgent`. */
  saveCustomAgent<T>(persist: () => Effect.Effect<T, AgentLifecycleFailed>): Effect.Effect<T, AgentLifecycleFailed> {
    return this.#endpoints
      .saveCustomAgent(() => persist().pipe(toEndpointChangeFailed))
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "saveCustomAgent", cause: failure.cause })),
      );
  }

  /** See `CustomEndpoints.removeCustomAgent`: the agents on it move to another provider first. */
  removeCustomAgent<T>(
    customAgentId: string,
    persist: () => Effect.Effect<T, AgentLifecycleFailed>,
  ): Effect.Effect<T, AgentLifecycleFailed> {
    return this.#endpoints
      .removeCustomAgent(customAgentId, () => persist().pipe(toEndpointChangeFailed))
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "removeCustomAgent", cause: failure.cause }),
        ),
      );
  }

  /** See `CustomEndpoints.save`: the exclusion of the id being saved and the caller's file write. */
  saveCustomProvider<T>(
    providerId: string,
    harness: CustomProviderHarness,
    persist: () => Effect.Effect<T, AgentLifecycleFailed>,
  ): Effect.Effect<T, AgentLifecycleFailed> {
    return this.#endpoints
      .save(providerId, harness, () => persist().pipe(toEndpointChangeFailed))
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "saveCustomProvider", cause: failure.cause }),
        ),
      );
  }

  /** See `CustomEndpoints.update`: the agents on removed models, the exclusion, and the file write. */
  updateCustomProvider<T>(
    providerId: string,
    harness: CustomProviderHarness,
    removedModelIds: readonly string[],
    persist: () => Effect.Effect<T, AgentLifecycleFailed>,
  ): Effect.Effect<T, AgentLifecycleFailed> {
    return this.#endpoints
      .update(providerId, harness, removedModelIds, () => persist().pipe(toEndpointChangeFailed))
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "updateCustomProvider", cause: failure.cause }),
        ),
      );
  }

  /** See `CustomEndpoints.remove`: the exclusion, the agents that were on it, and the file write. */
  removeCustomProvider<T>(
    providerId: string,
    persist: () => Effect.Effect<T, AgentLifecycleFailed>,
  ): Effect.Effect<T, AgentLifecycleFailed> {
    return this.#endpoints
      .remove(providerId, () => persist().pipe(toEndpointChangeFailed))
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "removeCustomProvider", cause: failure.cause }),
        ),
      );
  }

  #isProviderBusy(provider: AgentProvider, exceptDeliveryId?: string): boolean {
    return (
      this.#profileClients.usesProvider(provider) ||
      this.#drain.hasStartingDeliveries(provider, { exceptDeliveryId }) ||
      this.#runsProviderTurn(provider)
    );
  }

  /** A main chat and several side threads of one agent can use different providers at once. */
  #runsProviderTurn(provider: AgentProvider, agentId?: string): boolean {
    for (const [id, snapshot] of this.#conversation.activeSnapshots()) {
      if (!snapshot.activeTurnId || (agentId !== undefined && id !== agentId)) continue;
      const agent = this.#store.get(id);
      if (!agent) continue;
      const session = this.#runningSession(agent, snapshot.threadId);
      if (this.#sessionProvider(agent, snapshot.threadId, session) === provider) return true;
    }
    // Compaction owns a provider session without an active turn in the conversation.
    for (const agent of this.#store.list()) {
      if (agentId !== undefined && agent.id !== agentId) continue;
      for (const session of this.#compaction.heldThreads(agent.id)) {
        const threadId = this.#conversation.publicThreadId(agent.id, session);
        if (this.#sessionProvider(agent, threadId, session) === provider) return true;
      }
    }
    return false;
  }

  #sessionProvider(agent: AgentSummary, threadId: string | null, session: string | undefined): AgentProvider {
    const client = session ? this.#conversation.openClientFor(session) : undefined;
    return client?.provider ?? threadRuntime(this.#store.database, threadId)?.provider ?? agent.provider;
  }

  #runsTurn(agentId: string): boolean {
    return this.#conversation.anyWorkingSnapshot(agentId) != null || !this.#compaction.mayDrain(agentId);
  }

  /**
   * The providers whose shared process can have worked in this agent's folder: the agent is set to the provider or has
   * a session on it. OpenCode keeps watchers there (#7029), and a command that another CLI, such as Grok, started there
   * can keep the folder too (#12294). A provider is left out while another of its agents' session settings are read:
   * that read uses the process.
   */
  #sharedProcessesToRelease(agentId: string): AgentProvider[] {
    const agents = this.#store.list();
    const agent = agents.find((candidate) => candidate.id === agentId);
    if (!agent) return [];
    const providers = new Set<AgentProvider>([providerForAgent(agent)]);
    if (agent.threadId)
      for (const session of this.#store.database.listProviderSessions(agent.threadId)) providers.add(session.provider);
    for (const candidate of agents)
      if (this.#drain.holdsSessionSettings(candidate.id)) providers.delete(providerForAgent(candidate));
    return [...providers];
  }

  /** Whether this provider reports a CLI that is installed, current, and signed in. */
  #providerAvailable(provider: AgentProvider): boolean {
    return (
      this.getStatus().providers?.some((candidate) => candidate.id === provider && candidate.state === "available") ??
      false
    );
  }

  /** The process of one agent, or of one session on a runner, is gone: its marked deliveries recover now. */
  #recoverTurnsOf(agentId: string, client: AgentClient): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      this.#attention.clearPrompts(client);
      this.#attention.clearBrowserTakeovers(client);
      this.#attention.clearApprovals(client);
      this.#compaction.clientEnded(client);
      yield* this.#turn.interruptTurnsOf(client, { keepRecoverable: true });
      // A teammate that asked this agent may hold the other answers until this work ends.
      const requesters = this.#mailbox
        .unresolvedDeliveries()
        .flatMap(({ delivery }) =>
          delivery.recipientAgentId === agentId && delivery.sender.kind === "agent" ? [delivery.sender.agentId] : [],
        );
      yield* this.#boot.reconcileUnresolvedDeliveries().pipe(
        Effect.catch((failure) =>
          Effect.sync(() => this.#emitError("delivery_reconcile_failed", failure.cause, agentId)),
        ),
        Effect.andThen(this.#workerReports.check()),
        Effect.ensuring(
          Effect.sync(() => {
            this.#drain.scheduleDrain(agentId);
            for (const requester of new Set(requesters)) this.#drain.scheduleDrain(requester);
          }),
        ),
      );
    });
  }

  /**
   * Before a restart into an update: the turns that `stop` ends stay open in the database, so the next
   * start continues them. False puts back the usual stop, when that restart does not happen.
   */
  continueTurnsAfterStop(resume: boolean, refreshCheckpoint?: () => void): void {
    this.#turnsContinueAfterStop = resume;
    this.#refreshUpdateCheckpoint = resume ? refreshCheckpoint : undefined;
    if (!resume) this.#providers.updateRestartCancelled();
  }

  #turnsHeldForRestart(): boolean {
    return this.#stopping && this.#turnsContinueAfterStop;
  }

  readonly stop = Effect.fn("AgentService.stop")(function* (this: AgentService) {
    this.#stopping = true;
    // Work can start after the update was requested. Record it before any provider is torn down.
    const refresh = this.#refreshUpdateCheckpoint;
    this.#refreshUpdateCheckpoint = undefined;
    refresh?.();
    // Before anything that ends a turn. The checkpoint above stays, in case the next app cannot adopt.
    const inRunner = this.#turnsHeldForRestart()
      ? yield* this.#handoff.handOff().pipe(
          Effect.catchCause((cause) =>
            Effect.sync(() => {
              logger.warn("The running turns could not move to the next app.", toLogValue(Cause.squash(cause)));
              return new Set<string>();
            }),
          ),
        )
      : new Set<string>();
    yield* this.#memoryReview.dispose();
    const channelStop = yield* Effect.forkChild(
      this.channels
        .stop()
        .pipe(
          Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "stop channels", cause: failure.cause })),
        ),
      { startImmediately: true },
    );
    this.#initialized = false;
    this.#voiceDrafts.clear();
    yield* this.#liveVoice.dispose();
    this.#routineTimer.dispose();
    this.#waitCheckins.stop();
    yield* this.#memoryHold.dispose();
    this.#hostedSites.dispose();
    this.#compaction.dispose();
    this.#deltas.dispose();
    this.#codingJobs.dispose();
    this.#workerReports.dispose();
    this.#conversation.dispose();
    this.#threads.dispose();
    this.#codexIdleSessions.dispose();
    this.#memories.clearPending();
    this.#tables?.dispose();
    this.#attention.clearPrompts();
    this.#attention.clearBrowserTakeovers();
    this.#attention.clearApprovals();
    const clients = [...(yield* this.#providers.dispose()), ...this.#profileClients.release()];
    for (const [agentId, snapshot] of this.#conversation.activeSnapshots()) {
      if (!snapshot.activeTurnId || inRunner.has(snapshot.activeTurnId)) continue;
      const agent = this.#store.get(agentId);
      const session = agent && snapshot.threadId ? this.#runningSession(agent, snapshot.threadId) : undefined;
      if (session) this.#images.interrupt(agentId, session, snapshot.activeTurnId);
    }
    yield* this.#turn.dispose();
    yield* this.#usageLimits.dispose();
    yield* this.#queueWaits.dispose();
    this.#drain.dispose();
    this.#queue.dispose();
    this.#planContinuation.dispose();
    this.#browser.clearControls();
    yield* Effect.forEach(clients, (client) => client.stop().pipe(Effect.catch(() => Effect.void)), {
      concurrency: "unbounded",
      discard: true,
    });
    yield* this.#warmGenerations.dispose();
    yield* Fiber.join(channelStop);
    // After the clients: a provider that still runs would see its MCP servers fail.
    yield* this.#mcp.close();
    yield* settleLifecycleTasks("finish drain", this.#drain.pendingTasks());
    yield* settleLifecycleTasks("finish image requests", this.#images.pendingOperations());
    yield* this.#images.dispose();
    yield* settleLifecycleTasks("finish attachment commands", this.#attachments.pendingCommands());
    this.#attachments.dispose();
    yield* this.#browserUploads
      .dispose()
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "stop browser uploads", cause: failure.cause }),
        ),
      );
    yield* Scope.close(this.#scope, Exit.void);
    this.#scope = Scope.makeUnsafe();
    this.#providers.markStopped();
  }).bind(this);

  readConversation(agentId: string): Effect.Effect<ConversationSnapshot, AgentLifecycleFailed> {
    return this.#reader
      .read(agentId)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "readConversation", cause: failure.cause })),
      );
  }

  readConversationFor(
    agentId: string,
    memberId: string,
  ): Effect.Effect<ConversationWithReadState, AgentLifecycleFailed> {
    return this.#reader
      .readFor(agentId, memberId)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "readConversationFor", cause: failure.cause }),
        ),
      );
  }

  readConversationPageFor(
    agentId: string,
    memberId: string,
    anchor?: ConversationPageAnchor,
    limit?: number,
    options?: ConversationPageOptions,
  ): Effect.Effect<ConversationPage, AgentLifecycleFailed> {
    return this.#reader
      .readPageFor(agentId, memberId, anchor, limit, options)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "readConversationPageFor", cause: failure.cause }),
        ),
      );
  }

  searchConversationMessages(
    query: string,
    agentId?: string,
    cursor?: string,
    limit?: number,
    includeSideThreads = false,
    ownerThreads = true,
  ): ConversationSearchPage {
    return this.#reader.search(query, agentId, cursor, limit, includeSideThreads, ownerThreads);
  }

  searchConversationFiles(query: string, cursor?: string, limit?: number): ConversationFileSearchPage {
    return this.#reader.searchFiles(query, cursor, limit);
  }

  readSentMessageStats(): SentMessageStats {
    return this.#store.database.readSentMessageStats();
  }

  listConversationReads(
    memberId: string,
    options?: ConversationMarkerExclusions,
  ): Record<string, ConversationReadState> {
    return this.#reader.listReads(memberId, options);
  }

  adoptConversationReads(sourceMemberId: string, targetMemberId: string): void {
    this.#reader.adoptReads(sourceMemberId, targetMemberId);
  }

  markConversationRead(
    agentId: string,
    memberId: string,
    throughMessageId: string | null,
    options?: ConversationMarkerExclusions,
  ): Effect.Effect<ConversationReadState, AgentLifecycleFailed> {
    return this.#reader
      .markRead(agentId, memberId, throughMessageId, options)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "markConversationRead", cause: failure.cause }),
        ),
      );
  }

  markConversationUnread(
    agentId: string,
    memberId: string,
    fromMessageId: string | null = null,
    options?: ConversationMarkerExclusions,
  ): Effect.Effect<ConversationReadState, AgentLifecycleFailed> {
    return this.#reader
      .markUnread(agentId, memberId, fromMessageId, options)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "markConversationUnread", cause: failure.cause }),
        ),
      );
  }

  prepareAttachments(paths: string[]): Effect.Effect<DraftAttachment[], AgentLifecycleFailed> {
    return this.#mailbox
      .prepareAttachments(paths)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "prepareAttachments", cause: failure.cause }),
        ),
      );
  }

  prepareImportedAttachments(
    paths: string[],
    data: AttachmentDataInput[],
  ): Effect.Effect<DraftAttachment[], AgentLifecycleFailed> {
    return this.#mailbox
      .prepareImportedAttachments(paths, data)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "prepareImportedAttachments", cause: failure.cause }),
        ),
      );
  }

  /**
   * Starts live voice for the agent and answers the WebRTC offer. `owner` is the member who asks over
   * the Team API, or null for this computer.
   */
  startLiveVoice(
    input: VoiceLiveStart,
    voice: CodexLiveVoice | null,
    owner: LiveVoiceOwner | null = null,
    vocabulary?: readonly string[],
  ): Effect.Effect<VoiceLiveSession, AgentLifecycleFailed> {
    return this.#liveVoice
      .start(input, voice, owner, vocabulary)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "startLiveVoice", cause: failure.cause })),
      );
  }

  /** A call that never asks the agent for work leaves no row in the thread list. */
  reserveVoiceThread(
    input: Pick<StartAgentTaskInput, "agentId" | "runtime" | "runOn">,
    memberId: string | null,
  ): string {
    const { agentId } = input;
    if (!this.#store.get(agentId) || this.#stopping) throw new Error(sourceText("error.agent.selectedGone"));
    const now = Date.now();
    for (const [id, draft] of this.#voiceDrafts) if (draft.expires <= now) this.#voiceDrafts.delete(id);
    if (this.#voiceDrafts.size >= 512) throw new Error(sourceText("error.voice.live.disconnected"));
    const id = newThreadId(false);
    this.#voiceDrafts.set(id, { input, memberId, expires: now + 60 * 60 * 1000 });
    return id;
  }

  #voiceDraft(agentId: string, taskId: string, memberId: string | null) {
    const draft = this.#voiceDrafts.get(taskId);
    return draft?.input.agentId === agentId && draft.memberId === memberId && draft.expires > Date.now()
      ? draft.input
      : null;
  }

  readonly #sendVoiceMessage = Effect.fn("AgentService.sendVoiceMessage")(function* (
    this: AgentService,
    agentId: string,
    taskId: string | null,
    text: string,
    sender: ConversationMessageSender | undefined,
    memberId: string | null,
  ) {
    // Two tools can arrive before the first task start finishes. Only the first creates it.
    if (taskId !== null && this.#voiceDraft(agentId, taskId, memberId)) {
      const first = yield* this.#voiceStarts.withPermit(
        Effect.gen({ self: this }, function* () {
          const input = this.#voiceDraft(agentId, taskId, memberId);
          if (!input) return null;
          const task = yield* this.#startTask({ ...input, text }, sender, undefined, taskId);
          this.#voiceDrafts.delete(taskId);
          return task;
        }),
      );
      if (first) {
        if (first.firstMessageId) return first.firstMessageId;
        return yield* new AgentLifecycleFailed({
          operation: "start voice thread",
          cause: new Error(sourceText("error.voice.live.disconnected")),
        });
      }
    }
    const receipt = yield* this.sendMessage({ agentId, text, ...(taskId === null ? {} : { taskId }) }, sender);
    const deliveryId = receipt.deliveries[0]?.id;
    if (!deliveryId)
      return yield* new AgentLifecycleFailed({
        operation: "send voice message",
        cause: new Error(sourceText("error.voice.live.disconnected")),
      });
    return deliveryId;
  }).bind(this);

  sendGeminiVoiceRequest(...input: Parameters<LiveVoice["sendGeminiRequest"]>) {
    return this.#liveVoice.sendGeminiRequest(...input);
  }

  geminiVoiceReply(agentId: string, deliveryId: string): string | null {
    return this.#liveVoice.geminiReply(agentId, deliveryId);
  }

  /** `memberId` is the owner of the session, or null for this computer. */
  stopLiveVoice(sessionId: string, memberId: string | null = null): Effect.Effect<void> {
    return this.#liveVoice.stop(sessionId, memberId);
  }

  /**
   * The model of a small Codex side job that only passes on or reads text: the default Codex model, with
   * low effort when the model has it.
   */
  #sideCodexModel(): AgentModelOption | undefined {
    const models = this.#endpoints.available().filter((model) => model.provider === "codex");
    const model =
      models.find((candidate) => candidate.id === agentProviderDescriptor("codex").defaultModel) ?? models[0];
    if (!model) return undefined;
    return model.supportedReasoningEfforts.includes("low") ? { ...model, defaultReasoningEffort: "low" } : model;
  }

  /**
   * The Codex process of a live voice session. An agent on Codex lends its own Codex account; any other
   * agent uses the Codex sign-in of this computer. The relay model only passes requests on, so it is
   * the small default model, with low effort.
   */
  readonly #liveVoiceRelay = Effect.fn("AgentService.liveVoiceRelay")(function* (
    this: AgentService,
    agent: AgentSummary,
  ) {
    const signIn = () => ({ cause: new Error(sourceText("error.voice.live.signIn")) });
    yield* this.#providers.ensureProvider("codex").pipe(Effect.mapError(signIn));
    const model = this.#sideCodexModel();
    if (!model) return yield* Effect.fail({ cause: new Error(sourceText("error.provider.noModel")) });
    const client = yield* Effect.try({
      try: () =>
        this.#providers.createProfileClient("codex", agent.provider === "codex" ? agent.providerAccountId : undefined),
      catch: signIn,
    });
    return { client, model: model.id, effort: model.defaultReasoningEffort };
  }).bind(this);

  /**
   * Answers `pokebots.web_search` with one turn on a new Codex thread whose only tool is live web
   * search, on the Codex sign-in of this computer. Only agents on a provider with no web search of
   * its own get the tool (`tool-catalog.ts`). The search model only reads the results, so it is the
   * small default model, with low effort. The usage counts for the agent. Like other background
   * work, a search leaves one generation slot for the user's own.
   */
  readonly #searchWeb = Effect.fn("AgentService.searchWeb")(function* (
    this: AgentService,
    agentId: string,
    query: string,
  ) {
    const failed = (message: string) => new ToolOperationFailed({ cause: new Error(message) });
    const agent = this.listAgents().find((candidate) => candidate.id === agentId);
    if (!agent) return yield* failed(sourceText("error.agent.gone"));
    if (this.#stopping) return yield* failed(sourceText("error.backend.shuttingDown"));
    if (!this.#profileClients.hasSpare()) return yield* failed(sourceText("error.agent.webSearchBusy"));
    yield* this.#providers.ensureProvider("codex").pipe(
      Effect.tapError((failure) =>
        Effect.sync(() => logger.warn("Codex is not ready for a web search.", { agentId, error: failure })),
      ),
      Effect.mapError(() => failed(sourceText("error.agent.webSearchSignIn"))),
    );
    // Codex can take a while to start, and a shutdown or other generations can begin in that time.
    if (this.#stopping) return yield* failed(sourceText("error.backend.shuttingDown"));
    if (!this.#profileClients.hasSpare()) return yield* failed(sourceText("error.agent.webSearchBusy"));
    const model = this.#sideCodexModel();
    if (!model) return yield* failed(sourceText("error.provider.noModel"));
    const client = yield* Effect.try({
      try: () => this.#providers.createProfileClient("codex"),
      catch: () => failed(sourceText("error.agent.webSearchSignIn")),
    });
    return yield* this.#profileClients
      .run(client, (cancelled) =>
        generateTextWithoutTools(
          client,
          model,
          query,
          cancelled,
          sideSessionUsageObserver("web-search", this.#store.database.usage, agent.id, "codex", model.id),
          "webSearch",
        ),
      )
      .pipe(
        Effect.tapError((failure) =>
          Effect.sync(() => logger.warn("Could not search the web.", { agentId, error: failure.cause })),
        ),
        Effect.mapError((failure) =>
          failed(
            failure instanceof GenerationUsageLimitError
              ? sourceText("error.provider.usageLimitReached")
              : sourceText("error.agent.webSearchFailed"),
          ),
        ),
      );
  }).bind(this);

  /**
   * The end of a request that live voice gave to the agent: the answer of the delivery's last turn,
   * or why it has none. The text goes to the relay of the voice, which shortens a long answer, and
   * then to the voice model, which says it in the user's language.
   */
  #liveVoiceReply(agentId: string, deliveryId: string): LiveVoiceReply | null {
    const delivery = this.#mailbox.getDelivery(deliveryId)?.delivery;
    if (!delivery || delivery.recipientAgentId !== agentId)
      return { success: false, text: "The user removed the request." };
    switch (delivery.status) {
      case "queued":
      case "starting":
      case "running":
        return null;
      case "cancelled":
        return { success: false, text: "The user cancelled the request." };
      case "interrupted":
        return { success: false, text: "The user stopped the agent before it finished." };
      case "failed":
        return { success: false, text: delivery.error ?? "The agent could not finish the request." };
      case "completed": {
        const turnId = delivery.turnId;
        const answer = turnId ? this.#turnAnswer(agentId, this.#mailbox.taskIdForDelivery(deliveryId), turnId) : null;
        return {
          success: true,
          text: answer ?? "The agent finished and gave no answer.",
          ...(turnId ? { turnId } : {}),
        };
      }
    }
  }

  #turnAnswer(agentId: string, taskId: string | null, turnId: string): string | null {
    const threadId = taskId === null ? this.#store.get(agentId)?.threadId : this.#tasks.threadId(taskId);
    if (!threadId) return null;
    const snapshot =
      taskId === null
        ? this.#conversation.loadedSnapshot(agentId)
        : this.#conversation.loadedExecutionSnapshot(threadId);
    const loaded =
      snapshot?.threadId === threadId
        ? snapshot.messages.findLast((message) => message.turnId === turnId && isAnswer(message))
        : undefined;
    if (loaded) return loaded.text;
    return this.#store.database.readTurnAssistantMessages(agentId, turnId).findLast(isAnswer)?.text ?? null;
  }

  /**
   * A spoken summary of a long answer for live voice, from one turn on a new Codex thread with no tools.
   * Like the relay, it uses the agent's own Codex account when the agent is on Codex, and else the Codex
   * sign-in of this computer. Also like the relay, it uses the small default model with low effort,
   * and its usage counts for the agent. Like other background work, it leaves one generation slot for the
   * user's own.
   */
  readonly #liveVoiceSummary = Effect.fn("AgentService.liveVoiceSummary")(function* (
    this: AgentService,
    agentId: string,
    prompt: string,
  ) {
    const failed = (message: string) => ({ cause: new Error(message) });
    if (this.#stopping || !this.#profileClients.hasSpare()) return yield* Effect.fail(failed("No generation slot."));
    yield* this.#providers.ensureProvider("codex").pipe(Effect.mapError((failure) => ({ cause: failure })));
    if (this.#stopping || !this.#profileClients.hasSpare()) return yield* Effect.fail(failed("No generation slot."));
    const model = this.#sideCodexModel();
    if (!model) return yield* Effect.fail(failed("No Codex model."));
    const agent = this.#store.get(agentId);
    const client = yield* Effect.try({
      try: () =>
        this.#providers.createProfileClient("codex", agent?.provider === "codex" ? agent.providerAccountId : undefined),
      catch: (cause) => ({ cause }),
    });
    return yield* this.#profileClients
      .run(client, (cancelled) =>
        generateTextWithoutTools(
          client,
          model,
          prompt,
          cancelled,
          sideSessionUsageObserver("voice-summary", this.#store.database.usage, agentId, "codex", model.id),
        ),
      )
      .pipe(Effect.mapError((failure) => ({ cause: failure.cause })));
  }).bind(this);

  /** Keeps the Opus/WebM recording of a spoken message as a draft, for the message to replay. */
  prepareVoiceRecording(audio: Uint8Array): Effect.Effect<DraftAttachment[], AgentLifecycleFailed> {
    return this.#mailbox
      .prepareImportedAttachments([], [{ name: "voice.webm", mimeType: "audio/webm", bytes: audio }], {
        voiceRecording: true,
      })
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "prepareVoiceRecording", cause: failure.cause }),
        ),
      );
  }

  discardDraftAttachment(id: string): Effect.Effect<void, AgentLifecycleFailed> {
    return this.#mailbox
      .discardDraft(id)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "discardDraftAttachment", cause: failure.cause }),
        ),
      );
  }

  listQueue(agentId: string): QueueSnapshot {
    return this.#mailboxSync.queueSnapshot(agentId);
  }

  /**
   * The open work of the queue of each named agent, without the finished history: what the agent rows
   * show. One read for all agents, for `agent-active-queues-v1`, which leaves out `hold`.
   */
  listActiveQueues(agentIds: readonly string[]): QueueSnapshot[] {
    return this.#mailbox
      .listActiveQueues(agentIds, this.#turn.failedTurns())
      .map((queue) => this.#mailboxSync.withHold(queue));
  }

  /**
   * The chats with a message that waits for its turn or starts, with the reason: each agent's own chat
   * and its side threads (`agent-queue-waits-v1`).
   */
  listQueueWaits(): AgentQueueWait[] {
    return this.#initialized ? this.#drain.queueWaits() : [];
  }

  /** The messages of a person that the running turn did not read yet (`agent-steer-waits-v1`). */
  listSteerWaits(): AgentSteerWait[] {
    return this.#turn
      .pendingSteers()
      .flatMap((wait) =>
        this.#mailbox.getDelivery(wait.deliveryId)?.delivery.sender.kind === "user"
          ? [{ ...wait, taskId: this.#mailbox.taskIdForDelivery(wait.deliveryId) }]
          : [],
      );
  }

  /**
   * Ends the running step of a turn so that the agent reads a waiting steer now. It is not a Stop: the
   * coding work and the devices of the chat stay, because the work goes on in the turn of the steer. A
   * steer that the agent read meanwhile, or a turn that ended, needs nothing.
   */
  readonly sendSteerNow = Effect.fn("AgentService.sendSteerNow")(function* (
    this: AgentService,
    { agentId, deliveryId, expectedTurnId }: SendSteerNowInput,
  ): Effect.fn.Return<void, AgentLifecycleFailed> {
    const waits = () =>
      this.#turn
        .pendingSteers()
        .some((wait) => wait.agentId === agentId && wait.deliveryId === deliveryId && wait.turnId === expectedTurnId);
    if (!waits()) return;
    const agent = yield* this.#store
      .existing(agentId)
      .pipe(Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "load agent", cause: failure.cause })));
    const session = this.#runningSession(agent, this.#deliveryThreadId(deliveryId));
    const client = session ? this.#conversation.loadedClientFor(session) : undefined;
    if (!session || !client || !waits()) return;
    this.#images.interrupt(agentId, session, expectedTurnId);
    yield* client
      .request(
        "turn/interrupt",
        { threadId: session, turnId: expectedTurnId, steerId: deliveryId },
        decodeRecordResponse,
      )
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "interrupt step", cause: failure.cause })),
      );
  }, Effect.uninterruptible).bind(this);

  listWaits(agentId: string): AgentWaitsSnapshot {
    return this.#waits.list(agentId);
  }

  /** The user cancels an open wait. */
  cancelWait(agentId: string, waitId: string): void {
    this.#waits.cancel(agentId, waitId);
  }

  /** The workers that `agent-thread-lineage-v1` names. It has no thread that `start_task` or `send_message` made. */
  launchedTaskIds(): ReadonlySet<string> {
    return this.#mailbox.launchedTaskIds();
  }

  /** The internal work of this agent that shows in the agent's own chat, because no chat that asked exists. */
  orphanTaskIds(agentId: string): ReadonlySet<string> {
    return this.#tasks.orphanTaskIds(agentId);
  }

  listTasks(agentId: string): AgentTasksSnapshot {
    return this.#tasks.snapshot(agentId);
  }

  /** `listTasks` for many agents of one request. Do not keep the result. */
  taskLists(): (agentId: string) => AgentTasksSnapshot {
    return this.#tasks.snapshots();
  }

  /** The conversation of one task, for its panel. */
  readTask(agentId: string, taskId: string): ConversationSnapshot {
    return structuredClone(this.#tasks.read(agentId, taskId));
  }

  /**
   * The older messages of a task: the page before a message that its panel holds. A limit of 0 reads
   * only whether there are any. A message that the thread does not hold has none. `exclusions` leave out
   * the markers that a remote reader cannot show, so they do not count either.
   */
  readTaskPage(input: ReadAgentTaskPageInput, exclusions: ConversationMarkerExclusions = {}): AgentTaskPage {
    const { threadId } = this.#tasks.require(input.agentId, input.taskId);
    const database = this.#store.database;
    const none = (hasOlder: boolean): AgentTaskPage => ({
      conversation: { agentId: input.agentId, threadId, activeTurnId: null, revision: 0, messages: [] },
      hasOlder,
    });
    if (input.limit === 0)
      return none(database.conversationCountBefore(threadId, input.beforeMessageId, exclusions) > 0);
    const cursor = database.conversationCursorAt(threadId, input.beforeMessageId);
    if (!cursor) return none(false);
    const page = database.readConversationPage(
      input.agentId,
      threadId,
      { type: "before", cursor },
      input.limit,
      exclusions,
    );
    return {
      conversation: {
        agentId: input.agentId,
        threadId,
        activeTurnId: page.activeTurnId,
        revision: page.revision,
        messages: page.messages,
      },
      hasOlder: page.pageInfo.hasOlder,
    };
  }

  /**
   * The messages of a task around one of its messages, so its panel opens at that message without the
   * pages between. A message that the thread does not hold, or that `exclusions` leave out, has none.
   */
  readTaskAround(input: ReadAgentTaskAroundInput, exclusions: ConversationMarkerExclusions = {}): AgentTaskWindow {
    const { threadId } = this.#tasks.require(input.agentId, input.taskId);
    const database = this.#store.database;
    const page = database.readConversationPage(
      input.agentId,
      threadId,
      { type: "around", messageId: input.messageId },
      input.limit,
      exclusions,
    );
    const last = page.messages.at(-1);
    return {
      conversation: {
        agentId: input.agentId,
        threadId,
        activeTurnId: page.activeTurnId,
        revision: page.revision,
        messages: page.messages,
      },
      hasOlder: page.pageInfo.hasOlder,
      hasNewer: last ? database.conversationHasAfter(threadId, last.id, exclusions) : false,
    };
  }

  /** Starts a task of the agent with its first message. The task runs beside the agent's own chat. */
  readonly startTask = Effect.fn("AgentService.startTask")(function* (
    this: AgentService,
    input: StartAgentTaskInput,
    sender?: ConversationMessageSender,
    timezone?: string,
  ): Effect.fn.Return<AgentTask, AgentLifecycleFailed> {
    if (!input.clientMessageId) return yield* this.#startTask(input, sender, timezone);
    // A retry with the same client id gets the task that the first request made, not a second one.
    const key = userSendKey(sender, input.agentId, input.clientMessageId);
    const pending = this.#pendingTaskStarts.get(key);
    if (pending) return yield* Deferred.await(pending);
    const startedTaskId = this.#mailbox.taskIdForKey(key);
    if (startedTaskId && this.#tasks.has(input.agentId, startedTaskId)) {
      const task = this.#tasks.publicTask(this.#tasks.require(input.agentId, startedTaskId));
      // A retry must identify the same first message.
      const started = this.#mailbox.deliveryForKey(key);
      return started ? { ...task, firstMessageId: started.delivery.id } : task;
    }
    // The first start stored its message and then failed, so its task went: this start makes a new one.
    if (startedTaskId) this.#mailbox.forgetIdempotencyKey(key);
    const start = Deferred.makeUnsafe<AgentTask, AgentLifecycleFailed>();
    this.#pendingTaskStarts.set(key, start);
    return yield* this.#startTask(input, sender, timezone).pipe(
      Effect.onExit((exit) => Deferred.done(start, exit)),
      Effect.ensuring(Effect.sync(() => this.#pendingTaskStarts.delete(key))),
    );
  }).bind(this);

  readonly #startTask = Effect.fn("AgentService.startNewTask")(function* (
    this: AgentService,
    input: StartAgentTaskInput,
    sender: ConversationMessageSender | undefined,
    timezone: string | undefined,
    reservedId?: string,
  ): Effect.fn.Return<AgentTask, AgentLifecycleFailed> {
    const titleText =
      input.text.trim() ||
      (input.attachmentDraftIds?.[0] ? (this.#mailbox.draftName(input.attachmentDraftIds[0]) ?? "") : "");
    const { agent, initialRuntime } = yield* lifecycleStep("start task", () => {
      const current = this.listAgents().find((item) => item.id === input.agentId);
      if (!current) throw new Error(sourceText("error.agent.unknown", { id: input.agentId }));
      // A queued agent model change applies to new threads right away while running work finishes.
      const queuedRuntime: AgentTaskRuntime | null =
        input.runtime ??
        (current.pendingRuntime
          ? {
              provider: current.pendingRuntime.provider,
              model: current.pendingRuntime.model,
              reasoningEffort: current.pendingRuntime.reasoningEffort,
              // Kept for each machine: the move refuses a machine without this account.
              ...(current.pendingRuntime.providerAccountId
                ? { providerAccountId: current.pendingRuntime.providerAccountId }
                : {}),
            }
          : null);
      return { agent: agentWithThreadRuntime(current, queuedRuntime), initialRuntime: queuedRuntime };
    });
    // Absent leaves the thread on Auto; null and "home" are an explicit choice of this server.
    const choice = input.runOn === HOME_MACHINE_ID ? null : input.runOn;
    const auto = choice === AUTO_MACHINE_ID;
    yield* lifecycleStep("choose session machine", () => {
      if (!auto) return;
      const placement = this.#autoPlacementFor(agent, {
        memberId: this.#runnerMember(agent.id, sender),
        text: input.text,
        attachments: input.attachmentDraftIds?.length ?? 0,
        portable: this.#mailbox.portableDrafts(input.attachmentDraftIds ?? []),
      });
      // Only a setup that the person must change refuses. A busy or offline machine queues the message.
      if (placement.state === "unavailable") throw new AgentSettingsRefused(sourceText("error.agent.autoUnavailable"));
    });
    // A start with files and no text takes its title from the first file.
    const task = yield* this.#tasks
      .create(input.agentId, titleText, "user", reservedId)
      .pipe(Effect.mapError(({ cause }) => new AgentLifecycleFailed({ operation: "start task", cause })));
    const discard = () =>
      Effect.sync(() => {
        this.#tasks.discard(task);
        this.#tasks.changed(task.agentId);
      });
    // Set both the runtime and the placement before any message can start a turn.
    if (initialRuntime) yield* this.#applyTaskRuntime(task, initialRuntime, true).pipe(Effect.tapError(discard));
    if (auto) {
      yield* lifecycleStep("record Auto choice", () => setThreadAutoWaiting(this.#store.database, task.threadId)).pipe(
        Effect.tapError(discard),
      );
    } else if (choice !== undefined) {
      yield* this.updateSessionPlacement({ agentId: task.agentId, taskId: task.taskId, runOn: choice }).pipe(
        Effect.tapError(discard),
      );
    }
    this.#tasks.changed(task.agentId);
    const receipt = yield* this.sendMessage(
      {
        agentId: task.agentId,
        taskId: task.taskId,
        text: input.text,
        ...(input.attachmentDraftIds ? { attachmentDraftIds: input.attachmentDraftIds } : {}),
        ...(input.clientMessageId ? { clientMessageId: input.clientMessageId } : {}),
      },
      sender,
      timezone,
    ).pipe(Effect.tapError(discard));
    this.#scheduleTaskTitle(task, titleText);
    // The start answer names its first message, so the client settles its pending row by that id.
    return {
      ...this.#tasks.publicTask(task),
      firstMessageId: receipt.deliveries[0]?.id ?? receipt.messageId,
    };
  }).bind(this);

  /** Moves a message that waits in the agent's own queue into a new task, so it starts beside the chat. */
  readonly runQueuedMessageAsTask = Effect.fn("AgentService.runQueuedMessageAsTask")(function* (
    this: AgentService,
    input: RunQueuedMessageAsTaskInput,
  ): Effect.fn.Return<AgentTask, AgentLifecycleFailed> {
    const context = yield* lifecycleStep("find queued message", () => {
      if (this.channels.store.assignmentForDelivery(input.deliveryId))
        throw new Error(sourceText("error.backend.useChannelTaskControls"));
      const found = this.#mailbox.getDelivery(input.deliveryId);
      if (!found || found.delivery.recipientAgentId !== input.agentId || found.delivery.status !== "queued")
        throw new Error(sourceText("error.backend.queuedMessageUnavailable"));
      return found;
    });
    const task = yield* this.#tasks
      .create(input.agentId, context.delivery.text, "user")
      .pipe(Effect.mapError(({ cause }) => new AgentLifecycleFailed({ operation: "create task", cause })));
    yield* this.#mailbox.moveToTask(input.agentId, input.deliveryId, task.taskId).pipe(
      Effect.mapError(
        (failure) => new AgentLifecycleFailed({ operation: "move queued message", cause: failure.cause }),
      ),
      Effect.tapError(() => Effect.sync(() => this.#tasks.discard(task))),
    );
    // The message leaves the agent's own chat, where it showed as queued.
    const agent = this.#store.get(input.agentId);
    if (agent) {
      const snapshot = this.#conversation.ensureSnapshot(agent.id, agent.threadId);
      snapshot.messages = snapshot.messages.filter((message) => message.id !== input.deliveryId);
      this.#conversation.emitConversation(snapshot, "queue.message-moved-to-task", { deliveryId: input.deliveryId });
    }
    this.#mailboxSync.emitQueue(input.agentId);
    this.#tasks.changed(input.agentId);
    this.#drain.scheduleDrain(input.agentId);
    this.#scheduleTaskTitle(task, context.delivery.text);
    return this.#tasks.publicTask(task);
  }).bind(this);

  /** Generates a concise session title in the background using the agent's smaller model. */
  #scheduleTaskTitle(task: AgentThreadRecord, promptText: string): void {
    if (task.titleSource !== "auto" || !promptText.trim()) return;
    Effect.runFork(this.#generateTaskTitle(task, promptText).pipe(Effect.forkIn(this.#scope)));
  }

  /** Retitles recent auto-titled sessions whose titles still look like raw first messages. */
  readonly #backfillTaskTitles = Effect.fn("AgentService.backfillTaskTitles")(function* (
    this: AgentService,
  ): Effect.fn.Return<void> {
    yield* Effect.sleep("10 seconds");
    if (this.#stopping) return;
    const candidates: AgentThreadRecord[] = [];
    for (const agent of this.#store.list()) {
      for (const thread of this.#tasks.listAutoTitled(agent.id, 15)) {
        if (looksLikeRawTaskTitle(thread.title)) candidates.push(thread);
      }
    }
    for (const thread of candidates) {
      if (this.#stopping) return;
      const cleaned = taskTitle(thread.title);
      if (cleaned && cleaned !== thread.title) this.#tasks.retitleAuto(thread.taskId, cleaned);
      yield* this.#generateTaskTitle(thread, thread.title);
    }
  }).bind(this);

  readonly #generateTaskTitle = Effect.fn("AgentService.generateTaskTitle")(function* (
    this: AgentService,
    task: AgentThreadRecord,
    promptText: string,
  ): Effect.fn.Return<void> {
    if (this.#stopping || !this.#profileClients.hasSpare()) return;
    const owner = this.#store.get(task.agentId);
    if (!owner) return;
    // The text of a thread that chose its account goes to no other account.
    const chosen = agentWithThreadRuntime(owner, threadRuntime(this.#store.database, task.threadId));
    const ownAccount = threadAccountOf(chosen);
    const agent = ownAccount === null ? owner : chosen;
    if (
      ownAccount !== null &&
      ownAccount !== DEFAULT_PROVIDER_ACCOUNT_ID &&
      !this.#providers.hasProviderAccount(providerForAgent(agent), ownAccount)
    )
      return;
    const started = yield* Effect.result(this.#providers.ensureProvider(agent.provider));
    if (Result.isFailure(started) || this.#stopping || !this.#profileClients.hasSpare()) return;
    const model = backgroundModel(agent, this.#agentModels(agent));
    if (!model) return;
    const turnModel = withBackgroundEffort(model);
    const clientResult = yield* Effect.result(
      Effect.try(() => this.#providers.createProfileClient(agent.provider, agent.providerAccountId)),
    );
    if (Result.isFailure(clientResult)) return;
    const generated = yield* Effect.result(
      this.#profileClients.run(clientResult.success, (cancelled) =>
        generateTextWithoutTools(
          clientResult.success,
          turnModel,
          buildTaskTitlePrompt(promptText),
          cancelled,
          sideSessionUsageObserver("task-title", this.#store.database.usage, agent.id, agent.provider, turnModel.id),
        ),
      ),
    );
    if (Result.isFailure(generated)) {
      logger.debug("Background task title generation skipped.", {
        agentId: task.agentId,
        taskId: task.taskId,
        cause: generated.failure,
      });
      return;
    }
    const title = parseGeneratedTaskTitle(generated.success);
    if (!title) return;
    this.#tasks.retitleAuto(task.taskId, title);
  }).bind(this);

  /**
   * Makes a branch of a conversation of the agent: a new side thread with a copy of the conversation
   * through the turn of the chosen message. No turn starts. The person who branched has read the copy.
   */
  readonly branchTask = Effect.fn("AgentService.branchTask")(function* (
    this: AgentService,
    input: BranchAgentTaskInput,
    readerId: string,
  ): Effect.fn.Return<AgentTask, AgentLifecycleFailed | AgentTaskBranchFailed> {
    yield* lifecycleStep("find agent", () => {
      if (!this.listAgents().some((agent) => agent.id === input.agentId))
        throw new Error(sourceText("error.agent.unknown", { id: input.agentId }));
    });
    const task = yield* this.#tasks.branch(input);
    const through = task.branch?.throughMessageId;
    if (through)
      yield* lifecycleStep("mark branch read", () => this.#reader.markThreadRead(readerId, task.threadId, through));
    this.#tasks.changed(task.agentId);
    return this.#tasks.publicTask(task);
  }).bind(this);

  /** A teammate's answer that waits in a closing thread goes to the agent's own chat, so it is not cancelled. */
  #returnTaskAnswers(task: { agentId: string; taskId: string }): Effect.Effect<void, AgentLifecycleFailed> {
    return this.#mailbox.returnTaskAnswers(task.agentId, task.taskId).pipe(
      Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "return answers", cause: failure.cause })),
      Effect.flatMap((moved) =>
        moved === 0
          ? Effect.void
          : Effect.sync(() => {
              this.#mailboxSync.emitQueue(task.agentId);
              this.#drain.scheduleDrain(task.agentId);
            }),
      ),
    );
  }

  /** Stops the task's running turn and cancels its queued messages, except teammates' answers. The task stays open. */
  readonly stopTask = Effect.fn("AgentService.stopTask")(function* (
    this: AgentService,
    input: AgentTaskInput,
  ): Effect.fn.Return<void, AgentLifecycleFailed> {
    const task = yield* lifecycleStep("find task", () => this.#tasks.require(input.agentId, input.taskId));
    yield* lifecycleStep("stop waiting for workers", () =>
      this.#mailbox.stopWaitingForLaunches(task.agentId, task.threadId),
    );
    yield* lifecycleStep("pause coding work", () => this.#coding.personStopped(task.agentId, task.taskId));
    yield* this.#drain.endPlanContinuation(task.agentId, task.taskId);
    // A teammate's answer stays in the open thread, so it runs with the other answers to the same request.
    for (const message of this.#mailbox.queuedTaskMessages(task.agentId, task.taskId, { teammateAnswers: false }))
      yield* this.cancelQueuedMessage(task.agentId, message.deliveryId);
    const turnId = this.#conversation.loadedExecutionSnapshot(task.threadId)?.activeTurnId;
    if (turnId) {
      this.#tasks.markStopped(task.taskId, turnId);
      const launch = this.#mailbox.launchedTaskDelivery(task.taskId);
      if (launch?.delivery.turnId === turnId)
        yield* this.#mailbox
          .requestAgentTaskStop(launch.delivery.id)
          .pipe(
            Effect.mapError(
              (failure) => new AgentLifecycleFailed({ operation: "record task stop", cause: failure.cause }),
            ),
          );
      yield* this.#interruptTurn(task.agentId, turnId, task.threadId);
    }
    const owner = this.#conversation.requireKnownAgent(task.agentId);
    yield* this.#codingJobs
      .control(owner.id, owner.workspacePath, task.taskId, "stop")
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "stop remote coding job", cause: failure.cause }),
        ),
      );
    this.#tasks.changed(task.agentId);
  }).bind(this);

  /** Stops only the delivery that launched this run, including when its lane is still starting. */
  readonly #stopLaunchedTask = Effect.fn("AgentService.stopLaunchedTask")(function* (
    this: AgentService,
    agentId: string,
    threadId: string,
    deliveryId: string,
  ) {
    const taskId = this.#tasks.taskForThread(threadId);
    if (!taskId) return false;
    let current = this.#mailbox.getDelivery(deliveryId);
    if (!current) return false;
    if (current.delivery.status === "completed") {
      return yield* this.#turn.stopBackgroundLaunch(threadId, deliveryId);
    }
    // Record the stop before the provider can accept or retry a start. The delivery keeps its
    // lane until the provider confirms an uncertain start or the start is settled.
    yield* this.#mailbox
      .requestAgentTaskStop(deliveryId)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "record task stop", cause: failure.cause })),
      );
    current = this.#mailbox.getDelivery(deliveryId);
    if (!current) return false;
    const status = current.delivery.status;
    if (status === "completed") return yield* this.#turn.stopBackgroundLaunch(threadId, deliveryId);
    if (status === "queued" || (status === "running" && current.planContinuation?.queued)) {
      yield* this.cancelQueuedMessage(agentId, deliveryId);
      if (current.planContinuation?.queued) yield* this.#drain.endPlanContinuation(agentId, taskId);
    } else if (status === "running" || status === "starting") {
      if (current.delivery.turnId) yield* this.#interruptStoppedLaunch(current, threadId, current.delivery.turnId);
      return "stopping" as const;
    } else if (
      status !== "cancelled" &&
      !(status === "interrupted" && this.#mailbox.agentTaskStopRequested(deliveryId))
    ) {
      return false;
    }
    // A failed write leaves the terminal delivery available for another stop. The result ID
    // also makes a retry safe when the first write succeeded.
    return this.#postAgentTaskResult(current, sourceText("status.agent.agentTaskStopped"))
      ? ("stopped" as const)
      : ("stopping" as const);
  }, Effect.uninterruptible).bind(this);

  readonly #interruptStoppedLaunch = Effect.fn("AgentService.interruptStoppedLaunch")(function* (
    this: AgentService,
    context: DeliveryContext,
    threadId: string,
    turnId: string,
  ) {
    const { id, recipientAgentId: agentId } = context.delivery;
    const taskId = this.#tasks.taskForThread(threadId);
    if (!taskId || this.#tasks.stoppedTurn(taskId) === turnId) return;
    const active = () =>
      this.#conversation.loadedExecutionSnapshot(threadId)?.activeTurnId === turnId &&
      this.#mailbox.getDelivery(id)?.delivery.turnId === turnId &&
      !this.#turn.hasEnded(turnId);
    if (!active()) return;
    this.#tasks.markStopped(taskId, turnId);
    yield* this.#interruptTurn(agentId, turnId, threadId, active).pipe(
      Effect.catch((failure) =>
        Effect.sync(() => {
          this.#tasks.clearStopped(taskId, turnId);
          this.#emitError("agent_task_stop_failed", failure.cause, agentId);
          return false;
        }),
      ),
      Effect.tap((interrupted) =>
        Effect.sync(() => {
          if (!interrupted) this.#tasks.clearStopped(taskId, turnId);
        }),
      ),
      Effect.asVoid,
    );
  }, Effect.uninterruptible).bind(this);

  /** Stops the task and closes it. A closed task takes no message until it opens again. */
  readonly closeTask = Effect.fn("AgentService.closeTask")(function* (
    this: AgentService,
    input: AgentTaskInput,
  ): Effect.fn.Return<void, AgentLifecycleFailed> {
    // The provider ends a stopped turn a moment later, so the close waits for that end, for a time.
    const running = yield* lifecycleStep("find task", () => {
      const found = this.#tasks.require(input.agentId, input.taskId);
      return this.#conversation.loadedExecutionSnapshot(found.threadId)?.activeTurnId
        ? this.#tasks.turnEnd(found.taskId)
        : null;
    });
    // Answers move out before the Stop, so none starts in the thread, and again after the wait.
    yield* this.#returnTaskAnswers(input);
    yield* this.stopTask(input);
    if (running) yield* running.pipe(Effect.timeoutOption(TASK_STOP_WAIT_MS));
    yield* this.#returnTaskAnswers(input);
    const task = yield* lifecycleStep("find task", () => {
      const found = this.#tasks.require(input.agentId, input.taskId);
      // A turn that starts or ends after the Stop still counts toward the limits of its open task.
      if (this.#mailbox.taskBusy(found.agentId, found.taskId))
        throw new Error(sourceText("error.backend.threadStillRunning"));
      return found;
    });
    this.#tasks.close(task);
    // A closed thread takes no message, so a question that waits for one there expires.
    this.#attention.expireDetached(task.agentId, task.threadId);
    yield* this.#memoryReview.threadClosed(task.agentId, task.threadId);
    // A task lane that waited for a free task can start now.
    this.#drain.scheduleDrain(task.agentId);
  }).bind(this);

  /** As `closeTask` does after its Stop: the plan continuation ends, and the memory review starts. */
  readonly #archivedThreadsFollowUp = Effect.fn("AgentService.archivedTasks")(function* (
    this: AgentService,
    agentId: string,
    tasks: readonly AgentThreadRecord[],
  ) {
    for (const task of tasks) {
      yield* this.#drain.endPlanContinuation(agentId, task.taskId);
      yield* this.#memoryReview.threadClosed(agentId, task.threadId);
    }
    // A task lane that waited for a free task can start now.
    this.#drain.scheduleDrain(agentId);
  }).bind(this);

  /**
   * Connects the settle state of each person (`thread-settlement-archived-v1`). From then on the host
   * settles side threads instead of archiving them, and a settled thread does not count toward the open
   * thread limit. Null disconnects it.
   */
  useThreadSettlement(settlement: AgentThreadSettlement | null): void {
    this.#threadSettlement = settlement;
  }

  /**
   * Connects the coding completion engine (`docs/coding-completion.md`). Called before the start, so no
   * message reaches a provider before its request is stored. Null, or no call, keeps each turn as it is.
   */
  useCodingCompletion(setup: CodingCompletionSetup | null): void {
    this.#coding.connect(setup);
  }

  /** What the coding completion engine reads and does in the chats of this host. */
  get codingHost(): CodingHost {
    return this.#coding;
  }

  /** Starts coding work for the chats that opened a pull request without a coding request. */
  enrollOpenedPullRequests(): void {
    if (this.#initialized && !this.#stopping) this.#coding.enrollOpened();
  }

  /**
   * The archived side threads of the agents, or of some agents. On a host that settles side threads, each
   * one reads as settled (`thread-settlement-archived-v1`). `archivedAt` is the time of the archive.
   */
  archivedThreads(agentIds?: ReadonlySet<string>): Array<{ agentId: string; threadId: string; archivedAt: number }> {
    const deleting = this.#removal.deleting();
    return this.#store
      .list()
      .filter((agent) => !deleting.has(agent.id) && (!agentIds || agentIds.has(agent.id)))
      .flatMap((agent) =>
        this.#tasks.archivedTasks(agent.id).map((task) => ({
          agentId: agent.id,
          threadId: task.taskId,
          archivedAt: Date.parse(task.archivedAt) || 0,
        })),
      );
  }

  /** Restores an archived side thread for an unsettle: it takes an open thread slot again. */
  readonly restoreArchivedThread = Effect.fn("AgentService.restoreArchivedThread")(function* (
    this: AgentService,
    agentId: string,
    taskId: string,
  ) {
    const task = yield* lifecycleStep("find task to restore", () => this.#tasks.require(agentId, taskId));
    if (task.closedAt === null) return;
    yield* this.reopenTask({ agentId, taskId });
  }).bind(this);

  /**
   * Archives the idle side threads of every agent, as the person's Archive does (`thread-auto-archive-v1`).
   * On a host that settles side threads (`useThreadSettlement`), it settles them for each person instead.
   * An eligible thread is archived when its last activity is before `idleBefore`, or when it passes the separate pull
   * request inactivity cutoff and every linked GitHub pull request is merged or closed.
   * Each agent gets one change event.
   */
  readonly autoArchiveThreads = Effect.fn("AgentService.autoArchiveThreads")(function* (
    this: AgentService,
    policy: {
      idleBefore: string | null;
      pullRequestIdleBefore: string;
      pullRequests: PullRequestStates | null;
    },
  ): Effect.fn.Return<{ idle: number; pullRequests: number }> {
    const result = { idle: 0, pullRequests: 0 };
    if (policy.idleBefore === null && policy.pullRequests === null) return result;
    let scanMs = 0;
    let candidateCount = 0;
    const agents = this.#store.list();
    for (const agent of agents) {
      if (this.#removal.deleting().has(agent.id)) continue;
      const settlement = this.#threadSettlement;
      const chosen: Array<{ task: AgentThreadRecord; reason: "idle" | "pullRequests" }> = [];
      // Count synchronous eligibility work only. A GitHub or provider request can take much longer.
      const startedAt = performance.now();
      const candidates = this.#tasks.autoArchivable(agent.id, (task) => {
        const idle = policy.idleBefore !== null && task.updatedAt < policy.idleBefore;
        if (policy.pullRequests === null) return idle && (!settlement || settlement.pending(task));
        return idle || task.updatedAt < policy.pullRequestIdleBefore;
      });
      scanMs += performance.now() - startedAt;
      candidateCount += candidates.length;
      for (const task of candidates) {
        // A previous GitHub lookup could have yielded. Check settlement here on those sweeps.
        if (policy.pullRequests !== null && settlement && !settlement.pending(task)) continue;
        let reason: "idle" | "pullRequests" | null =
          policy.idleBefore !== null && task.updatedAt < policy.idleBefore ? "idle" : null;
        if (!reason && policy.pullRequests && task.updatedAt < policy.pullRequestIdleBefore) {
          const refs = this.#threadPullRequests(task);
          if (refs && refs.length > 0) {
            let done = true;
            for (const ref of refs) {
              const state = yield* policy.pullRequests(ref);
              if (state !== "merged" && state !== "closed") {
                done = false;
                break;
              }
            }
            if (done) reason = "pullRequests";
          }
        }
        if (reason) chosen.push({ task, reason });
      }
      if (chosen.length === 0) continue;
      if (settlement) {
        const settleReason = (reason: "idle" | "pullRequests"): AgentThreadSettleReason =>
          reason === "pullRequests" ? "merged" : "idle";
        const settled = yield* this.#tasks.autoSettle(
          agent.id,
          chosen.map(({ task, reason }) => ({ task, reason: settleReason(reason) })),
          settlement,
        );
        for (const { task, reason } of chosen) if (settled.has(task.taskId)) result[reason] += 1;
        if (settled.size > 0) logger.info("Settled idle threads.", { agentId: agent.id, count: settled.size });
        continue;
      }
      const archivedTasks = yield* this.#tasks.autoArchive(
        agent.id,
        chosen.map(({ task }) => task),
      );
      const archived = new Set(archivedTasks.map(({ taskId }) => taskId));
      if (archived.size === 0) continue;
      for (const { task, reason } of chosen) if (archived.has(task.taskId)) result[reason] += 1;
      logger.info("Archived idle threads.", { agentId: agent.id, count: archived.size });
      yield* this.#archivedThreadsFollowUp(agent.id, archivedTasks);
    }
    if (scanMs >= 500)
      slowCallLogger.warn("Slow archive eligibility scan.", {
        durationMs: Math.round(scanMs),
        agents: agents.length,
        candidates: candidateCount,
      });
    return result;
  }).bind(this);

  /** The pull requests that the thread's messages link, read again only after new activity in the thread. */
  #threadPullRequests(task: AgentThreadRecord): PullRequestRef[] | null {
    const cached = this.#pullRequestScans.get(task.threadId);
    if (cached?.updatedAt === task.updatedAt) return cached.refs;
    const refs = threadPullRequests(this.#tasks.pullRequestTexts(task));
    this.#pullRequestScans.set(task.threadId, { updatedAt: task.updatedAt, refs });
    if (this.#pullRequestScans.size > PULL_REQUEST_SCAN_CACHE_LIMIT) {
      const oldest = this.#pullRequestScans.keys().next().value;
      if (oldest !== undefined) this.#pullRequestScans.delete(oldest);
    }
    return refs;
  }

  /**
   * What the host knows now about the agent's own chat and each open side thread, for the automatic
   * settle of the sidebar (`thread-settlement-v1`). `agentIds` limits it to some agents.
   * `storageThreadId` is the thread that keeps the messages and the read marks.
   */
  threadSettlementFacts(agentIds?: ReadonlySet<string>): ChatFacts[] {
    const startedAt = performance.now();
    const deleting = this.#removal.deleting();
    const agents = this.#store
      .list()
      .filter((agent) => !deleting.has(agent.id) && (!agentIds || agentIds.has(agent.id)));
    if (agents.length === 0) return [];
    const openTasks = this.#tasks.openTaskReader();
    const snapshots = agents.map((agent) => ({ agent, tasks: openTasks(agent.id) }));
    const tasksReadAt = performance.now();
    // A worker that runs for a chat keeps that chat at work.
    const workingParents = new Set(
      snapshots.flatMap(({ tasks }) => tasks.flatMap((task) => (task.worker ? [task.worker.parentThreadId] : []))),
    );
    const waiting = new Set(
      [...this.#waits.waitingChats(), ...this.#tasks.chatsWithOpenWork(), ...this.#coding.heldChats()].map(
        ({ agentId, taskId }) => threadSettlementKey(agentId, taskId ?? "main"),
      ),
    );
    // The last message with the author of a person can be a wake of the host, which no person wrote.
    const personTimes = this.#mailbox.personTimesBeside(CODING_SENDER_ID);
    const userAt = (agentId: string, threadId: string, at: number) =>
      Math.min(at, personTimes.get(threadSettlementKey(agentId, threadId)) ?? at);
    const time = (value: string | null | undefined) => (value ? Date.parse(value) || 0 : 0);
    const origins = this.#mailbox.settlementOrigins();
    const workReadAt = performance.now();
    const facts: ChatFacts[] = [];
    for (const { agent, tasks } of snapshots) {
      if (agent.threadId) {
        const threadId = agent.threadId;
        const { times, unfinishedPlan } = this.#tasks.settlementThread(threadId);
        const works =
          workingParents.has(threadId) || waiting.has(threadSettlementKey(agent.id, "main")) || unfinishedPlan;
        // Only output that the person reads counts: a quiet routine answer or an exchange between agents
        // after the read neither keeps the chat unread nor wakes it.
        const completedAt = times ? Math.max(time(times.shownReplyAt), time(times.shownReplyEndedAt)) : 0;
        const status = this.#ownChatStatus(agent.id, threadId, times, works);
        if (times)
          facts.push({
            agentId: agent.id,
            threadId: "main",
            storageThreadId: threadId,
            status,
            activityAt: Math.max(time(times.userAt), time(times.outputAt), completedAt),
            completedAt: status === "completed" ? completedAt : null,
            userAt: userAt(agent.id, "main", time(times.userAt)),
            askedAt: this.#attention.latestAttentionAt(agent.id, threadId),
          });
      }
      for (const task of tasks) {
        if (task.state === "closed") continue;
        const { times, unfinishedPlan } = this.#tasks.settlementThread(task.threadId);
        const works =
          workingParents.has(task.threadId) || waiting.has(threadSettlementKey(agent.id, task.id)) || unfinishedPlan;
        const status = this.#sideThreadStatus(agent.id, task, times?.userLast ?? false, works);
        const updatedAt = time(task.updatedAt);
        // A queued report of another agent or a queued routine run is not a message of a person.
        const latestUserAt = userAt(
          agent.id,
          task.id,
          Math.max(
            time(times?.userAt),
            ...(task.queue ?? []).flatMap(({ sender, createdAt }) => (sender.kind === "user" ? [time(createdAt)] : [])),
          ),
        );
        // A worker that the agent started again, for a chat that failed or was interrupted.
        const replacedAt =
          status === "failed" || status === "interrupted" ? this.#tasks.settlementReplacement(task) : null;
        const origin = origins.get(task.id);
        facts.push({
          agentId: agent.id,
          launchedAt: origin?.launchedAt,
          parentStorageId: origin?.agentId === agent.id ? origin.threadId : undefined,
          threadId: task.id,
          storageThreadId: task.threadId,
          status,
          // A message can reach the thread before the task timestamp updates.
          activityAt: Math.max(updatedAt, latestUserAt),
          completedAt: status === "completed" ? updatedAt : null,
          userAt: latestUserAt,
          askedAt: this.#attention.latestAttentionAt(agent.id, task.threadId),
          replacedAt: replacedAt === null ? null : time(replacedAt),
        });
      }
    }
    const finishedAt = performance.now();
    const durationMs = Math.round(finishedAt - startedAt);
    if (durationMs >= 500)
      slowCallLogger.warn("Slow chat status read.", {
        durationMs,
        agents: agents.length,
        chats: facts.length,
        tasksMs: Math.round(tasksReadAt - startedAt),
        workMs: Math.round(workReadAt - tasksReadAt),
        statusMs: Math.round(finishedAt - workReadAt),
      });
    return facts;
  }

  /** `works` says that something outside the turns of this chat still works for it. */
  #ownChatStatus(
    agentId: string,
    threadId: string,
    reply: { replyStatus: string | null; userLast: boolean } | null,
    works: boolean,
  ): ThreadSettlementFacts["status"] {
    if (this.#attention.hasAttentionForThread(agentId, threadId)) return "needs-user";
    if (
      works ||
      this.#store.database.readActiveTurnId(agentId, threadId) !== null ||
      this.#mailbox.laneActive(agentId, null) ||
      this.#mailbox.laneQueuedIds(agentId, null).length > 0 ||
      this.#turn.threadHasTrackedBackgroundWork(agentId, threadId)
    )
      return "busy";
    if (!this.#usageLimits.mayDrain(agentId)) return "limited";
    if (reply?.replyStatus === "failed" || reply?.replyStatus === "interrupted") return reply.replyStatus;
    // A person's message after the last reply is not answered yet, also when no turn started.
    return reply?.replyStatus === "completed" && !reply.userLast ? "completed" : "other";
  }

  /** As `#ownChatStatus`, for an open side thread. */
  #sideThreadStatus(
    agentId: string,
    task: AgentTask,
    userLast: boolean,
    works: boolean,
  ): ThreadSettlementFacts["status"] {
    if (this.#attention.hasAttentionForThread(agentId, task.threadId)) return "needs-user";
    if (
      works ||
      task.state === "running" ||
      task.state === "queued" ||
      (task.awaitedReplies?.length ?? 0) > 0 ||
      this.#turn.threadHasTrackedBackgroundWork(agentId, task.threadId)
    )
      return "busy";
    if (task.hold === "usage-limit") return "limited";
    if (task.outcome === "failed" || task.outcome === "interrupted") return task.outcome;
    return task.outcome === "completed" && !userLast ? "completed" : "other";
  }

  /**
   * The state of one chat for the coding completion engine, read without the other chats of the agent. It
   * is the state of the turn alone: without the hold of the engine itself, and a last turn that left steps
   * open in its plan has ended, so the engine can wake it. Null before the first message.
   */
  #turnState(agentId: string, taskId: string | null): { threadId: string; status: CodingChat["status"] } | null {
    if (this.#removal.deleting().has(agentId)) return null;
    const task = taskId === null ? null : this.#tasks.openTask(agentId, taskId);
    const threadId = taskId === null ? this.#store.get(agentId)?.threadId : task?.threadId;
    if (!threadId) return null;
    const reply = this.#tasks.lastReply(threadId);
    if (!task && !reply) return null;
    const works =
      this.#tasks.parentsOfRunningWorkers(agentId).has(threadId) ||
      [...this.#waits.waitingChats(), ...this.#tasks.chatsWithOpenWork()].some(
        (chat) => chat.agentId === agentId && chat.taskId === taskId,
      );
    return {
      threadId,
      status: task
        ? this.#sideThreadStatus(agentId, task, reply?.userLast ?? false, works)
        : this.#ownChatStatus(agentId, threadId, reply, works),
    };
  }

  /** The read marks of a thread for the automatic settle. It creates no mark. */
  threadReadMarks(storageThreadId: string): { memberId: string; readAt: string; unread: boolean }[] {
    return this.#reader.readMarks(storageThreadId);
  }

  /** The GitHub pull requests that a thread links, read again only after new activity in it. Null past the limit. */
  threadSettlementPullRequests(storageThreadId: string, activityAt: number): PullRequestRef[] | null {
    const key = `settle:${storageThreadId}`;
    const stamp = String(activityAt);
    const cached = this.#pullRequestScans.get(key);
    if (cached?.updatedAt === stamp) return cached.refs;
    const opened = new Map<string, number>();
    const closed = new Map<string, PullRequestClosure>();
    const refs = threadPullRequests(this.#tasks.pullRequestTextsOf(storageThreadId, opened, { closed }));
    for (const ref of refs ?? []) {
      const url = `https://github.com/${ref.owner.toLowerCase()}/${ref.repo.toLowerCase()}/pull/${ref.number}`;
      const at = opened.get(url);
      const action = closed.get(url);
      if (action) ref.closure = action;
      if (at) ref.openedAt = at;
    }
    this.#pullRequestScans.set(key, { updatedAt: stamp, refs });
    if (this.#pullRequestScans.size > PULL_REQUEST_SCAN_CACHE_LIMIT) {
      const oldest = this.#pullRequestScans.keys().next().value;
      if (oldest !== undefined) this.#pullRequestScans.delete(oldest);
    }
    return refs;
  }

  readonly reopenTask = Effect.fn("AgentService.reopenTask")(function* (this: AgentService, input: AgentTaskInput) {
    const task = yield* lifecycleStep("find task to restore", () => this.#tasks.require(input.agentId, input.taskId));
    yield* this.#tasks
      .reopen(task)
      .pipe(Effect.mapError(({ cause }) => new AgentLifecycleFailed({ operation: "restore task", cause })));
    this.#drain.scheduleDrain(input.agentId);
  }).bind(this);

  renameTask(input: AgentTaskInput, title: string): void {
    this.#tasks.rename(this.#tasks.require(input.agentId, input.taskId), title);
  }

  /** A failed repair leaves the older threads as they are, and the next start tries again. */
  #repairThreadOwnership(): void {
    try {
      this.#tasks.repairOwnership();
    } catch (error) {
      logger.warn("Could not settle which past threads of agents are chats of their own.", { error });
    }
  }

  /** Makes internal work of another chat a chat of its own. */
  promoteTask(input: AgentTaskInput): void {
    this.#tasks.promote(this.#tasks.require(input.agentId, input.taskId));
  }

  #taskRuntimeBusy(task: AgentThreadRecord): boolean {
    return (
      this.#drain.taskRuntimeBusy(task.agentId, task.taskId) ||
      this.#conversation.loadedExecutionSnapshot(task.threadId)?.activeTurnId != null ||
      this.#store.database.readActiveTurnId(task.agentId, task.threadId) !== null
    );
  }

  /** Updates only this thread. The released remote route still refuses a running thread. */
  readonly updateTaskRuntime = Effect.fn("AgentService.updateTaskRuntime")(function* (
    this: AgentService,
    input: UpdateAgentTaskRuntimeInput,
    queueWhileBusy = false,
  ): Effect.fn.Return<void, AgentLifecycleFailed> {
    yield* this.#endpoints.runExclusive(() =>
      Effect.gen({ self: this }, function* () {
        const task = yield* lifecycleStep("find task", () => this.#tasks.require(input.agentId, input.taskId));
        if (input.cancelPending) {
          yield* this.#setPendingTaskRuntime(task, undefined);
          return;
        }
        const agent = yield* this.#taskRuntimeOwner(task);
        const current = agentWithThreadRuntime(agent, task.runtime);
        const runtime = input.inherit
          ? null
          : yield* this.#resolveTaskRuntime(
              !queueWhileBusy || task.pendingRuntime === undefined
                ? current
                : agentWithThreadRuntime(agent, task.pendingRuntime),
              input,
              false,
              agent,
            );
        const next = providerForAgent(agentWithThreadRuntime(agent, runtime));
        yield* lifecycleStep("validate thread runtime", () => {
          const refusal =
            task.runOn !== null && next !== providerForAgent(current)
              ? this.#sessionRunners?.providerRefusal(task.runOn, next)
              : null;
          if (refusal) throw new AgentSettingsRefused(refusal);
          if (task.runOn !== null && runtime?.providerAccountId !== undefined)
            this.#requireRunnerAccount(agentWithThreadRuntime(agent, runtime), task.runOn);
        });
        if (queueWhileBusy && this.#taskRuntimeBusy(task)) {
          yield* this.#validateTaskRuntime(agent, runtime);
          yield* this.#setPendingTaskRuntime(task, runtime);
          this.#drain.scheduleDrain(task.agentId);
          return;
        }
        const release = this.#drain.holdTaskRuntime(task.agentId, task.taskId);
        yield* this.#applyTaskRuntime(task, runtime, false, true).pipe(Effect.ensuring(Effect.sync(release)));
      }),
    );
  }).bind(this);

  readonly #setPendingTaskRuntime = Effect.fn("AgentService.setPendingTaskRuntime")(function* (
    this: AgentService,
    task: AgentThreadRecord,
    runtime: AgentTaskRuntime | null | undefined,
  ) {
    yield* lifecycleStep("store pending thread runtime", () => {
      this.#tasks.setPendingRuntime(task, runtime);
      this.#tasks.changed(task.agentId);
    });
  });

  #startPendingTaskRuntime(agentId: string, taskId: string): boolean {
    if (this.#removal.deleting().has(agentId) || !this.#tasks.has(agentId, taskId)) return false;
    if (this.#drain.holdsTaskRuntime(agentId, taskId)) return true;
    const task = this.#tasks.require(agentId, taskId);
    if (task.pendingRuntime === undefined || task.closedAt !== null || this.#taskRuntimeBusy(task)) return false;
    const release = this.#drain.holdTaskRuntime(agentId, taskId);
    Effect.runFork(
      this.#endpoints
        .runExclusive(() =>
          Effect.gen({ self: this }, function* () {
            if (this.#removal.deleting().has(agentId) || !this.#tasks.has(agentId, taskId)) return;
            // Another request can change or cancel it while this effect waits for the settings lock.
            const latest = this.#tasks.require(agentId, taskId);
            const pending = latest.pendingRuntime;
            if (pending === undefined || latest.closedAt !== null || this.#taskRuntimeBusy(latest)) return;
            yield* Effect.gen({ self: this }, function* () {
              const agent = yield* this.#taskRuntimeOwner(latest);
              const runtime =
                pending &&
                (yield* this.#resolveTaskRuntime(agentWithThreadRuntime(agent, pending), pending, false, agent));
              yield* this.#applyTaskRuntime(latest, runtime, false, true);
            }).pipe(
              Effect.catch((failure) => {
                this.#emitError("pending_thread_runtime_switch_failed", failure, agentId);
                return this.#setPendingTaskRuntime(latest, undefined);
              }),
            );
          }),
        )
        .pipe(
          Effect.catch((failure) =>
            Effect.sync(() => this.#emitError("pending_thread_runtime_switch_failed", failure, agentId)),
          ),
          Effect.ensuring(Effect.sync(release)),
          Effect.forkIn(this.#scope, { startImmediately: true }),
        ),
    );
    return true;
  }

  readonly #taskRuntimeOwner = Effect.fn("AgentService.taskRuntimeOwner")(function* (
    this: AgentService,
    task: AgentThreadRecord,
  ) {
    return yield* lifecycleStep("find agent", () => {
      const agent = this.#store.get(task.agentId);
      if (!agent) throw new Error(sourceText("error.agent.unknown", { id: task.agentId }));
      return agent;
    });
  });

  #validateTaskRuntime(agent: AgentSummary, runtime: AgentTaskRuntime | null) {
    return lifecycleStep("validate thread runtime", () => {
      if (!runtime) return;
      this.#providers.requireProviderOn(runtime.provider);
      const accountId = runtime.providerAccountId;
      if (
        accountId !== undefined &&
        accountId !== DEFAULT_PROVIDER_ACCOUNT_ID &&
        !this.#providers.hasProviderAccount(runtime.provider, accountId)
      )
        throw new AgentSettingsRefused(
          sourceText("error.provider.accountNotFound", { provider: providerLabel(runtime.provider) }),
        );
      if (runtime.provider !== providerForAgent(agent) && agent.access === "workspace")
        throw new AgentSettingsRefused(sourceText("error.agent.threadProviderNeedsMoreAccess"));
    });
  }

  readonly #resolveTaskRuntime = Effect.fn("AgentService.resolveTaskRuntime")(function* (
    this: AgentService,
    current: AgentSummary,
    input: Pick<UpdateAgentTaskRuntimeInput, keyof AgentTaskRuntime>,
    toolStart: boolean,
    owner = current,
  ): Effect.fn.Return<AgentTaskRuntime, AgentLifecycleFailed> {
    const provider = input.provider ?? current.provider;
    const ownAccount =
      input.providerAccountId !== undefined
        ? input.providerAccountId
        : provider === current.provider
          ? threadAccountOf(current)
          : null;
    // A thread with no account of its own runs on its agent's account, on the agent's provider only.
    const accountId = ownAccount ?? (provider === owner.provider ? owner.providerAccountId : undefined);
    const model = yield* lifecycleStep("validate thread runtime", () => {
      if (provider !== current.provider && !input.model)
        throw new AgentSettingsRefused(
          toolStart
            ? "Include a model from list_models when changing provider."
            : sourceText("error.agent.modelProviderMismatch"),
        );
      const id = input.model ?? current.model;
      const found =
        this.#endpoints.available().find((option) => option.id === id && option.provider === provider) ??
        this.#providers.accountModels(provider, accountId).find((option) => option.id === id);
      if (!found)
        throw new AgentSettingsRefused(
          modelUnavailableError(id, provider, this.#endpoints.available(), this.#providers.status().providers ?? [])
            .message,
        );
      if (toolStart && input.reasoningEffort && !found.supportedReasoningEfforts.includes(input.reasoningEffort))
        throw new AgentSettingsRefused(
          `Unsupported reasoningEffort for ${id}. Choose from list_models or omit reasoningEffort.`,
        );
      return found;
    });
    const effort = input.reasoningEffort ?? current.reasoningEffort;
    return {
      provider,
      model: model.id,
      reasoningEffort: model.supportedReasoningEfforts.includes(effort) ? effort : model.defaultReasoningEffort,
      ...(ownAccount === null ? {} : { providerAccountId: ownAccount }),
    };
  }).bind(this);

  /**
   * Stores the runtime of one side thread. `fresh` is a thread that has no turn and no session yet. A
   * provider or account change of an existing thread moves its conversation as an agent's provider change
   * does: the work steps are read, the old sessions close, and the steps go to the new one.
   *
   * Failover: a usage limit or a provider error moves the agent's runtime, not a thread's. A thread with
   * its own runtime keeps it, and its turn fails and waits as the limit says; the person picks another
   * model for that thread, or returns it to the agent with `inherit`. A thread that follows its agent
   * moves with it, as before.
   */
  readonly #applyTaskRuntime = Effect.fn("AgentService.applyTaskRuntime")(function* (
    this: AgentService,
    task: AgentThreadRecord,
    runtime: AgentTaskRuntime | null,
    fresh: boolean,
    clearPending = false,
  ): Effect.fn.Return<void, AgentLifecycleFailed> {
    const agent = yield* this.#taskRuntimeOwner(task);
    const previous = agentWithThreadRuntime(agent, task.runtime);
    const next = agentWithThreadRuntime(agent, runtime);
    yield* lifecycleStep("validate thread runtime", () => {
      if (!fresh && this.#taskRuntimeBusy(task))
        throw new AgentSettingsRefused(sourceText("error.backend.threadStillRunning"));
      if (task.runOn !== null && runtime?.providerAccountId !== undefined)
        this.#requireRunnerAccount(agentWithThreadRuntime(agent, runtime), task.runOn);
    });
    yield* this.#validateTaskRuntime(agent, runtime);
    // The sessions of one account are not in the folder of another.
    const providerChanged =
      providerForAgent(previous) !== providerForAgent(next) ||
      agentProviderAccount(previous) !== agentProviderAccount(next);
    const captures: Array<readonly [ProviderSession, string]> = [];
    // The same account on another process: the old process closes the session before the new one opens it.
    if (!providerChanged && !fresh && processSlot(previous) !== processSlot(next)) {
      const session = this.#store.database.activeProviderSession(task.threadId, previous.provider);
      if (session) yield* this.#threads.releaseLoadedSession(session.externalSessionId);
    }
    if (providerChanged && !fresh) {
      yield* this.ensureProvider(providerForAgent(next));
      const sessions = yield* lifecycleStep("read provider sessions", () =>
        this.#store.database.listProviderSessions(task.threadId),
      );
      for (const session of sessions.filter((one) => one.state === "active")) {
        const steps = yield* this.#threads.readWorkSteps(session);
        if (steps !== null) captures.push([session, steps]);
      }
      for (const [session, steps] of captures) yield* this.#threads.saveWorkSteps(session, steps);
    }
    yield* lifecycleStep("store thread runtime", () => {
      // The handoff can await provider I/O. Recheck the thread before writing.
      const current = this.#tasks.require(task.agentId, task.taskId);
      if (current.closedAt !== task.closedAt || (!fresh && this.#taskRuntimeBusy(current)))
        throw new AgentSettingsRefused(sourceText("error.backend.threadStillRunning"));
      const database = this.#store.database;
      withDatabaseTransaction(database, () => {
        this.#tasks.setRuntime(task, runtime);
        if (clearPending) this.#tasks.setPendingRuntime(task, undefined);
        if (providerChanged) database.deactivateProviderSessions(task.threadId);
        else if (!fresh) {
          const session = database
            .listProviderSessions(task.threadId)
            .find((one) => one.state === "active" && one.provider === next.provider);
          if (session)
            database.updateProviderSessionConfig(session.id, task.threadId, next.model, next.reasoningEffort);
        }
      });
      this.#tasks.changed(task.agentId);
    });
    this.#drain.scheduleDrain(task.agentId);
  }).bind(this);

  /** Refuses a chat on a runner that is not signed in to the account that the chat chose. */
  #requireRunnerAccount(agent: AgentSummary, runOn: string): void {
    const refusal = this.#providers.runnerAccountRefusal(agent, runOn);
    if (refusal !== null) throw new AgentSettingsRefused(refusal);
  }

  /** The runners of the host (`session-runner-v1`), set once its Team API server runs. Null removes them. */
  setSessionRunners(port: SessionRunnerPort | null): void {
    this.#sessionRunners = port;
    this.#providers.setSessionRunners(port);
    port?.onAwaitedChanged?.(() => {
      if (this.#initialized && !this.#stopping) this.#drain.scheduleDrains(this.#store.list().map((agent) => agent.id));
    });
    port?.setLocalActiveTurnCounter?.((runOn = null) => {
      const seen = new Set<string>();
      let count = 0;
      for (const [agentId, snapshot] of this.#conversation.activeSnapshots()) {
        if (!snapshot.activeTurnId) continue;
        const key = snapshot.threadId ?? ownChatSession(agentId);
        if (seen.has(key)) continue;
        seen.add(key);
        const threadKey =
          snapshot.threadId !== null && this.#conversation.isTaskThread(snapshot.threadId) ? snapshot.threadId : null;
        if (sessionRunOn(this.#store.database, agentId, threadKey) !== runOn) continue;
        count += 1;
      }
      // A turn that starts has no active turn yet, and a limit of the owner counts it.
      for (const { agentId, threadId } of this.#drain.startingThreads()) {
        const key = threadId ?? ownChatSession(agentId);
        if (seen.has(key) || sessionRunOn(this.#store.database, agentId, threadId) !== runOn) continue;
        seen.add(key);
        count += 1;
      }
      return count;
    });
  }

  /**
   * Whose runners Auto may use for work that `sender` asked for. An agent, a routine and the host are no
   * member, so their work uses the runners of the member who manages the agent.
   */
  #runnerMember(agentId: string, sender: ConversationMessageSender | undefined): string | null {
    if (sender && !isAutomaticSender(sender)) return sender.id;
    return this.#sessionRunners?.memberFor?.(agentId) ?? null;
  }

  /**
   * The machine that a tool call named: null for this server, or a trusted server, by id or name.
   * A desktop stays a choice of a person. `updateSessionPlacement` checks access, connection and provider.
   */
  #namedMachine(agentId: string, name: string): string | null {
    const wanted = name.toLowerCase();
    if (wanted === HOME_MACHINE_ID) return null;
    const member = this.#runnerMember(agentId, undefined);
    const machines = member === null ? [] : (this.#sessionRunners?.machines?.(member, agentId) ?? []);
    const named = machines.filter((machine) => machine.name.toLowerCase() === wanted);
    const found = machines.find((machine) => machine.id === name) ?? (named.length === 1 ? named[0] : undefined);
    if (found?.kind === "home") return null;
    const servers = machines.filter(
      (machine) => machine.kind === "computer" && machine.machineKind === "server" && machine.trust === "owner-server",
    );
    if (!found)
      throw new AgentSettingsRefused(
        sourceText("error.agent.machineUnknown", {
          machine: name,
          choices: [HOME_MACHINE_ID, ...servers.map((machine) => machine.name)].join(", "),
        }),
      );
    // An offline computer may have no known kind, so its connection is checked first.
    if (!found.online) throw new AgentSettingsRefused(sourceText("error.agent.runnerOffline", { machine: found.name }));
    if (!servers.includes(found))
      throw new AgentSettingsRefused(sourceText("error.agent.machineManualOnly", { machine: found.name }));
    return found.id;
  }

  /** Where the first turn of an Auto chat can start now. Without runners, it is this server. */
  #autoPlacementFor(
    agent: AgentSummary,
    work: { memberId: string | null; text: string; attachments: number; portable: boolean; needsWorkspace?: boolean },
  ): AutoPlacement {
    const folders =
      agent.access === "workspace" ||
      workspaceAccessEnforced(agent) ||
      agent.additionalFolders?.length ||
      agent.excludedFolders?.length;
    const homeReason = folders ? "folders" : work.attachments && !work.portable ? "attachments" : undefined;
    const placement = this.#sessionRunners?.autoPlacement?.({
      memberId: work.memberId,
      agentId: agent.id,
      provider: providerForAgent(agent),
      // Only a runner with an isolated folder is available remotely, and only with the chosen account.
      needsWorkspace: work.needsWorkspace === true,
      homeOnly: homeReason !== undefined,
      account: this.#providers.runOnAccountKey(agent),
      needsAttachments: work.attachments > 0,
      ...(homeReason ? { homeReason } : {}),
      // A repository address requires GitHub reachability. Never send the text to candidate machines.
      needsGitHub: /\bgithub\.com[/:][\w.-]+\/[\w.-]+/iu.test(work.text),
    });
    return placement ?? { state: "ready", runOn: null };
  }

  /** The same for a task that waits, from what is stored now: its agent, and its queued messages. */
  #waitingAutoPlacement(agentId: string, taskId: string): AutoPlacement {
    const agent = this.#store.list().find((candidate) => candidate.id === agentId);
    const head = this.#mailbox.nextQueued(agentId, taskId);
    if (!agent || !head) return { state: "ready", runOn: null };
    const threadId = this.#tasks.threadId(taskId);
    const placement = this.#autoPlacementFor(agentForThread(this.#store.database, agent, threadId), {
      memberId: this.#runnerMember(agentId, head.senderMember),
      ...this.#mailbox.queuedWork(agentId, taskId),
    });
    // Nobody chose Auto for this thread, so a missing sign-in does not hold it: home shows that error.
    if (placement.state === "unavailable" && threadId !== null && threadAutoIsDefault(this.#store.database, threadId))
      return { state: "ready", runOn: null };
    return placement;
  }

  /** The sessions of an agent that run on a runner. A session that is not named runs on this server. */
  listSessionPlacements(agentId: string): AgentSessionPlacements {
    const tasks = this.#tasks.snapshot(agentId).tasks;
    const taskOf = new Map(tasks.map((task) => [task.threadId, task.id]));
    const automatic = autoPlacedThreads(
      this.#store.database,
      tasks.flatMap((task) => (task.threadId ? [task.threadId] : [])),
    );
    const autoTaskIds = tasks.filter((task) => task.threadId && automatic.has(task.threadId)).map((task) => task.id);
    return {
      agentId,
      ...(autoTaskIds.length ? { autoTaskIds } : {}),
      chat: sessionRunOn(this.#store.database, agentId, null),
      threads: listThreadRunOn(this.#store.database, agentId).flatMap(({ threadId, runOn }) => {
        const taskId = taskOf.get(threadId);
        return taskId ? [{ taskId, runOn }] : [];
      }),
    };
  }

  migrateIndependentThread(agentId: string, taskId: string | null, stage: StageConversation) {
    const agent = this.#store.get(agentId);
    if (!agent) throw new Error("Missing agent");
    const task = taskId === null ? null : this.#tasks.require(agentId, taskId);
    const thread = task?.threadId ?? agent.threadId;
    const busy =
      this.#mailbox.hasUnfinishedDelivery(agentId) ||
      (thread !== null && this.#conversation.loadedExecutionSnapshot(thread)?.activeTurnId != null);
    return migrateNativeConversation(this.#store.database, agent, task, busy, stage);
  }

  /**
   * Moves one session of an agent, its own chat (`taskId` null) or a side thread, to another machine:
   * this server (`runOn` null) or a runner. The caller has checked who may choose that runner.
   *
   * A session that has run before moves as a provider change does: a running turn or a started message
   * refuses the move, the provider sessions close so the next turn starts with a history handoff, and the
   * process on the old runner stops. Its work moves through git when its folder is a repository with a
   * remote: the old machine saves it to `pokebots/session-<id>`, and the new machine fetches that branch.
   * A save that fails refuses the move, so no work is left behind without notice. A move away from a
   * runner that cannot be reached now also refuses the move, with the refusal of that runner: it cannot
   * save its work or stop its process, so a move would strand its files and could run the session on
   * two machines. A session that has not run before has no work on the runner and can still move.
   */
  readonly updateSessionPlacement = Effect.fn("AgentService.updateSessionPlacement")(function* (
    this: AgentService,
    input: UpdateSessionPlacementInput,
    automatic = false,
  ): Effect.fn.Return<SessionPlacementResult, AgentLifecycleFailed> {
    yield* lifecycleStep("check chat owner", () =>
      requireNativeWriter(this.#store.database, input.agentId, input.taskId),
    );
    const agent = yield* lifecycleStep("find agent", () => {
      const found = this.#store.get(input.agentId);
      if (!found) throw new Error(sourceText("error.agent.unknown", { id: input.agentId }));
      return found;
    });
    const task =
      input.taskId === null
        ? null
        : yield* lifecycleStep("find task", () => this.#tasks.require(input.agentId, input.taskId ?? ""));
    const publicThreadId = task ? task.threadId : agent.threadId;
    const current = sessionRunOn(this.#store.database, agent.id, task ? task.threadId : null);
    const target = input.runOn;
    if (current === target) {
      if (!task && !automatic) setChatRunOn(this.#store.database, agent.id, target);
      if (task && (automatic || autoPlacedThreads(this.#store.database, [task.threadId]).has(task.threadId))) {
        yield* lifecycleStep("record session choice", () =>
          setThreadRunOn(this.#store.database, task.threadId, target, automatic),
        );
        // The person's choice also ends a wait for Auto, so the message can start.
        this.#drain.scheduleDrain(agent.id);
      }
      return { work: "none", branch: null };
    }
    const busy = () =>
      task
        ? this.#mailbox.taskStarted(task.agentId, task.taskId) ||
          this.#conversation.loadedExecutionSnapshot(task.threadId)?.activeTurnId != null ||
          this.#store.database.readActiveTurnId(task.agentId, task.threadId) !== null
        : this.#mailbox.chatStarted(agent.id) ||
          (publicThreadId !== null &&
            (this.#conversation.loadedExecutionSnapshot(publicThreadId)?.activeTurnId != null ||
              this.#store.database.readActiveTurnId(agent.id, publicThreadId) !== null));
    yield* lifecycleStep("validate session placement", () => {
      if (target !== null) {
        const runners = this.#sessionRunners;
        if (!runners) throw new AgentSettingsRefused(sourceText("error.agent.runnerUnknown"));
        // A Workspace only agent is confined to its workspace here; a runner has no such limit.
        if (agent.access === "workspace")
          throw new AgentSettingsRefused(sourceText("error.agent.runnerNeedsFullAccess"));
        const provider = providerForAgent(task ? agentWithThreadRuntime(agent, task.runtime) : agent);
        const refusal = runners.refusal(target, agent.id) ?? runners.providerRefusal(target, provider);
        if (refusal !== null) throw new AgentSettingsRefused(refusal);
        // A runner uses its own sign-in, so it must be signed in to each account that the chat chose.
        for (const runtime of task ? [task.runtime, task.pendingRuntime] : [null])
          this.#requireRunnerAccount(agentWithThreadRuntime(agent, runtime ?? null), target);
      }
      if (busy()) throw new AgentSettingsRefused(sourceText("error.backend.threadStillRunning"));
    });
    const sessions =
      publicThreadId === null
        ? []
        : yield* lifecycleStep("read provider sessions", () =>
            this.#store.database.listProviderSessions(publicThreadId),
          );
    let result: SessionPlacementResult = { work: "none", branch: null };
    const captures: Array<readonly [ProviderSession, string]> = [];
    if (sessions.length > 0 && publicThreadId !== null) {
      result = yield* this.#moveSessionWork(agent, task ? task.threadId : ownChatSession(agent.id), current, target);
      for (const session of sessions.filter((one) => one.state === "active")) {
        const steps = yield* this.#threads.readWorkSteps(session);
        if (steps !== null) captures.push([session, steps]);
      }
      // The git work and the reads take time, and a message sent in it can start a turn.
      yield* lifecycleStep("validate session placement", () => {
        if (busy()) throw new AgentSettingsRefused(sourceText("error.backend.threadStillRunning"));
      });
    }
    yield* lifecycleStep("store session placement", () => {
      requireNativeWriter(this.#store.database, input.agentId, input.taskId);
      if (task) setThreadRunOn(this.#store.database, task.threadId, target, automatic);
      else setChatRunOn(this.#store.database, agent.id, target, automatic);
      if (publicThreadId !== null) this.#store.database.deactivateProviderSessions(publicThreadId);
    });
    for (const [session, steps] of captures) yield* this.#threads.saveWorkSteps(session, steps);
    if (current !== null && this.#sessionRunners) {
      const runners = this.#sessionRunners;
      const session = task ? task.threadId : ownChatSession(agent.id);
      const client = runners.client(current, session);
      if (client) yield* this.#providers.stopRunnerClient(client);
      yield* runners.close(current, session);
    }
    if (task) this.#tasks.changed(task.agentId);
    this.#drain.scheduleDrain(agent.id);
    return result;
  }).bind(this);

  /**
   * Saves the work of a session on its old machine and fetches it on the new one. On this server the
   * work is the agent's workspace, which the save reads without changing its branch, index or files.
   */
  readonly #moveSessionWork = Effect.fn("AgentService.moveSessionWork")(function* (
    this: AgentService,
    agent: AgentSummary,
    session: string,
    from: string | null,
    to: string | null,
  ): Effect.fn.Return<SessionPlacementResult, AgentLifecycleFailed> {
    const runners = this.#sessionRunners;
    if (!runners) {
      if (from !== null)
        return yield* new AgentLifecycleFailed({
          operation: "save session work",
          cause: new AgentSettingsRefused(sourceText("error.agent.runnerUnknown")),
        });
      return { work: "none", branch: null };
    }
    const branch = `pokebots/session-${session.replace(/[^A-Za-z0-9_-]/gu, "_").slice(0, 100)}`;
    // A runner that cannot be reached now cannot save its work or stop its process. Refuse with the
    // refusal of that runner, as a failed save does, so its files stay with the session and no second
    // machine starts the same session.
    const sourceRefusal = from === null ? null : runners.refusal(from, agent.id);
    if (sourceRefusal !== null)
      return yield* new AgentLifecycleFailed({
        operation: "save session work",
        cause: new AgentSettingsRefused(sourceRefusal),
      });
    const pushed = yield* runners
      .pushWork(from, { agentId: agent.id, threadId: session, folder: agent.workspacePath, branch })
      .pipe(Effect.mapError((cause) => new AgentLifecycleFailed({ operation: "save session work", cause })));
    if (pushed.state === "not-git" || pushed.state === "no-remote") return { work: pushed.state, branch: null };
    if (pushed.state === "failed" || pushed.remoteUrl === null)
      return yield* new AgentLifecycleFailed({
        operation: "save session work",
        cause: new AgentSettingsRefused(
          sourceText("error.agent.workPushFailed", { reason: pushed.message ?? "git push failed" }),
        ),
      });
    const fetched = yield* runners
      .fetchWork(to, {
        agentId: agent.id,
        threadId: session,
        folder: agent.workspacePath,
        remoteUrl: pushed.remoteUrl,
        branch,
      })
      .pipe(Effect.catch(() => Effect.succeed({ state: "failed" as const, message: null })));
    return { work: fetched.state === "moved" ? "moved" : "failed", branch };
  });

  /** The member's read mark of each open side thread of the agent, at most `AGENT_THREAD_READS_LIMIT`. */
  listTaskReads(agentId: string, memberId: string, options?: ConversationMarkerExclusions): AgentTaskReadState[] {
    return this.#tasks
      .snapshot(agentId)
      .tasks.filter((task) => task.state !== "closed")
      .slice(0, AGENT_THREAD_READS_LIMIT)
      .map((task) => ({ taskId: task.id, ...this.#reader.readThread(memberId, task.threadId, options) }));
  }

  /** Moves the member's read mark of one side thread to a message of that thread. */
  markTaskRead(
    input: MarkAgentTaskReadInput,
    memberId: string,
    options?: ConversationMarkerExclusions,
  ): AgentTaskReadState {
    const task = this.#tasks.require(input.agentId, input.taskId);
    return {
      taskId: task.taskId,
      ...this.#reader.markThreadRead(memberId, task.threadId, input.throughMessageId, options),
    };
  }

  /**
   * Deletes the task's thread with its conversation and mailbox messages. It cancels the queued messages
   * first; a running turn must be stopped first, so a delete never ends work that the person did not
   * stop. The thread is archived before the first await, so no send or drain starts new work in it while
   * the provider sessions close. A delete that fails after that leaves the thread archived, and it can
   * open again.
   */
  readonly deleteTask = Effect.fn("AgentService.deleteTask")(function* (
    this: AgentService,
    input: AgentTaskInput,
  ): Effect.fn.Return<void, AgentLifecycleFailed> {
    const { task, wasOpen } = yield* lifecycleStep("archive task", () => {
      requireNativeWriter(this.#store.database, input.agentId, input.taskId);
      const found = this.#tasks.require(input.agentId, input.taskId);
      if (this.#conversation.loadedExecutionSnapshot(found.threadId)?.activeTurnId)
        throw new Error(sourceText("error.backend.threadStillRunning"));
      const wasOpen = found.closedAt === null;
      if (wasOpen) this.#tasks.close(found);
      return { task: found, wasOpen };
    });
    // Before the thread's messages go, so the question's card can still record that it expired.
    this.#attention.expireDetached(task.agentId, task.threadId);
    // A deleted thread is not reviewed: the person discarded it.
    yield* this.#memoryReview.forgetThread(task.agentId, task.threadId);
    yield* this.#returnTaskAnswers(task);
    for (const message of this.#mailbox.queuedTaskMessages(task.agentId, task.taskId))
      yield* this.cancelQueuedMessage(task.agentId, message.deliveryId);
    if (this.#mailbox.taskBusy(task.agentId, task.taskId)) {
      // A turn that started before the archive runs on, so the thread stays as the person left it.
      if (wasOpen) yield* this.reopenTask(input);
      return yield* new AgentLifecycleFailed({
        operation: "check task",
        cause: new Error(sourceText("error.backend.threadStillRunning")),
      });
    }
    // The person's messages and their files go with the thread. A message between the agent and another
    // agent stays in the other agent's history: a request from the thread and a teammate's answer to it.
    yield* this.#mailbox
      .deleteTaskMessages(task.agentId, task.taskId)
      .pipe(Effect.mapError(({ cause }) => new AgentLifecycleFailed({ operation: "delete task messages", cause })));
    // The provider sessions close only now: a thread that a failed step keeps resumes its own session
    // when it opens again. A turn that started meanwhile keeps the thread, also with its session.
    yield* lifecycleStep("check task", () => {
      if (this.#mailbox.taskBusy(task.agentId, task.taskId))
        throw new Error(sourceText("error.backend.threadStillRunning"));
    });
    yield* this.#forgetExecutionThread(task.threadId);
    yield* lifecycleStep("delete task", () => {
      if (this.#mailbox.taskBusy(task.agentId, task.taskId))
        throw new Error(sourceText("error.backend.threadStillRunning"));
      this.#tasks.delete(task);
    });
    // The pins of the thread went with it.
    this.#messagePins.messagesDeleted(task.agentId);
    this.#browser.unshareThread(task.threadId);
    this.#drain.scheduleDrain(task.agentId);
  }).bind(this);

  /**
   * Deletes one shown message from the agent's own chat or, with `taskId`, from a side thread. The
   * delete removes the message, its mailbox copy and its files from Pokebots, and no restart or sync
   * brings it back. The provider session can still hold the message.
   */
  deleteConversationMessage(
    input: DeleteConversationMessageInput,
    access: MessageDeleteAccess,
  ): Effect.Effect<void, MessageDeleteRefused | AgentLifecycleFailed> {
    return lifecycleStep("check chat owner", () =>
      requireNativeWriter(this.#store.database, input.agentId, input.taskId ?? null),
    ).pipe(
      Effect.flatMap(() => this.#messageDeletion.delete(input, access)),
      // The delete removed the pin of the message, if it had one.
      Effect.tap(() => Effect.sync(() => this.#messagePins.messagesDeleted(input.agentId))),
      Effect.catchTag("StoredStateFailure", ({ cause }) =>
        Effect.fail(new AgentLifecycleFailed({ operation: "deleteConversationMessage", cause })),
      ),
    );
  }

  /**
   * The Remove action of a thank-you card: takes the report off GitHub with the account of this
   * computer, and marks the card as removed.
   */
  withdrawFeedback(input: WithdrawFeedbackInput): Effect.Effect<WithdrawFeedbackResult, AgentLifecycleFailed> {
    return this.#feedbackWithdrawal.withdrawCard(input).pipe(
      Effect.map(({ status }) => ({ status })),
      Effect.catchTags({
        StoredStateFailure: ({ cause }) =>
          Effect.fail(new AgentLifecycleFailed({ operation: "withdrawFeedback", cause })),
        ToolOperationFailed: ({ cause }) =>
          Effect.fail(new AgentLifecycleFailed({ operation: "withdrawFeedback", cause })),
      }),
    );
  }

  /** The pinned messages of all chats of the agent: its own chat and its side threads. The newest pin is first. */
  listPinnedMessages(agentId: string): PinnedMessagesSnapshot {
    return this.#messagePins.list(agentId);
  }

  /** Pins or unpins one shown message for a person, and answers the pins of the agent after the change. */
  setMessagePinned(
    input: SetMessagePinnedInput,
    pinner: Extract<MessagePinner, { kind: "person" }>,
  ): Effect.Effect<PinnedMessagesSnapshot, MessagePinRefused | AgentLifecycleFailed> {
    return this.#messagePins
      .set(input, pinner)
      .pipe(
        Effect.catchTag("StoredStateFailure", ({ cause }) =>
          Effect.fail(new AgentLifecycleFailed({ operation: "setMessagePinned", cause })),
        ),
      );
  }

  acknowledgeFailedTurn(agentId: string, turnId: string): void {
    this.#turn.acknowledgeFailedTurn(agentId, turnId);
  }

  cancelQueuedMessage(agentId: string, deliveryId: string): Effect.Effect<void, AgentLifecycleFailed> {
    // The request never ran, so nothing holds the chat for it.
    const canceled = Effect.sync(() => this.#coding.requestCanceled(this.#mailbox.getDelivery(deliveryId)));
    return this.#queue.cancel(agentId, deliveryId).pipe(
      Effect.tap(() => canceled),
      Effect.mapError(
        (failure) => new AgentLifecycleFailed({ operation: "cancelQueuedMessage", cause: failure.cause }),
      ),
    );
  }

  /**
   * Gives a channel task that a spent plan holds back to its channel, so its assignment does not
   * reserve the host until the reset. A task of a channel routine set to skip is dropped instead.
   */
  #requeueChannelDelivery(deliveryId: string, continueWork = false): Effect.Effect<boolean> {
    return this.channels.requeueForLimit(deliveryId, continueWork);
  }

  /**
   * What a spent plan does to the queues it now holds. A channel task goes back to its channel, and
   * a wake lets each channel drop the queued tasks of routines set to skip. A routine set to skip
   * leaves the agent's queue too, because its result is no use when late; cancelling the delivery
   * settles the run.
   */
  readonly #settleHeldQueues = Effect.fn("AgentService.settleHeldQueues")(function* (
    this: AgentService,
    agentIds: readonly string[],
  ) {
    const failed = (failure: { readonly cause: unknown }) =>
      new AgentLifecycleFailed({ operation: "settleHeldQueues", cause: failure.cause });
    yield* this.channels.wake().pipe(Effect.mapError(failed));
    for (const agentId of agentIds) {
      for (const deliveryId of this.#mailbox.queuedDeliveryIds(agentId)) {
        if (
          !this.channels.store.assignmentForDelivery(deliveryId) ||
          !(yield* this.#requeueChannelDelivery(deliveryId))
        )
          continue;
        yield* this.#mailbox.cancel(agentId, deliveryId).pipe(Effect.mapError(failed));
        this.#mailboxSync.emitQueue(agentId);
      }
      const skipped = new Set(
        this.#routines
          .listRecordsFor(agentId)
          .filter((routine) => routine.limitPolicy === "skip")
          .map((routine) => routine.id),
      );
      if (skipped.size === 0) continue;
      // A routine that runs in its own side thread queues there, not in the chat.
      for (const delivery of [...this.listQueue(agentId).deliveries, ...this.#mailbox.taskRoutineDeliveries(agentId)]) {
        if (delivery.status !== "queued" || delivery.sender.kind !== "routine") continue;
        if (skipped.has(delivery.sender.routineId))
          yield* this.#queue.cancel(agentId, delivery.id).pipe(Effect.mapError(failed));
      }
    }
  });

  /** A saved edit is the editor's text, so `sender` becomes the sender of the message. */
  editQueuedMessage(
    agentId: string,
    input: QueueEditRequest,
    sender?: ConversationMessageSender,
  ): Effect.Effect<QueueSnapshot, AgentLifecycleFailed> {
    return this.#queue.edit(agentId, input, sender).pipe(
      Effect.tap(() => Effect.sync(() => this.#coding.requestEdited(input.deliveryId))),
      Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "editQueuedMessage", cause: failure.cause })),
    );
  }

  updateQueuedMessage(
    input: UpdateQueuedMessageInput,
    sender?: ConversationMessageSender,
  ): Effect.Effect<void, AgentLifecycleFailed> {
    return this.#queue.update(input, sender).pipe(
      Effect.tap(() => Effect.sync(() => this.#coding.requestEdited(input.deliveryId))),
      Effect.mapError(
        (failure) => new AgentLifecycleFailed({ operation: "updateQueuedMessage", cause: failure.cause }),
      ),
    );
  }

  reorderQueue(input: ReorderQueueInput): Effect.Effect<void, AgentLifecycleFailed> {
    return this.#queue
      .reorder(input)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "reorderQueue", cause: failure.cause })),
      );
  }

  steerQueuedMessage(input: SteerQueuedMessageInput): Effect.Effect<void, AgentLifecycleFailed> {
    return this.#queue
      .steer(input)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "steerQueuedMessage", cause: failure.cause }),
        ),
      );
  }

  /**
   * `sender` is the person the host saw send it. It is not part of `SendMessageInput`: the caller of
   * that input, a renderer or a Team API body, never names who it is. `timezone` is the zone of a
   * Team API member's client, when it sent one. `answersCard`: the text is a late answer to a question of the
   * agent, so internal work stays internal, as with an answer in time.
   *
   * A `clientMessageId` the same sender used for this agent within a day returns the first receipt. The
   * key is a hash, so it fits the identifier bound whatever the ids are, and has no `:`-separated
   * turn id for the mailbox to read.
   */
  readonly sendMessage = Effect.fn("AgentService.sendMessage")(function* (
    this: AgentService,
    input: SendMessageInput,
    sender?: ConversationMessageSender,
    timezone?: string,
    answersCard = false,
  ): Effect.fn.Return<QueuedMessageReceipt, AgentLifecycleFailed> {
    yield* lifecycleStep("check chat owner", () =>
      requireNativeWriter(this.#store.database, input.agentId, input.taskId ?? null),
    );
    if (!input.clientMessageId)
      return yield* this.#sendUserMessage(input, sender, timezone, undefined, false, false, answersCard);
    const idempotencyKey = userSendKey(sender, input.agentId, input.clientMessageId);
    // Every user message adds a key, and the map is persisted whole, so keys older than the window go.
    this.#mailbox.forgetIdempotencyKeys("user-send:", new Date(Date.now() - USER_SEND_RETRY_WINDOW_MS));
    const stored = this.#mailbox.receiptForKey(idempotencyKey);
    if (stored) return stored;
    const pending = this.#pendingUserSends.get(idempotencyKey);
    if (pending) return yield* Deferred.await(pending);
    const send = Deferred.makeUnsafe<QueuedMessageReceipt, AgentLifecycleFailed>();
    this.#pendingUserSends.set(idempotencyKey, send);
    return yield* this.#sendUserMessage(input, sender, timezone, idempotencyKey).pipe(
      Effect.onExit((exit) => Deferred.done(send, exit)),
      Effect.ensuring(Effect.sync(() => this.#pendingUserSends.delete(idempotencyKey))),
    );
  }).bind(this);

  readonly #sendUserMessage = Effect.fn("AgentService.sendUserMessage")(function* (
    this: AgentService,
    input: SendMessageInput,
    sender: ConversationMessageSender | undefined,
    timezone: string | undefined,
    idempotencyKey?: string,
    welcome = false,
    agentSetup = false,
    answersCard = false,
    // The people whose request a message of the host continues. Only for `CODING_SENDER_ID`.
    requesterIds?: string[],
  ) {
    const receivedAt = performance.now();
    const validateRecipient = yield* lifecycleStep("prepare message delivery", () =>
      this.#mailbox.prepareDelivery([input.agentId]),
    );
    if (this.#duplication.isPending(input.agentId))
      return yield* new AgentLifecycleFailed({
        operation: "send message",
        cause: new Error(sourceText("error.agent.unknown", { id: input.agentId })),
      });
    const agent = yield* this.#store
      .getOrCreate(input.agentId)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "load message agent", cause: failure.cause }),
        ),
      );
    yield* this.#providers
      .ensureProvider(providerForAgent(agent))
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "ensure message provider", cause: failure.cause }),
        ),
      );
    yield* lifecycleStep("validate message recipient", validateRecipient);
    // A message to a task runs in the task's own thread and lane, beside the agent's own chat.
    // Sending to an archived thread restores it first.
    const taskId = input.taskId;
    const task = taskId
      ? yield* this.#tasks
          .ensureOpen(agent.id, taskId)
          .pipe(Effect.mapError(({ cause }) => new AgentLifecycleFailed({ operation: "find message task", cause })))
      : null;
    const requester = isCodingSender(sender) ? (requesterIds?.length === 1 ? requesterIds[0] : undefined) : sender?.id;
    if (task)
      yield* this.#codingJobs.resumePaused(agent.id, agent.workspacePath, task.taskId, requester).pipe(
        Effect.mapError(
          () =>
            new AgentLifecycleFailed({
              operation: "resume remote coding job",
              cause: new Error(sourceText("error.backend.codingJobResumeFailed")),
            }),
        ),
      );
    // A person who writes in internal work talks to it directly, so it becomes a chat of its own. A message
    // that the host writes itself does not. This comes before the message is stored: a host that stops between
    // the two leaves no message of a person in a hidden thread.
    if (task && !answersCard && !isAutomaticSender(sender)) this.#tasks.promote(task);
    const marked = readArtifactRequest(input.text);
    const createArtifact = input.createArtifact === true || marked.createArtifact;
    const scripted = input.clientMessageId?.startsWith("automation:") === true;
    const receipt = yield* this.#mailbox
      .enqueue({
        sender: { kind: "user" },
        ...(sender ? { senderMember: sender } : {}),
        ...(task ? { taskId: task.taskId } : {}),
        recipientAgentIds: [agent.id],
        text: marked.text,
        ...(createArtifact ? { createArtifact: true as const } : {}),
        draftIds: input.attachmentDraftIds ?? [],
        ...(input.voiceRecordingDraftId ? { voiceRecordingDraftId: input.voiceRecordingDraftId } : {}),
        // A reply names a message of the thread that takes it: the agent's own chat, or the task's thread.
        replyToMessageId: input.replyToMessageId ?? null,
        ...(idempotencyKey ? { idempotencyKey } : {}),
        ...(welcome ? { welcome } : {}),
        ...(agentSetup ? { agentSetup } : {}),
        ...(scripted ? { scripted } : {}),
        ...(requesterIds ? { taskRequesterIds: requesterIds } : {}),
      })
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "enqueue message", cause: failure.cause })),
      );
    const [queued] = receipt.deliveries;
    const delivery = queued ? this.#mailbox.getDelivery(queued.id) : null;
    if (!delivery)
      return yield* new AgentLifecycleFailed({
        operation: "send message",
        cause: new Error(sourceText("error.agent.queuedMessageCreateFailed")),
      });
    if (input.clientMessageId) this.#turn.sendStages.stored(input.clientMessageId, delivery.delivery.id, receivedAt);
    // Durable before the drain below can start the message.
    this.#coding.readRequest(delivery);
    const fromCodingHost = isCodingSender(sender);
    // The task can close while the message is stored, and a closed task shows no queue to cancel it.
    if (task && this.#tasks.threadId(task.taskId) === null) {
      yield* this.cancelQueuedMessage(agent.id, delivery.delivery.id);
      // The send failed, so a retry with the same client id must send again, not get the cancelled receipt.
      if (idempotencyKey) this.#mailbox.forgetIdempotencyKey(idempotencyKey);
      return yield* new AgentLifecycleFailed({
        operation: "send message",
        cause: new Error(sourceText("error.backend.threadArchived")),
      });
    }
    if (timezone !== undefined) this.#routines.noteDeliveryTimezone(delivery.delivery.id, timezone);
    const targetThreadId = task?.threadId ?? agent.threadId;
    const snapshot = this.#conversation.ensureSnapshot(agent.id, targetThreadId);
    // A task message shows in the task's row until its turn starts, not in the agent's own chat.
    if (!task) this.#mailboxSync.syncMailboxMessages(snapshot);
    // The setup message is hidden, so the agent's welcome is the first preview.
    if (!task && !welcome && !fromCodingHost)
      yield* this.#store
        .updatePreview(
          agent.id,
          displayMessageReferences(
            delivery.delivery.text,
            delivery.delivery.attachments,
            agentNamesById(this.#store.list()),
            { fileHeadings: false },
          ) || delivery.delivery.attachments.map((item) => item.name).join(", "),
        )
        .pipe(
          // The message is already queued: a failed preview write must not leave it without a drain,
          // and a retry with the same id returns the stored receipt without one.
          Effect.catch((failure) =>
            Effect.sync(() => this.#emitError("message_preview_failed", failure.cause, agent.id)),
          ),
        );
    // A turn that waits on a question in this chat reads no message until that question is answered,
    // so the person who wrote instead would wait for it. A stopped turn clears its own questions. A
    // detached question of the chat closes also with no running turn, but not for the hidden welcome or
    // setup message, which the person did not write (#12449).
    const waitingTurnId = snapshot.activeTurnId;
    const releaseQuestions = Effect.sync(() => {
      // A late answer answers its own card. After a late takeover, an open question still needs its answer.
      if (!targetThreadId || fromCodingHost || answersCard) return;
      if (!welcome && !agentSetup)
        this.#attention.closeDetachedForUserMessage(agent.id, targetThreadId, scripted || isAutomaticSender(sender));
      if (waitingTurnId && waitingTurnId !== this.#stoppedTurn(agent.id, task?.taskId ?? null))
        this.#attention.releaseForUserMessage(agent.id, targetThreadId, waitingTurnId);
    });
    // Claude's steer puts the message in the CLI's input at once, so the question closes after it.
    // When the question closed first, the agent read "end your turn when the message is not in your
    // input" before the message came, and the message ran as a turn of its own below. An ACP steer
    // by prompt refuses while a question waits, and an ACP steer extension can wait for the tool call
    // to end, so for the other providers the question closes first, as before.
    // A side thread with its own provider steers through that provider.
    const turnAgent = agentForThread(this.#store.database, agent, task?.threadId ?? null);
    const steerFirst = providerForAgent(turnAgent) === "claude";
    if (!steerFirst) yield* releaseQuestions;
    yield* this.#steerWhenBusy(
      turnAgent,
      task,
      snapshot,
      delivery.delivery.id,
      true,
      false,
      steerFirst ? releaseQuestions : Effect.void,
      input.queueOnly === true,
    );
    if (!task) {
      this.#emit({ type: "agents-changed", agents: this.listAgents() });
      this.#conversation.emitConversation(snapshot);
    }
    this.#mailboxSync.emitQueue(agent.id);
    if (!fromCodingHost) this.#usageLimits.retry(agent.id);
    // A message to a thread with its own model lets one turn try that model's limit, as the agent path does.
    if (task && !fromCodingHost) this.#usageLimits.retryRuntime(turnAgent);
    this.#drain.scheduleDrain(agent.id);
    return receipt;
  }, Effect.uninterruptible).bind(this);

  /**
   * The current state of the tabs and threads that a message to this agent tags. Each is read only
   * when the prompt names it, and only for this agent: a tag of another agent's tab or thread reads
   * as closed or deleted. A tagged tab becomes usable in `threadId`, the thread that gets the prompt.
   * The share happens here, not when the message is queued, because a queued message can move to a
   * new task or be edited before it runs. The browser host checks the owner, so a tag that names
   * another agent's tab shares nothing.
   */
  #tagReferences(agentId: string, threadId: string | null): TagReferenceSource {
    // Any member can write in another chat, so work for the owner only reads as deleted there.
    const closed = (id: string) => isOwnerThread(id) && !(threadId && isOwnerThread(threadId));
    return {
      tab: (tabId) => {
        const owner = this.#browser.listTabs().find((tab) => tab.id === tabId)?.ownerThreadId ?? null;
        if (owner !== null && closed(owner)) return null;
        if (threadId) this.#browser.shareTab(tabId, { agentId, threadId });
        return this.#browser.agentTab(tabId, agentId);
      },
      thread: (taskId) => {
        if (!this.#tasks.has(agentId, taskId) || closed(taskId)) return null;
        const task = this.#tasks.publicTask(this.#tasks.require(agentId, taskId));
        const redact = (text: string | null | undefined) => (text ? this.#mcp.redact(text) : null);
        if (task.state === "running") return { title: task.title, state: "working", detail: redact(task.progress) };
        if (task.state === "queued") return { title: task.title, state: "queued", detail: null };
        if (task.outcome === "failed") return { title: task.title, state: "failed", detail: redact(task.error) };
        if (task.outcome === null) return { title: task.title, state: "idle", detail: null };
        // The start of the last answer says what the thread found; history_read gives the rest.
        const answer = this.#store.database.readAgentHistory(agentId, task.threadId, { author: "assistant", limit: 1 })
          .messages[0]?.message.text;
        return { title: task.title, state: task.outcome === "completed" ? "done" : "stopped", detail: redact(answer) };
      },
    };
  }

  /** The turn that the user stopped last in a lane: the agent's own chat, or one task. */
  #stoppedTurn(agentId: string, taskId: string | null): string | null {
    return taskId === null ? (this.#stoppedTurns.get(agentId) ?? null) : this.#tasks.stoppedTurn(taskId);
  }

  /**
   * Takes a message that arrives while the agent works into the running turn, when the agent's
   * busy-message mode is "steer". The message is from the user or from another agent. A provider
   * that cannot steer, or a routine run, keeps the message queued; `explain` says why on its row.
   * With `wait`, the result says what became of the message; otherwise the steer runs in the
   * background and the result is null. `afterSteer` runs when the provider has the message or will
   * not get it in this turn.
   */
  readonly #steerWhenBusy = Effect.fn("AgentService.steerWhenBusy")(function* (
    this: AgentService,
    agent: AgentSummary,
    task: Pick<AgentThreadRecord, "taskId" | "threadId"> | null,
    snapshot: ConversationSnapshot,
    deliveryId: string,
    explain: boolean,
    wait: boolean,
    afterSteer: Effect.Effect<void> = Effect.void,
    // The sender asked this one message to wait its turn (Cmd+Enter), so it is never steered.
    queueOnly = false,
  ): Effect.fn.Return<AgentMessageSteer> {
    const notSteered = <Reason extends AgentMessageSteer>(reason: Reason) => afterSteer.pipe(Effect.as(reason));
    const steerTurnId = this.#turnToSteer(agent.id, task?.taskId ?? null, snapshot);
    if (!steerTurnId) return yield* notSteered(null);
    if (queueOnly) return yield* notSteered("recipient-queues");
    // Different request tools need a new query. Never steer them into a running request.
    if (
      this.#mailbox.getDelivery(deliveryId)?.delivery.createArtifact ||
      this.#mailbox.createArtifactForTurn(steerTurnId)
    )
      return yield* notSteered("recipient-queues");
    // These reasons come first, so the sender is not told to select Steer when Steer would not help.
    // Only a message sent to steer gets a reason on its row.
    const steers = (agent.busyMessageMode ?? this.#busyMessageMode()) === "steer";
    // A custom agent steers only when its process reported `_session/steering` (`steersTurns`).
    const model = this.#drain.modelForTurn(agent.id, steerTurnId) ?? agent.model;
    if (!agentSteersTurns({ provider: providerForAgent(agent), model }, this.#endpoints.available())) {
      if (explain && steers) yield* this.#markSteerFallback(agent.id, deliveryId, "provider-unsupported");
      return yield* notSteered("provider-unsupported");
    }
    // A routine run's own session ends with the run, so a chat message waits for the next turn.
    if (this.#routineRunsIn(agent, task?.threadId ?? null)) {
      if (explain && steers) yield* this.#markSteerFallback(agent.id, deliveryId, "steer-failed");
      return yield* notSteered("routine-run");
    }
    if (!steers) return yield* notSteered("recipient-queues");
    const steer = this.#steerSentMessage(
      agent,
      snapshot.threadId ?? agent.threadId,
      deliveryId,
      steerTurnId,
      explain,
    ).pipe(Effect.ensuring(afterSteer));
    if (wait) return yield* steer;
    // The message is already queued, and the sender is answered without the wait for the provider.
    yield* steer.pipe(Effect.forkIn(this.#scope));
    return null;
  });

  /**
   * The running turn that a new message can join. A turn the user stopped is ending, and a message
   * steered into it would end with it.
   */
  #turnToSteer(agentId: string, taskId: string | null, snapshot: ConversationSnapshot): string | null {
    return snapshot.activeTurnId !== this.#stoppedTurn(agentId, taskId) ? snapshot.activeTurnId : null;
  }

  /**
   * A message from another agent, a request included, follows the recipient's busy-message mode, as
   * a message from the user does (`MailboxStore.joinsChatTurn`). Only a message for the recipient's
   * own chat can go into its running turn. The person did not send it, so a message that cannot
   * steer waits with no reason on its row. With `wait`, the sender learns if the message joined the
   * running turn, or why it waits (#6475). A turn that only a person's messages started stays theirs:
   * a message from an agent in it would make the tools that only a person can start refuse the
   * person's own request (#11165), so the message waits for a turn of its own.
   */
  #steerAgentMessage(recipientAgentId: string, deliveryId: string, wait: boolean): Effect.Effect<AgentMessageSteer> {
    const agent = this.#store.get(recipientAgentId);
    // A recipient with no loaded chat runs no turn, so its page is not read for this.
    const snapshot = this.#conversation.snapshotToUpdate(recipientAgentId);
    if (!agent || !snapshot || !this.#mailbox.joinsChatTurn(deliveryId)) return Effect.succeed(null);
    if (snapshot.activeTurnId && this.#personTurn(recipientAgentId, snapshot.activeTurnId)) return Effect.succeed(null);
    return this.#steerWhenBusy(agent, null, snapshot, deliveryId, false, wait);
  }

  /**
   * Whether only people on this computer sent the messages of this running turn. The drain links the
   * messages to a turn a moment after it publishes the turn, so until then the messages that start it
   * count. A team member on another computer cannot use the person-only tools, so their turn does not
   * hold messages from agents back.
   */
  #personTurn(agentId: string, turnId: string): boolean {
    const linked = this.#mailbox.findDeliveriesByTurn(agentId, turnId);
    const deliveries = linked.length > 0 ? linked : this.#mailbox.startingDeliveriesForAgent(agentId, null);
    return (
      deliveries.length > 0 &&
      deliveries.every(({ delivery }) => {
        if (delivery.sender.kind !== "user") return false;
        const member = this.#mailbox.senderMember(delivery.messageId);
        return member === undefined || !(this.channels.hooks.remotePerson?.(member.id) ?? false);
      })
    );
  }

  /**
   * Takes a message sent while the agent works into the running turn. The message is
   * queued before this runs, so a refusal leaves it there and starts when the turn ends; `explain`
   * says why on its row. Only a provider that reads a message at its next step is asked; the ACP
   * ones can hold a second prompt until the turn ends, which is a queue the user cannot see.
   */
  readonly #steerSentMessage = Effect.fn("AgentService.steerSentMessage")(function* (
    this: AgentService,
    agent: AgentSummary,
    threadId: string | null,
    deliveryId: string,
    turnId: string,
    explain: boolean,
  ): Effect.fn.Return<AgentMessageSteer> {
    return yield* this.#queue.steer({ agentId: agent.id, deliveryId, expectedTurnId: turnId }).pipe(
      Effect.as("steered" as const),
      Effect.catch((failure) =>
        Effect.gen({ self: this }, function* () {
          logger.warn("A message sent to steer the running turn waits in the queue.", {
            agentId: agent.id,
            error: failure.cause,
          });
          // When the turn ended in between, the message starts as the next turn or waits behind it
          // like any other, which is no fallback worth naming.
          if (this.#conversation.ensureSnapshot(agent.id, threadId).activeTurnId !== turnId) return null;
          if (explain) {
            yield* this.#markSteerFallback(agent.id, deliveryId, "steer-failed");
            this.#mailboxSync.emitQueue(agent.id);
          }
          return "steer-failed" as const;
        }),
      ),
    );
  });

  /** The reason is a label on the queue row, so a failed write leaves the message queued without it. */
  #markSteerFallback(agentId: string, deliveryId: string, reason: QueueSteerFallback): Effect.Effect<void> {
    return this.#mailbox
      .markSteerFallback(deliveryId, reason)
      .pipe(
        Effect.catch((failure) =>
          Effect.sync(() =>
            logger.warn("Could not record why a message waits in the queue.", { agentId, error: failure.cause }),
          ),
        ),
      );
  }

  /** The conversation that holds this message: the agent's own chat, or one of its threads. */
  #snapshotWithMessage(agentId: string, messageId: string): ConversationSnapshot | null {
    const own = this.#conversation.ensureSnapshot(agentId, null);
    if (own.agentId === agentId && own.messages.some((message) => message.id === messageId)) return own;
    if (own.threadId) {
      const [stored] = this.#store.database.readConversationMessages(agentId, own.threadId, [messageId]);
      if (stored) {
        own.messages.push(stored);
        return own;
      }
    }
    for (const threadId of this.#tasks.taskThreadIds(agentId)) {
      const loaded = this.#conversation.loadedExecutionSnapshot(threadId);
      if (loaded?.agentId === agentId && loaded.messages.some((message) => message.id === messageId)) return loaded;
      const [stored] = this.#store.database.readConversationMessages(agentId, threadId, [messageId]);
      if (!stored) continue;
      this.#conversation.registerTaskThread(agentId, threadId);
      const snapshot = this.#conversation.ensureSnapshot(agentId, threadId);
      if (snapshot.threadId !== threadId) continue;
      if (!snapshot.messages.some((message) => message.id === messageId)) snapshot.messages.push(stored);
      return snapshot;
    }
    return null;
  }

  /**
   * A new emoji on one of the agent's own replies is also the user's answer to that reply, so it is
   * queued as a reply that quotes the message: the agent continues without a typed answer. A removed
   * or unchanged reaction sends nothing. `sender` is the person the host saw react.
   */
  readonly setMessageReaction = Effect.fn("AgentService.setMessageReaction")(function* (
    this: AgentService,
    input: SetMessageReactionInput,
    sender?: ConversationMessageSender,
  ) {
    const agent = yield* this.#store
      .existing(input.agentId)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "load reaction agent", cause: failure.cause }),
        ),
      );
    const snapshot = this.#snapshotWithMessage(agent.id, input.messageId);
    const message = snapshot?.messages.find((candidate) => candidate.id === input.messageId);
    if (!snapshot || !message) {
      return yield* new AgentLifecycleFailed({
        operation: "set message reaction",
        cause: new Error(sourceText("error.agent.messageUnavailable")),
      });
    }
    const previous = this.#mailbox.reactionFor(agent.id, input.messageId);
    // A reply in a side thread gets its answer in that thread. A reply in an archived thread or in a
    // channel keeps the reaction only.
    const inThread = this.#conversation.isExecutionThread(snapshot.threadId);
    const threadTaskId = inThread && snapshot.threadId ? this.#tasks.taskForThread(snapshot.threadId) : null;
    const answerable = !inThread || (threadTaskId !== null && this.#tasks.openTaskIds(agent.id).includes(threadTaskId));
    // A reply that streams, failed or stopped is not one the user can answer yet.
    const answer =
      answerable && message.author === "assistant" && message.status === "completed" && input.emoji !== previous
        ? input.emoji
        : null;
    const saveReaction = (emoji: SetMessageReactionInput["emoji"]) =>
      this.#mailbox.setReaction(agent.id, input.messageId, { kind: "user" }, emoji).pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "set message reaction", cause: failure.cause }),
        ),
        Effect.tap(() =>
          Effect.sync(() => {
            this.#mailboxSync.syncMailboxMessages(snapshot);
            // A thread snapshot does not take the main chat's mailbox rows, so its reaction is painted here.
            if (inThread) {
              const reactions = this.#mailbox.reactionsFor(agent.id).get(input.messageId) ?? [];
              message.reactions = reactions;
              message.reaction = reactions.find((reaction) => reaction.actor.kind === "user")?.emoji ?? null;
            }
            this.#conversation.emitConversation(snapshot);
          }),
        ),
      );
    // The check and the save have no wait between them, so the same reaction twice sends one answer.
    yield* saveReaction(input.emoji);
    if (!answer) return;
    // When the answer cannot go, the old reaction comes back, so the user sees the failure and can try again.
    yield* this.#sendUserMessage(
      {
        agentId: agent.id,
        text: answer,
        replyToMessageId: input.messageId,
        ...(threadTaskId === null ? {} : { taskId: threadTaskId }),
      },
      sender,
      undefined,
    ).pipe(Effect.tapError(() => saveReaction(previous).pipe(Effect.ignore)));
  }, Effect.uninterruptible).bind(this);

  /** The channel, task or messaging thread of a delivery, or null for the agent's own chat. */
  #deliveryThreadId(deliveryId: string): string | null {
    const assignment = this.channels.store.assignmentForDelivery(deliveryId);
    return assignment
      ? this.channels.store.context(assignment.channelId, assignment.agentId).threadId
      : (this.#tasks.threadForDelivery(deliveryId) ?? this.messaging.threadForDelivery(deliveryId));
  }

  interrupt(agentId: string, turnId: string, executionThreadId?: string): Effect.Effect<void, AgentLifecycleFailed> {
    return Effect.suspend(() => {
      const taskId = executionThreadId ? this.#tasks.taskForThread(executionThreadId) : null;
      // A channel or an external chat has an execution thread and no task, and holds no coding work.
      if (!executionThreadId || taskId !== null) this.#coding.personStopped(agentId, taskId);
      return this.#stopTurn(agentId, turnId, executionThreadId);
    });
  }

  #stopTurn(agentId: string, turnId: string, executionThreadId?: string): Effect.Effect<void, AgentLifecycleFailed> {
    return Effect.suspend(() => {
      if (!executionThreadId) this.#stoppedTurns.set(agentId, turnId);
      this.#userStoppedTurns.add(turnId);
      const taskId = executionThreadId ? this.#tasks.taskForThread(executionThreadId) : null;
      // A Stop also ends the automatic plan continuation of its lane. A channel turn has none.
      const endContinuation =
        executionThreadId && taskId === null ? Effect.void : this.#drain.endPlanContinuation(agentId, taskId);
      const threadId = executionThreadId ?? this.#conversation.snapshotWithTurn(agentId, turnId)?.threadId;
      // A stopped turn keeps no device that the agent booked.
      const release = threadId ? this.#tools.releaseDeviceSessions(threadId) : Effect.void;
      return endContinuation.pipe(
        Effect.andThen(this.#interruptTurn(agentId, turnId, executionThreadId)),
        Effect.ensuring(Effect.forkDetach(release)),
      );
    }).pipe(Effect.asVoid);
  }

  /** Only the owner or a tracked creation can authorize a credentialed GitHub read. */
  chatPullKeys(owner: boolean, visible: (agentId: string) => boolean, requested?: string) {
    const keys = new Map<string, boolean>();
    const threads = [...this.#tasks.openExecutionThreads(), ...this.#store.list()];
    for (const { id, threadId } of threads) {
      if (
        !threadId ||
        !visible(id) ||
        (!owner && isOwnerThread(threadId)) ||
        this.channels.store.channelForThread(threadId) ||
        this.messaging.store.linkForThread(threadId)
      )
        continue;
      const opened = new Map<string, number>();
      const texts = this.#tasks.pullRequestTextsOf(threadId, opened);
      for (const text of texts.reverse()) {
        for (const ref of threadPullRequests([text]) ?? []) {
          if (!ref.number) continue;
          const key = pullRequestKey(ref);
          if (requested && key !== requested) continue;
          const trusted = owner || opened.has(text.toLowerCase()) || keys.get(key) === true;
          keys.set(key, trusted);
          if ((requested && trusted) || (!requested && keys.size >= 20)) return keys;
        }
      }
    }
    return keys;
  }

  /** Resolves a public chat id for a device card. Closed and external chats do not receive cards. */
  deviceConversation(threadId: string): AgentDeviceOrigin | null {
    if (this.channels.store.channelForThread(threadId) || this.messaging.store.linkForThread(threadId)) return null;
    const main = this.#store.list().find((agent) => agent.threadId === threadId);
    if (main) return { agentId: main.id, threadId };
    const side = this.#tasks.openExecutionThreads().find((thread) => thread.threadId === threadId);
    return side && !this.#tasks.isRoutineThreadId(threadId) ? { agentId: side.id, threadId } : null;
  }

  /** A person's picker added an approval request to the chat. */
  deviceSessionRequested(origin: AgentDeviceOrigin, requestId: string): void {
    if (this.deviceConversation(origin.threadId)?.agentId === origin.agentId)
      this.#tools.noteDeviceRequest(origin, requestId);
  }

  /** A person approved the paid device that an agent asked for. */
  deviceSessionApproved(member: string, origin: AgentDeviceOrigin, session: ShiplySession): void {
    if (this.deviceConversation(origin.threadId)?.agentId === origin.agentId)
      this.#tools.noteDeviceSession(member, origin, session);
  }

  /**
   * `mayStop` is for `interrupt_agent`, whose checks run before the await below. In that time the
   * turn can end, and the next one, which another sender can own, starts: ACP and Claude stop
   * whatever turn runs, not `turnId`. Or the user can steer a message into the turn. So the turn
   * must still run, and `mayStop` is asked again, just before the stop is sent. `false` means no
   * stop was sent.
   */

  readonly #interruptTurn = Effect.fn("AgentService.interruptTurn")(function* (
    this: AgentService,
    agentId: string,
    turnId: string,
    executionThreadId?: string,
    mayStop?: () => boolean,
  ) {
    const agent = yield* this.#store
      .existing(agentId)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "load interrupted agent", cause: failure.cause }),
        ),
      );
    // The turn ended, and only its Codex subagents work on: Codex stops a subagent only with a Stop of
    // its own turn (#11871). The client then also stops the subagents of that subagent.
    const children = executionThreadId || mayStop ? [] : this.#turn.workingCodexChildren(agentId, turnId);
    if (children.length > 0 && this.#turn.turnStartedAt(turnId) === null) {
      // Each subagent stops on its own: one that ended meanwhile does not keep the others working.
      const exits = yield* Effect.forEach(
        children,
        (child) =>
          Effect.exit(
            child.client.request(
              "turn/interrupt",
              { threadId: child.threadId, turnId: child.turnId },
              decodeRecordResponse,
            ),
          ),
        { concurrency: "unbounded" },
      );
      const failure = exits.every(Exit.isFailure) ? exits.find(Exit.isFailure) : undefined;
      if (failure) {
        return yield* new AgentLifecycleFailed({
          operation: "interrupt subagent turn",
          cause: Cause.squash(failure.cause),
        });
      }
      return true;
    }
    // No provider runs a turn whose end failed part way or whose provider exited, so it has nothing to
    // stop. The Stop then settles what Pokebots still holds for the turn, and the queue frees (#2214).
    // A turn that the drain started can wait for its `turn/started` with a snapshot already on it:
    // that turn is live, and only the provider can stop it. A turn whose normal end runs settles itself.
    if (!mayStop && this.#turn.turnStartedAt(turnId) === null && !this.#turn.isCompleting(turnId)) {
      const owner = this.#conversation.snapshotWithTurn(agentId, turnId);
      if (!owner || this.#turn.hasEnded(turnId)) {
        const deliveries = yield* lifecycleStep("find interrupted deliveries", () =>
          this.#mailbox.findDeliveriesByTurn(agentId, turnId),
        );
        if (owner || deliveries.length > 0) {
          const firstDelivery = deliveries[0]?.delivery.id;
          const threadId =
            executionThreadId ?? owner?.threadId ?? (firstDelivery ? this.#deliveryThreadId(firstDelivery) : null);
          yield* this.#turn.settleOrphanedTurn(agentId, threadId, turnId, "interrupted");
          return true;
        }
      }
    }
    const snapshot = [...this.#conversation.activeSnapshots()].find(
      ([id, snapshot]) => id === agentId && snapshot.activeTurnId === turnId,
    )?.[1];
    if (mayStop && (!snapshot || !mayStop())) return false;
    // A Stop for a turn that already ended must not reach the next turn: ACP and Claude stop the
    // running turn, whatever `turnId` says. A channel thread is not in these snapshots.
    if (!executionThreadId && !snapshot) return false;
    const targetThreadId = executionThreadId ?? snapshot?.threadId;
    const session = this.#runningSession(agent, targetThreadId);
    if (!session) return false;
    // The process that loaded the session: a side thread's own provider, or a runner (`session-runner-v1`).
    const loaded = this.#conversation.loadedClientFor(session);
    const client =
      loaded ??
      (yield* lifecycleStep("find interrupt provider", () => this.#providers.requireReadyClientForAgent(agent)));
    this.#images.interrupt(agentId, session, turnId);
    yield* client
      .request("turn/interrupt", { threadId: session, turnId }, decodeRecordResponse)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "interrupt turn", cause: failure.cause })),
      );
    return true;
  }, Effect.uninterruptible);

  /** Whether a routine run with its own session runs in this thread. No thread means the agent's chat. */
  #routineRunsIn(agent: AgentSummary, threadId: string | null): boolean {
    const publicThreadId = threadId ?? agent.threadId;
    return publicThreadId !== null && this.#conversation.routineSession(agent.id, publicThreadId) !== undefined;
  }

  /**
   * The provider session that runs the turn of this thread: a routine run's own session while one
   * runs in the thread, else the thread's active session. No thread means the agent's chat.
   */
  #runningSession(agent: AgentSummary, threadId: string | null | undefined): string | undefined {
    const publicThreadId = threadId ?? agent.threadId;
    if (!publicThreadId) return undefined;
    return (
      this.#conversation.routineSession(agent.id, publicThreadId) ??
      this.#store.database.activeProviderSession(
        publicThreadId,
        agentForThread(this.#store.database, agent, publicThreadId).provider,
      )?.externalSessionId
    );
  }

  readonly interruptAll = Effect.fn("AgentService.interruptAll")(function* (this: AgentService) {
    if (!this.#providers.isReady()) return;
    const requests: Effect.Effect<unknown>[] = [];
    for (const [agentId, snapshot] of this.#conversation.activeSnapshots()) {
      const turnId = snapshot.activeTurnId;
      if (!snapshot.threadId || !turnId) continue;
      const agent = this.#store.get(agentId);
      const session = agent ? this.#runningSession(agent, snapshot.threadId) : undefined;
      const client =
        agent && session
          ? (this.#conversation.loadedClientFor(session) ?? this.#providers.clientForAgent(agent))
          : null;
      if (!client || !session) continue;
      this.#images.interrupt(agentId, session, turnId);
      requests.push(
        client
          .request(
            "turn/interrupt",
            {
              threadId: session,
              turnId,
            },
            decodeRecordResponse,
          )
          .pipe(
            Effect.mapError(
              (failure) => new AgentLifecycleFailed({ operation: "interrupt active turn", cause: failure.cause }),
            ),
          )
          .pipe(
            Effect.catch((failure) => Effect.sync(() => this.#emitError("interrupt_failed", failure.cause, agentId))),
          ),
      );
    }
    yield* Effect.all(requests, { concurrency: "unbounded", discard: true });
  }, Effect.uninterruptible).bind(this);

  /** `responder` is absent for the person at this computer; the Team API gives the member who answers. */
  respondToPrompt(input: RespondToPromptInput, responder?: PromptResponder): Effect.Effect<void, AgentLifecycleFailed> {
    return this.#attention
      .respondToPrompt(input, responder)
      .pipe(
        Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "respondToPrompt", cause: failure.cause })),
      );
  }

  /** `responder` is absent for the person at this computer; the Team API gives the member who answers. */
  onHumanApproval?: (approval: AgentApproval) => void;
  respondToApproval(
    input: RespondToApprovalInput,
    responder?: ApprovalResponder,
  ): Effect.Effect<void, AgentLifecycleFailed> {
    const approval = this.pendingApproval(input.requestId);
    return this.#attention.respondToApproval(input, responder).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          if (approval) this.onHumanApproval?.(approval);
        }),
      ),
      Effect.mapError((failure) => new AgentLifecycleFailed({ operation: "respondToApproval", cause: failure.cause })),
    );
  }

  respondToBrowserSecret(input: LocalBrowserSecretResponse): Effect.Effect<void, AgentLifecycleFailed> {
    return this.#attention
      .respondToBrowserSecret(input)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "respondToBrowserSecret", cause: failure.cause }),
        ),
      );
  }

  /** `fromMember`: the answer came from a member's device through the Team API. `sender` is that member. */
  respondToBrowserTakeover(
    input: RespondToBrowserTakeoverInput,
    fromMember = false,
    sender?: ConversationMessageSender,
  ): Effect.Effect<void, AgentLifecycleFailed> {
    return this.#attention
      .respondToBrowserTakeover(input, fromMember, sender)
      .pipe(
        Effect.mapError(
          (failure) => new AgentLifecycleFailed({ operation: "respondToBrowserTakeover", cause: failure.cause }),
        ),
      );
  }

  /** `link` goes only to the renderer: the failure report and the log do not keep a page address. */
  #emitError(code: string, error: unknown, agentId?: string, context?: FailureContext, link?: string): void {
    const causeCode = context?.causeCode ?? classifyFailure(error);
    this.emit("failure", {
      ...context,
      code,
      ...(agentId !== undefined ? { agentId } : {}),
      causeCode,
    });
    // Redacted, because every error from a provider CLI arrives here on its way to the renderer
    // and the log, and a CLI quotes what it was given: a failure against a custom endpoint can
    // carry that endpoint's API key or a header value.
    const message = this.#mcp.redact(error instanceof Error ? error.message : String(error));
    // The renderer shows a general sentence for an empty, long or technical text, so this line is
    // the only record of the cause (#5222).
    errorLogger.warn("An agent error was reported.", {
      code,
      agentId: agentId ?? null,
      provider: context?.provider ?? null,
      model: context?.model ?? null,
      turnId: context?.turnId ?? null,
      causeCode,
      message: shortenDiagnostic(message),
    });
    this.#emit({
      type: "error",
      ...(agentId !== undefined ? { agentId } : {}),
      code,
      message,
      ...(context?.provider ? { provider: context.provider } : {}),
      ...(context?.model ? { model: context.model } : {}),
      ...(link ? { link } : {}),
    });
  }

  #emitRuntimeSnapshot(): void {
    this.#emit({ type: "runtime-snapshot", snapshot: this.getRuntimeSnapshot() });
  }

  /** The agent's chats for an instance transfer: its own chat, then each side thread. */
  readTransferHistory(agentId: string): HistoryThread[] {
    const agent = this.#store.get(agentId);
    if (!agent) return [];
    return this.#history
      .readThreads(agentId, agent.threadId)
      .map((thread) => (thread.main && agent.preview ? { ...thread, preview: agent.preview } : thread));
  }

  /** The stored file of a message's attachment, or null when it is gone. */
  resolveTransferFile(attachmentId: string) {
    return this.#history.resolveFile(attachmentId);
  }

  /**
   * Writes one chat of an imported agent, then tells the open views to read the agent again. The
   * history was read on the other computer, so it does not arrive unread for `readerId`.
   */
  readonly importTransferHistory = Effect.fn("AgentService.importTransferHistory")(function* (
    this: AgentService,
    input: ImportHistoryThreadInput,
    readerId: string,
  ): Effect.fn.Return<void, AgentHistoryTransferFailed> {
    const { threadId, lastMessageId } = yield* this.#history.importThread(input);
    if (lastMessageId) this.#reader.markThreadRead(readerId, threadId, lastMessageId);
    if (!input.thread.main) {
      // The parent chat has another id here, so only the messages say whose thread this is.
      if (input.thread.origin === "agent") this.#repairThreadOwnership();
      this.#tasks.changed(input.agentId);
    } else if (input.thread.preview) {
      // The sidebar shows the last message that the other computer showed.
      yield* this.#store
        .updatePreview(input.agentId, input.thread.preview)
        .pipe(Effect.mapError((failure) => new AgentHistoryTransferFailed({ cause: failure.cause })));
      this.#emit({ type: "agents-changed", agents: this.listAgents() });
    }
    this.#emit({
      type: "conversation-invalidated",
      agentId: input.agentId,
      revision: this.#store.database.readConversationRevision(input.agentId, threadId),
    });
  });

  #emit(event: AgentEvent, memberId?: string): void {
    recordAgentRestartActivity(event);
    if (event.type === "turn-started" || event.type === "turn-completed") this.#observeTurn(event);
    if (
      event.type === "queue-changed" ||
      event.type === "turn-started" ||
      event.type === "turn-completed" ||
      event.type === "agent-tasks-changed"
    )
      this.#queueWaits.touch();
    // The account in use is not saved: a new reading, as at start, sets it again.
    if (event.type === "usage-changed") for (const provider of AGENT_PROVIDERS) this.#refreshPoolInUse(provider);
    // A question to another agent's own chat starts and ends in a queue, and has no task event.
    if (event.type === "queue-changed") this.#planWaitsChanged(event.snapshot.agentId);
    // The end of a turn or of a wait can be what a worker's result waited for.
    if ((event.type === "turn-completed" || event.type === "waits-changed") && !this.#stopping)
      this.#workerReports?.checkSoon();
    this.#liveVoice?.observe(event);
    if (this.channels?.event(event) || this.messaging?.event(event, this.#scope) || this.#tasks?.event(event)) return;
    this.emit("event", event, memberId);
  }

  /** Removes live provider state for an execution thread before its durable rows are deleted. */

  readonly #forgetExecutionThread = Effect.fn("AgentService.forgetExecutionThread")(function* (
    this: AgentService,
    threadId: string,
  ) {
    // A deleted thread keeps no device that its agent booked.
    yield* this.#tools.releaseDeviceSessions(threadId);
    const sessions = yield* lifecycleStep("list execution sessions", () =>
      this.#store.database.listProviderSessions(threadId),
    );
    for (const session of sessions) yield* this.#threads.releaseDeletedSession(session.externalSessionId);
    for (const session of sessions)
      yield* this.#threads
        .deleteProviderSessionFiles(session.externalSessionId, session.id)
        .pipe(
          Effect.mapError(
            (failure) =>
              new AgentLifecycleFailed({ operation: "delete execution session files", cause: failure.cause }),
          ),
        );
    for (const session of sessions) {
      this.#conversation.unbindThread(session.externalSessionId);
      this.#conversation.unloadThread(session.externalSessionId);
      this.#compaction.endThread(session.externalSessionId);
    }
    this.#conversation.forgetExecutionThread(threadId);
    this.#turn.fileHistory.forgetThread(threadId);
  }, Effect.uninterruptible);
}

export class AgentLifecycleFailed extends Schema.TaggedError<AgentLifecycleFailed>()("AgentLifecycleFailed", {
  operation: Schema.String,
  cause: Schema.Defect(),
}) {}

/** How often a pool reads the usage of its accounts again while its agents work: the interval of the rail. */
const POOL_READ_INTERVAL_MS = 4 * 60_000;

/** Why `#usageLimitMove` changes an agent's model, when it is not the switch for a usage limit. */
type ModelMove = "return" | "provider-error" | "next-turn";

/** The fields of an update that a queued `pendingRuntime` holds. */
const RUNTIME_UPDATE_KEYS: ReadonlySet<string> = new Set([
  "agentId",
  "provider",
  "model",
  "reasoningEffort",
  "providerAccountId",
  "leaveUsageLimit",
]);

/** Fields that depend on the agent's provider, so they do not apply now while a provider change waits. */
const PROVIDER_BOUND_UPDATE_KEYS: ReadonlySet<string> = new Set(["access", "fastMode", "ultrafast"]);

/** `update` without the fields of `RUNTIME_UPDATE_KEYS`, which a provider change during work queues. */
function withoutRuntimeFields(update: AgentUpdate): AgentUpdate {
  const fields: AgentUpdate = { ...update };
  for (const key of RUNTIME_UPDATE_KEYS) if (key !== "agentId") Reflect.deleteProperty(fields, key);
  return fields;
}

const MODEL_SWITCH_TEXT = {
  "usage-limit": "status.agent.modelSwitchedForLimit",
  "usage-limit-ended": "status.agent.modelReturnedAfterLimit",
  "provider-error": "status.agent.modelSwitchedForError",
  "provider-error-ended": "status.agent.modelReturnedAfterError",
} as const;

function agentModelChoice(agent: AgentSummary): AgentModelChoice {
  return {
    provider: agent.provider,
    model: agent.model,
    ...(agent.providerAccountId ? { providerAccountId: agent.providerAccountId } : {}),
  };
}

/**
 * Logs each saved endpoint, of those the activated process read, that it lists no model of. The provider left it out
 * itself: OpenCode drops a provider that the user's own `enabled_providers`, `disabled_providers` or
 * policies deny (#6013). The model picker says only that the models are not listed; the cause is here.
 */
function logUnlistedEndpoints(
  harness: CustomProviderHarness,
  endpoints: readonly CustomProviderConfig[],
  catalog: readonly AgentModelOption[],
): void {
  const unlisted = endpoints
    .filter(
      (endpoint) => (endpoint.harness ?? DEFAULT_CUSTOM_PROVIDER_HARNESS) === harness && endpoint.models.length > 0,
    )
    .filter(
      (endpoint) => !catalog.some((option) => option.provider === harness && option.id.startsWith(`${endpoint.id}/`)),
    )
    .map((endpoint) => endpoint.id);
  if (unlisted.length === 0) return;
  logger.warn("The provider lists no model of a saved custom endpoint. Its own config can deny the endpoint id.", {
    provider: harness,
    endpointIds: unlisted,
  });
}

/** Whether Workspace only cannot run on `provider` here: its own process needs a sandbox that this computer lacks. */
function workspaceOnlyUnavailable(provider: AgentProvider): boolean {
  return agentProviderDescriptor(provider).workspaceEnforcement === "confined-process" && !canConfineProcesses();
}

function usageLimitOf(choice: AgentModelChoice): UsageLimitKey {
  return { provider: choice.provider, accountId: agentProviderAccount(choice), model: choice.model };
}

function sameUsageLimit(choice: AgentModelChoice, limit: UsageLimitKey): boolean {
  const own = usageLimitOf(choice);
  return own.provider === limit.provider && own.accountId === limit.accountId && own.model === limit.model;
}

function lifecycleStep<A>(operation: string, run: () => A): Effect.Effect<A, AgentLifecycleFailed> {
  return Effect.try({ try: run, catch: (cause) => new AgentLifecycleFailed({ operation, cause }) });
}

/** These tasks already run; stopping the service joins them without starting new work. */
function settleLifecycleTasks<A>(
  operation: string,
  tasks: readonly Effect.Effect<A, { readonly cause: unknown }>[],
): Effect.Effect<void> {
  return Effect.forEach(
    tasks,
    (task) =>
      task
        .pipe(Effect.mapError((failure) => new AgentLifecycleFailed({ operation: operation, cause: failure.cause })))
        .pipe(Effect.result),
    {
      concurrency: "unbounded",
      discard: true,
    },
  );
}

/** The messages of a failure and of its causes, from the outside in. */
function failureMessages(error: unknown): string[] {
  const messages: string[] = [];
  for (let cause = error; cause !== undefined && cause !== null && messages.length < 4; ) {
    messages.push(cause instanceof Error ? cause.message : String(cause));
    cause = cause instanceof Error ? cause.cause : undefined;
  }
  return messages;
}

/**
 * Where the local user, or an owner or admin through the Team API, may open an agent's file links:
 * anywhere in Full access, else in the workspace and the added folders.
 */
function localWorkspaceAccess(agent: AgentSummary): { allowOutside: boolean; allowedRoots: readonly string[] } {
  return { allowOutside: !workspaceAccessEnforced(agent), allowedRoots: agent.additionalFolders ?? [] };
}
