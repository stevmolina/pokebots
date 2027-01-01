import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import {
  type AgentTaskInput,
  type AgentTasksSnapshot,
  type AvatarColor,
  type ConversationSnapshot,
  canAdministerServer,
  decodeHostUpdateStatus,
  isAgentTasksSnapshot,
  isConversationSnapshot,
  isQueuedMessageReceipt,
  MCP_SERVERS_CAPABILITY,
  type RespondToApprovalInput,
  type SidebarLayoutSnapshot,
  type SidebarPin,
  type UpdateAgentInput,
} from "@pokebots/contracts/ipc";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import { AGENT_ACCESS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-access-v1";
import { AGENT_ADMIN_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-admin-v1";
import { AGENT_BACKUP_MODELS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-backup-models-v1";
import { agentColorsEvent } from "@pokebots/contracts/team-protocol/agent-colors-v1";
import {
  AGENT_COMPUTER_CAPABILITY,
  COMPUTER_ACCOUNT_MACHINES_CAPABILITY,
} from "@pokebots/contracts/team-protocol/agent-computer-v1";
import { AGENT_CREATE_OPERATION_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-create-operation-v1";
import { AGENT_DEFAULTS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-defaults-v1";
import { AGENT_FOLDERS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-folders-v1";
import { AGENT_HOST_SETTINGS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-host-settings-v1";
import { AGENT_IMPORT_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-import-v1";
import { AGENT_INSTALL_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-install-v1";
import { AGENT_INSTRUCTIONS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-instructions-v1";
import { AGENT_MEMORY_LIMIT_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-memory-limit-v1";
import { AGENT_NEW_CHAT_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-new-chat-v1";
import {
  AGENT_PENDING_RUNTIME_CAPABILITY,
  AGENT_PENDING_RUNTIME_ROUTES,
  pendingRuntimeUpdateBody,
} from "@pokebots/contracts/team-protocol/agent-pending-runtime-v1";
import { AGENT_PLAN_CARD_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-plan-card-v1";
import { AGENT_PUBLISH_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-publish-v1";
import { AGENT_TASK_LIMIT_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-task-limit-v1";
import { AGENT_TASKS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-tasks-v1";
import { AGENT_THREAD_ACCOUNT_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-account-v1";
import { AGENT_THREAD_PENDING_RUNTIME_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-pending-runtime-v1";
import { AGENT_THREAD_PURPOSE_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-purpose-v1";
import {
  AGENT_THREAD_REQUESTS_CAPABILITY,
  AGENT_THREAD_REQUESTS_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-thread-requests-v1";
import { AGENT_UPDATE_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-update-v1";
import {
  ARTIFACT_REQUEST_CAPABILITY,
  ARTIFACT_REQUEST_ROUTE,
} from "@pokebots/contracts/team-protocol/artifact-request-v1";
import {
  ATTACHMENT_POSTER_CAPABILITY,
  decodeAttachmentPoster,
} from "@pokebots/contracts/team-protocol/attachment-poster-v1";
import { BACKGROUND_PROCESSES_CAPABILITY } from "@pokebots/contracts/team-protocol/background-processes-v1";
import { BITWARDEN_CONNECTOR_CAPABILITY } from "@pokebots/contracts/team-protocol/bitwarden-connector-v1";
import { BRAIN_CONTEXT_CAPABILITY } from "@pokebots/contracts/team-protocol/brain-context-v1";
import { BROWSER_PROFILES_CAPABILITY } from "@pokebots/contracts/team-protocol/browser-profiles-v1";
import { BROWSER_PROXIES_CAPABILITY } from "@pokebots/contracts/team-protocol/browser-proxies-v1";
import { BROWSING_MEMORY_CAPABILITY } from "@pokebots/contracts/team-protocol/browsing-memory-v1";
import { COMPUTER_MANAGEMENT_CAPABILITY } from "@pokebots/contracts/team-protocol/computer-management-v1";
import { CONNECTORS_CAPABILITY } from "@pokebots/contracts/team-protocol/connectors-v1";
import { conversationPreviewPath } from "@pokebots/contracts/team-protocol/conversation-preview-v1";
import {
  AGENT_HIDDEN_WORK_CAPABILITY,
  AGENT_WELCOME_CAPABILITY,
  MCP_MEMBER_ACCESS_CAPABILITY,
  readTeamHostCompatibility,
  TEAM_AGENT_CREATE_MODEL_CAPABILITY,
  TEAM_WEB_CLIENT_PROTOCOL,
} from "@pokebots/contracts/team-protocol/current";
import { EVENTS_CAPABILITY } from "@pokebots/contracts/team-protocol/events-v1";
import { FOCUS_USE_CAPABILITY, FOCUS_USE_ROUTES } from "@pokebots/contracts/team-protocol/focus-use-v1";
import { HOME_AGENT_RULES_CAPABILITY } from "@pokebots/contracts/team-protocol/home-agent-rules-v1";
import { HOST_ADMIN_CAPABILITY } from "@pokebots/contracts/team-protocol/host-admin-v1";
import { HOST_APPEARANCE_CAPABILITY } from "@pokebots/contracts/team-protocol/host-appearance-v1";
import { HOST_KEY_ROTATION_CAPABILITY } from "@pokebots/contracts/team-protocol/host-key-rotation-v1";
import {
  HOST_MEMBER_UPDATE_CAPABILITY,
  HOST_MEMBER_UPDATE_ROUTES,
} from "@pokebots/contracts/team-protocol/host-member-update-v1";
import { HOST_PERSONALITY_CAPABILITY } from "@pokebots/contracts/team-protocol/host-personality-v1";
import { HOST_PROVIDER_UPDATE_CAPABILITY } from "@pokebots/contracts/team-protocol/host-provider-update-v1";
import { HOST_RELEASE_CAPABILITY } from "@pokebots/contracts/team-protocol/host-release-v1";
import { HOST_RESTART_CAPABILITY } from "@pokebots/contracts/team-protocol/host-restart-v1";
import { HOST_TIMEZONE_CAPABILITY } from "@pokebots/contracts/team-protocol/host-timezone-v1";
import { HOST_UPDATE_CAPABILITY, HOST_UPDATE_ROUTES } from "@pokebots/contracts/team-protocol/host-update-v1";
import { HOSTED_SITES_CAPABILITY } from "@pokebots/contracts/team-protocol/hosted-sites-v1";
import { INSTANCE_TRANSFER_CAPABILITY } from "@pokebots/contracts/team-protocol/instance-transfer-v1";
import { LIVE_ACTIVITY_PUSH_CAPABILITY } from "@pokebots/contracts/team-protocol/live-activity-push-v1";
import { LIVE_VOICE_EVENT } from "@pokebots/contracts/team-protocol/live-voice-v1";
import { LOCAL_SERVERS_CAPABILITY } from "@pokebots/contracts/team-protocol/local-servers-v1";
import { MAC_APPS_LIMIT_CAPABILITY } from "@pokebots/contracts/team-protocol/mac-apps-limit-v1";
import { MACHINE_RESOURCES_CAPABILITY } from "@pokebots/contracts/team-protocol/machine-resources-v1";
import { MCP_ACCESS_CAPABILITY } from "@pokebots/contracts/team-protocol/mcp-access-v1";
import { MEMORY_REVIEW_CAPABILITY } from "@pokebots/contracts/team-protocol/memory-review-v1";
import {
  MESSAGE_QUEUE_ONLY_CAPABILITY,
  MESSAGE_QUEUE_ONLY_ROUTE,
} from "@pokebots/contracts/team-protocol/message-queue-only-v1";
import { MOBILE_CONNECTION_METRICS_CAPABILITY } from "@pokebots/contracts/team-protocol/mobile-connection-metrics-v1";
import { MOBILE_CONNECTION_METRICS_V2_CAPABILITY } from "@pokebots/contracts/team-protocol/mobile-connection-metrics-v2";
import { ONEPASSWORD_CONNECTOR_CAPABILITY } from "@pokebots/contracts/team-protocol/onepassword-connector-v1";
import { PASSWORD_MANAGERS_CAPABILITY } from "@pokebots/contracts/team-protocol/password-managers-v1";
import { PENDING_APPROVAL_CAPABILITY } from "@pokebots/contracts/team-protocol/pending-approval-v1";
import { PHONE_FEEDBACK_CAPABILITY } from "@pokebots/contracts/team-protocol/phone-feedback-v1";
import { PROVIDER_ACCOUNTS_CAPABILITY } from "@pokebots/contracts/team-protocol/provider-accounts-v1";
import { PROVIDERS_ADMIN_CAPABILITY } from "@pokebots/contracts/team-protocol/providers-v1";
import { PUSH_NOTIFICATION_THREADS_CAPABILITY } from "@pokebots/contracts/team-protocol/push-notification-threads-v1";
import { ANDROID_PUSH_NOTIFICATIONS_CAPABILITY } from "@pokebots/contracts/team-protocol/push-notifications-android-v1";
import { PUSH_NOTIFICATIONS_CAPABILITY } from "@pokebots/contracts/team-protocol/push-notifications-v1";
import { ROOMS_LISTENING_CAPABILITY } from "@pokebots/contracts/team-protocol/rooms-listening-v1";
import { ROUTINE_RECOVERY_CAPABILITY } from "@pokebots/contracts/team-protocol/routine-recovery-v1";
import { ROUTINE_RESULTS_CAPABILITY } from "@pokebots/contracts/team-protocol/routine-results-v1";
import { SERVER_AUDIT_CAPABILITY } from "@pokebots/contracts/team-protocol/server-audit-v1";
import {
  decodeServerSafeModeReason,
  SERVER_SAFE_MODE_CAPABILITY,
  SERVER_SAFE_MODE_ROUTES,
} from "@pokebots/contracts/team-protocol/server-safe-mode-v1";
import { SHARED_TABLES_CAPABILITY } from "@pokebots/contracts/team-protocol/shared-tables-v1";
import {
  SIDEBAR_FOLDERS_CAPABILITY,
  SIDEBAR_FOLDERS_ROUTES,
} from "@pokebots/contracts/team-protocol/sidebar-folders-v1";
import { SIDEBAR_PINS_CAPABILITY } from "@pokebots/contracts/team-protocol/sidebar-pins-v1";
import { SIGN_IN_RELAY_CAPABILITY } from "@pokebots/contracts/team-protocol/sign-in-relay-v1";
import { SKILL_LEARNING_CAPABILITY } from "@pokebots/contracts/team-protocol/skill-learning-v1";
import { SKILLS_ADMIN_CAPABILITY } from "@pokebots/contracts/team-protocol/skills-admin-v1";
import { THREAD_AUTO_ARCHIVE_CAPABILITY } from "@pokebots/contracts/team-protocol/thread-auto-archive-v1";
import { THREAD_SETTLEMENT_ARCHIVED_CAPABILITY } from "@pokebots/contracts/team-protocol/thread-settlement-archived-v1";
import { THREAD_SETTLEMENT_CAPABILITY } from "@pokebots/contracts/team-protocol/thread-settlement-v1";
import { UI_BLOCK_PREVIEW_EDIT_CAPABILITY } from "@pokebots/contracts/team-protocol/ui-block-preview-edit-v1";
import type { TeamProtocolV2Json } from "@pokebots/contracts/team-protocol/v2";
import { VAULT_IMPORT_CAPABILITY } from "@pokebots/contracts/team-protocol/vault-import-v1";
import { VAULT_CAPABILITY } from "@pokebots/contracts/team-protocol/vault-v1";
import { VAULT_V2_CAPABILITY } from "@pokebots/contracts/team-protocol/vault-v2";
import { VAULT_V3_CAPABILITY } from "@pokebots/contracts/team-protocol/vault-v3";
import { WEBHOOK_AGENT_SECRET_CAPABILITY } from "@pokebots/contracts/team-protocol/webhook-agent-secret-v1";
import { WHATSAPP_CONNECTOR_CAPABILITY } from "@pokebots/contracts/team-protocol/whatsapp-connector-v1";
import { sourceText } from "@pokebots/i18n/source";
import {
  createRemoteAccountRefresh,
  createRemoteReadRefresh,
  createWorkspacePreferences,
  type RemoteConnectionFailure,
  type RemoteRecoveryStatus,
  RemoteTeamDirectoryClient,
  type RemoteTeamHost,
  type RemoteWorkspacePreferences,
  readAgentAnalytics,
  remoteRecoveryMessage,
  runTeamEffect,
} from "@pokebots/team-client";
import { hostGivesPreviews, previewBytes, settledPreview } from "@pokebots/team-client/conversation-preview";
import { verifyEd25519Base64Url } from "@pokebots/team-client/ed25519";
import { feedbackApproval } from "@pokebots/team-client/feedback-approval";
import { createFocusUsePing } from "@pokebots/team-client/focus-use";
import { createHostedServerWake, WAKE_RECONNECT_DELAY_MS } from "@pokebots/team-client/hosted-server-wake";
import { PlannedRestartWindow } from "@pokebots/team-client/planned-restart-window";
import type {
  RemoteDownloadWatch,
  RemoteFileUpload,
  RemoteLargeDownload,
  RemoteTeamEvent,
} from "@pokebots/team-client/remote-peer";
import { retryOperationIds } from "@pokebots/team-client/retry-operation-id";
import { DirectRoomsClient } from "@pokebots/team-client/rooms-client";
import { withWholeApproval } from "@pokebots/team-client/runtime-attention";
import {
  createHostLocalServer,
  deleteHostLocalServer,
  type HostLocalServerList,
  listHostLocalServers,
  readSidebarPins,
  readThreadSettlement,
  rotateHostKey,
  seedSidebarPins,
  seedThreadSettlement,
  setHostAppearance,
  setSidebarPins,
  updateHostIdentity,
  updateThreadSettlement,
} from "@pokebots/team-client/team-admin-requests";
import {
  deleteAgent,
  discardAttachmentDraft,
  interruptAgentTurn,
  readPendingApproval,
  respondToApproval,
  respondToBrowserSecret,
  respondToBrowserTakeover,
  sendPhoneFeedback,
  type TeamApiRequest,
  uploadAttachmentDraft,
} from "@pokebots/team-client/team-api-requests";
import { replaceEqualDeep, useQueryClient } from "@tanstack/react-query";
import { Effect } from "effect";
import * as Crypto from "expo-crypto";
import { type PropsWithChildren, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import { agentInitialMessage, type NewAgentInput } from "@/features/agents/model/agent-initial-message";
import { showFailureAlert } from "@/features/analytics/failure-reports";
import { mobileAnalytics } from "@/features/analytics/mobile-analytics";
import { trackWorkspaceActions } from "@/features/analytics/workspace-actions";
import { useMobileSession } from "@/features/auth/context/mobile-session-context";
import { decodeMobileBrowserTabs } from "@/features/browser/model/browser-tabs";
import { MobileChannelStore } from "@/features/channels/model/channel-store";
import { useBackgroundSendServers } from "@/features/chat/model/background-send";
import { deleteServerDrafts } from "@/features/chat/model/composer-drafts";
import { forgetHostPosters } from "@/features/chat/model/host-video-posters";
import { deleteServerSideQuestions } from "@/features/chat/model/side-questions";
import { noteAgentEvent } from "@/features/chat/model/visible-timing";
import { useLiveActivity } from "@/features/live-activity/use-live-activity";
import { NotificationAvatarSync } from "@/features/push-notifications/notification-avatar-sync";
import { usePushNotifications } from "@/features/push-notifications/use-push-notifications";
import { useSyncedNotificationLevelsLoader } from "@/features/push-notifications/use-synced-notification-levels";
import { QuickActionsSync } from "@/features/quick-actions/quick-actions-sync";
import { forgetAgentBackdrops, retainAgentBackdrops } from "@/features/settings/model/chat-backdrop";
import { useChatListView } from "@/features/settings/model/chat-list-view";
import { setSyncedNotificationLevels } from "@/features/settings/model/notification-levels";
import { ShareExtensionSync } from "@/features/share/share-extension-sync";
import { ShortcutsSync } from "@/features/shortcuts/shortcuts-sync";
import { useStatusWidget } from "@/features/status-widget/use-status-widget";
import { freshDirectoryFetch } from "@/features/support/model/fresh-directory-fetch";
import { fetch } from "@/features/support/model/logged-fetch";
import { supportLog } from "@/features/support/model/support-log";
import { forgetPhoneFeedback, shownPhoneFeedback } from "@/features/support/model/support-log-capture";
import type { RemoteTeamTransportRef } from "@/features/workspace/components/remote-team-transport";
import {
  ServerConnection,
  type ServerConnectionHandle,
  type ServerLoadContext,
} from "@/features/workspace/components/server-connection";
import { createBrowserActions } from "@/features/workspace/context/browser-actions";
import {
  createHostRequestActions,
  createHostRequestChecks,
  hostKeepsAgentColors,
  hostOwnsHide,
  readHostAgentColors,
  readHostHiddenAgents,
  requestAgentAvatar,
  writeHostAgentColor,
  writeHostAgentHidden,
} from "@/features/workspace/context/host-request-actions";
import {
  createRecoveryCountdowns,
  RecoveryCountdownContext,
} from "@/features/workspace/context/server-recovery-countdown";
import { useConversationReads } from "@/features/workspace/context/use-conversation-reads";
import { useServerOrder } from "@/features/workspace/context/use-server-order";
import { useStartupServer } from "@/features/workspace/context/use-startup-server";
import { createWorkflowActions } from "@/features/workspace/context/workflow-actions";
import { WorkspaceContexts } from "@/features/workspace/context/workspace-store";
import { reduceAgentActivity } from "@/features/workspace/model/agent-activity";
import {
  agentAvatarDataUrl,
  deleteServerAvatars,
  saveAgentAvatar,
  savedAgentAvatarCount,
  subscribeSavedAgentAvatars,
} from "@/features/workspace/model/agent-avatar-cache";
import {
  canToggleChatPin,
  phoneSidebarPins,
  reconcileAgentPins,
  reconcileChannelPins,
  setChannelHidden,
  sidebarPinsChanged,
  withHostSidebarPins,
  withPhoneSidebarPins,
} from "@/features/workspace/model/agent-pins";
import { mainMessageTimes } from "@/features/workspace/model/chats";
import { ConnectionWaits } from "@/features/workspace/model/connection-waits";
import { NO_CONTEXT_STATES, reduceContextStates } from "@/features/workspace/model/context-states";
import { conversationMessageId, decodeConversationPage } from "@/features/workspace/model/conversation";
import { MobileConversationStore } from "@/features/workspace/model/conversation-store";
import { keepDirectoryAgents } from "@/features/workspace/model/directory-agents";
import {
  drawerSnapshot,
  forgetDrawerSnapshots,
  rememberDrawerValues,
  restoreDrawerSnapshot,
  startDrawerSnapshots,
} from "@/features/workspace/model/drawer-snapshot";
import { publishLiveVoiceEvent, publishTeamEvent } from "@/features/workspace/model/live-voice-events";
import { LiveWorkspaceStore } from "@/features/workspace/model/live-workspace-store";
import type { PeerHintCache } from "@/features/workspace/model/peer-hints";
import {
  dropApproval,
  InactiveRequestError,
  type PendingApproval,
  reducePendingApprovals,
  sameApproval,
} from "@/features/workspace/model/pending-approvals";
import { type QueryScope, queryKeys } from "@/features/workspace/model/query-keys";
import {
  hasCapability,
  requireCapability,
  type ServerCapabilities,
  SIDEBAR_LAYOUT_CAPABILITY,
  supportsBrowserView,
} from "@/features/workspace/model/server-capabilities";
import { serverAccent } from "@/features/workspace/model/server-order";
import {
  applyServerRecovery,
  sameServerRecovery,
  serverFromHost,
  serverKind,
  showsOnline,
} from "@/features/workspace/model/server-status";
import {
  collectSessions,
  hydrateSessions,
  RECENT_CHAT_PREFETCH_LIMIT,
  removeSessionMessage,
  restoreTaskPage,
  SESSION_PREFETCH_LIMIT,
  sessionSignature,
  tasksToPrefetch,
} from "@/features/workspace/model/session-copy";
import { sessionMarks } from "@/features/workspace/model/session-freshness";
import { isAccessLoss } from "@/features/workspace/model/session-requests";
import { moveSidebarChat } from "@/features/workspace/model/sidebar-layout";
import {
  refreshTaskLists,
  taskThreadCheck,
  taskThreadMessages,
  taskTurnThread,
  withoutTaskTurns,
} from "@/features/workspace/model/task-cache";
import { applyBrowserEvent, syncEventQueries } from "@/features/workspace/model/team-events";
import { runTeamRequest } from "@/features/workspace/model/team-request";
import {
  forgetThreadSettlement,
  localSnoozeSeed,
  receiveThreadSettlement,
  setArchivedSettled,
  setThreadSettlementSender,
} from "@/features/workspace/model/thread-settlement";
import { reduceThreadWaits } from "@/features/workspace/model/thread-waits";
import { trustedHostKeys } from "@/features/workspace/model/trusted-host-keys";
import { appendTurnStepLine, latestThoughtId } from "@/features/workspace/model/turn-step-lines";
import { createWorkspaceCache } from "@/features/workspace/model/workspace-cache";
import {
  decodeAgent,
  decodeAgentSummaries,
  decodeConversationReads,
  decodeSidebarLayout,
  ignoreResponse,
  projectAgent,
  type RemoteAgent,
  remoteAgentOf,
  updateAgentPayload,
} from "@/features/workspace/model/workspace-records";
import type {
  MobileAgent,
  MobileServer,
  MobileServerDirectoryState,
  MobileWorkspaceActions,
  MobileWorkspaceContextValue,
  MobileWorkspaceState,
  ServerChecks,
} from "@/features/workspace/model/workspace-types";
import * as LockedKeychain from "@/shared/lib/locked-keychain";
import { isAndroid } from "@/shared/lib/platform";
import { currentText } from "@/shared/lib/text";
import { useAppForeground } from "@/shared/lib/use-app-foreground";
import { decodeThreadRequests, refreshThreadWork } from "../model/thread-work";

export {
  useMobileWorkspace,
  useMobileWorkspaceActions,
  useMobileWorkspaceReader,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/workspace-store";
export type {
  MobileAgent,
  MobileServer,
  MobileServerDirectoryState,
  MobileWorkspaceActions,
  MobileWorkspaceContextValue,
  MobileWorkspaceState,
} from "@/features/workspace/model/workspace-types";

const NO_IDS: string[] = [];
/** A create whose answer got lost sends its id again and gets the first agent (`agent-create-operation-v1`). */
const createOperationId = retryOperationIds(() => Crypto.randomUUID());
const NO_AGENTS: MobileAgent[] = [];
/**
 * How long the first attempt of a server shows as its first connection. The app loader covers home
 * and stops all touches in that time. A computer that sleeps can keep the attempt for 30 seconds,
 * so after this wait the server shows as offline while the attempt continues, and the user can use
 * the app or select another server.
 */
const FIRST_CONNECTION_WAIT_MS = 5_000;
/**
 * The shortest time between two changes of an open chat by streamed text. Each change makes the chat do
 * its work over all of its messages, and a host sends the text of a reply each 100 ms. Text that comes
 * after a pause does not wait.
 */
const STREAM_FLUSH_MS = 100;
const EMPTY_SERVER: MobileServer = {
  id: "unavailable",
  name: "Pokebots",
  logoKey: null,
  kind: "local",
  state: "connecting",
  initialConnectionPending: true,
  connectionMessage: null,
  address: null,
  accent: serverAccent("unavailable"),
  publicKey: "",
  membershipId: "",
  role: "member",
};

/** Prefer the stage report when the host lists it. Otherwise keep the older report. */
function noteConnectionReport(context: ServerLoadContext, capabilities: readonly string[]): void {
  if (capabilities.includes(MOBILE_CONNECTION_METRICS_V2_CAPABILITY)) {
    context.metricsReady = context.stage;
    context.metricsReport = "v2";
    return;
  }
  if (capabilities.includes(MOBILE_CONNECTION_METRICS_CAPABILITY)) {
    context.metricsReady = context.stage;
    context.metricsReport = "v1";
  }
}

/** Load the hidden list with the agents, so a hidden agent does not show for a moment. */
function startWorkspaceReads(client: RemoteTeamTransportRef, capabilities: readonly string[]) {
  const agents = client.request("GET", TEAM_API_ROUTES.agents.all, decodeAgentSummaries);
  const hidden = readHostHiddenAgents(
    (method, path, decode, body) => client.request(method, path, decode, body),
    capabilities,
  ).catch(() => undefined);
  // A read that starts before the compatibility check can lose its reader when the check fails.
  agents.catch(() => undefined);
  return { agents, hidden };
}

function sameCapabilities(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((capability) => b.includes(capability));
}

/** The colours of one host as the list that the cache keeps, or null when the host sent none. */
function colorList(colors: Readonly<Record<string, AvatarColor>> | undefined) {
  return colors ? Object.entries(colors).map(([agentId, color]) => ({ agentId, color })) : null;
}

/** A latest-page read. A 403 or 404 drops that chat. A network failure keeps the saved page. */
function readLatestPage<T>(read: () => Promise<T>, onLoss: () => void): Promise<T> {
  return read().catch((error: unknown) => {
    if (isAccessLoss(error)) onLoss();
    throw error;
  });
}

/** The record without `keys`, or the same record when it has none of them. */
function withoutKeys<T>(record: Record<string, T>, keys: ReadonlySet<string>): Record<string, T> {
  return Object.keys(record).some((key) => keys.has(key))
    ? Object.fromEntries(Object.entries(record).filter(([key]) => !keys.has(key)))
    : record;
}

export function MobileWorkspaceProvider({ children }: PropsWithChildren) {
  const { session, sessionScope } = useMobileSession();
  const queryClient = useQueryClient();
  useEffect(() => () => queryClient.removeQueries({ queryKey: queryKeys.chatQueue() }), [queryClient]);
  useEffect(() => () => forgetHostPosters(), []);
  // The shared room reads have no account in their keys, so they go with the account.
  useEffect(() => () => queryClient.removeQueries({ queryKey: ["shared-rooms"] }), [queryClient]);
  const presenceSignatures = useRef(new Map<string, string>());
  const [memberCountByServer, setMemberCountByServer] = useState<Readonly<Record<string, number>>>({});
  if (!session) throw new Error("MobileWorkspaceProvider requires a signed-in mobile session.");
  const queryScope = useMemo<QueryScope>(
    () => [session.apiUrl, session.user.id, sessionScope],
    [session.apiUrl, session.user.id, sessionScope],
  );

  const directory = useMemo(() => {
    const freshFetch = session.apiUrl.startsWith("https://") ? freshDirectoryFetch() : undefined;
    return new RemoteTeamDirectoryClient({
      apiUrl: session.apiUrl,
      token: session.sessionToken,
      fetch,
      ...(freshFetch ? { freshFetch } : {}),
      hostKeys: trustedHostKeys(session.apiUrl, session.user.id),
      pairedHost: session.host,
      verifyHostKeySignature: verifyEd25519Base64Url,
    });
  }, [session.apiUrl, session.sessionToken, session.user.id, session.host]);
  const directRoomsClient = useMemo(
    () =>
      new DirectRoomsClient({
        requestBearer: (profile) =>
          directory.requestIntegrationBearer({
            audience: "rooms",
            ...(profile ? { profile } : {}),
          }),
        fetch,
      }),
    [directory],
  );
  useEffect(() => () => directRoomsClient.clearCache(), [directRoomsClient]);
  const connections = useRef(new Map<string, ServerConnectionHandle>());
  const [connectionWaits] = useState(() => new ConnectionWaits());
  useEffect(
    () => () => connectionWaits.dropAll(new Error(sourceText("error.remote.selectedServerOffline"))),
    [connectionWaits],
  );
  const loadGeneration = useRef(0);
  const directoryGeneration = useRef(0);
  const foreground = useAppForeground();
  const backgroundSendServers = useBackgroundSendServers();
  const [servers, setServers] = useState<MobileServer[]>([]);
  const hostBuilds = useRef(new Map<string, string>());
  const plannedRestarts = useMemo(
    () =>
      new PlannedRestartWindow(Date.now, (serverId) => {
        setServers((current) =>
          current.map((server) => (server.id === serverId ? { ...server, hostRestart: null } : server)),
        );
      }),
    [],
  );
  useEffect(() => () => plannedRestarts.dispose(), [plannedRestarts]);
  const [serverDirectoryState, setServerDirectoryState] = useState<MobileServerDirectoryState>("loading");
  const [serverDirectoryError, setServerDirectoryError] = useState<string | null>(null);
  const serversRef = useRef(servers);
  serversRef.current = servers;
  /** One timer for each server whose first attempt runs in the foreground: it ends the first connection state. */
  const firstConnectionTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const [sidebarByServer, setSidebarByServer] = useState<
    Record<string, { layout: SidebarLayoutSnapshot | null; error: string | null }>
  >({});
  const sidebarByServerRef = useRef(sidebarByServer);
  sidebarByServerRef.current = sidebarByServer;
  const applySidebarLayout = useCallback((serverId: string, layout: SidebarLayoutSnapshot) => {
    if (removedServers.current.has(serverId)) return;
    setSidebarByServer((current) => {
      const previous = current[serverId]?.layout;
      if (previous && previous.revision > layout.revision) return current;
      return { ...current, [serverId]: { layout, error: null } };
    });
  }, []);
  const [agents, setAgents] = useState<MobileAgent[]>([]);
  const agentsRef = useRef(agents);
  agentsRef.current = agents;
  // The parts that do not show the latest message get a list that a message does not change. A new
  // saved photo changes their pictures, so it gives a new list.
  const savedAvatars = useSyncExternalStore(subscribeSavedAgentAvatars, savedAgentAvatarCount);
  const directoryAgentsRef = useRef<{
    agents: readonly MobileAgent[];
    savedAvatars: number;
  }>({
    agents,
    savedAvatars,
  });
  if (directoryAgentsRef.current.savedAvatars !== savedAvatars)
    directoryAgentsRef.current = { agents: [...agents], savedAvatars };
  else if (directoryAgentsRef.current.agents !== agents)
    directoryAgentsRef.current = {
      agents: keepDirectoryAgents(directoryAgentsRef.current.agents, agents),
      savedAvatars,
    };
  const directoryAgents = directoryAgentsRef.current.agents;
  // Keep former agent IDs too, so leaving also removes cached chats of deleted agents.
  const serverAgentIds = useRef(new Map<string, Set<string>>());
  const removedServers = useRef(new Set<string>());
  const readRefresh = useMemo(() => createRemoteReadRefresh(), []);
  const serverCapabilities = useRef(new Map<string, readonly string[]>());
  const {
    serverOrder,
    defaultServerId,
    lastServerId,
    orderedServers,
    sortByPreference,
    reorderServers,
    rememberServer,
  } = useServerOrder(session.apiUrl, session.user.id, session.host?.hostId, servers);
  // The app opens on the server the user opened last, else on the first server of the list. The
  // directory corrects a saved server that is gone.
  const [activeServerId, setActiveServerId] = useState<string | null>(
    () => lastServerId ?? defaultServerId ?? serverOrder[0] ?? null,
  );
  const activeServerIdRef = useRef(activeServerId);
  activeServerIdRef.current = activeServerId;
  const conversationStore = useMemo(() => {
    let flushedAt = 0;
    return new MobileConversationStore((flush) => {
      const timer = setTimeout(
        () => {
          flushedAt = Date.now();
          flush();
        },
        Math.min(STREAM_FLUSH_MS, Math.max(0, flushedAt + STREAM_FLUSH_MS - Date.now())),
      );
      return () => clearTimeout(timer);
    });
  }, []);
  useEffect(() => () => conversationStore.dispose(), [conversationStore]);
  const workspaceCache = useMemo(() => {
    // In render, before the effects of the drawer and the cache read below, so the drawer values of
    // another account do not show and the first values of this one stay.
    startDrawerSnapshots(`${session.apiUrl}:${session.user.id}`);
    return createWorkspaceCache(`${session.apiUrl}:${session.user.id}`);
  }, [session.apiUrl, session.user.id]);
  // A new account must not keep the previous account's gone marks. The provider remounts, the store does not.
  const accountKey = `${session.apiUrl}:${session.user.id}`;
  const seenAccount = useRef<string | null>(null);
  if (seenAccount.current !== accountKey) {
    seenAccount.current = accountKey;
    sessionMarks.clear();
  }
  /** Servers whose task file this run has read. A save before that would replace the file with nothing. */
  const verifiedAgents = useRef(new Map<string, Set<string>>());
  const sessionsReady = useRef(new Set<string>());
  /** The last sealed task copy of each server. The save time is not part of it. */
  const sessionSignatures = useRef(new Map<string, string>());
  const prefetchSessionsRef = useRef<
    | ((
        serverId: string,
        agentIds: readonly string[],
        client: RemoteTeamTransportRef,
        context: ServerLoadContext,
      ) => Promise<void>)
    | null
  >(null);
  // The protocol, compact-rpc-v1 and Signal route of each server, so a new peer page connects in fewer
  // round trips. They go with the workspace cache: sign-out, session end and server removal delete them.
  const chatHistory = workspaceCache?.history;
  const peerHints = useMemo<PeerHintCache | null>(
    () =>
      workspaceCache && {
        read: (serverId) => workspaceCache.readHints(serverId),
        write: (serverId, hints) => {
          if (!removedServers.current.has(serverId))
            void workspaceCache.writeHints(serverId, hints).catch(() => undefined);
        },
      },
    [workspaceCache],
  );
  useEffect(() => {
    startDrawerSnapshots(`${session.apiUrl}:${session.user.id}`);
    return () => startDrawerSnapshots(null);
  }, [session.apiUrl, session.user.id]);
  /** The last agent list of each server, as the host sent it, for the phone's cache. */
  const cachedSummaries = useRef(new Map<string, RemoteAgent[]>());
  const hasWorkspace = useCallback((id: string) => cachedSummaries.current.has(id), []);
  /** Servers whose cache this run read, once each. */
  const restoredServers = useRef(new Map<string, object>());
  /**
   * The values of the last cache write of each server. A write with the same values is not done
   * again: it would make the same file with JSON, encryption and file writes for each server.
   */
  const persistedInputs = useRef(new Map<string, readonly unknown[]>());
  /** Servers shown from the cache whose connection did not register yet. */
  const quietStarts = useRef(new Set<string>());
  /**
   * The capabilities that the phone kept from the last connection of each server, until this run
   * checks them. Only the first workspace reads use them: the checks and the actions wait for the host.
   */
  const keptCapabilities = useRef(new Map<string, readonly string[]>());
  /** The server list that the phone keeps, as the account service last gave it. */
  const keptHosts = useRef<readonly RemoteTeamHost[] | null>(null);
  /** The account service gave the server list in this run, so the phone's copy no longer applies. */
  const directoryLoaded = useRef(false);
  const keepHosts = useCallback(
    (hosts: readonly RemoteTeamHost[]) => {
      if (keptHosts.current && JSON.stringify(keptHosts.current) === JSON.stringify(hosts)) return;
      keptHosts.current = hosts;
      void workspaceCache?.writeHosts(hosts).catch(() => undefined);
    },
    [workspaceCache],
  );
  const [liveState] = useState(() => new LiveWorkspaceStore());
  const preferenceStore = useMemo(
    () =>
      createWorkspacePreferences(session.apiUrl, session.user.id, {
        // The keychain that a locked phone can read (`locked-keychain.ts`), with the session.
        get: (key) => LockedKeychain.getItem(key),
        set: (key, value) => LockedKeychain.setItem(key, value),
      }),
    [session.apiUrl, session.user.id],
  );
  const [preferences, setPreferences] = useState<Record<string, RemoteWorkspacePreferences>>({});
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  /**
   * The hidden agents of each server that serves `agent-hidden-v1`. The host owns this list, and each
   * device of the server shows it. A server without the capability has no entry.
   */
  const [hostHidden, setHostHidden] = useState<Record<string, string[]>>({});
  /** The `avatarColor` of each agent, by server, from a host with `agent-colors-v1`. */
  const hostColors = useRef<Record<string, Readonly<Record<string, AvatarColor>>>>({});
  const hostHiddenRef = useRef(hostHidden);
  hostHiddenRef.current = hostHidden;
  // The local list stays: it is the only list of an older host, and an agent hidden on this phone
  // before the host had the capability stays hidden. The phone does not send it to the host.
  const localHiddenIds = (activeServerId ? preferences[activeServerId]?.hidden : null) ?? NO_IDS;
  const hostHiddenIds = (activeServerId ? hostHidden[activeServerId] : null) ?? NO_IDS;
  const hiddenAgentIds = useMemo(
    () =>
      hostHiddenIds.length === 0
        ? localHiddenIds
        : localHiddenIds.length === 0
          ? hostHiddenIds
          : [...new Set([...localHiddenIds, ...hostHiddenIds])],
    [localHiddenIds, hostHiddenIds],
  );
  /** The saved preferences with the host hidden lists added, for the views that leave out hidden chats. */
  const visiblePreferences = useMemo(() => {
    let next = preferences;
    for (const [serverId, ids] of Object.entries(hostHidden)) {
      const current = preferences[serverId];
      if (!current || ids.length === 0) continue;
      if (next === preferences) next = { ...preferences };
      next[serverId] = { ...current, hidden: [...new Set([...current.hidden, ...ids])] };
    }
    return next;
  }, [preferences, hostHidden]);
  /** Puts the whole hidden list of a host in place; null drops the list of a host without the capability. */
  const applyHostHidden = useCallback((serverId: string, hidden: readonly { agentId: string }[] | null) => {
    if (removedServers.current.has(serverId)) return;
    setHostHidden((current) => {
      if (hidden === null) {
        if (!(serverId in current)) return current;
        const next = { ...current };
        delete next[serverId];
        return next;
      }
      const ids = replaceEqualDeep(
        current[serverId],
        hidden.map((agent) => agent.agentId),
      );
      return ids === current[serverId] ? current : { ...current, [serverId]: ids };
    });
  }, []);
  /**
   * Puts the whole colour list of a host in place, and gives each agent of the host its colour. Null
   * drops the list of a host without the capability.
   */
  const applyHostColors = useCallback(
    (serverId: string, colors: readonly { agentId: string; color: AvatarColor }[] | null) => {
      if (removedServers.current.has(serverId)) return;
      const byAgent: Record<string, AvatarColor> = {};
      for (const entry of colors ?? []) byAgent[entry.agentId] = entry.color;
      if (colors === null) hostColors.current = withoutKeys(hostColors.current, new Set([serverId]));
      else hostColors.current = { ...hostColors.current, [serverId]: byAgent };
      setAgents((current) => {
        let changed = false;
        const next = current.map((agent) => {
          if (agent.serverId !== serverId) return agent;
          const avatarColor = byAgent[agent.id] ?? null;
          if (agent.avatarColor === avatarColor) return agent;
          changed = true;
          return { ...agent, avatarColor };
        });
        return changed ? next : current;
      });
    },
    [],
  );
  const pinnedAgentIds = (activeServerId ? preferences[activeServerId]?.pinned : null) ?? NO_IDS;
  const hiddenChannelIds = (activeServerId ? preferences[activeServerId]?.hiddenChannels : null) ?? NO_IDS;
  const pinnedChannelIds = (activeServerId ? preferences[activeServerId]?.pinnedChannels : null) ?? NO_IDS;
  const savedCollapsedSections = (activeServerId ? preferences[activeServerId]?.collapsedSections : null) ?? NO_IDS;
  const collapsedSectionIds = useMemo(() => new Set(savedCollapsedSections), [savedCollapsedSections]);
  const pinnedWorkflowIds = useMemo(() => {
    const pins: Record<string, readonly string[]> = {};
    for (const [serverId, saved] of Object.entries(preferences))
      if (saved.pinnedWorkflows?.length) pins[serverId] = saved.pinnedWorkflows;
    return pins;
  }, [preferences]);

  /**
   * Drops the local state of servers that this account no longer has: their waiting requests, cached
   * reads, agents, chats and live state. Their saved preferences stay; `forgetServer` clears them.
   */
  const dropServerState = useCallback(
    (serverIds: ReadonlySet<string>) => {
      if (!serverIds.size) return;
      deleteServerDrafts(serverIds);
      deleteServerSideQuestions(serverIds);
      const removedAgentIds = new Set<string>();
      for (const serverId of serverIds) {
        plannedRestarts.end(serverId);
        hostBuilds.current.delete(serverId);
        removedServers.current.add(serverId);
        clearTimeout(firstConnectionTimers.current.get(serverId));
        firstConnectionTimers.current.delete(serverId);
        deleteServerAvatars(serverId);
        forgetThreadSettlement(serverId);
        connectionWaits.drop(serverId, new Error(currentText().t("mobile.workspace.error.transportNotReady")));
        readRefresh.invalidate(serverId);
        for (const id of serverAgentIds.current.get(serverId) ?? []) removedAgentIds.add(id);
        serverAgentIds.current.delete(serverId);
        cachedSummaries.current.delete(serverId);
        keptCapabilities.current.delete(serverId);
        void workspaceCache?.remove(serverId).catch(() => undefined);
        persistedInputs.current.delete(serverId);
        verifiedAgents.current.delete(serverId);
        restoredServers.current.delete(serverId);
        sessionsReady.current.delete(serverId);
        sessionSignatures.current.delete(serverId);
        sessionMarks.forgetServer(serverId);
        queryClient.removeQueries({ queryKey: queryKeys.serverTasks(queryScope, serverId) });
        presenceSignatures.current.delete(serverId);
        for (const queryKey of [
          queryKeys.chatQueue(serverId),
          queryKeys.serverMembers(queryScope, serverId),
          queryKeys.serverInvites(queryScope, serverId),
          queryKeys.agentAvatar(queryScope, serverId),
          queryKeys.channelImage(queryScope, serverId),
          queryKeys.serverLogo(queryScope, serverId),
        ])
          queryClient.removeQueries({ queryKey });
      }
      forgetDrawerSnapshots(serverIds);
      forgetAgentBackdrops(serverIds);
      forgetHostPosters(serverIds);
      setSidebarByServer((current) => withoutKeys(current, serverIds));
      setHostHidden((current) => withoutKeys(current, serverIds));
      hostColors.current = withoutKeys(hostColors.current, serverIds);
      setAgents((current) => current.filter((agent) => !serverIds.has(agent.serverId)));
      for (const id of removedAgentIds) conversationStore.remove(id);
      liveState.update("unreadAgentIds", (current) => current.filter((id) => !removedAgentIds.has(id)));
      liveState.update("unreadCounts", (current) => withoutKeys(current, removedAgentIds));
      liveState.update("firstUnreadMessageIds", (current) => withoutKeys(current, removedAgentIds));
      liveState.update("activityByServer", (current) => withoutKeys(current, serverIds));
      liveState.update("backgroundWorkByServer", (current) => withoutKeys(current, serverIds));
      liveState.update("failedChatsByServer", (current) => withoutKeys(current, serverIds));
      liveState.update("contextByServer", (current) => withoutKeys(current, serverIds));
      liveState.update("mainMessageAtByServer", (current) => withoutKeys(current, serverIds));
      liveState.update("threadWaitsByServer", (current) => withoutKeys(current, serverIds));
      liveState.update("turnLinesByServer", (current) => withoutKeys(current, serverIds));
      liveState.update("approvalRequests", (current) => withoutKeys(current, serverIds));
      liveState.update("browserRequests", (current) => withoutKeys(current, serverIds));
      liveState.update("browserTabs", (current) => withoutKeys(current, serverIds));
      // A server that the user left does not come back with the next start.
      const kept = keptHosts.current;
      if (kept?.some((host) => serverIds.has(host.hostId)))
        keepHosts(kept.filter((host) => !serverIds.has(host.hostId)));
    },
    [
      connectionWaits,
      readRefresh,
      queryClient,
      queryScope,
      conversationStore,
      liveState,
      workspaceCache,
      keepHosts,
      plannedRestarts,
    ],
  );

  /**
   * Shows the servers of a list. `confirmed` is false for the list that the phone kept: it only
   * starts the connections early, and the list of the account service then drops and keeps.
   */
  const installHosts = useCallback(
    (hosts: readonly RemoteTeamHost[], confirmed = true) => {
      const available = new Set(hosts.map((host) => host.hostId));
      if (confirmed) {
        dropServerState(new Set(serversRef.current.filter((server) => !available.has(server.id)).map(({ id }) => id)));
        // Also the copies of servers that the account left while the app was closed.
        void workspaceCache?.retain([...available]).catch(() => undefined);
        retainAgentBackdrops([...available]);
        for (const host of hosts) removedServers.current.delete(host.hostId);
        keepHosts(hosts);
      }
      setServers((current) => {
        const previousServers = new Map(current.map((server) => [server.id, server]));
        return hosts.map((host) =>
          serverFromHost(host, serverKind(host.hostId, session.host?.hostId), previousServers.get(host.hostId)),
        );
      });
      setActiveServerId((current) =>
        hosts.some((host) => host.hostId === current)
          ? current
          : (sortByPreference(hosts.map((host) => ({ id: host.hostId })))[0]?.id ?? null),
      );
    },
    [dropServerState, session.host?.hostId, sortByPreference, workspaceCache, keepHosts],
  );

  const directoryRefresh = useMemo(
    () =>
      createRemoteAccountRefresh(() =>
        Effect.gen(function* () {
          const generation = ++directoryGeneration.current;
          setServerDirectoryState("loading");
          setServerDirectoryError(null);
          const hosts = yield* directory.listHosts().pipe(
            Effect.tapError((error) =>
              Effect.sync(() => {
                if (generation !== directoryGeneration.current) return;
                setServerDirectoryState("error");
                const text = currentText();
                setServerDirectoryError(
                  text.errorMessage(error, text.t("mobile.workspace.error.directoryUnavailable")),
                );
              }),
            ),
          );
          if (generation !== directoryGeneration.current) return;
          directoryLoaded.current = true;
          installHosts(hosts);
          setServerDirectoryState("ready");
        }),
      ),
    [directory, installHosts],
  );
  // At a start, the servers that the phone kept connect while the account service answers. The
  // account service still decides: its list drops a server that the account left, and each ticket
  // checks the membership. Each key must be the key that this phone trusts for the server.
  useEffect(() => {
    if (!workspaceCache) return;
    let current = true;
    const hostKeys = trustedHostKeys(session.apiUrl, session.user.id);
    void workspaceCache
      .readHosts()
      .then(async (cached) => {
        if (!cached?.length) return;
        const checked = await Promise.all(
          cached.map(async (host) => ((await hostKeys.get(host.hostId)) === host.devicePublicKey ? host : null)),
        );
        if (!current || directoryLoaded.current || serversRef.current.length > 0) return;
        keptHosts.current ??= cached;
        const trusted = checked.filter(
          (host): host is RemoteTeamHost => host !== null && !removedServers.current.has(host.hostId),
        );
        if (trusted.length > 0) installHosts(trusted, false);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [workspaceCache, session.apiUrl, session.user.id, installHosts]);
  const refreshHosts = useCallback(() => runTeamEffect(directoryRefresh.refresh(true)), [directoryRefresh]);
  const refreshMemberships = useCallback(() => {
    directoryGeneration.current += 1;
    directoryRefresh.invalidate();
    return runTeamEffect(directoryRefresh.refresh(true));
  }, [directoryRefresh]);

  useEffect(() => {
    return () => {
      directoryGeneration.current += 1;
      directoryRefresh.setActive(false);
    };
  }, [directoryRefresh]);

  const attachmentDownloads = useRef<Promise<void>>(Promise.resolve());
  const largeAttachmentDownloads = useRef<Promise<void>>(Promise.resolve());
  const request = useCallback(
    async <T,>(
      method: string,
      path: string,
      decode: (value: unknown) => T,
      body?: TeamProtocolV2Json,
      serverId = activeServerIdRef.current,
      upload?: RemoteFileUpload,
      onUploadProgress?: (fraction: number) => void,
      largeDownload?: RemoteLargeDownload,
      download?: RemoteDownloadWatch,
    ): Promise<T> => {
      if (serverId && foregroundRef.current) await connectionWaits.whenConnected(serverId);
      const client = serverId ? connections.current.get(serverId)?.client : null;
      if (!client || !foregroundRef.current || (serverId && removedServers.current.has(serverId)))
        throw new Error(currentText().t("mobile.workspace.error.transportNotReady"));
      return client.request(method, path, decode, body, upload, onUploadProgress, largeDownload, download);
    },
    [connectionWaits],
  );
  // The query of `AgentPhoto`, so the Live Activity and the photo share one transfer and one copy.
  // The Live Activity takes a data URL.
  const loadAgentAvatar = useCallback(
    (agentId: string, avatarUrl: string, serverId: string) =>
      queryClient
        .fetchQuery({
          queryKey: queryKeys.agentAvatar(queryScope, serverId, agentId, avatarUrl),
          queryFn: () => requestAgentAvatar(request, agentId, avatarUrl, serverId),
          staleTime: Infinity,
        })
        .then(agentAvatarDataUrl),
    [request, queryClient, queryScope],
  );
  const postLiveActivityAction = useCallback(
    (serverId: string, path: string, body: TeamProtocolV2Json) => request("POST", path, ignoreResponse, body, serverId),
    [request],
  );
  const supportsLiveActivityPush = useCallback(
    (serverId: string) => hasCapability(serverCapabilities.current, serverId, LIVE_ACTIVITY_PUSH_CAPABILITY),
    [],
  );
  const sideThreadOfTurn = useCallback(
    (serverId: string, agentId: string, turnId: string) =>
      taskTurnThread(queryClient, queryScope, serverId, agentId, turnId),
    [queryClient, queryScope],
  );
  const applyLiveActivityEvent = useLiveActivity({
    servers,
    activeServerId,
    agents: directoryAgents,
    liveState,
    foreground,
    post: postLiveActivityAction,
    loadAgentAvatar,
    supportsPush: supportsLiveActivityPush,
    sideThreadOfTurn,
  });
  // An iPhone and an Android phone register through capabilities of their own.
  const supportsPushNotifications = useCallback(
    (serverId: string) =>
      hasCapability(
        serverCapabilities.current,
        serverId,
        isAndroid ? ANDROID_PUSH_NOTIFICATIONS_CAPABILITY : PUSH_NOTIFICATIONS_CAPABILITY,
      ),
    [],
  );
  const supportsThreadNotifications = useCallback(
    (serverId: string) => hasCapability(serverCapabilities.current, serverId, PUSH_NOTIFICATION_THREADS_CAPABILITY),
    [],
  );
  usePushNotifications({
    servers,
    serversReady: serverDirectoryState === "ready",
    foreground,
    post: postLiveActivityAction,
    supportsPush: supportsPushNotifications,
    supportsThreads: supportsThreadNotifications,
  });
  /** The shared Team API requests, sent to one server. */
  const teamApi = useCallback(
    (serverId?: string, onUploadProgress?: (fraction: number) => void): TeamApiRequest =>
      (method, path, decode, body, upload) =>
        request(method, path, decode, body, serverId, upload, onUploadProgress),
    [request],
  );

  /**
   * The desktop apps' own servers (`local-servers-v1`), and the computer server of each server that one
   * of them runs beside it. Read while the computer server is online; kept for the session, so a server
   * whose computer went offline keeps its delete action and does not get the account's remove action.
   */
  const [localServerLinks, setLocalServerLinks] = useState<{
    computers: ReadonlySet<string>;
    parents: ReadonlyMap<string, string>;
  }>(() => ({ computers: new Set(), parents: new Map() }));
  const localServerLinksRef = useRef(localServerLinks);
  localServerLinksRef.current = localServerLinks;
  const linkLocalServers = useCallback((computerId: string, list: HostLocalServerList) => {
    setLocalServerLinks((current) => {
      const parents = new Map([...current.parents].filter(([, parentId]) => parentId !== computerId));
      for (const server of list.servers) parents.set(server.serverId, computerId);
      return { computers: new Set([...current.computers, computerId]), parents };
    });
  }, []);
  const onlineComputerIds = servers
    .filter(
      (server) =>
        server.role === "owner" &&
        showsOnline(server) &&
        hasCapability(serverCapabilities.current, server.id, LOCAL_SERVERS_CAPABILITY),
    )
    .map((server) => server.id)
    .join("\n");
  useEffect(() => {
    if (!onlineComputerIds) return;
    let active = true;
    for (const computerId of onlineComputerIds.split("\n"))
      void runTeamRequest(listHostLocalServers(teamApi(computerId))).then(
        (list) => {
          if (active) linkLocalServers(computerId, list);
        },
        () => undefined,
      );
    return () => {
      active = false;
    };
  }, [onlineComputerIds, teamApi, linkLocalServers]);

  /** The open channels of each server that the routine calendar last read its owners from. */
  const calendarChannels = useRef(new Map<string, string>());
  const channelStore = useMemo(
    () =>
      new MobileChannelStore(request, (serverId, channels) => {
        // The calendar leaves out archived channels. Message streaming also sends `channels-changed`,
        // so the calendar reloads only when the set of open channels changes: an archive, a restore,
        // a new channel or a deleted one.
        const open = channels
          .filter((channel) => !channel.archived)
          .map((channel) => channel.id)
          .sort()
          .join("\n");
        const previous = calendarChannels.current.get(serverId);
        calendarChannels.current.set(serverId, open);
        if (previous !== undefined && previous !== open)
          void queryClient.invalidateQueries({ queryKey: queryKeys.serverRoutines(queryScope, serverId) });
        const pinned = preferencesRef.current[serverId]?.pinnedChannels;
        if (!pinned?.length) return;
        const available = new Set(channels.map((channel) => channel.id));
        if (pinned.every((id) => available.has(id))) return;
        try {
          const saved = reconcileChannelPins(preferenceStore, serverId, channels);
          setPreferences((current) => ({ ...current, [serverId]: saved }));
        } catch (error) {
          showFailureAlert(
            error,
            "settings",
            currentText().t("mobile.workspace.alert.preferencesTitle"),
            currentText().t("mobile.workspace.alert.preferencesBody"),
          );
        }
      }),
    [request, preferenceStore, queryClient, queryScope],
  );
  useStatusWidget({ servers, agents: directoryAgents, liveState, channelStore });
  useEffect(() => () => channelStore.dispose(), [channelStore]);
  useEffect(() => channelStore.setActive(foreground), [channelStore, foreground]);
  useEffect(() => {
    channelStore.retainServers(servers.map((server) => server.id));
  }, [servers, channelStore]);

  const replaceServerAgents = useCallback(
    (serverId: string, summaries: RemoteAgent[], trusted = false) => {
      try {
        const saved = reconcileAgentPins(preferenceStore, serverId, summaries);
        // agents-changed arrives for each delivered message. Keep unchanged preferences and agents,
        // so the workspace context does not notify every consumer for each message.
        setPreferences((current) => {
          const next = replaceEqualDeep(current[serverId], saved);
          return next === current[serverId] ? current : { ...current, [serverId]: next };
        });
      } catch (error) {
        showFailureAlert(
          error,
          "settings",
          currentText().t("mobile.workspace.alert.preferencesTitle"),
          currentText().t("mobile.workspace.alert.preferencesBody"),
        );
      }
      const knownIds = serverAgentIds.current.get(serverId) ?? new Set<string>();
      // A host list is the agents that exist. A cache restore is not: a missing id there is only unread.
      if (trusted) {
        const nextIds = new Set(summaries.map((agent) => agent.id));
        verifiedAgents.current.set(serverId, nextIds);
        void chatHistory?.retainAgents(serverId, [...nextIds]);
        for (const agentId of knownIds) {
          if (nextIds.has(agentId)) continue;
          if (conversationStore.freshness(agentId) !== "gone") conversationStore.lose(agentId);
          if (sessionMarks.isListGone(serverId, agentId)) continue;
          const listKey = queryKeys.agentTasks(queryScope, serverId, agentId);
          const taskIds = queryClient.getQueryData<AgentTasksSnapshot>(listKey)?.tasks.map((task) => task.id) ?? [];
          sessionMarks.loseList(serverId, agentId, taskIds);
          queueMicrotask(() => {
            queryClient.removeQueries({ queryKey: listKey, exact: true });
            for (const taskId of taskIds)
              queryClient.removeQueries({
                queryKey: queryKeys.agentTaskConversation(queryScope, serverId, taskId),
                exact: true,
              });
          });
        }
      }
      for (const agent of summaries) knownIds.add(agent.id);
      serverAgentIds.current.set(serverId, knownIds);
      cachedSummaries.current.set(serverId, summaries);
      setAgents((current) => {
        const previous = new Map(
          current.filter((agent) => agent.serverId === serverId).map((agent) => [agent.id, agent]),
        );
        const next = [
          ...current.filter((agent) => agent.serverId !== serverId),
          ...summaries.map((agent) =>
            replaceEqualDeep(
              previous.get(agent.id),
              projectAgent(serverId, agent, hostColors.current[serverId]?.[agent.id] ?? null),
            ),
          ),
        ];
        return next.length === current.length && next.every((agent, index) => agent === current[index])
          ? current
          : next;
      });
    },
    [preferenceStore, conversationStore, queryClient, queryScope, chatHistory],
  );

  /** The count of pin changes of this phone for each server, so a slow host answer cannot undo a newer one. */
  const pinChanges = useRef(new Map<string, number>());
  /**
   * Shows the pins that the host keeps for all devices of the user (`sidebar-pins-v1`). `change` is the
   * pin change of this phone that the list answers; a newer change keeps its own list.
   */
  const applyHostSidebarPins = useCallback(
    (serverId: string, items: readonly SidebarPin[], change = pinChanges.current.get(serverId) ?? 0) => {
      if ((pinChanges.current.get(serverId) ?? 0) !== change) return;
      try {
        const next = withHostSidebarPins(preferenceStore.read(serverId), items);
        preferenceStore.write(serverId, next);
        setPreferences((current) => ({ ...current, [serverId]: next }));
      } catch {
        // The pins of this phone stay until the next list from the host.
      }
    },
    [preferenceStore],
  );
  /**
   * Sends the pins of this phone to a host that keeps them. The change stays pending until the host
   * takes it, also after a restart of the app. Before the first read from the host, the pins stay on
   * this phone; that read saves them on the host when the user has no list there.
   */
  const pushSidebarPins = useCallback(
    (serverId: string) => {
      const current = preferenceStore.read(serverId);
      // A list from the host is in `pinOrder`, so the host keeps the pins.
      if (!current.pinOrder) return;
      const change = (pinChanges.current.get(serverId) ?? 0) + 1;
      pinChanges.current.set(serverId, change);
      if (!current.pinsPending) {
        // In the state too: an event of another device does not replace the change while it is sent.
        const pending = { ...current, pinsPending: true };
        preferenceStore.write(serverId, pending);
        setPreferences((saved) => ({ ...saved, [serverId]: pending }));
      }
      // Before the connect, the change stays pending, and the connect sends it first.
      if (!hasCapability(serverCapabilities.current, serverId, SIDEBAR_PINS_CAPABILITY)) return;
      void runTeamEffect(setSidebarPins(teamApi(serverId), phoneSidebarPins(current)))
        .then((snapshot) => applyHostSidebarPins(serverId, snapshot.items, change))
        .catch(() => undefined);
    },
    [preferenceStore, teamApi, applyHostSidebarPins],
  );
  /**
   * Brings the pins of a server in line with its host after each connect. A pending change of this
   * phone goes first. With no list on the host, the pins of this phone become the list.
   */
  const syncSidebarPins = useCallback(
    async (serverId: string, request: TeamApiRequest) => {
      const current = preferenceStore.read(serverId);
      if (current.pinsPending && current.pinOrder) {
        pushSidebarPins(serverId);
        return;
      }
      const change = pinChanges.current.get(serverId) ?? 0;
      const snapshot = await runTeamEffect(readSidebarPins(request));
      const local = phoneSidebarPins(current);
      const kept =
        snapshot.updatedAt === null && local.length > 0
          ? await runTeamEffect(seedSidebarPins(request, local))
          : snapshot;
      applyHostSidebarPins(serverId, kept.items, change);
    },
    [preferenceStore, pushSidebarPins, applyHostSidebarPins],
  );

  /** Reads where the host puts each chat of the user, and seeds it once from this phone's snoozes. */
  const syncThreadSettlement = useCallback(async (serverId: string, request: TeamApiRequest) => {
    const snapshot = await runTeamEffect(readThreadSettlement(request));
    const seed = snapshot.updatedAt === null ? localSnoozeSeed(serverId, useChatListView.getState().snoozes) : [];
    receiveThreadSettlement(
      serverId,
      seed.length > 0 ? await runTeamEffect(seedThreadSettlement(request, { patches: seed })) : snapshot,
    );
  }, []);
  // A change from a list or a menu goes to the host of its server.
  useEffect(() => {
    setThreadSettlementSender((serverId, patches) =>
      hasCapability(serverCapabilities.current, serverId, THREAD_SETTLEMENT_CAPABILITY)
        ? runTeamEffect(updateThreadSettlement(teamApi(serverId), { patches }))
        : Promise.reject(new Error(currentText().t("error.team.threadSettlementUnsupported"))),
    );
    return () => setThreadSettlementSender(null);
  }, [teamApi]);

  // The in-memory store uses agent IDs. Do not copy a window across two servers that
  // report the same ID, for example when a host was restored onto another server.
  const unambiguousMainChat = useCallback(
    (serverId: string, agentId: string) =>
      !agentsRef.current.some((agent) => agent.id === agentId && agent.serverId !== serverId),
    [],
  );
  const savedMainEntries = useRef(new WeakSet<object>());
  const persistMainHistory = useCallback(
    (serverId: string, agentId: string) => {
      if (!chatHistory || removedServers.current.has(serverId) || !unambiguousMainChat(serverId, agentId)) return;
      const entry = conversationStore.get(agentId);
      if (!entry || savedMainEntries.current.has(entry)) return;
      const page = conversationStore.cachedPage(agentId, false);
      if (!page) return;
      savedMainEntries.current.add(entry);
      void chatHistory
        .write(
          [serverId, agentId],
          page,
          () => !removedServers.current.has(serverId) && conversationStore.get(agentId) === entry,
        )
        .then((saved) => {
          if (!saved) savedMainEntries.current.delete(entry);
        });
    },
    [chatHistory, conversationStore, unambiguousMainChat],
  );
  const restoreConversation = useCallback(
    async (agentId: string, serverId: string) => {
      if (!workspaceCache?.history || conversationStore.get(agentId) || !conversationStore.isObserved(agentId)) return;
      const current = () =>
        !removedServers.current.has(serverId) &&
        (verifiedAgents.current.get(serverId)?.has(agentId) ?? true) &&
        unambiguousMainChat(serverId, agentId) &&
        conversationStore.isObserved(agentId);
      if (!current()) return;
      const page = await workspaceCache.readMainHistory(serverId, agentId);
      if (page && current()) conversationStore.restore(page);
    },
    [workspaceCache, conversationStore, unambiguousMainChat],
  );
  const restoreTaskConversation = useCallback(
    async ({ agentId, taskId }: AgentTaskInput, serverId: string) => {
      if (!workspaceCache?.history) return;
      await restoreTaskPage(
        queryClient,
        queryScope,
        serverId,
        agentId,
        taskId,
        () => workspaceCache.readTaskHistory(serverId, agentId, taskId),
        () => !removedServers.current.has(serverId),
      );
    },
    [workspaceCache, queryClient, queryScope],
  );

  /** Saves what the phone shows for a server, so the next start shows it before the connection. */
  const persistServer = useCallback(
    (serverId: string) => {
      const agents = cachedSummaries.current.get(serverId);
      if (!workspaceCache || !agents || removedServers.current.has(serverId)) return;
      if (chatHistory) for (const agent of agents) persistMainHistory(serverId, agent.id);
      const capabilities = serverCapabilities.current.get(serverId) ?? keptCapabilities.current.get(serverId) ?? null;
      // Each store gives a new object when its data changes, so the same objects give the same file.
      const inputs = [
        agents,
        hostHiddenRef.current[serverId],
        hostColors.current[serverId],
        sidebarByServerRef.current[serverId]?.layout,
        capabilities,
        drawerSnapshot(serverId),
        channelStore.peek(serverId),
        ...(chatHistory ? [] : agents.map((agent) => conversationStore.get(agent.id))),
      ];
      const previous = persistedInputs.current.get(serverId);
      if (previous?.length === inputs.length && previous.every((input, index) => input === inputs[index])) return;
      persistedInputs.current.set(serverId, inputs);
      void workspaceCache
        .write(serverId, {
          agents,
          hidden: hostHiddenRef.current[serverId] ?? null,
          colors: colorList(hostColors.current[serverId]),
          sidebar: sidebarByServerRef.current[serverId]?.layout ?? null,
          conversations: chatHistory ? [] : agents.flatMap((agent) => conversationStore.cachedPage(agent.id) ?? []),
          capabilities,
          drawer: drawerSnapshot(serverId),
          channels: channelStore.cachedChannels(serverId),
        })
        .catch(() => false)
        .then((written) => {
          // With no key or after a failure, the next save writes the file again.
          if (!written && persistedInputs.current.get(serverId) === inputs) persistedInputs.current.delete(serverId);
        });
    },
    [workspaceCache, conversationStore, channelStore, chatHistory, persistMainHistory],
  );
  /** Seals the task lists and pages. Skips a server whose file has not been read yet. */
  const persistSessions = useCallback(
    (serverId: string) => {
      if (!workspaceCache || removedServers.current.has(serverId) || !sessionsReady.current.has(serverId)) return;
      const copy = collectSessions(queryClient, queryScope, serverId, !chatHistory);
      const signature = sessionSignature(copy);
      if (sessionSignatures.current.get(serverId) === signature) return;
      sessionSignatures.current.set(serverId, signature);
      void workspaceCache
        .writeSessions(serverId, copy)
        .catch(() => false)
        .then((written) => {
          if (!written && sessionSignatures.current.get(serverId) === signature)
            sessionSignatures.current.delete(serverId);
        });
    },
    [workspaceCache, queryClient, queryScope, chatHistory],
  );
  const persistTaskHistory = useCallback(
    (serverId: string, taskId: string, page: ConversationSnapshot) => {
      const key = queryKeys.agentTaskConversation(queryScope, serverId, taskId);
      const current = () =>
        !removedServers.current.has(serverId) &&
        !sessionMarks.isListGone(serverId, page.agentId) &&
        sessionMarks.page(serverId, taskId) !== "gone" &&
        queryClient.getQueryData(key) === page;
      if (current()) void chatHistory?.write([serverId, page.agentId, taskId], page, current);
    },
    [chatHistory, queryClient, queryScope],
  );
  const retainTaskHistory = useCallback(
    (serverId: string, list: AgentTasksSnapshot) => {
      // A capped host list may omit existing tasks. Only a complete list can prove deletion.
      if (list.tasks.length >= INPUT_LIMITS.agentTasks) chatHistory?.allowUnlistedTasks(serverId, list.agentId);
      else
        void chatHistory?.retainTasks(
          serverId,
          list.agentId,
          list.tasks.map(({ id }) => id),
        );
    },
    [chatHistory],
  );
  useEffect(() => {
    const pending = new Map<string, ReturnType<typeof setTimeout>>();
    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      const [kind, api, user, sessionId, id, part] = event.query.queryKey;
      if (
        kind !== "server-tasks" ||
        api !== queryScope[0] ||
        user !== queryScope[1] ||
        sessionId !== queryScope[2] ||
        typeof id !== "string" ||
        (part !== "agent" && part !== "task")
      )
        return;
      if (chatHistory && event.type === "updated" && event.action.type === "success" && !event.action.manual) {
        const key = event.query.queryKey.at(-1);
        const data = event.query.state.data;
        if (typeof key === "string" && part === "task" && isConversationSnapshot(data))
          persistTaskHistory(id, key, data);
        if (part === "agent" && isAgentTasksSnapshot(data)) retainTaskHistory(id, data);
      }
      // Query garbage collection is local. Only a host refusal or removal must replace the file at once.
      if (event.type === "removed") {
        const key = event.query.queryKey.at(-1);
        if (
          typeof key === "string" &&
          (part === "agent" ? sessionMarks.isListGone(id, key) : sessionMarks.page(id, key) === "gone")
        )
          persistSessions(id);
        return;
      }
      // A confirmed message deletion invalidates the page before the replacement read.
      if (event.type === "updated" && event.action.type === "invalidate" && part === "task") {
        persistSessions(id);
        return;
      }
      // A reconnect can populate many lists in one burst. Seal one copy for that server.
      if (event.type === "updated" && event.action.type === "success" && !pending.has(id)) {
        pending.set(
          id,
          setTimeout(() => {
            pending.delete(id);
            persistSessions(id);
          }, 500),
        );
      }
    });
    return () => {
      unsubscribe();
      for (const timer of pending.values()) clearTimeout(timer);
    };
  }, [queryClient, queryScope, persistSessions, chatHistory, persistTaskHistory, retainTaskHistory]);
  // The first time a server is listed in this run, it shows what the phone kept, until its own reads
  // replace it. Its first attempt is then quiet, as a return to the app.
  useEffect(() => {
    if (!workspaceCache) return;
    // The active server reads first, and the others one at a time after it. Each file can be some
    // megabytes of JSON, and parallel reads would hold the JS thread while home first shows.
    const activeId = activeServerIdRef.current;
    const pending = servers
      .map(({ id }) => id)
      .filter((id) => !restoredServers.current.has(id))
      .sort((a, b) => Number(b === activeId) - Number(a === activeId));
    let previousRead: Promise<unknown> = Promise.resolve();
    for (const id of pending) {
      const restore = {};
      restoredServers.current.set(id, restore);
      previousRead = previousRead
        .then(() => workspaceCache.read(id))
        .then(async (cached) => {
          if (removedServers.current.has(id) || restoredServers.current.get(id) !== restore) return;
          if (cached) {
            // A connection that checked its capabilities in this run uses its own.
            if (cached.capabilities) keptCapabilities.current.set(id, cached.capabilities);
            if (cached.drawer) restoreDrawerSnapshot(id, cached.drawer);
            if (!cachedSummaries.current.has(id)) {
              if (cached.hidden)
                applyHostHidden(
                  id,
                  cached.hidden.map((agentId) => ({ agentId })),
                );
              if (cached.colors) applyHostColors(id, cached.colors);
              if (cached.sidebar) applySidebarLayout(id, cached.sidebar);
              replaceServerAgents(id, cached.agents);
              for (const page of cached.conversations) conversationStore.restore(page);
              if (cached.channels && cached.capabilities)
                channelStore.restore(id, cached.capabilities, cached.channels.channels, cached.channels.pages);
              const connection = connections.current.get(id);
              if (connection) connection.quietStart();
              else quietStarts.current.add(id);
            }
          }
          // After the server file, one task file. A save before this read would replace it with nothing.
          try {
            const saved = await workspaceCache.readSessions(id);
            if (removedServers.current.has(id) || restoredServers.current.get(id) !== restore) return;
            const allowed = verifiedAgents.current.get(id);
            if (saved)
              hydrateSessions(
                queryClient,
                queryScope,
                id,
                allowed ? { ...saved, lists: saved.lists.filter((list) => allowed.has(list.agentId)) } : saved,
              );
            sessionsReady.current.add(id);
            persistSessions(id);
          } catch {
            // Leave the server out of sessionsReady so a later save cannot replace a file we did not read.
          }
        })
        .catch(() => undefined);
    }
  }, [
    servers,
    workspaceCache,
    persistSessions,
    applyHostHidden,
    applyHostColors,
    applySidebarLayout,
    replaceServerAgents,
    conversationStore,
    channelStore,
    queryClient,
    queryScope,
  ]);

  /** The reads of loaded open requests that a latest page left out. A change during a read reads it again. */
  const openExchangeReads = useRef(new Map<string, { again: boolean }>());
  const refreshOpenExchanges = useCallback(
    (agentId: string, serverId = activeServerIdRef.current) => {
      for (const messageId of conversationStore.openExchangesBeforeLatest(agentId)) {
        const key = `${agentId}\0${messageId}`;
        const running = openExchangeReads.current.get(key);
        if (running) {
          running.again = true;
          continue;
        }
        const read = { again: true };
        openExchangeReads.current.set(key, read);
        const generation = loadGeneration.current;
        const isCurrent = () =>
          generation === loadGeneration.current && Boolean(serverId) && !removedServers.current.has(serverId ?? "");
        void (async () => {
          try {
            while (read.again && isCurrent()) {
              read.again = false;
              // The page around the request holds its whole turn at least, with the request as the host has it.
              const page = await request(
                "GET",
                `${TEAM_API_ROUTES.agent.conversationPage(agentId)}?limit=1&around=${encodeURIComponent(messageId)}`,
                decodeConversationPage,
                undefined,
                serverId,
              );
              if (isCurrent() && page.agentId === agentId) conversationStore.replaceMessage(page, messageId);
            }
          } finally {
            // In the same step as the last check, so a later page starts a new read and is not lost.
            openExchangeReads.current.delete(key);
          }
        })()
          // The next latest page reads it again.
          .catch(() => undefined);
      }
    },
    [request, conversationStore],
  );
  const loadConversation = useCallback(
    async (agentId: string, serverId = activeServerIdRef.current, refresh = false, attach = false) => {
      const generation = loadGeneration.current;
      const isCurrent = () =>
        generation === loadGeneration.current && Boolean(serverId) && !removedServers.current.has(serverId ?? "");
      // Sent before the full page, so a slow connection shows the newest messages while the rest arrives.
      if (
        serverId &&
        conversationStore.wantsPreview(agentId) &&
        hostGivesPreviews(serverCapabilities.current.get(serverId))
      )
        void settledPreview(() =>
          request("GET", conversationPreviewPath(agentId, previewBytes()), decodeConversationPage, undefined, serverId),
        ).then((preview) => {
          if (preview?.agentId === agentId && isCurrent()) conversationStore.applyPreview(preview);
        });
      const page = await conversationStore.loadLatest(
        agentId,
        () =>
          readLatestPage(
            () =>
              request(
                "GET",
                `${TEAM_API_ROUTES.agent.conversationPage(agentId)}?limit=50`,
                decodeConversationPage,
                undefined,
                serverId,
              ),
            () => {
              if (isCurrent() && serverId) {
                conversationStore.lose(agentId);
                void chatHistory?.remove([serverId, agentId]);
                persistServer(serverId);
              }
            },
          ),
        isCurrent,
        refresh,
        attach,
      );
      if (isCurrent() && serverId) persistMainHistory(serverId, agentId);
      refreshOpenExchanges(agentId, serverId);
      return page;
    },
    [request, conversationStore, refreshOpenExchanges, persistServer, chatHistory, persistMainHistory],
  );
  // A stable function: an open chat reloads its history when this changes.
  const loadLatestMessages = useCallback(
    async (agentId: string, serverId?: string) => {
      await loadConversation(agentId, serverId, true, true);
    },
    [loadConversation],
  );
  const loadConversationAround = useCallback(
    async (agentId: string, messageId: string, serverId = activeServerIdRef.current) => {
      const generation = loadGeneration.current;
      // A query parameter never reaches the JSON adapters. A host that does not know `around` sends the
      // latest page, which does not hold an older message, so the chat then opens at the latest message.
      const page = await request(
        "GET",
        `${TEAM_API_ROUTES.agent.conversationPage(agentId)}?limit=50&around=${encodeURIComponent(messageId)}`,
        decodeConversationPage,
        undefined,
        serverId,
      );
      if (page.agentId !== agentId) throw new Error("The server returned a page for another conversation.");
      const current =
        generation === loadGeneration.current && Boolean(serverId) && !removedServers.current.has(serverId ?? "");
      if (!current || !page.messages.some((message) => message.id === messageId)) return false;
      conversationStore.applyAround(page);
      return true;
    },
    [request, conversationStore],
  );
  const loadOlderMessages = useCallback(
    async (agentId: string, serverId = activeServerIdRef.current) => {
      const generation = loadGeneration.current;
      await conversationStore.loadOlder(
        agentId,
        (cursor) =>
          request(
            "GET",
            `${TEAM_API_ROUTES.agent.conversationPage(agentId)}?limit=50&before=${encodeURIComponent(cursor ?? "")}`,
            decodeConversationPage,
            undefined,
            serverId,
          ),
        () => generation === loadGeneration.current && Boolean(serverId) && !removedServers.current.has(serverId ?? ""),
      );
    },
    [request, conversationStore],
  );

  const {
    applyConversationReads,
    refreshConversationReads,
    markAgentRead,
    markAgentUnreadFrom,
    markAllRead,
    markAgentsRead,
  } = useConversationReads({
    liveState,
    readRefresh,
    request,
    loadConversation,
    conversationStore,
    loadGeneration,
    removedServers,
    capabilities: serverCapabilities.current,
    activeServerId: activeServerIdRef,
    agents: agentsRef,
  });

  /**
   * Reads the latest page of each open chat of `agentIds`, one at a time, then saves the server's copy.
   * The server is usable before this ends. A lost connection stops the reads, and the next attempt
   * reads them again. A closed chat that is not up to date reads its page when it opens. The phone's
   * copy can hold every chat that the user opened, and a read of each one on each connect held the
   * replies to the user's own requests on the ordered rpc channel for tens of seconds (#5091).
   */
  const loadOpenChats = useCallback(
    (serverId: string, agentIds: string[], client: RemoteTeamTransportRef, context: ServerLoadContext) => {
      const open = agentIds.filter((agentId) => conversationStore.isObserved(agentId));
      void (async () => {
        for (const agentId of open) {
          if (!context.isCurrent()) return;
          // A chat that the user closed during the loop loads when it opens again.
          if (!conversationStore.get(agentId) || !conversationStore.isObserved(agentId)) continue;
          await conversationStore
            .loadLatest(
              agentId,
              () =>
                readLatestPage(
                  () =>
                    client.request(
                      "GET",
                      `${TEAM_API_ROUTES.agent.conversationPage(agentId)}?limit=50`,
                      decodeConversationPage,
                    ),
                  () => {
                    if (context.isCurrent()) {
                      conversationStore.lose(agentId);
                      void chatHistory?.remove([serverId, agentId]);
                      persistServer(serverId);
                    }
                  },
                ),
              context.isCurrent,
              true,
            )
            .catch(() => undefined);
        }
        if (!context.isCurrent()) return;
        await prefetchSessionsRef.current?.(serverId, agentIds, client, context);
        if (!context.isCurrent()) return;
        persistServer(serverId);
        persistSessions(serverId);
      })();
    },
    [conversationStore, persistServer, persistSessions, chatHistory],
  );

  const loadServer = useCallback(
    async (serverId: string, publicKey: string, client: RemoteTeamTransportRef, context: ServerLoadContext) => {
      // Runtime events and snapshots own activity; workspace reads must preserve it.
      context.stage = "preferences";
      const saved = preferenceStore.read(serverId);
      setPreferences((current) => ({ ...current, [serverId]: saved }));
      context.stage = "connection";
      const { kept } = await client.connect(serverId, publicKey, context.timing);
      if (!context.isCurrent()) return;
      context.connectedAt = Date.now();
      context.stage = "compatibility";
      // A host of protocol 10 answers the first read as protocol 9, so the read can ask again.
      const compatibilityRead = readTeamHostCompatibility(
        () => client.request("GET", TEAM_API_ROUTES.compatibility, (value) => value),
        TEAM_WEB_CLIENT_PROTOCOL,
      );
      // At a return, the connection from before the background stays, and its event stream
      // delivered every event or reset, which asks for a full load. The compatibility read checks
      // the path; a dead path fails it, and the next attempt loads all.
      if (context.check && kept) {
        const { support, negotiated } = await compatibilityRead;
        if (!context.isCurrent()) return;
        if (!negotiated.update) noteConnectionReport(context, support.capabilities);
        context.timing.stagesMs.reads = Date.now() - context.connectedAt;
        // The background stopped the chat reads that were running, and an open chat reads its page again.
        loadOpenChats(
          serverId,
          agentsRef.current.filter((agent) => agent.serverId === serverId).map((agent) => agent.id),
          client,
          context,
        );
        return;
      }
      // Events sent while the connection was down are lost, so open chats read their page again.
      conversationStore.markStale();
      sessionMarks.unconfirmServer(serverId);
      // On a reconnect the capabilities of the last connection are known, and at a start those that
      // the phone kept, so the workspace reads go out with the compatibility read and do not wait one
      // more round trip. Apply those results only after the check.
      const known = serverCapabilities.current.get(serverId) ?? keptCapabilities.current.get(serverId);
      const loadReads = () =>
        runTeamEffect(
          readRefresh.refresh(
            serverId,
            () =>
              Effect.tryPromise(() =>
                client.request("GET", TEAM_API_ROUTES.agents.conversationReads, decodeConversationReads),
              ),
            applyConversationReads,
            () => context.isCurrent() && !removedServers.current.has(serverId),
          ),
        );
      const early = known ? { capabilities: known, reads: startWorkspaceReads(client, known) } : null;
      const { support: compatibility, negotiated } = await compatibilityRead;
      if (!context.isCurrent()) return;
      hostBuilds.current.set(serverId, compatibility.appVersion);
      if (!plannedRestarts.onBuild(serverId, compatibility.appVersion))
        setServers((current) =>
          current.map((server) => (server.id === serverId ? { ...server, hostRestart: null } : server)),
        );
      else {
        const memberUpdate = compatibility.capabilities.includes(HOST_MEMBER_UPDATE_CAPABILITY);
        const role = serversRef.current.find((server) => server.id === serverId)?.role;
        const adminUpdate =
          role !== undefined && role !== "member" && compatibility.capabilities.includes(HOST_UPDATE_CAPABILITY);
        if (memberUpdate || adminUpdate) {
          const path = memberUpdate ? HOST_MEMBER_UPDATE_ROUTES.status : HOST_UPDATE_ROUTES.status;
          void client
            .request("POST", path, decodeHostUpdateStatus, {})
            .then((status) => {
              if (context.isCurrent() && !plannedRestarts.onReleaseVersion(serverId, status.currentVersion))
                setServers((current) =>
                  current.map((server) => (server.id === serverId ? { ...server, hostRestart: null } : server)),
                );
            })
            .catch(() => undefined);
        }
      }
      supportLog.add(
        "info",
        "connection",
        `${serverId} host Pokebots ${compatibility.appVersion}, protocol ${compatibility.protocol.minimum}-${compatibility.protocol.maximum}, capabilities: ${compatibility.capabilities.join(" ")}`,
      );
      // The host range is compared with the protocols that this app speaks, so a host that raised its
      // minimum still connects, and the side that is too old is named.
      if (negotiated.update === "client_update_required") {
        throw new Error(sourceText("error.remote.mobileUpdateRequired"));
      }
      if (negotiated.update === "host_update_required") {
        throw new Error(sourceText("error.team.hostUpdateRequired"));
      }
      // A server in safe mode answers only with the reason. Each member sees it.
      if (compatibility.capabilities.includes(SERVER_SAFE_MODE_CAPABILITY)) {
        const reason = await client
          .request("GET", SERVER_SAFE_MODE_ROUTES.reason, decodeServerSafeModeReason)
          .catch(() => null);
        throw new Error(
          reason === null
            ? sourceText("error.team.serverSafeMode")
            : sourceText(
                reason.reason === "newer_database"
                  ? "error.team.serverSafeModeNewerDatabase"
                  : "error.team.serverSafeModeStartFailed",
                { version: reason.appVersion },
              ),
        );
      }
      serverCapabilities.current.set(serverId, compatibility.capabilities);
      channelStore.configure(serverId, compatibility.capabilities);
      // The pins do not hold the connection. Until the host answers, and when it cannot, the pins of
      // this phone stay.
      if (compatibility.capabilities.includes(SIDEBAR_PINS_CAPABILITY))
        void syncSidebarPins(serverId, (method, path, decode, body) =>
          client.request(method, path, decode, body),
        ).catch(() => undefined);
      // Where the host puts each chat, read at each connect: a change made while the phone was away
      // shows now. The first read on a host with no states takes this phone's snoozes. A host without
      // the capability, such as an older one, keeps the phone's own snoozes and "Done".
      setArchivedSettled(serverId, compatibility.capabilities.includes(THREAD_SETTLEMENT_ARCHIVED_CAPABILITY));
      if (compatibility.capabilities.includes(THREAD_SETTLEMENT_CAPABILITY))
        void syncThreadSettlement(serverId, (method, path, decode, body) =>
          client.request(method, path, decode, body),
        ).catch(() => undefined);
      else forgetThreadSettlement(serverId);
      refreshTaskLists(queryClient, queryScope, serverId);
      // Open task pages read again. A page that nobody is looking at waits until it opens or the prefetch.
      if (compatibility.capabilities.includes(AGENT_TASKS_CAPABILITY))
        void queryClient.invalidateQueries({
          queryKey: [...queryKeys.serverTasks(queryScope, serverId), "task"],
          refetchType: "active",
        });
      void channelStore.refresh(serverId);
      if (supportsBrowserView(compatibility.capabilities)) {
        // The tabs only add the browser button. A host that cannot list them still loads.
        void client
          .request("GET", TEAM_API_ROUTES.browser.tabs, decodeMobileBrowserTabs)
          .then((tabs) => {
            if (!context.isCurrent()) return;
            liveState.update("browserTabs", (current) => ({
              ...current,
              [serverId]: { tabs, activeTabId: current[serverId]?.activeTabId ?? null },
            }));
          })
          .catch(() => undefined);
      }
      // A host that changed its capabilities, such as after an update, gets the reads that they select.
      const reads =
        early && sameCapabilities(early.capabilities, compatibility.capabilities)
          ? early.reads
          : startWorkspaceReads(client, compatibility.capabilities);
      context.stage = "agents";
      const [summaries, hiddenAgents] = await Promise.all([reads.agents, reads.hidden]);
      if (!context.isCurrent()) return;
      if (hiddenAgents !== undefined) applyHostHidden(serverId, hiddenAgents);
      replaceServerAgents(serverId, summaries, true);
      context.timing.stagesMs.reads = Date.now() - context.connectedAt;

      // Optional workspace data updates independently of chat history and outgoing messages.
      void loadReads().catch(() => undefined);
      void readHostAgentColors(
        (method, path, decode, body) => client.request(method, path, decode, body),
        compatibility.capabilities,
      )
        .then((colors) => {
          if (context.isCurrent() && colors !== undefined) {
            applyHostColors(serverId, colors);
            persistServer(serverId);
          }
        })
        .catch(() => undefined);
      const sections = compatibility.capabilities.includes(SIDEBAR_FOLDERS_CAPABILITY)
        ? client.request("POST", SIDEBAR_FOLDERS_ROUTES.read, decodeSidebarLayout, {})
        : compatibility.capabilities.includes(SIDEBAR_LAYOUT_CAPABILITY)
          ? client.request("GET", TEAM_API_ROUTES.sidebarLayout.state, decodeSidebarLayout)
          : null;
      if (sections) {
        void sections.then(
          (layout) => {
            if (context.isCurrent()) applySidebarLayout(serverId, layout);
          },
          (error: unknown) => {
            if (!context.isCurrent()) return;
            const text = currentText();
            const message = text.errorMessage(error, text.t("mobile.workspace.error.sectionsLoadFailed"));
            setSidebarByServer((current) => ({
              ...current,
              [serverId]: { layout: current[serverId]?.layout ?? null, error: message },
            }));
          },
        );
      } else {
        setSidebarByServer((current) => ({ ...current, [serverId]: { layout: null, error: null } }));
      }
      // The server is usable now, so the reconnect status does not wait for the open chats.
      loadOpenChats(
        serverId,
        summaries.map((agent) => agent.id),
        client,
        context,
      );
      noteConnectionReport(context, compatibility.capabilities);
      context.stage = "connection";
    },
    [
      plannedRestarts,
      replaceServerAgents,
      applyHostHidden,
      applyHostColors,
      preferenceStore,
      readRefresh,
      conversationStore,
      channelStore,
      applySidebarLayout,
      applyConversationReads,
      liveState,
      syncSidebarPins,
      syncThreadSettlement,
      queryClient,
      queryScope,
      loadOpenChats,
      persistServer,
    ],
  );

  const registerConnection = useCallback((hostId: string, handle: ServerConnectionHandle | null) => {
    if (handle) connections.current.set(hostId, handle);
    else connections.current.delete(hostId);
    if (handle && quietStarts.current.delete(hostId)) handle.quietStart();
  }, []);
  const wakeHostedServer = useMemo(
    () =>
      createHostedServerWake((hostId) =>
        Effect.tryPromise((signal) =>
          fetch(new URL(`/v2/hosting/servers/${encodeURIComponent(hostId)}/wake`, session.apiUrl).toString(), {
            method: "POST",
            headers: { Authorization: `Bearer ${session.sessionToken}` },
            signal,
          }),
        ),
      ),
    [session.apiUrl, session.sessionToken],
  );
  const foregroundRef = useRef(foreground);
  foregroundRef.current = foreground;
  /**
   * Sends an answer to a request that the host waits on. A Send of a bug report about the phone app
   * goes with this phone's version, system, network and support log, as its card showed them: the
   * host takes no other Send of it. Without a card that showed them, the phone sends a plain answer,
   * which the host refuses with a message to open the chat.
   */
  const sendApproval = useCallback(
    async (serverId: string, input: RespondToApprovalInput, approval: PendingApproval) => {
      const phone =
        input.decision === "accept" &&
        feedbackApproval(approval)?.phone === true &&
        hasCapability(serverCapabilities.current, serverId, PHONE_FEEDBACK_CAPABILITY)
          ? shownPhoneFeedback(approval)
          : null;
      try {
        await runTeamRequest(
          phone
            ? sendPhoneFeedback(teamApi(serverId), { requestId: input.requestId, phone })
            : respondToApproval(teamApi(serverId), input),
        );
        forgetPhoneFeedback(approval);
      } catch (error) {
        // Another device answered first, or the turn ended. The request is gone on the host too.
        if (error instanceof InactiveRequestError)
          liveState.update("approvalRequests", (current) => dropApproval(current, serverId, approval));
        throw error;
      }
      // The host answered the agent. Its resolved event can arrive after this, or not at all on a
      // connection that drops now, so the card goes at once.
      liveState.update("approvalRequests", (current) => dropApproval(current, serverId, approval));
    },
    [teamApi, liveState],
  );
  const wakeReconnect = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(wakeReconnect.current), []);
  const limitFirstConnection = useCallback((hostId: string) => {
    if (
      !foregroundRef.current ||
      firstConnectionTimers.current.has(hostId) ||
      !serversRef.current.some((server) => server.id === hostId && server.initialConnectionPending)
    )
      return;
    firstConnectionTimers.current.set(
      hostId,
      setTimeout(() => {
        firstConnectionTimers.current.delete(hostId);
        setServers((current) =>
          current.some((server) => server.id === hostId && server.initialConnectionPending)
            ? current.map((server) =>
                server.id === hostId && server.initialConnectionPending
                  ? { ...server, initialConnectionPending: false }
                  : server,
              )
            : current,
        );
      }, FIRST_CONNECTION_WAIT_MS),
    );
  }, []);
  // The wait counts only time in the foreground. On a return, an attempt from the last visit can
  // continue with no new status, so the wait starts again for each server that still connects.
  useEffect(() => {
    const timers = firstConnectionTimers.current;
    if (foreground) {
      for (const server of serversRef.current) {
        if (server.state === "connecting") limitFirstConnection(server.id);
      }
    }
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, [foreground, limitFirstConnection]);
  /** The account server says that the hosted server starts, so the app connects to it again soon. */
  const hostedServerStarting = useCallback((hostId: string) => {
    clearTimeout(wakeReconnect.current);
    wakeReconnect.current = setTimeout(() => connections.current.get(hostId)?.refresh(), WAKE_RECONNECT_DELAY_MS);
  }, []);
  // A hosted server that stopped for no use starts again only for use: the selected server, with the
  // app in the foreground. It connects again when the account server says that it starts.
  const wakeSelectedServer = useCallback(
    (hostId: string) => {
      if (!foregroundRef.current || hostId !== activeServerIdRef.current) return;
      void runTeamEffect(wakeHostedServer(hostId)).then((waking) => {
        if (!waking || hostId !== activeServerIdRef.current) return;
        hostedServerStarting(hostId);
      });
    },
    [wakeHostedServer, hostedServerStarting],
  );
  /** The last failed attempt of each server that asked for a wake. */
  const wakeAttempts = useRef(new Map<string, number>());
  const [recoveryCountdowns] = useState(createRecoveryCountdowns);
  const handleConnectionStatus = useCallback(
    (hostId: string, status: RemoteRecoveryStatus, failure: RemoteConnectionFailure | null, resuming: boolean) => {
      recoveryCountdowns.publish(hostId, { status, message: remoteRecoveryMessage(status, failure?.message ?? null) });
      if (status.phase === "connecting") limitFirstConnection(hostId);
      setServers((current) => {
        const index = current.findIndex((server) => server.id === hostId);
        const server = current[index];
        if (!server) return current;
        const next = applyServerRecovery(server, status, failure?.message ?? null, failure, resuming);
        return sameServerRecovery(server, next) ? current : current.map((item, at) => (at === index ? next : item));
      });
      if (!removedServers.current.has(hostId)) connectionWaits.update(hostId, status.phase);
      // The status repeats each second while it waits, so each failed attempt asks once.
      if (status.phase === "online") wakeAttempts.current.delete(hostId);
      if (status.phase !== "waiting" && status.phase !== "cooldown") return;
      if (wakeAttempts.current.get(hostId) === status.attempt) return;
      wakeAttempts.current.set(hostId, status.attempt);
      wakeSelectedServer(hostId);
    },
    [recoveryCountdowns, wakeSelectedServer, connectionWaits, limitFirstConnection],
  );
  /** Signal says that the host of a server is not connected. The server shows as offline until it is online. */
  const handleHostOffline = useCallback((hostId: string) => {
    setServers((current) =>
      current.some((server) => server.id === hostId && !server.hostOffline && server.state !== "online")
        ? current.map((server) => (server.id === hostId ? { ...server, hostOffline: true } : server))
        : current,
    );
  }, []);
  // The next retry of an offline server can be 30 seconds away, so a server starts when it is selected.
  useEffect(() => {
    if (!foreground || !activeServerId) return;
    if (serversRef.current.find((server) => server.id === activeServerId)?.state === "offline") {
      wakeSelectedServer(activeServerId);
    }
  }, [foreground, activeServerId, wakeSelectedServer]);
  // A hosted server keeps running while this app is in the foreground (`focus-use-v1`).
  const focusUse = useMemo(
    () =>
      createFocusUsePing(
        (serverId) => void request("POST", FOCUS_USE_ROUTES.ping, ignoreResponse, {}, serverId).catch(() => undefined),
      ),
    [request],
  );
  const activeServerOnline = servers.some((server) => server.id === activeServerId && server.state === "online");
  useEffect(() => {
    const supported = hasCapability(serverCapabilities.current, activeServerId, FOCUS_USE_CAPABILITY);
    focusUse.setTarget(foreground && activeServerOnline && supported ? activeServerId : null);
  }, [focusUse, foreground, activeServerOnline, activeServerId]);
  useEffect(() => () => focusUse.dispose(), [focusUse]);

  useEffect(() => {
    if (!foreground) {
      loadGeneration.current += 1;
      conversationStore.cancelRequests();
      conversationStore.flush();
      // iOS can end the app in the background, so the phone keeps what it shows now.
      for (const { id } of serversRef.current) {
        persistServer(id);
        persistSessions(id);
      }
      // The peer refuses requests in the background too. The next return starts a new quiet time.
      connectionWaits.dropAll(new Error(sourceText("error.remote.appInBackground")));
    }
    directoryRefresh.setActive(foreground);
  }, [foreground, directoryRefresh, conversationStore, connectionWaits, persistServer, persistSessions]);

  const openStartupServer = useCallback(
    (serverId: string) => {
      loadGeneration.current += 1;
      conversationStore.cancelRequests();
      setActiveServerId(serverId);
    },
    [conversationStore],
  );
  const endStartup = useStartupServer({
    servers,
    activeServerId,
    lastServerId,
    foreground,
    sortByPreference,
    open: openStartupServer,
  });

  const handleTeamEvent = useCallback(
    (serverId: string, event: RemoteTeamEvent) => {
      if (removedServers.current.has(serverId)) return;
      // The voice conversation that started the session reads its events; no cache keeps them.
      if (event.type === LIVE_VOICE_EVENT) {
        publishLiveVoiceEvent(serverId, event);
        return;
      }
      if (event.type === "host-restart") {
        if (event.state === "restarting")
          plannedRestarts.announce(serverId, hostBuilds.current.get(serverId) ?? null, event.version);
        else plannedRestarts.end(serverId);
        setServers((current) =>
          current.map((server) =>
            server.id === serverId
              ? {
                  ...server,
                  hostRestart: event.state === "restarting" ? { state: "restarting", version: event.version } : null,
                }
              : server,
          ),
        );
      }
      publishTeamEvent(serverId, event);
      applyLiveActivityEvent(serverId, event);
      liveState.update("approvalRequests", (current) => {
        const previous = current[serverId] ?? [];
        const next = reducePendingApprovals(previous, event);
        return next === previous ? current : { ...current, [serverId]: next };
      });
      applyBrowserEvent(liveState, serverId, event);
      if (event.type === "sidebar-layout-changed") {
        applySidebarLayout(serverId, event.layout);
        return;
      }
      if (event.type === "hidden-agents-changed") {
        applyHostHidden(serverId, event.agents);
        return;
      }
      const colors = agentColorsEvent(event);
      if (colors) {
        applyHostColors(serverId, colors.agents);
        return;
      }
      // The user changed their pins on another device. A pending change of this phone goes first.
      if (event.type === "sidebar-pins-changed") {
        if (!preferencesRef.current[serverId]?.pinsPending) applyHostSidebarPins(serverId, event.items);
        return;
      }
      // A settle, reopen or snooze on another device, or the host settled or woke a chat itself.
      if (event.type === "thread-settlement-changed") {
        receiveThreadSettlement(serverId, { threads: event.threads, updatedAt: event.updatedAt });
        return;
      }
      // The user changed their levels on another device. A read that started before it is older.
      if (event.type === "agent-notification-levels-changed") {
        setSyncedNotificationLevels(serverId, { server: event.server, agents: event.agents });
        return;
      }
      syncEventQueries(
        queryClient,
        queryScope,
        serverId,
        event,
        hasCapability(serverCapabilities.current, serverId, AGENT_THREAD_PURPOSE_CAPABILITY),
      );
      if (
        event.type === "agent-tasks-changed" &&
        hasCapability(serverCapabilities.current, serverId, AGENT_THREAD_PENDING_RUNTIME_CAPABILITY)
      ) {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.agentTasks(queryScope, serverId, event.snapshot.agentId),
          exact: true,
        });
      }
      if (
        event.type === "agent-tasks-changed" &&
        hasCapability(serverCapabilities.current, serverId, AGENT_THREAD_REQUESTS_CAPABILITY)
      ) {
        const { agentId } = event.snapshot;
        refreshThreadWork(queryClient, queryScope, serverId, agentId, () =>
          request("POST", AGENT_THREAD_REQUESTS_ROUTES.list, decodeThreadRequests, { agentId }, serverId),
        );
      }
      if (event.type === "channels-changed") channelStore.changed(serverId, event.channelId);
      if (event.type === "shared-rooms-changed") {
        // An invitation or a room changed: the invitation rows and the room settings read again.
        void queryClient.invalidateQueries({ queryKey: ["shared-rooms", serverId] });
        return;
      }
      if (
        event.type === "channels-changed" ||
        event.type === "channel-memories-changed" ||
        event.type === "channel-routines-changed"
      )
        return;
      if (event.type === "team-presence") {
        const signature = JSON.stringify(
          event.snapshot.members.map((member) => [member.id, member.role, member.disabled, member.online]),
        );
        if (presenceSignatures.current.get(serverId) !== signature) {
          presenceSignatures.current.set(serverId, signature);
          const members = event.snapshot.members.filter((member) => !member.disabled).length;
          setMemberCountByServer((current) =>
            current[serverId] === members ? current : { ...current, [serverId]: members },
          );
          rememberDrawerValues(serverId, { memberCount: members });
          void queryClient.invalidateQueries({ queryKey: queryKeys.serverMembers(queryScope, serverId) });
          void queryClient.invalidateQueries({ queryKey: queryKeys.serverInvites(queryScope, serverId) });
        }
        return;
      }
      // The task events above already wrote the task lists, so a task turn stays out of the chat's activity.
      const chatEvent = withoutTaskTurns(queryClient, queryScope, serverId, event);
      if (
        chatEvent &&
        (chatEvent.type !== "conversation" ||
          chatEvent.snapshot.revision >= (conversationStore.get(chatEvent.snapshot.agentId)?.revision ?? 0))
      ) {
        liveState.update("activityByServer", (current) => {
          const previous = current[serverId] ?? {};
          const next = reduceAgentActivity(previous, chatEvent, liveState.get().threadWaitsByServer[serverId] ?? []);
          return next === previous ? current : { ...current, [serverId]: next };
        });
      }
      if (event.type === "runtime-snapshot") {
        const work = (event.snapshot.backgroundWork ?? []).map(
          (entry) => `${entry.agentId}\n${entry.taskId ?? "main"}`,
        );
        liveState.update("backgroundWorkByServer", (current) =>
          (current[serverId] ?? []).join("\0") === work.join("\0") ? current : { ...current, [serverId]: work },
        );
        const failed = event.snapshot.failedTurns.map((turn) => turn.agentId);
        liveState.update("failedChatsByServer", (current) => {
          const next = replaceEqualDeep(current[serverId], failed);
          return next === current[serverId] ? current : { ...current, [serverId]: next };
        });
        const times = mainMessageTimes(event.snapshot.latestMessages);
        liveState.update("mainMessageAtByServer", (current) => {
          const next = replaceEqualDeep(current[serverId], times);
          return next === current[serverId] ? current : { ...current, [serverId]: next };
        });
      }
      liveState.update("contextByServer", (current) => {
        const previous = current[serverId] ?? NO_CONTEXT_STATES;
        const next = reduceContextStates(previous, event);
        return next === previous ? current : { ...current, [serverId]: next };
      });
      // What the chat leaves out: the waits of the side threads, which the home list shows on the agent.
      liveState.update("threadWaitsByServer", (current) => {
        const previous = current[serverId] ?? [];
        const next = reduceThreadWaits(previous, event, taskThreadCheck(queryClient, queryScope, serverId));
        return next === previous ? current : { ...current, [serverId]: next };
      });
      // The lines of a task turn too: the thread's thinking sheet shows them. Turn ids are unique, so
      // the agent's chat shows none of them.
      if (event.type === "turn-progress") {
        const { agentId, threadId, turnId, detail } = event;
        const messages =
          taskThreadMessages(queryClient, queryScope, serverId, agentId, threadId) ??
          conversationStore.get(agentId)?.messages ??
          [];
        const after = latestThoughtId(messages, turnId);
        liveState.update("turnLinesByServer", (current) => {
          const previous = current[serverId] ?? {};
          const next = appendTurnStepLine(previous, turnId, detail, after);
          return next === previous ? current : { ...current, [serverId]: next };
        });
      }
      if (
        event.type === "conversation" ||
        event.type === "conversation-invalidated" ||
        event.type === "turn-completed"
      ) {
        void refreshConversationReads(serverId).catch(() => undefined);
      }
      noteAgentEvent(event);
      if (event.type === "agent-tasks-changed") {
        retainTaskHistory(serverId, event.snapshot);
      } else if (event.type === "agent-task-conversation" && chatHistory) {
        const key = queryKeys.agentTaskConversation(queryScope, serverId, event.taskId);
        const query = queryClient.getQueryCache().find({ queryKey: key, exact: true });
        if (query?.getObserversCount()) {
          const page = queryClient.getQueryData<ConversationSnapshot>(key);
          if (page) persistTaskHistory(serverId, event.taskId, page);
        }
      } else if (event.type === "agents-changed") {
        replaceServerAgents(serverId, event.agents.map(remoteAgentOf), true);
      } else if (event.type === "conversation") {
        const knownIds = serverAgentIds.current.get(serverId) ?? new Set<string>();
        knownIds.add(event.snapshot.agentId);
        serverAgentIds.current.set(serverId, knownIds);
        const { agentId, revision, threadId } = event.snapshot;
        if (
          conversationStore.get(agentId) &&
          !conversationStore.holdsRevision(agentId, revision, threadId) &&
          conversationStore.invalidate(agentId)
        )
          void loadConversation(agentId, serverId, true).catch(() => undefined);
      } else if (event.type === "conversation-delta") {
        conversationStore.enqueue(event);
      } else if (event.type === "conversation-page") {
        const readState = event.page.readState;
        if (readState) {
          readRefresh.invalidate(serverId);
          applyConversationReads({ [event.page.agentId]: readState });
        } else void refreshConversationReads(serverId).catch(() => undefined);
        if (conversationStore.get(event.page.agentId)) {
          conversationStore.applyPage(event.page);
          persistMainHistory(serverId, event.page.agentId);
          refreshOpenExchanges(event.page.agentId, serverId);
        }
      } else if (event.type === "conversation-invalidated") {
        // A read cursor change sends the revision that the phone already has.
        if (
          conversationStore.get(event.agentId) &&
          !conversationStore.holdsRevision(event.agentId, event.revision) &&
          conversationStore.invalidate(event.agentId)
        )
          void loadConversation(event.agentId, serverId, true).catch(() => undefined);
      } else if (event.type === "turn-completed") {
        // The host sends the conversation of the ended turn first, so this joins the read that it started.
        if (conversationStore.get(event.agentId) && conversationStore.invalidate(event.agentId))
          void loadConversation(event.agentId, serverId).catch(() => undefined);
      } else if (event.type === "team-identity") {
        // The host uploads its logo to the account service under its own version, so that version
        // is also the directory key that loads the image.
        setServers((current) =>
          current.map((server) =>
            server.id === serverId ? { ...server, name: event.serverName, logoKey: event.logoVersion } : server,
          ),
        );
      } else if (event.type === "host-appearance") {
        // The host sends its plush when the phone connects and after each change.
        const { appearance } = event;
        setServers((current) => current.map((server) => (server.id === serverId ? { ...server, appearance } : server)));
      }
    },
    [
      request,
      plannedRestarts,
      liveState,
      applyLiveActivityEvent,
      channelStore,
      applySidebarLayout,
      applyHostHidden,
      applyHostColors,
      loadConversation,
      refreshOpenExchanges,
      replaceServerAgents,
      conversationStore,
      refreshConversationReads,
      readRefresh,
      queryClient,
      queryScope,
      applyConversationReads,
      applyHostSidebarPins,
      persistMainHistory,
      persistTaskHistory,
      retainTaskHistory,
      chatHistory,
    ],
  );

  const updatePreferences = useCallback(
    (serverId: string, change: (current: RemoteWorkspacePreferences) => RemoteWorkspacePreferences) => {
      try {
        const previous = preferenceStore.read(serverId);
        const next = change(previous);
        preferenceStore.write(serverId, next);
        setPreferences((current) => ({ ...current, [serverId]: next }));
        if (sidebarPinsChanged(next, previous)) pushSidebarPins(serverId);
        return next;
      } catch (error) {
        showFailureAlert(
          error,
          "settings",
          currentText().t("mobile.workspace.alert.preferencesTitle"),
          currentText().t("mobile.workspace.alert.preferencesBody"),
        );
        return null;
      }
    },
    [preferenceStore, pushSidebarPins],
  );
  /**
   * Hides or restores an agent on a host that serves `agent-hidden-v1`. The list changes at once; the
   * answer of the host replaces it, and a failure puts the agent back and shows an alert.
   */
  const changeHostHidden = useCallback(
    (serverId: string, agentId: string, hidden: boolean) => {
      const change = (current: Record<string, string[]>, hide: boolean) => {
        const ids = current[serverId] ?? NO_IDS;
        if (ids.includes(agentId) === hide) return current;
        return { ...current, [serverId]: hide ? [...ids, agentId] : ids.filter((id) => id !== agentId) };
      };
      setHostHidden((current) => change(current, hidden));
      const action = hidden ? "hide" : "unhide";
      void writeHostAgentHidden(teamApi(serverId), { agentId, hidden }).then(
        (agents) => {
          applyHostHidden(serverId, agents);
          mobileAnalytics.track("conversation_action", { action, result: "succeeded" });
        },
        (error: unknown) => {
          if (!removedServers.current.has(serverId)) setHostHidden((current) => change(current, !hidden));
          mobileAnalytics.track("conversation_action", { action, result: "failed" });
          const text = currentText();
          showFailureAlert(
            error,
            "agent",
            text.t(hidden ? "mobile.agent.menu.hideFailed" : "mobile.agent.hidden.showFailed"),
            text.errorMessage(error, text.t("mobile.agent.menu.actionFailed")),
          );
        },
      );
    },
    [teamApi, applyHostHidden],
  );

  /** Drops a server that this account left or removed, and its local state. */
  const forgetServer = useCallback(
    (serverId: string) => {
      dropServerState(new Set([serverId]));
      directoryGeneration.current += 1;
      directoryRefresh.invalidate();
      setServerDirectoryState("ready");
      setServerDirectoryError(null);
      if (activeServerIdRef.current === serverId) {
        loadGeneration.current += 1;
        const remaining = serversRef.current.filter((candidate) => candidate.id !== serverId);
        setActiveServerId(sortByPreference(remaining)[0]?.id ?? null);
      }
      setServers((current) => current.filter((candidate) => candidate.id !== serverId));
      updatePreferences(serverId, () => ({ hidden: [], pinned: [] }));
    },
    [dropServerState, directoryRefresh, sortByPreference, updatePreferences],
  );

  const hostRequests = useMemo(
    () =>
      createHostRequestActions({
        request,
        teamApi,
        queryClient,
        queryScope,
        capabilities: serverCapabilities.current,
        administers: (serverId) =>
          canAdministerServer(serversRef.current.find((server) => server.id === serverId)?.role),
        attachmentDownloads,
        largeAttachmentDownloads,
        directRooms: (input, profile) => runTeamEffect(directRoomsClient.execute(input, profile)),
      }),
    [request, teamApi, queryClient, queryScope, directRoomsClient],
  );
  // Assigned after hostRequests exists. The chat loop reads it after this render.
  prefetchSessionsRef.current = async (serverId, agentIds, client, context) => {
    if (chatHistory) return;
    const updatedAt = new Map(
      (cachedSummaries.current.get(serverId) ?? []).map((agent) => [agent.id, agent.updatedAt]),
    );
    const recent = agentIds
      .filter((agentId) => {
        if (conversationStore.isObserved(agentId)) return false;
        const freshness = conversationStore.freshness(agentId);
        return freshness !== "gone" && freshness !== "updating" && freshness !== "current";
      })
      .sort((left, right) => (updatedAt.get(right) ?? "").localeCompare(updatedAt.get(left) ?? ""))
      .slice(0, RECENT_CHAT_PREFETCH_LIMIT);
    for (const agentId of recent) {
      if (!context.isCurrent()) return;
      if (conversationStore.isObserved(agentId) || conversationStore.freshness(agentId) === "updating") continue;
      await conversationStore
        .loadLatest(
          agentId,
          () =>
            readLatestPage(
              () =>
                client.request(
                  "GET",
                  `${TEAM_API_ROUTES.agent.conversationPage(agentId)}?limit=50`,
                  decodeConversationPage,
                ),
              () => {
                if (context.isCurrent()) {
                  conversationStore.lose(agentId);
                  persistServer(serverId);
                }
              },
            ),
          context.isCurrent,
          true,
        )
        .catch(() => undefined);
    }
    if (!context.isCurrent() || !serverCapabilities.current.get(serverId)?.includes(AGENT_TASKS_CAPABILITY)) return;
    const available = new Set(agentIds);
    const lists = queryClient
      .getQueriesData<AgentTasksSnapshot>({ queryKey: queryKeys.agentTaskLists(queryScope, serverId) })
      .flatMap(([, list]) =>
        list && available.has(list.agentId) && !sessionMarks.isListGone(serverId, list.agentId) ? [list] : [],
      );
    const ranked = tasksToPrefetch(
      lists,
      lists.reduce((count, list) => count + list.tasks.length, 0),
    );
    let started = 0;
    for (const task of ranked) {
      if (started >= SESSION_PREFETCH_LIMIT || !context.isCurrent()) return;
      if (sessionMarks.page(serverId, task.id) === "current" || sessionMarks.page(serverId, task.id) === "gone")
        continue;
      const queryKey = queryKeys.agentTaskConversation(queryScope, serverId, task.id);
      const found = queryClient.getQueryCache().find({ queryKey, exact: true });
      if (found && (found.getObserversCount() > 0 || found.state.fetchStatus === "fetching")) continue;
      started += 1;
      await queryClient
        .fetchQuery({
          queryKey,
          staleTime: 0,
          retry: false,
          queryFn: async () => {
            const page = await hostRequests.actions.loadAgentTaskConversation(
              { agentId: task.agentId, taskId: task.id },
              serverId,
            );
            if (!context.isCurrent()) throw new Error("Expired task request");
            return page;
          },
        })
        .catch(() => undefined);
    }
  };
  useSyncedNotificationLevelsLoader({
    servers,
    foreground,
    supports: hostRequests.checks.canSetAgentNotificationLevel,
    load: hostRequests.actions.loadAgentNotificationLevels,
  });
  const workflows = useMemo(
    () => createWorkflowActions({ request, capabilities: serverCapabilities.current }),
    [request],
  );
  const browser = useMemo(
    () =>
      createBrowserActions({
        request,
        liveState,
        client: (serverId) => connections.current.get(serverId)?.client,
        capabilities: serverCapabilities.current,
      }),
    [request, liveState],
  );

  // One object for the session. A command reads the latest workspace from the refs when it runs.
  const actions = useMemo<MobileWorkspaceActions>(() => {
    const currentActiveServer = () =>
      serversRef.current.find((server) => server.id === activeServerIdRef.current) ?? EMPTY_SERVER;
    const currentPinnedAgentIds = () =>
      (activeServerIdRef.current ? preferencesRef.current[activeServerIdRef.current]?.pinned : null) ?? NO_IDS;
    const workspace: MobileWorkspaceActions = {
      ...workflows,
      openBrowserView: browser.openBrowserView,
      remoteDesktopConnection: (serverId) => connections.current.get(serverId)?.client ?? null,
      attachmentPoster: async (serverId, attachmentId) => {
        // At a start the chat shows before the server connects, so the last connection's answer counts.
        // The request then waits for the connection.
        const capabilities = serverCapabilities.current.get(serverId) ?? keptCapabilities.current.get(serverId);
        if (!capabilities?.includes(ATTACHMENT_POSTER_CAPABILITY)) return null;
        return request(
          "GET",
          TEAM_API_ROUTES.attachmentPoster(attachmentId),
          decodeAttachmentPoster,
          undefined,
          serverId,
        );
      },
      controlBrowserTab: browser.controlBrowserTab,
      mutateSidebarLayout: async (serverId, action) => {
        requireCapability(
          serverCapabilities.current,
          serverId,
          SIDEBAR_LAYOUT_CAPABILITY,
          "mobile.workspace.error.sectionsUnsupported",
        );
        // The released route answers without the parents, and the list would show the folders flat.
        const layout = await request(
          "POST",
          hasCapability(serverCapabilities.current, serverId, SIDEBAR_FOLDERS_CAPABILITY)
            ? SIDEBAR_FOLDERS_ROUTES.actions
            : TEAM_API_ROUTES.sidebarLayout.actions,
          decodeSidebarLayout,
          action,
          serverId,
        );
        applySidebarLayout(serverId, layout);
      },
      moveSidebarChat: async (serverId, action) => {
        requireCapability(
          serverCapabilities.current,
          serverId,
          SIDEBAR_LAYOUT_CAPABILITY,
          "mobile.workspace.error.sectionsUnsupported",
        );
        const previous = sidebarByServerRef.current[serverId]?.layout;
        const moved = previous ? moveSidebarChat(previous, action) : null;
        if (moved) setSidebarByServer((current) => ({ ...current, [serverId]: { layout: moved, error: null } }));
        try {
          const layout = await request(
            "POST",
            TEAM_API_ROUTES.sidebarLayout.actions,
            decodeSidebarLayout,
            action,
            serverId,
          );
          applySidebarLayout(serverId, layout);
        } catch (error) {
          // A newer layout from the host stays; only the move of this phone goes back.
          if (previous && moved)
            setSidebarByServer((current) =>
              current[serverId]?.layout === moved
                ? { ...current, [serverId]: { layout: previous, error: null } }
                : current,
            );
          throw error;
        }
      },
      reorderServers,
      channelStore,
      teamDirectory: directory,
      conversationStore,
      liveState,
      respondToApproval: async (serverId, input) => {
        const pending = liveState
          .get()
          .approvalRequests[serverId]?.find((item) => String(item.requestId) === String(input.requestId));
        if (!pending) throw new InactiveRequestError(currentText().t("mobile.workspace.error.approvalInactive"));
        if (!showsOnline(serversRef.current.find((server) => server.id === serverId)))
          throw new Error(currentText().t("mobile.workspace.error.approvalOffline"));
        await sendApproval(serverId, input, pending);
      },
      readsWholeApprovals: (serverId) =>
        hasCapability(serverCapabilities.current, serverId, PENDING_APPROVAL_CAPABILITY),
      readWholeApproval: async (serverId, approval) => {
        if (!hasCapability(serverCapabilities.current, serverId, PENDING_APPROVAL_CAPABILITY)) return;
        const whole = await runTeamRequest(
          readPendingApproval(teamApi(serverId), { agentId: approval.agentId, requestId: approval.requestId }),
        ).catch((error: unknown) => {
          // Another device answered it, or its turn ended. The request is gone on the host too.
          if (error instanceof InactiveRequestError)
            liveState.update("approvalRequests", (current) => dropApproval(current, serverId, approval));
          throw error;
        });
        liveState.update("approvalRequests", (current) => {
          const previous = current[serverId];
          if (!previous?.some((item) => item.firstSeenAt === approval.firstSeenAt && sameApproval(item, approval)))
            return current;
          const next = withWholeApproval<PendingApproval>(previous, {
            ...whole,
            firstSeenAt: approval.firstSeenAt ?? Date.now(),
          });
          return next === previous ? current : { ...current, [serverId]: next };
        });
      },
      respondToBrowserTakeover: (serverId, input) => runTeamRequest(respondToBrowserTakeover(teamApi(serverId), input)),
      respondToBrowserSecret: (serverId, input) => runTeamRequest(respondToBrowserSecret(teamApi(serverId), input)),
      selectServer: (id) => {
        endStartup();
        loadGeneration.current += 1;
        conversationStore.cancelRequests();
        setActiveServerId(id);
        rememberServer(id);
      },
      leaveServer: async (serverId) => {
        const server = serversRef.current.find((candidate) => candidate.id === serverId);
        if (!server || server.role === "owner")
          throw new Error(currentText().t("mobile.workspace.error.leaveOwnServer"));
        await runTeamEffect(directory.leaveHost(server.id, server.membershipId));
        forgetServer(serverId);
      },
      removeServer: async (serverId) => {
        const server = serversRef.current.find((candidate) => candidate.id === serverId);
        if (server?.role !== "owner") throw new Error(currentText().t("mobile.workspace.error.removeOwnedServerOnly"));
        await runTeamEffect(directory.removeOwnedHost(server.id));
        forgetServer(serverId);
      },
      refreshServer: async (serverId) => {
        connections.current.get(serverId)?.refresh();
        await refreshHosts();
      },
      hostedServerStarting,
      updateServerIdentity: async (serverId, input) => {
        const server = serversRef.current.find((candidate) => candidate.id === serverId);
        if (!server || !canAdministerServer(server.role))
          throw new Error(currentText().t("mobile.server.settings.identityNotAllowed"));
        requireCapability(
          serverCapabilities.current,
          serverId,
          HOST_ADMIN_CAPABILITY,
          "mobile.server.settings.identityUnsupported",
        );
        await runTeamRequest(updateHostIdentity(teamApi(serverId), input));
        if (input.serverName !== undefined) {
          const serverName = input.serverName;
          setServers((current) =>
            current.map((candidate) => (candidate.id === serverId ? { ...candidate, name: serverName } : candidate)),
          );
        }
        // The host has written the name and logo to the account service; read the new logo key.
        // A new generation drops a directory read that started before the save, and the refresh
        // reads again after it. The change is saved, so a failed read must not report a failure.
        await refreshMemberships().catch(() => undefined);
      },
      setServerAppearance: async (serverId, appearance) => {
        const server = serversRef.current.find((candidate) => candidate.id === serverId);
        if (!server || !canAdministerServer(server.role))
          throw new Error(currentText().t("mobile.server.settings.identityNotAllowed"));
        requireCapability(
          serverCapabilities.current,
          serverId,
          HOST_APPEARANCE_CAPABILITY,
          "mobile.server.settings.identityUnsupported",
        );
        await runTeamRequest(setHostAppearance(teamApi(serverId), appearance));
        // The host also sends `host-appearance`; this shows the choice at once.
        setServers((current) =>
          current.map((candidate) => (candidate.id === serverId ? { ...candidate, appearance } : candidate)),
        );
      },
      rotateServerKey: async (serverId) => {
        const server = serversRef.current.find((candidate) => candidate.id === serverId);
        if (server?.role !== "owner") throw new Error(currentText().t("mobile.server.settings.keyOwnerOnly"));
        requireCapability(
          serverCapabilities.current,
          serverId,
          HOST_KEY_ROTATION_CAPABILITY,
          "mobile.server.settings.keyUnsupported",
        );
        const rotated = await runTeamRequest(rotateHostKey(teamApi(serverId)));
        // The answer does not make the new key trusted. The server list carries the handover that
        // the previous key signed, and the directory follows it. The key is changed, so a failed
        // read must not report a failure: the next read follows it.
        await refreshMemberships().catch(() => undefined);
        return rotated;
      },
      reloadServerList: () => refreshHosts(),
      listLocalServers: async (serverId) => {
        requireCapability(
          serverCapabilities.current,
          serverId,
          LOCAL_SERVERS_CAPABILITY,
          "mobile.server.local.unsupported",
        );
        const list = await runTeamRequest(listHostLocalServers(teamApi(serverId)));
        linkLocalServers(serverId, list);
        return list;
      },
      createLocalServer: async (serverId, name) => {
        const server = serversRef.current.find((candidate) => candidate.id === serverId);
        if (server?.role !== "owner") throw new Error(currentText().t("mobile.server.local.ownerOnly"));
        requireCapability(
          serverCapabilities.current,
          serverId,
          LOCAL_SERVERS_CAPABILITY,
          "mobile.server.local.unsupported",
        );
        const created = await runTeamRequest(createHostLocalServer(teamApi(serverId), name));
        setLocalServerLinks((current) => ({
          computers: current.computers,
          parents: new Map(current.parents).set(created.serverId, serverId),
        }));
        // The computer registered the server before it answered. The server exists, so a failed read
        // must not report a failure: the next read lists it.
        await refreshMemberships().catch(() => undefined);
        return created;
      },
      deleteLocalServer: async (serverId) => {
        const computerId = localServerLinksRef.current.parents.get(serverId);
        const computer = serversRef.current.find((candidate) => candidate.id === computerId);
        // The server runs as a part of Pokebots on its computer, so only that computer can delete it.
        if (!computerId || !computer || !showsOnline(computer))
          throw new Error(currentText().t("mobile.server.local.deleteOffline"));
        await runTeamRequest(deleteHostLocalServer(teamApi(computerId), serverId));
        setLocalServerLinks((current) => {
          const parents = new Map(current.parents);
          parents.delete(serverId);
          return { computers: current.computers, parents };
        });
        forgetServer(serverId);
        await refreshMemberships().catch(() => undefined);
      },
      refreshServers: async () => {
        for (const connection of connections.current.values()) connection.refresh();
        await refreshHosts();
      },
      addRemoteServer: async ({ inviteUrl }) => {
        const host = await runTeamEffect(directory.acceptInvite(inviteUrl));
        directoryGeneration.current += 1;
        directoryRefresh.invalidate();
        removedServers.current.delete(host.hostId);
        setServers((current) => [
          ...current.filter((server) => server.id !== host.hostId),
          serverFromHost(host, "remote"),
        ]);
        endStartup();
        setActiveServerId(host.hostId);
        // Membership is already committed. Directory failure must not reuse the consumed invite.
        void refreshHosts().catch(() => undefined);
        return host.hostId;
      },
      requestIntegrationBearer: (input) => runTeamEffect(directory.requestIntegrationBearer(input)),
      ...hostRequests.actions,
      restoreConversation,
      restoreTaskConversation,
      loadAgentTaskConversation: async (input, serverId) => {
        const valid = sessionMarks.guard(serverId);
        try {
          return await hostRequests.actions.loadAgentTaskConversation(input, serverId);
        } catch (error) {
          if (valid() && isAccessLoss(error)) void chatHistory?.remove([serverId, input.agentId, input.taskId]);
          throw error;
        }
      },
      loadAgentTasks: async (agentId, serverId) => {
        const valid = sessionMarks.guard(serverId);
        try {
          return await hostRequests.actions.loadAgentTasks(agentId, serverId);
        } catch (error) {
          if (valid() && isAccessLoss(error)) void chatHistory?.retainTasks(serverId, agentId, []);
          throw error;
        }
      },
      deleteAgentThread: async (input, serverId) => {
        await hostRequests.actions.deleteAgentThread(input, serverId);
        sessionMarks.refuseTask(serverId, input.taskId);
        queryClient.removeQueries({ queryKey: queryKeys.agentTaskConversation(queryScope, serverId, input.taskId) });
        await chatHistory?.remove([serverId, input.agentId, input.taskId]);
      },
      deleteMessage: async (serverId, target) => {
        await hostRequests.actions.deleteMessage(serverId, target);
        if (target.kind === "channel") channelStore.removeMessage(serverId, target.channelId, target.messageId);
        else if (target.taskId) {
          const removed = chatHistory?.remove([serverId, target.agentId, target.taskId]);
          await removeSessionMessage(queryClient, queryScope, serverId, target.taskId, target.messageId, removed);
          return;
        } else {
          const removed = chatHistory?.remove([serverId, target.agentId]);
          conversationStore.removeMessage(target.agentId, target.messageId);
          await removed;
        }
        persistServer(serverId);
      },
      loadAgentAnalytics: async (input, serverId) => {
        if (!agentsRef.current.some((agent) => agent.id === input.agentId && agent.serverId === serverId))
          throw new Error(currentText().t("mobile.workspace.error.agentNotOnHost"));
        return runTeamRequest(
          readAgentAnalytics(
            (method, path, decode) => request(method, path, decode, undefined, serverId),
            serverCapabilities.current.get(serverId) ?? [],
            input,
          ),
        );
      },
      createAgent: async (input: NewAgentInput) => {
        const serverId = currentActiveServer().id;
        const firstTask = input.firstTask?.trim() ?? "";
        const welcome = hasCapability(serverCapabilities.current, serverId, AGENT_WELCOME_CAPABILITY);
        const body = {
          name: input.name,
          description: input.description,
          avatarSeed: input.avatarSeed,
          avatarHue: input.avatarHue,
          initialMessage: agentInitialMessage(
            input.description,
            firstTask,
            welcome ? { locale: currentText().locale } : null,
          ),
          // The host applies the pair before it queues the initial message. A host without the
          // capability starts its own default.
          ...(input.provider &&
          input.model &&
          hasCapability(serverCapabilities.current, serverId, TEAM_AGENT_CREATE_MODEL_CAPABILITY)
            ? {
                provider: input.provider,
                model: input.model,
                ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
              }
            : {}),
        };
        const operation = hasCapability(serverCapabilities.current, serverId, AGENT_CREATE_OPERATION_CAPABILITY)
          ? createOperationId([serverId, body])
          : null;
        const created = await request(
          "POST",
          TEAM_API_ROUTES.agents.all,
          decodeAgent,
          operation ? { ...body, operationId: operation.id } : body,
        ).catch((error: unknown) => {
          operation?.failed();
          throw error;
        });
        setAgents((current) => [
          ...current.filter((agent) => agent.id !== created.id),
          projectAgent(serverId, created, null),
        ]);
        // The create route has no colour. The agent keeps the nearest hue when the colour is not set.
        if (input.avatarColor && hostKeepsAgentColors(serverCapabilities.current.get(serverId))) {
          await writeHostAgentColor(teamApi(serverId), created.id, input.avatarColor).then(
            (colors) => applyHostColors(serverId, colors),
            () => supportLog.add("warn", "app", "The new agent's colour was not saved."),
          );
        }
        // The host hides the setup message, so the first task goes as the user's own message after it.
        // The agent exists now, so a failure does not fail the create: the user sends the task again.
        if (welcome && firstTask)
          await request(
            "POST",
            TEAM_API_ROUTES.agent.messages(created.id),
            (value) => {
              if (!isQueuedMessageReceipt(value)) throw new Error("The host returned an invalid message receipt.");
              return value;
            },
            {
              text: firstTask,
              attachmentDraftIds: [],
              replyToMessageId: null,
              timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              clientMessageId: Crypto.randomUUID(),
            },
            serverId,
          ).catch((error: unknown) => {
            supportLog.add("warn", "app", "The new agent's first task was not sent.");
            const text = currentText();
            showFailureAlert(
              error,
              "agent",
              text.t("mobile.chat.outbox.failed"),
              text.errorMessage(error, text.t("mobile.onboarding.task.sendFailed")),
            );
          });
        return created.id;
      },
      updateAgent: async (input: UpdateAgentInput, serverId = activeServerIdRef.current ?? undefined) => {
        if (!serverId || !agentsRef.current.some((agent) => agent.id === input.agentId && agent.serverId === serverId))
          throw new Error(currentText().t("mobile.workspace.error.agentUnavailableOnHost"));
        const supportsPendingRuntime = hasCapability(
          serverCapabilities.current,
          serverId,
          AGENT_PENDING_RUNTIME_CAPABILITY,
        );
        // While the agent works, the released agent route refuses a provider or account change. A host
        // with `agent-pending-runtime-v1` queues the runtime change on its own route and applies it to
        // new threads immediately and to the agent once current work finishes.
        const runtimeChange = supportsPendingRuntime ? pendingRuntimeUpdateBody(input) : null;
        if (runtimeChange) {
          await request("POST", AGENT_PENDING_RUNTIME_ROUTES.update, ignoreResponse, runtimeChange, serverId);
          const summaries = await request("GET", TEAM_API_ROUTES.agents.all, decodeAgentSummaries, undefined, serverId);
          replaceServerAgents(serverId, summaries, true);
          return;
        }
        const { avatarColor, avatarHue, provider, model, reasoningEffort, providerAccountId, ...profileFields } = input;
        const splitRuntime = supportsPendingRuntime
          ? pendingRuntimeUpdateBody({
              agentId: input.agentId,
              ...(provider === undefined ? {} : { provider }),
              ...(model === undefined ? {} : { model }),
              ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
              ...(providerAccountId === undefined ? {} : { providerAccountId }),
            })
          : null;
        const other = splitRuntime
          ? profileFields
          : {
              ...profileFields,
              ...(provider === undefined ? {} : { provider }),
              ...(model === undefined ? {} : { model }),
              ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
            };
        // On the released route, a hue without a colour also clears the colour.
        const color = avatarColor !== undefined ? avatarColor : avatarHue === undefined ? undefined : null;
        // A host with `agent-colors-v1` keeps the colour, and sets the hue from it. An older host gets
        // only the hue, which the picker gives as the nearest hue of the colour.
        const colorRoute = color !== undefined && hostKeepsAgentColors(serverCapabilities.current.get(serverId));
        const payload = updateAgentPayload(
          colorRoute && color !== null ? other : { ...other, ...(avatarHue === undefined ? {} : { avatarHue }) },
        );
        if (!colorRoute || Object.keys(payload).length > 1) {
          const updated = await request(
            "PATCH",
            TEAM_API_ROUTES.agent.one(input.agentId),
            decodeAgent,
            payload,
            serverId,
          );
          setAgents((current) =>
            current.map((agent) =>
              agent.id === updated.id && agent.serverId === serverId
                ? projectAgent(serverId, updated, hostColors.current[serverId]?.[updated.id] ?? null)
                : agent,
            ),
          );
        }
        if (colorRoute && color !== undefined && (color !== null || hostColors.current[serverId]?.[input.agentId]))
          applyHostColors(serverId, await writeHostAgentColor(teamApi(serverId), input.agentId, color));
        if (splitRuntime) {
          await request("POST", AGENT_PENDING_RUNTIME_ROUTES.update, ignoreResponse, splitRuntime, serverId);
          const summaries = await request("GET", TEAM_API_ROUTES.agents.all, decodeAgentSummaries, undefined, serverId);
          replaceServerAgents(serverId, summaries, true);
        } else if (providerAccountId !== undefined) {
          await hostRequests.actions.setAgentProviderAccount(
            { agentId: input.agentId, accountId: providerAccountId },
            serverId,
          );
        }
      },
      setAgentAvatar: async (agentId, image, serverId) => {
        if (!agentsRef.current.some((agent) => agent.id === agentId && agent.serverId === serverId))
          throw new Error(currentText().t("mobile.workspace.error.agentUnavailableOnHost"));
        const updated = await request(
          image ? "PUT" : "DELETE",
          TEAM_API_ROUTES.agent.avatar(agentId),
          decodeAgent,
          undefined,
          serverId,
          image ?? undefined,
        );
        if (image && updated.avatarUrl) {
          queryClient.setQueryData(
            queryKeys.agentAvatar(queryScope, serverId, agentId, updated.avatarUrl),
            saveAgentAvatar(serverId, agentId, updated.avatarUrl, `data:${image.mimeType};base64,${image.base64}`),
          );
        }
        setAgents((current) =>
          current.map((agent) =>
            agent.id === updated.id && agent.serverId === serverId
              ? projectAgent(serverId, updated, hostColors.current[serverId]?.[updated.id] ?? null)
              : agent,
          ),
        );
      },
      deleteAgent: (agentId, serverId) => runTeamRequest(deleteAgent(teamApi(serverId), agentId)),
      interruptTurn: (agentId, turnId, serverId) =>
        runTeamRequest(interruptAgentTurn(teamApi(serverId), agentId, turnId)),
      loadConversation,
      loadConversationAround,
      loadLatestMessages,
      loadOlderMessages,
      uploadAttachment: async (agentId, input, targetServerId, onProgress) => {
        const serverId = targetServerId ?? agentsRef.current.find((candidate) => candidate.id === agentId)?.serverId;
        if (!serverId) throw new Error(currentText().t("mobile.workspace.error.agentUnavailable"));
        return runTeamRequest(uploadAttachmentDraft(teamApi(serverId, onProgress), input));
      },
      discardAttachment: async (agentId, attachmentId, targetServerId) => {
        const serverId = targetServerId ?? agentsRef.current.find((candidate) => candidate.id === agentId)?.serverId;
        if (!serverId) throw new Error(currentText().t("mobile.workspace.error.agentUnavailable"));
        await runTeamRequest(discardAttachmentDraft(teamApi(serverId), attachmentId));
      },
      sendMessage: async (
        agentId,
        text,
        attachmentDraftIds = [],
        replyToMessageId = null,
        targetServerId,
        clientMessageId,
        createArtifact,
        busy,
      ) => {
        const serverId = targetServerId ?? agentsRef.current.find((candidate) => candidate.id === agentId)?.serverId;
        if (!serverId) throw new Error(currentText().t("mobile.workspace.error.agentUnavailable"));
        if (createArtifact && !hasCapability(serverCapabilities.current, serverId, ARTIFACT_REQUEST_CAPABILITY))
          throw new Error(currentText().t("error.team.claudeAiToolsUnsupported"));
        // A host without `message-queue-only-v1` follows the agent's busy-message mode, as on desktop.
        const queueOnly =
          busy === "queue" && hasCapability(serverCapabilities.current, serverId, MESSAGE_QUEUE_ONLY_CAPABILITY);
        const receipt = await request(
          "POST",
          queueOnly
            ? MESSAGE_QUEUE_ONLY_ROUTE
            : createArtifact
              ? ARTIFACT_REQUEST_ROUTE
              : TEAM_API_ROUTES.agent.messages(agentId),
          (value) => {
            if (!isQueuedMessageReceipt(value)) throw new Error("The host returned an invalid message receipt.");
            return value;
          },
          {
            text,
            attachmentDraftIds,
            replyToMessageId,
            ...(createArtifact || queueOnly ? { agentId } : {}),
            ...(createArtifact && queueOnly ? { createArtifact: true } : {}),
            // The host uses this phone's zone for a routine the agent creates from the message.
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            ...(clientMessageId ? { clientMessageId } : {}),
          },
          serverId,
        );
        // Steer: the message the host queued goes into the running turn, as Steer on its queue row.
        // A host that steers each message took it in already. A failed steer leaves it in the queue.
        const turnId = conversationStore.get(agentId)?.activeTurnId;
        const queued = receipt.deliveries.find(
          (delivery) => delivery.recipientAgentId === agentId && delivery.status === "queued",
        );
        if (busy === "steer" && turnId && queued) {
          await request(
            "POST",
            TEAM_API_ROUTES.agent.queueSteer(agentId),
            ignoreResponse,
            { deliveryId: queued.id, expectedTurnId: turnId },
            serverId,
          ).catch(() => undefined);
        }
        return conversationMessageId(receipt, agentId);
      },
      respondToPrompt: async (agentId, input) => {
        const activeServer = currentActiveServer();
        const agent = agentsRef.current.find((candidate) => candidate.id === agentId);
        const snapshot = conversationStore.get(agentId);
        const message = snapshot?.messages.find(
          (item) =>
            item.turnId === snapshot.activeTurnId &&
            item.questionPrompt?.requestId === input.requestId &&
            item.questionPrompt.resolution === null,
        );
        if (
          agent?.serverId !== activeServer.id ||
          !showsOnline(activeServer) ||
          !message?.questionPrompt ||
          message.questionPrompt.resolution ||
          !snapshot?.activeTurnId ||
          message.turnId !== snapshot.activeTurnId
        ) {
          throw new Error(currentText().t("mobile.workspace.error.formUnavailable"));
        }
        await request("POST", TEAM_API_ROUTES.respond.prompt, ignoreResponse, {
          requestId: input.requestId,
          answers: input.answers,
        });
        // The answer is committed even if a subsequent refresh loses connection.
        void loadConversation(agentId).catch(() => undefined);
      },
      hideAgent: (agentId, targetServerId) => {
        const server = serversRef.current.find((candidate) => candidate.id === targetServerId) ?? currentActiveServer();
        const serverId = server.id;
        if (hostOwnsHide(serverCapabilities.current.get(serverId), server.role)) {
          // The host owns the hide. The phone removes the pin, as for a local hide.
          if (preferencesRef.current[serverId]?.pinned.includes(agentId))
            updatePreferences(serverId, (current) => ({
              ...current,
              pinned: current.pinned.filter((id) => id !== agentId),
            }));
          if (!hostHiddenRef.current[serverId]?.includes(agentId)) changeHostHidden(serverId, agentId, true);
          return;
        }
        const saved = updatePreferences(serverId, (current) => ({
          ...current,
          hidden: [...new Set([...current.hidden, agentId])],
          pinned: current.pinned.filter((id) => id !== agentId),
        }));
        mobileAnalytics.track("conversation_action", { action: "hide", result: saved ? "succeeded" : "failed" });
      },
      unhideAgent: (agentId) => {
        const serverId = currentActiveServer().id;
        // Restore removes the local hide too, so the agent shows again on this phone.
        const saved = updatePreferences(serverId, (current) => ({
          ...current,
          hidden: current.hidden.filter((id) => id !== agentId),
        }));
        if (
          hostOwnsHide(serverCapabilities.current.get(serverId), currentActiveServer().role) &&
          hostHiddenRef.current[serverId]?.includes(agentId)
        ) {
          changeHostHidden(serverId, agentId, false);
          return;
        }
        mobileAnalytics.track("conversation_action", { action: "unhide", result: saved ? "succeeded" : "failed" });
      },
      markAgentRead,
      markAllRead: async () => {
        const serverId = activeServerIdRef.current;
        // The agents and the channels mark read together; the first failure is the one that shows.
        const results = await Promise.allSettled([
          markAllRead(),
          serverId ? channelStore.markAllRead(serverId, Crypto.randomUUID) : undefined,
        ]);
        const failure = results.find((result) => result.status === "rejected");
        if (failure) throw failure.reason;
      },
      markAgentUnread: (agentId, serverId) => {
        markAgentRead(agentId, null, serverId);
      },
      settleAgentChats: markAgentsRead,
      markAgentUnreadFrom,
      hideChannel: (id, serverId) =>
        Boolean(updatePreferences(serverId, (current) => setChannelHidden(current, id, true))),
      unhideChannel: (id, serverId) =>
        Boolean(updatePreferences(serverId, (current) => setChannelHidden(current, id, false))),
      toggleChannelPin: (channelId, serverId) => {
        let result: "pinned" | "unpinned" = "pinned";
        const saved = updatePreferences(serverId, (current) => {
          const pinned = current.pinnedChannels ?? [];
          if (!canToggleChatPin(pinned, current.pinned, channelId)) return current;
          result = pinned.includes(channelId) ? "unpinned" : "pinned";
          return {
            ...current,
            pinnedChannels: result === "unpinned" ? pinned.filter((id) => id !== channelId) : [...pinned, channelId],
          };
        });
        if (!saved || (result === "pinned" && !saved.pinnedChannels?.includes(channelId))) return "error";
        return result;
      },
      setChatPins: (serverId, items) => {
        const saved = updatePreferences(serverId, (current) => withPhoneSidebarPins(current, items));
        // The new order is in `pinOrder` too, so the check in `updatePreferences` sees no change to send.
        if (saved?.pinOrder) pushSidebarPins(serverId);
        return saved !== null;
      },
      readChatPins: (serverId) => phoneSidebarPins(preferencesRef.current[serverId] ?? preferenceStore.read(serverId)),
      toggleWorkflowPin: (workflowId, serverId) => {
        let result: "pinned" | "unpinned" = "pinned";
        const saved = updatePreferences(serverId, (current) => {
          const pinned = current.pinnedWorkflows ?? [];
          result = pinned.includes(workflowId) ? "unpinned" : "pinned";
          return {
            ...current,
            pinnedWorkflows: result === "unpinned" ? pinned.filter((id) => id !== workflowId) : [...pinned, workflowId],
          };
        });
        return saved ? result : "error";
      },
      reconcileWorkflowPins: (serverId, workflowIds) => {
        const pinned = preferencesRef.current[serverId]?.pinnedWorkflows;
        if (!pinned?.some((id) => !workflowIds.includes(id))) return;
        updatePreferences(serverId, (current) => ({
          ...current,
          pinnedWorkflows: (current.pinnedWorkflows ?? []).filter((id) => workflowIds.includes(id)),
        }));
      },
      toggleSectionCollapsed: (serverId, sectionId, sectionIds) => {
        updatePreferences(serverId, (current) => {
          const collapsed = (current.collapsedSections ?? []).filter((id) => sectionIds.includes(id));
          return {
            ...current,
            collapsedSections: collapsed.includes(sectionId)
              ? collapsed.filter((id) => id !== sectionId)
              : [...collapsed, sectionId],
          };
        });
      },
      toggleAgentPin: (agentId, targetServerId) => {
        const serverId = targetServerId ?? currentActiveServer().id;
        const pinned = preferencesRef.current[serverId]?.pinned ?? NO_IDS;
        const pinnedChannels = preferencesRef.current[serverId]?.pinnedChannels ?? NO_IDS;
        if (!canToggleChatPin(pinned, pinnedChannels, agentId)) return "error";
        if (pinned.includes(agentId)) {
          return updatePreferences(serverId, (current) => ({
            ...current,
            pinned: current.pinned.filter((id) => id !== agentId),
          }))
            ? "unpinned"
            : "error";
        }
        return updatePreferences(serverId, (current) => ({
          ...current,
          pinned: [...new Set([...current.pinned, agentId])],
        }))
          ? "pinned"
          : "error";
      },
    };
    return trackWorkspaceActions(workspace, () => ({
      agents: agentsRef.current,
      pinnedAgentIds: currentPinnedAgentIds(),
    }));
  }, [
    linkLocalServers,
    browser,
    workflows,
    hostRequests,
    chatHistory,
    restoreConversation,
    restoreTaskConversation,
    persistServer,
    request,
    teamApi,
    queryClient,
    queryScope,
    directory,
    directoryRefresh,
    refreshHosts,
    refreshMemberships,
    reorderServers,
    rememberServer,
    applySidebarLayout,
    channelStore,
    conversationStore,
    liveState,
    sendApproval,
    hostedServerStarting,
    forgetServer,
    loadConversation,
    loadConversationAround,
    loadLatestMessages,
    loadOlderMessages,
    markAgentRead,
    markAgentUnreadFrom,
    markAllRead,
    markAgentsRead,
    updatePreferences,
    changeHostHidden,
    applyHostColors,
    pushSidebarPins,
    preferenceStore,
    endStartup,
    replaceServerAgents,
  ]);

  const activeServer = useMemo(
    () => servers.find((server) => server.id === activeServerId) ?? EMPTY_SERVER,
    [servers, activeServerId],
  );
  const activeServerHasPreferences = Boolean(preferences[activeServer.id]);
  const activeAgents = useMemo(
    () =>
      activeServerHasPreferences
        ? agents.filter((agent) => agent.serverId === activeServer.id && !hiddenAgentIds.includes(agent.id))
        : NO_AGENTS,
    [activeServerHasPreferences, agents, activeServer.id, hiddenAgentIds],
  );
  const searchAgents = useMemo(() => {
    const joined = new Set(servers.map((server) => server.id));
    const shown = (agent: MobileAgent) =>
      joined.has(agent.serverId) &&
      !preferences[agent.serverId]?.hidden.includes(agent.id) &&
      !hostHidden[agent.serverId]?.includes(agent.id);
    return [
      ...agents.filter((agent) => agent.serverId === activeServer.id && shown(agent)),
      ...agents.filter((agent) => agent.serverId !== activeServer.id && shown(agent)),
    ];
  }, [agents, servers, preferences, hostHidden, activeServer.id]);
  const hiddenAgents = useMemo(
    () => agents.filter((agent) => agent.serverId === activeServer.id && hiddenAgentIds.includes(agent.id)),
    [agents, activeServer.id, hiddenAgentIds],
  );
  const hiddenAgentIdsByServer = useMemo(() => {
    const byServer: Record<string, readonly string[]> = {};
    for (const [serverId, current] of Object.entries(visiblePreferences)) byServer[serverId] = current.hidden;
    return byServer;
  }, [visiblePreferences]);
  const hiddenChannelIdsByServer = useMemo(() => {
    const byServer: Record<string, readonly string[]> = {};
    for (const [serverId, current] of Object.entries(preferences))
      byServer[serverId] = current.hiddenChannels ?? NO_IDS;
    return byServer;
  }, [preferences]);
  const pinnedAgentIdsByServer = useMemo(() => {
    const byServer: Record<string, readonly string[]> = {};
    for (const [serverId, current] of Object.entries(visiblePreferences)) byServer[serverId] = current.pinned;
    return byServer;
  }, [visiblePreferences]);
  const state = useMemo<MobileWorkspaceState>(() => {
    /**
     * The checks of the role and the capabilities of a server. The workspace uses the capabilities of
     * the connection; `knownServerChecks` uses those of the last connection, as if the host were online.
     */
    const serverChecks = (
      capabilities: ServerCapabilities,
      online: (server: MobileServer) => boolean,
    ): ServerChecks => {
      /** An owner or admin of an online host that serves `capability`. The host checks the role again. */
      const administers = (serverId: string, capability: string) => {
        const server = servers.find((candidate) => candidate.id === serverId);
        return Boolean(
          server &&
            online(server) &&
            canAdministerServer(server.role) &&
            hasCapability(capabilities, serverId, capability),
        );
      };
      /**
       * The same rule as `serverCanManageMcp` on the desktop: an owner or admin of an online host that
       * serves `mcp-servers-v1`, or a member when the host also serves `mcp-member-access-v1`. The host
       * lets a member change only the servers that the member added.
       */
      const managesMcp = (serverId: string) =>
        administers(serverId, MCP_SERVERS_CAPABILITY) ||
        Boolean(
          servers.some((server) => server.id === serverId && online(server)) &&
            hasCapability(capabilities, serverId, MCP_SERVERS_CAPABILITY) &&
            hasCapability(capabilities, serverId, MCP_MEMBER_ACCESS_CAPABILITY),
        );
      return {
        ...createHostRequestChecks(capabilities, { directRooms: true }),
        canEditServerIdentity: (serverId) => administers(serverId, HOST_ADMIN_CAPABILITY),
        canEditServerAppearance: (serverId) => administers(serverId, HOST_APPEARANCE_CAPABILITY),
        canRotateServerKey: (serverId) =>
          servers.find((candidate) => candidate.id === serverId)?.role === "owner" &&
          administers(serverId, HOST_KEY_ROTATION_CAPABILITY),
        canCreateLocalServers: (serverId) =>
          servers.find((candidate) => candidate.id === serverId)?.role === "owner" &&
          administers(serverId, LOCAL_SERVERS_CAPABILITY),
        canRestartServerItself: (serverId) => administers(serverId, HOST_RESTART_CAPABILITY),
        canManageServerTimezone: (serverId) => administers(serverId, HOST_TIMEZONE_CAPABILITY),
        canReadMachineMetrics: (serverId) => administers(serverId, MACHINE_RESOURCES_CAPABILITY),
        canManageAgentMemoryLimit: (serverId) => administers(serverId, AGENT_MEMORY_LIMIT_CAPABILITY),
        canManageMemoryReview: (serverId) => administers(serverId, MEMORY_REVIEW_CAPABILITY),
        canManageSkillLearning: (serverId) => administers(serverId, SKILL_LEARNING_CAPABILITY),
        canManageHomeAgentRules: (serverId) =>
          servers.find((candidate) => candidate.id === serverId)?.role === "owner" &&
          administers(serverId, HOME_AGENT_RULES_CAPABILITY),
        canManageBrowsingMemory: (serverId) => administers(serverId, BROWSING_MEMORY_CAPABILITY),
        canManageBrainContext: (serverId) => administers(serverId, BRAIN_CONTEXT_CAPABILITY),
        canManageRoomsListening: (serverId) => administers(serverId, ROOMS_LISTENING_CAPABILITY),
        canManageThreadAutoArchive: (serverId) => administers(serverId, THREAD_AUTO_ARCHIVE_CAPABILITY),
        canManageServerPersonality: (serverId) => administers(serverId, HOST_PERSONALITY_CAPABILITY),
        servesServerPersonality: (serverId) => {
          const server = servers.find((candidate) => candidate.id === serverId);
          return Boolean(
            server && online(server) && hasCapability(capabilities, serverId, HOST_PERSONALITY_CAPABILITY),
          );
        },
        canManageServerRoles: (serverId) => administers(serverId, AGENT_ACCESS_CAPABILITY),
        canReadServerAudit: (serverId) => administers(serverId, SERVER_AUDIT_CAPABILITY),
        hasAgentAccessLimits: (serverId) => {
          const server = servers.find((candidate) => candidate.id === serverId);
          return Boolean(
            server &&
              online(server) &&
              !canAdministerServer(server.role) &&
              hasCapability(capabilities, serverId, AGENT_ACCESS_CAPABILITY),
          );
        },
        canManageConnectors: (serverId) => administers(serverId, CONNECTORS_CAPABILITY),
        canManageOnePasswordConnector: (serverId) => administers(serverId, ONEPASSWORD_CONNECTOR_CAPABILITY),
        canManageBitwardenConnector: (serverId) => administers(serverId, BITWARDEN_CONNECTOR_CAPABILITY),
        canManageWhatsAppConnector: (serverId) => administers(serverId, WHATSAPP_CONNECTOR_CAPABILITY),
        canManagePasswordManagers: (serverId) => administers(serverId, PASSWORD_MANAGERS_CAPABILITY),
        canControlComputers: (serverId) => administers(serverId, COMPUTER_MANAGEMENT_CAPABILITY),
        canListAccountComputers: (serverId) => administers(serverId, COMPUTER_ACCOUNT_MACHINES_CAPABILITY),
        canManageAgentComputer: (serverId) => administers(serverId, AGENT_COMPUTER_CAPABILITY),
        canManageVault: (serverId) => administers(serverId, VAULT_CAPABILITY),
        canImportVault: (serverId) => administers(serverId, VAULT_IMPORT_CAPABILITY),
        // Any member imports agents; only an owner or admin moves the whole server.
        canImportAgents: (serverId) =>
          servers.some((server) => server.id === serverId && online(server)) &&
          hasCapability(capabilities, serverId, AGENT_IMPORT_CAPABILITY),
        canTransferServer: (serverId) => administers(serverId, INSTANCE_TRANSFER_CAPABILITY),
        canManageVaultApiKeys: (serverId) => administers(serverId, VAULT_V2_CAPABILITY),
        canManageVaultTwoStep: (serverId) => administers(serverId, VAULT_V3_CAPABILITY),
        canManageBrowserProfiles: (serverId) => administers(serverId, BROWSER_PROFILES_CAPABILITY),
        canManageBrowserProxies: (serverId) => administers(serverId, BROWSER_PROXIES_CAPABILITY),
        // The same rule as the Updates section of the desktop Server Settings.
        serverUpdateAccess: (serverId) => {
          if (administers(serverId, HOST_UPDATE_CAPABILITY)) return "admin";
          const server = servers.find((candidate) => candidate.id === serverId);
          return server &&
            online(server) &&
            !canAdministerServer(server.role) &&
            hasCapability(capabilities, serverId, HOST_MEMBER_UPDATE_CAPABILITY)
            ? "member"
            : null;
        },
        canReadServerRelease: (serverId) => hasCapability(capabilities, serverId, HOST_RELEASE_CAPABILITY),
        canManageServerProviderUpdates: (serverId) => administers(serverId, HOST_PROVIDER_UPDATE_CAPABILITY),
        canViewHostedSites: (serverId) =>
          servers.some((server) => server.id === serverId && online(server)) &&
          hasCapability(capabilities, serverId, HOSTED_SITES_CAPABILITY),
        canDeleteHostedSites: (serverId) => administers(serverId, HOSTED_SITES_CAPABILITY),
        canManageProviders: (serverId) => administers(serverId, PROVIDERS_ADMIN_CAPABILITY),
        canManageMcpServers: managesMcp,
        canRelayMcpSignIn: (serverId) =>
          managesMcp(serverId) && hasCapability(capabilities, serverId, SIGN_IN_RELAY_CAPABILITY),
        macAppsUnavailable: (serverId) => hasCapability(capabilities, serverId, MAC_APPS_LIMIT_CAPABILITY),
        canEditUiBlockPreview: (serverId) => hasCapability(capabilities, serverId, UI_BLOCK_PREVIEW_EDIT_CAPABILITY),
        canManageMcpAccess: (serverId) => administers(serverId, MCP_ACCESS_CAPABILITY),
        canAddMarketplaceAgents: (serverId) => administers(serverId, AGENT_INSTALL_CAPABILITY),
        canUpdateMarketplaceAgents: (serverId) => administers(serverId, AGENT_UPDATE_CAPABILITY),
        canManageEvents: (serverId) => administers(serverId, EVENTS_CAPABILITY),
        canManageMissedRuns: (serverId) =>
          administers(serverId, EVENTS_CAPABILITY) && administers(serverId, ROUTINE_RECOVERY_CAPABILITY),
        canManageRoutineResults: (serverId) => administers(serverId, ROUTINE_RESULTS_CAPABILITY),
        canGiveWebhookSecretToAgent: (serverId) => administers(serverId, WEBHOOK_AGENT_SECRET_CAPABILITY),
        canManageAgentSkills: (serverId) => administers(serverId, SKILLS_ADMIN_CAPABILITY),
        canManageSharedTables: (serverId) => administers(serverId, SHARED_TABLES_CAPABILITY),
        canManageAgentFolders: (serverId) => administers(serverId, AGENT_FOLDERS_CAPABILITY),
        canNestSidebarFolders: (serverId) => hasCapability(capabilities, serverId, SIDEBAR_FOLDERS_CAPABILITY),
        canManageAgentAccess: (serverId) => administers(serverId, AGENT_ADMIN_CAPABILITY),
        canManageAgentHostSettings: (serverId) => administers(serverId, AGENT_HOST_SETTINGS_CAPABILITY),
        canManageAgentBackupModels: (serverId) => administers(serverId, AGENT_BACKUP_MODELS_CAPABILITY),
        canManageAgentTaskLimit: (serverId) => administers(serverId, AGENT_TASK_LIMIT_CAPABILITY),
        canManageAgentNewChat: (serverId) => administers(serverId, AGENT_NEW_CHAT_CAPABILITY),
        canManageAgentPlanCard: (serverId) => administers(serverId, AGENT_PLAN_CARD_CAPABILITY),
        canManageAgentDefaults: (serverId) => administers(serverId, AGENT_DEFAULTS_CAPABILITY),
        canManageBackgroundProcesses: (serverId) => administers(serverId, BACKGROUND_PROCESSES_CAPABILITY),
        canManageAgentInstructions: (serverId) => administers(serverId, AGENT_INSTRUCTIONS_CAPABILITY),
        canPublishAgent: (serverId) => administers(serverId, AGENT_PUBLISH_CAPABILITY),
        canManageProviderAccounts: (serverId) => administers(serverId, PROVIDER_ACCOUNTS_CAPABILITY),
        canSetThreadAccount: (serverId) => administers(serverId, AGENT_THREAD_ACCOUNT_CAPABILITY),
      };
    };
    return {
      ...serverChecks(serverCapabilities.current, showsOnline),
      // A server that is not connected shows the rows of its last connection, disabled.
      knownServerChecks: (serverId) => {
        const known = serverCapabilities.current.get(serverId) ?? keptCapabilities.current.get(serverId);
        return known ? serverChecks(new Map([[serverId, known]]), () => true) : null;
      },
      canUseDirectRooms: true,
      browserViewSupport: browser.browserViewSupport,
      sidebarByServer,
      servers: orderedServers,
      memberCountByServer,
      serverDirectoryState,
      serverDirectoryError,
      agents,
      activeServer,
      activeAgents,
      searchAgents,
      hiddenAgents,
      hiddenAgentIdsByServer,
      hiddenChannelIdsByServer,
      pinnedAgentIdsByServer,
      pinnedAgentIds,
      pinnedChannelIds,
      pinnedWorkflowIds,
      collapsedSectionIds,
      hiddenChannelIds,
      hidesAgentsOnServer: (serverId) =>
        hostOwnsHide(serverCapabilities.current.get(serverId), servers.find((server) => server.id === serverId)?.role),
      hiddenAgentsWorkOnServer: (serverId) =>
        hasCapability(serverCapabilities.current, serverId, AGENT_HIDDEN_WORK_CAPABILITY),
      canUnhideAgent: (agentId) =>
        !hostHiddenIds.includes(agentId) ||
        hostOwnsHide(serverCapabilities.current.get(activeServer.id), activeServer.role),
      localServerKind: (serverId) =>
        localServerLinks.computers.has(serverId)
          ? "computer"
          : localServerLinks.parents.has(serverId)
            ? "onComputer"
            : null,
      canSendNotifications: (serverId) =>
        servers.some((server) => server.id === serverId && showsOnline(server)) && supportsPushNotifications(serverId),
    };
  }, [
    localServerLinks,
    browser,
    sidebarByServer,
    orderedServers,
    memberCountByServer,
    serverDirectoryState,
    serverDirectoryError,
    agents,
    servers,
    activeServer,
    activeAgents,
    searchAgents,
    hiddenAgents,
    hiddenAgentIdsByServer,
    hiddenChannelIdsByServer,
    pinnedAgentIdsByServer,
    pinnedAgentIds,
    pinnedChannelIds,
    pinnedWorkflowIds,
    collapsedSectionIds,
    hiddenChannelIds,
    hostHiddenIds,
    supportsPushNotifications,
  ]);
  const value = useMemo<MobileWorkspaceContextValue>(() => ({ ...state, ...actions }), [state, actions]);

  return (
    <WorkspaceContexts value={value} actions={actions}>
      <RecoveryCountdownContext.Provider value={recoveryCountdowns}>
        <View className="flex-1">
          {children}
          <QuickActionsSync
            apiUrl={session.apiUrl}
            userId={session.user.id}
            servers={servers}
            serversReady={serverDirectoryState === "ready"}
            activeServerId={activeServerId}
            agents={directoryAgents}
            preferences={visiblePreferences}
          />
          <ShareExtensionSync
            apiUrl={session.apiUrl}
            userId={session.user.id}
            sessionToken={session.sessionToken}
            servers={orderedServers}
            serversReady={serverDirectoryState === "ready"}
            agents={directoryAgents}
          />
          <ShortcutsSync
            apiUrl={session.apiUrl}
            userId={session.user.id}
            servers={orderedServers}
            serversReady={serverDirectoryState === "ready"}
            agents={directoryAgents}
            preferences={visiblePreferences}
          />
          <NotificationAvatarSync
            servers={servers}
            serversReady={serverDirectoryState === "ready"}
            agents={directoryAgents}
          />
          {/* On a return to the app all servers connect at once. Each one has its own page, ticket and
              Signal socket, and the account service and Signal take several at a time. */}
          {servers.map((server) => (
            <ServerConnection
              key={JSON.stringify([server.id, server.membershipId, server.role === "owner"])}
              owner={server.role === "owner"}
              hostId={server.id}
              publicKey={server.publicKey}
              active={foreground || backgroundSendServers.has(server.id)}
              directory={directory}
              peerHints={peerHints}
              register={registerConnection}
              load={loadServer}
              onStatus={handleConnectionStatus}
              hasWorkspace={hasWorkspace}
              onMembershipChanged={refreshMemberships}
              onTeamEvent={handleTeamEvent}
              onHostOffline={handleHostOffline}
            />
          ))}
        </View>
      </RecoveryCountdownContext.Provider>
    </WorkspaceContexts>
  );
}
