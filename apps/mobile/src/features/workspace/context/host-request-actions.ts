import { isAvatarMimeType } from "@pokebots/contracts/avatar-images";
import { BRAIN_CAPABILITY, BRAIN_ROUTE, decodeBrainResponse } from "@pokebots/contracts/brain";
import {
  type AgentTaskReadState,
  type AgentTasksSnapshot,
  AUTO_MACHINE_ID,
  type AvatarColor,
  agentSpeed,
  assertStorageUsageScope,
  CHANNEL_CHATS_CAPABILITY,
  canAdministerServer,
  decodeAgentAdminSettings,
  decodeAgentBackupModelSettings,
  decodeAgentDefaultsOverview,
  decodeAgentFastModels,
  decodeAgentFastModeSettings,
  decodeAgentHostSettings,
  decodeAgentInstructionsFileFromMain,
  decodeAgentModelListings,
  decodeAgentNewChatSettings,
  decodeAgentPlanCardSettings,
  decodeAgentSpeedSettings,
  decodeAgentSteeringModels,
  decodeAgentTaskLimitSettings,
  decodeChannelRoutineRuns,
  decodeChannelRoutines,
  decodeChannelSummaries,
  decodeInstalledSkills,
  decodeLibraryFoldersSnapshot,
  decodeMachineMetrics,
  decodeStorageDisk,
  decodeStorageUsage,
  type HiddenAgent,
  isAgentMemory,
  isClientAgentModelOption,
  isKnownAgentProvider,
  isQueueSnapshot,
  isRoutine,
  isRoutineRun,
  LEGACY_RESPONSE_STYLE,
  localQueueWaits,
  localSteerWaits,
  MCP_SERVERS_CAPABILITY,
  queueWaitsFromQueues,
  type RoutineCalendarOwner,
  type RoutineFields,
  type SetAgentHiddenInput,
  STORAGE_CAPABILITY,
  type TeamRole,
  withFastServiceTiers,
  withModelListings,
  withSteeringModels,
  withWhatsAppStatusReactions,
  withWhatsAppWorkingMessages,
  withWorkspaceOnlyLimit,
} from "@pokebots/contracts/ipc";
import { guardedDecoder } from "@pokebots/contracts/ipc-decoding";
import type { RoomsRequest, RoomsResult } from "@pokebots/contracts/rooms";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import { AGENT_ACCESS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-access-v1";
import {
  AGENT_ACTIVE_QUEUES_CAPABILITY,
  AGENT_ACTIVE_QUEUES_ROUTES,
  decodeAgentActiveQueues,
} from "@pokebots/contracts/team-protocol/agent-active-queues-v1";
import { AGENT_ADMIN_CAPABILITY, AGENT_ADMIN_ROUTES } from "@pokebots/contracts/team-protocol/agent-admin-v1";
import {
  AGENT_BACKUP_MODELS_CAPABILITY,
  AGENT_BACKUP_MODELS_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-backup-models-v1";
import {
  AGENT_COLORS_CAPABILITY,
  AGENT_COLORS_ROUTES,
  type AgentColorsSnapshot,
  decodeAgentColorsSnapshot,
} from "@pokebots/contracts/team-protocol/agent-colors-v1";
import { AGENT_COMPUTER_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-computer-v1";
import { AGENT_DEFAULTS_CAPABILITY, AGENT_DEFAULTS_ROUTES } from "@pokebots/contracts/team-protocol/agent-defaults-v1";
import {
  AGENT_FAST_MODE_CAPABILITY,
  AGENT_FAST_MODE_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-fast-mode-v1";
import { AGENT_FOLDERS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-folders-v1";
import { AGENT_HIDDEN_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-hidden-v1";
import {
  AGENT_HOST_SETTINGS_CAPABILITY,
  AGENT_HOST_SETTINGS_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-host-settings-v1";
import { AGENT_IMPORT_CAPABILITY, AGENT_IMPORT_UPLOAD_BYTES } from "@pokebots/contracts/team-protocol/agent-import-v1";
import { AGENT_IMPORT_V2_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-import-v2";
import { AGENT_INSTALL_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-install-v1";
import {
  AGENT_INSTRUCTIONS_CAPABILITY,
  AGENT_INSTRUCTIONS_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-instructions-v1";
import { AGENT_MEMORIES_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-memories-v1";
import { AGENT_MEMORY_LIMIT_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-memory-limit-v1";
import { AGENT_NEW_CHAT_CAPABILITY, AGENT_NEW_CHAT_ROUTES } from "@pokebots/contracts/team-protocol/agent-new-chat-v1";
import { AGENT_NOTIFICATION_LEVELS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-notification-levels-v1";
import {
  AGENT_PLAN_CARD_CAPABILITY,
  AGENT_PLAN_CARD_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-plan-card-v1";
import { AGENT_PUBLISH_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-publish-v1";
import { AGENT_QUEUE_TASK_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-queue-task-v1";
import {
  AGENT_QUEUE_WAITS_CAPABILITY,
  AGENT_QUEUE_WAITS_ROUTES,
  decodeAgentQueueWaitsResponse,
} from "@pokebots/contracts/team-protocol/agent-queue-waits-v1";
import { AGENT_SESSION_SETTINGS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-session-settings-v1";
import { AGENT_SPEED_CAPABILITY, AGENT_SPEED_ROUTES } from "@pokebots/contracts/team-protocol/agent-speed-v1";
import {
  AGENT_STEER_WAITS_CAPABILITY,
  AGENT_STEER_WAITS_ROUTES,
  decodeAgentSteerWaitsResponse,
} from "@pokebots/contracts/team-protocol/agent-steer-waits-v1";
import {
  AGENT_TASK_LIMIT_CAPABILITY,
  AGENT_TASK_LIMIT_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-task-limit-v1";
import { AGENT_TASKS_SUMMARIES_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-tasks-summaries-v1";
import {
  AGENT_TASKS_SUMMARY_CAPABILITY,
  AGENT_TASKS_SUMMARY_ROUTES,
  isAgentTasksSummary,
  mergeAgentTasksSummary,
} from "@pokebots/contracts/team-protocol/agent-tasks-summary-v1";
import { AGENT_TASKS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-tasks-v1";
import { AGENT_THREAD_ACCOUNT_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-account-v1";
import {
  AGENT_THREAD_BRANCHES_CAPABILITY,
  withAgentThreadBranches,
} from "@pokebots/contracts/team-protocol/agent-thread-branches-v1";
import { AGENT_THREAD_FILES_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-files-v1";
import {
  AGENT_THREAD_LINEAGE_CAPABILITY,
  withAgentThreadLineage,
} from "@pokebots/contracts/team-protocol/agent-thread-lineage-v1";
import { AGENT_THREAD_PENDING_RUNTIME_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-pending-runtime-v1";
import {
  AGENT_THREAD_AUTO_CAPABILITY,
  AGENT_THREAD_PLACEMENT_CAPABILITY,
} from "@pokebots/contracts/team-protocol/agent-thread-placement-v1";
import { AGENT_THREAD_PURPOSE_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-purpose-v1";
import { AGENT_THREAD_READS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-reads-v1";
import {
  AGENT_THREAD_REQUESTS_CAPABILITY,
  AGENT_THREAD_REQUESTS_ROUTES,
  withAgentThreadRequests,
} from "@pokebots/contracts/team-protocol/agent-thread-requests-v1";
import {
  AGENT_THREAD_RUNTIME_CAPABILITY,
  withAgentThreadRuntimes,
} from "@pokebots/contracts/team-protocol/agent-thread-runtime-v1";
import { AGENT_THREADS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-threads-v1";
import { AGENT_UPDATE_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-update-v1";
import {
  AGENT_WORKERS_CAPABILITY,
  AGENT_WORKERS_ROUTES,
  withAgentWorkers,
} from "@pokebots/contracts/team-protocol/agent-workers-v1";
import { ARTIFACT_REQUEST_CAPABILITY } from "@pokebots/contracts/team-protocol/artifact-request-v1";
import {
  BACKGROUND_PROCESSES_CAPABILITY,
  BACKGROUND_PROCESSES_ROUTES,
  decodeBackgroundProcessesResponse,
} from "@pokebots/contracts/team-protocol/background-processes-v1";
import { BITWARDEN_CONNECTOR_CAPABILITY } from "@pokebots/contracts/team-protocol/bitwarden-connector-v1";
import {
  BRAIN_CONTEXT_CAPABILITY,
  BRAIN_CONTEXT_ROUTES,
  decodeBrainContextResponse,
} from "@pokebots/contracts/team-protocol/brain-context-v1";
import { BROWSER_PROFILES_CAPABILITY } from "@pokebots/contracts/team-protocol/browser-profiles-v1";
import { BROWSER_PROXIES_CAPABILITY } from "@pokebots/contracts/team-protocol/browser-proxies-v1";
import { BROWSING_MEMORY_CAPABILITY } from "@pokebots/contracts/team-protocol/browsing-memory-v1";
import { CHANNEL_BRIDGE_CAPABILITY } from "@pokebots/contracts/team-protocol/channel-bridge-v1";
import { CHANNEL_ROUTES } from "@pokebots/contracts/team-protocol/channels-v1";
import { CHAT_HISTORY_CAPABILITY, CHAT_HISTORY_ROUTES } from "@pokebots/contracts/team-protocol/chat-history-v1";
import {
  COMPUTER_LIVE_VIEW_CAPABILITY,
  COMPUTER_LIVE_VIEW_ROUTE,
} from "@pokebots/contracts/team-protocol/computer-live-view-v1";
import {
  COMPUTER_MANAGEMENT_CAPABILITY,
  COMPUTER_MANAGEMENT_ROUTE,
} from "@pokebots/contracts/team-protocol/computer-management-v1";
import { CONNECTORS_CAPABILITY } from "@pokebots/contracts/team-protocol/connectors-v1";
import {
  CONTEXT_COMPACT_CAPABILITY,
  CONTEXT_COMPACT_ROUTES,
} from "@pokebots/contracts/team-protocol/context-compact-v1";
import { CONTEXT_RESET_CAPABILITY } from "@pokebots/contracts/team-protocol/context-reset-v1";
import {
  CONVERSATION_FILE_SEARCH_CAPABILITY,
  CONVERSATION_FILE_SEARCH_ROUTES,
  type ConversationFileSearchRequest,
  decodeConversationFileSearchResponse,
} from "@pokebots/contracts/team-protocol/conversation-file-search-v1";
import { CONVERSATION_UNREAD_FROM_CAPABILITY } from "@pokebots/contracts/team-protocol/conversation-unread-from-v1";
import {
  TEAM_AGENT_CREATE_MODEL_CAPABILITY,
  TEAM_ANY_FILE_ATTACHMENTS_CAPABILITY,
  TEAM_EML_ATTACHMENTS_CAPABILITY,
  TEAM_MEDIA_ATTACHMENTS_CAPABILITY,
  TEAM_MESSAGE_CLIENT_ID_CAPABILITY,
  TEAM_MP4_ATTACHMENTS_CAPABILITY,
  TEAM_SEMANTIC_TAGS_CAPABILITY,
  TEAM_SVG_ATTACHMENTS_CAPABILITY,
  TEAM_ZIP_ATTACHMENTS_CAPABILITY,
} from "@pokebots/contracts/team-protocol/current";
import { EVENTS_CAPABILITY } from "@pokebots/contracts/team-protocol/events-v1";
import { GEMINI_LIVE_CAPABILITY, MANAGED_LIVE_TASK_CAPABILITY } from "@pokebots/contracts/team-protocol/gemini-live-v1";
import { HOME_AGENT_RULES_CAPABILITY } from "@pokebots/contracts/team-protocol/home-agent-rules-v1";
import { HOME_AGENT_RULES_V2_CAPABILITY } from "@pokebots/contracts/team-protocol/home-agent-rules-v2";
import { HOST_MEMBER_UPDATE_CAPABILITY } from "@pokebots/contracts/team-protocol/host-member-update-v1";
import { HOST_PERSONALITY_CAPABILITY } from "@pokebots/contracts/team-protocol/host-personality-v1";
import { HOST_PROVIDER_UPDATE_CAPABILITY } from "@pokebots/contracts/team-protocol/host-provider-update-v1";
import { HOST_RELEASE_CAPABILITY } from "@pokebots/contracts/team-protocol/host-release-v1";
import { HOST_RESTART_CAPABILITY } from "@pokebots/contracts/team-protocol/host-restart-v1";
import { HOST_TIMEZONE_CAPABILITY } from "@pokebots/contracts/team-protocol/host-timezone-v1";
import { HOST_UPDATE_PROGRESS_CAPABILITY } from "@pokebots/contracts/team-protocol/host-update-progress-v1";
import { HOST_UPDATE_TIMED_CAPABILITY } from "@pokebots/contracts/team-protocol/host-update-timed-v1";
import { HOST_UPDATE_CAPABILITY } from "@pokebots/contracts/team-protocol/host-update-v1";
import { HOSTED_SITES_CAPABILITY } from "@pokebots/contracts/team-protocol/hosted-sites-v1";
import { INSTANCE_TRANSFER_CAPABILITY } from "@pokebots/contracts/team-protocol/instance-transfer-v1";
import {
  LIBRARY_FOLDERS_CAPABILITY,
  LIBRARY_FOLDERS_ROUTES,
} from "@pokebots/contracts/team-protocol/library-folders-v1";
import {
  decodeVoiceDraft,
  LIVE_VOICE_DRAFT_CAPABILITY,
  LIVE_VOICE_DRAFT_ROUTE,
  voiceDraftBody,
} from "@pokebots/contracts/team-protocol/live-voice-draft-v1";
import { LIVE_VOICE_THREAD_CAPABILITY } from "@pokebots/contracts/team-protocol/live-voice-thread-v1";
import { LIVE_VOICE_CAPABILITY } from "@pokebots/contracts/team-protocol/live-voice-v1";
import {
  MACHINE_RESOURCES_CAPABILITY,
  MACHINE_RESOURCES_ROUTES,
} from "@pokebots/contracts/team-protocol/machine-resources-v1";
import { MCP_ACCESS_CAPABILITY } from "@pokebots/contracts/team-protocol/mcp-access-v1";
import { MCP_SIGN_IN_CAPABILITY } from "@pokebots/contracts/team-protocol/mcp-sign-in-v1";
import { MEMORY_REVIEW_CAPABILITY } from "@pokebots/contracts/team-protocol/memory-review-v1";
import { MESSAGE_DELETE_CAPABILITY, MESSAGE_DELETE_ROUTES } from "@pokebots/contracts/team-protocol/message-delete-v1";
import { MESSAGE_PINS_CAPABILITY } from "@pokebots/contracts/team-protocol/message-pins-v1";
import { MESSAGE_QUEUE_ONLY_CAPABILITY } from "@pokebots/contracts/team-protocol/message-queue-only-v1";
import { MODEL_STEERING_CAPABILITY, MODEL_STEERING_ROUTES } from "@pokebots/contracts/team-protocol/model-steering-v1";
import {
  MODEL_VISIBILITY_CAPABILITY,
  MODEL_VISIBILITY_ROUTES,
} from "@pokebots/contracts/team-protocol/model-visibility-v1";
import { ONEPASSWORD_CONNECTOR_CAPABILITY } from "@pokebots/contracts/team-protocol/onepassword-connector-v1";
import { PASSWORD_MANAGERS_CAPABILITY } from "@pokebots/contracts/team-protocol/password-managers-v1";
import {
  type IntegrationProfile,
  integrationRequest,
  POKEBOTS_BRAIN_ID,
  POKEBOTS_INTEGRATIONS_CAPABILITY,
  POKEBOTS_INTEGRATIONS_ROUTES,
} from "@pokebots/contracts/team-protocol/pokebots-integrations-v1";
import { PROVIDER_ACCOUNT_MODELS_CAPABILITY } from "@pokebots/contracts/team-protocol/provider-account-models-v1";
import { PROVIDER_ACCOUNT_POOL_CAPABILITY } from "@pokebots/contracts/team-protocol/provider-account-pool-v1";
import { PROVIDER_ACCOUNTS_CAPABILITY } from "@pokebots/contracts/team-protocol/provider-accounts-v1";
import { PROVIDERS_ADMIN_CAPABILITY } from "@pokebots/contracts/team-protocol/providers-v1";
import { decodePullResult, PULLS_CAPABILITY, PULLS_ROUTE } from "@pokebots/contracts/team-protocol/pulls-v1";
import { TEAM_QUEUE_EDIT_CAPABILITY } from "@pokebots/contracts/team-protocol/queue-edit-v1";
import {
  decodeRoomsListeningResponse,
  ROOMS_LISTENING_CAPABILITY,
  ROOMS_LISTENING_ROUTES,
} from "@pokebots/contracts/team-protocol/rooms-listening-v1";
import { ROOMS_CAPABILITY, ROOMS_ROUTE } from "@pokebots/contracts/team-protocol/rooms-v1";
import { ROUTINE_RECOVERY_CAPABILITY } from "@pokebots/contracts/team-protocol/routine-recovery-v1";
import { ROUTINE_RESULTS_CAPABILITY } from "@pokebots/contracts/team-protocol/routine-results-v1";
import { ROUTINES_ONCE_CAPABILITY } from "@pokebots/contracts/team-protocol/routines-once-v1";
import { SERVER_AUDIT_CAPABILITY } from "@pokebots/contracts/team-protocol/server-audit-v1";
import { SESSION_RUNNER_V2_CAPABILITY } from "@pokebots/contracts/team-protocol/session-runner-v2";
import { SHARED_ROOMS_CAPABILITY } from "@pokebots/contracts/team-protocol/shared-rooms-v1";
import { SHARED_TABLES_CAPABILITY } from "@pokebots/contracts/team-protocol/shared-tables-v1";
import { SHIPLY_CAPABILITY } from "@pokebots/contracts/team-protocol/shiply-v1";
import {
  decodeSideQuestionResponse,
  SIDE_QUESTION_CAPABILITY,
  SIDE_QUESTION_ROUTES,
} from "@pokebots/contracts/team-protocol/side-question-v1";
import { SIGN_IN_RELAY_CAPABILITY } from "@pokebots/contracts/team-protocol/sign-in-relay-v1";
import { SKILL_LEARNING_CAPABILITY } from "@pokebots/contracts/team-protocol/skill-learning-v1";
import { SKILLS_ADMIN_CAPABILITY } from "@pokebots/contracts/team-protocol/skills-admin-v1";
import { STORAGE_DISK_CAPABILITY, STORAGE_DISK_ROUTES } from "@pokebots/contracts/team-protocol/storage-disk-v1";
import {
  STORAGE_USER_FILES_CAPABILITY,
  STORAGE_USER_FILES_ROUTES,
} from "@pokebots/contracts/team-protocol/storage-user-files-v1";
import { STORAGE_ROUTES } from "@pokebots/contracts/team-protocol/storage-v1";
import { THREAD_AUTO_ARCHIVE_CAPABILITY } from "@pokebots/contracts/team-protocol/thread-auto-archive-v1";
import { USAGE_CREDITS_CAPABILITY } from "@pokebots/contracts/team-protocol/usage-credits-v1";
import type { TeamProtocolV1Capability } from "@pokebots/contracts/team-protocol/v1";
import type { TeamProtocolV2Json } from "@pokebots/contracts/team-protocol/v2";
import { decodeTeamProtocolV2Json } from "@pokebots/contracts/team-protocol/v2";
import { VAULT_IMPORT_CAPABILITY } from "@pokebots/contracts/team-protocol/vault-import-v1";
import { VAULT_CAPABILITY } from "@pokebots/contracts/team-protocol/vault-v1";
import { VAULT_V2_CAPABILITY } from "@pokebots/contracts/team-protocol/vault-v2";
import { VAULT_V3_CAPABILITY } from "@pokebots/contracts/team-protocol/vault-v3";
import { VAULT_V4_CAPABILITY } from "@pokebots/contracts/team-protocol/vault-v4";
import { WHATSAPP_CONNECTOR_CAPABILITY } from "@pokebots/contracts/team-protocol/whatsapp-connector-v1";
import { WHATSAPP_STATUS_REACTIONS_CAPABILITY } from "@pokebots/contracts/team-protocol/whatsapp-status-reactions-v1";
import { WHATSAPP_WORKING_MESSAGE_CAPABILITY } from "@pokebots/contracts/team-protocol/whatsapp-working-message-v1";
import { WORKFLOWS_CHATS_CAPABILITY } from "@pokebots/contracts/team-protocol/workflows-chats-v1";
import { WORKFLOWS_GITHUB_CAPABILITY } from "@pokebots/contracts/team-protocol/workflows-github-v1";
import { WORKFLOWS_CAPABILITY } from "@pokebots/contracts/team-protocol/workflows-v1";
import { WORKSPACE_ONLY_PROCESS_LIMIT_CAPABILITY } from "@pokebots/contracts/team-protocol/workspace-only-process-limit-v1";
import type { MobileTextKey } from "@pokebots/i18n/mobile";
import { sourceText } from "@pokebots/i18n/source";
import { readHostAnalytics } from "@pokebots/team-client";
import { createAgentComputerPort } from "@pokebots/team-client/agent-computer";
import { AgentThreadLists, readAgentTasksSummaries } from "@pokebots/team-client/agent-thread-lists";
import { geminiLiveHostRequests } from "@pokebots/team-client/gemini-live-call";
import { readPlanLimits } from "@pokebots/team-client/plan-limits";
import type { RemoteDownloadWatch, RemoteFileUpload, RemoteLargeDownload } from "@pokebots/team-client/remote-peer";
import { buildRoutineCalendar, type RoutineCalendarSource } from "@pokebots/team-client/routine-calendar";
import {
  listOnceAgentRoutines,
  listOnceChannelRoutines,
  type RoutinesOncePost,
} from "@pokebots/team-client/routines-once";
import {
  addAgentFolder,
  bitwardenConnectorRequest,
  browseAgentFolders,
  cancelHostUpdate,
  cancelSignInRelay,
  checkHostForUpdate,
  checkHostRelease,
  clearHostBrowserData,
  completeSignInRelay,
  connectPasswordManager,
  createHostBrowserProfile,
  deleteEventRoutine,
  deleteHostBrowserProfile,
  deleteHostBrowserProxy,
  deleteHostedSite,
  deleteHostVaultItem,
  deleteSharedTable,
  excludeAgentFolder,
  getHostAgentAccess,
  getHostAgentBrowserProfile,
  getHostAgentMemoryLimit,
  getHostAuditLog,
  getHostBrowsingMemory,
  getHostHomeAgentRules,
  getHostMcpAccess,
  getHostMemoryReview,
  getHostPersonality,
  getHostProviderUpdates,
  getHostReleaseStatus,
  getHostSkillLearning,
  getHostThreadAutoArchive,
  getHostTimezone,
  getHostUpdateProgress,
  getHostUpdateStatus,
  getRoutineResultDestination,
  githubConnectorRepositories,
  githubConnectorRequest,
  giveEventRoutineSecretToAgent,
  importHostVaultCsv,
  includeAgentFolder,
  installAgentSkill,
  installAgentTemplate,
  installMarketplaceAgent,
  listAgentNotificationLevels,
  listAgentSkills,
  listEventActivity,
  listEventRoutines,
  listHiddenAgents,
  listHostBrowserProfiles,
  listHostBrowserProxies,
  listHostedSites,
  listHostVault,
  listHostVaultCodes,
  listMcpServers,
  listMcpSignIns,
  listPasswordManagers,
  listProviderAccountsWithModels,
  listRoutineResultOptions,
  listSharedTables,
  messagingConnectorAddOrchestrator,
  messagingConnectorComplete,
  messagingConnectorConnect,
  messagingConnectorDisconnect,
  messagingConnectorOverview,
  messagingConnectorReconnect,
  messagingConnectorSetEnabled,
  onePasswordConnectorRequest,
  passwordManagerRequest,
  previewAgentTemplate,
  publishAgentTemplate,
  readAgentFolders,
  readAgentSessionSettings,
  removeAgentFolder,
  removeMcpServer,
  requestHostRestart,
  resetAgentSessionSetting,
  rotateEventRoutineSecret,
  saveEventRoutine,
  saveHostBrowserProxy,
  saveHostVaultItem,
  saveMcpServer,
  setAgentHidden,
  setAgentNotificationLevel,
  setAgentProviderAccount,
  setAgentSessionSetting,
  setAgentSkillEnabled,
  setHostAgentAccess,
  setHostAgentMemoryLimit,
  setHostBrowserProfileProxy,
  setHostBrowsingMemory,
  setHostHomeAgentRules,
  setHostMcpAccess,
  setHostMemoryReview,
  setHostPersonality,
  setHostProviderUpdates,
  setHostSkillLearning,
  setHostThreadAutoArchive,
  setHostTimezone,
  setHostUpdateSettings,
  setMcpServerEnabled,
  setOwnServerNotificationLevel,
  setRoutineResultDestination,
  signInRelayStatus,
  signOutMcpServer,
  startHostUpdate,
  startMcpSignInRelay,
  testEventRoutine,
  testMcpServer,
  uninstallAgentSkill,
  unpublishAgentTemplate,
  updateHostAgentBrowserProfile,
  updateHostBrowserProfile,
  whatsappConnectorAddOrchestrator,
  whatsappConnectorAddSender,
  whatsappConnectorAnswerRequest,
  whatsappConnectorCancelLink,
  whatsappConnectorDisconnect,
  whatsappConnectorGroups,
  whatsappConnectorLinkState,
  whatsappConnectorOverview,
  whatsappConnectorReconnect,
  whatsappConnectorRemoveSender,
  whatsappConnectorSetEnabled,
  whatsappConnectorSetOwnNumber,
  whatsappConnectorSetStatusReactions,
  whatsappConnectorSetWorkingMessage,
  whatsappConnectorStartLink,
  whatsappConnectorStatusReactions,
  whatsappConnectorWorkingMessages,
} from "@pokebots/team-client/team-admin-requests";
import {
  type AgentMemoriesRequest,
  agentTaskControl,
  applyAgentImport,
  applyInstanceTransfer,
  branchAgentThread,
  clearAgentContext,
  deleteAgentThread,
  discardAgentImport,
  discardInstanceTransfer,
  downloadInstanceTransfer,
  listAgentTasks,
  listAgentThreadBranches,
  listAgentThreadLineage,
  listAgentThreadReads,
  listAgentThreadRuntimes,
  listMessagePins,
  listSessionMachines,
  listSessionMachinesV2,
  listSessionPlacements,
  loadInstanceTransferSummary,
  markAgentThreadRead,
  promoteAgentThread,
  readAgentMemories,
  readAgentMemorySelection,
  readAgentTask,
  readAgentThreadPurposes,
  readPendingThreadRuntimes,
  renameAgentThread,
  runQueuedMessageAsAgentTask,
  sendAgentTaskMessage,
  setAgentMemoryInclusion,
  setMessagePinned,
  stageAgentImport,
  stageAgentImportInParts,
  stageInstanceTransfer,
  startAgentTask,
  startLiveVoice,
  startLiveVoiceThread,
  stopLiveVoice,
  type TeamApiRequest,
  TeamRequestError,
  updateAgentThreadRuntime,
  updateSessionPlacement,
} from "@pokebots/team-client/team-api-requests";
import type { QueryClient } from "@tanstack/react-query";
import { Effect } from "effect";
import * as Crypto from "expo-crypto";
import { createProviderAdmin } from "@/features/servers/model/provider-admin";
import { createShiplyPort } from "@/features/shiply/model/shiply-api";
import { saveAgentAvatar, savedAgentAvatar } from "@/features/workspace/model/agent-avatar-cache";
import { decodeConversationSearchPage } from "@/features/workspace/model/conversation";
import { type QueryScope, queryKeys } from "@/features/workspace/model/query-keys";
import { saveAgentRecord } from "@/features/workspace/model/save-agent-record";
import {
  hasCapability,
  requireCapability,
  type ServerCapabilities,
} from "@/features/workspace/model/server-capabilities";
import { readTaskPage, readTaskList as refreshTaskList } from "@/features/workspace/model/session-requests";
import { withKnownPurposes } from "@/features/workspace/model/task-cache";
import { runTeamRequest } from "@/features/workspace/model/team-request";
import { decodeAgentSummaries, ignoreResponse } from "@/features/workspace/model/workspace-records";
import type {
  MobileWorkspaceActions,
  MobileWorkspaceCapabilityCheck,
  MobileWorkspaceState,
  ServerUpdateAccess,
} from "@/features/workspace/model/workspace-types";
import { decodeAgentWorkers, decodeThreadRequests } from "../model/thread-work";
import { decodeRoomsResultFromHost } from "./rooms-decoding";

const decodeTasksSummary = guardedDecoder(isAgentTasksSummary, "agent tasks summary response");

/** Sends one Team API request to a server; without a server ID it uses the active server. */
export type WorkspaceRequest = <T>(
  method: string,
  path: string,
  decode: (value: unknown) => T,
  body?: TeamProtocolV2Json,
  serverId?: string | null,
  upload?: RemoteFileUpload,
  onUploadProgress?: (fraction: number) => void,
  largeDownload?: RemoteLargeDownload,
  download?: RemoteDownloadWatch,
) => Promise<T>;

/** The capability checks that only read what a host advertised. */
/** The host shares its screen through Sunshine and Moonlight Web. */
const REMOTE_DESKTOP_CAPABILITY = "remote-desktop" satisfies TeamProtocolV1Capability;

export type HostRequestChecks = Pick<
  MobileWorkspaceState,
  Exclude<MobileWorkspaceCapabilityCheck, "browserViewSupport">
>;

type HostRequestActions = Pick<
  MobileWorkspaceActions,
  | "saveAgentMemory"
  | "deleteAgentMemory"
  | "createAgentRoutine"
  | "updateAgentRoutine"
  | "deleteAgentRoutine"
  | "testAgentRoutine"
  | "loadAgentModels"
  | "loadAgentMemories"
  | "loadAgentMemorySelection"
  | "setAgentMemoryInclusion"
  | "loadAgentRoutines"
  | "loadRoutineCalendar"
  | "listEventRoutines"
  | "saveEventRoutine"
  | "loadRoutineResultOptions"
  | "loadRoutineResultDestination"
  | "setRoutineResultDestination"
  | "deleteEventRoutine"
  | "testEventRoutine"
  | "rotateEventRoutineSecret"
  | "giveEventRoutineSecretToAgent"
  | "listEventActivity"
  | "loadHostAnalytics"
  | "searchMessages"
  | "searchFiles"
  | "loadAgentTasks"
  | "loadQueueWaits"
  | "loadSteerWaits"
  | "sendSteerNow"
  | "loadAgentTaskConversation"
  | "startAgentTask"
  | "runQueuedMessageAsTask"
  | "sendAgentTaskMessage"
  | "controlAgentTask"
  | "renameAgentThread"
  | "updateAgentTaskRuntime"
  | "loadSessionMachines"
  | "loadSessionPlacements"
  | "updateSessionPlacement"
  | "deleteAgentThread"
  | "promoteAgentThread"
  | "branchAgentThread"
  | "loadAgentThreadReads"
  | "markAgentThreadRead"
  | "loadMessagePins"
  | "setMessagePinned"
  | "askSideQuestion"
  | "respondToTaskPrompt"
  | "loadAgentSkills"
  | "installAgentSkill"
  | "setAgentSkillEnabled"
  | "uninstallAgentSkill"
  | "loadAgentStorage"
  | "loadServerStorage"
  | "loadLibraryFolders"
  | "changeLibraryFolders"
  | "loadServerDisk"
  | "loadMachineMetrics"
  | "clearServerStorage"
  | "loadAgentAdminSettings"
  | "updateAgentAdminSettings"
  | "loadAgentHostSettings"
  | "updateAgentHostSettings"
  | "loadAgentBackupModels"
  | "updateAgentBackupModels"
  | "loadAgentTaskLimit"
  | "updateAgentTaskLimit"
  | "loadAgentNewChat"
  | "updateAgentNewChat"
  | "loadAgentPlanCard"
  | "updateAgentPlanCard"
  | "loadAgentDefaults"
  | "updateAgentDefaults"
  | "setAgentDefaultChoice"
  | "loadBackgroundProcesses"
  | "stopBackgroundProcess"
  | "loadAgentSpeed"
  | "updateAgentSpeed"
  | "loadAgentInstructions"
  | "saveAgentInstructions"
  | "loadProviderAccounts"
  | "loadPlanLimits"
  | "setAgentProviderAccount"
  | "startNewChat"
  | "startLiveVoice"
  | "reserveLiveThread"
  | "stopLiveVoice"
  | "geminiLiveRequests"
  | "compactContext"
  | "deleteAgentHistory"
  | "loadAgentSessionSettings"
  | "loadAgentFolders"
  | "addAgentFolder"
  | "removeAgentFolder"
  | "excludeAgentFolder"
  | "includeAgentFolder"
  | "browseAgentFolders"
  | "restartServerItself"
  | "loadServerTimezone"
  | "setServerTimezone"
  | "loadAgentMemoryLimit"
  | "setAgentMemoryLimit"
  | "loadMemoryReview"
  | "setMemoryReview"
  | "loadSkillLearning"
  | "setSkillLearning"
  | "loadHomeAgentRules"
  | "setHomeAgentRules"
  | "loadThreadAutoArchive"
  | "setThreadAutoArchive"
  | "loadBrowsingMemory"
  | "setBrowsingMemory"
  | "loadBrainContext"
  | "setBrainContext"
  | "loadRoomsListening"
  | "setRoomsListening"
  | "loadServerPersonality"
  | "setServerPersonality"
  | "loadServerRoles"
  | "setServerRoles"
  | "loadServerAuditLog"
  | "loadAgentNotificationLevels"
  | "setAgentNotificationLevel"
  | "setOwnServerNotificationLevel"
  | "githubConnector"
  | "loadGitHubRepositories"
  | "loadOnePasswordConnector"
  | "connectOnePassword"
  | "disconnectOnePassword"
  | "loadBitwardenConnector"
  | "connectBitwarden"
  | "disconnectBitwarden"
  | "loadPasswordManagers"
  | "connectPasswordManager"
  | "cancelPasswordManager"
  | "disconnectPasswordManager"
  | "roomsRequest"
  | "agentComputer"
  | "shiply"
  | "pullRequests"
  | "loadVault"
  | "loadVaultCodes"
  | "saveVaultItem"
  | "deleteVaultItem"
  | "importVaultCsv"
  | "checkAgentExport"
  | "stageAgentImport"
  | "applyAgentImport"
  | "discardAgentImport"
  | "loadInstanceTransferSummary"
  | "downloadInstanceTransfer"
  | "stageInstanceTransfer"
  | "applyInstanceTransfer"
  | "discardInstanceTransfer"
  | "loadBrowserProfiles"
  | "createBrowserProfile"
  | "updateBrowserProfile"
  | "clearBrowserData"
  | "deleteBrowserProfile"
  | "loadAgentBrowserProfile"
  | "updateAgentBrowserProfile"
  | "loadBrowserProxies"
  | "saveBrowserProxy"
  | "deleteBrowserProxy"
  | "setBrowserProfileProxy"
  | "loadMessagingConnections"
  | "connectMessaging"
  | "completeMessagingInstall"
  | "reconnectMessaging"
  | "disconnectMessaging"
  | "setMessagingEnabled"
  | "addMessagingOrchestrator"
  | "loadWhatsAppConnector"
  | "startWhatsAppLink"
  | "loadWhatsAppLinkState"
  | "cancelWhatsAppLink"
  | "disconnectWhatsAppNumber"
  | "reconnectWhatsAppNumber"
  | "setWhatsAppEnabled"
  | "addWhatsAppOrchestrator"
  | "loadWhatsAppGroups"
  | "addWhatsAppSender"
  | "removeWhatsAppSender"
  | "answerWhatsAppRequest"
  | "setWhatsAppOwnNumber"
  | "setWhatsAppWorkingMessage"
  | "setWhatsAppStatusReactions"
  | "loadServerUpdate"
  | "loadServerUpdateProgress"
  | "checkServerUpdate"
  | "startServerUpdate"
  | "cancelServerUpdate"
  | "setServerUpdateSettings"
  | "loadServerProviderUpdates"
  | "setServerProviderUpdates"
  | "loadServerRelease"
  | "checkServerRelease"
  | "loadHostedSites"
  | "deleteHostedSite"
  | "providerAdmin"
  | "brainRequest"
  | "listMcpServers"
  | "saveMcpServer"
  | "removeMcpServer"
  | "setMcpServerEnabled"
  | "testMcpServer"
  | "listMcpSignIns"
  | "signOutMcpServer"
  | "loadMcpAccess"
  | "setMcpAccess"
  | "setAgentSessionSetting"
  | "resetAgentSessionSetting"
  | "listSharedTables"
  | "deleteSharedTable"
  | "loadAgentTemplatePreview"
  | "publishAgentTemplate"
  | "unpublishAgentTemplate"
  | "deleteStoredFile"
  | "installAgentTemplate"
  | "installMarketplaceAgent"
  | "mcpSignInRelay"
  | "loadAgentAvatar"
  | "duplicateAgent"
  | "loadQueue"
  | "editQueue"
  | "changeQueue"
  | "setMessageReaction"
  | "deleteMessage"
  | "downloadAttachment"
  | "downloadMessageFile"
>;

/** A file that the host sends, such as an attachment or a workspace file. */
function decodeHostFile(value: unknown): RemoteFileUpload {
  if (!isDynamicRecord(value) || !isString(value.name) || !isString(value.mimeType) || !isString(value.base64))
    throw new Error("The host returned an invalid file.");
  return { name: value.name, mimeType: value.mimeType, base64: value.base64 };
}

/** A host that serves `agent-hidden-v1` owns the hidden agents of its members. */
function hidesAgentsOnHost(capabilities: readonly string[] | undefined): boolean {
  return capabilities?.includes(AGENT_HIDDEN_CAPABILITY) ?? false;
}

/**
 * An owner or an admin hides on the host. The host refuses a member, so a member hides on this phone
 * only, as on a host without the capability.
 */
export function hostOwnsHide(capabilities: readonly string[] | undefined, role: TeamRole | undefined): boolean {
  return hidesAgentsOnHost(capabilities) && canAdministerServer(role);
}

/** The hidden agents of a host that serves `agent-hidden-v1`, or null for an older host. */
export async function readHostHiddenAgents(
  request: TeamApiRequest,
  capabilities: readonly string[],
): Promise<HiddenAgent[] | null> {
  if (!hidesAgentsOnHost(capabilities)) return null;
  return (await runTeamRequest(listHiddenAgents(request))).agents;
}

/** Hides or restores one agent on the host. The host answers with its whole hidden list. */
export async function writeHostAgentHidden(
  request: TeamApiRequest,
  input: SetAgentHiddenInput,
): Promise<HiddenAgent[]> {
  return (await runTeamRequest(setAgentHidden(request, input))).agents;
}

/** A host that serves `agent-colors-v1` keeps an exact colour beside the hue of each agent. */
export function hostKeepsAgentColors(capabilities: readonly string[] | undefined): boolean {
  return capabilities?.includes(AGENT_COLORS_CAPABILITY) ?? false;
}

/** The agents with a colour on a host that serves `agent-colors-v1`, or null for an older host. */
export async function readHostAgentColors(
  request: TeamApiRequest,
  capabilities: readonly string[],
): Promise<AgentColorsSnapshot["agents"] | null> {
  if (!hostKeepsAgentColors(capabilities)) return null;
  return (await request("POST", AGENT_COLORS_ROUTES.read, decodeAgentColorsSnapshot, {})).agents;
}

/**
 * Sets or removes (`null`) the colour of one agent. The host also sets the nearest hue, and answers
 * with all of its colours.
 */
export async function writeHostAgentColor(
  request: TeamApiRequest,
  agentId: string,
  color: AvatarColor | null,
): Promise<AgentColorsSnapshot["agents"]> {
  return (
    await request("POST", AGENT_COLORS_ROUTES.set, decodeAgentColorsSnapshot, {
      agentId,
      color,
    })
  ).agents;
}

/** The checks of the capabilities that each server advertised. */
export function createHostRequestChecks(
  capabilities: ServerCapabilities,
  options?: { readonly directRooms?: boolean },
): HostRequestChecks {
  const has = (serverId: string, capability: string) => hasCapability(capabilities, serverId, capability);
  return {
    canSearchFiles: (serverId) => has(serverId, CONVERSATION_FILE_SEARCH_CAPABILITY),
    canUsePokebotsIntegrations: (serverId: string) => has(serverId, POKEBOTS_INTEGRATIONS_CAPABILITY),
    servesComputerLiveView: (serverId: string) => has(serverId, COMPUTER_LIVE_VIEW_CAPABILITY),
    canUseShiply: (serverId) => has(serverId, SHIPLY_CAPABILITY),
    canViewPullRequests: (serverId) => has(serverId, PULLS_CAPABILITY),
    canUseRooms: (serverId) =>
      options?.directRooms === true ||
      has(serverId, ROOMS_CAPABILITY) ||
      has(serverId, POKEBOTS_INTEGRATIONS_CAPABILITY),
    canBridgeChannels: (serverId) => has(serverId, CHANNEL_BRIDGE_CAPABILITY),
    canShareRooms: (serverId) => has(serverId, SHARED_ROOMS_CAPABILITY),
    canUseBrain: (serverId) => has(serverId, BRAIN_CAPABILITY) || has(serverId, POKEBOTS_INTEGRATIONS_CAPABILITY),
    canUseTasks: (serverId) => has(serverId, AGENT_TASKS_CAPABILITY),
    // The host grants `agent-tasks-v1` with it, and the phone opens the new thread through those routes.
    canRunQueuedMessageAsTask: (serverId) =>
      has(serverId, AGENT_QUEUE_TASK_CAPABILITY) && has(serverId, AGENT_TASKS_CAPABILITY),
    canEditThreads: (serverId) => has(serverId, AGENT_THREADS_CAPABILITY),
    canPromoteThreads: (serverId) => has(serverId, AGENT_THREAD_PURPOSE_CAPABILITY),
    canReadThreads: (serverId) => has(serverId, AGENT_THREAD_READS_CAPABILITY),
    canAttachThreadFiles: (serverId) => has(serverId, AGENT_THREAD_FILES_CAPABILITY),
    canPinMessages: (serverId) => has(serverId, MESSAGE_PINS_CAPABILITY),
    canAskSideQuestion: (serverId) => has(serverId, SIDE_QUESTION_CAPABILITY),
    canBranchThreads: (serverId) => has(serverId, AGENT_THREAD_BRANCHES_CAPABILITY),
    canSetThreadRuntime: (serverId) => has(serverId, AGENT_THREAD_RUNTIME_CAPABILITY),
    canChooseSessionMachine: (serverId) => has(serverId, AGENT_THREAD_PLACEMENT_CAPABILITY),
    canAutoPlaceSession: (serverId) =>
      has(serverId, AGENT_THREAD_PLACEMENT_CAPABILITY) && has(serverId, AGENT_THREAD_AUTO_CAPABILITY),
    canUseWorkflows: (serverId) => has(serverId, WORKFLOWS_CAPABILITY),
    canUseWorkflowGitHub: (serverId) =>
      has(serverId, WORKFLOWS_CAPABILITY) && has(serverId, WORKFLOWS_GITHUB_CAPABILITY),
    canUseWorkflowChats: (serverId) =>
      has(serverId, WORKFLOWS_CAPABILITY) &&
      has(serverId, WORKFLOWS_CHATS_CAPABILITY) &&
      has(serverId, ROUTINE_RESULTS_CAPABILITY),
    canReadServerStorage: (serverId) => has(serverId, STORAGE_CAPABILITY),
    // The folders lay out the files of the storage scan, so the Library needs both.
    canOrganizeLibrary: (serverId) => has(serverId, STORAGE_CAPABILITY) && has(serverId, LIBRARY_FOLDERS_CAPABILITY),
    canControlComputer: (serverId) => has(serverId, REMOTE_DESKTOP_CAPABILITY),
    canSetAgentNotificationLevel: (serverId) => has(serverId, AGENT_NOTIFICATION_LEVELS_CAPABILITY),
    canStartNewChat: (serverId) => has(serverId, CONTEXT_RESET_CAPABILITY),
    canCompactContext: (serverId) => has(serverId, CONTEXT_COMPACT_CAPABILITY),
    canDeleteChatHistory: (serverId) => has(serverId, CHAT_HISTORY_CAPABILITY),
    canChooseNewAgentModel: (serverId) => has(serverId, TEAM_AGENT_CREATE_MODEL_CAPABILITY),
    canInstallAgentTemplate: (serverId) => has(serverId, AGENT_INSTALL_CAPABILITY),
    canEditQueue: (serverId) => has(serverId, TEAM_QUEUE_EDIT_CAPABILITY),
    canCreateArtifact: (serverId) => has(serverId, ARTIFACT_REQUEST_CAPABILITY),
    canQueueOnly: (serverId) => has(serverId, MESSAGE_QUEUE_ONLY_CAPABILITY),
    canReadModelSteering: (serverId) => has(serverId, MODEL_STEERING_CAPABILITY),
    canRetryMessage: (serverId) => has(serverId, TEAM_MESSAGE_CLIENT_ID_CAPABILITY),
    canDeleteMessages: (serverId) => has(serverId, MESSAGE_DELETE_CAPABILITY),
    canMarkUnreadFrom: (serverId) => has(serverId, CONVERSATION_UNREAD_FROM_CAPABILITY),
    canUseLiveVoice: (serverId, thread) =>
      has(serverId, LIVE_VOICE_CAPABILITY) && (!thread || has(serverId, LIVE_VOICE_THREAD_CAPABILITY)),
    canReserveLiveThread: (serverId) => has(serverId, LIVE_VOICE_DRAFT_CAPABILITY),
    canUseGeminiLive: (serverId, managed) =>
      has(serverId, managed ? MANAGED_LIVE_TASK_CAPABILITY : GEMINI_LIVE_CAPABILITY),
    attachmentSupport: (serverId) => {
      const advertised = capabilities.get(serverId) ?? [];
      return {
        eml: advertised.includes(TEAM_EML_ATTACHMENTS_CAPABILITY),
        media: advertised.includes(TEAM_MEDIA_ATTACHMENTS_CAPABILITY),
        zip: advertised.includes(TEAM_ZIP_ATTACHMENTS_CAPABILITY),
        mp4: advertised.includes(TEAM_MP4_ATTACHMENTS_CAPABILITY),
        svg: advertised.includes(TEAM_SVG_ATTACHMENTS_CAPABILITY),
        anyFile: advertised.includes(TEAM_ANY_FILE_ATTACHMENTS_CAPABILITY),
      };
    },
  };
}

/** Workspace actions that only send host requests and read advertised capabilities. */
export function createHostRequestActions({
  request,
  teamApi,
  queryClient,
  queryScope,
  capabilities,
  administers,
  attachmentDownloads,
  largeAttachmentDownloads,
  directRooms,
}: {
  request: WorkspaceRequest;
  teamApi: (serverId: string, onUploadProgress?: (fraction: number) => void) => TeamApiRequest;
  queryClient: QueryClient;
  /** The API URL, user ID and session scope that start each account query key. */
  queryScope: QueryScope;
  capabilities: ServerCapabilities;
  /** Whether the user is an owner or admin of a server. The host checks the role again. */
  administers: (serverId: string) => boolean;
  attachmentDownloads: { current: Promise<void> };
  /** The lane of the files above the attachment limit, one at a time. */
  largeAttachmentDownloads: { current: Promise<void> };
  directRooms?: (input: RoomsRequest, profile?: IntegrationProfile) => Promise<RoomsResult>;
}): { checks: HostRequestChecks; actions: HostRequestActions } {
  const has = (serverId: string, capability: string) => hasCapability(capabilities, serverId, capability);
  /** The Team API of a server that serves `capability`, for an optional admin route set. */
  function capabilityApi(
    serverId: string,
    capability: string,
    unsupported: MobileTextKey,
    onUploadProgress?: (fraction: number) => void,
  ): TeamApiRequest {
    requireCapability(capabilities, serverId, capability, unsupported);
    return teamApi(serverId, onUploadProgress);
  }
  /** The shared admin requests, sent to one server that serves `skills-admin-v1`. */
  const skillsAdmin = (serverId: string) =>
    capabilityApi(serverId, SKILLS_ADMIN_CAPABILITY, "mobile.agent.skill.manageUnsupported");
  /** The shared tables are an optional admin route set. */
  const sharedTablesAdmin = (serverId: string) =>
    capabilityApi(serverId, SHARED_TABLES_CAPABILITY, "mobile.agent.tables.unsupported");
  /** Publishing is an optional admin route set. */
  const publishAdmin = (serverId: string) =>
    capabilityApi(serverId, AGENT_PUBLISH_CAPABILITY, "mobile.agent.publish.unsupported");
  /** The event admin routes are optional and reject members on the host. */
  const eventsAdmin = (serverId: string) =>
    capabilityApi(serverId, EVENTS_CAPABILITY, "mobile.agent.record.eventsUnsupported");
  /** A host with `routine-recovery-v1` answers the event routine list and save with `missedPolicy`. */
  const recovery = (serverId: string) => has(serverId, ROUTINE_RECOVERY_CAPABILITY);
  const routineResultsAdmin = (serverId: string) =>
    capabilityApi(serverId, ROUTINE_RESULTS_CAPABILITY, "mobile.agent.record.resultDestinationUnsupported");
  const sessionSettingsAdmin = (serverId: string) =>
    capabilityApi(serverId, AGENT_SESSION_SETTINGS_CAPABILITY, "mobile.agent.session.unsupported");
  const foldersAdmin = (serverId: string) =>
    capabilityApi(serverId, AGENT_FOLDERS_CAPABILITY, "mobile.agent.folders.unsupported");
  /** The tasks are an optional route set. Any member who can message the agent can use them. */
  const tasksApi = (serverId: string) =>
    capabilityApi(serverId, AGENT_TASKS_CAPABILITY, "mobile.server.threads.unsupported");
  /** "Run in new thread" on a queued message is an optional route beside the tasks. */
  const queueTaskApi = (serverId: string) =>
    capabilityApi(serverId, AGENT_QUEUE_TASK_CAPABILITY, "mobile.server.threads.unsupported");
  /** Rename and delete of a thread are an optional route set beside the tasks. */
  const threadsApi = (serverId: string) =>
    capabilityApi(serverId, AGENT_THREADS_CAPABILITY, "mobile.chat.threads.unsupported");
  /** What an agent made each thread for is an optional route set beside the tasks. */
  const threadPurposeApi = (serverId: string) =>
    capabilityApi(serverId, AGENT_THREAD_PURPOSE_CAPABILITY, "mobile.chat.threads.unsupported");
  /** Files in a thread are an optional route set beside the tasks. A message without files uses the tasks. */
  const threadMessageApi = (serverId: string, attachmentDraftIds: readonly string[] | undefined) =>
    attachmentDraftIds?.length
      ? capabilityApi(serverId, AGENT_THREAD_FILES_CAPABILITY, "mobile.chat.threads.filesUnsupported")
      : tasksApi(serverId);
  /** The read marks of the threads are an optional route set beside the tasks. */
  const threadReadsApi = (serverId: string) =>
    capabilityApi(serverId, AGENT_THREAD_READS_CAPABILITY, "mobile.chat.threads.unsupported");
  /** The pins of an agent's chats are an optional route set. Any member who can message the agent can use it. */
  const messagePinsApi = (serverId: string) =>
    capabilityApi(serverId, MESSAGE_PINS_CAPABILITY, "mobile.chat.pins.unsupported");
  /** The branches of a chat are an optional route set beside the tasks. */
  const threadBranchesApi = (serverId: string) =>
    capabilityApi(serverId, AGENT_THREAD_BRANCHES_CAPABILITY, "mobile.chat.threads.unsupported");
  /** The model of one thread is an optional route set beside the tasks. */
  const threadRuntimeApi = (serverId: string) =>
    capabilityApi(serverId, AGENT_THREAD_RUNTIME_CAPABILITY, "mobile.chat.threads.unsupported");
  /** The provider account of one thread is an optional admin route set. */
  const threadAccountApi = (serverId: string) =>
    capabilityApi(serverId, AGENT_THREAD_ACCOUNT_CAPABILITY, "mobile.chat.threads.unsupported");
  /** The machine that runs a session is an optional route set beside the tasks. */
  const threadPlacementApi = (serverId: string) =>
    capabilityApi(serverId, AGENT_THREAD_PLACEMENT_CAPABILITY, "mobile.chat.threads.unsupported");
  /** A self-hosted server restarts itself through an optional admin route. */
  const restartAdmin = (serverId: string) =>
    capabilityApi(serverId, HOST_RESTART_CAPABILITY, "mobile.server.settings.restartUnsupported");
  /** The server timezone and the agent memory limit are optional admin route sets. */
  const timezoneAdmin = (serverId: string) =>
    capabilityApi(serverId, HOST_TIMEZONE_CAPABILITY, "mobile.server.settings.timezoneUnsupported");
  const memoryLimitAdmin = (serverId: string) =>
    capabilityApi(serverId, AGENT_MEMORY_LIMIT_CAPABILITY, "mobile.server.settings.memoryLimitUnsupported");
  /** How the agents learn from their chats and browsing are optional admin route sets. */
  const memoryReviewAdmin = (serverId: string) =>
    capabilityApi(serverId, MEMORY_REVIEW_CAPABILITY, "mobile.server.settings.learningUnsupported");
  const skillLearningAdmin = (serverId: string) =>
    capabilityApi(serverId, SKILL_LEARNING_CAPABILITY, "mobile.server.settings.learningUnsupported");
  const homeAgentRulesAdmin = (serverId: string) =>
    capabilityApi(serverId, HOME_AGENT_RULES_CAPABILITY, "error.team.homeAgentRulesUnsupported");
  /** A host with v2 offers every rule file; an older host offers the two v1 files. */
  const homeAgentRulesV2 = (serverId: string) => hasCapability(capabilities, serverId, HOME_AGENT_RULES_V2_CAPABILITY);
  const threadAutoArchiveAdmin = (serverId: string) =>
    capabilityApi(serverId, THREAD_AUTO_ARCHIVE_CAPABILITY, "error.team.threadAutoArchiveUnsupported");
  const browsingMemoryAdmin = (serverId: string) =>
    capabilityApi(serverId, BROWSING_MEMORY_CAPABILITY, "mobile.server.settings.learningUnsupported");
  /** The Second Brain context of a new chat is an optional admin route set. */
  const brainContextAdmin = (serverId: string) =>
    capabilityApi(serverId, BRAIN_CONTEXT_CAPABILITY, "error.team.brainContextUnsupported");
  /** The Rooms listening of each agent is an optional admin route set. */
  const roomsListeningAdmin = (serverId: string) =>
    capabilityApi(serverId, ROOMS_LISTENING_CAPABILITY, "error.team.roomsListeningUnsupported");
  /** Any member reads the personality; the host lets only an owner or admin set it. */
  const personalityApi = (serverId: string) =>
    capabilityApi(serverId, HOST_PERSONALITY_CAPABILITY, "mobile.server.settings.personalityUnsupported");
  /** The roles that set the agents of each member are an optional admin route set. */
  const rolesAdmin = (serverId: string) =>
    capabilityApi(serverId, AGENT_ACCESS_CAPABILITY, "mobile.server.roles.unsupported");
  /** Who gets each MCP server is an optional admin route set. */
  const mcpAccessAdmin = (serverId: string) =>
    capabilityApi(serverId, MCP_ACCESS_CAPABILITY, "mobile.server.mcp.accessUnsupported");
  /** The audit log of the access changes is an optional admin route set. */
  const auditAdmin = (serverId: string) =>
    capabilityApi(serverId, SERVER_AUDIT_CAPABILITY, "mobile.server.audit.unsupported");
  /** Each member reads and sets only their own levels, so the host does not check a role. */
  const notificationLevelsApi = (serverId: string) =>
    capabilityApi(serverId, AGENT_NOTIFICATION_LEVELS_CAPABILITY, "mobile.agent.notificationLevel.unsupported");
  /** The connectors are optional admin route sets. */
  const connectorsAdmin = (serverId: string) =>
    capabilityApi(serverId, CONNECTORS_CAPABILITY, "mobile.server.connectors.unsupported");
  const onePasswordAdmin = (serverId: string) =>
    capabilityApi(serverId, ONEPASSWORD_CONNECTOR_CAPABILITY, "mobile.server.connectors.unsupported");
  const bitwardenAdmin = (serverId: string) =>
    capabilityApi(serverId, BITWARDEN_CONNECTOR_CAPABILITY, "mobile.server.connectors.unsupported");
  const whatsappAdmin = (serverId: string) =>
    capabilityApi(serverId, WHATSAPP_CONNECTOR_CAPABILITY, "mobile.server.connectors.unsupported");
  const passwordManagersAdmin = (serverId: string) =>
    capabilityApi(serverId, PASSWORD_MANAGERS_CAPABILITY, "mobile.server.connectors.unsupported");
  const vaultAdmin = (serverId: string) => capabilityApi(serverId, VAULT_CAPABILITY, "mobile.server.vault.unsupported");
  const vaultVersion = (serverId: string) =>
    has(serverId, VAULT_V4_CAPABILITY)
      ? 4
      : has(serverId, VAULT_V3_CAPABILITY)
        ? 3
        : has(serverId, VAULT_V2_CAPABILITY)
          ? 2
          : 1;
  const vaultImportAdmin = (serverId: string) =>
    capabilityApi(serverId, VAULT_IMPORT_CAPABILITY, "mobile.server.vault.unsupported");
  /** Any member imports agents. The host keeps each export under a token that only its sender uses. */
  const agentImportApi = (serverId: string, onUploadProgress?: (fraction: number) => void) =>
    capabilityApi(serverId, AGENT_IMPORT_CAPABILITY, "mobile.server.import.unsupported", onUploadProgress);
  /** The transfer of the whole server is an optional admin route set. */
  const transferAdmin = (serverId: string, onUploadProgress?: (fraction: number) => void) =>
    capabilityApi(serverId, INSTANCE_TRANSFER_CAPABILITY, "mobile.server.transfer.unsupported", onUploadProgress);
  /** The zone of this phone. The host uses its own when the zone is not valid there. */
  const phoneTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
  const browserProfilesAdmin = (serverId: string) =>
    capabilityApi(serverId, BROWSER_PROFILES_CAPABILITY, "mobile.server.browserProfiles.unsupported");
  const browserProxiesAdmin = (serverId: string) =>
    capabilityApi(serverId, BROWSER_PROXIES_CAPABILITY, "mobile.server.browserProxies.unsupported");
  /** The Pokebots update of the host: the admin route set, or the member set that only checks and starts. */
  const updateApi = (serverId: string, access: ServerUpdateAccess) =>
    capabilityApi(
      serverId,
      access === "admin" ? HOST_UPDATE_CAPABILITY : HOST_MEMBER_UPDATE_CAPABILITY,
      "mobile.server.update.unavailable",
    );
  const updateAdmin = (serverId: string) => updateApi(serverId, "admin");
  const providerUpdatesApi = (serverId: string) =>
    capabilityApi(serverId, HOST_PROVIDER_UPDATE_CAPABILITY, "mobile.server.update.unavailable");
  const releaseApi = (serverId: string) =>
    capabilityApi(serverId, HOST_RELEASE_CAPABILITY, "mobile.server.update.unavailable");
  /** The sites are an optional route set. Every member lists them; the host deletes for an owner or admin only. */
  const sitesApi = (serverId: string) =>
    capabilityApi(serverId, HOSTED_SITES_CAPABILITY, "mobile.server.sites.unsupported");
  /** The MCP servers are an optional admin route set. */
  const mcpAdmin = (serverId: string) =>
    capabilityApi(serverId, MCP_SERVERS_CAPABILITY, "mobile.server.mcp.unsupported");
  function memoryRequest(serverId: string): AgentMemoriesRequest<TeamRequestError> {
    return (method, path, decode, body) =>
      Effect.tryPromise({
        try: () => request(method, path, decode, body, serverId),
        catch: (cause) => new TeamRequestError({ cause }),
      });
  }
  const checks = createHostRequestChecks(capabilities, {
    directRooms: Boolean(directRooms),
  });
  /** The threads of one agent on the released routes, for a host without `agent-tasks-summaries-v1`. */
  const readTaskList = async (
    serverId: string,
    agentId: string,
  ): Promise<{ snapshot: AgentTasksSnapshot; reads?: AgentTaskReadState[] | undefined }> => {
    const bundled = has(serverId, AGENT_TASKS_SUMMARY_CAPABILITY);
    const { snapshot: tasks, reads } = bundled
      ? mergeAgentTasksSummary(
          await request("POST", AGENT_TASKS_SUMMARY_ROUTES.summary, decodeTasksSummary, { agentId }, serverId),
        )
      : { snapshot: await runTeamRequest(listAgentTasks(tasksApi(serverId), agentId)), reads: undefined };
    if (tasks.tasks.length === 0) return { snapshot: tasks, reads };
    // Purpose and pending runtime are separate even on a host with the summary.
    const withPurposes = async (snapshot: AgentTasksSnapshot) =>
      has(serverId, AGENT_THREAD_PURPOSE_CAPABILITY)
        ? runTeamRequest(readAgentThreadPurposes(threadPurposeApi(serverId), snapshot))
        : snapshot;
    const withPending = (snapshot: AgentTasksSnapshot) =>
      has(serverId, AGENT_THREAD_RUNTIME_CAPABILITY) && has(serverId, AGENT_THREAD_PENDING_RUNTIME_CAPABILITY)
        ? runTeamRequest(readPendingThreadRuntimes(threadRuntimeApi(serverId), snapshot))
        : snapshot;
    if (bundled) return { snapshot: await withPending(await withPurposes(tasks)), reads };
    // Only a running thread that an agent started can be a worker of another chat.
    const listed =
      has(serverId, AGENT_WORKERS_CAPABILITY) &&
      tasks.tasks.some((task) => task.activeTurnId && task.origin === "agent")
        ? withAgentWorkers(
            tasks,
            await request("POST", AGENT_WORKERS_ROUTES.list, decodeAgentWorkers, { agentId }, serverId),
          )
        : tasks;
    const parented =
      has(serverId, AGENT_THREAD_LINEAGE_CAPABILITY) && tasks.tasks.some((task) => task.origin === "agent")
        ? withAgentThreadLineage(listed, await runTeamRequest(listAgentThreadLineage(tasksApi(serverId), agentId)))
        : listed;
    const linked = await withPurposes(parented);
    const snapshot = has(serverId, AGENT_THREAD_REQUESTS_CAPABILITY)
      ? withAgentThreadRequests(
          linked,
          await request("POST", AGENT_THREAD_REQUESTS_ROUTES.list, decodeThreadRequests, { agentId }, serverId),
        )
      : linked;
    const branched = has(serverId, AGENT_THREAD_BRANCHES_CAPABILITY)
      ? withAgentThreadBranches(
          snapshot,
          await runTeamRequest(listAgentThreadBranches(threadBranchesApi(serverId), agentId)),
        )
      : snapshot;
    // A thread that picked its own model shows it; one that follows its agent shows none.
    if (!has(serverId, AGENT_THREAD_RUNTIME_CAPABILITY)) return { snapshot: branched };
    const withRuntime = withAgentThreadRuntimes(
      branched,
      await runTeamRequest(listAgentThreadRuntimes(threadRuntimeApi(serverId), agentId)),
    );
    return { snapshot: await withPending(withRuntime) };
  };
  const threadLists = new Map<string, AgentThreadLists>();
  /** The thread lists of one server, which reads the lists of many agents in one request. */
  const threadListsOf = (serverId: string): AgentThreadLists => {
    const known = threadLists.get(serverId);
    if (known) return known;
    const lists = new AgentThreadLists({
      paged: () => has(serverId, AGENT_TASKS_SUMMARIES_CAPABILITY),
      readsWithList: () => has(serverId, AGENT_TASKS_SUMMARY_CAPABILITY),
      page: async (body) => readAgentTasksSummaries(tasksApi(serverId), body),
      list: (agentId) => readTaskList(serverId, agentId),
      accounts: () =>
        has(serverId, AGENT_THREAD_ACCOUNT_CAPABILITY) && administers(serverId) ? threadAccountApi(serverId) : null,
      reads: async (agentId) => runTeamRequest(listAgentThreadReads(threadReadsApi(serverId), agentId)),
    });
    threadLists.set(serverId, lists);
    return lists;
  };
  const actions: HostRequestActions = {
    roomsRequest: (input, serverId, profile) =>
      directRooms
        ? directRooms(input, profile)
        : checks.canUsePokebotsIntegrations(serverId)
          ? capabilityApi(serverId, POKEBOTS_INTEGRATIONS_CAPABILITY, "rooms.unavailable")(
              "POST",
              POKEBOTS_INTEGRATIONS_ROUTES.rooms,
              decodeRoomsResultFromHost,
              integrationRequest(input, profile),
            )
          : capabilityApi(serverId, ROOMS_CAPABILITY, "rooms.unavailable")(
              "POST",
              ROOMS_ROUTE,
              decodeRoomsResultFromHost,
              input,
            ),
    pullRequests: async (input, serverId) =>
      capabilityApi(serverId, PULLS_CAPABILITY, "pulls.unsupported")("POST", PULLS_ROUTE, decodePullResult, input),
    shiply: createShiplyPort((serverId) => capabilityApi(serverId, SHIPLY_CAPABILITY, "mobile.shiply.notSupported")),
    agentComputer: createAgentComputerPort(
      (serverId) => (method, path, decode, body) =>
        capabilityApi(
          serverId,
          path === POKEBOTS_INTEGRATIONS_ROUTES.computerAllowance
            ? POKEBOTS_INTEGRATIONS_CAPABILITY
            : path === COMPUTER_MANAGEMENT_ROUTE
              ? COMPUTER_MANAGEMENT_CAPABILITY
              : path === COMPUTER_LIVE_VIEW_ROUTE
                ? COMPUTER_LIVE_VIEW_CAPABILITY
                : AGENT_COMPUTER_CAPABILITY,
          "mobile.server.cloudComputers.unavailable",
        )(method, path, decode, body),
      checks.canUsePokebotsIntegrations,
      checks.servesComputerLiveView,
    ),
    // Async, so a host without the capability rejects the promise and does not throw at the call.
    restartServerItself: async (serverId) => runTeamRequest(requestHostRestart(restartAdmin(serverId))),
    loadServerTimezone: async (serverId) => runTeamRequest(getHostTimezone(timezoneAdmin(serverId))),
    setServerTimezone: async (timezone, serverId) => runTeamRequest(setHostTimezone(timezoneAdmin(serverId), timezone)),
    loadAgentMemoryLimit: async (serverId) => runTeamRequest(getHostAgentMemoryLimit(memoryLimitAdmin(serverId))),
    setAgentMemoryLimit: async (limit, serverId) =>
      runTeamRequest(setHostAgentMemoryLimit(memoryLimitAdmin(serverId), limit)),
    loadMemoryReview: async (serverId) => runTeamRequest(getHostMemoryReview(memoryReviewAdmin(serverId))),
    setMemoryReview: async (interval, serverId) =>
      runTeamRequest(setHostMemoryReview(memoryReviewAdmin(serverId), interval)),
    loadSkillLearning: async (serverId) => runTeamRequest(getHostSkillLearning(skillLearningAdmin(serverId))),
    setSkillLearning: async (mode, serverId) =>
      runTeamRequest(setHostSkillLearning(skillLearningAdmin(serverId), mode)),
    loadHomeAgentRules: async (serverId) =>
      runTeamRequest(getHostHomeAgentRules(homeAgentRulesAdmin(serverId), homeAgentRulesV2(serverId))),
    setHomeAgentRules: async (preference, serverId) =>
      runTeamRequest(setHostHomeAgentRules(homeAgentRulesAdmin(serverId), preference, homeAgentRulesV2(serverId))),
    loadThreadAutoArchive: async (serverId) =>
      runTeamRequest(getHostThreadAutoArchive(threadAutoArchiveAdmin(serverId))),
    setThreadAutoArchive: async (setting, serverId) =>
      runTeamRequest(setHostThreadAutoArchive(threadAutoArchiveAdmin(serverId), setting)),
    loadBrowsingMemory: async (serverId) => runTeamRequest(getHostBrowsingMemory(browsingMemoryAdmin(serverId))),
    setBrowsingMemory: async (enabled, serverId) =>
      runTeamRequest(setHostBrowsingMemory(browsingMemoryAdmin(serverId), enabled)),
    // Async, so a host without the capability rejects the promise and does not throw at the call.
    loadBrainContext: async (serverId) =>
      brainContextAdmin(serverId)("POST", BRAIN_CONTEXT_ROUTES.settings, decodeBrainContextResponse, {}),
    setBrainContext: async (enabled, serverId) =>
      brainContextAdmin(serverId)("POST", BRAIN_CONTEXT_ROUTES.update, decodeBrainContextResponse, { enabled }),
    loadRoomsListening: async (serverId) =>
      roomsListeningAdmin(serverId)("POST", ROOMS_LISTENING_ROUTES.settings, decodeRoomsListeningResponse, {}),
    setRoomsListening: async (change, serverId) =>
      roomsListeningAdmin(serverId)("POST", ROOMS_LISTENING_ROUTES.update, decodeRoomsListeningResponse, {
        ...change,
      }),
    // A host before host-personality-v1 uses the classic prompt, as the desktop and the web client read it.
    loadServerPersonality: async (serverId) =>
      has(serverId, HOST_PERSONALITY_CAPABILITY)
        ? runTeamRequest(getHostPersonality(personalityApi(serverId)))
        : { responseStyle: LEGACY_RESPONSE_STYLE },
    setServerPersonality: async (personality, serverId) =>
      runTeamRequest(setHostPersonality(personalityApi(serverId), personality)),
    loadServerRoles: async (serverId) => runTeamRequest(getHostAgentAccess(rolesAdmin(serverId))),
    setServerRoles: async (change, serverId) => runTeamRequest(setHostAgentAccess(rolesAdmin(serverId), change)),
    loadServerAuditLog: async (serverId) => runTeamRequest(getHostAuditLog(auditAdmin(serverId))),
    loadAgentNotificationLevels: async (serverId) =>
      runTeamRequest(listAgentNotificationLevels(notificationLevelsApi(serverId))),
    setAgentNotificationLevel: async (input, serverId) =>
      runTeamRequest(setAgentNotificationLevel(notificationLevelsApi(serverId), input)),
    setOwnServerNotificationLevel: async (level, serverId) =>
      runTeamRequest(setOwnServerNotificationLevel(notificationLevelsApi(serverId), level)),
    githubConnector: async (route, serverId) =>
      runTeamRequest(githubConnectorRequest(connectorsAdmin(serverId), route)),
    loadGitHubRepositories: async (serverId) => runTeamRequest(githubConnectorRepositories(connectorsAdmin(serverId))),
    loadOnePasswordConnector: async (serverId) =>
      runTeamRequest(onePasswordConnectorRequest(onePasswordAdmin(serverId), "status")),
    connectOnePassword: async (token, serverId) =>
      runTeamRequest(onePasswordConnectorRequest(onePasswordAdmin(serverId), "connect", { token })),
    disconnectOnePassword: async (serverId) =>
      runTeamRequest(onePasswordConnectorRequest(onePasswordAdmin(serverId), "disconnect")),
    loadBitwardenConnector: async (serverId) =>
      runTeamRequest(bitwardenConnectorRequest(bitwardenAdmin(serverId), "status")),
    connectBitwarden: async (input, serverId) =>
      runTeamRequest(bitwardenConnectorRequest(bitwardenAdmin(serverId), "connect", input)),
    disconnectBitwarden: async (serverId) =>
      runTeamRequest(bitwardenConnectorRequest(bitwardenAdmin(serverId), "disconnect")),
    loadPasswordManagers: async (serverId) => runTeamRequest(listPasswordManagers(passwordManagersAdmin(serverId))),
    connectPasswordManager: async (input, serverId) =>
      runTeamRequest(connectPasswordManager(passwordManagersAdmin(serverId), input)),
    cancelPasswordManager: async (manager, serverId) =>
      runTeamRequest(passwordManagerRequest(passwordManagersAdmin(serverId), "cancel", manager)),
    disconnectPasswordManager: async (manager, serverId) =>
      runTeamRequest(passwordManagerRequest(passwordManagersAdmin(serverId), "disconnect", manager)),
    loadVault: async (serverId) => runTeamRequest(listHostVault(vaultAdmin(serverId), vaultVersion(serverId))),
    // A host without `vault-v3` keeps no two-step keys, so it has no codes.
    loadVaultCodes: async (serverId) =>
      has(serverId, VAULT_V3_CAPABILITY) ? runTeamRequest(listHostVaultCodes(vaultAdmin(serverId))) : { codes: [] },
    saveVaultItem: async (input, serverId) =>
      runTeamRequest(saveHostVaultItem(vaultAdmin(serverId), input, vaultVersion(serverId))),
    deleteVaultItem: async (id, serverId) =>
      runTeamRequest(deleteHostVaultItem(vaultAdmin(serverId), id, vaultVersion(serverId))),
    importVaultCsv: async (csv, serverId) => runTeamRequest(importHostVaultCsv(vaultImportAdmin(serverId), csv)),
    checkAgentExport: (size, serverId) => {
      if (!has(serverId, AGENT_IMPORT_V2_CAPABILITY) && size > AGENT_IMPORT_UPLOAD_BYTES)
        throw new Error(sourceText("error.import.remoteZipTooLargeOldHost"));
    },
    stageAgentImport: async (file, serverId, onProgress) => {
      if (has(serverId, AGENT_IMPORT_V2_CAPABILITY)) {
        // The progress of each part's upload, as a fraction of the whole export.
        let part = { offset: 0, length: 0 };
        const request = agentImportApi(serverId, (fraction) =>
          onProgress?.((part.offset + fraction * part.length) / file.size),
        );
        const readPart = (offset: number, length: number) => {
          part = { offset, length };
          return file.readPart(offset, length);
        };
        return runTeamRequest(stageAgentImportInParts(request, { name: file.name, size: file.size, readPart }));
      }
      const upload = { name: file.name, mimeType: "application/zip", base64: await file.readAll() };
      return runTeamRequest(stageAgentImport(agentImportApi(serverId, onProgress), upload));
    },
    applyAgentImport: async (input, serverId) =>
      runTeamRequest(applyAgentImport(agentImportApi(serverId), input, phoneTimezone())),
    discardAgentImport: async (token, serverId) => runTeamRequest(discardAgentImport(agentImportApi(serverId), token)),
    loadInstanceTransferSummary: async (serverId) =>
      runTeamRequest(loadInstanceTransferSummary(transferAdmin(serverId))),
    downloadInstanceTransfer: async (input, serverId) =>
      runTeamRequest(downloadInstanceTransfer(transferAdmin(serverId), input)),
    stageInstanceTransfer: async (upload, serverId, onProgress) =>
      runTeamRequest(stageInstanceTransfer(transferAdmin(serverId, onProgress), upload)),
    applyInstanceTransfer: async (input, serverId) =>
      runTeamRequest(applyInstanceTransfer(transferAdmin(serverId), input, phoneTimezone())),
    discardInstanceTransfer: async (token, serverId) =>
      runTeamRequest(discardInstanceTransfer(transferAdmin(serverId), token)),
    loadBrowserProfiles: async (serverId) => runTeamRequest(listHostBrowserProfiles(browserProfilesAdmin(serverId))),
    createBrowserProfile: async (name, serverId) =>
      runTeamRequest(createHostBrowserProfile(browserProfilesAdmin(serverId), name)),
    updateBrowserProfile: async (input, serverId) =>
      runTeamRequest(updateHostBrowserProfile(browserProfilesAdmin(serverId), input)),
    clearBrowserData: async (input, serverId) =>
      runTeamRequest(clearHostBrowserData(browserProfilesAdmin(serverId), input)),
    deleteBrowserProfile: async (profileId, serverId) =>
      runTeamRequest(deleteHostBrowserProfile(browserProfilesAdmin(serverId), profileId)),
    loadAgentBrowserProfile: async (agentId, serverId) =>
      runTeamRequest(getHostAgentBrowserProfile(browserProfilesAdmin(serverId), agentId)),
    updateAgentBrowserProfile: async (input, serverId) =>
      runTeamRequest(updateHostAgentBrowserProfile(browserProfilesAdmin(serverId), input)),
    loadBrowserProxies: async (serverId) => runTeamRequest(listHostBrowserProxies(browserProxiesAdmin(serverId))),
    saveBrowserProxy: async (input, serverId) =>
      runTeamRequest(saveHostBrowserProxy(browserProxiesAdmin(serverId), input)),
    deleteBrowserProxy: async (input, serverId) =>
      runTeamRequest(deleteHostBrowserProxy(browserProxiesAdmin(serverId), input)),
    setBrowserProfileProxy: async (input, serverId) =>
      runTeamRequest(setHostBrowserProfileProxy(browserProxiesAdmin(serverId), input)),
    loadMessagingConnections: async (platform, serverId) =>
      runTeamRequest(messagingConnectorOverview(connectorsAdmin(serverId), { platform })),
    connectMessaging: async (input, serverId) =>
      runTeamRequest(messagingConnectorConnect(connectorsAdmin(serverId), input)),
    completeMessagingInstall: async (input, serverId) =>
      runTeamRequest(messagingConnectorComplete(connectorsAdmin(serverId), input)),
    reconnectMessaging: async (input, serverId) =>
      runTeamRequest(messagingConnectorReconnect(connectorsAdmin(serverId), input)),
    disconnectMessaging: async (input, serverId) =>
      runTeamRequest(messagingConnectorDisconnect(connectorsAdmin(serverId), input)),
    setMessagingEnabled: async (input, serverId) =>
      runTeamRequest(messagingConnectorSetEnabled(connectorsAdmin(serverId), input)),
    addMessagingOrchestrator: async (input, serverId) =>
      runTeamRequest(messagingConnectorAddOrchestrator(connectorsAdmin(serverId), input)),
    // `whatsapp-connector-v1` is frozen without the "Working on it…" setting: a second request reads
    // it. The numbers of an older host carry no setting, and the page then shows no switch.
    loadWhatsAppConnector: async (serverId) => {
      const api = whatsappAdmin(serverId);
      return runTeamRequest(
        Effect.all(
          [
            whatsappConnectorOverview(api),
            has(serverId, WHATSAPP_WORKING_MESSAGE_CAPABILITY)
              ? whatsappConnectorWorkingMessages(api)
              : Effect.succeed(null),
            has(serverId, WHATSAPP_STATUS_REACTIONS_CAPABILITY)
              ? whatsappConnectorStatusReactions(api)
              : Effect.succeed(null),
          ],
          { concurrency: "unbounded" },
        ).pipe(
          Effect.map(([overview, workingMessages, statusReactions]) =>
            withWhatsAppStatusReactions(withWhatsAppWorkingMessages(overview, workingMessages), statusReactions),
          ),
        ),
      );
    },
    startWhatsAppLink: async (input, serverId) =>
      runTeamRequest(whatsappConnectorStartLink(whatsappAdmin(serverId), input)),
    loadWhatsAppLinkState: async (serverId) => runTeamRequest(whatsappConnectorLinkState(whatsappAdmin(serverId))),
    cancelWhatsAppLink: async (serverId) => runTeamRequest(whatsappConnectorCancelLink(whatsappAdmin(serverId))),
    disconnectWhatsAppNumber: async (input, serverId) =>
      runTeamRequest(whatsappConnectorDisconnect(whatsappAdmin(serverId), input)),
    reconnectWhatsAppNumber: async (input, serverId) =>
      runTeamRequest(whatsappConnectorReconnect(whatsappAdmin(serverId), input)),
    setWhatsAppEnabled: async (input, serverId) =>
      runTeamRequest(whatsappConnectorSetEnabled(whatsappAdmin(serverId), input)),
    addWhatsAppOrchestrator: async (serverId) =>
      runTeamRequest(whatsappConnectorAddOrchestrator(whatsappAdmin(serverId))),
    loadWhatsAppGroups: async (input, serverId) =>
      runTeamRequest(whatsappConnectorGroups(whatsappAdmin(serverId), input)),
    addWhatsAppSender: async (input, serverId) =>
      runTeamRequest(whatsappConnectorAddSender(whatsappAdmin(serverId), input)),
    removeWhatsAppSender: async (input, serverId) =>
      runTeamRequest(whatsappConnectorRemoveSender(whatsappAdmin(serverId), input)),
    answerWhatsAppRequest: async (input, serverId) =>
      runTeamRequest(whatsappConnectorAnswerRequest(whatsappAdmin(serverId), input)),
    setWhatsAppOwnNumber: async (input, serverId) =>
      runTeamRequest(whatsappConnectorSetOwnNumber(whatsappAdmin(serverId), input)),
    setWhatsAppWorkingMessage: async (input, serverId) =>
      runTeamRequest(
        whatsappConnectorSetWorkingMessage(
          capabilityApi(serverId, WHATSAPP_WORKING_MESSAGE_CAPABILITY, "mobile.server.connectors.unsupported"),
          input,
        ),
      ),
    setWhatsAppStatusReactions: async (input, serverId) =>
      runTeamRequest(
        whatsappConnectorSetStatusReactions(
          capabilityApi(serverId, WHATSAPP_STATUS_REACTIONS_CAPABILITY, "mobile.server.connectors.unsupported"),
          input,
        ),
      ),
    loadServerUpdate: async (serverId, access) =>
      runTeamRequest(getHostUpdateStatus(updateApi(serverId, access), access === "member")),
    loadServerUpdateProgress: async (serverId) =>
      has(serverId, HOST_UPDATE_PROGRESS_CAPABILITY) ? runTeamRequest(getHostUpdateProgress(teamApi(serverId))) : null,
    checkServerUpdate: async (serverId, access) =>
      runTeamRequest(checkHostForUpdate(updateApi(serverId, access), access === "member")),
    startServerUpdate: async (serverId, access, restart) =>
      runTeamRequest(
        startHostUpdate(
          updateApi(serverId, access),
          restart,
          access === "member",
          (capabilities.get(serverId) ?? []).includes(HOST_UPDATE_TIMED_CAPABILITY),
        ),
      ),
    cancelServerUpdate: async (serverId) => runTeamRequest(cancelHostUpdate(updateAdmin(serverId))),
    setServerUpdateSettings: async (settings, serverId) =>
      runTeamRequest(setHostUpdateSettings(updateAdmin(serverId), settings)),
    loadServerProviderUpdates: async (serverId) => runTeamRequest(getHostProviderUpdates(providerUpdatesApi(serverId))),
    setServerProviderUpdates: async (autoUpdateProviders, serverId) =>
      runTeamRequest(setHostProviderUpdates(providerUpdatesApi(serverId), autoUpdateProviders)),
    loadServerRelease: async (serverId) => runTeamRequest(getHostReleaseStatus(releaseApi(serverId))),
    checkServerRelease: async (serverId) => runTeamRequest(checkHostRelease(releaseApi(serverId))),
    loadHostedSites: async (serverId) => runTeamRequest(listHostedSites(sitesApi(serverId))),
    deleteHostedSite: async (siteId, serverId) => runTeamRequest(deleteHostedSite(sitesApi(serverId), siteId)),
    providerAdmin: (serverId) =>
      createProviderAdmin(
        capabilityApi(serverId, PROVIDERS_ADMIN_CAPABILITY, "mobile.server.providers.unsupported"),
        capabilities.get(serverId) ?? [],
      ),
    brainRequest: (input, serverId, profile) =>
      input.mcpServerId === POKEBOTS_BRAIN_ID
        ? capabilityApi(serverId, POKEBOTS_INTEGRATIONS_CAPABILITY, "error.brain.request")(
            "POST",
            POKEBOTS_INTEGRATIONS_ROUTES.brain,
            decodeBrainResponse,
            integrationRequest(input, profile),
          )
        : capabilityApi(serverId, BRAIN_CAPABILITY, "error.brain.request")(
            "POST",
            BRAIN_ROUTE,
            decodeBrainResponse,
            input,
          ),
    listMcpServers: async (serverId) => runTeamRequest(listMcpServers(mcpAdmin(serverId))),
    saveMcpServer: async (config, serverId) => runTeamRequest(saveMcpServer(mcpAdmin(serverId), { config })),
    removeMcpServer: async (mcpServerId, serverId) =>
      runTeamRequest(removeMcpServer(mcpAdmin(serverId), { mcpServerId })),
    setMcpServerEnabled: async (mcpServerId, enabled, serverId) =>
      runTeamRequest(setMcpServerEnabled(mcpAdmin(serverId), { mcpServerId, enabled })),
    testMcpServer: async (config, serverId) => runTeamRequest(testMcpServer(mcpAdmin(serverId), { config })),
    // An older host keeps no sign-ins that a client can read.
    listMcpSignIns: async (serverId) =>
      has(serverId, MCP_SIGN_IN_CAPABILITY) ? runTeamRequest(listMcpSignIns(teamApi(serverId))) : [],
    signOutMcpServer: async (mcpServerId, serverId) =>
      runTeamRequest(
        signOutMcpServer(capabilityApi(serverId, MCP_SIGN_IN_CAPABILITY, "mobile.server.mcp.unsupported"), {
          mcpServerId,
        }),
      ),
    loadMcpAccess: async (serverId) => runTeamRequest(getHostMcpAccess(mcpAccessAdmin(serverId))),
    setMcpAccess: async (input, serverId) => runTeamRequest(setHostMcpAccess(mcpAccessAdmin(serverId), input)),
    loadAgentSessionSettings: async (agentId, serverId) =>
      has(serverId, AGENT_SESSION_SETTINGS_CAPABILITY)
        ? runTeamRequest(readAgentSessionSettings(sessionSettingsAdmin(serverId), agentId))
        : null,
    loadAgentFolders: async (agentId, serverId) => runTeamRequest(readAgentFolders(foldersAdmin(serverId), agentId)),
    addAgentFolder: async (input, serverId) => runTeamRequest(addAgentFolder(foldersAdmin(serverId), input)),
    removeAgentFolder: async (input, serverId) => runTeamRequest(removeAgentFolder(foldersAdmin(serverId), input)),
    excludeAgentFolder: async (input, serverId) => runTeamRequest(excludeAgentFolder(foldersAdmin(serverId), input)),
    includeAgentFolder: async (input, serverId) => runTeamRequest(includeAgentFolder(foldersAdmin(serverId), input)),
    browseAgentFolders: async (agentId, path, serverId) =>
      runTeamRequest(browseAgentFolders(foldersAdmin(serverId), { agentId, path })),
    setAgentSessionSetting: async (input, serverId) =>
      runTeamRequest(setAgentSessionSetting(sessionSettingsAdmin(serverId), input)),
    resetAgentSessionSetting: async (input, serverId) =>
      runTeamRequest(resetAgentSessionSetting(sessionSettingsAdmin(serverId), input)),
    listEventRoutines: (owner, serverId) =>
      runTeamRequest(listEventRoutines(eventsAdmin(serverId), { owner }, recovery(serverId))),
    saveEventRoutine: (input, serverId) =>
      runTeamRequest(saveEventRoutine(eventsAdmin(serverId), input, recovery(serverId))),
    loadRoutineResultOptions: (serverId) => runTeamRequest(listRoutineResultOptions(routineResultsAdmin(serverId))),
    loadRoutineResultDestination: (input, serverId) =>
      runTeamRequest(getRoutineResultDestination(routineResultsAdmin(serverId), input)),
    setRoutineResultDestination: (input, serverId) =>
      runTeamRequest(setRoutineResultDestination(routineResultsAdmin(serverId), input)),
    deleteEventRoutine: (input, serverId) => runTeamRequest(deleteEventRoutine(eventsAdmin(serverId), input)),
    testEventRoutine: (input, serverId) => runTeamRequest(testEventRoutine(eventsAdmin(serverId), input)),
    rotateEventRoutineSecret: (input, serverId) =>
      runTeamRequest(rotateEventRoutineSecret(eventsAdmin(serverId), input)),
    giveEventRoutineSecretToAgent: (input, serverId) =>
      runTeamRequest(giveEventRoutineSecretToAgent(eventsAdmin(serverId), input)),
    listEventActivity: (input, serverId) => runTeamRequest(listEventActivity(eventsAdmin(serverId), input)),
    saveAgentMemory: async (agentId, text, serverId, memoryId) => {
      await saveAgentRecord(queryClient, queryKeys.agentRecord(queryScope, serverId, agentId, "memories"), () =>
        request(
          memoryId ? "PATCH" : "POST",
          memoryId ? TEAM_API_ROUTES.agent.memory(agentId, memoryId) : TEAM_API_ROUTES.agent.memories(agentId),
          (value) => {
            if (!isAgentMemory(value) || value.agentId !== agentId || (memoryId !== undefined && value.id !== memoryId))
              throw new Error("The host returned an invalid saved record.");
            return value;
          },
          { text },
          serverId,
        ),
      );
    },
    deleteAgentMemory: async (agentId, memoryId, serverId) => {
      await request("DELETE", TEAM_API_ROUTES.agent.memory(agentId, memoryId), ignoreResponse, undefined, serverId);
    },
    createAgentRoutine: async (input, serverId) => {
      await saveAgentRecord(queryClient, queryKeys.agentRecord(queryScope, serverId, input.agentId, "routines"), () =>
        request(
          "POST",
          TEAM_API_ROUTES.agent.routines(input.agentId),
          (value) => {
            if (!isRoutine(value) || value.agentId !== input.agentId)
              throw new Error("The host returned an invalid saved record.");
            return value;
          },
          {
            name: input.name,
            instruction: input.instruction,
            active: input.active,
            timezone: input.timezone,
            schedule: input.schedule,
          },
          serverId,
        ),
      );
    },
    updateAgentRoutine: async (input, serverId) => {
      await saveAgentRecord(queryClient, queryKeys.agentRecord(queryScope, serverId, input.agentId, "routines"), () =>
        request(
          "PATCH",
          TEAM_API_ROUTES.agent.routine(input.agentId, input.routineId),
          (value) => {
            if (!isRoutine(value) || value.agentId !== input.agentId || value.id !== input.routineId)
              throw new Error("The host returned an invalid saved record.");
            return value;
          },
          {
            ...(input.name === undefined ? {} : { name: input.name }),
            ...(input.instruction === undefined ? {} : { instruction: input.instruction }),
            ...(input.active === undefined ? {} : { active: input.active }),
            ...(input.schedule === undefined ? {} : { schedule: input.schedule }),
          },
          serverId,
        ),
      );
    },
    deleteAgentRoutine: async (agentId, routineId, serverId) => {
      await request("DELETE", TEAM_API_ROUTES.agent.routine(agentId, routineId), ignoreResponse, undefined, serverId);
    },
    testAgentRoutine: async (agentId, routineId, serverId) => {
      await request("POST", TEAM_API_ROUTES.agent.routineTest(agentId, routineId), ignoreResponse, undefined, serverId);
    },
    loadAgentModels: async (serverId) => {
      const models = request(
        "GET",
        TEAM_API_ROUTES.agents.models,
        (value) => {
          if (!Array.isArray(value) || !value.every(isClientAgentModelOption))
            throw new Error("The host returned invalid models.");
          // A model of a provider that this build does not know cannot be chosen here.
          return value.flatMap((option) => {
            const provider = option.provider;
            return isKnownAgentProvider(provider) ? [{ ...option, provider }] : [];
          });
        },
        undefined,
        serverId,
      );
      // The released model list drops the fast tiers, so a host with `agent-speed-v1` (or the older
      // `agent-fast-mode-v1`) gives them on its own route, as for desktop. Only `agent-speed-v1` lists
      // Ultrafast tiers and Claude models. The tiers are optional: when that route fails, the models
      // show with no Speed choice.
      const fastRoute = has(serverId, AGENT_SPEED_CAPABILITY)
        ? AGENT_SPEED_ROUTES.models
        : has(serverId, AGENT_FAST_MODE_CAPABILITY)
          ? AGENT_FAST_MODE_ROUTES.models
          : null;
      // `model-steering-v1` marks the models of a custom agent that steers, as for desktop. It is
      // optional: when the route fails, a custom agent shows Send now.
      // `model-visibility-v1` says which models the picker folds under Older models, as for desktop.
      // It is optional too: when the route fails, every model shows in the main list.
      const [options, fast, steering, listings] = await Promise.all([
        models,
        fastRoute ? request("POST", fastRoute, decodeAgentFastModels, {}, serverId).catch(() => []) : [],
        has(serverId, MODEL_STEERING_CAPABILITY)
          ? request("POST", MODEL_STEERING_ROUTES.list, decodeAgentSteeringModels, {}, serverId).catch(() => [])
          : [],
        has(serverId, MODEL_VISIBILITY_CAPABILITY)
          ? request("POST", MODEL_VISIBILITY_ROUTES.listing, decodeAgentModelListings, {}, serverId).catch(() => [])
          : [],
      ]);
      return withWorkspaceOnlyLimit(
        withSteeringModels(withModelListings(withFastServiceTiers(options, fast), listings), steering),
        has(serverId, WORKSPACE_ONLY_PROCESS_LIMIT_CAPABILITY),
      );
    },
    loadAgentMemorySelection: (agentId, serverId) =>
      runTeamRequest(
        readAgentMemorySelection(memoryRequest(serverId), agentId, has(serverId, AGENT_MEMORIES_CAPABILITY)),
      ),
    setAgentMemoryInclusion: async (input, serverId) => {
      const key = queryKeys.agentRecord(queryScope, serverId, input.agentId, "memory-selection");
      try {
        const state = await runTeamRequest(setAgentMemoryInclusion(memoryRequest(serverId), input));
        queryClient.setQueryData(key, state);
        return state;
      } catch (cause) {
        // A concurrent update can reject this revision. Refresh it before the next attempt.
        void queryClient.invalidateQueries({ queryKey: key });
        throw cause;
      }
    },
    loadAgentMemories: (agentId, serverId) =>
      runTeamRequest(readAgentMemories(memoryRequest(serverId), agentId, has(serverId, AGENT_MEMORIES_CAPABILITY))),
    loadAgentRoutines: (agentId, serverId) =>
      request(
        "GET",
        TEAM_API_ROUTES.agent.routines(agentId),
        (value) => {
          if (!Array.isArray(value) || !value.every(isRoutine) || value.some((routine) => routine.agentId !== agentId))
            throw new Error("The host returned invalid routines.");
          return value;
        },
        undefined,
        serverId,
      ),
    loadRoutineCalendar: (input, serverId, owners) =>
      runTeamRequest(
        buildRoutineCalendar(
          { from: new Date(input.from), to: new Date(input.to) },
          new Date(),
          routineCalendarSource(
            teamApi(serverId),
            capabilities.get(serverId)?.includes(CHANNEL_CHATS_CAPABILITY) ?? false,
            capabilities.get(serverId)?.includes(ROUTINES_ONCE_CAPABILITY) ?? false,
            owners,
          ),
        ),
      ),
    loadHostAnalytics: (input, serverId) =>
      runTeamRequest(readHostAnalytics(teamApi(serverId), capabilities.get(serverId) ?? [], input)),
    searchMessages: (query, serverId, cursor) =>
      request(
        "GET",
        // A query parameter never reaches the JSON adapters, so every released host reads it as sent.
        `${TEAM_API_ROUTES.messages.search}?${new URLSearchParams({ q: query, limit: "50", ...(cursor ? { cursor } : {}) })}`,
        decodeConversationSearchPage,
        undefined,
        serverId,
      ),
    searchFiles: (query, serverId, cursor) => {
      const body: ConversationFileSearchRequest = { query, cursor: cursor || null, limit: 50 };
      return request(
        "POST",
        CONVERSATION_FILE_SEARCH_ROUTES.search,
        decodeConversationFileSearchResponse,
        body,
        serverId,
      );
    },
    // Async, so a host without the capability rejects the promise and does not throw at the call.
    // A host with `agent-thread-branches-v1` also gives the branch links, read after the tasks so that
    // each listed branch has its link, as on desktop.
    loadQueueWaits: async (serverId) => {
      if (has(serverId, AGENT_QUEUE_WAITS_CAPABILITY)) {
        const read = await request(
          "GET",
          AGENT_QUEUE_WAITS_ROUTES.read,
          decodeAgentQueueWaitsResponse,
          undefined,
          serverId,
        );
        return { waits: localQueueWaits(read), live: true };
      }
      // An older host: its queues show what waits, with no reason.
      if (!has(serverId, AGENT_ACTIVE_QUEUES_CAPABILITY)) return { waits: [], live: false };
      const { queues } = await request("POST", AGENT_ACTIVE_QUEUES_ROUTES.list, decodeAgentActiveQueues, {}, serverId);
      return { waits: queueWaitsFromQueues(queues), live: false };
    },
    loadSteerWaits: async (serverId) => {
      if (!has(serverId, AGENT_STEER_WAITS_CAPABILITY)) return [];
      return localSteerWaits(
        await request("GET", AGENT_STEER_WAITS_ROUTES.read, decodeAgentSteerWaitsResponse, undefined, serverId),
      );
    },
    sendSteerNow: async ({ agentId, deliveryId, turnId }, serverId) => {
      await request(
        "POST",
        AGENT_STEER_WAITS_ROUTES.sendNow,
        () => undefined,
        { agentId, deliveryId, expectedTurnId: turnId },
        serverId,
      );
    },
    loadAgentTasks: (agentId, serverId) =>
      refreshTaskList(queryClient, queryScope, serverId, agentId, async () => {
        tasksApi(serverId);
        const snapshot = await threadListsOf(serverId).listTasks(agentId);
        return has(serverId, AGENT_THREAD_PURPOSE_CAPABILITY)
          ? withKnownPurposes(
              snapshot,
              queryClient.getQueryData<AgentTasksSnapshot>(queryKeys.agentTasks(queryScope, serverId, agentId)),
            )
          : snapshot;
      }),
    loadAgentTaskConversation: (input, serverId) =>
      readTaskPage(queryClient, queryScope, serverId, input.agentId, input.taskId, () =>
        runTeamRequest(readAgentTask(tasksApi(serverId), input)),
      ),
    startAgentTask: async (input, serverId) => {
      const task = await runTeamRequest(
        // Null is a chosen home, which only the placement route says.
        input.runOn !== undefined && input.runtime?.providerAccountId === undefined
          ? startAgentTask(threadPlacementApi(serverId), input)
          : input.runtime
            ? startAgentTask(
                input.runtime.providerAccountId ? threadAccountApi(serverId) : threadRuntimeApi(serverId),
                input,
              )
            : startAgentTask(threadMessageApi(serverId, input.attachmentDraftIds), input),
      );
      if (input.runOn === AUTO_MACHINE_ID)
        void queryClient.invalidateQueries({
          queryKey: queryKeys.sessionPlacements(queryScope, serverId, input.agentId),
        });
      return task;
    },
    updateAgentTaskRuntime: async (input, serverId) =>
      runTeamRequest(
        updateAgentThreadRuntime(
          input.providerAccountId === undefined ? threadRuntimeApi(serverId) : threadAccountApi(serverId),
          input,
          has(serverId, AGENT_THREAD_PENDING_RUNTIME_CAPABILITY),
        ),
      ),
    // A host with `session-runner-v2` answers `machines-v2` with metadata; without it the v1
    // shape answers, unchanged.
    loadSessionMachines: async (agentId, serverId) =>
      runTeamRequest(
        has(serverId, SESSION_RUNNER_V2_CAPABILITY)
          ? listSessionMachinesV2(threadPlacementApi(serverId), agentId)
          : listSessionMachines(threadPlacementApi(serverId), agentId),
      ),
    loadSessionPlacements: async (agentId, serverId) =>
      runTeamRequest(
        listSessionPlacements(threadPlacementApi(serverId), agentId, has(serverId, AGENT_THREAD_AUTO_CAPABILITY)),
      ),
    updateSessionPlacement: async (input, serverId) => {
      const outcome = await runTeamRequest(updateSessionPlacement(threadPlacementApi(serverId), input));
      await queryClient.invalidateQueries({
        queryKey: queryKeys.sessionPlacements(queryScope, serverId, input.agentId),
      });
      return outcome;
    },
    runQueuedMessageAsTask: async (input, serverId) =>
      runTeamRequest(runQueuedMessageAsAgentTask(queueTaskApi(serverId), input)),
    sendAgentTaskMessage: async ({ queueOnly, ...input }, serverId) =>
      runTeamRequest(
        sendAgentTaskMessage(
          threadMessageApi(serverId, input.attachmentDraftIds),
          // A host without `message-queue-only-v1` follows the agent's busy-message mode, as on desktop.
          queueOnly && has(serverId, MESSAGE_QUEUE_ONLY_CAPABILITY) ? { ...input, queueOnly: true } : input,
        ),
      ),
    controlAgentTask: async (action, input, serverId) =>
      runTeamRequest(agentTaskControl(tasksApi(serverId), action, input)),
    renameAgentThread: async (input, serverId) => runTeamRequest(renameAgentThread(threadsApi(serverId), input)),
    deleteAgentThread: async (input, serverId) =>
      threadListsOf(serverId).change(input.agentId, () =>
        runTeamRequest(deleteAgentThread(threadsApi(serverId), input)),
      ),
    promoteAgentThread: async (input, serverId) =>
      runTeamRequest(promoteAgentThread(threadPurposeApi(serverId), input)),
    branchAgentThread: async (input, serverId) => runTeamRequest(branchAgentThread(threadBranchesApi(serverId), input)),
    loadAgentThreadReads: async (agentId, serverId) => {
      threadReadsApi(serverId);
      return [...(await threadListsOf(serverId).listTaskReads(agentId))];
    },
    markAgentThreadRead: async (input, serverId) =>
      threadListsOf(serverId).change(input.agentId, () =>
        runTeamRequest(markAgentThreadRead(threadReadsApi(serverId), input)),
      ),
    loadMessagePins: async (agentId, serverId) => runTeamRequest(listMessagePins(messagePinsApi(serverId), agentId)),
    setMessagePinned: async (input, serverId) => runTeamRequest(setMessagePinned(messagePinsApi(serverId), input)),
    // Any member who can see the agent can ask, so the request is not limited to an admin.
    askSideQuestion: async (input, serverId) =>
      capabilityApi(serverId, SIDE_QUESTION_CAPABILITY, "mobile.chat.sideQuestion.unsupported")(
        "POST",
        SIDE_QUESTION_ROUTES.ask,
        decodeSideQuestionResponse,
        {
          agentId: input.agentId,
          question: input.question,
          earlier: input.earlier.map(({ question, answer }) => ({ question, answer })),
        },
      ),
    respondToTaskPrompt: async (input, serverId) => {
      await request(
        "POST",
        TEAM_API_ROUTES.respond.prompt,
        ignoreResponse,
        { requestId: input.requestId, answers: input.answers },
        serverId,
      );
    },
    // A host too old to know the route answers 404, so ask its advertised capabilities first.
    loadAgentSkills: async (agentId, serverId, manage = false) => {
      if (manage) return runTeamRequest(listAgentSkills(skillsAdmin(serverId), agentId));
      return has(serverId, TEAM_SEMANTIC_TAGS_CAPABILITY)
        ? request("GET", TEAM_API_ROUTES.agent.skills(agentId), decodeInstalledSkills, undefined, serverId)
        : null;
    },
    installAgentSkill: async (input, serverId) => runTeamRequest(installAgentSkill(skillsAdmin(serverId), input)),
    setAgentSkillEnabled: async (input, serverId) => runTeamRequest(setAgentSkillEnabled(skillsAdmin(serverId), input)),
    uninstallAgentSkill: async (input, serverId) => runTeamRequest(uninstallAgentSkill(skillsAdmin(serverId), input)),
    loadAgentStorage: async (agentId, serverId, force = false) => {
      if (!has(serverId, STORAGE_CAPABILITY)) return null;
      const input = { scope: "agent" as const, agentId, ...(force ? { force: true } : {}) };
      return assertStorageUsageScope(
        await request("POST", STORAGE_ROUTES.usage, decodeStorageUsage, input, serverId),
        input,
      );
    },
    loadServerStorage: async (serverId, force = false) => {
      requireCapability(capabilities, serverId, STORAGE_CAPABILITY, "mobile.workspace.error.filesUnsupported");
      const input = { scope: "host" as const, ...(force ? { force: true } : {}) };
      return assertStorageUsageScope(
        await request("POST", STORAGE_ROUTES.usage, decodeStorageUsage, input, serverId),
        input,
      );
    },
    loadLibraryFolders: async (serverId) => {
      requireCapability(
        capabilities,
        serverId,
        LIBRARY_FOLDERS_CAPABILITY,
        "mobile.server.library.folders.unsupported",
      );
      return request("POST", LIBRARY_FOLDERS_ROUTES.read, decodeLibraryFoldersSnapshot, {}, serverId);
    },
    changeLibraryFolders: async (action, serverId) => {
      requireCapability(
        capabilities,
        serverId,
        LIBRARY_FOLDERS_CAPABILITY,
        "mobile.server.library.folders.unsupported",
      );
      return request(
        "POST",
        LIBRARY_FOLDERS_ROUTES.actions,
        decodeLibraryFoldersSnapshot,
        decodeTeamProtocolV2Json(action),
        serverId,
      );
    },
    loadServerDisk: async (serverId) => {
      if (has(serverId, STORAGE_USER_FILES_CAPABILITY))
        return request("POST", STORAGE_USER_FILES_ROUTES.disk, decodeStorageDisk, {}, serverId);
      if (has(serverId, STORAGE_DISK_CAPABILITY))
        return request("POST", STORAGE_DISK_ROUTES.disk, decodeStorageDisk, {}, serverId);
      return null;
    },
    loadMachineMetrics: async (serverId) => {
      requireCapability(capabilities, serverId, MACHINE_RESOURCES_CAPABILITY, "mobile.server.machine.unsupported");
      return request("POST", MACHINE_RESOURCES_ROUTES.metrics, decodeMachineMetrics, {}, serverId);
    },
    clearServerStorage: async (category, serverId) => {
      requireCapability(capabilities, serverId, STORAGE_CAPABILITY, "mobile.workspace.error.filesUnsupported");
      await request("POST", STORAGE_ROUTES.clear, ignoreResponse, { category }, serverId);
    },
    loadAgentAdminSettings: async (agentId, serverId) =>
      has(serverId, AGENT_ADMIN_CAPABILITY)
        ? request("POST", AGENT_ADMIN_ROUTES.settings, decodeAgentAdminSettings, { agentId }, serverId)
        : null,
    updateAgentAdminSettings: async (input, serverId) => {
      requireCapability(capabilities, serverId, AGENT_ADMIN_CAPABILITY, "mobile.agent.access.unsupported");
      return request("POST", AGENT_ADMIN_ROUTES.update, decodeAgentAdminSettings, { ...input }, serverId);
    },
    loadAgentHostSettings: async (agentId, serverId) =>
      has(serverId, AGENT_HOST_SETTINGS_CAPABILITY)
        ? request("POST", AGENT_HOST_SETTINGS_ROUTES.settings, decodeAgentHostSettings, { agentId }, serverId)
        : null,
    updateAgentHostSettings: async (input, serverId) => {
      requireCapability(capabilities, serverId, AGENT_HOST_SETTINGS_CAPABILITY, "mobile.agent.host.unsupported");
      return request("POST", AGENT_HOST_SETTINGS_ROUTES.update, decodeAgentHostSettings, { ...input }, serverId);
    },
    loadAgentBackupModels: async (agentId, serverId) =>
      has(serverId, AGENT_BACKUP_MODELS_CAPABILITY)
        ? request("POST", AGENT_BACKUP_MODELS_ROUTES.settings, decodeAgentBackupModelSettings, { agentId }, serverId)
        : null,
    updateAgentBackupModels: async (input, serverId) => {
      requireCapability(capabilities, serverId, AGENT_BACKUP_MODELS_CAPABILITY, "mobile.agent.host.unsupported");
      // The wire body copies each field, as the request takes JSON values and not the IPC interfaces.
      const backupModels = input.backupModels && {
        automatic: input.backupModels.automatic,
        order: input.backupModels.order.map(({ provider, model, providerAccountId }) => ({
          provider,
          model,
          ...(providerAccountId === undefined ? {} : { providerAccountId }),
        })),
      };
      return request(
        "POST",
        AGENT_BACKUP_MODELS_ROUTES.update,
        decodeAgentBackupModelSettings,
        { agentId: input.agentId, backupModels },
        serverId,
      );
    },
    loadAgentTaskLimit: async (agentId, serverId) =>
      has(serverId, AGENT_TASK_LIMIT_CAPABILITY)
        ? request("POST", AGENT_TASK_LIMIT_ROUTES.settings, decodeAgentTaskLimitSettings, { agentId }, serverId)
        : null,
    updateAgentTaskLimit: async (input, serverId) => {
      requireCapability(capabilities, serverId, AGENT_TASK_LIMIT_CAPABILITY, "mobile.agent.host.unsupported");
      return request("POST", AGENT_TASK_LIMIT_ROUTES.update, decodeAgentTaskLimitSettings, { ...input }, serverId);
    },
    loadAgentNewChat: async (agentId, serverId) =>
      has(serverId, AGENT_NEW_CHAT_CAPABILITY)
        ? request("POST", AGENT_NEW_CHAT_ROUTES.settings, decodeAgentNewChatSettings, { agentId }, serverId)
        : null,
    updateAgentNewChat: async (input, serverId) => {
      requireCapability(capabilities, serverId, AGENT_NEW_CHAT_CAPABILITY, "mobile.agent.host.unsupported");
      return request("POST", AGENT_NEW_CHAT_ROUTES.update, decodeAgentNewChatSettings, { ...input }, serverId);
    },
    loadAgentPlanCard: async (agentId, serverId) =>
      has(serverId, AGENT_PLAN_CARD_CAPABILITY)
        ? request("POST", AGENT_PLAN_CARD_ROUTES.settings, decodeAgentPlanCardSettings, { agentId }, serverId)
        : null,
    updateAgentPlanCard: async (input, serverId) => {
      requireCapability(capabilities, serverId, AGENT_PLAN_CARD_CAPABILITY, "mobile.agent.host.unsupported");
      return request("POST", AGENT_PLAN_CARD_ROUTES.update, decodeAgentPlanCardSettings, { ...input }, serverId);
    },
    loadAgentDefaults: async (serverId) =>
      has(serverId, AGENT_DEFAULTS_CAPABILITY)
        ? request("POST", AGENT_DEFAULTS_ROUTES.settings, decodeAgentDefaultsOverview, {}, serverId)
        : null,
    updateAgentDefaults: async (input, serverId) => {
      requireCapability(capabilities, serverId, AGENT_DEFAULTS_CAPABILITY, "mobile.agent.host.unsupported");
      return request("POST", AGENT_DEFAULTS_ROUTES.update, decodeAgentDefaultsOverview, { ...input }, serverId);
    },
    setAgentDefaultChoice: async (input, serverId) => {
      requireCapability(capabilities, serverId, AGENT_DEFAULTS_CAPABILITY, "mobile.agent.host.unsupported");
      return request(
        "POST",
        AGENT_DEFAULTS_ROUTES.choice,
        decodeAgentDefaultsOverview,
        { agentIds: [...input.agentIds], setting: input.setting, choice: input.choice },
        serverId,
      );
    },
    loadBackgroundProcesses: async (serverId) => {
      requireCapability(capabilities, serverId, BACKGROUND_PROCESSES_CAPABILITY, "mobile.agent.host.unsupported");
      return request("POST", BACKGROUND_PROCESSES_ROUTES.list, decodeBackgroundProcessesResponse, {}, serverId);
    },
    stopBackgroundProcess: async (id, serverId) => {
      requireCapability(capabilities, serverId, BACKGROUND_PROCESSES_CAPABILITY, "mobile.agent.host.unsupported");
      await request("POST", BACKGROUND_PROCESSES_ROUTES.stop, ignoreResponse, { id }, serverId);
    },
    loadAgentSpeed: async (agentId, serverId) => {
      if (has(serverId, AGENT_SPEED_CAPABILITY))
        return request("POST", AGENT_SPEED_ROUTES.settings, decodeAgentSpeedSettings, { agentId }, serverId);
      if (!has(serverId, AGENT_FAST_MODE_CAPABILITY)) return null;
      const settings = await request(
        "POST",
        AGENT_FAST_MODE_ROUTES.settings,
        decodeAgentFastModeSettings,
        { agentId },
        serverId,
      );
      return { speed: agentSpeed(settings) };
    },
    updateAgentSpeed: async ({ agentId, speed }, serverId) => {
      if (has(serverId, AGENT_SPEED_CAPABILITY))
        return request("POST", AGENT_SPEED_ROUTES.update, decodeAgentSpeedSettings, { agentId, speed }, serverId);
      // An older host has only Fast: `agent-fast-mode-v1` cannot carry Ultrafast.
      if (speed === "ultrafast")
        requireCapability(capabilities, serverId, AGENT_SPEED_CAPABILITY, "mobile.agent.host.unsupported");
      requireCapability(capabilities, serverId, AGENT_FAST_MODE_CAPABILITY, "mobile.agent.host.unsupported");
      const settings = await request(
        "POST",
        AGENT_FAST_MODE_ROUTES.update,
        decodeAgentFastModeSettings,
        { agentId, fastMode: speed === "fast" },
        serverId,
      );
      return { speed: agentSpeed(settings) };
    },
    loadAgentInstructions: async (agentId, serverId) => {
      requireCapability(
        capabilities,
        serverId,
        AGENT_INSTRUCTIONS_CAPABILITY,
        "mobile.agent.instructionsFile.unsupported",
      );
      return request(
        "POST",
        AGENT_INSTRUCTIONS_ROUTES.read,
        decodeAgentInstructionsFileFromMain,
        { agentId },
        serverId,
      );
    },
    saveAgentInstructions: async (input, serverId) => {
      requireCapability(
        capabilities,
        serverId,
        AGENT_INSTRUCTIONS_CAPABILITY,
        "mobile.agent.instructionsFile.unsupported",
      );
      return request(
        "POST",
        AGENT_INSTRUCTIONS_ROUTES.save,
        decodeAgentInstructionsFileFromMain,
        { ...input },
        serverId,
      );
    },
    loadProviderAccounts: async (serverId) =>
      has(serverId, PROVIDER_ACCOUNTS_CAPABILITY)
        ? runTeamRequest(
            listProviderAccountsWithModels(
              teamApi(serverId),
              has(serverId, PROVIDER_ACCOUNT_MODELS_CAPABILITY),
              has(serverId, PROVIDER_ACCOUNT_POOL_CAPABILITY),
            ),
          )
        : null,
    loadPlanLimits: (serverId, accounts) =>
      runTeamRequest(readPlanLimits(teamApi(serverId), accounts, has(serverId, USAGE_CREDITS_CAPABILITY))),
    setAgentProviderAccount: async (input, serverId) => {
      requireCapability(
        capabilities,
        serverId,
        PROVIDER_ACCOUNTS_CAPABILITY,
        "mobile.agent.runtime.accountUnsupported",
      );
      await runTeamRequest(setAgentProviderAccount(teamApi(serverId), input));
    },
    startNewChat: async (agentId, serverId) => {
      // A host too old to know the route answers 404, so refuse before the request.
      requireCapability(capabilities, serverId, CONTEXT_RESET_CAPABILITY, "mobile.agent.newChat.unsupported");
      await runTeamRequest(clearAgentContext(teamApi(serverId), agentId));
    },
    reserveLiveThread: (input, serverId) =>
      capabilityApi(serverId, LIVE_VOICE_DRAFT_CAPABILITY, "mobile.chat.liveVoice.gptUnsupported")(
        "POST",
        LIVE_VOICE_DRAFT_ROUTE,
        decodeVoiceDraft,
        voiceDraftBody(input),
      ),
    startLiveVoice: async (input, serverId) => {
      const api = capabilityApi(serverId, LIVE_VOICE_CAPABILITY, "mobile.chat.liveVoice.gptUnsupported");
      if (input.taskId === undefined) return runTeamRequest(startLiveVoice(api, input));
      requireCapability(capabilities, serverId, LIVE_VOICE_THREAD_CAPABILITY, "mobile.chat.liveVoice.gptUnsupported");
      return runTeamRequest(startLiveVoiceThread(api, { ...input, taskId: input.taskId }));
    },
    geminiLiveRequests: (serverId, managed) =>
      geminiLiveHostRequests(
        capabilityApi(
          serverId,
          managed ? MANAGED_LIVE_TASK_CAPABILITY : GEMINI_LIVE_CAPABILITY,
          "mobile.chat.liveVoice.geminiUnsupported",
        ),
      ),
    stopLiveVoice: async (sessionId, serverId) =>
      runTeamRequest(
        stopLiveVoice(
          capabilityApi(serverId, LIVE_VOICE_CAPABILITY, "mobile.chat.liveVoice.gptUnsupported"),
          sessionId,
        ),
      ),
    compactContext: async (agentId, serverId, taskId) => {
      requireCapability(capabilities, serverId, CONTEXT_COMPACT_CAPABILITY, "mobile.agent.compact.unsupported");
      if (taskId === undefined)
        await request("POST", CONTEXT_COMPACT_ROUTES.compact, ignoreResponse, { agentId }, serverId);
      else await request("POST", CONTEXT_COMPACT_ROUTES.compactTask, ignoreResponse, { agentId, taskId }, serverId);
    },
    deleteAgentHistory: async (agentId, serverId) => {
      requireCapability(capabilities, serverId, CHAT_HISTORY_CAPABILITY, "error.team.historyDeleteUnsupported");
      await request("POST", CHAT_HISTORY_ROUTES.agentDelete, ignoreResponse, { agentId }, serverId);
    },
    // Async, so a host without the capability rejects the promise and does not throw at the call.
    listSharedTables: async (serverId) => runTeamRequest(listSharedTables(sharedTablesAdmin(serverId))),
    deleteSharedTable: async (name, serverId) => runTeamRequest(deleteSharedTable(sharedTablesAdmin(serverId), name)),
    loadAgentTemplatePreview: async (agentId, serverId) =>
      runTeamRequest(previewAgentTemplate(publishAdmin(serverId), agentId)),
    // A phone cannot draw the share card, and the host publishes without one.
    publishAgentTemplate: async (agentId, serverId) =>
      runTeamRequest(publishAgentTemplate(publishAdmin(serverId), { agentId, card: null })),
    unpublishAgentTemplate: async (agentId, serverId) =>
      runTeamRequest(unpublishAgentTemplate(publishAdmin(serverId), agentId)),
    deleteStoredFile: async (fileId, serverId) => {
      requireCapability(capabilities, serverId, STORAGE_CAPABILITY, "mobile.workspace.error.filesUnsupported");
      await request("POST", STORAGE_ROUTES.deleteFile, ignoreResponse, { fileId }, serverId);
    },
    installAgentTemplate: async (input, serverId) => {
      // A host too old to know the route answers 404, so refuse before the request.
      requireCapability(capabilities, serverId, AGENT_INSTALL_CAPABILITY, "mobile.link.template.error.unsupported");
      return runTeamRequest(installAgentTemplate(teamApi(serverId), input));
    },
    installMarketplaceAgent: async (input, serverId) => {
      // A host too old to know the route answers 404, so refuse before the request. An update goes
      // to the `agent-update-v1` route, as on the desktop.
      if (input.agentId)
        requireCapability(
          capabilities,
          serverId,
          AGENT_UPDATE_CAPABILITY,
          "mobile.marketplace.error.agentUpdateUnsupported",
        );
      else
        requireCapability(
          capabilities,
          serverId,
          AGENT_INSTALL_CAPABILITY,
          "mobile.marketplace.error.agentUnsupported",
        );
      return runTeamRequest(installMarketplaceAgent(teamApi(serverId), input));
    },
    mcpSignInRelay: (serverId) => {
      const relay = capabilityApi(serverId, SIGN_IN_RELAY_CAPABILITY, "mobile.marketplace.error.signInUnsupported");
      return {
        start: async (config) => (await runTeamRequest(startMcpSignInRelay(relay, { config }))).flowId,
        status: (flowId) => runTeamRequest(signInRelayStatus(relay, flowId)),
        complete: (flowId, query) => runTeamRequest(completeSignInRelay(relay, flowId, query)),
        cancel: (flowId) => runTeamRequest(cancelSignInRelay(relay, flowId)),
      };
    },
    loadAgentAvatar: (agentId, avatarUrl, serverId) => requestAgentAvatar(request, agentId, avatarUrl, serverId),
    duplicateAgent: async (agentId, serverId) => {
      await request(
        "POST",
        TEAM_API_ROUTES.agent.duplicate(agentId),
        ignoreResponse,
        { operationId: Crypto.randomUUID() },
        serverId,
      );
    },
    loadQueue: (agentId, serverId) =>
      request(
        "GET",
        TEAM_API_ROUTES.agent.queue(agentId),
        (value) => {
          if (!isQueueSnapshot(value) || value.agentId !== agentId)
            throw new Error("The host returned an invalid queue.");
          return value;
        },
        undefined,
        serverId,
      ),
    editQueue: async (agentId, serverId, input) => {
      return request(
        "POST",
        TEAM_API_ROUTES.agent.queueEdit(agentId),
        (value) => {
          if (!isQueueSnapshot(value) || value.agentId !== agentId)
            throw new Error("The host returned an invalid queue edit.");
          return value;
        },
        { ...input },
        serverId,
      );
    },
    changeQueue: async (agentId, serverId, action, input) => {
      const route =
        action === "cancel"
          ? TEAM_API_ROUTES.agent.queueCancel
          : action === "steer"
            ? TEAM_API_ROUTES.agent.queueSteer
            : TEAM_API_ROUTES.agent.queueReorder;
      await request("POST", route(agentId), ignoreResponse, input, serverId);
    },
    setMessageReaction: async (agentId, serverId, messageId, emoji) => {
      await request("POST", TEAM_API_ROUTES.agent.reactions(agentId), ignoreResponse, { messageId, emoji }, serverId);
    },
    deleteMessage: async (serverId, target) => {
      requireCapability(capabilities, serverId, MESSAGE_DELETE_CAPABILITY, "error.team.messageDeleteUnsupported");
      const { messageId } = target;
      if (target.kind === "channel") {
        const body = { channelId: target.channelId, messageId };
        await request("POST", MESSAGE_DELETE_ROUTES.channel, ignoreResponse, body, serverId);
      } else if (target.taskId) {
        const body = { agentId: target.agentId, taskId: target.taskId, messageId };
        await request("POST", MESSAGE_DELETE_ROUTES.task, ignoreResponse, body, serverId);
      } else {
        const body = { agentId: target.agentId, messageId };
        await request("POST", MESSAGE_DELETE_ROUTES.agent, ignoreResponse, body, serverId);
      }
    },
    downloadAttachment: (serverId, attachmentId, largeDownload, progress) => {
      const download = () =>
        request(
          "GET",
          TEAM_API_ROUTES.attachment(attachmentId),
          decodeHostFile,
          undefined,
          serverId,
          undefined,
          undefined,
          largeDownload,
          progress,
        );
      // Limit native/DOM copies when a message contains several large images. A file above the
      // attachment limit has its own lane: the images of the chat do not wait behind it, and two
      // such files never download at the same time.
      const lane = largeDownload ? largeAttachmentDownloads : attachmentDownloads;
      const result = lane.current.then(download);
      lane.current = result.then(
        () => {},
        () => {},
      );
      return result;
    },
    // The user waits for this one file, so it does not wait behind the images of the chat.
    downloadMessageFile: (serverId, file) =>
      request(
        "GET",
        file.kind === "shared"
          ? `${TEAM_API_ROUTES.sharedFiles}?${new URLSearchParams({ path: file.path })}`
          : // The released URL spells the agent `botId`.
            `${TEAM_API_ROUTES.workspaceFiles}?${new URLSearchParams({ botId: file.agentId, path: file.path })}`,
        decodeHostFile,
        undefined,
        serverId,
      ),
  };
  return { checks, actions };
}

/** The routes that the desktop calendar reads from a remote host, so both place the same runs. */
function routineCalendarSource(
  request: TeamApiRequest,
  channels: boolean,
  once: boolean,
  knownOwners?: readonly RoutineCalendarOwner[],
): RoutineCalendarSource<TeamRequestError> {
  /** One request to this server as an Effect. */
  const send = <T>(method: string, path: string, decode: (value: unknown) => T, body?: TeamProtocolV2Json) =>
    Effect.tryPromise({
      try: () => request(method, path, decode, body),
      catch: (cause) => new TeamRequestError({ cause }),
    });
  return {
    owners: () =>
      knownOwners
        ? Effect.succeed([...knownOwners])
        : Effect.gen(function* () {
            // A host from before channels rejects the channel routes; its agents still have routines.
            const [agents, channelList] = yield* Effect.all(
              [
                send("GET", TEAM_API_ROUTES.agents.all, decodeAgentSummaries),
                channels ? send("GET", CHANNEL_ROUTES.list, decodeChannelSummaries) : Effect.succeed([]),
              ],
              { concurrency: "unbounded" },
            );
            return [
              ...agents.map((agent): RoutineCalendarOwner => ({ kind: "agent", agentId: agent.id })),
              ...channelList
                .filter((channel) => !channel.archived)
                .map((channel): RoutineCalendarOwner => ({ kind: "channel", channelId: channel.id })),
            ];
          }),
    routines: (owner) => {
      const released: Effect.Effect<RoutineFields[], TeamRequestError> =
        owner.kind === "agent"
          ? send("GET", TEAM_API_ROUTES.agent.routines(owner.agentId), (value) => {
              if (!Array.isArray(value) || !value.every(isRoutine))
                throw new Error("The host returned invalid routines.");
              return value;
            })
          : send("POST", CHANNEL_ROUTES.routines, decodeChannelRoutines, { channelId: owner.channelId });
      // The released routes do not list a `once` routine; `routines-once-v1` lists them, as on desktop and web.
      if (!once) return released;
      const oncePost: RoutinesOncePost = (path, decode, body) => request("POST", path, decode, body);
      const onceRoutines = Effect.tryPromise({
        try: (): Promise<RoutineFields[]> =>
          owner.kind === "agent"
            ? listOnceAgentRoutines(oncePost, owner.agentId)
            : listOnceChannelRoutines(oncePost, owner.channelId),
        catch: (cause) => new TeamRequestError({ cause }),
      });
      return Effect.all([released, onceRoutines], { concurrency: "unbounded" }).pipe(
        Effect.map(([list, extra]) => [...list, ...extra]),
      );
    },
    runs: (owner, routineId, limit) =>
      owner.kind === "agent"
        ? send("GET", `${TEAM_API_ROUTES.agent.routineRuns(owner.agentId, routineId)}?limit=${limit}`, (value) => {
            if (!Array.isArray(value) || !value.every(isRoutineRun))
              throw new Error("The host returned an invalid routine history.");
            return value;
          })
        : send("POST", CHANNEL_ROUTES.routineRuns, decodeChannelRoutineRuns, {
            channelId: owner.channelId,
            routineId,
            limit,
          }),
  };
}

/**
 * The agent photo as a `file://` URI, or as a data URL when the phone cannot save it. A photo that
 * this phone has saved needs no request. The Live Activity reads it too, outside the workspace value.
 */
export async function requestAgentAvatar(
  request: WorkspaceRequest,
  agentId: string,
  avatarUrl: string,
  serverId: string,
): Promise<string> {
  const saved = savedAgentAvatar(serverId, agentId, avatarUrl);
  if (saved) return saved;
  const version = new URL(avatarUrl).searchParams.get("v");
  if (!version) throw new Error("The agent avatar has no version.");
  const dataUrl = await request(
    "GET",
    `${TEAM_API_ROUTES.agent.avatar(agentId)}?${new URLSearchParams({ v: version })}`,
    (value) => {
      if (
        !isDynamicRecord(value) ||
        !isString(value.mimeType) ||
        !isAvatarMimeType(value.mimeType) ||
        !isString(value.base64)
      )
        throw new Error("The host returned an invalid avatar.");
      return `data:${value.mimeType};base64,${value.base64}`;
    },
    undefined,
    serverId,
  );
  return saveAgentAvatar(serverId, agentId, avatarUrl, dataUrl);
}
