import { randomUUID } from "node:crypto";
import type { AgentQueueWaits, AgentSteerWaits } from "@pokebots/contracts/ipc";
import { AGENT_COLORS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-colors-v1";
import { AGENT_CREATE_OPERATION_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-create-operation-v1";
import {
  AGENT_FAST_MODE_CAPABILITY,
  AGENT_FAST_MODE_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-fast-mode-v1";
import { AGENT_HIDDEN_CAPABILITY, AGENT_HIDDEN_ROUTES } from "@pokebots/contracts/team-protocol/agent-hidden-v1";
import {
  AGENT_PENDING_RUNTIME_CAPABILITY,
  AGENT_PENDING_RUNTIME_ROUTES,
  pendingRuntimeUpdateBody,
} from "@pokebots/contracts/team-protocol/agent-pending-runtime-v1";
import {
  AGENT_SESSION_SETTINGS_CAPABILITY,
  AGENT_SESSION_SETTINGS_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-session-settings-v1";
import { AGENT_SPEED_CAPABILITY, AGENT_SPEED_ROUTES } from "@pokebots/contracts/team-protocol/agent-speed-v1";
import {
  ARTIFACT_REQUEST_CAPABILITY,
  ARTIFACT_REQUEST_ROUTE,
} from "@pokebots/contracts/team-protocol/artifact-request-v1";
import {
  BROWSER_SECRET_VAULT_CAPABILITY,
  BROWSER_SECRET_VAULT_ROUTES,
} from "@pokebots/contracts/team-protocol/browser-secret-vault-v1";
import { CHAT_COLORS_CAPABILITY } from "@pokebots/contracts/team-protocol/chat-colors-v1";
import {
  MESSAGE_QUEUE_ONLY_CAPABILITY,
  MESSAGE_QUEUE_ONLY_ROUTE,
} from "@pokebots/contracts/team-protocol/message-queue-only-v1";
import { MODEL_STEERING_CAPABILITY, MODEL_STEERING_ROUTES } from "@pokebots/contracts/team-protocol/model-steering-v1";
import {
  MODEL_VISIBILITY_CAPABILITY,
  MODEL_VISIBILITY_ROUTES,
} from "@pokebots/contracts/team-protocol/model-visibility-v1";
import {
  SIDEBAR_FOLDERS_CAPABILITY,
  SIDEBAR_FOLDERS_ROUTES,
} from "@pokebots/contracts/team-protocol/sidebar-folders-v1";
import { SIDEBAR_PINS_CAPABILITY, SIDEBAR_PINS_ROUTES } from "@pokebots/contracts/team-protocol/sidebar-pins-v1";
import {
  THREAD_SETTLEMENT_CAPABILITY,
  THREAD_SETTLEMENT_ROUTES,
} from "@pokebots/contracts/team-protocol/thread-settlement-v1";
import { WORKSPACE_BOOTSTRAP_CAPABILITY } from "@pokebots/contracts/team-protocol/workspace-bootstrap-v1";
import { WORKSPACE_ONLY_PROCESS_LIMIT_CAPABILITY } from "@pokebots/contracts/team-protocol/workspace-only-process-limit-v1";
import { AgentThreadLists } from "@pokebots/team-client/agent-thread-lists";
import { retryOperationIds } from "@pokebots/team-client/retry-operation-id";
// An agent's core surface: status, agents, conversations, the queue and the prompts
// a turn can raise. Memories, routines and attachments are their own registrars.
// Every one of these routes to the local service or to a remote server by the
// `serverId` in the request.

import {
  type AgentSessionPlacements,
  type AgentTaskInput,
  type AgentTaskReadState,
  type AgentTasksSnapshot,
  AUTO_MACHINE_ID,
  analyticsQuery,
  artifactRequestText,
  assertAnalyticsScope,
  assertHostAnalyticsScope,
  BROWSER_SECRET_RESPONSE_PATH,
  CHANNEL_DELETE_CAPABILITY,
  type ClientAgentSummary,
  canAdministerServer,
  DEFAULT_PROVIDER_ACCOUNT_ID,
  decodeAgentFastModels,
  decodeAgentModelListings,
  decodeAgentProfileDraft,
  decodeAgentSteeringModels,
  decodeChannel,
  decodeChannelPage,
  decodeChannelSummaries,
  decodeSaveAgentProfileResult,
  decodeSaveSkillSuggestionResult,
  hostAnalyticsQuery,
  isAgentModelOption,
  isAgentSessionPlacements,
  isSessionMachines,
  isSessionPlacementResult,
  LOCAL_SERVER_ID,
  parseAgentAnalyticsInput,
  parseAskSideQuestion,
  parseChannelCommand,
  parseChannelRead,
  parseGenerateAgentProfile,
  parseHostAnalyticsInput,
  parseLocalBrowserSecretResponse,
  parseResetAgentSessionSetting,
  parseSaveAgentProfile,
  parseSaveSkillSuggestion,
  parseSetAgentHiddenInput,
  parseSetAgentNotificationLevelInput,
  parseSetAgentSessionSetting,
  parseSetSidebarPinsInput,
  parseUpdateThreadSettlementInput,
  queueWaitsFromQueues,
  remoteBrowserSecretResponse,
  type SessionMachines,
  type SessionPlacementResult,
  type SetSidebarPinsInput,
  type SidebarLayoutAction,
  type SidebarLayoutSnapshot,
  type UpdateThreadSettlementInput,
  withFastServiceTiers,
  withModelListings,
  withSteeringModels,
  withUsageCredits,
  withWorkspaceOnlyLimit,
} from "@pokebots/contracts/ipc";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import {
  AGENT_ACTIVE_QUEUES_CAPABILITY,
  AGENT_ACTIVE_QUEUES_ROUTES,
  decodeAgentActiveQueues,
} from "@pokebots/contracts/team-protocol/agent-active-queues-v1";
import {
  AGENT_QUEUE_TASK_CAPABILITY,
  AGENT_QUEUE_TASK_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-queue-task-v1";
import {
  AGENT_QUEUE_WAITS_CAPABILITY,
  AGENT_QUEUE_WAITS_ROUTES,
  decodeAgentQueueWaitsResponse,
} from "@pokebots/contracts/team-protocol/agent-queue-waits-v1";
import {
  AGENT_STEER_WAITS_CAPABILITY,
  AGENT_STEER_WAITS_ROUTES,
  decodeAgentSteerWaitsResponse,
} from "@pokebots/contracts/team-protocol/agent-steer-waits-v1";
import {
  AGENT_TASKS_SUMMARIES_CAPABILITY,
  AGENT_TASKS_SUMMARIES_ROUTES,
  decodeAgentTasksSummaries,
} from "@pokebots/contracts/team-protocol/agent-tasks-summaries-v1";
import {
  AGENT_TASKS_SUMMARY_CAPABILITY,
  AGENT_TASKS_SUMMARY_ROUTES,
  mergeAgentTasksSummary,
} from "@pokebots/contracts/team-protocol/agent-tasks-summary-v1";
import { AGENT_TASKS_CAPABILITY, AGENT_TASKS_ROUTES } from "@pokebots/contracts/team-protocol/agent-tasks-v1";
import {
  AGENT_THREAD_ACCOUNT_CAPABILITY,
  AGENT_THREAD_ACCOUNT_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-thread-account-v1";
import {
  AGENT_THREAD_BRANCHES_CAPABILITY,
  AGENT_THREAD_BRANCHES_ROUTES,
  withAgentThreadBranches,
} from "@pokebots/contracts/team-protocol/agent-thread-branches-v1";
import {
  AGENT_THREAD_FILES_CAPABILITY,
  AGENT_THREAD_FILES_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-thread-files-v1";
import {
  AGENT_THREAD_LINEAGE_CAPABILITY,
  AGENT_THREAD_LINEAGE_ROUTES,
  withAgentThreadLineage,
} from "@pokebots/contracts/team-protocol/agent-thread-lineage-v1";
import {
  AGENT_THREAD_PAGES_CAPABILITY,
  AGENT_THREAD_PAGES_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-thread-pages-v1";
import {
  AGENT_THREAD_PENDING_RUNTIME_CAPABILITY,
  AGENT_THREAD_PENDING_RUNTIME_ROUTES,
  withPendingThreadRuntimes,
} from "@pokebots/contracts/team-protocol/agent-thread-pending-runtime-v1";
import {
  AGENT_THREAD_AUTO_CAPABILITY,
  AGENT_THREAD_AUTO_ROUTES,
  AGENT_THREAD_PLACEMENT_CAPABILITY,
  AGENT_THREAD_PLACEMENT_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-thread-placement-v1";
import {
  AGENT_THREAD_PURPOSE_CAPABILITY,
  AGENT_THREAD_PURPOSE_ROUTES,
  withAgentThreadPurposes,
} from "@pokebots/contracts/team-protocol/agent-thread-purpose-v1";
import {
  AGENT_THREAD_QUEUE_CAPABILITY,
  AGENT_THREAD_QUEUE_ROUTES,
  withAgentThreadQueues,
} from "@pokebots/contracts/team-protocol/agent-thread-queue-v1";
import {
  AGENT_THREAD_READS_CAPABILITY,
  AGENT_THREAD_READS_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-thread-reads-v1";
import {
  AGENT_THREAD_REPLIES_CAPABILITY,
  AGENT_THREAD_REPLIES_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-thread-replies-v1";
import {
  AGENT_THREAD_REQUESTS_CAPABILITY,
  AGENT_THREAD_REQUESTS_ROUTES,
  withAgentThreadRequests,
} from "@pokebots/contracts/team-protocol/agent-thread-requests-v1";
import {
  AGENT_THREAD_RUNTIME_CAPABILITY,
  AGENT_THREAD_RUNTIME_ROUTES,
  withAgentThreadRuntimes,
} from "@pokebots/contracts/team-protocol/agent-thread-runtime-v1";
import { AGENT_THREADS_CAPABILITY, AGENT_THREADS_ROUTES } from "@pokebots/contracts/team-protocol/agent-threads-v1";
import {
  AGENT_USAGE_LIMIT_CAPABILITY,
  AGENT_USAGE_LIMIT_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-usage-limit-v1";
import {
  AGENT_WAITS_CAPABILITY,
  AGENT_WAITS_ROUTES,
  decodeAgentWaitsResponse,
} from "@pokebots/contracts/team-protocol/agent-waits-v1";
import {
  AGENT_WORKERS_CAPABILITY,
  AGENT_WORKERS_ROUTES,
  withAgentWorkers,
} from "@pokebots/contracts/team-protocol/agent-workers-v1";
import { CHANNEL_ROUTES } from "@pokebots/contracts/team-protocol/channels-v1";
import { CHAT_HISTORY_CAPABILITY, CHAT_HISTORY_ROUTES } from "@pokebots/contracts/team-protocol/chat-history-v1";
import {
  CONTEXT_COMPACT_CAPABILITY,
  CONTEXT_COMPACT_ROUTES,
} from "@pokebots/contracts/team-protocol/context-compact-v1";
import { CONTEXT_RESET_CAPABILITY, CONTEXT_RESET_ROUTES } from "@pokebots/contracts/team-protocol/context-reset-v1";
import {
  CONVERSATION_FILE_SEARCH_CAPABILITY,
  CONVERSATION_FILE_SEARCH_ROUTES,
  decodeConversationFileSearchResponse,
} from "@pokebots/contracts/team-protocol/conversation-file-search-v1";
import {
  CONVERSATION_UNREAD_FROM_CAPABILITY,
  CONVERSATION_UNREAD_FROM_ROUTE,
} from "@pokebots/contracts/team-protocol/conversation-unread-from-v1";
import { CLAUDE_ARTIFACT_REQUEST_CAPABILITY } from "@pokebots/contracts/team-protocol/current";
import {
  decodeFeedbackWithdrawResult,
  FEEDBACK_WITHDRAW_CAPABILITY,
  FEEDBACK_WITHDRAW_ROUTES,
} from "@pokebots/contracts/team-protocol/feedback-withdraw-v1";
import { MESSAGE_DELETE_CAPABILITY, MESSAGE_DELETE_ROUTES } from "@pokebots/contracts/team-protocol/message-delete-v1";
import {
  decodeMessagePinsResponse,
  MESSAGE_PINS_CAPABILITY,
  MESSAGE_PINS_ROUTES,
} from "@pokebots/contracts/team-protocol/message-pins-v1";
import {
  decodePendingApprovalResponse,
  PENDING_APPROVAL_CAPABILITY,
  PENDING_APPROVAL_ROUTES,
} from "@pokebots/contracts/team-protocol/pending-approval-v1";
import {
  PROVIDER_ACCOUNTS_CAPABILITY,
  PROVIDER_ACCOUNTS_ROUTES,
} from "@pokebots/contracts/team-protocol/provider-accounts-v1";
import {
  SESSION_RUNNER_V2_CAPABILITY,
  SESSION_RUNNER_V2_ROUTES,
} from "@pokebots/contracts/team-protocol/session-runner-v2";
import {
  decodeSideQuestionResponse,
  SIDE_QUESTION_CAPABILITY,
  SIDE_QUESTION_ROUTES,
} from "@pokebots/contracts/team-protocol/side-question-v1";
import { SKILL_LEARNING_CAPABILITY, SKILL_LEARNING_ROUTES } from "@pokebots/contracts/team-protocol/skill-learning-v1";
import { USAGE_CREDITS_CAPABILITY, USAGE_CREDITS_ROUTES } from "@pokebots/contracts/team-protocol/usage-credits-v1";
import { sourceText } from "@pokebots/i18n/source";
import { createPokebotsLogger } from "@pokebots/logging";
import { Effect } from "effect";
import { duplicateAgentIntoLayout } from "../../backend/agent/duplication-gate";
import type { AgentService } from "../../backend/agent-service";
import { runCauseEffect } from "../../backend/effect-boundary";
import { canConfineProcesses } from "../../backend/process-confinement";
import type { SidebarLayoutStore } from "../../backend/sidebar-layout-store";
import type { NotificationChat } from "../desktop-notifications";
import type { HostService } from "../host-service";
import type { LibraryFoldersService } from "../library-folders-service";
import { runMessageDelete } from "../message-delete-refusal";
import { type MessageLinkRelay, openHttpLink } from "../message-link-relay";
import { runMessagePin } from "../message-pin-refusal";
import type { ModelVisibility } from "../model-visibility";
import {
  decodeAccountUsageFromHost,
  decodeAgentAnalyticsFromHost,
  decodeAgentModelOptions,
  decodeAgentSessionSettingsFromHost,
  decodeAgentSummaries,
  decodeAgentSummary,
  decodeHiddenAgentsFromHost,
  decodeHostAnalyticsFromHost,
  decodeInstalledSkillsFromHost,
  decodeQueuedMessageReceipt,
  decodeQueueSnapshot,
  decodeRemoteAgentTask,
  decodeRemoteAgentTasks,
  decodeRemoteAgentTasksSummary,
  decodeRemoteAgentThreadBranches,
  decodeRemoteAgentThreadLineage,
  decodeRemoteAgentThreadQueues,
  decodeRemoteAgentThreadRequests,
  decodeRemoteAgentThreadRuntimes,
  decodeRemoteAgentWorkers,
  decodeRemoteTaskConversation,
  decodeRemoteTaskPage,
  decodeRemoteTaskReadState,
  decodeRemoteTaskReadStates,
  decodeRemoteTaskWindow,
  decodeSidebarLayoutSnapshot,
  decodeSidebarPinsFromHost,
  decodeThreadSettlementFromHost,
  decodeUsageCreditsList,
} from "../remote-agent-decoding";
import { decodeConversationReadState } from "../remote-conversation-decoding";
import { acceptEmpty, decodeVoid, type ResponseDecoder } from "../remote-host-decoding";
import type { RemoteServerManager } from "../remote-server-manager";
import type { SessionRunnerHost } from "../session-runner-host";
import { OWNER_PIN_KEY, type SidebarPinStore } from "../sidebar-pin-store";
import type { SkillMarketplaceService } from "../skill-marketplace-service";
import type { ThreadSettlementService } from "../thread-settlement";
import { OWNER_SETTLEMENT_KEY } from "../thread-settlement-store";
import {
  agentRequest,
  parseAcknowledgeFailedTurn,
  parseAgentId,
  parseAgentIdList,
  parseAgentTask,
  parseApprovalResponse,
  parseBranchAgentTask,
  parseBrowserTakeoverResponse,
  parseCancelAgentWait,
  parseCancelMessageLink,
  parseCancelQueuedMessage,
  parseChannelId,
  parseCreateAgent,
  parseDeleteChannelMessage,
  parseDeleteConversationMessage,
  parseInterrupt,
  parseMarkAgentTaskRead,
  parseMarkConversationRead,
  parseMarkConversationUnread,
  parseMessageReaction,
  parseOpenMessageLink,
  parseOptionalAgentId,
  parsePasteMessageLink,
  parsePromptResponse,
  parseQueueEdit,
  parseReadAgentTaskAround,
  parseReadAgentTaskPage,
  parseReadConversationPage,
  parseReadPendingApprovalInput,
  parseReadSavedConversationPage,
  parseRenameAgentTask,
  parseReorderQueue,
  parseRunQueuedMessageAsTask,
  parseSearchConversationFiles,
  parseSearchConversationMessages,
  parseSendMessage,
  parseSendSteerNow,
  parseSetAgentAvatar,
  parseSetChannelImage,
  parseSetMessagePinned,
  parseSidebarFolderAction,
  parseStartAgentTask,
  parseSteerQueuedMessage,
  parseUpdateAgent,
  parseUpdateAgentTaskRuntime,
  parseUpdateQueuedMessage,
  parseUpdateSessionPlacement,
  parseWithdrawFeedback,
} from "./agent-inputs";
import { eventPayloadHandler, type IpcGroupHandlers } from "./define-ipc-group";
import { readRemoteAgentStatus } from "./remote-agent-status";
import { routeToServer } from "./route-to-server";
import { scopedHandler, scopedQueryHandler } from "./scoped-handler";

/** The fields of a move to another model at a usage limit. */
const USAGE_LIMIT_MOVE_FIELDS: ReadonlySet<string> = new Set([
  "agentId",
  "provider",
  "model",
  "reasoningEffort",
  "providerAccountId",
  "leaveUsageLimit",
]);

/** Its lines also go to the provider log. See `PROVIDER_LOG_PREFIXES`. */
const modelLogger = createPokebotsLogger("provider-models");
const colorLogger = createPokebotsLogger("agent-colors");
/** A create on a joined server whose answer got lost sends its id again and gets the first agent. */
const createOperationId = retryOperationIds(randomUUID);
const accountLogger = createPokebotsLogger("provider-accounts");

/** A joined server without `agent-tasks-v1`, or a task request that it cannot carry, fails with a reason. */
function taskRemoteUnsupported(): never {
  throw new Error(sourceText("error.backend.threadRemoteUnsupported"));
}

/**
 * The body of an `agent-tasks-v1` request: the agent, with the task, the text of a start or message, or
 * both. Only the `agent-thread-files-v1` and `agent-thread-replies-v1` routes carry `attachmentDraftIds`,
 * and only `agent-thread-replies-v1` carries `replyToMessageId`.
 */
interface RemoteTaskBody {
  agentId: string;
  taskId?: string;
  text?: string;
  attachmentDraftIds?: string[];
  replyToMessageId?: string;
  clientMessageId?: string;
  /** `agent-queue-task-v1`: the queued message to move into a task. */
  deliveryId?: string;
}

function agentTaskBody(input: AgentTaskInput): AgentTaskInput {
  return { agentId: input.agentId, taskId: input.taskId };
}

/**
 * Names each member of a model list that fails `isAgentModelOption`, and returns the list unchanged.
 * The preload refuses the whole list for one such member and has no log of its own, so without this
 * the window shows "Invalid agent model response." and nothing records which model it was.
 */
function logRejectedModels<T>(models: T, source: "local" | "remote"): T {
  if (!Array.isArray(models)) return models;
  for (const model of models) {
    if (isAgentModelOption(model)) continue;
    modelLogger.warn("A model list member fails the contract, so the window refuses the list.", {
      source,
      provider: isDynamicRecord(model) && typeof model.provider === "string" ? model.provider : null,
      id: isDynamicRecord(model) && typeof model.id === "string" ? model.id : null,
    });
  }
  return models;
}

function decodeSessionMachines(value: unknown): SessionMachines {
  if (!isSessionMachines(value)) throw new Error("Invalid session machines.");
  return value;
}

function decodeSessionPlacements(value: unknown): AgentSessionPlacements {
  if (!isAgentSessionPlacements(value)) throw new Error("Invalid session placements.");
  return value;
}

function decodeSessionPlacementResult(value: unknown): SessionPlacementResult {
  if (!isSessionPlacementResult(value)) throw new Error("Invalid session placement.");
  return value;
}

export interface AgentIpcDependencies {
  service: AgentService;
  sidebarLayout: SidebarLayoutStore;
  /** The Library folders of this computer: a deleted agent takes its folders with it. */
  libraryFolders: Pick<LibraryFoldersService, "removeAgent">;
  sidebarPins: SidebarPinStore;
  /** Where the sidebar puts each chat, for the owner of this computer and each member. */
  threadSettlement: ThreadSettlementService;
  host: HostService;
  remoteServers: RemoteServerManager;
  skills: SkillMarketplaceService;
  messageLinks: MessageLinkRelay;
  openExternal: (url: string) => Promise<void>;
  /** The models that the model picker shows. Only the local list is filtered here; a host filters its own. */
  modelVisibility: Pick<ModelVisibility, "picker">;
  /** Closes the shown notifications of a chat that the user read while an app window has focus. */
  closeChatNotifications: (serverId: string, chat: NotificationChat) => void;
  /** The runners of this computer's own server (`session-runner-v1`). */
  sessionRunners: Pick<SessionRunnerHost, "machines">;
}

export function agentIpcHandlers({
  sessionRunners,
  service,
  sidebarLayout,
  libraryFolders,
  sidebarPins,
  threadSettlement,
  host,
  remoteServers,
  skills,
  messageLinks,
  openExternal,
  modelVisibility,
  closeChatNotifications,
}: AgentIpcDependencies): Pick<IpcGroupHandlers, "agent"> {
  // The local user may choose only a runner that the machine list gives them for this agent.
  const requireLocalRunner = (agentId: string, runOn: string) => {
    const machine = sessionRunners.machines(host.currentMemberId(), agentId).find((item) => item.id === runOn);
    if (machine?.kind !== "computer") throw new Error(sourceText("error.agent.runnerNotAllowed"));
  };
  const remoteTaskRequest = <T>(serverId: string, path: string, decoder: ResponseDecoder<T>, body: RemoteTaskBody) => {
    if (!remoteServers.supportsCapability(serverId, AGENT_TASKS_CAPABILITY)) taskRemoteUnsupported();
    // `agent-tasks-v1` carries text only; a host with `agent-thread-files-v1` takes files on its own routes.
    if (body.attachmentDraftIds?.length && !remoteServers.supportsCapability(serverId, AGENT_THREAD_FILES_CAPABILITY))
      taskRemoteUnsupported();
    if (body.replyToMessageId && !remoteServers.supportsCapability(serverId, AGENT_THREAD_REPLIES_CAPABILITY))
      taskRemoteUnsupported();
    return runCauseEffect(remoteServers.request(serverId, path, decoder, { method: "POST", body }));
  };
  const remoteThreadSettlement = (
    serverId: string,
    path: string,
    body: UpdateThreadSettlementInput | Record<never, never>,
  ) => {
    if (!remoteServers.supportsCapability(serverId, THREAD_SETTLEMENT_CAPABILITY))
      throw new Error(sourceText("error.team.threadSettlementUnsupported"));
    return runCauseEffect(
      remoteServers.request(serverId, path, decodeThreadSettlementFromHost, { method: "POST", body }),
    );
  };
  const saveRemoteSidebarPins = (serverId: string, path: string, body: SetSidebarPinsInput) => {
    if (!remoteServers.supportsCapability(serverId, SIDEBAR_PINS_CAPABILITY))
      throw new Error(sourceText("error.team.sidebarPinsUnsupported"));
    return runCauseEffect(remoteServers.request(serverId, path, decodeSidebarPinsFromHost, { method: "POST", body }));
  };
  // The context-compact-v1 codec has already checked the empty reply.
  const remoteCompact = async (serverId: string, path: string, body: AgentTaskInput | { agentId: string }) => {
    if (!remoteServers.supportsCapability(serverId, CONTEXT_COMPACT_CAPABILITY))
      throw new Error(sourceText("error.team.contextCompactUnsupported"));
    await runCauseEffect(remoteServers.request(serverId, path, acceptEmpty, { method: "POST", body }));
  };
  // The chat-history-v1 codec has already checked the empty reply. The host says why it refuses.
  const remoteChatHistory = async (
    serverId: string,
    path: string,
    body: { agentId: string } | { channelId: string },
    unsupported: "error.team.channelContextUnsupported" | "error.team.historyDeleteUnsupported",
  ) => {
    if (!remoteServers.supportsCapability(serverId, CHAT_HISTORY_CAPABILITY)) throw new Error(sourceText(unsupported));
    await runCauseEffect(remoteServers.request(serverId, path, acceptEmpty, { method: "POST", body }));
  };
  // The message-delete-v1 codec has already checked the empty reply. The host says why it refuses.
  const remoteMessageDelete = async (
    serverId: string,
    path: string,
    body: { agentId: string; taskId?: string; messageId: string } | { channelId: string; messageId: string },
  ) => {
    if (!remoteServers.supportsCapability(serverId, MESSAGE_DELETE_CAPABILITY))
      throw new Error(sourceText("error.backend.messageDeleteUnsupported"));
    await runCauseEffect(remoteServers.request(serverId, path, acceptEmpty, { method: "POST", body }));
  };
  const remoteThreadRequest = (serverId: string, path: string, body: AgentTaskInput & { title?: string }) => {
    if (!remoteServers.supportsCapability(serverId, AGENT_THREADS_CAPABILITY)) taskRemoteUnsupported();
    return runCauseEffect(remoteServers.request(serverId, path, acceptEmpty, { method: "POST", body }));
  };
  // `sidebar-folders-v1` reads the layout with the parent of each folder. A released route answers it
  // without them, so a result of one is read again: the renderer would show the folders flat.
  const remoteFolderLayout = (serverId: string, body: SidebarLayoutAction | Record<string, never>) =>
    runCauseEffect(
      remoteServers.request(
        serverId,
        "type" in body ? SIDEBAR_FOLDERS_ROUTES.actions : SIDEBAR_FOLDERS_ROUTES.read,
        decodeSidebarLayoutSnapshot,
        { method: "POST", body },
      ),
    );
  // The save or the copy is done when the second read starts. A failed read keeps the layout of the
  // answer, so the caller does not try again and make a second agent; the next layout event has the parents.
  const withRemoteFolders = async <T extends { layout: SidebarLayoutSnapshot }>(serverId: string, result: T) =>
    remoteServers.supportsCapability(serverId, SIDEBAR_FOLDERS_CAPABILITY)
      ? { ...result, layout: await remoteFolderLayout(serverId, {}).catch(() => result.layout) }
      : result;
  /**
   * Puts a new remote agent on the account that the user chose. The agent exists, so a failed or
   * unsupported account change does not fail the create: the agent starts on the provider's own sign-in.
   */
  const withCreatedAgentAccount = async (
    serverId: string,
    agent: ClientAgentSummary,
    accountId: string | undefined,
  ): Promise<ClientAgentSummary> => {
    if (
      accountId === undefined ||
      accountId === DEFAULT_PROVIDER_ACCOUNT_ID ||
      !remoteServers.supportsCapability(serverId, PROVIDER_ACCOUNTS_CAPABILITY)
    )
      return agent;
    try {
      await runCauseEffect(
        remoteServers.request(serverId, PROVIDER_ACCOUNTS_ROUTES.agent, acceptEmpty, {
          method: "POST",
          body: { agentId: agent.id, accountId },
        }),
      );
      return { ...agent, providerAccountId: accountId };
    } catch {
      accountLogger.warn("The account of a new remote agent was not set. The agent uses the provider's own sign-in.");
      return agent;
    }
  };
  /** The threads of one agent on the released routes, for a server without `agent-tasks-summaries-v1`. */
  const readRemoteTaskList = (
    serverId: string,
    agentId: string,
  ): Promise<{ snapshot: AgentTasksSnapshot; reads?: AgentTaskReadState[] }> => {
    const init = { method: "POST", body: { agentId } } as const;
    const withPending = (snapshot: AgentTasksSnapshot) =>
      remoteServers.supportsCapability(serverId, AGENT_THREAD_PENDING_RUNTIME_CAPABILITY)
        ? remoteServers.request(
            serverId,
            AGENT_THREAD_PENDING_RUNTIME_ROUTES.list,
            (value) => withPendingThreadRuntimes(snapshot, value),
            init,
          )
        : Effect.succeed(snapshot);
    // Only a thread that an agent started has a purpose, so another list needs no read.
    const withPurposes = (snapshot: AgentTasksSnapshot) =>
      remoteServers.supportsCapability(serverId, AGENT_THREAD_PURPOSE_CAPABILITY) &&
      snapshot.tasks.some((task) => task.origin === "agent")
        ? remoteServers
            .request(
              serverId,
              AGENT_THREAD_PURPOSE_ROUTES.list,
              (value) => withAgentThreadPurposes(snapshot, value),
              init,
            )
            .pipe(
              // The threads show as chats until the next read. Without this, the agent had no thread list.
              Effect.catch(() => Effect.succeed(snapshot)),
            )
        : Effect.succeed(snapshot);
    if (remoteServers.supportsCapability(serverId, AGENT_TASKS_SUMMARY_CAPABILITY)) {
      return runCauseEffect(
        Effect.gen(function* () {
          const summary = yield* remoteServers.request(
            serverId,
            AGENT_TASKS_SUMMARY_ROUTES.summary,
            decodeRemoteAgentTasksSummary,
            init,
          );
          const { snapshot, reads } = mergeAgentTasksSummary(summary);
          return { snapshot: yield* withPending(yield* withPurposes(snapshot)), reads };
        }),
      );
    }
    const branched = remoteServers.supportsCapability(serverId, AGENT_THREAD_BRANCHES_CAPABILITY);
    const queued = remoteServers.supportsCapability(serverId, AGENT_THREAD_QUEUE_CAPABILITY);
    const requested = remoteServers.supportsCapability(serverId, AGENT_THREAD_REQUESTS_CAPABILITY);
    const withRuntime = remoteServers.supportsCapability(serverId, AGENT_THREAD_RUNTIME_CAPABILITY);
    return runCauseEffect(
      Effect.gen(function* () {
        // All five read-only queries take `{ agentId }` and do not depend on each other;
        // running them concurrently turns a 5-RTT serial waterfall into 1 RTT.
        const [initialSnapshot, links, requests, runtimes, queues] = yield* Effect.all(
          [
            remoteServers.request(serverId, AGENT_TASKS_ROUTES.list, decodeRemoteAgentTasks, init),
            branched
              ? remoteServers.request(
                  serverId,
                  AGENT_THREAD_BRANCHES_ROUTES.list,
                  decodeRemoteAgentThreadBranches,
                  init,
                )
              : Effect.succeed(null),
            requested
              ? remoteServers.request(
                  serverId,
                  AGENT_THREAD_REQUESTS_ROUTES.list,
                  decodeRemoteAgentThreadRequests,
                  init,
                )
              : Effect.succeed(null),
            withRuntime
              ? remoteServers.request(serverId, AGENT_THREAD_RUNTIME_ROUTES.list, decodeRemoteAgentThreadRuntimes, init)
              : Effect.succeed(null),
            queued
              ? remoteServers.request(serverId, AGENT_THREAD_QUEUE_ROUTES.list, decodeRemoteAgentThreadQueues, init)
              : Effect.succeed(null),
          ],
          { concurrency: "unbounded" },
        );
        let snapshot = initialSnapshot;
        if (links) snapshot = withAgentThreadBranches(snapshot, links.branches);
        // Read after the list, so that each listed worker has them. Only a thread that an agent
        // started can have a parent chat.
        const started = snapshot.tasks.filter((task) => task.origin === "agent");
        const [workers, lineage] = yield* Effect.all(
          [
            started.some((task) => task.activeTurnId) &&
            remoteServers.supportsCapability(serverId, AGENT_WORKERS_CAPABILITY)
              ? remoteServers.request(serverId, AGENT_WORKERS_ROUTES.list, decodeRemoteAgentWorkers, init)
              : Effect.succeed(null),
            started.length > 0 && remoteServers.supportsCapability(serverId, AGENT_THREAD_LINEAGE_CAPABILITY)
              ? remoteServers.request(serverId, AGENT_THREAD_LINEAGE_ROUTES.list, decodeRemoteAgentThreadLineage, init)
              : Effect.succeed(null),
          ],
          { concurrency: "unbounded" },
        );
        if (workers) snapshot = withAgentWorkers(snapshot, workers);
        if (lineage) snapshot = withAgentThreadLineage(snapshot, lineage);
        if (requests) snapshot = withAgentThreadRequests(snapshot, requests);
        // A thread that picked its own model shows it; one that follows its agent shows none.
        if (runtimes) snapshot = withAgentThreadRuntimes(snapshot, runtimes);
        snapshot = yield* withPurposes(snapshot);
        return { snapshot: yield* withPending(queues ? withAgentThreadQueues(snapshot, queues) : snapshot) };
      }),
    );
  };
  /** Whether a joined server lets this user see and choose the account of one thread. The server checks it again. */
  const mayChooseThreadAccount = (serverId: string): boolean =>
    remoteServers.supportsCapability(serverId, AGENT_THREAD_ACCOUNT_CAPABILITY) &&
    canAdministerServer(remoteServers.list().find((server) => server.id === serverId)?.role);
  const remoteThreadLists = new Map<string, AgentThreadLists>();
  /** The thread lists of one joined server, which reads the lists of many agents in one request. */
  const threadListsOf = (serverId: string): AgentThreadLists => {
    const known = remoteThreadLists.get(serverId);
    if (known) return known;
    const lists = new AgentThreadLists({
      paged: () => remoteServers.supportsCapability(serverId, AGENT_TASKS_SUMMARIES_CAPABILITY),
      readsWithList: () => remoteServers.supportsCapability(serverId, AGENT_TASKS_SUMMARY_CAPABILITY),
      readsAfterList: true,
      page: (body) =>
        runCauseEffect(
          remoteServers.request(serverId, AGENT_TASKS_SUMMARIES_ROUTES.list, decodeAgentTasksSummaries, {
            method: "POST",
            body: { ...body },
          }),
        ),
      list: (agentId) => readRemoteTaskList(serverId, agentId),
      accounts: () =>
        mayChooseThreadAccount(serverId)
          ? (method, path, decode, body) =>
              runCauseEffect(remoteServers.request(serverId, path, decode, { method, ...(body ? { body } : {}) }))
          : null,
      reads: (agentId) =>
        runCauseEffect(
          remoteServers.request(serverId, AGENT_THREAD_READS_ROUTES.list, decodeRemoteTaskReadStates, {
            method: "POST",
            body: { agentId },
          }),
        ),
    });
    remoteThreadLists.set(serverId, lists);
    return lists;
  };
  const watchedSenders = new Set<number>();
  return {
    agent: {
      getStatus: scopedQueryHandler({
        local: () => service.getStatus(),
        remote: (serverId) =>
          runCauseEffect(
            remoteServers.supportsCapability(serverId, WORKSPACE_BOOTSTRAP_CAPABILITY)
              ? remoteServers.readWorkspaceBootstrapField(serverId, "status")
              : readRemoteAgentStatus(remoteServers, serverId),
          ),
      }),
      getRuntimeSnapshot: scopedQueryHandler({
        local: () => service.getRuntimeSnapshot(),
        remote: async () => {
          await runCauseEffect(remoteServers.refreshRuntimeSnapshots());
          return null;
        },
      }),
      getHostAnalytics: scopedHandler(parseHostAnalyticsInput, {
        local: (input) => service.getHostAnalytics(input),
        remote: (input, serverId) =>
          remoteServers.supportsCapability(serverId, "host-analytics")
            ? runCauseEffect(
                remoteServers.request(serverId, `${TEAM_API_ROUTES.analytics}?${hostAnalyticsQuery(input)}`, (value) =>
                  assertHostAnalyticsScope(decodeHostAnalyticsFromHost(value), input),
                ),
              )
            : null,
      }),
      getAnalytics: scopedHandler(parseAgentAnalyticsInput, {
        local: (input) => service.getAnalytics(input),
        remote: (input, serverId) =>
          remoteServers.supportsCapability(serverId, "agent-analytics")
            ? runCauseEffect(
                remoteServers.request(
                  serverId,
                  `${TEAM_API_ROUTES.agent.analytics(input.agentId)}?${analyticsQuery(input)}`,
                  (value) => assertAnalyticsScope(decodeAgentAnalyticsFromHost(value), input),
                ),
              )
            : null,
      }),
      getUsage: scopedHandler(parseOptionalAgentId, {
        local: (agentId) => runCauseEffect(service.getUsage(agentId)),
        remote: (agentId, serverId) => {
          if (agentId && !remoteServers.supportsCapability(serverId, "model-scoped-usage")) return { limits: [] };
          const usage = remoteServers.request(
            serverId,
            agentId ? TEAM_API_ROUTES.agent.usage(agentId) : TEAM_API_ROUTES.agents.usage,
            decodeAccountUsageFromHost,
          );
          // The released usage routes do not say whether an account works on credits. `usage-credits-v1`
          // does, and it is optional: when its read fails, the reading shows as from a host without it.
          if (!remoteServers.supportsCapability(serverId, USAGE_CREDITS_CAPABILITY)) return runCauseEffect(usage);
          const credits = remoteServers
            .request(serverId, USAGE_CREDITS_ROUTES.list, decodeUsageCreditsList, { method: "POST", body: {} })
            .pipe(Effect.orElseSucceed(() => []));
          return runCauseEffect(
            Effect.all([usage, credits], { concurrency: "unbounded" }).pipe(
              Effect.map(([reading, rows]) => withUsageCredits(reading, rows)),
            ),
          );
        },
      }),
      listModels: scopedQueryHandler({
        local: async () =>
          withWorkspaceOnlyLimit(
            await runCauseEffect(modelVisibility.picker(logRejectedModels(service.listModels(), "local"))),
            !canConfineProcesses(),
          ),
        remote: (serverId) => {
          const models = remoteServers.request(serverId, TEAM_API_ROUTES.agents.models, (value) =>
            decodeAgentModelOptions(logRejectedModels(value, "remote")),
          );
          // The released model list drops the fast tiers and the picker listing, so a host with
          // `agent-speed-v1` (or the older `agent-fast-mode-v1`) or `model-visibility-v1` gives them on
          // their own routes. Both are optional: when a route fails, the picker gets the models with
          // no Speed select or listing. Only `agent-speed-v1` lists Ultrafast tiers and Claude models.
          const fastRoute = remoteServers.supportsCapability(serverId, AGENT_SPEED_CAPABILITY)
            ? AGENT_SPEED_ROUTES.models
            : remoteServers.supportsCapability(serverId, AGENT_FAST_MODE_CAPABILITY)
              ? AGENT_FAST_MODE_ROUTES.models
              : null;
          return runCauseEffect(
            Effect.gen(function* () {
              const fast = fastRoute
                ? remoteServers
                    .request(serverId, fastRoute, decodeAgentFastModels, {
                      method: "POST",
                      body: {},
                    })
                    .pipe(Effect.orElseSucceed(() => []))
                : Effect.succeed([]);
              const listings = remoteServers.supportsCapability(serverId, MODEL_VISIBILITY_CAPABILITY)
                ? remoteServers
                    .request(serverId, MODEL_VISIBILITY_ROUTES.listing, decodeAgentModelListings, {
                      method: "POST",
                      body: {},
                    })
                    .pipe(Effect.orElseSucceed(() => []))
                : Effect.succeed([]);
              // `model-steering-v1` lists the custom agent models that steer. A host without it, or a
              // failed read, leaves them unmarked: the composer then shows Send now for them.
              const steering = remoteServers.supportsCapability(serverId, MODEL_STEERING_CAPABILITY)
                ? remoteServers
                    .request(serverId, MODEL_STEERING_ROUTES.list, decodeAgentSteeringModels, {
                      method: "POST",
                      body: {},
                    })
                    .pipe(Effect.orElseSucceed(() => []))
                : Effect.succeed([]);
              // The four requests go to the same host at the same time.
              const [options, fastModels, listed, steered] = yield* Effect.all([models, fast, listings, steering], {
                concurrency: "unbounded",
              });
              return withWorkspaceOnlyLimit(
                withSteeringModels(withModelListings(withFastServiceTiers(options, fastModels), listed), steered),
                remoteServers.supportsCapability(serverId, WORKSPACE_ONLY_PROCESS_LIMIT_CAPABILITY),
              );
            }),
          );
        },
      }),
      readAgentSessionSettings: scopedHandler(parseAgentId, {
        local: (agentId) => runCauseEffect(service.readAgentSessionSettings(agentId)),
        remote: (agentId, serverId) => {
          if (!remoteServers.supportsCapability(serverId, AGENT_SESSION_SETTINGS_CAPABILITY))
            throw new Error(sourceText("error.team.agentSettingsUnsupported"));
          return runCauseEffect(
            remoteServers.request(serverId, AGENT_SESSION_SETTINGS_ROUTES.read, decodeAgentSessionSettingsFromHost, {
              method: "POST",
              body: { agentId },
            }),
          );
        },
      }),
      setAgentSessionSetting: scopedHandler(parseSetAgentSessionSetting, {
        local: (input) => runCauseEffect(service.setAgentSessionSetting(input)),
        remote: (input, serverId) => {
          if (!remoteServers.supportsCapability(serverId, AGENT_SESSION_SETTINGS_CAPABILITY))
            throw new Error(sourceText("error.team.agentSettingsUnsupported"));
          return runCauseEffect(
            remoteServers.request(serverId, AGENT_SESSION_SETTINGS_ROUTES.set, decodeAgentSessionSettingsFromHost, {
              method: "POST",
              body: input,
            }),
          );
        },
      }),
      resetAgentSessionSetting: scopedHandler(parseResetAgentSessionSetting, {
        local: (input) => runCauseEffect(service.resetAgentSessionSetting(input)),
        remote: (input, serverId) => {
          if (!remoteServers.supportsCapability(serverId, AGENT_SESSION_SETTINGS_CAPABILITY))
            throw new Error(sourceText("error.team.agentSettingsUnsupported"));
          return runCauseEffect(
            remoteServers.request(serverId, AGENT_SESSION_SETTINGS_ROUTES.reset, decodeAgentSessionSettingsFromHost, {
              method: "POST",
              body: input,
            }),
          );
        },
      }),
      listHiddenAgents: scopedQueryHandler({
        local: () => service.listHiddenAgents(),
        // A server without `agent-hidden-v1` cannot hide an agent, so it has no hidden agents.
        remote: (serverId) => {
          if (!remoteServers.supportsCapability(serverId, AGENT_HIDDEN_CAPABILITY)) return { agents: [] };
          return runCauseEffect(
            remoteServers.request(serverId, AGENT_HIDDEN_ROUTES.read, decodeHiddenAgentsFromHost, {
              method: "POST",
              body: {},
            }),
          );
        },
      }),
      setAgentHidden: scopedHandler(parseSetAgentHiddenInput, {
        local: (input) => runCauseEffect(service.setAgentHidden(input)),
        remote: (input, serverId) => {
          if (!remoteServers.supportsCapability(serverId, AGENT_HIDDEN_CAPABILITY))
            throw new Error(sourceText("error.team.agentHideUnsupported"));
          return runCauseEffect(
            remoteServers.request(serverId, AGENT_HIDDEN_ROUTES.set, decodeHiddenAgentsFromHost, {
              method: "POST",
              body: input,
            }),
          );
        },
      }),
      // The manager keeps the levels of each server, so the server list shows the level that they set.
      listAgentNotificationLevels: scopedQueryHandler({
        local: () => remoteServers.cachedNotificationLevels(LOCAL_SERVER_ID),
        remote: (serverId) => runCauseEffect(remoteServers.notificationLevels(serverId)),
      }),
      setAgentNotificationLevel: scopedHandler(parseSetAgentNotificationLevelInput, {
        local: (input) => runCauseEffect(remoteServers.setAgentNotificationLevel(LOCAL_SERVER_ID, input)),
        remote: (input, serverId) => runCauseEffect(remoteServers.setAgentNotificationLevel(serverId, input)),
      }),
      listAgents: scopedQueryHandler({
        local: () => service.listAgents(),
        // The released agent list has no exact colour and no chat colour, so `agent-colors-v1` and
        // `chat-colors-v1` give them on their own routes. Newer hosts bundle them in `workspace-bootstrap-v1`.
        remote: (serverId) =>
          runCauseEffect(
            remoteServers.supportsCapability(serverId, WORKSPACE_BOOTSTRAP_CAPABILITY)
              ? remoteServers.readWorkspaceBootstrapField(serverId, "agents")
              : Effect.all(
                  [
                    remoteServers.request(serverId, TEAM_API_ROUTES.agents.all, decodeAgentSummaries),
                    // A failed read keeps the last colours. An agent without a colour shows its hue.
                    remoteServers.readAgentColors(serverId).pipe(Effect.catch(() => Effect.void)),
                    // A failed read keeps the last chat colours.
                    remoteServers.readChatColors(serverId).pipe(Effect.catch(() => Effect.void)),
                  ],
                  { concurrency: "unbounded" },
                ).pipe(Effect.map(([agents]) => remoteServers.withAgentColors(serverId, agents))),
          ),
      }),
      listInstalledSkills: scopedHandler(parseAgentId, {
        local: (agentId) => runCauseEffect(skills.listInstalledForChatTags(agentId, { problems: true })),
        // A server too old to know the endpoint would answer 404, so ask its advertised capabilities first.
        remote: (agentId, serverId) =>
          remoteServers
            .list()
            .find((server) => server.id === serverId)
            ?.compatibility?.capabilities.includes("installed-skills")
            ? runCauseEffect(
                remoteServers.request(serverId, TEAM_API_ROUTES.agent.skills(agentId), decodeInstalledSkillsFromHost),
              )
            : Promise.resolve([]),
      }),
      listChannels: scopedQueryHandler({
        // The reader here is the host user of this computer, so messages they wrote before they
        // signed in are their own.
        local: () => service.channels.store.list(host.channelActor().id, true),
        remote: (serverId) =>
          runCauseEffect(remoteServers.request(serverId, CHANNEL_ROUTES.list, decodeChannelSummaries)),
      }),
      readChannel: scopedHandler(parseChannelRead, {
        local: (input) => service.channels.page(input.channelId, input.beforeSequence),
        remote: (input, serverId) =>
          runCauseEffect(
            remoteServers.request(serverId, CHANNEL_ROUTES.read, decodeChannelPage, { method: "POST", body: input }),
          ),
      }),
      channelCommand: scopedHandler(parseChannelCommand, {
        local: (input) => {
          if (input.type === "read") closeChatNotifications(LOCAL_SERVER_ID, { channelId: input.channelId });
          return runCauseEffect(service.channels.command(input, host.channelActor()));
        },
        remote: (input, serverId) => {
          if (input.type === "read") closeChatNotifications(serverId, { channelId: input.channelId });
          return runCauseEffect(
            remoteServers.request(serverId, CHANNEL_ROUTES.command, decodeChannel, { method: "POST", body: input }),
          );
        },
      }),
      deleteChannel: scopedHandler(parseChannelId, {
        local: (channelId) => runCauseEffect(service.deleteChannel(channelId)),
        remote: async (channelId, serverId) => {
          if (!remoteServers.supportsCapability(serverId, CHANNEL_DELETE_CAPABILITY))
            throw new Error(sourceText("error.backend.channelDeleteUnsupported"));
          await runCauseEffect(
            remoteServers.request(serverId, CHANNEL_ROUTES.delete, decodeVoid, {
              method: "POST",
              body: { channelId },
            }),
          );
        },
      }),
      // The user of this computer can delete any message of a local channel.
      deleteChannelMessage: scopedHandler(parseDeleteChannelMessage, {
        local: (input) => runMessageDelete(service.channels.deleteMessage(input, { memberId: null, deleteAny: true })),
        remote: (input, serverId) =>
          remoteMessageDelete(serverId, MESSAGE_DELETE_ROUTES.channel, {
            channelId: input.channelId,
            messageId: input.messageId,
          }),
      }),
      setChannelImage: scopedHandler(parseSetChannelImage, {
        local: (input) => runCauseEffect(service.channels.setImage(input.channelId, input.image)),
        // The channel editor offers an image only for a host with `channel-picture-v1`.
        remote: (input, serverId) =>
          runCauseEffect(remoteServers.setChannelImage(input.channelId, input.image, serverId)),
      }),
      // A joined server serves these with `chat-history-v1`.
      clearChannelContext: scopedHandler(parseChannelId, {
        local: (channelId) => runCauseEffect(service.clearChannelContext(channelId, host.channelActor())),
        remote: (channelId, serverId) =>
          remoteChatHistory(
            serverId,
            CHAT_HISTORY_ROUTES.channelClear,
            { channelId },
            "error.team.channelContextUnsupported",
          ),
      }),
      deleteChannelHistory: scopedHandler(parseChannelId, {
        local: (channelId) => runCauseEffect(service.deleteChannelHistory(channelId)),
        remote: (channelId, serverId) =>
          remoteChatHistory(
            serverId,
            CHAT_HISTORY_ROUTES.channelDelete,
            { channelId },
            "error.team.historyDeleteUnsupported",
          ),
      }),
      compactChannelContext: scopedHandler(parseChannelId, {
        local: (channelId) => runCauseEffect(service.compactChannelContext(channelId)),
        remote: (channelId, serverId) =>
          remoteChatHistory(
            serverId,
            CHAT_HISTORY_ROUTES.channelCompact,
            { channelId },
            "error.team.channelContextUnsupported",
          ),
      }),
      getSidebarLayout: scopedQueryHandler({
        local: () => sidebarLayout.getSnapshot(),
        remote: (serverId) =>
          runCauseEffect(
            Effect.gen(function* () {
              const bootstrapped = yield* remoteServers.takeWorkspaceBootstrapField(serverId, "sidebarLayout");
              if (bootstrapped) return bootstrapped;
              return remoteServers.supportsCapability(serverId, SIDEBAR_FOLDERS_CAPABILITY)
                ? yield* remoteServers.request(serverId, SIDEBAR_FOLDERS_ROUTES.read, decodeSidebarLayoutSnapshot, {
                    method: "POST",
                    body: {},
                  })
                : yield* remoteServers.request(
                    serverId,
                    TEAM_API_ROUTES.sidebarLayout.state,
                    decodeSidebarLayoutSnapshot,
                  );
            }),
          ),
      }),
      mutateSidebarLayout: scopedHandler(parseSidebarFolderAction, {
        local: (action) => runCauseEffect(sidebarLayout.mutate(action, service.sidebarChatIds())),
        remote: (action, serverId) => {
          remoteServers.invalidateWorkspaceBootstrap(serverId);
          if (remoteServers.supportsCapability(serverId, SIDEBAR_FOLDERS_CAPABILITY))
            return remoteFolderLayout(serverId, action);
          // The released route has every folder at the top: it refuses `nest`, and would drop a parent.
          if (action.type === "nest" || (action.type === "create" && action.parentId !== undefined))
            throw new Error(sourceText("error.team.sidebarFoldersUnsupported"));
          return runCauseEffect(
            remoteServers.request(serverId, TEAM_API_ROUTES.sidebarLayout.actions, decodeSidebarLayoutSnapshot, {
              method: "POST",
              body: action,
            }),
          );
        },
      }),
      // The owner of this computer shares the pins of this server with their phones.
      getSidebarPins: scopedQueryHandler({
        local: () => sidebarPins.snapshot(OWNER_PIN_KEY),
        remote: (serverId) => {
          if (!remoteServers.supportsCapability(serverId, SIDEBAR_PINS_CAPABILITY))
            throw new Error(sourceText("error.team.sidebarPinsUnsupported"));
          return runCauseEffect(
            remoteServers.request(serverId, SIDEBAR_PINS_ROUTES.read, decodeSidebarPinsFromHost, {
              method: "POST",
              body: {},
            }),
          );
        },
      }),
      setSidebarPins: scopedHandler(parseSetSidebarPinsInput, {
        local: ({ items }) => runCauseEffect(sidebarPins.set(OWNER_PIN_KEY, items)),
        remote: (input, serverId) => saveRemoteSidebarPins(serverId, SIDEBAR_PINS_ROUTES.set, input),
      }),
      seedSidebarPins: scopedHandler(parseSetSidebarPinsInput, {
        local: ({ items }) => runCauseEffect(sidebarPins.seed(OWNER_PIN_KEY, items)),
        remote: (input, serverId) => saveRemoteSidebarPins(serverId, SIDEBAR_PINS_ROUTES.seed, input),
      }),
      // The owner of this computer shares where each chat sits with their phones and the web client.
      getThreadSettlement: scopedQueryHandler({
        local: () => threadSettlement.snapshot(OWNER_SETTLEMENT_KEY),
        remote: (serverId) => remoteThreadSettlement(serverId, THREAD_SETTLEMENT_ROUTES.read, {}),
      }),
      updateThreadSettlement: scopedHandler(parseUpdateThreadSettlementInput, {
        local: ({ patches }) => runCauseEffect(threadSettlement.update(OWNER_SETTLEMENT_KEY, patches)),
        remote: (input, serverId) => remoteThreadSettlement(serverId, THREAD_SETTLEMENT_ROUTES.update, input),
      }),
      seedThreadSettlement: scopedHandler(parseUpdateThreadSettlementInput, {
        local: ({ patches }) => runCauseEffect(threadSettlement.update(OWNER_SETTLEMENT_KEY, patches, new Set(), true)),
        remote: (input, serverId) => remoteThreadSettlement(serverId, THREAD_SETTLEMENT_ROUTES.seed, input),
      }),
      generateProfile: scopedHandler(parseGenerateAgentProfile, {
        local: (input) => runCauseEffect(service.generateProfile(input, sidebarLayout.getSnapshot().sections)),
        remote: (input, serverId) =>
          runCauseEffect(
            remoteServers.request(serverId, TEAM_API_ROUTES.agents.generateProfile, decodeAgentProfileDraft, {
              method: "POST",
              body: input,
              timeoutMs: 150_000,
            }),
          ),
      }),
      askSideQuestion: scopedHandler(parseAskSideQuestion, {
        local: (input) => runCauseEffect(service.askSideQuestion(input)),
        remote: (input, serverId) => {
          if (!remoteServers.supportsCapability(serverId, SIDE_QUESTION_CAPABILITY))
            throw new Error(sourceText("error.team.sideQuestionUnsupported"));
          return runCauseEffect(
            remoteServers.request(serverId, SIDE_QUESTION_ROUTES.ask, decodeSideQuestionResponse, {
              method: "POST",
              // The wire fields only, so that a new IPC field does not cross the frozen contract.
              body: {
                agentId: input.agentId,
                question: input.question,
                earlier: input.earlier.map(({ question, answer }) => ({ question, answer })),
              },
              timeoutMs: 150_000,
            }),
          );
        },
      }),
      saveSkillSuggestion: scopedHandler(parseSaveSkillSuggestion, {
        local: (input) => runCauseEffect(service.saveSkillSuggestion(input)),
        remote: async (input, serverId) => {
          // An older host has no route: the card then sends the user's yes to the agent.
          if (!remoteServers.supportsCapability(serverId, SKILL_LEARNING_CAPABILITY)) return { saved: false };
          return runCauseEffect(
            remoteServers.request(serverId, SKILL_LEARNING_ROUTES.save, decodeSaveSkillSuggestionResult, {
              method: "POST",
              body: { agentId: input.agentId, messageId: input.messageId },
              timeoutMs: 150_000,
            }),
          );
        },
      }),
      saveProfile: scopedHandler(parseSaveAgentProfile, {
        local: (input) => runCauseEffect(service.saveProfile(input, sidebarLayout, host.conversationSender())),
        remote: async (input, serverId) =>
          withRemoteFolders(
            serverId,
            await runCauseEffect(
              remoteServers.request(serverId, TEAM_API_ROUTES.agents.saveProfile, decodeSaveAgentProfileResult, {
                method: "POST",
                body: input,
              }),
            ),
          ),
      }),
      createAgent: scopedHandler(parseCreateAgent, {
        // The renderer always sends a setup message to its own host.
        local: (parsed) =>
          runCauseEffect(service.createAgent(parsed, undefined, undefined, host.conversationSender(), true)),
        remote: async (parsed, serverId) => {
          remoteServers.invalidateWorkspaceBootstrap(serverId);
          // The released route keeps the nearest hue. The exact colour goes on `agent-colors-v1` after it.
          // The released route does not carry the account either, so it goes on `provider-accounts-v1`
          // after it. A host without that capability starts the agent on the provider's own sign-in.
          const { avatarColor, providerAccountId, ...input } = parsed;
          const operation = remoteServers.supportsCapability(serverId, AGENT_CREATE_OPERATION_CAPABILITY)
            ? createOperationId([serverId, input])
            : null;
          const created = await runCauseEffect(
            remoteServers.request(serverId, TEAM_API_ROUTES.agents.all, decodeAgentSummary, {
              method: "POST",
              body: operation ? { ...input, operationId: operation.id } : input,
            }),
          ).catch((error: unknown) => {
            operation?.failed();
            throw error;
          });
          const agent = await withCreatedAgentAccount(serverId, created, providerAccountId);
          if (!avatarColor || !remoteServers.supportsCapability(serverId, AGENT_COLORS_CAPABILITY)) return agent;
          // The agent exists, so a failed colour change does not fail the create: the agent keeps its hue.
          await runCauseEffect(
            remoteServers
              .setAgentColor(serverId, { agentId: agent.id, color: avatarColor })
              .pipe(
                Effect.catch(() =>
                  Effect.sync(() =>
                    colorLogger.warn("The colour of a new remote agent was not set. The agent keeps the nearest hue."),
                  ),
                ),
              ),
          );
          return remoteServers.agentWithColor(serverId, agent);
        },
      }),
      duplicateAgent: scopedHandler(parseAgentId, {
        local: (agentId) =>
          runCauseEffect(
            duplicateAgentIntoLayout(service, sidebarLayout, agentId, undefined, (copyId) =>
              host.copyAgentAccess(agentId, copyId),
            ),
          ),
        remote: async (agentId, serverId) => {
          remoteServers.invalidateWorkspaceBootstrap(serverId);
          return withRemoteFolders(serverId, await runCauseEffect(remoteServers.duplicateAgent(agentId, serverId)));
        },
      }),
      updateAgent: scopedHandler(parseUpdateAgent, {
        local: (input) => runCauseEffect(service.updateAgent(input)),
        remote: async (input, serverId) => {
          remoteServers.invalidateWorkspaceBootstrap(serverId);
          // The Team API does not carry access, and a team member must not be able to widen it.
          if (input.access !== undefined) {
            throw new Error(sourceText("error.agent.accessLocalOnly"));
          }
          if (input.computerUse !== undefined) {
            throw new Error(sourceText("error.agent.computerUseLocalOnly"));
          }
          if (input.allowAutomation !== undefined) {
            throw new Error(sourceText("error.agent.automationLocalOnly"));
          }
          if (input.allowNewChat !== undefined) {
            throw new Error(sourceText("error.agent.newChatLocalOnly"));
          }
          // The released agent route does not carry it; the renderer sends it on `agent-plan-card-v1`.
          if (input.quickAcknowledgement !== undefined) {
            throw new Error(sourceText("error.agent.quickAcknowledgementLocalOnly"));
          }
          if (input.fastMode !== undefined || input.ultrafast !== undefined) {
            throw new Error(sourceText("error.agent.settingsLocalOnly"));
          }
          if (input.busyMessageMode !== undefined) {
            throw new Error(sourceText("error.agent.busyMessageModeLocalOnly"));
          }
          // The released agent route does not carry the task limit; mobile sets it on `agent-task-limit-v1`.
          if (input.taskLimit !== undefined) {
            throw new Error(sourceText("error.agent.taskLimitLocalOnly"));
          }
          // The released agent route does not carry backup models; the renderer sends them on
          // `agent-backup-models-v1`.
          if (input.backupModels !== undefined) {
            throw new Error(sourceText("error.agent.backupModelsLocalOnly"));
          }
          // A move at a usage limit also sends the held message, so it goes on `agent-usage-limit-v1`. The
          // move carries only the model fields.
          if (input.leaveUsageLimit !== undefined) {
            const { agentId, provider, model, reasoningEffort, providerAccountId } = input;
            if (
              input.leaveUsageLimit !== true ||
              provider === undefined ||
              model === undefined ||
              reasoningEffort === undefined ||
              !remoteServers.supportsCapability(serverId, AGENT_USAGE_LIMIT_CAPABILITY) ||
              Object.entries(input).some(([key, value]) => value !== undefined && !USAGE_LIMIT_MOVE_FIELDS.has(key))
            )
              throw new Error(sourceText("error.team.usageLimitUnsupported"));
            await runCauseEffect(
              remoteServers.request(serverId, AGENT_USAGE_LIMIT_ROUTES.switch, acceptEmpty, {
                method: "POST",
                body: {
                  agentId,
                  provider,
                  model,
                  reasoningEffort,
                  ...(providerAccountId ? { providerAccountId } : {}),
                },
              }),
            );
            const moved = (
              await runCauseEffect(remoteServers.request(serverId, TEAM_API_ROUTES.agents.all, decodeAgentSummaries))
            ).find((agent) => agent.id === agentId);
            if (!moved) throw new Error(sourceText("error.team.agentNotFound"));
            const agent = remoteServers.agentWithColor(serverId, moved);
            return providerAccountId && providerAccountId !== DEFAULT_PROVIDER_ACCOUNT_ID
              ? { ...agent, providerAccountId }
              : agent;
          }
          // While the agent works, the released agent route refuses a provider change. A change of the
          // runtime alone goes on `agent-pending-runtime-v1`, which keeps it for the next turn, with the
          // account in the same change.
          const runtimeChange = remoteServers.supportsCapability(serverId, AGENT_PENDING_RUNTIME_CAPABILITY)
            ? pendingRuntimeUpdateBody(input)
            : null;
          if (runtimeChange) {
            const { agentId, providerAccountId } = input;
            await runCauseEffect(
              remoteServers.request(serverId, AGENT_PENDING_RUNTIME_ROUTES.update, acceptEmpty, {
                method: "POST",
                body: runtimeChange,
              }),
            );
            const changed = (
              await runCauseEffect(remoteServers.request(serverId, TEAM_API_ROUTES.agents.all, decodeAgentSummaries))
            ).find((agent) => agent.id === agentId);
            if (!changed) throw new Error(sourceText("error.team.agentNotFound"));
            const agent = remoteServers.agentWithColor(serverId, changed);
            // The released agent list does not carry the account. A queued account is in `pendingRuntime`.
            return !agent.pendingRuntime && providerAccountId && providerAccountId !== DEFAULT_PROVIDER_ACCOUNT_ID
              ? { ...agent, providerAccountId }
              : agent;
          }
          // The released agent route does not carry the account, so it changes on its own route after
          // the rest: a provider change on the host returns the agent to the new provider's own sign-in.
          const { providerAccountId, avatarColor, chatColor, ...fields } = input;
          if (
            providerAccountId !== undefined &&
            !remoteServers.supportsCapability(serverId, PROVIDER_ACCOUNTS_CAPABILITY)
          )
            throw new Error(sourceText("error.team.providersUnsupported"));
          // The released agent route does not carry the chat colour, so it goes on `chat-colors-v1` first.
          // Without the capability, a change of only the chat colour fails. With other fields, they change
          // and the chat colour stays.
          const chatColors = remoteServers.supportsCapability(serverId, CHAT_COLORS_CAPABILITY);
          if (
            chatColor !== undefined &&
            !chatColors &&
            Object.entries(input).every(
              ([key, value]) => key === "agentId" || key === "chatColor" || value === undefined,
            )
          )
            throw new Error(sourceText("error.team.chatColorsUnsupported"));
          if (chatColors && chatColor !== undefined)
            await runCauseEffect(
              remoteServers.setAgentChatColor(serverId, { agentId: input.agentId, color: chatColor }),
            );
          // The released agent route does not carry the exact colour. With `agent-colors-v1` it goes on
          // its own route first. That route also sets the nearest hue, so the profile change then leaves
          // the hue out: on the released route a hue removes the colour. A removed colour keeps the hue,
          // which then sets the colour that the user chose. The released route removes the colour only
          // when the hue changes, so a removed colour always goes on the colour route. Without the
          // capability, only the hue goes.
          const colors = remoteServers.supportsCapability(serverId, AGENT_COLORS_CAPABILITY);
          const { avatarHue, ...rest } = fields;
          const update = colors && avatarColor ? rest : fields;
          if (colors && avatarColor !== undefined)
            await runCauseEffect(remoteServers.setAgentColor(serverId, { agentId: input.agentId, color: avatarColor }));
          // The released agent route refuses a change without a profile field. When a colour went on its
          // own route above and nothing else changed, the agent is read again instead (#5708).
          const colourRouted = (chatColors && chatColor !== undefined) || (colors && avatarColor !== undefined);
          const profileChanged =
            !colourRouted || Object.entries(update).some(([key, value]) => key !== "agentId" && value !== undefined);
          const patched = profileChanged
            ? await runCauseEffect(
                remoteServers.request(serverId, TEAM_API_ROUTES.agent.one(input.agentId), decodeAgentSummary, {
                  method: "PATCH",
                  body: update,
                }),
              )
            : (
                await runCauseEffect(remoteServers.request(serverId, TEAM_API_ROUTES.agents.all, decodeAgentSummaries))
              ).find((agent) => agent.id === input.agentId);
          if (!patched) throw new Error(sourceText("error.team.agentNotFound"));
          // A hue alone removes the colour on the host. Read the colours again, so the answer has none.
          if (colors && avatarColor === undefined && avatarHue !== undefined)
            await runCauseEffect(remoteServers.readAgentColors(serverId).pipe(Effect.catch(() => Effect.void)));
          const agent = remoteServers.agentWithColor(serverId, patched);
          if (providerAccountId === undefined) return agent;
          await runCauseEffect(
            remoteServers.request(serverId, PROVIDER_ACCOUNTS_ROUTES.agent, acceptEmpty, {
              method: "POST",
              body: { agentId: input.agentId, accountId: providerAccountId },
            }),
          );
          return providerAccountId === null || providerAccountId === DEFAULT_PROVIDER_ACCOUNT_ID
            ? agent
            : { ...agent, providerAccountId };
        },
      }),
      setAvatar: scopedHandler(parseSetAgentAvatar, {
        local: (parsed) => runCauseEffect(service.setAvatar(parsed.agentId, parsed.image)),
        remote: (parsed, serverId) =>
          runCauseEffect(remoteServers.setAgentAvatar(parsed.agentId, parsed.image, serverId)),
      }),
      deleteAgent: scopedHandler(parseAgentId, {
        local: async (agentId) => {
          await runCauseEffect(service.deleteAgent(agentId));
          await runCauseEffect(sidebarLayout.removeAgent(agentId));
          await runCauseEffect(libraryFolders.removeAgent(agentId));
        },
        remote: async (agentId, serverId) => {
          remoteServers.invalidateWorkspaceBootstrap(serverId);
          await runCauseEffect(
            remoteServers.request(serverId, TEAM_API_ROUTES.agent.one(agentId), decodeVoid, { method: "DELETE" }),
          );
        },
      }),
      readConversation: scopedHandler(parseAgentId, {
        local: (agentId) => runCauseEffect(host.readAgentConversation(agentId)),
        remote: (agentId, serverId) => runCauseEffect(remoteServers.readAgentConversation(agentId, serverId)),
      }),
      readConversationPage: eventPayloadHandler(
        agentRequest(parseReadConversationPage),
        (event, { serverId, payload: parsed }) => {
          if ((!parsed.anchor || parsed.anchor.type === "latest") && (parsed.limit ?? 50) > 1) {
            const sender = event.sender;
            remoteServers.setViewedConversation(sender.id, serverId, parsed.agentId);
            if (!watchedSenders.has(sender.id)) {
              watchedSenders.add(sender.id);
              sender.once("destroyed", () => {
                watchedSenders.delete(sender.id);
                remoteServers.clearViewedConversation(sender.id);
              });
            }
          }
          return routeToServer(serverId, {
            local: () => runCauseEffect(host.readAgentConversationPage(parsed.agentId, parsed.anchor, parsed.limit)),
            remote: (target) =>
              runCauseEffect(
                remoteServers.readAgentConversationPage(parsed.agentId, parsed.anchor, parsed.limit, target),
              ),
          });
        },
      ),
      readSavedConversationPage: scopedHandler(parseReadSavedConversationPage, {
        // Local only: this computer reads its own chats from its database, so it keeps no copy of them.
        local: async () => null,
        remote: ({ agentId, taskId }, serverId) =>
          runCauseEffect(remoteServers.readSavedConversationPage(agentId, taskId ?? null, serverId)),
      }),
      readConversationPreview: scopedHandler(parseAgentId, {
        // Local only: this computer reads the full page of its own chats at once.
        local: async () => null,
        remote: (agentId, serverId) => runCauseEffect(remoteServers.readConversationPreview(agentId, serverId)),
      }),
      openMessageLink: scopedHandler(parseOpenMessageLink, {
        local: async ({ url }) => {
          await openHttpLink(url, openExternal);
          return null;
        },
        remote: ({ agentId, url }, serverId) => runCauseEffect(messageLinks.open(serverId, agentId, url)),
      }),
      pasteMessageLink: scopedHandler(parsePasteMessageLink, {
        local: () => Promise.reject(new Error(sourceText("error.mcp.relayEnded"))),
        remote: ({ url, address }, serverId) => runCauseEffect(messageLinks.paste(serverId, url, address)),
      }),
      cancelMessageLink: scopedHandler(parseCancelMessageLink, {
        local: async () => undefined,
        remote: ({ url }, serverId) => runCauseEffect(messageLinks.cancel(serverId, url)),
      }),
      searchConversationMessages: scopedHandler(parseSearchConversationMessages, {
        local: (parsed) =>
          host.searchAgentConversationMessages(
            parsed.query,
            parsed.agentId,
            parsed.cursor,
            parsed.limit,
            parsed.includeSideThreads,
          ),
        remote: (parsed, serverId) =>
          runCauseEffect(
            remoteServers.searchAgentConversationMessages(
              parsed.query,
              parsed.agentId,
              parsed.cursor,
              parsed.limit,
              serverId,
              parsed.includeSideThreads,
            ),
          ),
      }),
      searchConversationFiles: scopedHandler(parseSearchConversationFiles, {
        local: (parsed) => host.searchAgentConversationFiles(parsed.query, parsed.cursor, parsed.limit),
        // The renderer hides the Files filter while the host does not serve `conversation-file-search-v1`.
        remote: (parsed, serverId) => {
          if (!remoteServers.supportsCapability(serverId, CONVERSATION_FILE_SEARCH_CAPABILITY))
            throw new Error(sourceText("error.team.conversationFileSearchUnsupported"));
          return runCauseEffect(
            remoteServers.request(
              serverId,
              CONVERSATION_FILE_SEARCH_ROUTES.search,
              decodeConversationFileSearchResponse,
              {
                method: "POST",
                body: {
                  query: parsed.query,
                  cursor: parsed.cursor ?? null,
                  ...(parsed.limit === undefined ? {} : { limit: parsed.limit }),
                },
              },
            ),
          );
        },
      }),
      listConversationReads: scopedQueryHandler({
        local: () => host.listAgentConversationReads(),
        remote: (serverId) =>
          runCauseEffect(
            Effect.gen(function* () {
              const bootstrapped = yield* remoteServers.takeWorkspaceBootstrapField(serverId, "conversationReads");
              if (bootstrapped) return bootstrapped;
              return yield* remoteServers.listAgentConversationReads(serverId);
            }),
          ),
      }),
      markConversationRead: scopedHandler(parseMarkConversationRead, {
        local: (parsed) => {
          closeChatNotifications(LOCAL_SERVER_ID, { agentId: parsed.agentId });
          return runCauseEffect(host.markAgentConversationRead(parsed));
        },
        remote: (parsed, serverId) => {
          remoteServers.invalidateWorkspaceBootstrap(serverId);
          closeChatNotifications(serverId, { agentId: parsed.agentId });
          return runCauseEffect(remoteServers.markAgentConversationRead(parsed, serverId));
        },
      }),
      markConversationUnread: scopedHandler(parseMarkConversationUnread, {
        local: (parsed) => runCauseEffect(host.markAgentConversationUnread(parsed)),
        // A joined server marks one message unread through `conversation-unread-from-v1`.
        remote: (parsed, serverId) => {
          remoteServers.invalidateWorkspaceBootstrap(serverId);
          if (!remoteServers.supportsCapability(serverId, CONVERSATION_UNREAD_FROM_CAPABILITY))
            throw new Error(sourceText("error.backend.markUnreadRemoteUnsupported"));
          return runCauseEffect(
            remoteServers.request(serverId, CONVERSATION_UNREAD_FROM_ROUTE, decodeConversationReadState, {
              method: "POST",
              body: { agentId: parsed.agentId, fromMessageId: parsed.fromMessageId },
            }),
          );
        },
      }),
      // The user of this computer can delete any message of a local agent.
      deleteConversationMessage: scopedHandler(parseDeleteConversationMessage, {
        local: (input) =>
          runMessageDelete(service.deleteConversationMessage(input, { memberId: null, deleteAny: true })),
        remote: (input, serverId) =>
          input.taskId === undefined
            ? remoteMessageDelete(serverId, MESSAGE_DELETE_ROUTES.agent, {
                agentId: input.agentId,
                messageId: input.messageId,
              })
            : remoteMessageDelete(serverId, MESSAGE_DELETE_ROUTES.task, {
                agentId: input.agentId,
                taskId: input.taskId,
                messageId: input.messageId,
              }),
      }),
      // The account of the host that sent the report removes it. An older host has no route, so its
      // agent removes the report with `withdraw_feedback`; the card asks it in the composer.
      withdrawFeedback: scopedHandler(parseWithdrawFeedback, {
        local: (input) => runCauseEffect(service.withdrawFeedback(input)),
        remote: (input, serverId) => {
          if (!remoteServers.supportsCapability(serverId, FEEDBACK_WITHDRAW_CAPABILITY))
            throw new Error(sourceText("error.backend.feedbackWithdrawRemoteUnsupported"));
          return runCauseEffect(
            remoteServers.request(serverId, FEEDBACK_WITHDRAW_ROUTES.withdraw, decodeFeedbackWithdrawResult, {
              method: "POST",
              body: { agentId: input.agentId, messageId: input.messageId },
            }),
          );
        },
      }),
      sendMessage: scopedHandler(parseSendMessage, {
        local: (input) => runCauseEffect(service.sendMessage(input, host.conversationSender())),
        remote: (sent, serverId) => {
          const { queueOnly, ...input } = sent;
          if (
            queueOnly &&
            remoteServers.supportsCapability(serverId, MESSAGE_QUEUE_ONLY_CAPABILITY) &&
            (!input.createArtifact || remoteServers.supportsCapability(serverId, ARTIFACT_REQUEST_CAPABILITY))
          ) {
            return runCauseEffect(
              remoteServers.request(serverId, MESSAGE_QUEUE_ONLY_ROUTE, decodeQueuedMessageReceipt, {
                method: "POST",
                body: {
                  ...input,
                  attachmentDraftIds: input.attachmentDraftIds ?? [],
                  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                },
              }),
            );
          }
          if (input.createArtifact && remoteServers.supportsCapability(serverId, ARTIFACT_REQUEST_CAPABILITY)) {
            return runCauseEffect(
              remoteServers.request(serverId, ARTIFACT_REQUEST_ROUTE, decodeQueuedMessageReceipt, {
                method: "POST",
                body: {
                  ...input,
                  attachmentDraftIds: input.attachmentDraftIds ?? [],
                  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                },
              }),
            );
          }
          if (input.createArtifact && !remoteServers.supportsCapability(serverId, CLAUDE_ARTIFACT_REQUEST_CAPABILITY))
            throw new Error(sourceText("error.team.claudeAiToolsUnsupported"));
          const text =
            input.createArtifact && remoteServers.supportsCapability(serverId, CLAUDE_ARTIFACT_REQUEST_CAPABILITY)
              ? artifactRequestText(input.text)
              : input.text;
          if (input.taskId) {
            const replyToMessageId = input.replyToMessageId;
            if (replyToMessageId)
              return remoteTaskRequest(serverId, AGENT_THREAD_REPLIES_ROUTES.send, decodeQueuedMessageReceipt, {
                agentId: input.agentId,
                taskId: input.taskId,
                text,
                attachmentDraftIds: input.attachmentDraftIds ?? [],
                replyToMessageId,
                ...(input.clientMessageId === undefined ? {} : { clientMessageId: input.clientMessageId }),
              });
            const files = input.attachmentDraftIds?.length ? { attachmentDraftIds: input.attachmentDraftIds } : null;
            return remoteTaskRequest(
              serverId,
              files ? AGENT_THREAD_FILES_ROUTES.send : AGENT_TASKS_ROUTES.send,
              decodeQueuedMessageReceipt,
              {
                agentId: input.agentId,
                taskId: input.taskId,
                text,
                ...files,
                ...(input.clientMessageId === undefined ? {} : { clientMessageId: input.clientMessageId }),
              },
            );
          }
          return runCauseEffect(
            remoteServers.request(serverId, TEAM_API_ROUTES.agent.messages(input.agentId), decodeQueuedMessageReceipt, {
              method: "POST",
              // The host uses this computer's zone for a routine the agent creates from the message.
              body: (() => {
                const { createArtifact: _createArtifact, ...message } = input;
                return { ...message, text, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone };
              })(),
            }),
          );
        },
      }),
      setMessageReaction: scopedHandler(parseMessageReaction, {
        local: (parsed) => runCauseEffect(service.setMessageReaction(parsed, host.conversationSender())),
        remote: (parsed, serverId) =>
          runCauseEffect(
            remoteServers.request(serverId, TEAM_API_ROUTES.agent.reactions(parsed.agentId), decodeVoid, {
              method: "POST",
              body: parsed,
            }),
          ),
      }),
      listQueue: scopedHandler(parseAgentId, {
        local: (agentId) => service.listQueue(agentId),
        remote: (agentId, serverId) =>
          runCauseEffect(remoteServers.request(serverId, TEAM_API_ROUTES.agent.queue(agentId), decodeQueueSnapshot)),
      }),
      // An older host has no list route: the answer is null, and the renderer reads each queue.
      listActiveQueues: scopedHandler(parseAgentIdList, {
        local: (agentIds) => {
          const known = new Set(service.listAgents().map((agent) => agent.id));
          return { queues: service.listActiveQueues(agentIds.filter((id) => known.has(id))), omitted: [] };
        },
        remote: (agentIds, serverId) => {
          if (!remoteServers.supportsCapability(serverId, AGENT_ACTIVE_QUEUES_CAPABILITY)) return null;
          return runCauseEffect(
            remoteServers.request(serverId, AGENT_ACTIVE_QUEUES_ROUTES.list, decodeAgentActiveQueues, {
              method: "POST",
              body: { agentIds },
            }),
          );
        },
      }),
      // An older host has no waits route: its queue data shows what waits, with no reason.
      listQueueWaits: scopedQueryHandler({
        local: (): AgentQueueWaits => ({ waits: service.listQueueWaits(), now: new Date().toISOString(), live: true }),
        remote: async (serverId): Promise<AgentQueueWaits> => {
          if (remoteServers.supportsCapability(serverId, AGENT_QUEUE_WAITS_CAPABILITY)) {
            const read = await runCauseEffect(
              remoteServers.request(serverId, AGENT_QUEUE_WAITS_ROUTES.read, decodeAgentQueueWaitsResponse),
            );
            return { ...read, live: true };
          }
          const queues = remoteServers.supportsCapability(serverId, AGENT_ACTIVE_QUEUES_CAPABILITY)
            ? (
                await runCauseEffect(
                  remoteServers.request(serverId, AGENT_ACTIVE_QUEUES_ROUTES.list, decodeAgentActiveQueues, {
                    method: "POST",
                    body: {},
                  }),
                )
              ).queues
            : [];
          return { waits: queueWaitsFromQueues(queues), now: new Date().toISOString(), live: false };
        },
      }),
      // An older host does not say what waits, so its chats show no status and no action.
      listSteerWaits: scopedQueryHandler({
        local: (): AgentSteerWaits => ({ waits: service.listSteerWaits(), now: new Date().toISOString() }),
        remote: async (serverId): Promise<AgentSteerWaits> =>
          remoteServers.supportsCapability(serverId, AGENT_STEER_WAITS_CAPABILITY)
            ? runCauseEffect(
                remoteServers.request(serverId, AGENT_STEER_WAITS_ROUTES.read, decodeAgentSteerWaitsResponse),
              )
            : { waits: [], now: new Date().toISOString() },
      }),
      // A joined server has open waits through `agent-waits-v1`. An older host has no route for them, so
      // the composer shows none there and keeps working.
      listWaits: scopedHandler(parseAgentId, {
        local: (agentId) => service.listWaits(agentId),
        remote: (agentId, serverId) => {
          if (!remoteServers.supportsCapability(serverId, AGENT_WAITS_CAPABILITY)) return { agentId, waits: [] };
          return runCauseEffect(
            remoteServers.request(serverId, AGENT_WAITS_ROUTES.list, decodeAgentWaitsResponse, {
              method: "POST",
              body: { agentId },
            }),
          );
        },
      }),
      // A joined server has pinned messages through `message-pins-v1`. An older host has no route for
      // them, so the chat shows none there and the renderer hides Pin.
      listPinnedMessages: scopedHandler(parseAgentId, {
        local: (agentId) => service.listPinnedMessages(agentId),
        remote: (agentId, serverId) => {
          if (!remoteServers.supportsCapability(serverId, MESSAGE_PINS_CAPABILITY)) return { agentId, pins: [] };
          return runCauseEffect(
            remoteServers.request(serverId, MESSAGE_PINS_ROUTES.list, decodeMessagePinsResponse, {
              method: "POST",
              body: { agentId },
            }),
          );
        },
      }),
      // The user of this computer pins as the person with no sender, as the messages they send have none.
      setMessagePinned: scopedHandler(parseSetMessagePinned, {
        local: (input) => runMessagePin(service.setMessagePinned(input, { kind: "person", sender: null })),
        remote: (input, serverId) => {
          if (!remoteServers.supportsCapability(serverId, MESSAGE_PINS_CAPABILITY))
            throw new Error(sourceText("error.team.messagePinsUnsupported"));
          return runCauseEffect(
            remoteServers.request(serverId, MESSAGE_PINS_ROUTES.set, decodeMessagePinsResponse, {
              method: "POST",
              body: {
                agentId: input.agentId,
                taskId: input.taskId ?? null,
                messageId: input.messageId,
                pinned: input.pinned,
              },
            }),
          );
        },
      }),
      // The agent-waits-v1 codec has already checked the empty reply. The host says why it refuses.
      cancelWait: scopedHandler(parseCancelAgentWait, {
        local: (parsed) => service.cancelWait(parsed.agentId, parsed.waitId),
        remote: async (parsed, serverId) => {
          if (!remoteServers.supportsCapability(serverId, AGENT_WAITS_CAPABILITY))
            throw new Error(sourceText("error.team.agentWaitsUnsupported"));
          await runCauseEffect(
            remoteServers.request(serverId, AGENT_WAITS_ROUTES.cancel, acceptEmpty, {
              method: "POST",
              body: { agentId: parsed.agentId, waitId: parsed.waitId },
            }),
          );
        },
      }),
      // A joined server has tasks through `agent-tasks-v1`. A server without it shows no task. A server
      // with `agent-thread-branches-v1` also gives the branch links, and a server with
      // `agent-thread-queue-v1` the full queue of each thread. Both are read after the tasks, so that each
      // listed task has them.
      listTasks: scopedHandler(parseAgentId, {
        local: (agentId) => service.listTasks(agentId),
        remote: (agentId, serverId) => {
          if (!remoteServers.supportsCapability(serverId, AGENT_TASKS_CAPABILITY))
            return { agentId, tasks: [], limit: 1 };
          return threadListsOf(serverId).listTasks(agentId);
        },
      }),
      readTask: scopedHandler(parseAgentTask, {
        local: (parsed) => service.readTask(parsed.agentId, parsed.taskId),
        remote: (parsed, serverId) =>
          remoteTaskRequest(serverId, AGENT_TASKS_ROUTES.read, decodeRemoteTaskConversation, agentTaskBody(parsed)),
      }),
      readTaskPage: scopedHandler(parseReadAgentTaskPage, {
        local: (parsed) => service.readTaskPage(parsed),
        remote: (parsed, serverId) => {
          if (!remoteServers.supportsCapability(serverId, AGENT_THREAD_PAGES_CAPABILITY)) taskRemoteUnsupported();
          return runCauseEffect(
            remoteServers.request(serverId, AGENT_THREAD_PAGES_ROUTES.readOlder, decodeRemoteTaskPage, {
              method: "POST",
              body: {
                agentId: parsed.agentId,
                taskId: parsed.taskId,
                beforeMessageId: parsed.beforeMessageId,
                limit: parsed.limit,
              },
            }),
          );
        },
      }),
      readTaskAround: scopedHandler(parseReadAgentTaskAround, {
        local: (parsed) => service.readTaskAround(parsed),
        remote: (parsed, serverId) => {
          // The client opens a pin of a side thread only on a host with pins, which reads around a message.
          if (!remoteServers.supportsCapability(serverId, MESSAGE_PINS_CAPABILITY)) taskRemoteUnsupported();
          return runCauseEffect(
            remoteServers.request(serverId, MESSAGE_PINS_ROUTES.readThread, decodeRemoteTaskWindow, {
              method: "POST",
              body: {
                agentId: parsed.agentId,
                taskId: parsed.taskId,
                messageId: parsed.messageId,
                limit: parsed.limit,
              },
            }),
          );
        },
      }),
      startTask: scopedHandler(parseStartAgentTask, {
        local: (input) => {
          if (input.runOn && input.runOn !== AUTO_MACHINE_ID) requireLocalRunner(input.agentId, input.runOn);
          return runCauseEffect(service.startTask(input, host.conversationSender()));
        },
        remote: (input, serverId) => {
          const ownAccount = input.runtime?.providerAccountId !== undefined;
          // The placement and runtime routes name no account, so the thread would run on another one.
          if (ownAccount && input.runOn && input.runOn !== AUTO_MACHINE_ID)
            throw new Error(sourceText("error.agent.threadAccountOnRunner"));
          if (ownAccount && !mayChooseThreadAccount(serverId)) taskRemoteUnsupported();
          // A thread that starts on a runner needs `agent-thread-placement-v1`; the menu is hidden without it.
          // An explicit home goes on the placement route, so the host does not take it as no choice. A host
          // without Auto starts on its home anyway, and an own account keeps its thread on the home.
          const choseHome =
            input.runOn === null &&
            !ownAccount &&
            remoteServers.supportsCapability(serverId, AGENT_THREAD_AUTO_CAPABILITY);
          if ((!ownAccount && input.runOn) || choseHome) {
            if (!remoteServers.supportsCapability(serverId, AGENT_THREAD_PLACEMENT_CAPABILITY)) taskRemoteUnsupported();
            const auto = input.runOn === AUTO_MACHINE_ID;
            if (auto && !remoteServers.supportsCapability(serverId, AGENT_THREAD_AUTO_CAPABILITY))
              taskRemoteUnsupported();
            const routes = auto ? AGENT_THREAD_AUTO_ROUTES : AGENT_THREAD_PLACEMENT_ROUTES;
            return runCauseEffect(
              remoteServers.request(serverId, routes.start, decodeRemoteAgentTask, {
                method: "POST",
                body: {
                  agentId: input.agentId,
                  text: input.text,
                  attachmentDraftIds: input.attachmentDraftIds ?? [],
                  ...(input.clientMessageId === undefined ? {} : { clientMessageId: input.clientMessageId }),
                  runOn: input.runOn,
                  ...(input.runtime
                    ? {
                        provider: input.runtime.provider,
                        model: input.runtime.model,
                        reasoningEffort: input.runtime.reasoningEffort,
                      }
                    : {}),
                },
              }),
            );
          }
          // A thread that starts on its own model needs `agent-thread-runtime-v1`. A host without it
          // starts the thread on the agent's model; the picker is hidden there, so this is a fallback.
          if (input.runtime && remoteServers.supportsCapability(serverId, AGENT_THREAD_RUNTIME_CAPABILITY)) {
            const routes = ownAccount ? AGENT_THREAD_ACCOUNT_ROUTES : AGENT_THREAD_RUNTIME_ROUTES;
            return runCauseEffect(
              remoteServers.request(serverId, routes.start, decodeRemoteAgentTask, {
                method: "POST",
                body: {
                  agentId: input.agentId,
                  text: input.text,
                  attachmentDraftIds: input.attachmentDraftIds ?? [],
                  ...(input.clientMessageId === undefined ? {} : { clientMessageId: input.clientMessageId }),
                  ...input.runtime,
                },
              }),
            );
          }
          const files = input.attachmentDraftIds?.length ? { attachmentDraftIds: input.attachmentDraftIds } : null;
          return remoteTaskRequest(
            serverId,
            files ? AGENT_THREAD_FILES_ROUTES.start : AGENT_TASKS_ROUTES.start,
            decodeRemoteAgentTask,
            {
              agentId: input.agentId,
              text: input.text,
              ...files,
              ...(input.clientMessageId === undefined ? {} : { clientMessageId: input.clientMessageId }),
            },
          );
        },
      }),
      // A joined server moves a queued message into a task through `agent-queue-task-v1`.
      runQueuedMessageAsTask: scopedHandler(parseRunQueuedMessageAsTask, {
        local: (parsed) => runCauseEffect(service.runQueuedMessageAsTask(parsed)),
        remote: (parsed, serverId) => {
          if (!remoteServers.supportsCapability(serverId, AGENT_QUEUE_TASK_CAPABILITY))
            throw new Error(sourceText("error.team.queuedMessageThreadUnsupported"));
          return remoteTaskRequest(serverId, AGENT_QUEUE_TASK_ROUTES.run, decodeRemoteAgentTask, {
            agentId: parsed.agentId,
            deliveryId: parsed.deliveryId,
          });
        },
      }),
      // A joined server branches through `agent-thread-branches-v1`; an older one cannot branch.
      branchTask: scopedHandler(parseBranchAgentTask, {
        local: (parsed) => runCauseEffect(host.branchAgentTask(parsed)),
        remote: (parsed, serverId) => {
          if (!remoteServers.supportsCapability(serverId, AGENT_THREAD_BRANCHES_CAPABILITY))
            throw new Error(sourceText("error.backend.branchRemoteUnsupported"));
          return runCauseEffect(
            remoteServers.request(serverId, AGENT_THREAD_BRANCHES_ROUTES.branch, decodeRemoteAgentTask, {
              method: "POST",
              body: {
                agentId: parsed.agentId,
                taskId: parsed.taskId,
                messageId: parsed.messageId,
                requestId: parsed.requestId,
              },
            }),
          );
        },
      }),
      stopTask: scopedHandler(parseAgentTask, {
        local: (parsed) => runCauseEffect(service.stopTask(parsed)),
        remote: (parsed, serverId) =>
          remoteTaskRequest(serverId, AGENT_TASKS_ROUTES.stop, acceptEmpty, agentTaskBody(parsed)),
      }),
      closeTask: scopedHandler(parseAgentTask, {
        local: (parsed) => runCauseEffect(service.closeTask(parsed)),
        remote: (parsed, serverId) =>
          remoteTaskRequest(serverId, AGENT_TASKS_ROUTES.close, acceptEmpty, agentTaskBody(parsed)),
      }),
      reopenTask: scopedHandler(parseAgentTask, {
        local: (parsed) => runCauseEffect(service.reopenTask(parsed)),
        remote: (parsed, serverId) =>
          remoteTaskRequest(serverId, AGENT_TASKS_ROUTES.reopen, acceptEmpty, agentTaskBody(parsed)),
      }),
      // A joined server renames and deletes through `agent-threads-v1`; `agent-tasks-v1` has neither.
      renameTask: scopedHandler(parseRenameAgentTask, {
        local: (parsed) => service.renameTask(parsed, parsed.title),
        remote: (parsed, serverId) =>
          remoteThreadRequest(serverId, AGENT_THREADS_ROUTES.rename, {
            agentId: parsed.agentId,
            taskId: parsed.taskId,
            title: parsed.title,
          }),
      }),
      // The action is hidden on a host without `agent-thread-purpose-v1`, which names no internal thread.
      promoteTask: scopedHandler(parseAgentTask, {
        local: (parsed) => service.promoteTask(parsed),
        remote: (parsed, serverId) => {
          if (!remoteServers.supportsCapability(serverId, AGENT_THREAD_PURPOSE_CAPABILITY)) taskRemoteUnsupported();
          return runCauseEffect(
            remoteServers.request(serverId, AGENT_THREAD_PURPOSE_ROUTES.promote, acceptEmpty, {
              method: "POST",
              body: agentTaskBody(parsed),
            }),
          );
        },
      }),
      // A joined server changes the model of one thread through `agent-thread-runtime-v1`. The picker
      // of a thread is hidden on a host without it, so an older host never gets this call.
      updateTaskRuntime: scopedHandler(parseUpdateAgentTaskRuntime, {
        local: (parsed) => runCauseEffect(service.updateTaskRuntime(parsed, true)),
        remote: (parsed, serverId) => {
          if (!remoteServers.supportsCapability(serverId, AGENT_THREAD_RUNTIME_CAPABILITY)) taskRemoteUnsupported();
          const queued = remoteServers.supportsCapability(serverId, AGENT_THREAD_PENDING_RUNTIME_CAPABILITY);
          if (!queued && parsed.cancelPending) taskRemoteUnsupported();
          const ownAccount = parsed.providerAccountId !== undefined;
          if (ownAccount && !mayChooseThreadAccount(serverId)) taskRemoteUnsupported();
          const routes = ownAccount
            ? AGENT_THREAD_ACCOUNT_ROUTES
            : queued
              ? AGENT_THREAD_PENDING_RUNTIME_ROUTES
              : AGENT_THREAD_RUNTIME_ROUTES;
          return runCauseEffect(
            remoteServers.request(serverId, routes.update, acceptEmpty, {
              method: "POST",
              body: parsed,
            }),
          );
        },
      }),
      // Where each session runs. This computer's own server answers from its runners; a joined server
      // answers through `agent-thread-placement-v1`, and the menu is hidden on a server without it.
      // A server with `session-runner-v2` answers `machines-v2` with metadata; without it the v1
      // shape answers, unchanged.
      listSessionMachines: scopedHandler(parseAgentId, {
        local: (agentId) => ({ agentId, machines: sessionRunners.machines(host.currentMemberId(), agentId) }),
        remote: (agentId, serverId) => {
          if (!remoteServers.supportsCapability(serverId, AGENT_THREAD_PLACEMENT_CAPABILITY))
            return { agentId, machines: [] };
          const path = remoteServers.supportsCapability(serverId, SESSION_RUNNER_V2_CAPABILITY)
            ? SESSION_RUNNER_V2_ROUTES.machinesV2
            : AGENT_THREAD_PLACEMENT_ROUTES.machines;
          return runCauseEffect(
            remoteServers.request(serverId, path, decodeSessionMachines, {
              method: "POST",
              body: { agentId },
            }),
          );
        },
      }),
      listSessionPlacements: scopedHandler(parseAgentId, {
        local: (agentId) => service.listSessionPlacements(agentId),
        remote: (agentId, serverId) => {
          if (!remoteServers.supportsCapability(serverId, AGENT_THREAD_PLACEMENT_CAPABILITY))
            return { agentId, chat: null, threads: [] };
          const routes = remoteServers.supportsCapability(serverId, AGENT_THREAD_AUTO_CAPABILITY)
            ? AGENT_THREAD_AUTO_ROUTES
            : AGENT_THREAD_PLACEMENT_ROUTES;
          return runCauseEffect(
            remoteServers.request(serverId, routes.list, decodeSessionPlacements, {
              method: "POST",
              body: { agentId },
            }),
          );
        },
      }),
      updateSessionPlacement: scopedHandler(parseUpdateSessionPlacement, {
        local: (input) => {
          if (input.runOn !== null) requireLocalRunner(input.agentId, input.runOn);
          return runCauseEffect(service.updateSessionPlacement(input));
        },
        remote: (input, serverId) => {
          if (!remoteServers.supportsCapability(serverId, AGENT_THREAD_PLACEMENT_CAPABILITY)) taskRemoteUnsupported();
          return runCauseEffect(
            remoteServers.request(serverId, AGENT_THREAD_PLACEMENT_ROUTES.update, decodeSessionPlacementResult, {
              method: "POST",
              body: input,
            }),
          );
        },
      }),
      deleteTask: scopedHandler(parseAgentTask, {
        local: (parsed) => runCauseEffect(service.deleteTask(parsed)),
        remote: (parsed, serverId) =>
          threadListsOf(serverId).change(parsed.agentId, async () =>
            remoteThreadRequest(serverId, AGENT_THREADS_ROUTES.delete, agentTaskBody(parsed)),
          ),
      }),
      // A joined server keeps the member's read marks through `agent-thread-reads-v1`. A server
      // without it has no marks, so no thread shows as unread.
      listTaskReads: scopedHandler(parseAgentId, {
        local: (agentId) => host.listAgentTaskReads(agentId),
        remote: async (agentId, serverId) => {
          if (!remoteServers.supportsCapability(serverId, AGENT_THREAD_READS_CAPABILITY)) return [];
          return [...(await threadListsOf(serverId).listTaskReads(agentId))];
        },
      }),
      markTaskRead: scopedHandler(parseMarkAgentTaskRead, {
        local: (parsed) => host.markAgentTaskRead(parsed),
        remote: (parsed, serverId) => {
          if (!remoteServers.supportsCapability(serverId, AGENT_THREAD_READS_CAPABILITY)) taskRemoteUnsupported();
          return threadListsOf(serverId).change(parsed.agentId, () =>
            runCauseEffect(
              remoteServers.request(serverId, AGENT_THREAD_READS_ROUTES.mark, decodeRemoteTaskReadState, {
                method: "POST",
                body: { agentId: parsed.agentId, taskId: parsed.taskId, throughMessageId: parsed.throughMessageId },
              }),
            ),
          );
        },
      }),
      acknowledgeFailedTurn: scopedHandler(parseAcknowledgeFailedTurn, {
        local: (parsed) => service.acknowledgeFailedTurn(parsed.agentId, parsed.turnId),
        remote: (parsed, serverId) =>
          runCauseEffect(
            remoteServers.request(serverId, TEAM_API_ROUTES.agent.failuresAcknowledge(parsed.agentId), decodeVoid, {
              method: "POST",
              body: { turnId: parsed.turnId },
            }),
          ),
      }),
      cancelQueuedMessage: scopedHandler(parseCancelQueuedMessage, {
        local: (parsed) => runCauseEffect(service.cancelQueuedMessage(parsed.agentId, parsed.deliveryId)),
        remote: (parsed, serverId) =>
          runCauseEffect(
            remoteServers.request(serverId, TEAM_API_ROUTES.agent.queueCancel(parsed.agentId), decodeVoid, {
              method: "POST",
              body: { deliveryId: parsed.deliveryId },
            }),
          ),
      }),
      steerQueuedMessage: scopedHandler(parseSteerQueuedMessage, {
        local: (parsed) => runCauseEffect(service.steerQueuedMessage(parsed)),
        remote: (parsed, serverId) =>
          runCauseEffect(
            remoteServers.request(serverId, TEAM_API_ROUTES.agent.queueSteer(parsed.agentId), decodeVoid, {
              method: "POST",
              body: { deliveryId: parsed.deliveryId, expectedTurnId: parsed.expectedTurnId },
            }),
          ),
      }),
      sendSteerNow: scopedHandler(parseSendSteerNow, {
        local: (parsed) => runCauseEffect(service.sendSteerNow(parsed)),
        remote: async (parsed, serverId) => {
          // The chat shows the action only for a wait that this host listed.
          if (!remoteServers.supportsCapability(serverId, AGENT_STEER_WAITS_CAPABILITY))
            throw new Error(sourceText("error.team.steerWaitsUnsupported"));
          await runCauseEffect(
            remoteServers.request(serverId, AGENT_STEER_WAITS_ROUTES.sendNow, decodeVoid, {
              method: "POST",
              body: { ...parsed },
            }),
          );
        },
      }),
      editQueuedMessage: scopedHandler(parseQueueEdit, {
        local: ({ agentId, ...input }) =>
          runCauseEffect(service.editQueuedMessage(agentId, input, host.conversationSender())),
        remote: ({ agentId, ...input }, serverId) =>
          runCauseEffect(
            remoteServers.request(serverId, TEAM_API_ROUTES.agent.queueEdit(agentId), decodeQueueSnapshot, {
              method: "POST",
              body: { ...input },
            }),
          ),
      }),
      updateQueuedMessage: scopedHandler(parseUpdateQueuedMessage, {
        local: (parsed) => runCauseEffect(service.updateQueuedMessage(parsed, host.conversationSender())),
        remote: (parsed, serverId) =>
          runCauseEffect(
            remoteServers.request(serverId, TEAM_API_ROUTES.agent.queueUpdate(parsed.agentId), decodeVoid, {
              method: "POST",
              body: {
                deliveryId: parsed.deliveryId,
                text: parsed.text,
                keepAttachmentIds: parsed.keepAttachmentIds,
                attachmentDraftIds: parsed.attachmentDraftIds,
              },
            }),
          ),
      }),
      reorderQueue: scopedHandler(parseReorderQueue, {
        local: (parsed) => runCauseEffect(service.reorderQueue(parsed)),
        remote: (parsed, serverId) => {
          // `agent-tasks-v1` sends no thread queue. A server with `agent-thread-queue-v1` sends it and
          // changes its order.
          if (parsed.taskId !== undefined) {
            if (!remoteServers.supportsCapability(serverId, AGENT_THREAD_QUEUE_CAPABILITY))
              throw new Error(sourceText("error.team.threadQueueUnsupported"));
            return runCauseEffect(
              remoteServers.request(serverId, AGENT_THREAD_QUEUE_ROUTES.reorder, acceptEmpty, {
                method: "POST",
                body: { agentId: parsed.agentId, taskId: parsed.taskId, deliveryIds: parsed.deliveryIds },
              }),
            );
          }
          return runCauseEffect(
            remoteServers.request(serverId, TEAM_API_ROUTES.agent.queueReorder(parsed.agentId), decodeVoid, {
              method: "POST",
              body: { deliveryIds: parsed.deliveryIds },
            }),
          );
        },
      }),
      interrupt: scopedHandler(parseInterrupt, {
        local: (parsed) => runCauseEffect(service.interrupt(parsed.agentId, parsed.turnId)),
        remote: (parsed, serverId) =>
          runCauseEffect(
            remoteServers.request(serverId, TEAM_API_ROUTES.agent.interrupt(parsed.agentId), decodeVoid, {
              method: "POST",
              body: { turnId: parsed.turnId },
            }),
          ),
      }),
      clearContext: scopedHandler(parseAgentId, {
        local: (agentId) => runCauseEffect(service.clearAgentContext(agentId)),
        remote: async (agentId, serverId) => {
          if (!remoteServers.supportsCapability(serverId, CONTEXT_RESET_CAPABILITY))
            throw new Error(sourceText("error.team.contextResetUnsupported"));
          // The context-reset-v1 codec has already checked the empty reply.
          await runCauseEffect(
            remoteServers.request(serverId, CONTEXT_RESET_ROUTES.clear, () => undefined, {
              method: "POST",
              body: { agentId },
            }),
          );
        },
      }),
      // A joined server deletes an agent's history with `chat-history-v1`.
      deleteHistory: scopedHandler(parseAgentId, {
        local: (agentId) => runCauseEffect(service.deleteAgentHistory(agentId)),
        remote: (agentId, serverId) =>
          remoteChatHistory(
            serverId,
            CHAT_HISTORY_ROUTES.agentDelete,
            { agentId },
            "error.team.historyDeleteUnsupported",
          ),
      }),
      // A joined server compacts with `context-compact-v1`.
      compactContext: scopedHandler(parseAgentId, {
        local: (agentId) => runCauseEffect(service.compactAgentContext(agentId)),
        remote: (agentId, serverId) => remoteCompact(serverId, CONTEXT_COMPACT_ROUTES.compact, { agentId }),
      }),
      compactTaskContext: scopedHandler(parseAgentTask, {
        local: (parsed) => runCauseEffect(service.compactTaskContext(parsed)),
        remote: ({ agentId, taskId }, serverId) =>
          remoteCompact(serverId, CONTEXT_COMPACT_ROUTES.compactTask, { agentId, taskId }),
      }),
      respondToPrompt: scopedHandler(parsePromptResponse, {
        local: (parsed) => runCauseEffect(service.respondToPrompt(parsed)),
        remote: (parsed, serverId) =>
          runCauseEffect(
            remoteServers.request(serverId, TEAM_API_ROUTES.respond.prompt, decodeVoid, {
              method: "POST",
              body: parsed,
            }),
          ),
      }),
      respondToApproval: scopedHandler(parseApprovalResponse, {
        local: (parsed) => runCauseEffect(service.respondToApproval(parsed)),
        remote: (parsed, serverId) =>
          runCauseEffect(
            remoteServers.request(serverId, TEAM_API_ROUTES.respond.approval, decodeVoid, {
              method: "POST",
              body: parsed,
            }),
          ),
      }),
      // A joined server sends the whole copy through `pending-approval-v1`. An older host cannot, so the
      // card keeps the cut copy and offers only Deny.
      readPendingApproval: scopedHandler(parseReadPendingApprovalInput, {
        local: ({ agentId, requestId }) => {
          const approval = service.pendingApproval(requestId);
          return approval?.agentId === agentId ? approval : null;
        },
        remote: (parsed, serverId) => {
          if (!remoteServers.supportsCapability(serverId, PENDING_APPROVAL_CAPABILITY)) return null;
          return runCauseEffect(
            remoteServers.request(serverId, PENDING_APPROVAL_ROUTES.read, decodePendingApprovalResponse, {
              method: "POST",
              body: { ...parsed },
            }),
          );
        },
      }),
      respondToBrowserSecret: scopedHandler(parseLocalBrowserSecretResponse, {
        local: (parsed) => runCauseEffect(service.respondToBrowserSecret(parsed)),
        remote: (parsed, serverId) => {
          // A save goes to the Vault of the joined server, on the route that only its owner or an admin can use.
          if (parsed.decision !== "submit" || !parsed.saveToVault)
            return runCauseEffect(
              remoteServers.request(serverId, BROWSER_SECRET_RESPONSE_PATH, decodeVoid, {
                method: "POST",
                body: remoteBrowserSecretResponse(parsed),
              }),
            );
          if (!remoteServers.supportsCapability(serverId, BROWSER_SECRET_VAULT_CAPABILITY))
            throw new Error(sourceText("error.team.vaultUnsupported"));
          return runCauseEffect(
            remoteServers.request(serverId, BROWSER_SECRET_VAULT_ROUTES.respond, acceptEmpty, {
              method: "POST",
              body: remoteBrowserSecretResponse(parsed),
            }),
          );
        },
      }),
      respondToBrowserTakeover: scopedHandler(parseBrowserTakeoverResponse, {
        local: (parsed) => runCauseEffect(service.respondToBrowserTakeover(parsed)),
        remote: (parsed, serverId) =>
          runCauseEffect(
            remoteServers.request(serverId, TEAM_API_ROUTES.respond.browserTakeover, decodeVoid, {
              method: "POST",
              body: parsed,
            }),
          ),
      }),
    },
  };
}
