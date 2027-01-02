import { execFile, execFileSync } from "node:child_process";
import { isManagedRuntimeProvider, type ManagedProviderId } from "@pokebots/contracts/agent-providers";
import { ANALYTICS_GENERATIONS, openPanelTransport, ReportQueue } from "@pokebots/telemetry";
import { fileReportStorage } from "@pokebots/telemetry/node";
import { makeWASocket } from "@pokebots/whatsapp/baileys";
import { makePokebotsSignalRepository } from "@pokebots/whatsapp/signal-repository";
import { Effect, Fiber, Schema } from "effect";
import { toAgentRemovalFailed } from "../backend/agent/agent-removal";
import { perAgentScreensEnabled } from "../backend/agent/agent-screens";
import { ROOMS_SENDER, VERIFIED_WORK_SENDER } from "../backend/agent/automatic-senders";
import { toHostedSiteOperationFailed } from "../backend/agent/hosted-site-coordinator";
import { toToolOperationFailed } from "../backend/agent/tool-operation";
import { AgentApiKeys } from "../backend/agent-api-keys";
import { AgentDatabaseSupervisor } from "../backend/agent-data/agent-database-supervisor";
import { AgentTables } from "../backend/agent-data/agent-tables";
import { AgentRoutineStore } from "../backend/agent-routine-store";
import { BrainService, type BrainSkipReason, isBrainConnection } from "../backend/brain-service";
import { CODING_COMPLETION_ON } from "../backend/coding-completion/coding-completion-tool";
import { type CrmHandle, createCrm } from "../backend/crm/crm";
import { CrmError } from "../backend/crm/crm-handle";
import { stripeSource } from "../backend/crm/crm-stripe";
import { diskRestoreEnded, diskRestoring } from "../backend/disk-restore";
import { DiscordConnectFailed, toDiscordConnectFailed } from "../backend/messaging/discord/discord-connect";
import { SlackConnectFailed, toSlackConnectFailed } from "../backend/messaging/slack/slack-connect";
import { nativeIntegrationOfId } from "../backend/native-integrations";
import { routineFlowRoutines } from "../backend/routine-flows/routine-flow-routines";
import { RoutineFlowStore } from "../backend/routine-flows/routine-flow-store";
import {
  createRoutineFlows,
  type RoutineFlowsHandle,
  routineFlowNoticeEvent,
} from "../backend/routine-flows/routine-flows";
import { RoutineResultStore } from "../backend/routine-results/routine-result-store";
import {
  createRoutineResults,
  type RoutineResultsHandle,
  routineResultNoticeEvent,
} from "../backend/routine-results/routine-results";
import { openProviderRunner } from "../backend/runner-client/provider-runner";
import { clearFlatBackground } from "../backend/workflows/flat-background";
import { WorkflowGitHubStore } from "../backend/workflows/workflow-github-store";
import { WorkflowRunStore } from "../backend/workflows/workflow-run-store";
import { WorkflowStore } from "../backend/workflows/workflow-store";
import { WorkflowTriggers, workflowScheduleDueAt } from "../backend/workflows/workflow-triggers";
import {
  createWorkflows,
  type WorkflowNotice,
  type WorkflowsHandle,
  workflowNoticeEvent,
} from "../backend/workflows/workflows";
import { type AcpRegistry, createAcpRegistry } from "./acp-registry";
import { type AgentAdminSettingsService, createAgentAdminSettings } from "./agent-admin-settings";
import { checkDatabaseIntegrityInHost, spawnAgentDatabaseHost } from "./agent-database-host-process";
import { type AgentDefaultsSettingsService, createAgentDefaultsSettings } from "./agent-defaults-settings";
import { agentDisplayEnvironment, hasSeparateAgentDisplay } from "./agent-display";
import { type AgentFolders, createAgentFolders } from "./agent-folders";
import { type AgentHostSettingsService, createAgentHostSettings } from "./agent-host-settings";
import { fitImageForAgent } from "./agent-image-fit";
import { type AgentInstructionsFiles, createAgentInstructionsFiles } from "./agent-instructions-files";
import { type AgentRunnerSupport, agentRunnerSupport, RUNNER_SCRIPT } from "./agent-runner-support";
import { AttachmentPreviews } from "./attachment-previews";
import {
  type BrowserProfileService,
  browserProxyConnection,
  createBrowserProfileService,
} from "./browser-profile-service";
import { buildIdentity } from "./build-identity";
import { ChannelBridgeService } from "./channel-bridge-service";
import { createCrmPreferenceStore, crmSettingsStore } from "./crm-preference-store";
import { feedbackFacts, feedbackSender } from "./feedback";
import { HostReleaseService, readInstallationMode } from "./host-release-service";
import {
  CONTAINER_INSTALL_TIMEOUT_MS,
  CONTAINER_UPDATE_PATHS,
  CONTAINER_UPDATE_TRIGGER,
  currentServerImageBuild,
  HOSTED_UPDATE_TRIGGER,
  HostedUpdateAdapter,
  serverBuildVersion,
} from "./hosted-update-adapter";
import { JoinedIntegrationAccess } from "./joined-integration-access";
import { serverKeeper } from "./keeper-mode";
import { LicenseDesktopService } from "./license-service";
import { LocalSignInWindows } from "./local-sign-in-window";
import { localSkillLearner } from "./local-skill-learner";
import { LocalSkillLibrary } from "./local-skill-library";
import { localSkillTools } from "./local-skill-tools";
import { hidePanelFromWindowSwitchers } from "./mac-panel-activation";
import { MAC_PERMISSION_URLS } from "./mac-permission-urls";
import { NativeIntegrationAccess } from "./native-integration-access";
import { createNativeIntegrationCheck, trackToolAdditions } from "./native-integration-changes";
import { PushNotificationStore } from "./push-notification-store";
import { DESKTOP_USE_MS } from "./push-notifications";
import { RemoteWorkflowError, toRemoteWorkflowError } from "./remote-service-effects";
import { callBridgedRooms, fileBridgedRooms, RoomsService } from "./rooms-service";
import { initialPreferredProvider, needsServerDefaultCliDownload } from "./server-default-provider-clis";
import { SharedRoomsService } from "./shared-rooms-service";
import { sizeWorkflowPicture } from "./workflow-picture-size";
/**
 * The composition root. Every long-lived service the desktop app owns is built here, in one
 * function, in dependency order, and handed back as a single record.
 *
 * **One function on purpose.** Most of these services take their dependencies by value, and a value
 * only type-checks because `tsc` narrows a local across the statements of one function body. Split
 * this into stages and `mainWindow`, `browser`, `teamWebRtcBridge` and the rest would each have to
 * cross a boundary as `T | null`, which is how the entry point ended up with seventeen
 * `() => X | null` accessors and twenty-three unreachable "not ready" guards. A local built above
 * the line that reads it needs neither.
 *
 * **Construct only.** This function does not subscribe the renderer forwarders, register IPC
 * handlers, load the renderer or open event connections - the entry point does, after this returns.
 * The rule keeps the direction of the dependency honest: pull the wiring in here too and the
 * parameter object grows larger than the return value, at which point this is a service locator.
 *
 * **Every step is registered for teardown as it is built**, so a quit that arrives mid-startup
 * stops exactly what exists. `TEARDOWN_ORDER` below, not the order of the pushes, decides what runs
 * when - see `teardown-registry.ts` for why shutdown here is not the reverse of construction.
 */

import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, hostname, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { leadingAddress } from "@pokebots/contracts/chat-tag-references";
import { selfHostedApiOrigin } from "@pokebots/contracts/invite-links";
import type {
  AgentStatus,
  AppVariant,
  BrowserDisplayState,
  CapabilityState,
  CentralAuthState,
  ComputerUseState,
  IntegrationStatus,
  ProviderRuntimeSnapshot,
  SpeechModelStatus,
  VoiceModelStatus,
  VoiceServerSettings,
  VoiceStreamTranscript,
} from "@pokebots/contracts/ipc";
import {
  agentBrowserProfile,
  type ChannelCommand,
  canAdministerServer,
  DEFAULT_APP_LANGUAGE,
  DEFAULT_DYNAMIC_ISLAND_PREFERENCE,
  decodeChannel,
  defaultVoiceSettings,
  IPC_ENDPOINTS,
  isGroqVoiceModelId,
  isLocalVoiceModelId,
  isManagedToolRuntime,
  isUpdateBusyPhase,
  LOCAL_SERVER_ID,
  latestTurnAnswer,
  threadSettlementKey,
} from "@pokebots/contracts/ipc";
import { decodeRecord, requiredString } from "@pokebots/contracts/ipc-decoding";
import { APP_LINK_SCHEME } from "@pokebots/contracts/link-schemes";
import { isValidSemver } from "@pokebots/contracts/release-version";
import { CHANNEL_ROUTES } from "@pokebots/contracts/team-protocol/channels-v1";
import { applyVoiceDictionaryCleanup, extractWorkspaceTerms } from "@pokebots/contracts/voice-dictionary";
import { localeDirection } from "@pokebots/i18n";
import { sourceText } from "@pokebots/i18n/source";
import { createPokebotsLogger, redactSecrets, registerSecretValue, toLogValue } from "@pokebots/logging";
import { REMOTE_ACCOUNT_CHECK_INTERVAL_MS } from "@pokebots/team-client";
import { installRemoteSyncProfileSink } from "@pokebots/team-client/sync-profile";
import {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  globalShortcut,
  Menu,
  Notification,
  nativeImage,
  net,
  powerMonitor,
  screen,
  shell,
  systemPreferences,
  webContents,
} from "electron";
import { pasteCodeLoginSupported } from "../backend/agent/cli-code-login";
import { toMcpGatewayFailed } from "../backend/agent/mcp-gateway";
import { ProviderAccountStore } from "../backend/agent/provider-account-store";
import { AgentMemoryStore } from "../backend/agent-memory-store";
import { AgentLifecycleFailed, AgentService } from "../backend/agent-service";
import { AgentStore } from "../backend/agent-store";
import type { AgentThreadRecord } from "../backend/agent-threads/agent-thread-store";
import { BrowserHost } from "../backend/browser-host";
import { BrowserProfileStore } from "../backend/browser-profiles/browser-profile-store";
import { BrowserProxyStore } from "../backend/browser-profiles/browser-proxy-store";
import { runCauseEffect } from "../backend/effect-boundary";
import { LIBRARY_FOLDERS_FILE, LibraryFoldersStore } from "../backend/library-folders-store";
import { MailboxStore } from "../backend/mailbox-store";
import { McpOAuth } from "../backend/mcp-oauth-provider";
import { discordDriver, downloadDiscordAttachment } from "../backend/messaging/discord/discord-driver";
import { MessagingOperationFailed, MessagingService } from "../backend/messaging/messaging-service";
import { slackDriver } from "../backend/messaging/slack/slack-driver";
import { telegramDriver } from "../backend/messaging/telegram/telegram-driver";
import { whatsAppDriver } from "../backend/messaging/whatsapp/whatsapp-driver";
import { WhatsAppRuntime } from "../backend/messaging/whatsapp/whatsapp-runtime";
import { PASSWORD_MANAGER_BRANDS } from "../backend/password-vault";
import { passwordVaultRouter } from "../backend/password-vault-router";
import { PokebotsDatabase } from "../backend/pokebots-database";
import { sweepProviderTemp } from "../backend/provider-temp";
import { SidebarLayoutStore } from "../backend/sidebar-layout-store";
import { StorageUsageScanner, StorageUsageService } from "../backend/storage-usage";
import { TeamChatStore } from "../backend/team-chat-store";
import { setUnreadableFolders } from "../backend/unreadable-folders";
import { UserBrowsingLog } from "../backend/user-browsing-log";
import { UserFilesBytes } from "../backend/user-files-bytes";
import {
  accountMcpClientMetadataUrl,
  accountServiceFetch,
  centralAuthApiUrl,
  createCentralAuthManager,
  safeStorageCipher,
} from "./account-service-access";
import { AGENT_ACCESS_FILE, AgentAccessStore } from "./agent-access-store";
import { AgentComputerService } from "./agent-computer-service";
import {
  type AgentDefaultsPreferenceStore,
  createAgentDefaultsPreferenceStore,
} from "./agent-defaults-preference-store";
import {
  AgentDockFailed,
  type AgentDockSendAction,
  AgentDockWindowController,
  toAgentDockFailed,
} from "./agent-dock-window";
import { AgentImportService } from "./agent-import-service";
import { AgentInitializationGate } from "./agent-initialization";
import { AgentMarketplaceService } from "./agent-marketplace-service";
import {
  AgentMemoryLimitPreferenceStore,
  type AgentMemoryLimitSetting,
  reloadingAgentMemoryLimit,
} from "./agent-memory-limit-preference-store";
import { AgentNotificationLevelStore, OWNER_NOTIFICATION_KEY } from "./agent-notification-level-store";
import {
  AGENT_RESUME_FILE,
  AGENT_RUNNING_FILE,
  openAgentResumeAfterStop,
  RunningWorkFile,
  writeAgentResume,
} from "./agent-resume-file";
import { AgentTemplateService } from "./agent-template-service";
import { HostAnalytics } from "./analytics";
import { readAnalyticsInstallId } from "./analytics-install-id";
import { analyticsInventoryDayStore, collectAnalyticsInventory } from "./analytics-inventory";
import { catalogPluginSlug, isReportedMcpServerName, loadCatalogPluginServers } from "./analytics-plugin-catalog";
import { AnalyticsPreferenceService } from "./analytics-preference-service";
import { readAnalyticsPreference, saveAnalyticsDefault } from "./analytics-preference-store";
import { providerAuthKind } from "./analytics-provider-auth";
import { AppBehaviorService } from "./app-behavior-service";
import { AppearanceService } from "./appearance-service";
import { ApprovalAutomation, readApprovalAutomation } from "./approval-automation-store";
import { AutomationServer } from "./automation-server";
import { listBackgroundProcesses, stopBackgroundProcess } from "./background-processes";
import { BillingDesktopService } from "./billing-service";
import { managedBitwardenCli } from "./bitwarden-cli-installer";
import { BitwardenConnectorService } from "./bitwarden-connector-service";
import { BitwardenConnectorStore } from "./bitwarden-connector-store";
import { type BrainContextControl, createBrainContextControl } from "./brain-context-preference-store";
import { BrowserDockOverlay } from "./browser-dock-overlay";
import { BrowserEgressClient } from "./browser-egress-client";
import { BrowserEgressHost } from "./browser-egress-host";
import { BrowserPictureInPicture } from "./browser-picture-in-picture";
import { BrowserViewClient } from "./browser-view-client";
import { BrowsingMemoryPreferenceStore } from "./browsing-memory-preference-store";
import { BusyMessageModePreferenceStore } from "./busy-message-mode-preference-store";
import { type CentralAuthManager, isHostNotOnAccount } from "./central-auth-manager";
import { ChatPulls } from "./chat-pulls";
import { ChatVisualPreviewer } from "./chat-visual-preview";
import {
  type ClaudeAiToolsControl,
  claudeAiToolsControl,
  createClaudeAiToolsPreferenceStore,
} from "./claude-ai-tools-preference-store";
import {
  type ClaudeCompactWindowControl,
  claudeCompactWindowControl,
  createClaudeCompactWindowPreferenceStore,
} from "./claude-compact-window-preference-store";
import {
  type ClaudeUserSetupControl,
  claudeUserSetupControl,
  createClaudeUserSetupPreferenceStore,
} from "./claude-user-setup-preference-store";
import { CodingCompletionHost } from "./coding-completion-host";
import { CodingGitHubReader } from "./coding-github";
import { createComputerIdle } from "./computer-idle";
import { computerLiveViewUrl } from "./computer-live-view";
import {
  type ComputerUseActorDirectory,
  cachedComputerUseActorLabels,
  computerUseRefusalText,
} from "./computer-use-actors";
import { COMPUTER_USE_REMOTE_ACTOR, ComputerUseCoordinator, computerUseActor } from "./computer-use-coordinator";
import { ComputerUseHighlightController } from "./computer-use-highlight-window";
import { applicationBundlePath, applicationIconName } from "./computer-use-permission-app";
import { ComputerUsePermissionHelpWindowController } from "./computer-use-permission-help-window";
import {
  appNameOfPid,
  COMPUTER_USE_ACTION_MAX_AGE_MS,
  COMPUTER_USE_CURSOR_MAX_AGE_MS,
  chooseTarget,
  liveSession,
  pointerOnDesktop,
} from "./computer-use-target-window";
import { ConnectionDropLog } from "./connection-drop-log";
import { appendConnectionLog } from "./connection-log-writer";
import { isSupportedCuaDriverTarget, resolveCuaDriver } from "./cua-driver-artifact";
import { CuaDriverDaemonClient } from "./cua-driver-daemon-client";
import {
  CuaDriverRuntime,
  cuaDriverCommandAlias,
  cuaDriverDrivesWayland,
  resolveCuaDriverEndpoint,
} from "./cua-driver-runtime";
import { type CustomAgentChanges, createCustomAgentChanges } from "./custom-agent-changes";
import { CUSTOM_AGENTS_FILE, CustomAgentStore } from "./custom-agent-store";
import { type CustomProviderChanges, createCustomProviderChanges } from "./custom-provider-changes";
import { CustomProviderStore } from "./custom-provider-store";
import { MCP_OAUTH_REDIRECT_URL } from "./deep-link-router";
import { desktopShowsAgentEvent } from "./desktop-notifications";
import { shouldAutoStartHost } from "./development-profile";
import {
  applyDevelopmentRemoteAccount,
  type DevelopmentRemoteRole,
  readDevelopmentClientTransport,
  readDevelopmentHostEmail,
  startDevelopmentRemoteRole,
} from "./development-remote-bootstrap";
import { scaleDeviceFrame, spawnDeviceHelper } from "./device-helper-process";
import { DeviceService, type DeviceSource, devicesSupportedOn } from "./device-service";
import { DeviceViewClient } from "./device-view-client";
import { performDynamicIslandCriticalAction } from "./dynamic-island-actions";
import { DynamicIslandFailed, DynamicIslandWindowController, toDynamicIslandFailed } from "./dynamic-island-window";
import {
  createExternalLinkPreferenceStore,
  ExternalLinkOpener,
  type ExternalLinkPreferenceStore,
} from "./external-link-opener";
import { githubAppConfig } from "./github-connector-config";
import { GitHubConnectorService } from "./github-connector-service";
import { GitHubConnectorStore } from "./github-connector-store";
import { GitHubRelay, receiveGitHubDelivery } from "./github-relay";
import { createGitHubRest, type WorkflowGitHubDirectory, workflowGitHubDirectory } from "./github-rest";
import { githubSkillSource } from "./github-skill-source";
import { hermesRoot } from "./hermes-import-reader";
import { HermesImportService } from "./hermes-import-service";
import { HermesInstaller } from "./hermes-installer";
import { createHomeAgentRulesControl, type HomeAgentRulesControl } from "./home-agent-rules-preference-store";
import { HostEventsRuntime } from "./host-events-runtime";
import {
  agentWebhookRoutineWriter,
  HostEventsService,
  hostAgentWebhookKeys,
  type WebhookDeliveryReport,
} from "./host-events-service";
import { HostService } from "./host-service";
import { HostTurnLimitsPreferenceStore } from "./host-turn-limits-preference-store";
import { HostUpdateCoordinator } from "./host-update-coordinator";
import { CLIENT_USE_WINDOW_MS, HostedServerActivity } from "./hosted-server-activity";
import {
  applyHostedServerAccount,
  type HostedServerEnvironment,
  hostedServerStorageGb,
} from "./hosted-server-bootstrap";
import { HostedServerDesktopService, withHostingDeveloperKey } from "./hosted-server-service";
import { HostedServerStartRetry } from "./hosted-server-start-retry";
import { HostedSiteDesktopService } from "./hosted-site-service";
import { IDLE_RELEASE_SECONDS, type IdleReleaseWork } from "./idle-release";
import { IdleRestart } from "./idle-restart";
import { IndependentServer } from "./independent/server";
import { loadIngressQueueKey } from "./ingress-queue-key";
import { InstanceTransferService } from "./instance-transfer-service";
import { InterfaceSizeService } from "./interface-size-service";
import { prepareToolRuntimeForTest } from "./ipc/mcp-server-handlers";
import { LanguageService } from "./language-service";
import { LibraryFoldersService } from "./library-folders-service";
import { combineDeviceSources, LimrunDeviceSource, limrunCredentialsPresent } from "./limrun-device-source";
import { LinkAccountService } from "./link-account-service";
import { LinkAccountStore } from "./link-account-store";
import { relaunchApp } from "./linux-appimage-relaunch";
import {
  aboveAppsWindowKind,
  onXWayland,
  ozonePlatformArguments,
  setAboveAppsXWayland,
  usesX11Windows,
} from "./linux-wayland-output";
import { createLocalAccessPreferenceStore } from "./local-access";
import { LocalAccessServer } from "./local-access-server";
import { createCachedIntegrationCredential, currentIntegrationCredential } from "./local-integration-credential";
import { localRoutineFeedDocument } from "./local-routine-calendar";
import {
  formatLocalServerMembersRequest,
  type LocalServerChildEnvironment,
  LocalServerMarketplace,
  LocalServerMembers,
  reportLocalServerWorkingAgents,
  startLocalServerChild,
} from "./local-server-child";
import { LOCAL_SERVERS_FILE } from "./local-servers/local-server-registry";
import { LocalServers, sandboxArguments } from "./local-servers/local-servers";
import { createLoginItem } from "./login-item";
import { LogoColorService } from "./logo-color-service";
import type { MacHapticFeedback } from "./mac-haptic-feedback";
import { isHotKeyHeldAlone } from "./mac-hot-key-probe";
import { MACHINE_ALERTS_PREFERENCE_FILE, MachineAlertMonitor, MachineAlertPreferenceStore } from "./machine-alerts";
import { MachineMetricsSampler } from "./machine-metrics";
import {
  computerUseCoveringWindowIds,
  computerUseDesktopPoint,
  computerUseDesktopRect,
  computerUseDisplays,
  createAgentDockWindow,
  createComputerUseHighlightWindow,
  createComputerUsePermissionHelpWindow,
  createDynamicIslandWindow,
  createQuickChatWindow,
  loadAgentDockRenderer,
  loadBrowserDockRenderer,
  loadComputerUseHighlightRenderer,
  loadComputerUsePermissionHelpRenderer,
  loadDynamicIslandRenderer,
  loadQuickChatRenderer,
  type MainWindowController,
  sendComputerUseHighlightPlacement,
  showMainWindow,
} from "./main-window";
import {
  DATA_SKILL_SLUG,
  ManagedSkillService,
  ManagedSkillWorkspaces,
  POKEBOTS_GUIDE_SKILL_SLUG,
  ROOMS_SKILL_SLUG,
  SECOND_BRAIN_SKILL_SLUG,
  SKILL_CREATOR_SKILL_SLUG,
} from "./managed-skill-service";
import {
  MCP_ACCESS_FILE,
  type McpAccessControl,
  McpAccessStore,
  mcpAgentsRefresh,
  sameMcpAgents,
} from "./mcp-access-store";
import { McpHostSignIns } from "./mcp-host-sign-ins";
import { McpOAuthProxySettingsFile } from "./mcp-oauth-proxy-store";
import {
  MCP_OAUTH_REDIRECT_PATHS,
  MCP_OAUTH_REDIRECT_PORT,
  startMcpOAuthRedirectServer,
} from "./mcp-oauth-redirect-server";
import { McpOAuthStore } from "./mcp-oauth-store";
import { MCP_SERVER_OWNERS_FILE, McpServerOwnersStore } from "./mcp-server-owners-store";
import { MemoryReviewPreferenceStore } from "./memory-review-preference-store";
import { MessagingCredentialStore } from "./messaging-credential-store";
import { createModelReasoningSupport, MODEL_REASONING_RETRY_WAITS_MS } from "./model-reasoning-probe";
import { ModelReleaseCatalog, ModelVisibility } from "./model-visibility";
import { createNightWindow, nightHourFrom } from "./night-window";
import { NotificationPreferenceStore } from "./notification-preference-store";
import { OnePasswordConnectorService } from "./onepassword-connector-service";
import { OnePasswordConnectorStore } from "./onepassword-connector-store";
import { OnePasswordMachinesService } from "./onepassword-machines-service";
import { OnePasswordMachinesStore } from "./onepassword-machines-store";
import { readOwnDataFolderName } from "./own-data-folder";
import { EncryptedRecordStore } from "./password-managers/encrypted-record-store";
import { managedKeeperCommander } from "./password-managers/keeper-commander-installer";
import { KeeperDriver, keeperKsmRecordSchema, keeperRecordSchema } from "./password-managers/keeper-driver";
import { PasswordManagersService } from "./password-managers/password-managers-service";
import { managedProtonPassCli } from "./password-managers/proton-pass-cli-installer";
import { ProtonPassDriver, protonPassRecordSchema } from "./password-managers/proton-pass-driver";
import { PointerForwardingGate } from "./pointer-forwarding-gate";
import { reportPokebotsLiveUiUpdates, usesPokebotsUpdateJob } from "./pokebots-update-job";
import { PromptCacheTtlPreferenceStore } from "./prompt-cache-ttl-preference-store";
import { ProviderAccountsHost } from "./provider-accounts-host";
import {
  createProviderCliAppVersionStore,
  providerCliAppBuild,
  providerCliAppUpgraded,
} from "./provider-cli-app-version-store";
import { ProviderCredentialStore } from "./provider-credential-store";
import { createProviderDetection, type ProviderDetection } from "./provider-detection";
import { PROVIDER_DETECTION_SETTINGS_FILE, ProviderDetectionSettingsStore } from "./provider-detection-settings-store";
import {
  createProviderEnvironmentPreferenceStore,
  type ProviderEnvironmentControl,
  providerEnvironmentControl,
} from "./provider-environment-store";
import { ProviderHostSignIns } from "./provider-host-sign-ins";
import { startAccountLog, startAgentLog, startProviderLog } from "./provider-log";
import { toProviderRuntimeFailure } from "./provider-runtime-effects";
import { ProviderRuntimeManager, providerRuntimeRoot, runtimeTarget } from "./provider-runtime-manager";
import { ProviderUseSettingsStore } from "./provider-use-settings-store";
import { quickChatDrafts } from "./quick-chat-drafts";
import { QUICK_CHAT_PREFERENCE_FILE, QuickChatPreferenceStore } from "./quick-chat-preference";
import { QuickChatSender } from "./quick-chat-sender";
import { QuickChatSettingsService } from "./quick-chat-settings";
import { QuickChatShortcut } from "./quick-chat-shortcut";
import { QuickChatWindowController } from "./quick-chat-window";
import { RelayedMessagingInstalls } from "./relayed-messaging-installs";
import { decodeQueuedMessageReceipt } from "./remote-agent-decoding";
import { RemoteComputerClient } from "./remote-computer-client";
import { RemoteComputerHost } from "./remote-computer-host";
import { RemoteConnectTrace } from "./remote-connect-trace";
import { createRemoteControlPolicyStore } from "./remote-control-policy-store";
import { createRemoteControlQuestion } from "./remote-control-question";
import { RemoteDesktopManager } from "./remote-desktop-manager";
import { resolveRemoteDesktopRuntime } from "./remote-desktop-runtime-artifact";
import { appendRemoteDiagnosticLog } from "./remote-diagnostics";
import { acceptEmpty, decodeVoid } from "./remote-host-decoding";
import {
  createRemoteNetworkRoutePreferenceStore,
  type RemoteNetworkRoutePreferenceStore,
} from "./remote-network-route-preference-store";
import { watchServerClaims } from "./remote-server-host-directory";
import { RemoteServerManager } from "./remote-server-manager";
import { RemoteSessionCache } from "./remote-session-cache";
import {
  createRemoteSessionReusePreferenceStore,
  type RemoteSessionReusePreferenceStore,
} from "./remote-session-reuse-preference-store";
import { remoteSyncProfileFile } from "./remote-sync-profile-file";
import { createRendererBundles, rendererUpdateSettings } from "./renderer-bundles";
import { sendToRenderer } from "./renderer-ipc";
import { RequestedUpdate, RequestedUpdateRefusal } from "./requested-update";
import { RequiredUpdate } from "./required-update";
import { ResourceMonitor } from "./resource-monitor";
import { StatementTimings } from "./resource-summary";
import { ROOMS_MCP_URL, RoomsListener } from "./rooms-listener";
import {
  createRoomsListeningControl,
  isRoomsConnection,
  type RoomsListeningControl,
} from "./rooms-listening-preference-store";
import { RoutineFeedServer } from "./routine-feed-server";
import { clearRoutineHold, ROUTINE_HOLD_FILE, takeRoutineHold, writeRoutineHold } from "./routine-hold-file";
import type { UncleanExitProperties } from "./run-marker";
import { RunnerPrograms } from "./runner-programs";
import { ScreenCapturer } from "./screen-capture";
import { createScreenPicker } from "./screen-picker/create-screen-picker";
import type { ScreenPickerController } from "./screen-picker/screen-picker-controller";
import { keyringOnlyCipher, type SecretStorageCipher } from "./secret-storage-cipher";
import { SERVER_AUDIT_FILE, ServerAuditStore, serverAuditNames } from "./server-audit-store";
import { AGENT_PROCESS_VARIABLE, agentProcessEnvironment, ServerMemory } from "./server-memory";
import { ServerMode, type ServerModeEnvironment } from "./server-mode";
import { ServerPersonalityPreferenceStore } from "./server-personality-preference-store";
import { ServerSetupPage } from "./server-setup-page";
import { SERVER_TIMEZONE_PREFERENCE_FILE, ServerTimezonePreferenceStore } from "./server-timezone-preference-store";
import {
  configureApplicationProtocol,
  configureAttachmentProtocol,
  configureServerLogoProtocols,
} from "./session-configuration";
import { readOrCreateRunnerId, SessionRunnerClient } from "./session-runner-client";
import { SessionRunnerHost } from "./session-runner-host";
import { isOvhMachine } from "./session-runner-metrics";
import { readSetupState, writeSetupState } from "./setup-store";
import { createShiplyHost, SHIPLY_LOCAL_MEMBER, type ShiplyHost } from "./shiply-host";
import { OWNER_PIN_KEY, SidebarPinStore } from "./sidebar-pin-store";
import { SignInRelayClient } from "./sign-in-relay-client";
import { agentPrintedLink, SignInRelayHost } from "./sign-in-relay-host";
import { SignalIngress } from "./signal-ingress";
import { SkillLearningPreferenceStore } from "./skill-learning-preference-store";
import { SkillMarketplaceService } from "./skill-marketplace-service";
import { SLACK_DEV_CALLBACK_PATH, startSlackDevCallbackServer } from "./slack-dev-callback-server";
import { SpeechPreferenceStore } from "./speech-preference-store";
import { StartupTiming } from "./startup-timing";
import { AGENT_CERTIFICATES_FILE, agentCertificateEnvironment } from "./system-certificates";
import { LEGACY_TEAM_STORE_FILE, TEAM_STORE_FILE, TeamStore } from "./team-store";
import { TeamWebRtcBridge } from "./team-webrtc-bridge";
import { TeamWebRtcClientTransport } from "./team-webrtc-client-transport";
import type { TeardownRegistry } from "./teardown-registry";
import { THEME_PALETTE_DIRECTORY } from "./theme-palette-files";
import {
  createThreadAutoArchiveControl,
  developmentDurationMs,
  GitHubPullRequestStates,
  type ThreadAutoArchiveControl,
  ThreadAutoArchiveScheduler,
} from "./thread-auto-archive";
import { type AutoSettleThread, ThreadSettlementService } from "./thread-settlement";
import { OWNER_SETTLEMENT_KEY, ThreadSettlementStore } from "./thread-settlement-store";
import { TraceFile } from "./trace-file";
import {
  macShipItDirectory,
  readNotInstalledUpdate,
  UPDATE_HANDOVER_FILE,
  UPDATE_INSTALL_RECORD_FILE,
} from "./update-install-guard";
import { recordUpdateInstall } from "./update-install-record";
import { readUpdatePreference, UPDATE_PREFERENCE_FILE, writeUpdatePreference } from "./update-preference-store";
import { checkRestartReadiness, type RestartReadiness, RUNNER_WORK_WITHOUT_PAUSE } from "./update-readiness";
import {
  createDisabledUpdateAdapter,
  electronUpdaterCacheDirectory,
  isNixStoreInstall,
  loadElectronUpdater,
  supportsInstalledUpdates,
  type UpdateAdapter,
  UpdateService,
} from "./update-service";
import { listSiblingPokebotsInstances } from "./update-sibling-instances";
import { UPDATE_SIGNING_PUBLIC_KEYS } from "./update-signing-keys";
import { VaultService } from "./vault-service";
import { VaultStore } from "./vault-store";
import { VerifiedWork } from "./verified-work";
import { VideoPosters } from "./video-posters";
import { VideoReader } from "./video-reader";
import { cleanupTranscriptWithGemini, voiceAiCleanupAvailable } from "./voice-ai-cleanup";
import { VoiceApiKeyStore } from "./voice-api-key-store";
import { openScribeSocket } from "./voice-cloud-stream";
import { VoiceDictionaryStore } from "./voice-dictionary-store";
import {
  BARK_PLUS_MODEL_DIRECTORY,
  COHERE_TRANSCRIBE_MODEL_DIRECTORY,
  PARAKEET_MODEL_DIRECTORY,
  PARAKEET_UNIFIED_MODEL_DIRECTORY,
  removeLegacyWhisperCache,
  SUPERTONIC_MODEL_DIRECTORY,
  VoiceOperationError,
  WHISPER_TURBO_MODEL_DIRECTORY,
} from "./voice-model-service";
import { VoicePreferenceStore } from "./voice-preference-store";
import { createVoiceServerPreferenceStore, VoiceServerService } from "./voice-server-service";
import { spawnVoiceSpeechHost } from "./voice-speech-host-process";
import { VoiceSpeechService } from "./voice-speech-service";
import { spawnVoiceTranscriptionHost } from "./voice-transcription-host-process";
import { VoiceTranscriptionService } from "./voice-transcription-service";
import { WebhookRelay } from "./webhook-relay";
import { WindowsTopmostKeeper } from "./windows-topmost-keeper";
import {
  claudeConfigFolders,
  describeWorkspaceFolder,
  PREVIOUS_WORKSPACE_FOLDER_NAME,
  workspaceFolderAtStart,
} from "./workspace-folder";

const logger = createPokebotsLogger("application-services");

/** A side thread as the automatic settle reads it (`thread-settlement-archived-v1`). */
function autoSettleThread(task: AgentThreadRecord, reason: AutoSettleThread["reason"]): AutoSettleThread {
  return {
    agentId: task.agentId,
    threadId: task.taskId,
    storageThreadId: task.threadId,
    activityAt: Date.parse(task.updatedAt) || 0,
    reason,
  };
}
const SETUP_FILE = "openbot-setup-v2.json";
const ANALYTICS_PREFERENCE_FILE = "openbot-analytics-preference-v1.json";
const ANALYTICS_INVENTORY_FILE = "openbot-analytics-inventory-v1.json";
const ANALYTICS_INSTALL_ID_FILE = "openbot-analytics-install-id-v1.json";
const APPROVAL_AUTOMATION_FILE = "openbot-approval-automation-v3.json";
const V2_APPROVAL_AUTOMATION_FILE = "openbot-approval-automation-v2.json";
const ROUTINE_FEED_FILE = "openbot-routine-feed-v1.json";
const LEGACY_APPROVAL_AUTOMATION_FILE = "openbot-approval-automation-v1.json";
const LANGUAGE_PREFERENCE_FILE = "openbot-language-preference-v1.json";
const LOGO_COLOR_PREFERENCE_FILE = "openbot-logo-color-preference-v1.json";
export const APPEARANCE_PREFERENCE_FILE = "openbot-appearance-preference-v1.json";
const INTERFACE_SIZE_PREFERENCE_FILE = "openbot-interface-size-preference-v1.json";
const NOTIFICATION_PREFERENCE_FILE = "openbot-notification-preference-v1.json";
const PUSH_NOTIFICATION_FILE = "openbot-push-notifications-v1.json";
const BUSY_MESSAGE_MODE_PREFERENCE_FILE = "openbot-busy-message-mode-v1.json";
const PROVIDER_CLI_APP_VERSION_FILE = "openbot-provider-cli-app-version-v1.json";
const AGENT_DEFAULTS_PREFERENCE_FILE = "openbot-agent-defaults-v1.json";
const AGENT_MEMORY_LIMIT_PREFERENCE_FILE = "openbot-agent-memory-limit-v1.json";
const MEMORY_REVIEW_PREFERENCE_FILE = "openbot-memory-review-v1.json";
const SKILL_LEARNING_PREFERENCE_FILE = "openbot-skill-learning-v1.json";
const BROWSING_MEMORY_PREFERENCE_FILE = "openbot-browsing-memory-v1.json";
const USER_BROWSING_FILE = "openbot-browsing-steps-v1.json";
const AGENT_NOTIFICATION_LEVELS_FILE = "openbot-agent-notification-levels-v1.json";
const SIDEBAR_PINS_FILE = "openbot-sidebar-pins-v1.json";
const THREAD_SETTLEMENT_FILE = "pokebots-thread-settlement-v1.json";
const HOST_TURN_LIMITS_PREFERENCE_FILE = "openbot-host-turn-limits-v1.json";
const SERVER_PERSONALITY_PREFERENCE_FILE = "openbot-server-personality-v1.json";
const PROMPT_CACHE_TTL_PREFERENCE_FILE = "openbot-prompt-cache-ttl-v1.json";
const CLAUDE_USER_SETUP_PREFERENCE_FILE = "openbot-claude-user-setup-v1.json";
const HOME_AGENT_RULES_PREFERENCE_FILE = "openbot-home-agent-rules-v1.json";
const BRAIN_CONTEXT_PREFERENCE_FILE = "pokebots-brain-context-v1.json";
const ROOMS_LISTENING_PREFERENCE_FILE = "pokebots-rooms-listening-v1.json";
const THREAD_AUTO_ARCHIVE_PREFERENCE_FILE = "openbot-thread-auto-archive-v1.json";
const CLAUDE_AI_TOOLS_PREFERENCE_FILE = "openbot-claude-ai-tools-v1.json";
const CRM_PREFERENCE_FILE = "openbot-crm-v1.json";
const CLAUDE_COMPACT_WINDOW_PREFERENCE_FILE = "openbot-claude-compact-window-v1.json";
const PROVIDER_ENVIRONMENT_PREFERENCE_FILE = "openbot-provider-environment-v1.json";
const MODEL_VISIBILITY_PREFERENCE_FILE = "openbot-model-visibility-v1.json";
const REMOTE_SESSION_REUSE_PREFERENCE_FILE = "openbot-remote-session-reuse-preference-v1.json";
const LOCAL_ACCESS_PREFERENCE_FILE = "pokebots-local-access-v1.json";
const EXTERNAL_LINK_PREFERENCE_FILE = "openbot-external-link-preference-v1.json";
const REMOTE_NETWORK_ROUTE_PREFERENCE_FILE = "openbot-remote-network-route-v1.json";
const REMOTE_CONTROL_POLICY_FILE = "openbot-remote-control-policy-v1.json";
/** A joined server that sent browser traffic in this time still browses through this computer. */
const EGRESS_QUIET_MS = 2 * 60_000;
/** A request that waits longer than this no longer keeps a computer on battery awake. */
const RECENT_REQUEST_MS = 5 * 60_000;
const APP_BEHAVIOR_PREFERENCE_FILE = "openbot-app-behavior-preference-v1.json";
const DYNAMIC_ISLAND_PREFERENCE_FILE = "openbot-dynamic-island-preference-v1.json";
const BROWSER_STATE_FILE = "openbot-browser-state-v1.json";
const SIDEBAR_LAYOUT_FILE = "openbot-sidebar-layout-v1.json";
const REMOTE_SERVERS_FILE = "openbot-remote-servers-v1.json";
const REMOTE_SESSIONS_FILE = "openbot-remote-sessions-v1.bin";
const LEGACY_REMOTE_DESKTOP_CREDENTIAL_FILE = "openbot-remote-desktop-credential-v1.json";
const CUSTOM_PROVIDERS_FILE = "openbot-custom-providers-v1.json";
const PROVIDER_CREDENTIAL_FILE = "openbot-provider-credentials-v1.json";
const MESSAGING_CREDENTIAL_FILE = "openbot-messaging-credentials-v1.json";
const INGRESS_QUEUE_KEY_FILE = "openbot-ingress-queue-key-v1.json";
/** The MCP sign-ins. Separate from the keys above: a key is typed by the user, a token is not. */
const MCP_OAUTH_FILE = "openbot-mcp-oauth-v1.json";
const MCP_OAUTH_PROXY_FILE = "openbot-mcp-oauth-proxy-v1.json";
/** The one GitHub sign-in of this computer, with the same cipher as the MCP sign-ins. */
const GITHUB_CONNECTOR_FILE = "openbot-github-connector-v1.json";
const LINK_ACCOUNT_FILE = "openbot-link-account-v1.json";
/** The 1Password service account token of this computer, with the same cipher. */
const ONEPASSWORD_CONNECTOR_FILE = "openbot-onepassword-connector-v1.json";
/** The joined servers that this computer set up with 1Password. No secret: the tokens are not kept. */
const ONEPASSWORD_MACHINES_FILE = "openbot-onepassword-machines-v1.json";
/** The Bitwarden API key and master password of a host connection (`bitwarden-connector-v1`), with the same cipher. */
const BITWARDEN_CONNECTOR_FILE = "openbot-bitwarden-connector-v1.json";
/** The Agent Computer API key of this server (`agent-computer-v1`), with the same cipher. */
const AGENT_COMPUTER_FILE = "openbot-agent-computer-v1.json";
const SHIPLY_LINKS_FILE = "openbot-shiply-v1.json";
/** The Proton Pass agent access key of this computer or host, with the same cipher. */
const PROTONPASS_CONNECTOR_FILE = "openbot-protonpass-connector-v1.json";
/** The Keeper Commander config (device key and clone code) of this computer or host, with the same cipher. */
const KEEPER_CONNECTOR_FILE = "openbot-keeper-connector-v1.json";
/** The Keeper Secrets Manager device of this computer or host. A file of its own, so older versions read the first file as before. */
const KEEPER_KSM_FILE = "pokebots-keeper-ksm-v1.json";
/** The logins, payment cards and contact info of the Vault in Server settings, with the same cipher. */
const VAULT_FILE = "openbot-vault-v1.json";
/** Which agent each imported Hermes profile made, so a second import updates that agent. */
const HERMES_IMPORT_LINKS_FILE = "openbot-hermes-imports-v1.json";

/**
 * Where each service stops, as a position in the shutdown sequence rather than a position in the
 * construction sequence. The gaps leave room to insert one without renumbering.
 */
/**
 * What the Computer Use driver is told to record as its host, for its own logs.
 *
 * Advisory only: `cua-driver` does not treat it as a trust signal, and it cannot, because any
 * process can set the variable. The development value is honest about the fact that a dev run is
 * the Electron binary - which is also the name macOS shows in the Privacy & Security panes, and the
 * reason a dev grant does not carry over to a packaged build.
 */
const PACKAGED_BUNDLE_IDENTIFIER = "app.openbot.desktop";
const DEVELOPMENT_BUNDLE_IDENTIFIER = "com.github.Electron";

const TEARDOWN_ORDER = {
  // Before all other steps: from here the app quits, so a kill during the teardown is not a crash.
  runningWork: 8,
  // First, so a process that the teardown ends does not count as a crash.
  resourceMonitor: 9,
  startupTiming: 9.5,
  // Before the updater and the requested update that it drives.
  requiredUpdate: 9.8,
  updater: 10,
  idleRestart: 11,
  hostUpdateCoordinator: 12,
  requestedUpdate: 13,
  hostedServerStartRetry: 14,
  launchPublishRetry: 14.5,
  hostedServerActivity: 15,
  serverMemory: 16,
  serverMode: 17,
  computerUseHighlight: 18,
  agentScreens: 18.5,
  computerUsePermissionHelp: 19,
  dynamicIsland: 20,
  agentDock: 20.5,
  // It stops the picker, so it goes first.
  quickChat: 20.6,
  screenPicker: 20.7,
  machineAlerts: 21,
  themePalettes: 22,
  // Before the browser, so no sign-in opens a tab while it stops.
  providerAccountsHost: 27,
  providerHostSignIns: 28,
  mcpHostSignIns: 29,
  browser: 30,
  browserPictureInPicture: 40,
  localSignIn: 41,
  browserDock: 42,
  browserView: 45,
  deviceView: 45.5,
  managedSkills: 47,
  providerDetection: 48,
  providerRuntimes: 50,
  /** Before the driver and the remote servers: it tells the hosts the computer is gone, then closes its driver child. */
  remoteComputerClient: 54,
  sessionRunnerClient: 54.5,
  /** After the host stops sending calls, before the agent service stops the providers that hold the entries. */
  remoteComputers: 95,
  /** Before the remote servers: each child detaches from its entry when it stops. */
  localServers: 57,
  // Before the remote servers and the 1Password connection: a machine setup sends a token through both.
  onePasswordMachines: 58,
  remoteServers: 60,
  voice: 70,
  speech: 71,
  remoteDesktop: 80,
  // Before messaging, so no routine answer starts a post while the connections stop.
  routineResults: 84,
  // Before the host and the service: no new external message arrives while they stop.
  messaging: 85,
  hostEvents: 85.5,
  // After the connections that hold it.
  signalIngress: 86,
  /** Before the host and the devices: the host bridge stops its recordings while the simulators run. */
  shiply: 89,
  /** Before the host, whose stop waits for its requests: those for a poster end now. */
  videoPosters: 89.5,
  /** Before the host and the agent service: no local program changes an agent while they stop. */
  localAccess: 89.75,
  host: 90,
  /** After the host and the device view: their sockets close before the helpers stop. */
  devices: 90.5,
  /** Before the team WebRTC bridge: the computer proxy streams stop before their channels. */
  browserEgress: 99,
  teamWebRtcBridge: 100,
  // Before the agent service, so no handoff is sent to an agent while the service stops.
  routineFlows: 103,
  // Before the agent service, so no workflow step is sent to an agent while the service stops.
  workflows: 103.5,
  // Before the agent service, so no agent tool reads the CRM while it stops.
  crm: 103.75,
  // Before the agent service, so no calendar read finds it stopping.
  routineFeed: 104,
  mcpOAuthRedirect: 105,
  // Before the agent service. It holds no file an agent reads; only a CLI run that waits is stopped.
  onePasswordConnector: 106,
  bitwardenConnector: 106.5,
  // Before the agent service. It holds no file an agent reads; only a CLI run that waits is stopped.
  passwordManagers: 106.75,
  // Before the GitHub connection and the agent service: a sweep reads both.
  threadAutoArchive: 106.9,
  // Before the GitHub connection and the agent service: a sweep reads GitHub and wakes agents.
  codingCompletion: 106.92,
  // Before the agent service: it refreshes the agents' sessions.
  nativeIntegrationCheck: 106.94,
  // Before the agent service: a listener starts turns in it.
  roomsListener: 106.95,
  // Before the agent service: it writes room messages into channels.
  channelBridge: 106.97,
  // Before the agent service, so no agent is handed a token file that is being removed.
  githubConnector: 107,
  // Before the agent service, so no payment wait outlives the agents that asked for it.
  linkAccount: 107.5,
  // Before the agent service, so no script starts a run while the service stops.
  automation: 108,
  storageUsage: 109,
  service: 110,
  // After the agent service, which stops the clients in the runner first.
  providerRunner: 110.2,
  // After the agent service, which stops the provider processes and with them each `cua-driver mcp`
  // proxy. A turn that starts while the service stops still finds the daemon (#6494).
  cuaDriver: 110.5,
  mcpOAuth: 111,
  analytics: 112,
  // After all account consumers have stopped.
  centralAuth: 115,
  // After the service, so the turns that end while the services stop are still written.
  trace: 120,
  // After the service, so the lines its providers write while they stop are kept.
  providerLog: 121,
  // After the service, so a deletion that fails while the service stops is kept.
  agentLog: 122,
  // After the account, so a session write that fails while it stops is kept.
  accountLog: 123,
  // Last: every step above can still write.
  database: 130,
} as const;

export interface ApplicationServiceContext {
  /**
   * The window that exists now, by value. Anything that must survive a macOS close-and-rebuild
   * reads `windows.getMainWindow()` instead - the two type-check identically, so only the call
   * site says which one is correct.
   */
  mainWindow: BrowserWindow;
  windows: MainWindowController;
  appIconPath: string;
  appVariant: AppVariant;
  /** A local server that receives analytics in an unpackaged build. See `readAnalyticsCaptureUrl`. */
  analyticsCaptureUrl: string | null;
  developmentRemoteRole: DevelopmentRemoteRole | null;
  developmentTestClientEnabled: boolean;
  /** Set only in a hosted server VM. */
  hostedServer: HostedServerEnvironment | null;
  /** Set only in a self-hosted server that `install-server.sh` installed. */
  serverMode: ServerModeEnvironment | null;
  /** Set only by `bun run dev --hosting=test`. */
  hostingDeveloperKey: string | null;
  /** Set only in a local server that the desktop app started as its child. See `local-server-child.ts`. */
  localServerChild: LocalServerChildEnvironment | null;
  /** The control pipe of a local server: the commands of the desktop app. */
  localServerControl: Readable | null;
  /** The zone of this computer. See `applyServerTimezone`. */
  systemTimezone: () => string;
  /** How the previous run ended when it did not quit cleanly (`run-marker.ts`). */
  previousUncleanExit: UncleanExitProperties | null;
  macHapticFeedback: MacHapticFeedback;
  teardown: TeardownRegistry;
  forwardCentralAuth: (state: CentralAuthState) => void;
  forwardBrowserDisplayState: (serverId: string, state: BrowserDisplayState) => void;
  forwardProviderRuntimeStatus: (snapshot: ProviderRuntimeSnapshot) => void;
  forwardVoiceModelStatus: (status: VoiceModelStatus) => void;
  forwardVoiceStreamTranscript: (transcript: VoiceStreamTranscript) => void;
  forwardSpeechModelStatus: (status: SpeechModelStatus) => void;
  forwardVoiceServerSettings: (settings: VoiceServerSettings | null) => void;
  forwardWorkflowNotice: (notice: WorkflowNotice) => void;
  prepareForUpdateInstall: (deadlineMs?: number) => Promise<void>;
  /** True once a quit starts, also before this function returns. See `CuaDriverRuntimeOptions.quitting`. */
  quitting: () => boolean;
}

/** Everything the entry point wires up, registers IPC handlers against, and shuts down. */
export interface ApplicationServices {
  service: AgentService;
  routineFlows: RoutineFlowsHandle;
  workflows: WorkflowsHandle;
  /** The repositories, labels and people that the workflow editor offers from the GitHub connection. */
  workflowGitHub: WorkflowGitHubDirectory;
  /** The leads, customers, plans and payments of this server; see `crm.ts`. */
  crm: CrmHandle;
  routineResults: RoutineResultsHandle;
  providerRuntimes: ProviderRuntimeManager;
  providerCredentials: ProviderCredentialStore;
  /** The Slack and Telegram connections of the agents on this host. */
  messaging: MessagingService;
  /** The WebRTC peers of this host and of its joined servers. */
  teamWebRtcBridge: TeamWebRtcBridge;
  /** Reached by the entry point for one thing only: handing a returning grant to its sign-in. */
  mcpOAuth: McpOAuth;
  brain: BrainService;
  /** The sign-ins of joined servers that wait in this computer's browser, and the callbacks they take. */
  signInRelayClient: SignInRelayClient;
  /** The Slack and Discord installs that this computer opened for a joined server. */
  relayedMessagingInstalls: RelayedMessagingInstalls;
  githubConnector: GitHubConnectorService;
  /** The Link account (link.com) that agents ask for one-time cards. */
  linkAccount: LinkAccountService;
  onePasswordConnector: OnePasswordConnectorService;
  /** The joined servers that this computer sets up with 1Password. */
  onePasswordMachines: OnePasswordMachinesService;
  bitwardenConnector: BitwardenConnectorService;
  rooms: RoomsService;
  channelBridge: ChannelBridgeService;
  sharedRooms: SharedRoomsService;
  agentComputer: AgentComputerService;
  /** The Shiply links of the members of this computer. */
  shiply: ShiplyHost;
  chatPulls: ChatPulls;
  passwordManagers: PasswordManagersService;
  vault: VaultService;
  mailbox: MailboxStore;
  storageUsage: StorageUsageService;
  libraryFoldersService: LibraryFoldersService;
  browser: BrowserHost;
  browserPictureInPicture: BrowserPictureInPicture;
  localSignIn: LocalSignInWindows;
  browserDock: BrowserDockOverlay;
  browserView: BrowserViewClient;
  /** This computer's devices, or null when it has no simulator and no Limrun sign-in. */
  devices: DeviceSource | null;
  deviceView: DeviceViewClient;
  updater: UpdateService;
  /** Point-in-time restart safety for host-managed updates. Nothing holds the instance when empty. */
  describeRestartReadiness: () => RestartReadiness;
  /** As above, without the turns that `pokebots-runner` keeps over a restart into an update. */
  describeUpdateReadiness: () => RestartReadiness;
  /** What keeps a computer on battery awake, without what the windows of this app hold. */
  describeAwayWork: () => IdleReleaseWork;
  /** Marks that the next start continues the turns that a quit into an update stops, or takes the mark back. */
  resumeAgentsAfterRestart: (resume: boolean) => void;
  hostUpdateCoordinator: HostUpdateCoordinator;
  /** The update restart that an admin of a joined server asked for (`host-update-v1`). */
  requestedUpdate: RequestedUpdate;
  /** The restart that the user of this computer asked for, when no work runs. */
  idleRestart: IdleRestart;
  /** Null in a development run and in a local server child. */
  requiredUpdate: RequiredUpdate | null;
  setupFile: string;
  /** The analytics answer of this computer, kept the same as the account's latest answer. */
  analyticsPreferences: AnalyticsPreferenceService;
  /** The random analytics ID of this install. Null when analytics is not built in or it cannot be saved. */
  analyticsInstallId: string | null;
  updatePreferenceFile: string;
  agentRunner: AgentRunnerSupport;
  approvalAutomation: ApprovalAutomation;
  agentAdminSettings: AgentAdminSettingsService;
  agentHostSettings: AgentHostSettingsService;
  agentDefaultsSettings: AgentDefaultsSettingsService;
  /** The folders each agent can change besides its workspace, for the desktop settings and `agent-folders-v1`. */
  agentFolders: AgentFolders;
  /** The instruction file of each agent, for the desktop page and `agent-instructions-v1`. */
  agentInstructions: AgentInstructionsFiles;
  browserProfiles: BrowserProfileService;
  language: LanguageService;
  logoColor: LogoColorService;
  appearance: AppearanceService;
  interfaceSize: InterfaceSizeService;
  notificationPreference: NotificationPreferenceStore;
  busyMessageMode: BusyMessageModePreferenceStore;
  agentDefaults: AgentDefaultsPreferenceStore;
  agentMemoryLimit: AgentMemoryLimitSetting;
  memoryReview: MemoryReviewPreferenceStore;
  skillLearning: SkillLearningPreferenceStore;
  browsingMemory: BrowsingMemoryPreferenceStore;
  agentNotificationLevels: AgentNotificationLevelStore;
  sidebarPins: SidebarPinStore;
  threadSettlement: ThreadSettlementService;
  agentAccess: AgentAccessStore;
  mcpAccess: McpAccessControl;
  serverAudit: ServerAuditStore;
  serverTimezone: ServerTimezonePreferenceStore;
  hostTurnLimits: HostTurnLimitsPreferenceStore;
  serverPersonality: ServerPersonalityPreferenceStore;
  promptCacheTtl: PromptCacheTtlPreferenceStore;
  claudeUserSetup: ClaudeUserSetupControl;
  homeAgentRules: HomeAgentRulesControl;
  brainContext: BrainContextControl;
  roomsListening: RoomsListeningControl;
  integrationStatus: () => IntegrationStatus;
  voiceDictionary: VoiceDictionaryStore;
  threadAutoArchive: ThreadAutoArchiveControl;
  claudeAiTools: ClaudeAiToolsControl;
  claudeCompactWindow: ClaudeCompactWindowControl;
  providerEnvironment: ProviderEnvironmentControl;
  modelVisibility: ModelVisibility;
  remoteSessionReuse: RemoteSessionReusePreferenceStore;
  externalLinkPreference: ExternalLinkPreferenceStore;
  externalLinks: ExternalLinkOpener;
  /** Opens a web page in the program that the user chose in Settings. */
  openLink: (url: string) => Promise<void>;
  remoteNetworkRoute: RemoteNetworkRoutePreferenceStore;
  remoteSessionCache: RemoteSessionCache;
  appBehavior: AppBehaviorService;
  agentInitialization: AgentInitializationGate<AgentLifecycleFailed>;
  sidebarLayout: SidebarLayoutStore;
  host: HostService;
  remoteDesktop: RemoteDesktopManager;
  remoteServers: RemoteServerManager;
  /** The causes of the lost connections to the joined servers, for the connection log. */
  connectionDrops: ConnectionDropLog;
  /** Computer Use on this computer for the agents of joined servers. Null on a server and a local server child. */
  remoteComputerClient: RemoteComputerClient | null;
  sessionRunnerClient: SessionRunnerClient | null;
  sessionRunners: SessionRunnerHost;
  hostRunners: RunnerPrograms | null;
  /** Null in a local server, in server mode and on a hosted server. */
  localServers: LocalServers | null;
  centralAuth: CentralAuthManager;
  skills: SkillMarketplaceService;
  hostedSites: HostedSiteDesktopService;
  billing: BillingDesktopService;
  license: LicenseDesktopService;
  hostedServers: HostedServerDesktopService;
  localAccess: LocalAccessServer;
  routineFeed: RoutineFeedServer;
  events: HostEventsService;
  eventsRuntime: HostEventsRuntime;
  /** Who the webhook routes belong to now: the signed-in account, or the machine token of a server on this computer. */
  webhookPrincipal: () => string | null;
  /** The terminal control of a self-hosted server. Null in every other build. */
  serverMode: ServerMode | null;
  customProviders: CustomProviderStore;
  customProviderChanges: CustomProviderChanges;
  customAgentChanges: CustomAgentChanges;
  acpRegistry: AcpRegistry;
  providerDetection: ProviderDetection;
  providerDetectionSettings: ProviderDetectionSettingsStore;
  marketplaceAgents: AgentMarketplaceService;
  agentTemplates: AgentTemplateService;
  agentImport: AgentImportService;
  hermesImport: HermesImportService;
  instanceTransfer: InstanceTransferService;
  voice: VoiceTranscriptionService;
  speech: VoiceSpeechService;
  voiceServer: VoiceServerService;
  dynamicIsland: DynamicIslandWindowController;
  agentDock: AgentDockWindowController;
  screenPicker: ScreenPickerController;
  quickChat: QuickChatWindowController;
  quickChatSettings: QuickChatSettingsService;
  cuaDriver: CuaDriverRuntime;
  computerUseHighlight: ComputerUseHighlightController;
  computerUsePermissionHelp: ComputerUsePermissionHelpWindowController;
  analytics: HostAnalytics;
  /** Starts the shared agent database host early. The entry point runs it after the first window loads. */
  prewarmAgentDatabase: Effect.Effect<void>;
  /** Checks the bundled skills of all agent workspaces in the background. The entry point runs it with the line above. */
  checkSkillWorkspaces: Effect.Effect<void>;
  trace: TraceFile;
  resourceMonitor: ResourceMonitor;
  /** Null for a local server child: its parent desktop reports the start. */
  startup: StartupTiming | null;
  machineAlerts: MachineAlertMonitor;
  teamStore: TeamStore;
  /**
   * The account state this function read part-way through, and bound the local host to. The
   * entry point compares it against the current state to find an account that settled after
   * that read, while `forwardCentralAuth` still had no services to apply it to.
   */
  appliedAccount: CentralAuthState;
  /** Left un-awaited on purpose: the account settles in the background while the app opens. */
  centralAuthInitialization: Effect.Effect<CentralAuthState, RemoteWorkflowError>;
}

/** How the driver's own state reads as the capability the Team API projects. */
function computerUseCapability(state: ComputerUseState): CapabilityState {
  if (state.status === "ready") return "ready";
  if (state.status === "permissions-required" || state.status === "restart-required") return "setup-required";
  return "unavailable";
}

interface MessagingServicesContext {
  teardown: TeardownRegistry;
  secretCipher: SecretStorageCipher;
  centralAuth: CentralAuthManager;
  /**
   * Makes the requests that need the account session: the start of a Slack or Discord connect. A
   * server on this computer has no session, so the desktop app makes them for it.
   */
  accountSession: Pick<CentralAuthManager, "requestAuthorized">;
  service: AgentService;
  sidebarLayout: SidebarLayoutStore;
  /** Read on each call: the team store that names this host is built after messaging. */
  readHostId: () => string | null;
  /** The GitHub route ticket of the ingress socket; the GitHub relay holds the repository list. */
  issueGitHubRoute: (hostId: string) => Effect.Effect<string, RemoteWorkflowError>;
  openLink: (url: string) => Promise<void>;
}

/**
 * The Slack, Discord and Telegram connections. Awaited in place, so start and teardown order stay as they were
 * inline.
 */
async function createMessagingServices({
  teardown,
  secretCipher,
  centralAuth,
  accountSession,
  service,
  sidebarLayout,
  readHostId,
  issueGitHubRoute,
  openLink,
}: MessagingServicesContext): Promise<{
  messaging: MessagingService;
  signalIngress: SignalIngress;
}> {
  /*
   * The Slack workspaces, Discord guilds and Telegram chats where the agents answer. The tokens use the same cipher as every other
   * secret; an unreadable file is reported, not fatal, and each workspace then connects again.
   */
  const messagingCredentials = new MessagingCredentialStore(
    join(app.getPath("userData"), MESSAGING_CREDENTIAL_FILE),
    secretCipher,
  );
  const messagingCredentialLoadError = await Effect.runPromise(messagingCredentials.load());
  if (messagingCredentialLoadError)
    logger.warn(
      `Pokebots could not read the messaging token file (${messagingCredentialLoadError.name}). It was left unchanged.`,
    );
  // The Signal socket that brings the events of the Slack workspaces, Discord guilds and Telegram chats
  // linked to this host, and makes its Discord and Telegram calls.
  const signalIngress = new SignalIngress({
    hostId: readHostId,
    signedIn: () => {
      // A server on this computer has no account. The machine token that the desktop app gave it
      // gets its tickets.
      const hostId = readHostId();
      if (hostId && centralAuth.hostSiteCredential(hostId)) return true;
      try {
        centralAuth.getSignedInUser();
        return true;
      } catch {
        return false;
      }
    },
    issueTicket: (hostId) => centralAuth.issueRemoteHostTicket(hostId).pipe(toRemoteWorkflowError),
    issueSlackRoute: (hostId) => centralAuth.issueSlackRoute(hostId).pipe(toRemoteWorkflowError),
    issueDiscordRoute: (hostId) => centralAuth.issueDiscordRoute(hostId).pipe(toRemoteWorkflowError),
    issueWebhookRoute: (hostId) => centralAuth.issueWebhookRoute(hostId).pipe(toRemoteWorkflowError),
    issueTelegramRoute: (hostId) => centralAuth.issueTelegramRoute(hostId).pipe(toRemoteWorkflowError),
    issueGitHubRoute,
    queueKey: () => loadIngressQueueKey(join(app.getPath("userData"), INGRESS_QUEUE_KEY_FILE), secretCipher),
  });
  teardown.push(TEARDOWN_ORDER.signalIngress, "the Signal ingress socket", () =>
    Effect.runPromise(signalIngress.dispose()),
  );
  // Development only: `bun run dev:slack` names this loopback port, so a Slack install returns to this
  // dev app and not to an installed Pokebots that owns `openbot://`.
  const developmentSlackCallbackPort = app.isPackaged ? 0 : Number(process.env.OPENBOT_DEV_SLACK_CALLBACK_PORT ?? 0);
  // The WhatsApp numbers linked as devices of this computer. Their keys stay in `<userData>/whatsapp`.
  const whatsapp = new WhatsAppRuntime({
    root: join(app.getPath("userData"), "whatsapp"),
    createSocket: (config) => makeWASocket(config),
    makeSignalRepository: makePokebotsSignalRepository,
  });
  const messaging = new MessagingService({
    threads: service.messaging,
    agents: {
      listAgents: () => service.listAgents(),
      // A chat app user is not the owner, even when the owner links the chat.
      respondToApproval: (input) => service.respondToApproval(input, { owner: false }),
      onEvent: (listener) => {
        service.on("event", listener);
        return () => service.off("event", listener);
      },
      createAgentProfile: (input) => service.createAgentProfile(input),
      createMemory: (input) => service.createMemory(input),
      ensureDeletable: (agentId) => service.ensureAgentDeletable(agentId),
      deleteAgent: (agentId) => service.deleteAgent(agentId),
      sidebarChatIds: () => service.sidebarChatIds(),
    },
    credentials: messagingCredentials,
    drivers: [
      slackDriver({ ingress: signalIngress }),
      discordDriver({ ingress: signalIngress }),
      telegramDriver({ ingress: signalIngress }),
      whatsAppDriver({ runtime: whatsapp }),
    ],
    downloadsRoot: join(app.getPath("userData"), "messaging-downloads"),
    statusPath: join(app.getPath("userData"), "openbot-messaging-status-v1.json"),
    ingress: signalIngress,
    whatsapp,
    sidebar: sidebarLayout,
    ...(process.env.OPENBOT_SLACK_CONNECT_APP_ID
      ? { slackConnectAppId: process.env.OPENBOT_SLACK_CONNECT_APP_ID }
      : {}),
    slackAppAgents: new Map(
      (process.env.OPENBOT_SLACK_APP_AGENTS ?? "").split(",").flatMap((entry) => {
        const [installation, agent] = entry.split("=").map((part) => part.trim());
        return installation && agent && /^A[A-Z0-9]+:T[A-Z0-9]+$/u.test(installation) ? [[installation, agent]] : [];
      }),
    ),
    slackApp: {
      authorize: ({ opensPage, ...input }) =>
        Effect.suspend(() => {
          const hostId = readHostId();
          if (!hostId)
            return Effect.fail(
              new SlackConnectFailed({ cause: new Error(sourceText("error.messaging.relayUnavailable")) }),
            );
          return accountSession
            .requestAuthorized(
              "/v2/slack/authorize",
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  hostId,
                  ...input,
                  ...installReturnScheme(opensPage),
                  ...(developmentSlackCallbackPort > 0
                    ? { returnUrl: `http://127.0.0.1:${developmentSlackCallbackPort}${SLACK_DEV_CALLBACK_PATH}` }
                    : {}),
                }),
              },
              (value) => requiredString(decodeRecord(value, "Slack sign-in"), "authorizeUrl"),
            )
            .pipe(toSlackConnectFailed);
        }),
      unlink: (workspaceId, appId) =>
        Effect.suspend(() => {
          const hostId = readHostId();
          return hostId
            ? centralAuth.unlinkSlackWorkspace(hostId, workspaceId, appId).pipe(toSlackConnectFailed)
            : Effect.void;
        }),
      openExternal: openLink,
    },
    discordApp: {
      authorize: ({ opensPage, ...input }) =>
        Effect.suspend(() => {
          const hostId = readHostId();
          if (!hostId)
            return Effect.fail(
              new DiscordConnectFailed({ cause: new Error(sourceText("error.messaging.discordRelayUnavailable")) }),
            );
          return accountSession
            .requestAuthorized(
              "/v2/discord/authorize",
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ hostId, ...input, ...installReturnScheme(opensPage) }),
              },
              (value) => requiredString(decodeRecord(value, "Discord sign-in"), "authorizeUrl"),
            )
            .pipe(toDiscordConnectFailed);
        }),
      unlink: (guildId) =>
        Effect.suspend(() => {
          const hostId = readHostId();
          return hostId ? centralAuth.unlinkDiscordGuild(hostId, guildId).pipe(toDiscordConnectFailed) : Effect.void;
        }),
      openExternal: openLink,
    },
    telegramApp: {
      createLink: () =>
        Effect.suspend(() => {
          const hostId = readHostId();
          if (!hostId)
            return Effect.fail(
              new MessagingOperationFailed({
                cause: new Error(sourceText("error.messaging.telegramRelayUnavailable")),
              }),
            );
          return centralAuth.createTelegramLink(hostId).pipe(
            Effect.mapError(({ cause }) => {
              // The account service has no Telegram bot. The user can only wait, so they get catalog
              // text, which a joined server can show to its client.
              const notConfigured =
                cause instanceof Error && "code" in cause && cause.code === "telegram_not_configured";
              return new MessagingOperationFailed({
                cause: notConfigured ? new Error(sourceText("error.messaging.telegramServiceUnavailable")) : cause,
              });
            }),
          );
        }),
      unlink: (chatId) =>
        Effect.suspend(() => {
          const hostId = readHostId();
          return hostId
            ? centralAuth
                .unlinkTelegramChat(hostId, chatId)
                .pipe(Effect.mapError((error) => new MessagingOperationFailed({ cause: error.cause })))
            : Effect.void;
        }),
      openExternal: openLink,
    },
  });
  // Not awaited: a connection waits for Slack, and the app does not wait for it.
  void runCauseEffect(messaging.start()).catch((error) =>
    logger.warn("Messaging connections did not start.", toLogValue(error)),
  );
  teardown.push(TEARDOWN_ORDER.messaging, "the messaging connections", () => Effect.runPromise(messaging.stop()));
  if (developmentSlackCallbackPort > 0) {
    // As `openbot://` does for a packaged build, a finished install brings Pokebots to the front.
    const callback = await startSlackDevCallbackServer(developmentSlackCallbackPort, async (nonce, grant) => {
      const received = await runCauseEffect(messaging.completeSlackWorkspace(nonce, grant));
      if (received) app.focus({ steal: true });
      return received;
    });
    teardown.push(TEARDOWN_ORDER.signalIngress, "the Slack development callback", () => callback.close());
  }
  return { messaging, signalIngress };
}

export async function createApplicationServices({
  mainWindow,
  windows,
  appIconPath,
  appVariant,
  analyticsCaptureUrl,
  developmentRemoteRole,
  developmentTestClientEnabled,
  hostedServer,
  serverMode: serverModeEnvironment,
  hostingDeveloperKey,
  localServerChild,
  localServerControl,
  systemTimezone,
  previousUncleanExit,
  macHapticFeedback,
  teardown,
  forwardCentralAuth,
  forwardBrowserDisplayState,
  forwardProviderRuntimeStatus,
  forwardVoiceModelStatus,
  forwardVoiceStreamTranscript,
  forwardSpeechModelStatus,
  forwardVoiceServerSettings,
  forwardWorkflowNotice,
  prepareForUpdateInstall,
  quitting,
}: ApplicationServiceContext): Promise<ApplicationServices> {
  // The start of the first `openbot:services.*` step, for the `system_startup` summary.
  performance.mark("openbot:services.start");
  // First, so the provider lines of the whole startup reach the file.
  teardown.push(
    TEARDOWN_ORDER.providerLog,
    "the provider log",
    startProviderLog(join(app.getPath("userData"), "logs")),
  );
  teardown.push(TEARDOWN_ORDER.agentLog, "the agent log", startAgentLog(join(app.getPath("userData"), "logs")));
  teardown.push(TEARDOWN_ORDER.accountLog, "the account log", startAccountLog(join(app.getPath("userData"), "logs")));
  const externalLinkPreference = createExternalLinkPreferenceStore(
    join(app.getPath("userData"), EXTERNAL_LINK_PREFERENCE_FILE),
  );
  // The store loads below with the other preferences. Until then, a page opens in the default browser.
  const externalLinks = new ExternalLinkOpener({
    preference: externalLinkPreference,
    platform: process.platform,
    openDefault: (url) => shell.openExternal(url),
    // The user clicked the link in the focused window, which can be a chat window.
    onFallback: (fallback) =>
      sendToRenderer(
        BrowserWindow.getFocusedWindow() ?? windows.getMainWindow(),
        IPC_ENDPOINTS.app.externalLinkFallback,
        fallback,
      ),
  });
  const openLink = (url: string) => runCauseEffect(externalLinks.open(url));
  // The one forward reference left in this function: the controller is built at the top of
  // startup because its window must be able to appear immediately, but the two services its
  // critical actions drive are built hundreds of lines below. A single named local rather than
  // two lazy getters, so the gap is visible and bounded.
  let criticalActionTargets: {
    agents: AgentService;
    host: HostService;
    remoteServers: RemoteServerManager;
  } | null = null;
  const windowKind = aboveAppsWindowKind(Boolean(hostedServer || serverModeEnvironment || localServerChild));
  // Made here so the island menu can read it; it loads the saved language below, before the first window.
  const language = new LanguageService({
    path: join(app.getPath("userData"), LANGUAGE_PREFERENCE_FILE),
    systemLocale: app.getLocale(),
  });
  // Windows: the dock and the island get the pointer moves only near them, not through a hook on each
  // mouse move of the computer.
  const pointerForwarding =
    windowKind === "tool" ? new PointerForwardingGate(() => screen.getCursorScreenPoint()) : null;
  // Windows: another process can clear the topmost flag of the dock and the island (#7452).
  const topmost = windowKind === "tool" ? new WindowsTopmostKeeper() : null;
  const dynamicIsland = new DynamicIslandWindowController({
    windowKind,
    preferencePath: join(app.getPath("userData"), DYNAMIC_ISLAND_PREFERENCE_FILE),
    // Only the dev server build starts with the island off, the same builds as the agent dock default.
    ...(process.env.ELECTRON_RENDERER_URL
      ? { defaultPreference: { ...DEFAULT_DYNAMIC_ISLAND_PREFERENCE, enabled: false } }
      : {}),
    createWindow: createDynamicIslandWindow,
    loadWindow: (window, display) => loadDynamicIslandRenderer(window, display, appVariant),
    getDisplays: () => screen.getAllDisplays(),
    getPrimaryDisplay: () => screen.getPrimaryDisplay(),
    getMainWindow: windows.getMainWindow,
    getFullWindows: windows.getFullWindows,
    getFocusedWindow: () => BrowserWindow.getFocusedWindow(),
    ensureMainWindow: windows.ensureMainWindow,
    presentMainWindow: showMainWindow,
    performHaptic: () => macHapticFeedback.performAlignment(),
    showContextMenu: (window) =>
      Menu.buildFromTemplate([
        {
          label: language.translate("menu.hideDynamicIsland"),
          // Linux: as the switch in Settings, an island that is off does not need XWayland at the next start.
          click: () =>
            void runCauseEffect(
              dynamicIsland
                .hide()
                .pipe(
                  Effect.andThen(
                    setAboveAppsXWayland(app.getPath("userData"), "dynamic-island", false).pipe(Effect.ignore),
                  ),
                ),
            ).catch((error: unknown) => logger.warn("The Dynamic Island did not turn off.", toLogValue(error))),
        },
      ]).popup({ window }),
    pointerForwarding,
    topmost,
    performCriticalAction: (action) =>
      Effect.suspend(() => {
        if (!criticalActionTargets) {
          return Effect.fail(new DynamicIslandFailed({ cause: new Error(sourceText("error.app.notReady")) }));
        }
        const { agents, host, remoteServers } = criticalActionTargets;
        return performDynamicIslandCriticalAction(
          action,
          agents,
          remoteServers,
          { decodeVoid, decodeQueuedMessageReceipt },
          () => host.conversationSender(),
        ).pipe(toDynamicIslandFailed);
      }),
  });
  teardown.push(TEARDOWN_ORDER.dynamicIsland, "the Dynamic Island", () => dynamicIsland.destroy());
  // The same send as a reply from the Dynamic Island: main sends it to the local or the remote agent.
  // A channel message is the same send command as in the channel view of the main window.
  const sendSeatMessage = (action: Omit<AgentDockSendAction, "type"> & { attachmentDraftIds?: string[] }) =>
    Effect.suspend(() => {
      if (!criticalActionTargets) {
        return Effect.fail(new AgentDockFailed({ cause: new Error(sourceText("error.app.notReady")) }));
      }
      const { agents, host, remoteServers } = criticalActionTargets;
      if (action.seat.kind === "channel") {
        const command: ChannelCommand = {
          type: "send",
          operationId: action.clientMessageId,
          channelId: action.seat.id,
          text: action.text,
          // A message that opens with a member is addressed to that member.
          recipientAgentId: leadingAddress(action.text).mentions[0]?.id ?? null,
          replyToMessageId: null,
          attachmentDraftIds: [],
        };
        const sent =
          action.serverId === LOCAL_SERVER_ID
            ? agents.channels.command(command, host.channelActor()).pipe(Effect.asVoid)
            : remoteServers
                .request(action.serverId, CHANNEL_ROUTES.command, decodeChannel, { method: "POST", body: command })
                .pipe(Effect.asVoid);
        return sent.pipe(toAgentDockFailed);
      }
      return performDynamicIslandCriticalAction(
        {
          type: "send-message",
          serverId: action.serverId,
          agentId: action.seat.id,
          text: action.text,
          clientMessageId: action.clientMessageId,
          attachmentDraftIds: action.attachmentDraftIds ?? [],
        },
        agents,
        remoteServers,
        { decodeVoid, decodeQueuedMessageReceipt },
        () => host.conversationSender(),
      ).pipe(toAgentDockFailed);
    });
  const agentDock = new AgentDockWindowController({
    windowKind,
    createWindow: createAgentDockWindow,
    loadWindow: loadAgentDockRenderer,
    screen,
    getMainWindow: windows.getMainWindow,
    ensureMainWindow: windows.ensureMainWindow,
    presentMainWindow: showMainWindow,
    pointerForwarding,
    topmost,
    sendMessage: sendSeatMessage,
  });
  teardown.push(TEARDOWN_ORDER.agentDock, "the agent dock", () => agentDock.destroy());
  const screenPicker = createScreenPicker({
    windowKind,
    ownTargetWindows: () => [...windows.getFullWindows(), ...windows.getChatWindows()],
    screenName: () => language.translate("screenPicker.screen"),
  });
  teardown.push(TEARDOWN_ORDER.screenPicker, "the screen picker", () => screenPicker.destroy());
  const quickChatPreference = new QuickChatPreferenceStore(
    join(app.getPath("userData"), QUICK_CHAT_PREFERENCE_FILE),
    process.platform,
    // A dev build must not take the shortcut from the installed app. The island is off there too.
    process.env.ELECTRON_RENDERER_URL ? { enabled: false } : {},
  );
  const quickChatSender = new QuickChatSender({
    takePicks: (pickIds) => screenPicker.takePicks(pickIds),
    ...quickChatDrafts(() => criticalActionTargets),
    send: ({ agentId, ...message }) => sendSeatMessage({ ...message, seat: { kind: "agent", id: agentId } }),
  });
  const quickChat = new QuickChatWindowController({
    windowKind,
    createWindow: createQuickChatWindow,
    loadWindow: loadQuickChatRenderer,
    screen,
    getMainWindow: windows.getMainWindow,
    ensureMainWindow: () => windows.ensureMainWindow({ hidden: true }),
    presentMainWindow: showMainWindow,
    pointerForwarding,
    topmost,
    picker: screenPicker,
    pointOnOpen: () => quickChatPreference.get().pointOnOpen,
    sendMessage: quickChatSender.send,
    onClose: () => quickChatSender.giveUp(),
  });
  const quickChatSettings = new QuickChatSettingsService({
    store: quickChatPreference,
    window: quickChat,
    shortcut: new QuickChatShortcut(
      globalShortcut,
      () => quickChat.toggle(),
      onXWayland(),
      process.platform === "darwin" ? isHotKeyHeldAlone : undefined,
    ),
    picker: screenPicker,
  });
  teardown.push(TEARDOWN_ORDER.quickChat, "Quick Chat", () => quickChatSettings.destroy());
  const centralAuth = createCentralAuthManager({
    // The system browser, where the user is signed in to the company. The language loads below.
    companySignInBrowser: { open: (url) => shell.openExternal(url), language: () => language },
    multipleAccounts: !hostedServer && !serverModeEnvironment && !localServerChild,
    confirmSessionAtStart: hostedServer !== null && hostedServer !== undefined,
  });
  // Registered before `initialize()`, which publishes `{ status: "loading" }` synchronously: the
  // listener therefore runs on the next line with most of this function's services still unbuilt.
  teardown.push(TEARDOWN_ORDER.centralAuth, "the account runtime", () => Effect.runPromise(centralAuth.dispose()));
  centralAuth.on("changed", forwardCentralAuth);
  const centralAuthInitialization = Effect.runSync(Effect.cached(centralAuth.initialize().pipe(toRemoteWorkflowError)));
  void Effect.runPromise(centralAuthInitialization).catch((error) =>
    logger.warn("The account did not initialize.", toLogValue(error)),
  );
  const refreshIntegrationAvailability = () => void Effect.runPromise(centralAuth.refreshIntegrationAvailability());
  refreshIntegrationAvailability();
  const integrationTimer = setInterval(refreshIntegrationAvailability, 60_000);
  integrationTimer.unref();
  teardown.push(TEARDOWN_ORDER.centralAuth, "integration availability refresh", () => clearInterval(integrationTimer));

  let profileRefreshActive = true;
  let profileRefreshing = false;
  let profileRefreshAgain = false;
  const refreshAccountProfile = async () => {
    if (!profileRefreshActive) return;
    if (profileRefreshing) {
      profileRefreshAgain = true;
      return;
    }
    profileRefreshing = true;
    try {
      do {
        profileRefreshAgain = false;
        await runCauseEffect(centralAuth.refreshProfile());
      } while (profileRefreshAgain && profileRefreshActive);
    } finally {
      profileRefreshing = false;
    }
  };
  let profileTimer: ReturnType<typeof setInterval> | null = null;
  const stopProfileTimer = () => {
    if (profileTimer !== null) clearInterval(profileTimer);
    profileTimer = null;
  };
  const startProfileTimer = () => {
    stopProfileTimer();
    profileTimer = setInterval(() => void refreshAccountProfile(), REMOTE_ACCOUNT_CHECK_INTERVAL_MS);
    profileTimer.unref();
  };
  if (mainWindow.isFocused()) startProfileTimer();
  mainWindow.on("focus", startProfileTimer);
  mainWindow.on("blur", stopProfileTimer);
  teardown.push(TEARDOWN_ORDER.updater, "account profile refresh", () => {
    profileRefreshActive = false;
    stopProfileTimer();
    mainWindow.removeListener("focus", startProfileTimer);
    mainWindow.removeListener("blur", stopProfileTimer);
    centralAuth.stopProfileRefresh();
  });
  // Before the agents load, so the first check of an agent that follows a default reads the saved one.
  const agentDefaults = createAgentDefaultsPreferenceStore(
    join(app.getPath("userData"), AGENT_DEFAULTS_PREFERENCE_FILE),
  );
  await runCauseEffect(agentDefaults.load());
  // Before anything reads the agent folders. A local server gets its folder from the app that starts it,
  // and a development build never moves the folder of the installed app. A build with its own data folder
  // that still uses the "OpenBot" data (`own-data-folder.ts`) also leaves the folders where they are.
  const ownDataFolderName = app.isPackaged ? readOwnDataFolderName(app.getAppPath()) : null;
  const appData = app.getPath("appData");
  const workspaceFolder =
    localServerChild ||
    !app.isPackaged ||
    (ownDataFolderName !== null && app.getPath("userData") === join(appData, PREVIOUS_WORKSPACE_FOLDER_NAME))
      ? { root: join(homedir(), PREVIOUS_WORKSPACE_FOLDER_NAME) }
      : workspaceFolderAtStart(
          {
            home: homedir(),
            userData: app.getPath("userData"),
            otherDataFolders: [PREVIOUS_WORKSPACE_FOLDER_NAME, "Pokebots", "Pokebots Desktop"].map((name) =>
              join(appData, name),
            ),
            separate: ownDataFolderName !== null,
            claudeConfigFolders: claudeConfigFolders(homedir(), app.getPath("userData"), process.env),
            executablePath: process.execPath,
          },
          process.env.POKEBOTS_WORKSPACE_ROLLBACK === "1",
        );
  if ("status" in workspaceFolder) logger.info(describeWorkspaceFolder(workspaceFolder));
  const store = new AgentStore(
    app.getPath("userData"),
    homedir(),
    new PokebotsDatabase(app.getPath("userData"), checkDatabaseIntegrityInHost),
    () => agentDefaults.get(),
    localServerChild?.agentRoot ?? workspaceFolder.root,
  );
  const downloadsServerDefaultClis = hostedServer !== null || serverModeEnvironment !== null;
  const antigravityPreinstallMarker = join(app.getPath("userData"), "antigravity-preinstall-pending");
  const isServer = downloadsServerDefaultClis || Boolean(localServerChild);
  // Before initialization creates the database. Keep the marker until installation succeeds, so
  // a restart can retry a download without opting existing servers into the new default.
  if (isServer && !existsSync(store.database.path)) {
    await mkdir(app.getPath("userData"), { recursive: true, mode: 0o700 })
      .then(() => writeFile(antigravityPreinstallMarker, "", { mode: 0o600 }))
      .catch((error: unknown) =>
        logger.warn("Could not save the pending Antigravity installation.", toLogValue(error)),
      );
  }
  let antigravityPreinstallPending = isServer && existsSync(antigravityPreinstallMarker);
  // Phase marks for `dev:bench`, so a slow start shows which group of awaits it waited on. They
  // change nothing.
  performance.mark("openbot:services.pre-store");
  await runCauseEffect(store.initialize());
  performance.mark("openbot:services.store");
  // Closing copies the write-ahead log into the database file and removes it. A step that passed its
  // limit, such as a slow agent stop, still writes, so the close waits a short time for it.
  teardown.push(TEARDOWN_ORDER.database, "the database", () => store.database.close(), { afterAbandonedSteps: true });
  const managedSkills = new ManagedSkillService(
    app.isPackaged
      ? join(process.resourcesPath, "managed-skills", "pokebots-site-hosting", "SKILL.md")
      : resolve(__dirname, "../../resources/managed-skills/pokebots-site-hosting/SKILL.md"),
  );
  const skillCreator = new ManagedSkillService(
    app.isPackaged
      ? join(process.resourcesPath, "managed-skills", "pokebots-skill-creator", "SKILL.md")
      : resolve(__dirname, "../../resources/managed-skills/pokebots-skill-creator/SKILL.md"),
    undefined,
    undefined,
    SKILL_CREATOR_SKILL_SLUG,
  );
  const dataSkill = new ManagedSkillService(
    app.isPackaged
      ? join(process.resourcesPath, "managed-skills", "pokebots-data", "SKILL.md")
      : resolve(__dirname, "../../resources/managed-skills/pokebots-data/SKILL.md"),
    undefined,
    undefined,
    DATA_SKILL_SLUG,
  );
  // Bundled Pokebots guide and two Apps marketplace guides (Second Brain and Rooms apply when connected).
  const appSkills = [POKEBOTS_GUIDE_SKILL_SLUG, SECOND_BRAIN_SKILL_SLUG, ROOMS_SKILL_SLUG].map(
    (slug) =>
      new ManagedSkillService(
        app.isPackaged
          ? join(process.resourcesPath, "managed-skills", slug, "SKILL.md")
          : resolve(__dirname, `../../resources/managed-skills/${slug}/SKILL.md`),
        undefined,
        undefined,
        slug,
      ),
  );
  // The start does not wait for the copies. A provider start waits for its own workspace, see
  // `prepareAgentWorkspace`, and `checkSkillWorkspaces` checks the others after the first window loads.
  const skillWorkspaces = new ManagedSkillWorkspaces([managedSkills, skillCreator, dataSkill, ...appSkills]);
  let skillCheck: Fiber.Fiber<void> | null = null;
  const checkSkillWorkspaces = Effect.sync(() => {
    skillCheck ??= Effect.runFork(Effect.suspend(() => skillWorkspaces.ensureAll(store.list())));
  });
  teardown.push(TEARDOWN_ORDER.managedSkills, "the bundled skill check", () =>
    Effect.runPromise(skillCheck ? Fiber.interrupt(skillCheck) : Effect.void),
  );
  performance.mark("openbot:services.skills");
  const hostedSites = new HostedSiteDesktopService(centralAuth, () => {
    // Read at request time: the team store is created later, and the server can register after launch.
    const hostId = teamStore.getIdentity()?.serverId;
    return hostId ? centralAuth.hostSiteCredential(hostId) : null;
  });
  const billing = new BillingDesktopService(centralAuth, openLink);
  const license = new LicenseDesktopService(centralAuth, openLink);
  const hostedServers = new HostedServerDesktopService(
    withHostingDeveloperKey(centralAuth, hostingDeveloperKey),
    openLink,
    Date.now,
    // A new server is running, but the joined list has no entry for it yet: read the list again.
    (serverId) => {
      if (!remoteServers.list().some((server) => server.id === serverId))
        void Effect.runPromise(remoteServers.invalidateDirectory());
    },
    (serverId, server) => remoteServers.hostedServerStarting(serverId, server),
    (expiresAt) => serverClaimWatch.add(expiresAt),
  );
  // An install command's server can sign in while this computer has no Signal socket to hear it.
  const serverClaimWatch = watchServerClaims({
    serverIds: () =>
      remoteServers
        .list()
        .filter((server) => server.kind === "remote")
        .map((server) => server.id),
    refresh: () => remoteServers.requestDirectoryRefresh(),
  });
  const sidebarLayout = new SidebarLayoutStore(join(app.getPath("userData"), SIDEBAR_LAYOUT_FILE));
  await runCauseEffect(sidebarLayout.initialize());
  const libraryFolders = new LibraryFoldersStore(join(app.getPath("userData"), LIBRARY_FOLDERS_FILE));
  await runCauseEffect(libraryFolders.initialize());
  const mailbox = new MailboxStore(app.getPath("userData"), store.sharedRoot, store.database);
  await runCauseEffect(mailbox.initialize());
  // A server has no app window to update.
  const uiUpdateSettings =
    serverModeEnvironment || hostedServer || localServerChild
      ? null
      : rendererUpdateSettings({
          isPackaged: app.isPackaged,
          env: process.env,
          publicKeys: UPDATE_SIGNING_PUBLIC_KEYS,
          commit: buildIdentity().commit,
          sequence: buildIdentity().sequence,
          ipcContractVersion: process.env.POKEBOTS_IPC_CONTRACT_VERSION,
        });
  // The Mac update job installs no change of the UI that a running app takes by itself.
  const reportLiveUi = (failed: readonly string[]) => {
    if (!usesPokebotsUpdateJob(app.getPath("exe"))) return;
    try {
      reportPokebotsLiveUiUpdates(uiUpdateSettings ? (buildIdentity().commit ?? null) : null, failed);
    } catch (error) {
      // The job then offers each change.
      logger.warn("Live UI updates were not reported to the update job:", toLogValue(error));
    }
  };
  const rendererBundles = createRendererBundles({
    directory: join(app.getPath("userData"), "renderer-bundles"),
    embeddedRoot: join(__dirname, "../renderer"),
    settings: uiUpdateSettings,
    onFailedCommits: reportLiveUi,
    appPages: () =>
      BrowserWindow.getAllWindows()
        .map((window) => window.webContents)
        .filter((contents) => contents.getURL().startsWith("openbot-app://app/index.html")),
    logger: createPokebotsLogger("renderer-bundles"),
  });
  teardown.push(0, "UI updates", () => rendererBundles.stop());
  // A broken update folder must not stop the app: it then shows its own UI.
  if (!uiUpdateSettings) reportLiveUi([]);
  await rendererBundles.start().catch((error) => {
    logger.warn("UI updates did not start:", toLogValue(error));
    if (usesPokebotsUpdateJob(app.getPath("exe"))) reportPokebotsLiveUiUpdates(null);
  });
  configureApplicationProtocol(rendererBundles.read);
  const developmentUrl = process.env.ELECTRON_RENDERER_URL;
  const teamWebRtcBridge = new TeamWebRtcBridge({
    developmentUrl: developmentUrl ?? null,
    iceTransportPolicy: developmentUrl && process.env.OPENBOT_DEV_ICE_TRANSPORT_POLICY === "relay" ? "relay" : "all",
  });
  teamWebRtcBridge.on("accountProfileChanged", refreshAccountProfile);
  teardown.push(TEARDOWN_ORDER.teamWebRtcBridge, "the team WebRTC bridge", () =>
    runCauseEffect(teamWebRtcBridge.stop()),
  );
  // The computers of members that share their connection with this server, for computer proxies.
  const browserEgress = new BrowserEgressHost(teamWebRtcBridge);
  teardown.push(TEARDOWN_ORDER.browserEgress, "the computer proxies of members", () => browserEgress.dispose());
  // Only a hosted, self-hosted or container server: one unit or container holds Pokebots and every
  // agent process. The desktop app does not hold turns for memory.
  const machineLoad = new MachineMetricsSampler(app.getPath("userData"));
  const hostMemory =
    hostedServer || serverModeEnvironment
      ? new ServerMemory({
          hostedPlan: hostedServer !== null,
          readMachine: () =>
            machineLoad.read().pipe(
              Effect.map(({ cpuPercent, cpuMillicores, diskFreeBytes }) => ({
                cpuPercent,
                cores: cpuMillicores === null ? null : cpuMillicores / 1000,
                diskFreeBytes,
              })),
            ),
          onError: (message, error) => logger.warn(message, toLogValue(error)),
          onAgentProcessStopped: (stopped) =>
            logger.warn("Stopped a leftover agent process to free memory.", { ...stopped }),
          onBackgroundTurnLimit: (limit, sample) =>
            logger.info("The load of the server changed the number of background turns.", { limit, ...sample }),
        })
      : null;
  // Every provider process on a server gets the marker of leftover agent processes and the CPU limit
  // module for Node. The module must exist: Node does not start when a `--require` file is missing.
  // On the desktop it gets the marker only, so Server Settings › Storage can list what agents left running.
  const cpuLimitModule = app.isPackaged
    ? join(process.resourcesPath, "agent-runtime", "cpu-limit.cjs")
    : resolve(__dirname, "../../resources/agent-runtime/cpu-limit.cjs");
  // Every provider process also gets the system roots that this process trusts, so a Python agent CLI
  // reaches an MCP server behind a TLS-inspecting network as Pokebots's test does (#6616). Codex reads
  // the system roots itself, so its driver leaves the file out (#8112).
  const certificateEnvironment = await Effect.runPromise(
    agentCertificateEnvironment(join(app.getPath("userData"), AGENT_CERTIFICATES_FILE)).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          logger.warn("Could not give the system root certificates to agent processes:", toLogValue(error));
          return {};
        }),
      ),
    ),
  );
  const serverEnvironment = {
    ...(hostMemory
      ? agentProcessEnvironment(existsSync(cpuLimitModule) ? cpuLimitModule : null)
      : { [AGENT_PROCESS_VARIABLE]: "1" }),
    ...certificateEnvironment,
  };
  if (hostMemory) {
    hostMemory.start();
    teardown.push(TEARDOWN_ORDER.serverMemory, "the server memory reading", () => Effect.runPromise(hostMemory.stop()));
  }
  const browserProfileStore = new BrowserProfileStore(store.database);
  const browserProxyStore = new BrowserProxyStore(store.database);
  // Reads only: the agent service owns memory writes and the memory cap.
  const siteMemoryStore = new AgentMemoryStore(store.database);
  const browserProxyCipher = safeStorageCipher("error.app.secretStorageUnavailable");
  // "Learn from my browsing": off by default. Turning it off deletes every recorded step.
  const browsingMemory = new BrowsingMemoryPreferenceStore(
    join(app.getPath("userData"), BROWSING_MEMORY_PREFERENCE_FILE),
  );
  await runCauseEffect(browsingMemory.load());
  const userBrowsing = new UserBrowsingLog(join(app.getPath("userData"), USER_BROWSING_FILE));
  // The load also deletes the steps older than 30 days.
  await Effect.runPromise(userBrowsing.load());
  browsingMemory.onChange(({ enabled }) => {
    if (!enabled) Effect.runFork(userBrowsing.clear());
  });
  // The agent service starts after the browser: a proxy failure before it has no open list to update.
  let browserProxyStatusChanged = () => {};
  // Every agent counts as working until the agent service exists, so no active tab sleeps before it.
  let browserAgentWorking = (_agentId: string) => true;
  // The profile service needs the agent service, so agents read it after it exists.
  let agentBrowserProfiles: BrowserProfileService | null = null;
  // The CRM is built after the agent service, because its changes go out as agent events.
  let crmHandle: CrmHandle | null = null;
  const browser = new BrowserHost(mainWindow, store.downloadsRoot, join(app.getPath("userData"), BROWSER_STATE_FILE), {
    memoryLow: () => (hostMemory?.level() ?? "ok") !== "ok",
    browserProfile: (agentId) => {
      const agent = store.list().find((candidate) => candidate.id === agentId);
      return agent ? agentBrowserProfile(agent) : { kind: "shared" };
    },
    profileExists: (profileId) => browserProfileStore.get(profileId) !== undefined,
    profileProxy: (profileId) => browserProxyConnection(browserProxyStore, browserProxyCipher, profileId),
    onProxyStatusChanged: () => browserProxyStatusChanged(),
    agentWorking: (agentId) => browserAgentWorking(agentId),
    computerExit: (memberId) => browserEgress.exit(memberId),
    quitShortcut: (input) => windows.handleQuitShortcut(mainWindow, input),
    pagePreload: join(__dirname, "../preload/browserPage.cjs"),
    siteMemories: (agentId, hostname) =>
      // Redacted as the other memory paths are: the snapshot goes to the agent's provider.
      siteMemoryStore
        .forHost(agentId, hostname)
        .flatMap(({ id, site, text }) => (site ? [{ id, site, text: redactSecrets(text) }] : [])),
    userBrowsing: {
      enabled: () => browsingMemory.get().enabled,
      record: (agentId, step) => {
        Effect.runFork(userBrowsing.record(agentId, step));
      },
    },
    hideFromWindowSwitchers: hidePanelFromWindowSwitchers,
  });
  teardown.push(TEARDOWN_ORDER.browser, "the browser", () => runCauseEffect(browser.destroy()));
  await runCauseEffect(browser.restore(store.list().map((agent) => ({ id: agent.id, threadId: agent.threadId }))));
  performance.mark("openbot:services.browser");
  const browserPictureInPicture = new BrowserPictureInPicture({
    // A value, deliberately: the window this is docked to is the one that exists now. The event
    // callback below is the opposite case and re-reads, because it fires long after a macOS window
    // close and rebuild would have made this reference stale.
    mainWindow,
    browser,
    preloadPath: join(__dirname, "../preload/index.cjs"),
    iconPath: appIconPath,
    ...(developmentUrl === undefined ? {} : { developmentUrl }),
    onEvent: (event) => {
      const window = windows.getMainWindow();
      if (!window || window.isDestroyed()) return;
      sendToRenderer(window, IPC_ENDPOINTS.browser.pictureInPictureEvent, event);
    },
  });
  teardown.push(TEARDOWN_ORDER.browserPictureInPicture, "picture in picture", () => browserPictureInPicture.destroy());
  const localSignIn = new LocalSignInWindows();
  teardown.push(TEARDOWN_ORDER.localSignIn, "the local sign-in window", () => Effect.runPromise(localSignIn.discard()));
  // A value, as for Picture in Picture: the overlay is a view in the window that the browser shows its pages in.
  const browserDock = new BrowserDockOverlay({
    mainWindow,
    preloadPath: join(__dirname, "../preload/index.cjs"),
    load: loadBrowserDockRenderer,
    forwardShortcut: (input) => windows.handleQuitShortcut(mainWindow, input) || browser.forwardDockShortcut(input),
  });
  browser.setMainPageListener((page) => browserDock.setPage(page));
  teardown.push(TEARDOWN_ORDER.browserDock, "the browser dock", () => {
    browser.setMainPageListener(null);
    browserDock.destroy();
  });
  browser.onChanged((tabs, activeTabId) => forwardBrowserDisplayState(LOCAL_SERVER_ID, { tabs, activeTabId }));
  const setupFile = join(app.getPath("userData"), SETUP_FILE);
  const analyticsPreferenceFile = join(app.getPath("userData"), ANALYTICS_PREFERENCE_FILE);
  const updatePreferenceFile = join(app.getPath("userData"), UPDATE_PREFERENCE_FILE);
  const routineHoldFile = join(app.getPath("userData"), ROUTINE_HOLD_FILE);
  const agentResumeFile = join(app.getPath("userData"), AGENT_RESUME_FILE);
  const runningWork = new RunningWorkFile(join(app.getPath("userData"), AGENT_RUNNING_FILE), (message) =>
    logger.warn(message),
  );
  teardown.push(TEARDOWN_ORDER.runningWork, "the list of running work", () => runningWork.quit());
  const logoColor = new LogoColorService({ path: join(app.getPath("userData"), LOGO_COLOR_PREFERENCE_FILE) });
  // Before the renderer loads, so the window background takes the saved colors.
  const appearance = new AppearanceService({
    path: join(app.getPath("userData"), APPEARANCE_PREFERENCE_FILE),
    paletteDirectory: join(app.getPath("userData"), THEME_PALETTE_DIRECTORY),
    supportsTransparentWindow: process.platform === "darwin",
  });
  // Before the renderer loads, so its first navigation applies the saved size.
  const interfaceSize = new InterfaceSizeService({
    path: join(app.getPath("userData"), INTERFACE_SIZE_PREFERENCE_FILE),
  });
  const notificationPreference = new NotificationPreferenceStore(
    join(app.getPath("userData"), NOTIFICATION_PREFERENCE_FILE),
  );
  const busyMessageMode = new BusyMessageModePreferenceStore(
    join(app.getPath("userData"), BUSY_MESSAGE_MODE_PREFERENCE_FILE),
  );
  const agentMemoryLimit = new AgentMemoryLimitPreferenceStore(
    join(app.getPath("userData"), AGENT_MEMORY_LIMIT_PREFERENCE_FILE),
  );
  const memoryReview = new MemoryReviewPreferenceStore(join(app.getPath("userData"), MEMORY_REVIEW_PREFERENCE_FILE));
  const agentNotificationLevels = new AgentNotificationLevelStore(
    join(app.getPath("userData"), AGENT_NOTIFICATION_LEVELS_FILE),
  );
  const sidebarPins = new SidebarPinStore(join(app.getPath("userData"), SIDEBAR_PINS_FILE));
  const threadSettlementStore = new ThreadSettlementStore(join(app.getPath("userData"), THREAD_SETTLEMENT_FILE));
  const skillLearning = new SkillLearningPreferenceStore(join(app.getPath("userData"), SKILL_LEARNING_PREFERENCE_FILE));
  const serverAudit = new ServerAuditStore(join(app.getPath("userData"), SERVER_AUDIT_FILE));
  const agentAccess = new AgentAccessStore(join(app.getPath("userData"), AGENT_ACCESS_FILE), {
    // Called only on a save, after `service` and `teamStore` exist.
    audit: (serverId, before, after, actor) =>
      serverAudit.recordAgentAccess(serverId, actor, before, after, () =>
        serverAuditNames(teamStore.configured ? teamStore.listMembers() : [], service.listAgents()),
      ),
  });
  const mcpServerOwners = new McpServerOwnersStore(join(app.getPath("userData"), MCP_SERVER_OWNERS_FILE));
  const mcpAccessStore = new McpAccessStore(join(app.getPath("userData"), MCP_ACCESS_FILE));
  const serverTimezone = new ServerTimezonePreferenceStore(
    join(app.getPath("userData"), SERVER_TIMEZONE_PREFERENCE_FILE),
    systemTimezone,
  );
  const hostTurnLimits = new HostTurnLimitsPreferenceStore(
    join(app.getPath("userData"), HOST_TURN_LIMITS_PREFERENCE_FILE),
    // Automatic counts no turns: the memory, CPU and disk of the machine decide.
    () => null,
  );
  const serverPersonality = new ServerPersonalityPreferenceStore(
    join(app.getPath("userData"), SERVER_PERSONALITY_PREFERENCE_FILE),
  );
  const promptCacheTtl = new PromptCacheTtlPreferenceStore(
    join(app.getPath("userData"), PROMPT_CACHE_TTL_PREFERENCE_FILE),
  );
  const claudeUserSetup = createClaudeUserSetupPreferenceStore(
    join(app.getPath("userData"), CLAUDE_USER_SETUP_PREFERENCE_FILE),
  );
  const homeAgentRules = createHomeAgentRulesControl(join(app.getPath("userData"), HOME_AGENT_RULES_PREFERENCE_FILE));
  const brainContext = createBrainContextControl(join(app.getPath("userData"), BRAIN_CONTEXT_PREFERENCE_FILE));
  // The agents that the host listens to Rooms for. The listener is made with the agent service.
  let roomsListener: RoomsListener | null = null;
  const roomsListening = createRoomsListeningControl(join(app.getPath("userData"), ROOMS_LISTENING_PREFERENCE_FILE), {
    agents: () => service.listAgents().map((agent) => ({ id: agent.id, name: agent.name })),
    roomsConnected: (agentId) => service.enabledMcpServers(agentId).some(isRoomsConnection),
    changed: () => roomsListener?.refresh(),
  });
  const threadAutoArchive = createThreadAutoArchiveControl(
    join(app.getPath("userData"), THREAD_AUTO_ARCHIVE_PREFERENCE_FILE),
  );
  const claudeAiTools = createClaudeAiToolsPreferenceStore(
    join(app.getPath("userData"), CLAUDE_AI_TOOLS_PREFERENCE_FILE),
  );
  const crmPreference = createCrmPreferenceStore(join(app.getPath("userData"), CRM_PREFERENCE_FILE));
  const claudeCompactWindow = createClaudeCompactWindowPreferenceStore(
    join(app.getPath("userData"), CLAUDE_COMPACT_WINDOW_PREFERENCE_FILE),
  );
  const providerEnvironment = createProviderEnvironmentPreferenceStore(
    join(app.getPath("userData"), PROVIDER_ENVIRONMENT_PREFERENCE_FILE),
  );
  const remoteSessionReuse = createRemoteSessionReusePreferenceStore(
    join(app.getPath("userData"), REMOTE_SESSION_REUSE_PREFERENCE_FILE),
  );
  const localAccessPreference = createLocalAccessPreferenceStore(
    join(app.getPath("userData"), LOCAL_ACCESS_PREFERENCE_FILE),
  );
  const remoteNetworkRoute = createRemoteNetworkRoutePreferenceStore(
    join(app.getPath("userData"), REMOTE_NETWORK_ROUTE_PREFERENCE_FILE),
  );
  const remoteControlPolicy = createRemoteControlPolicyStore(join(app.getPath("userData"), REMOTE_CONTROL_POLICY_FILE));
  const appBehavior = new AppBehaviorService({
    path: join(app.getPath("userData"), APP_BEHAVIOR_PREFERENCE_FILE),
    loginItem: createLoginItem({
      appVariant,
      server: Boolean(hostedServer || serverModeEnvironment || localServerChild),
    }),
    offersBackground: !hostedServer && !serverModeEnvironment && !localServerChild,
    menuBar: process.platform === "darwin",
    offersKeepAwake: process.platform !== "linux" && !hostedServer && !serverModeEnvironment && !localServerChild,
    offersQuitGuard: process.platform === "darwin" && !hostedServer && !serverModeEnvironment && !localServerChild,
  });
  // Each of these reads its own file, so they are read together: one after the other, the reads
  // took seconds on a slow disk before the window could show.
  const loadPreferences = Effect.all(
    [
      // Before the application menu is built, so every native surface draws in the saved language
      // on the first frame rather than switching after startup.
      language.load(),
      logoColor.load(),
      interfaceSize.load(),
      notificationPreference.load(),
      busyMessageMode.load(),
      agentMemoryLimit.load(),
      agentNotificationLevels.load(),
      sidebarPins.load(),
      threadSettlementStore.load(),
      memoryReview.load(),
      skillLearning.load(),
      serverAudit.load(),
      mcpServerOwners.load(),
      serverTimezone.load(),
      hostTurnLimits.load(),
      serverPersonality.load(),
      promptCacheTtl.load(),
      claudeUserSetup.load(),
      homeAgentRules.load(),
      brainContext.load(),
      roomsListening.load(),
      threadAutoArchive.load(),
      claudeAiTools.load(),
      crmPreference.load(),
      claudeCompactWindow.load(),
      providerEnvironment.load(),
      remoteSessionReuse.load(),
      localAccessPreference.load(),
      externalLinkPreference.load(),
      remoteNetworkRoute.load(),
      remoteControlPolicy.load(),
      appBehavior.load(),
      quickChatSettings.load(),
    ],
    { concurrency: "unbounded", discard: true },
  );
  const [setupState, palettesWatch, rolesLoaded, mcpAccessLoaded] = await Promise.all([
    runCauseEffect(readSetupState(setupFile)),
    runCauseEffect(appearance.load()).then(() => Effect.runPromise(appearance.followPalettes())),
    runCauseEffect(agentAccess.load()),
    runCauseEffect(mcpAccessStore.load()),
    runCauseEffect(loadPreferences),
  ]);
  const analyticsPreference = await Effect.runPromise(
    readAnalyticsPreference(analyticsPreferenceFile, setupState.completed),
  );
  teardown.push(TEARDOWN_ORDER.themePalettes, "the theme palette watch", palettesWatch);
  if (!rolesLoaded)
    logger.warn("The roles file did not load. Members get no access to agents until an admin saves the roles.");
  if (!mcpAccessLoaded)
    logger.warn(
      "The MCP access file did not load. No agent or member gets an MCP server until an admin saves its access.",
    );
  void Effect.runPromise(appBehavior.refreshLoginItem()).catch((error) =>
    logger.warn("The login item did not refresh.", toLogValue(error)),
  );
  const remoteSessionCache = new RemoteSessionCache({
    path: join(app.getPath("userData"), REMOTE_SESSIONS_FILE),
    enabled: remoteSessionReuse.get().keepBetweenRuns,
    ...safeStorageCipher("error.app.macSecureStorageUnavailable"),
  });
  // A kept session is useless without an account, and it names the last one. The listener also
  // covers a sign-out that settles before the remote services exist.
  const forgetSignedOutSessions = (state: CentralAuthState) => {
    if (state.status === "signed_out") void Effect.runPromise(remoteSessionCache.clear());
  };
  forgetSignedOutSessions(centralAuth.getState());
  centralAuth.on("changed", forgetSignedOutSessions);
  const updatePreference = await runCauseEffect(readUpdatePreference(updatePreferenceFile));
  // The "Update providers automatically" switch, which the provider update checks read. A save
  // changes it, from this computer's Settings or from a joined server's admin.
  let autoUpdateProviders = updatePreference.autoUpdateProviders;
  const approvalAutomationFile = join(app.getPath("userData"), APPROVAL_AUTOMATION_FILE);
  const approvalAutomation = new ApprovalAutomation({
    path: approvalAutomationFile,
    initial: await runCauseEffect(
      readApprovalAutomation(
        approvalAutomationFile,
        store.list().map((agent) => agent.id),
        [V2_APPROVAL_AUTOMATION_FILE, LEGACY_APPROVAL_AUTOMATION_FILE].map((file) =>
          join(app.getPath("userData"), file),
        ),
      ),
    ),
    knownAgentIds: () => store.list().map((agent) => agent.id),
  });
  /*
   * The installed CLIs are the computer's, the partial downloads are this profile's.
   *
   * Development gives every renderer port and every `--isolated` worktree a `userData` of its own,
   * so a store kept there started empty each time: Pokebots fell back to the user's own CLI, offered
   * the pinned version against it, and downloaded 144 MB again for a profile that would be replaced
   * by the next port. The packaged app's `userData` is `appData/OpenBot` already, so the shared
   * store is the path it always used. The switch is read here rather than imported from the entry
   * point, which this file may not reach into; both readers read the same immutable value.
   */
  const providerUse = new ProviderUseSettingsStore(join(app.getPath("userData"), "openbot-provider-use-v1.json"));
  const providerAccounts = new ProviderAccountStore(
    join(app.getPath("userData"), "openbot-provider-accounts-v1.json"),
    join(app.getPath("userData"), "provider-accounts"),
  );
  const providerCliAppVersion = createProviderCliAppVersionStore(
    join(app.getPath("userData"), PROVIDER_CLI_APP_VERSION_FILE),
  );
  await Promise.all([
    runCauseEffect(providerUse.load()),
    runCauseEffect(providerAccounts.load()),
    runCauseEffect(providerCliAppVersion.load()),
  ]);
  // A server on this computer has its own user data, but uses the CLI store of the app that started it.
  const providerRuntimesRoot =
    localServerChild?.runtimeRoot ??
    providerRuntimeRoot({
      appData: app.getPath("appData"),
      userDataOverride: app.commandLine.getSwitchValue("user-data-dir"),
      ownDataFolderName: app.isPackaged ? readOwnDataFolderName(app.getAppPath()) : null,
    });
  const providerDownloads = join(app.getPath("userData"), "provider-runtimes", ".downloads");
  const hermesInstaller = new HermesInstaller({
    downloadRoot: providerDownloads,
    // `service` exists before the first install can end: the row offers Download from its status.
    refreshProvider: () => service.refreshProvider("hermes"),
  });
  const providerRuntimes = new ProviderRuntimeManager({
    isProviderOn: (provider) => !providerUse.off().includes(provider),
    autoUpdateProviders: () => autoUpdateProviders,
    root: providerRuntimesRoot,
    downloadRoot: providerDownloads,
    hermesInstaller,
    updateRuntime: (runtime, install, signal, onWait) => {
      if (isManagedToolRuntime(runtime)) return install().pipe(Effect.asVoid);
      return service
        .updateProviderCli(
          runtime,
          () =>
            install().pipe(
              Effect.mapError(
                (error) => new AgentLifecycleFailed({ operation: "updateProviderCli.install", cause: error.cause }),
              ),
            ),
          signal,
          onWait,
        )
        .pipe(Effect.asVoid, toProviderRuntimeFailure);
    },
  });
  // A hosted server waits for its disk restore before its first update check; the stop ends the wait.
  let updateCheckWait: Fiber.Fiber<void> | null = null;
  // The start asks the model servers which models cannot reason, and asks again while one is not up.
  let modelReasoningWait: Fiber.Fiber<void> | null = null;
  teardown.push(TEARDOWN_ORDER.providerRuntimes, "the provider runtimes", () =>
    runCauseEffect(
      Effect.gen(function* () {
        if (updateCheckWait) yield* Fiber.interrupt(updateCheckWait);
        if (modelReasoningWait) yield* Fiber.interrupt(modelReasoningWait);
        yield* providerRuntimes.stop();
      }),
    ),
  );
  const secretCipher = safeStorageCipher("error.app.secretStorageUnavailable");
  const customProviders = new CustomProviderStore({
    path: join(app.getPath("userData"), CUSTOM_PROVIDERS_FILE),
    cipher: secretCipher,
  });
  const modelReasoning = createModelReasoningSupport(() => customProviders.configs());
  // Before the service, which reads the endpoints at its first provider spawn. A file this build
  // cannot read leaves the list empty and every write refused; it does not stop the app.
  // The same reasons as the endpoints: before the service, and a file this build cannot read only
  // refuses the writes.
  const customAgents = new CustomAgentStore({
    path: join(app.getPath("userData"), CUSTOM_AGENTS_FILE),
    cipher: secretCipher,
  });
  await Promise.all([
    // Before `new AgentService`, which reads every `executablePath` eagerly.
    runCauseEffect(providerRuntimes.initialize()),
    runCauseEffect(customProviders.load()),
    runCauseEffect(customAgents.load()),
  ]);
  const providerDetectionSettings = new ProviderDetectionSettingsStore(
    join(app.getPath("userData"), PROVIDER_DETECTION_SETTINGS_FILE),
  );
  performance.mark("openbot:services.preferences");
  await runCauseEffect(providerDetectionSettings.load());
  const modelReleaseCatalog = new ModelReleaseCatalog();
  const providerDetection = await Effect.runPromise(
    createProviderDetection({
      settings: providerDetectionSettings,
      customProviders,
      customAgents,
      catalog: modelReleaseCatalog,
    }),
  );
  teardown.push(TEARDOWN_ORDER.providerDetection, "model server discovery", () =>
    Effect.runPromise(providerDetection.close()),
  );
  /*
   * Loaded before the service, not on first use: a provider spawn reads its key synchronously, so
   * the decrypted map has to already exist by the time any client is built. A machine with no
   * secret storage keeps working on the free tier -- only saving a key needs the cipher.
   */
  const providerCredentials = new ProviderCredentialStore(
    join(app.getPath("userData"), PROVIDER_CREDENTIAL_FILE),
    secretCipher,
  );
  // An unreadable key file is reported, not fatal: the app starts, OpenCode runs on the free models,
  // and Settings tells the user to save the key again. Only the error's class is logged, because a
  // parse message quotes the file.
  performance.mark("openbot:services.provider-detection");
  const credentialLoadError = await Effect.runPromise(providerCredentials.load());
  if (credentialLoadError) {
    logger.warn(`Pokebots could not read the provider key file (${credentialLoadError.name}). It was left unchanged.`);
  }
  // The sensitive values are in the provider key file. A change restarts the provider when its turns
  // end; the service exists by the time a change can come.
  const providerEnvironmentSetting = providerEnvironmentControl(providerEnvironment, providerCredentials, (provider) =>
    service.providerSpawnSettingsChanged(provider).pipe(
      Effect.catch((failure) =>
        Effect.sync(() =>
          logger.warn(`${provider} did not restart after its variables changed.`, toLogValue(failure.cause)),
        ),
      ),
      Effect.tap(() => Effect.sync(() => service.notifyProviderSettingsChanged())),
      Effect.asVoid,
    ),
  );
  /*
   * The MCP sign-ins, in their own file with the same cipher. `mcp-remote` used to keep these where
   * Pokebots could not redact them; here they are covered by the same rule as every other secret.
   *
   * Unreadable is not fatal, for the same reason as the keys above: every signed-in server asks for
   * a sign-in again, and nothing else on this machine stops working.
   */
  const mcpOAuthStore = new McpOAuthStore(join(app.getPath("userData"), MCP_OAUTH_FILE), secretCipher);
  const mcpOAuthLoadError = await Effect.runPromise(mcpOAuthStore.load());
  if (mcpOAuthLoadError) {
    logger.warn(`Pokebots could not read the MCP sign-in file (${mcpOAuthLoadError.name}). It was left unchanged.`);
  }
  // The OAuth proxy port, so a Codex session resumed after a restart reaches the same address.
  const mcpOAuthProxySettings = new McpOAuthProxySettingsFile(
    join(app.getPath("userData"), MCP_OAUTH_PROXY_FILE),
    secretCipher,
  );
  const mcpOAuthProxyLoadError = await Effect.runPromise(mcpOAuthProxySettings.load());
  if (mcpOAuthProxyLoadError) {
    logger.warn(
      `Pokebots could not read the MCP sign-in proxy file (${mcpOAuthProxyLoadError.name}). A new port is used.`,
    );
  }
  /*
   * Where a returning grant lands. The loopback listener is the address RFC 8252 gives a native
   * app and the only one some authorization servers accept - Canva refuses `openbot://mcp-auth`
   * on its own authorization page, where Pokebots cannot see the failure or explain it.
   *
   * A port that cannot be bound is not fatal: the deep link is still registered with the
   * operating system, and the servers that accept it keep working. It is logged because it
   * decides which address every later sign-in registers, and a sign-in that a server then
   * refuses is otherwise a mystery in a support thread.
   */
  // The listener is bound before the authority that answers it exists, and a request can arrive
  // in between - a browser tab left open on a previous run reaches this port on its own. It is
  // held rather than closed over, so that request is refused instead of raising in the listener.
  let mcpOAuthAuthority: McpOAuth | null = null;
  // A joined server's sign-in can send its callback to this same port: the host's own listener
  // uses the same port number. A `state` that no local sign-in started goes to the relay.
  // A development build on macOS or Windows, and a Linux desktop that refused the scheme, do not
  // open `openbot://` in this app (`presentApplication`), so their sign-ins keep the loopback names.
  const mcpOAuthDeepLink = () =>
    (process.platform === "linux" || app.isPackaged) && app.isDefaultProtocolClient("openbot")
      ? MCP_OAUTH_REDIRECT_URL
      : undefined;
  const signInRelayClient = new SignInRelayClient({
    openExternal: openLink,
    language,
    deepLinkRedirectUrl: mcpOAuthDeepLink,
    ownListener: () =>
      mcpOAuthRedirect
        ? { port: Number(new URL(mcpOAuthRedirect.redirectUrl).port), paths: MCP_OAUTH_REDIRECT_PATHS }
        : null,
  });
  performance.mark("openbot:services.mcp-sign-in-file");
  const mcpOAuthRedirect = await startMcpOAuthRedirectServer({
    language,
    preferredPort: MCP_OAUTH_REDIRECT_PORT,
    deliver: (state, code, query) => {
      const elsewhere = mcpOAuthAuthority?.openedElsewhere(state) ?? false;
      // Read before the grant is handed over, which ends the wait that holds it. A relayed sign-in
      // and one opened elsewhere end on another computer, which no answer reports back to here.
      const exchange = elsewhere ? null : (mcpOAuthAuthority?.grantExchange(state) ?? null);
      if (!mcpOAuthAuthority?.receiveAuthorizationCode(state, code))
        return signInRelayClient.deliver(state, query) ? "relayed" : false;
      if (elsewhere) return true;
      const current = windows.getMainWindow();
      if (current && !current.isDestroyed()) showMainWindow(current);
      return exchange ? Effect.runPromise(exchange) : true;
    },
    relayRefusal: (state, query) => {
      signInRelayClient.deliver(state, query);
    },
  }).catch((error: unknown) => {
    logger.warn(
      "Pokebots could not listen for MCP sign-ins on this machine, so the openbot:// link is used instead. Servers that refuse it cannot be signed in to:",
      toLogValue(error),
    );
    return null;
  });
  if (mcpOAuthRedirect) {
    teardown.push(TEARDOWN_ORDER.mcpOAuthRedirect, "the MCP sign-in listener", () => mcpOAuthRedirect.close());
  }
  const mcpOAuth = new McpOAuth({
    storage: mcpOAuthStore,
    openExternal: openLink,
    redirectUrl: mcpOAuthRedirect?.redirectUrl ?? MCP_OAUTH_REDIRECT_URL,
    deepLinkRedirectUrl: mcpOAuthDeepLink,
    // The identity of this deployment's app: its own account service names it to an MCP
    // authorization server that takes no registration. Unset keeps the released identity.
    clientMetadataUrl: accountMcpClientMetadataUrl(),
    logger: createPokebotsLogger("mcp-oauth"),
  });
  const brain = new BrainService({ oauth: mcpOAuth, connections: () => service.listMcpServers() });
  mcpOAuthAuthority = mcpOAuth;
  const rooms = new RoomsService(mcpOAuth);
  teardown.push(TEARDOWN_ORDER.mcpOAuth, "MCP token refresh", () => Effect.runPromise(mcpOAuth.close()));
  // Before the GitHub connection, whose MCP server takes over a port that the runner holds.
  // "Keep agents running during updates", off by default: the clients of Codex and Claude then live
  // in `pokebots-runner`. `POKEBOTS_RUNNER` wins over it. The runner stops at each end of the app, but
  // stays over a restart into an update, so the running turns go on. The switch is local to this
  // computer: a server in a container or under a service manager stops the runner with its update, so
  // it offers no switch (`provider-runner.ts`). A Docker server with a keeper opts in there.
  const keeper = serverModeEnvironment ? serverKeeper() : null;
  const runner = agentRunnerSupport({
    platform: process.platform,
    server: hostedServer !== null || serverModeEnvironment !== null || localServerChild !== null,
    script: join(app.getAppPath(), "out", "main", RUNNER_SCRIPT),
    keeper: keeper !== null,
    providerRuntimes,
  });
  const providerRunner = await Effect.runPromise(
    openProviderRunner({
      dir: join(app.getPath("userData"), "runner"),
      build: app.getVersion(),
      enabled: updatePreference.keepAgentsRunning === true,
      server: runner.server,
      keeper: keeper ?? undefined,
      command: runner.command(),
    }),
  );
  if (updatePreference.keepAgentsRunning || keeper) runner.prepare();
  if (providerRunner) {
    teardown.push(TEARDOWN_ORDER.providerRunner, "the provider runner", () =>
      Effect.runPromise(providerRunner.close()),
    );
  }
  /*
   * The built-in GitHub connection. Loaded before the agent service, because the first spawn reads
   * its MCP server and its `gh` and `git` files. An unreadable file is logged by the service and
   * treated as no sign-in.
   */
  const githubConnector = new GitHubConnectorService({
    fronts: providerRunner?.fronts,
    app: githubAppConfig(),
    store: new GitHubConnectorStore(join(app.getPath("userData"), GITHUB_CONNECTOR_FILE), secretCipher),
    toolDirectory: join(app.getPath("userData"), "provider-state", "github"),
    apiUrl: centralAuthApiUrl(),
    openExternal: openLink,
  });
  await runCauseEffect(githubConnector.load());
  teardown.push(TEARDOWN_ORDER.githubConnector, "the GitHub connection", () =>
    runCauseEffect(githubConnector.dispose()),
  );
  /* The Link account. Agents ask it for one-time cards that the user approves in Link. */
  const linkAccount = new LinkAccountService({
    store: new LinkAccountStore(join(app.getPath("userData"), LINK_ACCOUNT_FILE), secretCipher),
    openExternal: openLink,
  });
  await Effect.runPromise(linkAccount.load());
  teardown.push(TEARDOWN_ORDER.linkAccount, "the Link account", () => Effect.runPromise(linkAccount.dispose()));
  /*
   * The Bitwarden connection. A host connection's API key and master password are stored, so the
   * host unlocks again after a restart; its CLI data and Pokebots's copy of `bw` stay outside every
   * root an agent can write.
   */
  const bitwardenCliTarget = runtimeTarget(process.platform, process.arch);
  const bitwardenConnector = new BitwardenConnectorService({
    host: {
      store: new BitwardenConnectorStore(join(app.getPath("userData"), BITWARDEN_CONNECTOR_FILE), secretCipher),
      dataDirectory: join(app.getPath("userData"), "provider-state", "bitwarden-host"),
      installCli: bitwardenCliTarget
        ? (signal) =>
            managedBitwardenCli({
              directory: join(app.getPath("userData"), "provider-state", "bitwarden-cli"),
              target: bitwardenCliTarget,
              signal,
            })
        : null,
    },
  });
  await runCauseEffect(bitwardenConnector.load());
  teardown.push(TEARDOWN_ORDER.bitwardenConnector, "the Bitwarden connection", async () => {
    await runCauseEffect(bitwardenConnector.dispose());
  });
  /*
   * The Agent Computer account. Its API key lets every agent start cloud computers with the built-in
   * `computer_*` tools; the file holds no resource, so nothing is torn down.
   */
  const agentComputer = new AgentComputerService({
    path: join(app.getPath("userData"), AGENT_COMPUTER_FILE),
    cipher: secretCipher,
  });
  await Effect.runPromise(agentComputer.load());
  /*
   * Second Brain, Rooms and Agent Computer on the Pokebots account: the person signed in here, or the
   * owner of this server through the grant that the owner's client gives. The joined-server access and
   * the owner are set once the team store is loaded, below.
   */
  let joinedIntegrations: JoinedIntegrationAccess | null = null;
  let integrationOwner: () => { memberId: string; accountId: string } | null = () => null;
  const nativeIntegrations = new NativeIntegrationAccess({
    auth: centralAuth,
    joined: () => joinedIntegrations,
    owner: () => integrationOwner(),
    computerKey: () => agentComputer.key() !== null,
  });

  /*
   * The Vault in Server settings. Every agent fills its logins, cards and contact info; the file
   * holds no resource, so nothing is torn down.
   */
  const vault = new VaultService({
    store: new VaultStore(join(app.getPath("userData"), VAULT_FILE), secretCipher),
    canPersist: secretCipher.canPersist,
  });
  await Effect.runPromise(vault.load());

  /*
   * The 1Password connection. The browser fills logins from it, so the agent service reads it. The
   * login list is read from 1Password in the background; startup does not wait for it.
   */
  const onePasswordCliTarget = runtimeTarget(process.platform, process.arch);
  const onePasswordConnector = new OnePasswordConnectorService({
    store: new OnePasswordConnectorStore(join(app.getPath("userData"), ONEPASSWORD_CONNECTOR_FILE), secretCipher),
    hostName: hostname(),
    appVersion: app.getVersion(),
    // Outside every root an agent can write, like the GitHub tool files.
    cliInstall: onePasswordCliTarget
      ? { directory: join(app.getPath("userData"), "provider-state", "1password-cli"), target: onePasswordCliTarget }
      : null,
    openExternal: openLink,
  });
  await runCauseEffect(onePasswordConnector.load());
  performance.mark("openbot:services.connectors");
  teardown.push(TEARDOWN_ORDER.onePasswordConnector, "the 1Password connection", () =>
    runCauseEffect(onePasswordConnector.dispose()),
  );
  /*
   * The password-manager engine. 1Password and Bitwarden keep their own services, panels and
   * teardown, and the browser reads their logins directly. The Proton Pass CLI data, Pokebots's
   * copy of `pass-cli` and its Keeper Commander install stay outside every root an agent can write.
   */
  const protonPassCliTarget = runtimeTarget(process.platform, process.arch);
  const passwordManagers = new PasswordManagersService([
    new ProtonPassDriver({
      store: new EncryptedRecordStore({
        path: join(app.getPath("userData"), PROTONPASS_CONNECTOR_FILE),
        cipher: secretCipher,
        decode: Schema.decodeUnknownSync(protonPassRecordSchema),
        unreadable: sourceText("error.connector.protonPassFileUnreadable"),
      }),
      dataDirectory: join(app.getPath("userData"), "provider-state", "protonpass-host"),
      hostName: hostname(),
      installCli: protonPassCliTarget
        ? (signal) =>
            managedProtonPassCli({
              directory: join(app.getPath("userData"), "provider-state", "protonpass-cli"),
              target: protonPassCliTarget,
              signal,
            })
        : null,
    }),
    new KeeperDriver({
      store: new EncryptedRecordStore({
        path: join(app.getPath("userData"), KEEPER_CONNECTOR_FILE),
        cipher: secretCipher,
        decode: Schema.decodeUnknownSync(keeperRecordSchema),
        unreadable: sourceText("error.connector.keeperFileUnreadable"),
      }),
      ksmStore: new EncryptedRecordStore({
        path: join(app.getPath("userData"), KEEPER_KSM_FILE),
        cipher: secretCipher,
        decode: Schema.decodeUnknownSync(keeperKsmRecordSchema),
        unreadable: sourceText("error.connector.keeperFileUnreadable"),
      }),
      dataDirectory: join(app.getPath("userData"), "provider-state", "keeper-host"),
      installCli: protonPassCliTarget
        ? (signal) =>
            managedKeeperCommander({
              directory: join(app.getPath("userData"), "provider-state", "keeper-cli"),
              target: protonPassCliTarget,
              signal,
            })
        : null,
    }),
  ]);
  await runCauseEffect(passwordManagers.load());
  teardown.push(TEARDOWN_ORDER.passwordManagers, "the password managers", () =>
    runCauseEffect(passwordManagers.dispose()),
  );
  // Read by the resource monitor, which starts after the analytics that needs the services.
  const statementTimings = new StatementTimings();
  const tables = new AgentTables({
    sharedRoot: store.sharedRoot,
    supervisor: new AgentDatabaseSupervisor({
      spawnHost: spawnAgentDatabaseHost,
      onStatementSettled: (durationMs) => statementTimings.record(durationMs),
      onHostStartFailed: ({ reason, output, consecutiveFailures, retryAfterMs }) =>
        logger.warn(
          `The shared data process ${reason} (failed starts in a row: ${consecutiveFailures}, next start after ${retryAfterMs} ms).`,
          output.length > 0 ? `Its last output: ${output}` : "It wrote no output.",
        ),
    }),
  });
  // Looked up again on demand, because a user may install the driver while Pokebots runs, and the
  // panel's "Check again" has to see it.
  const resolveCuaDriverExecutable = () => {
    const installDirectory = process.env.CUA_DRIVER_RS_INSTALL_DIR ?? process.env.CUA_DRIVER_BIN_DIR;
    const localAppDataDirectory = process.env.LOCALAPPDATA;
    return resolveCuaDriver({
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      sourceRoot: resolve(__dirname, "../.."),
      platform: process.platform,
      architecture: process.arch,
      homeDirectory: homedir(),
      pathVariable: process.env.PATH ?? null,
      overrides: [process.env.OPENBOT_CUA_DRIVER_PATH, process.env.CUA_DRIVER_PATH],
      ...(installDirectory === undefined ? {} : { installDirectory }),
      ...(localAppDataDirectory === undefined ? {} : { localAppDataDirectory }),
      applicationsDirectory: "/Applications",
    });
  };
  /*
   * Turns on the desktop for every agent and thread: one input action at a time, and one
   * conversation at a time in each app. The tap asks it before each request reaches the daemon.
   * `service` and `computerUseReads` are built below; neither is read before an agent acts.
   */
  const computerUseCoordinator = new ComputerUseCoordinator();
  const computerUseActors: ComputerUseActorDirectory = {
    agent: (agentId) => {
      const agent = service.listAgents().find((candidate) => candidate.id === agentId);
      if (!agent) return null;
      return {
        name: agent.name,
        color: agent.avatarColor ?? agent.chatColor ?? null,
        chatThreadId: agent.threadId ?? "",
      };
    },
    threadTitle: (agentId, threadId) =>
      service.listTasks(agentId).tasks.find((task) => task.threadId === threadId)?.title ?? null,
  };
  const computerUseLabel = cachedComputerUseActorLabels(computerUseActors);
  const cuaDriver = new CuaDriverRuntime({
    coordinator: computerUseCoordinator,
    mirroringWindows: () => computerUseReads.listWindows(false),
    refusalText: (refused) =>
      computerUseRefusalText(
        computerUseActors,
        (pid) =>
          computerUseReads.listWindows().pipe(
            Effect.map((windows) => appNameOfPid(windows, pid)),
            Effect.orElseSucceed(() => null),
          ),
        refused,
      ),
    executable: await Effect.runPromise(resolveCuaDriverExecutable()),
    resolveExecutable: resolveCuaDriverExecutable,
    // Linux ships as an AppImage, whose mount is somewhere else at each launch, so the command the
    // proxies are given is a link below the profile rather than the path inside the mount.
    commandAlias: cuaDriverCommandAlias({
      platform: process.platform,
      isPackaged: app.isPackaged,
      appImagePath: process.env.APPIMAGE ?? null,
      userDataPath: app.getPath("userData"),
    }),
    endpoint: await runCauseEffect(
      resolveCuaDriverEndpoint({
        platform: process.platform,
        userDataPath: app.getPath("userData"),
        temporaryDirectory: tmpdir(),
        runtimeDirectory: process.env.XDG_RUNTIME_DIR ?? null,
      }),
    ),
    supported: isSupportedCuaDriverTarget(process.platform, process.arch),
    hostBundleId: app.isPackaged ? PACKAGED_BUNDLE_IDENTIFIER : DEVELOPMENT_BUNDLE_IDENTIFIER,
    platform: process.platform,
    onDiagnostic: (message) => {
      Effect.runFork(appendRemoteDiagnosticLog(join(app.getPath("userData"), "logs", "remote"), "cua-driver", message));
    },
    quitting,
  });
  // After the agent service, whose provider processes hold the `cua-driver mcp` children that talk
  // to this daemon: stopping it first would leave them reading a socket nothing answers, and a
  // Hermes turn that starts then fails as a whole.
  teardown.push(TEARDOWN_ORDER.cuaDriver, "the Computer Use driver", () => runCauseEffect(cuaDriver.stop()));
  // The host end of `remote-computer-use-v1`: members' own computers, offered to their agents.
  // A file that an agent copies from its member's computer lands in the agent's own workspace.
  const remoteComputers = new RemoteComputerHost({
    downloadDirectory: (agentId) => {
      const workspace = service.listAgents().find((agent) => agent.id === agentId)?.workspacePath;
      return workspace ? join(workspace, "from-mac") : null;
    },
    agentName: (agentId) => service.listAgents().find((agent) => agent.id === agentId)?.name ?? null,
  });
  teardown.push(TEARDOWN_ORDER.remoteComputers, "members' computers", () => runCauseEffect(remoteComputers.stop()));
  // The host end of `session-runner-v1`: members' own computers that run sessions of their agents.
  const isPersonalVps = await isOvhMachine();
  const sessionRunners = new SessionRunnerHost({
    storePath: join(app.getPath("userData"), "session-runners-v1.json"),
    autoHomeServer: hostedServer !== null || serverModeEnvironment !== null,
    autoHomeName: (): string => devServerName ?? host.getStatus().serverName ?? "",
    autoHomeProviders: () => service.sessionRunnerProviders(),
    homeStartRoom: () => hostMemory?.startRoom() ?? null,
  });
  teardown.push(TEARDOWN_ORDER.remoteComputers, "members' session runners", () => sessionRunners.stop());
  // The runner program that this app ships, for the headless runners that are paired with it. A Mac build
  // has none; it compares the versions only.
  const runnerPairing = sessionRunners.runnerPairing();
  const hostRunners = runnerPairing
    ? new RunnerPrograms({
        pairing: runnerPairing,
        isOnline: (runnerId) => sessionRunners.isOnline(runnerId),
        programPath: app.isPackaged
          ? join(process.resourcesPath, "runner.js")
          : resolve(__dirname, "../../.openbot-build/runner.js"),
        ownRevision: buildIdentity().commit ?? process.env.OPENBOT_IMAGE_REVISION,
        automatic: process.env.POKEBOTS_RUNNER_AUTO_UPDATE !== "0",
      })
    : null;
  /*
   * The rim Pokebots draws over the window an agent works in.
   *
   * It asks the daemon two read-only questions over a connection of its own: whether any agent
   * holds a live session, and where every window is. Both answers come from the daemon's own view,
   * which an MCP client of Pokebots's could not see: the tools report only the sessions of the lease
   * that asks, and the agent's lease is its own.
   */
  // When an agent on a joined server started using this computer, or null. Set below, once the
  // remote servers exist; the rim and the cursor show for that use as for a local turn.
  let remoteComputerActiveSince: () => number | null = () => null;
  let sessionRunnerActiveSince: () => number | null = () => null;
  const computerUseReads = new CuaDriverDaemonClient(() =>
    cuaDriver.mcpServerForProviders() ? cuaDriver.socketPath() : null,
  );
  // The window list of the last placement, in the driver's own units. `readPointers` runs right after
  // `readTarget` in the same tick, so a point in a window is placed against the same list as the rim.
  let computerUseWindows: unknown = null;
  const computerUseHighlight = new ComputerUseHighlightController({
    createWindow: createComputerUseHighlightWindow,
    loadWindow: loadComputerUseHighlightRenderer,
    place: sendComputerUseHighlightPlacement,
    displays: computerUseDisplays,
    // `service` is built below; the controller starts only after it.
    idle: () =>
      service.earliestRunningTurnStartedAt() === null &&
      remoteComputerActiveSince() === null &&
      sessionRunnerActiveSince() === null,
    // One cursor for each conversation that aimed the pointer recently, labelled with its agent,
    // because several agents and threads can work on the desktop at the same time. A point in a
    // window is placed against the window list of the last placement; one that cannot be placed has no cursor.
    readPointers: () =>
      cuaDriver.pointers(COMPUTER_USE_CURSOR_MAX_AGE_MS).flatMap(({ actor, pointer }) => {
        const point = pointerOnDesktop(pointer, computerUseWindows);
        if (!point) return [];
        const label = computerUseLabel(actor);
        const { x, y } = computerUseDesktopPoint(point);
        return [{ id: actor.key, x, y, label: label.agent, color: label.color }];
      }),
    readTarget: (previous) =>
      Effect.gen(function* () {
        if (!cuaDriver.mcpServerForProviders()) return null;
        // The rim marks work in progress, so it goes down with the last turn: completed, failed or
        // cancelled. The driver's lease outlives the turn, so only an action made while a turn that
        // still runs was running counts: a lease left by the turn before would put the rim over a
        // turn that does not touch the desktop. Neither a lease nor an action names its agent, so the
        // oldest running turn is the bound: a newer turn of another agent does not hide this one's
        // rim. `service` is built below; the controller starts only after it.
        // An agent on a joined server that uses this computer counts as a running turn.
        const turnStartedAt = earliestTime(
          earliestTime(service.earliestRunningTurnStartedAt(), remoteComputerActiveSince()),
          sessionRunnerActiveSince(),
        );
        if (turnStartedAt === null) return null;
        const session = liveSession(yield* computerUseReads.sessions(), (Date.now() - turnStartedAt) / 1000);
        if (!session) return null;
        const windows = yield* computerUseReads.listWindows();
        computerUseWindows = windows;
        const action = cuaDriver.lastAction(COMPUTER_USE_ACTION_MAX_AGE_MS);
        return chooseTarget({
          windows,
          session,
          action,
          ownPid: process.pid,
          ownCoveringWindowIds: computerUseCoveringWindowIds(),
          previous,
          toDesktop: computerUseDesktopRect,
        });
      }),
  });
  // Before the daemon stops, so the rim is gone rather than left over a window nothing drives, and
  // so the read connection lets its lease go while there is still a daemon to tell.
  teardown.push(TEARDOWN_ORDER.computerUseHighlight, "the Computer Use highlight", async () => {
    computerUseHighlight.destroy();
    await Effect.runPromise(computerUseReads.close());
  });
  // The overlays are Pokebots windows, so they can mark only the display Pokebots is on. With an agent
  // display of its own, the driver works where they cannot be drawn.
  const agentsShareDisplay = !hasSeparateAgentDisplay(process.platform);
  // Not on Wayland windows either, as the agent dock and the Dynamic Island: a Wayland client cannot
  // place a window or keep it out of the dock. There the overlay was a blank window of the display's
  // size in the dock, and closing it only made the next tick open it again (#9655).
  const drawsComputerUseHighlight = agentsShareDisplay && (process.platform !== "linux" || usesX11Windows());
  const computerUsePermissionHelp = new ComputerUsePermissionHelpWindowController({
    createWindow: () =>
      createComputerUsePermissionHelpWindow(language.translate, () => localeDirection(language.locale)),
    loadWindow: loadComputerUsePermissionHelpRenderer,
    // The bundle that owns this process, which is the one macOS attributes every click and capture
    // to. In a development build that is Electron itself, and the window says so.
    bundlePath: () => applicationBundlePath(app.getPath("exe"), process.platform),
    // `large` is 32 points, which is the size a drag image is drawn at.
    // Read out of the bundle rather than asked of macOS: `app.getFileIcon` ends the main process
    // on this Electron. The app's own icon stands in for a bundle that carries none, because a drag
    // with no image is refused and would leave the user with a card that does nothing.
    bundleIcon: async (path) => {
      const resources = join(path, "Contents", "Resources");
      const names: string[] = await readdir(resources).catch(() => []);
      const iconName = applicationIconName(path, names);
      const icon = iconName ? nativeImage.createFromPath(join(resources, iconName)) : nativeImage.createEmpty();
      // A bundle icon is drawn at up to 1024 points, and a drag carries the image at its own size:
      // unresized it covers the pane the user is dragging onto.
      return (icon.isEmpty() ? nativeImage.createFromPath(appIconPath) : icon).resize({ width: 32, height: 32 });
    },
    revealPath: (path) => shell.showItemInFolder(path),
  });
  // An always-on-top window that outlived the quit would be the last thing on the desktop.
  teardown.push(TEARDOWN_ORDER.computerUsePermissionHelp, "the Computer Use permission help", () => {
    computerUsePermissionHelp.close();
  });
  // Windows only: there the Antigravity server unpacks about 310 MB at each start, and the process
  // tree stop ends every command it started, so none outlives its folder. Elsewhere the system
  // folder stays: a macOS path in userData has a space and is too long for a Unix socket.
  const providerTempDirectory = join(app.getPath("userData"), "provider-temp");
  performance.mark("openbot:services.computer-use");
  if (process.platform === "win32") await Effect.runPromise(sweepProviderTemp(providerTempDirectory));
  // Outside every workspace. Each saved key is masked in the logs before the first agent starts. A key
  // file of one agent from a build before agent scope moves into the Vault here. The Vault's keys are
  // written only when an agent lists its keys; a file left from the last run that the agent can no
  // longer use is removed here, and a key for every agent comes back to the shared path of earlier
  // versions (#8983).
  const agentApiKeys = new AgentApiKeys(join(app.getPath("userData"), "agent-api-keys"), vault.items);
  await Effect.runPromise(agentApiKeys.registerSaved());
  await Effect.runPromise(agentApiKeys.syncVault().pipe(Effect.ignore));
  // The schedule triggers of workflows share the routine timer; built after the workflows below.
  let workflowTriggers: WorkflowTriggers | null = null;
  // Load the local catalog before telemetry starts so tool steps and inventory use the same names.
  // Agents read it too, for the state of a Marketplace app they suggest.
  const catalogPluginServers = await Effect.runPromise(
    loadCatalogPluginServers(
      app.isPackaged
        ? join(process.resourcesPath, "plugin-catalog")
        : resolve(__dirname, "../../resources/plugin-catalog"),
    ),
  );
  // A Marketplace app that `npx` starts runs on the managed Bun, not on the Node of this computer.
  providerRuntimes.setCatalogNpxApps(
    (config) =>
      config.transport === "stdio" &&
      config.command === "npx" &&
      catalogPluginSlug(config, catalogPluginServers, homedir()) !== null,
  );
  const userData = app.getPath("userData");
  const storageSources = {
    roots: {
      database: store.database.path,
      downloads: store.downloadsRoot,
      caches: ["remote-attachments", "remote-shared-files", "remote-workspace-files"].map((name) =>
        join(userData, name),
      ),
      logs: [
        join(userData, "logs", "remote"),
        join(userData, "logs", "update"),
        join(userData, "logs", "providers"),
        join(userData, "logs", "agents"),
        join(userData, "logs", "main"),
      ],
      runtimes: providerRuntimesRoot,
      data: userData,
    },
    database: () => store.database.connection,
    mailbox,
    agents: () => service.listAgents(),
    channelFiles: (channelId: string) =>
      service.channels.store.exists(channelId)
        ? service.channels.store.messages(channelId).flatMap((entry) =>
            (entry.message.attachments ?? []).map((attachment) => ({
              attachmentId: attachment.id,
              messageId: entry.id,
            })),
          )
        : null,
    // Only a hosted server counts its plan storage from the user's files. A computer or a server of
    // the user shows its own disk, and a scan of its home folder would read files that are not Pokebots's.
    ...(hostedServer ? { userFiles: new UserFilesBytes(userData, homedir()) } : {}),
  };
  const storageUsage = new StorageUsageService(new StorageUsageScanner(storageSources), storageSources);
  teardown.push(TEARDOWN_ORDER.storageUsage, "storage scans", () => Effect.runPromise(storageUsage.dispose()));
  // The Library shows the files of the host scan, so a folder change reads the agent of a file there.
  const libraryFoldersService = new LibraryFoldersService({
    store: libraryFolders,
    storage: storageUsage,
    agents: () => service.listAgents(),
  });
  /** The plan storage of a hosted server, set after its sign-in. The agent instructions name it. */
  let hostedStorageGb: number | null = null;
  // The Device pane's iOS simulators. Its own state folder keeps serve-sim from joining a helper that
  // another app started for the same simulator. A Limrun sign-in adds cloud iPhones on any computer.
  const simulatorDevices = devicesSupportedOn(process.platform, process.arch)
    ? new DeviceService({
        stateDirectory: join(app.getPath("userData"), "device-helper"),
        spawnHelper: spawnDeviceHelper,
      })
    : null;
  const limrunDevices = limrunCredentialsPresent() ? new LimrunDeviceSource() : null;
  const deviceParts = [simulatorDevices, limrunDevices].filter(
    (part): part is DeviceService | LimrunDeviceSource => part !== null,
  );
  const firstDevice = deviceParts[0];
  const devices: DeviceSource | null =
    deviceParts.length > 1
      ? combineDeviceSources(deviceParts)
      : deviceParts.length === 1 && firstDevice
        ? firstDevice
        : null;
  if (simulatorDevices || limrunDevices)
    teardown.push(TEARDOWN_ORDER.devices, "the device view helpers", () =>
      runCauseEffect(
        Effect.gen(function* () {
          if (simulatorDevices) yield* simulatorDevices.stop();
          if (limrunDevices) yield* limrunDevices.stop();
        }),
      ),
    );
  // The Shiply link of each member, and the simulators that the owner offers to Shiply.
  // `host` is built later, after the agent service; the owner is read when it is needed.
  let shiplyOwnerHost: HostService | null = null;
  /** The owner of a server without an account, who signs in with a password. */
  let shiplyTeamOwner: () => string | null = () => null;
  const officialAccountService = new URL(centralAuthApiUrl()).origin === "https://api.pokebots.xyz";
  const shiply = await createShiplyHost({
    path: join(app.getPath("userData"), SHIPLY_LINKS_FILE),
    cipher: secretCipher,
    devices: simulatorDevices,
    owner: () => shiplyOwnerHost?.conversationSender()?.id ?? shiplyTeamOwner() ?? SHIPLY_LOCAL_MEMBER,
    ...(officialAccountService && {
      included: (member: string) => {
        const state = centralAuth.getState();
        if (state.status === "signed_in" && shiplyOwnerHost?.conversationSender()?.id === member) {
          return {
            identity: `desktop:${state.user.id}:${centralAuth.shiplySessionIdentity()}`,
            proof: centralAuth.requestIntegrationBearer(state.user.id, { audience: "shiply:included" }),
          };
        }
        return joinedIntegrations?.shiplyIncluded(member) ?? null;
      },
    }),
    url: process.env.OPENBOT_SHIPLY_URL,
    fetch: accountServiceFetch,
    frameSize: (bytes) => nativeImage.createFromBuffer(Buffer.from(bytes)).getSize(),
    shrinkFrame: scaleDeviceFrame,
  });
  teardown.push(TEARDOWN_ORDER.shiply, "the Shiply links", () => Effect.runPromise(shiply.stop()));
  // A development build can shorten the wait for a person, so a check does not take 5 minutes.
  const devPersonWaitMs = appVariant === "dev" ? developmentDurationMs(process.env.OPENBOT_DEV_PERSON_WAIT_MS) : null;
  const service: AgentService = new AgentService({
    store,
    mailbox,
    browser,
    usageLimitsPath: join(app.getPath("userData"), "usage-limits.json"),
    visualPreview: new ChatVisualPreviewer(),
    // `agentDefaultsSettings` is built after the service; a tool call reads it.
    setCommitCoAuthor: (enabled) => agentDefaultsSettings.update({ commitCoAuthor: enabled }),
    clearPictureBackground: (bytes) => {
      // Skia decodes the PNG or JPEG; its bitmap is premultiplied, as `clearFlatBackground` writes it.
      const picture = nativeImage.createFromBuffer(Buffer.from(bytes));
      if (picture.isEmpty()) return null;
      const size = picture.getSize();
      const pixels = picture.toBitmap();
      if (!clearFlatBackground(pixels, size.width, size.height)) return null;
      return nativeImage.createFromBitmap(pixels, size).toPNG();
    },
    fitImage: fitImageForAgent,
    videoReader: new VideoReader({
      runtimeDirectory: join(app.getPath("userData"), "runtimes", "yt-dlp"),
      target: runtimeTarget(process.platform, process.arch),
      // The voice services start after the agents; an agent turn runs only later. The sound takes
      // the route of dictation. A video never starts a model download: only a model that the user
      // set up transcribes it. ElevenLabs takes a stream, not a recording.
      transcribe: (audio) => {
        if (voiceServer.dictates()) return voiceServer.transcribe(audio, voice.getSettings().language);
        return voice.getModelStatus().pipe(
          Effect.flatMap((status) =>
            status.phase === "ready" && (isLocalVoiceModelId(status.modelId) || isGroqVoiceModelId(status.modelId))
              ? voice.transcribe(audio)
              : Effect.fail(
                  new VoiceOperationError({
                    cause: new Error("No speech recognition model for recordings is set up in Settings → Voice."),
                  }),
                ),
          ),
        );
      },
    }),
    feedbackFacts: feedbackFacts(
      hostedServer ? "Hosted server" : serverModeEnvironment || localServerChild ? "Server" : "Desktop app",
    ),
    feedback: feedbackSender(centralAuth),
    serverClaims: {
      signedIn: () => centralAuth.getState().status === "signed_in",
      create: () => hostedServers.createServerClaim().pipe(toToolOperationFailed),
    },
    marketplaceAppServer: (appId) => {
      const listed = catalogPluginServers.filter((server) => server.slug === appId);
      const [server] = listed;
      if (!server || listed.length !== 1) return null;
      const config = service.listMcpServers().find((saved) => catalogPluginSlug(saved, listed, homedir()) === appId);
      return config ? { config, setupSteps: server.setupSteps } : null;
    },
    mcpAgentAccess: (mcpServerId, agentId) => mcpAccessStore.allowsAgent(mcpServerId, agentId),
    prepareMcpTest: (config) =>
      prepareToolRuntimeForTest(config, {
        startToolRuntimes: () => {
          Effect.runFork(providerRuntimes.ensureToolRuntimes());
        },
        ensureToolRuntimesReady: () => providerRuntimes.ensureToolRuntimesReady(),
        toolRuntimes: () => providerRuntimes.mcpToolRuntimes(),
      }),
    // `desktopCapturer` captures the display Pokebots is on. With an agent display of its own, that
    // is only the Pokebots window, so agents take their screenshots with the Computer Use driver.
    screenCapture: hasSeparateAgentDisplay(process.platform)
      ? null
      : new ScreenCapturer({
          platform: process.platform,
          screenAccess: () => systemPreferences.getMediaAccessStatus("screen"),
          displays: () => screen.getAllDisplays(),
          primaryDisplayId: () => screen.getPrimaryDisplay().id,
          getSources: (options) => desktopCapturer.getSources(options),
        }),
    hostMemory,
    hostTurnLimits,
    hostedStorageGb: () => hostedStorageGb,
    agentCursorDrawn: drawsComputerUseHighlight,
    // An agent display of its own is X11, where the driver records video.
    computerUseOnWayland: agentsShareDisplay && cuaDriverDrivesWayland(process.platform),
    computerUseInputRefused: () => agentsShareDisplay && cuaDriver.waylandInputRefused(),
    requestTimeoutMs: 30_000,
    offProviders: providerUse.off(),
    providerAccounts,
    saveProviderUse: (provider, on) =>
      providerUse.set(provider, on).pipe(
        Effect.tap(() => providerRuntimes.providerUseChanged()),
        Effect.mapError((error) => new AgentLifecycleFailed({ operation: "saveProviderUse", cause: error.cause })),
      ),
    installedCliProviders: providerUse.installed(),
    saveInstalledCliChoice: (provider, installed) =>
      isManagedRuntimeProvider(provider)
        ? providerUse
            .setInstalled(provider, installed)
            .pipe(
              Effect.mapError(
                (error) => new AgentLifecycleFailed({ operation: "saveInstalledCliChoice", cause: error.cause }),
              ),
            )
        : Effect.void,
    preferredProvider: initialPreferredProvider(
      setupState.preferredProvider,
      hostedServer !== null || serverModeEnvironment !== null,
    ),
    bundledExecutables: providerRuntimes.bundledExecutables(),
    prepareAgentWorkspace: (agent) => skillWorkspaces.ensure(agent),
    hostedSites: {
      list: () => hostedSites.list().pipe(toHostedSiteOperationFailed),
      publish: (input, roots) => hostedSites.publish(input, roots).pipe(toHostedSiteOperationFailed),
      replace: (input, roots) => hostedSites.replace(input, roots).pipe(toHostedSiteOperationFailed),
      delete: (siteId) => hostedSites.delete(siteId).pipe(toHostedSiteOperationFailed),
    },
    sidebarLayout,
    // The agent tools read the agent of a file from the same scan as the Library.
    libraryFolders: libraryFoldersService.forAgents(),
    preferredModel: setupState.preferredModel,
    // Only a dev build leads with the OpenCode development model; a packaged app keeps the
    // built-in default.
    developmentDefaults: appVariant === "dev",
    homeAgentRules: homeAgentRules.preference,
    // Read at the start of each turn: a new chat or a new topic of an agent with a Second Brain
    // connection starts with what the brain knows about the message.
    // The Pokebots account first, so the agent needs no Second Brain app; then the OAuth sign-in of
    // the agent's own Second Brain row.
    brainStartContext: ({ agent, question, lookup }) => {
      if (!brainContext.get().enabled) return Effect.succeed(null);
      const connection =
        service
          .enabledMcpServers(agent.id)
          .find((row) => isBrainConnection(row) && nativeIntegrationOfId(row.id) === null) ?? null;
      const account = nativeIntegrations.available("brain")
        ? {
            token: () => nativeIntegrations.bearer("brain"),
            refresh: (rejected: string) => nativeIntegrations.refresh("brain", rejected),
          }
        : null;
      return brain.startContext(
        {
          account,
          connection,
          ...(account
            ? { report: (outcome: BrainSkipReason | "ok") => reportBrainOutcome(nativeIntegrations, outcome) }
            : {}),
        },
        { question, cwd: agent.workspacePath, midChat: lookup === "new-topic" },
      );
    },
    credentials: {
      apiKey: (provider) => providerCredentials.get(provider),
      accountKeys: {
        get: (provider, accountId) => providerCredentials.accountKey(provider, accountId),
        set: (provider, accountId, key) => providerCredentials.setAccountKey(provider, accountId, key),
      },
      // Read at each Claude spawn, so a change from Server settings applies to the next process.
      promptCacheTtl: () => promptCacheTtl.get().ttl,
      // Also read at each Claude spawn, from Settings > Providers > Claude of this computer.
      claudeUserSetup: () => claudeUserSetup.get().enabled,
      // Also read at each Claude spawn: the Artifact tools and the claude.ai connectors.
      claudeAiTools: () => claudeAiTools.get().enabled,
      // Also read at each Claude spawn: the size at which Claude Code compacts a chat.
      claudeCompactWindow: () => claudeCompactWindow.get().tokens,
      // Also read at each spawn of Claude, Codex and Gemini: the provider's variables, with their values.
      providerEnvironment: (provider) => providerEnvironmentSetting.resolve(provider),
      // `configs()`, not `list()`: this is the one path the API keys travel, and it ends at the
      // spawned provider process. The IPC handlers are given `list()`.
      // With the models that an Ollama server reports as not able to reason (#8381).
      customProviders: () => modelReasoning.configs(),
      // The same rule: `configs()`, with the environment values, goes to the agent process only.
      customAgents: () => customAgents.configs(),
      // The enabled MCP servers, read at each spawn. The service owns the store, so this reads back
      // into the object being constructed; nothing calls it before the constructor returns.
      // With the audience, so each conversation of Claude, ACP, Pi and Muse gets its own Computer Use address.
      mcpServers: (_agentId, audience) => service.enabledMcpServers(undefined, audience),
      // The floor under those servers: the `bin` of every managed tool runtime, appended after the
      // user's own `PATH`, so a machine with no Node can still start `npx some-server` and a machine
      // that has one keeps the build it installed.
      mcpToolRuntimes: () => providerRuntimes.mcpToolRuntimes(),
      // The sign-ins of the http servers. The service hands a provider a route of its OAuth proxy,
      // never the token; only a test the user pressed may open a browser.
      mcpOAuth,
      mcpOAuthProxySettings,
      // Chromium's network stack uses the computer's proxy settings, as the built-in browser does.
      // Node `fetch` ignores them, so the Gemini quota read timed out behind a system proxy (#11278).
      // The requests carry a bearer token: no browser cookie and no HTTP cache.
      systemProxyFetch: (url, init) => net.fetch(url, { ...init, credentials: "omit", cache: "no-store" }),
      ...(providerRunner ? { providerRunner } : {}),
      appVersion: app.getVersion(),
      providerStateDirectory: join(app.getPath("userData"), "provider-state"),
      ...(process.platform === "win32" ? { providerTempDirectory } : {}),
      serverEnvironment,
      // The GitHub entries are paths only: `gh` and `git` read the token from the files the connection
      // keeps current. On a server with an agent display, `DISPLAY` names it, so a program an agent
      // starts opens where the driver sees it.
      agentEnvironment: (inherited) => ({
        ...agentDisplayEnvironment(process.platform),
        ...githubConnector.agentEnvironment(inherited),
      }),
    },
    // Appended to the stored servers at each spawn, so the same tools reach Codex, Claude and the
    // ACP providers. Null until the daemon runs, which is what keeps a machine with no driver from
    // handing every provider a command it cannot start.
    // One address for each conversation, so the coordinator knows who sends each action.
    computerUseMcpServer: (audience) =>
      cuaDriver.mcpServerForProviders(audience ? computerUseActor(audience.agentId, audience.threadId) : null),
    // Turns of every thread, the tasks and channels included, whose events never reach `event`. The
    // poll rests while no turn runs, so each turn wakes it, and a turn that held an app lets it go,
    // so another conversation can work there at once. Both functions are defined below; no turn
    // starts before they are.
    observeTurn: (event) => {
      if (event.type === "turn-started") startComputerUseHighlight();
      else computerUseCoordinator.turnEnded(event.agentId, event.threadId);
    },
    // Members' own computers, one entry for each agent that only that member can use.
    remoteComputerMcpServers: () => remoteComputers.mcpServers(),
    nativeIntegrations,
    githubConnector: {
      mcpServer: () => githubConnector.mcpServer(),
      mcpAuthorization: () => githubConnector.mcpAuthorization().pipe(toMcpGatewayFailed),
    },
    passwordVault: passwordVaultRouter([
      { prefix: "", name: PASSWORD_MANAGER_BRANDS.onepassword, vault: onePasswordConnector },
      { prefix: "bitwarden:", name: PASSWORD_MANAGER_BRANDS.bitwarden, vault: bitwardenConnector },
      ...passwordManagers.routes(),
      { prefix: "openbot:", name: "the Pokebots Vault", vault: vault.logins },
    ]),
    vaultItems: vault.items,
    linkWallet: linkAccount,
    agentDevices: shiply.agentHost,
    deviceToolsShown: shiply.toolsShown,
    agentComputerKey: () => agentComputer.key(),
    agentComputerConnected: () => agentComputer.key() !== null || nativeIntegrations.available("computer"),
    agentComputerCredential: (memberId) => memberComputerCredential(memberId),
    // The person signed in here, or the server owner. `host` is built later; a tool reads it when it runs.
    agentComputerOwnerId: () =>
      centralAuth.getState().status === "signed_in"
        ? (host.conversationSender()?.id ?? null)
        : (integrationOwner()?.memberId ?? null),
    agentApiKeys,
    localSkillTools: () => localSkillTools(skills),
    browserProfiles: () => agentBrowserProfiles,
    crm: () => crmHandle,
    // `host` is built later, after the agent service; a CRM tool reads it when it runs.
    crmAgentVisibleToMembers: (agentId) => host.agentVisibleToMembers(agentId),
    personCanAdminister: (personId) => host.personCanAdminister(personId),
    // The local read: `listInstalled` asks the marketplace for each skill's latest version.
    reviewSkills: (agentId) => skills.listInstalledForChatTags(agentId),
    routineFlowTools: () => routineFlowRuntime,
    workflowTools: () => workflowRuntime,
    // `events` is built later, after the account service and the relay.
    webhookRoutines: () => agentWebhookRoutineWriter(events),
    approvalAutomation,
    busyMessageMode: () => busyMessageMode.get().mode,
    takeoverDoneText: () => language.translate("prompt.browser.done"),
    ...(devPersonWaitMs === null ? {} : { personWaitMs: devPersonWaitMs }),
    agentMemoryLimit: () => agentMemoryLimit.get().limit,
    memoryReviewInterval: () => memoryReview.get().interval,
    skillLearning: () => skillLearning.get().mode,
    userBrowsing: {
      // Also when the delete at the switch-off failed: a review reads no step while the setting is off.
      pending: (agentId) => (browsingMemory.get().enabled ? userBrowsing.pending(agentId) : Effect.succeed([])),
      reviewed: (agentId, through) => userBrowsing.reviewed(agentId, through),
      forgetAgent: (agentId) => userBrowsing.forgetAgent(agentId),
    },
    skillLearner: () => localSkillLearner(skills),
    responseStyle: () => serverPersonality.responseStyle(),
    timezone: () => serverTimezone.effective(),
    // `workflowTriggers` is built later, after the workflows.
    extraRoutineSources: () => (workflowTriggers ? [workflowTriggers] : []),
    // `host` is built later, after the agent service; a channel tool reads it when it runs.
    channelPersonAgentLevel: (personId, agentId) => host.channelPersonAgentLevel(personId, agentId),
    channelRemotePerson: (personId) => host.channelPersonIsRemote(personId),
    // The delete also clears the agent from workflow nodes, so the editors of those workflows load
    // the new graph. `workflowStore` is built later, after the agent service.
    deleteWithRevokedApproval: (agentId, remove) =>
      Effect.suspend(() => {
        const workflowIds = workflowStore.workflowsOfAgent(agentId);
        return approvalAutomation.deleteAgent(agentId, remove).pipe(
          toAgentRemovalFailed,
          Effect.tap(() =>
            Effect.sync(() => {
              for (const workflowId of workflowIds) service.notifyWorkflowsChanged(workflowId);
            }),
          ),
        );
      }),
    tables,
  });
  teardown.push(TEARDOWN_ORDER.service, "the agent service", () => runCauseEffect(service.stop()));
  let shiplyToolsWereShown = shiply.toolsShown();
  shiply.service.onChanged(() => {
    if (shiply.toolsShown() === shiplyToolsWereShown) return;
    shiplyToolsWereShown = !shiplyToolsWereShown;
    // Tools that appear take nothing away. Tools that go mean an unlinked account or device.
    const reason = shiplyToolsWereShown ? "changed" : "revoked";
    void runCauseEffect(service.refreshAllAgentRuntimes(reason).pipe(Effect.ignore));
  });
  shiply.onApproved((member, origin, session) => service.deviceSessionApproved(member, origin, session));
  /*
   * The host archives the idle side threads of its agents by itself, also for the members of a joined
   * server. A development build can shorten the idle time and the interval, so a check does not wait for days.
   */
  const devThreadIdleMs = appVariant === "dev" ? developmentDurationMs(process.env.OPENBOT_DEV_THREAD_IDLE_MS) : null;
  const devThreadSweepMs = appVariant === "dev" ? developmentDurationMs(process.env.OPENBOT_DEV_THREAD_SWEEP_MS) : null;
  const threadAutoArchiveScheduler = new ThreadAutoArchiveScheduler({
    preference: () => threadAutoArchive.get(),
    sweep: (policy) => service.autoArchiveThreads(policy),
    pullRequests: new GitHubPullRequestStates({
      connectionToken: () => githubConnector.accessToken().pipe(Effect.orElseSucceed(() => null)),
    }),
    ...(devThreadIdleMs === null ? {} : { idleMs: devThreadIdleMs }),
    ...(devThreadSweepMs === null ? {} : { intervalMs: devThreadSweepMs }),
  });
  threadAutoArchiveScheduler.start();
  // Rooms listening: new room messages start a turn for each agent that listens. Started after the
  // agents load (below), so a restart picks the saved agents up again.
  roomsListener = new RoomsListener({
    // The Pokebots account first, then the host's Rooms sign-in.
    accessToken: () =>
      nativeIntegrations
        .bearer("rooms")
        .pipe(Effect.flatMap((token) => (token ? Effect.succeed(token) : mcpOAuth.accessToken(ROOMS_MCP_URL)))),
    refreshAccessToken: (rejected) =>
      nativeIntegrations
        .refresh("rooms", rejected)
        .pipe(
          Effect.flatMap((token) =>
            token && token !== rejected ? Effect.succeed(token) : mcpOAuth.refreshAccessToken(ROOMS_MCP_URL, rejected),
          ),
        ),
    report: (outcome) => {
      if (nativeIntegrations.available("rooms")) nativeIntegrations.report("rooms", outcome);
    },
    listeningAgents: () => roomsListening.listeningAgents(),
    ignoredRooms: () => service.channels.store.sharedRoomIds(),
    deliver: (agentId, text, key) =>
      service.sendMessage({ agentId, text, clientMessageId: key }, ROOMS_SENDER).pipe(Effect.asVoid),
    stopListening: (agentId) => roomsListening.set({ agentId, listening: false }),
  });
  const listener = roomsListener;
  teardown.push(TEARDOWN_ORDER.roomsListener, "Rooms listening", () => Effect.runPromise(listener.stop()));
  // Bridged channels: a channel linked to a room on Rooms shares its messages with other servers.
  // Development only: `OPENBOT_DEV_ROOMS_URL` points bridged channels at a local fixture of the Rooms
  // REST API (`scripts/rooms-api-fixture.ts`), signed in with `OPENBOT_DEV_ROOMS_TOKEN`, and
  // `OPENBOT_DEV_SERVER_NAME` names this server in the room. A release build ignores all three.
  const devRoomsUrl = appVariant === "dev" ? process.env.OPENBOT_DEV_ROOMS_URL : undefined;
  const devRoomsToken = process.env.OPENBOT_DEV_ROOMS_TOKEN ?? null;
  const bridgeRooms = devRoomsUrl
    ? new RoomsService(
        {
          accessToken: () => Effect.succeed(devRoomsToken),
          refreshAccessToken: () => Effect.succeed(null),
        },
        devRoomsUrl,
      )
    : rooms;
  const devServerName = appVariant === "dev" ? process.env.OPENBOT_DEV_SERVER_NAME : undefined;
  const bridgeCredential = devRoomsUrl ? null : createCachedIntegrationCredential(centralAuth, "rooms");
  if (bridgeCredential) centralAuth.on("changed", () => bridgeCredential.clear());
  const channelBridge = new ChannelBridgeService({
    rooms: {
      // An existing Rooms sign-in stays the bridge identity. The integration
      // token is only for a host that has never signed in to Rooms.
      call: (input) => callBridgedRooms(bridgeRooms, bridgeCredential ? () => bridgeCredential.current() : null, input),
    },
    channels: service.channels,
    serverName: () => devServerName ?? host.getStatus().serverName ?? hostname(),
    agentName: (agentId) => service.listAgents().find((agent) => agent.id === agentId)?.name ?? null,
    personName: (personId, storedName) => host.channelPersonName(personId, storedName),
  });
  teardown.push(TEARDOWN_ORDER.channelBridge, "bridged channels", () => Effect.runPromise(channelBridge.stop()));
  // Shared rooms: the owner's channels that people on other servers talk in, on the same bridge.
  const sharedRooms = new SharedRoomsService({
    bridge: channelBridge,
    rooms: {
      call: (input) => callBridgedRooms(bridgeRooms, bridgeCredential ? () => bridgeCredential.current() : null, input),
      file: (input) => fileBridgedRooms(bridgeRooms, bridgeCredential ? () => bridgeCredential.current() : null, input),
    },
    channels: service.channels,
    mailbox,
    agents: () => service.listAgents(),
    privateRoots: () => [app.getPath("userData"), store.sharedRoot],
    notify: () => service.sharedRoomsChanged(),
  });
  teardown.push(TEARDOWN_ORDER.channelBridge, "shared rooms", () => Effect.runPromise(sharedRooms.stop()));
  teardown.push(TEARDOWN_ORDER.threadAutoArchive, "the automatic thread archive", () =>
    Effect.runPromise(threadAutoArchiveScheduler.close()),
  );
  // The next turn of each agent uses the instructions of the new personality.
  serverPersonality.onChange(() => service.responseStyleChanged());
  hostTurnLimits.onChange(() => service.turnLimitsChanged());
  // The skill revision line is in the instructions only when skill learning is Automatic.
  let skillRevision = skillLearning.get().mode === "automatic";
  skillLearning.onChange(({ mode }) => {
    if ((mode === "automatic") === skillRevision) return;
    skillRevision = mode === "automatic";
    service.skillRevisionChanged();
  });
  const agentMemoryLimitSetting = reloadingAgentMemoryLimit(agentMemoryLimit, service);
  promptCacheTtl.onChange(() => service.notifyProviderSettingsChanged());
  const claudeUserSetupSetting = claudeUserSetupControl(claudeUserSetup, () => service.notifyProviderSettingsChanged());
  const claudeAiToolsSetting = claudeAiToolsControl(claudeAiTools, () => service.notifyProviderSettingsChanged());
  const claudeCompactWindowSetting = claudeCompactWindowControl(claudeCompactWindow, () =>
    service.notifyProviderSettingsChanged(),
  );
  // The models that the model picker shows. Agents, tools and automations keep `service.listModels()`.
  const modelVisibility = new ModelVisibility({
    path: join(app.getPath("userData"), MODEL_VISIBILITY_PREFERENCE_FILE),
    catalog: modelReleaseCatalog,
    listModels: () => service.listModels(),
    listAgents: () => service.listAgents(),
    customEndpoints: () => customProviders.list(),
    modelsChanged: () => service.notifyProviderSettingsChanged(),
  });
  await runCauseEffect(modelVisibility.load());
  /** The answer an agent gave in one turn, for routine flows, routine results and local scripts. */
  const turnAnswer = (agentId: string, turnId: string): string | null =>
    latestTurnAnswer(store.database.readTurnAssistantMessages(agentId, turnId), turnId)?.text ?? null;
  // Listens only while an agent allows local scripts; see `AutomationServer`.
  const automation = new AutomationServer({
    root: store.automationRoot,
    wakeCommands: app.isPackaged ? join(process.resourcesPath, "cli") : resolve("resources/cli"),
    listAgents: () => service.listAgents(),
    agentDefaults: () => agentDefaults.get(),
    listModels: () => service.listModels(),
    listRoutines: (agentId) => service.listRoutines(agentId),
    runRoutine: (input) => service.runRoutineFromAutomation(input),
    sendMessage: (input) => service.sendMessage(input),
    getLocalAttention: (agentId) => service.getLocalAttention(agentId),
    respondToLocalAttention: (agentId, input) => service.respondToLocalAttention(agentId, input),
    delivery: (deliveryId) => mailbox.getDelivery(deliveryId)?.delivery ?? null,
    turnAnswer,
    updateAgent: (input) => service.updateAgent(input),
    clearAgentContext: (agentId) => service.clearAgentContext(agentId),
  });
  service.on("event", (event) => {
    if (event.type === "agents-changed") Effect.runFork(automation.requestSync());
  });
  teardown.push(TEARDOWN_ORDER.automation, "the automation server", () => Effect.runPromise(automation.stop()));
  /**
   * Stops a handoff that a routine flow or a workflow sent: the turn that answers it, else its place
   * in the queue. A handoff that has ended has nothing to stop.
   */
  const stopHandoff = (agentId: string, deliveryId: string) => {
    const found = mailbox.getDelivery(deliveryId)?.delivery;
    if (
      !found ||
      found.status === "completed" ||
      found.status === "failed" ||
      found.status === "interrupted" ||
      found.status === "cancelled"
    )
      return Effect.void;
    return found.status !== "queued" && found.turnId
      ? service.interrupt(agentId, found.turnId)
      : service.cancelQueuedMessage(agentId, deliveryId);
  };
  // An agent routine's answer handed on from agent to agent; see `routine-flows.ts`.
  const routineFlowRuntime = await Effect.runPromise(
    createRoutineFlows({
      store: new RoutineFlowStore({ database: store.database }),
      routines: routineFlowRoutines(new AgentRoutineStore(store.database)),
      delivery: (deliveryId) => {
        const found = mailbox.getDelivery(deliveryId)?.delivery;
        return found ? { status: found.status, turnId: found.turnId, error: found.error } : null;
      },
      turnAnswer,
      agentName: (agentId) => store.list().find((agent) => agent.id === agentId)?.name ?? agentId,
      sendHandoff: (input) => service.enqueueRoutineHandoff(input),
      stopRoutineRun: (input) => service.stopRoutineRun(input),
      stopDelivery: stopHandoff,
      // An agent event, so this window, joined clients and the web app hear it the same way.
      changed: (agentIds) => {
        for (const agentId of agentIds) service.notifyRoutineFlowsChanged(agentId);
      },
    }),
  );
  teardown.push(TEARDOWN_ORDER.routineFlows, "the routine flows", () => Effect.runPromise(routineFlowRuntime.close()));
  // Graphs of steps drawn on a canvas; see `workflows.ts`.
  const workflowStore = new WorkflowStore({
    database: store.database,
    nextDueAt: workflowScheduleDueAt(() => serverTimezone.effective()),
  });
  // The workflow calls to GitHub. The editor reads the labels and people of a repository through it.
  const githubRest = createGitHubRest({
    fetch: (url, init) => fetch(url, init),
    tokens: (repository) => githubConnector.repositoryTokens(repository),
    // The files of a Discord mention, which a new issue or a comment keeps in the repository.
    download: (url, maxBytes) => downloadDiscordAttachment(url, maxBytes),
  });
  const workflowGitHub = workflowGitHubDirectory(() => githubConnector.workflowCatalog(), githubRest);
  const workflowRuntime = await Effect.runPromise(
    createWorkflows({
      store: workflowStore,
      runs: new WorkflowRunStore({ database: store.database }),
      github: new WorkflowGitHubStore({ database: store.database }),
      githubApp: () => githubAppConfig()?.slug ?? null,
      // The relay is made with the ingress socket, below; a graph changes only after start.
      watchGitHub: (repositories) => githubRelay.setRepositories(repositories),
      githubApi: githubRest,
      delivery: (deliveryId) => {
        const found = mailbox.getDelivery(deliveryId)?.delivery;
        return found ? { status: found.status, turnId: found.turnId, error: found.error } : null;
      },
      turnAnswer,
      // A workflow step is a routine handoff whose routine is the workflow.
      sendHandoff: (input) => service.enqueueRoutineHandoff(input),
      filePath: (attachmentId) =>
        mailbox.resolveAttachment(attachmentId).pipe(Effect.map((file) => file?.path ?? null)),
      stopDelivery: stopHandoff,
      generateText: (request) =>
        service.generateWorkflowText(request).pipe(
          Effect.mapError((failure) => ({
            message: failure.cause instanceof Error ? failure.cause.message : sourceText("error.workflow.modelFailed"),
          })),
        ),
      generateMedia: (request) =>
        service.generateWorkflowMedia(request).pipe(
          Effect.mapError((failure) => ({
            message: failure.cause instanceof Error ? failure.cause.message : sourceText("error.workflow.mediaFailed"),
          })),
        ),
      // The new PNG replaces the picture that the model made, so Storage keeps one file for the step.
      sizePicture: (attachmentId, size) =>
        Effect.gen(function* () {
          const file = yield* mailbox.resolveAttachment(attachmentId);
          if (!file) return yield* Effect.fail(new Error("The generated picture is gone."));
          const source = yield* Effect.tryPromise(() => readFile(file.path));
          // A throw from the image decoder fails the crop, so the step keeps the model's picture.
          const bytes = yield* Effect.try(() => sizeWorkflowPicture(source, size));
          if (!bytes) return yield* Effect.fail(new Error("The generated picture could not be decoded."));
          const stored = yield* mailbox.storeGeneratedAttachment({
            bytes,
            name: "generated-image.png",
            mimeType: "image/png",
          });
          yield* mailbox.deleteStoredFile(attachmentId).pipe(Effect.ignore);
          return stored.id;
        }).pipe(
          Effect.mapError((failure) => ({
            message: failure instanceof Error ? failure.message : String(failure),
          })),
        ),
      mediaProviders: () => service.workflowMediaProviders(),
      mediaCredits: (only) => service.workflowMediaCredits(only),
      mediaCatalog: (only) => service.workflowMediaCatalog(only),
      mediaPrice: (request) => service.workflowMediaPrice(request),
      // A kept picture is new in the Library, so the next scan must not answer from before it. A failure
      // after the file is stored also clears the scan.
      keepPicture: (draftId, types) =>
        mailbox.keepDraft(draftId, types).pipe(
          Effect.map((kept) => (typeof kept === "string" ? kept : kept.id)),
          Effect.ensuring(Effect.sync(() => storageUsage.invalidate())),
        ),
      notify: forwardWorkflowNotice,
      connectionOn: (connectionId) => service.messaging.store.connection(connectionId)?.enabled === true,
      post: (connectionId, placeId, markdown) => service.messaging.deliver(connectionId, placeId, markdown),
      channelPost: (input) => service.channels.postNote(input),
      discordSend: (connectionId, send) => service.messaging.discordSend(connectionId, send),
      telegramSend: (connectionId, send) => service.messaging.telegramSend(connectionId, send),
      slackSend: (connectionId, send) => service.messaging.slackSend(connectionId, send),
      // An agent event, so this window, joined clients and the web app hear it the same way.
      changed: (workflowId, agentId) => service.notifyWorkflowsChanged(workflowId, agentId),
      rearm: () => service.armRoutines(),
      timezone: () => serverTimezone.effective(),
      runEnded: (end) => service.notifyWorkflowRunEnded(end),
    }),
  );
  workflowTriggers = new WorkflowTriggers({
    store: workflowStore,
    timezone: () => serverTimezone.effective(),
    start: (start) => workflowRuntime.startScheduled(start),
    changed: (workflowId) => service.notifyWorkflowsChanged(workflowId),
  });
  service.armRoutines();
  // An agent event too, so joined admins and the web app read the Vault again. It carries no item.
  vault.onChanged(() => service.notifyVaultChanged());
  // A changed or deleted Vault API key reaches the file that an agent reads at once.
  vault.onChanged(() => void Effect.runPromise(agentApiKeys.syncVault().pipe(Effect.ignore)));
  // A Discord mention goes to the workflows' Discord triggers before an agent. When the workflows fail to
  // read, the agent answers it, as it did before the trigger.
  service.messaging.setMentionHandler((mention) =>
    workflowRuntime.receiveDiscord(mention).pipe(
      Effect.catch((failure) =>
        Effect.sync(() => {
          logger.warn("A Discord mention could not reach the workflows.", { cause: String(failure.cause) });
          return "none" as const;
        }),
      ),
    ),
  );
  // A new conversation in a Telegram group goes to the workflows' Telegram triggers in the same way.
  service.messaging.setTelegramMentionHandler((mention) =>
    workflowRuntime.receiveTelegram(mention).pipe(
      Effect.catch((failure) =>
        Effect.sync(() => {
          logger.warn("A Telegram message could not reach the workflows.", { cause: String(failure.cause) });
          return "none" as const;
        }),
      ),
    ),
  );
  // A Slack mention in a channel goes to the workflows' Slack triggers in the same way.
  service.messaging.setSlackMentionHandler((mention) =>
    workflowRuntime.receiveSlack(mention).pipe(
      Effect.catch((failure) =>
        Effect.sync(() => {
          logger.warn("A Slack mention could not reach the workflows.", { cause: String(failure.cause) });
          return "none" as const;
        }),
      ),
    ),
  );
  teardown.push(TEARDOWN_ORDER.workflows, "the workflows", () => {
    service.messaging.setMentionHandler(null);
    service.messaging.setTelegramMentionHandler(null);
    service.messaging.setSlackMentionHandler(null);
    return Effect.runPromise(workflowRuntime.close());
  });
  // The leads, customers, plans and payments of this server; see `crm.ts`. The Stripe key is
  // encrypted with the system cipher, in a file of its own.
  const stripeCrmKey = new VoiceApiKeyStore({
    path: join(app.getPath("userData"), "crm-stripe-key.json"),
    cipher: secretCipher,
  });
  await runCauseEffect(stripeCrmKey.load());
  const crm = await Effect.runPromise(
    createCrm({
      database: store.database,
      changed: () => service.notifyCrmChanged(),
      settings: crmSettingsStore(crmPreference),
      sources: {
        keys: {
          get: () => stripeCrmKey.get(),
          set: (_kind, key) =>
            stripeCrmKey.set(key).pipe(
              Effect.mapError(
                (failure) =>
                  new CrmError({
                    code: "refused",
                    message:
                      failure.cause instanceof Error &&
                      failure.cause.message === sourceText("error.app.secretStorageUnavailable")
                        ? failure.cause.message
                        : sourceText("error.crm.sourceKeySaveFailed"),
                  }),
              ),
            ),
        },
        adapters: [
          stripeSource({
            // Chromium's network stack uses the computer's proxy settings.
            fetch: (input, init) => net.fetch(input.href, init),
            // The E2E test points the sync at a local Stripe stand-in.
            ...(app.isPackaged || !process.env.OPENBOT_DEV_STRIPE_API_BASE
              ? {}
              : { apiBase: process.env.OPENBOT_DEV_STRIPE_API_BASE }),
          }),
        ],
      },
    }),
  );
  crmHandle = crm;
  teardown.push(TEARDOWN_ORDER.crm, "the CRM", () => {
    crmHandle = null;
    return Effect.runPromise(crm.close());
  });
  // An agent routine's answer sent on to a messaging place; see `routine-results.ts`.
  const routineResultRuntime = await Effect.runPromise(
    createRoutineResults({
      store: new RoutineResultStore(store.database),
      runTurns: (deliveryId) => mailbox.routineRunTurns(deliveryId),
      turnAnswer,
      connection: (connectionId) => {
        const record = service.messaging.store.connection(connectionId);
        return record?.enabled ? { platform: record.platform, name: record.workspaceName } : null;
      },
      options: () => service.messaging.destinationOptions(),
      post: (connectionId, placeId, markdown) => service.messaging.deliver(connectionId, placeId, markdown),
      changed: (agentIds) => {
        for (const agentId of agentIds) service.notifyRoutineResultsChanged(agentId);
      },
    }),
  );
  // Most events are streamed text that no sweep waits for, so a fiber starts only for an event that a
  // sweep uses.
  service.on("event", (event) => {
    if (routineFlowNoticeEvent(event)) Effect.runFork(routineFlowRuntime.notice(event));
    if (routineResultNoticeEvent(event)) Effect.runFork(routineResultRuntime.notice(event));
    if (workflowNoticeEvent(event)) Effect.runFork(workflowRuntime.notice(event));
  });
  teardown.push(TEARDOWN_ORDER.routineResults, "the routine results", () =>
    Effect.runPromise(routineResultRuntime.close()),
  );
  // Listens only after the user turns the feed on in Server Settings > Routines.
  const routineFeed = new RoutineFeedServer({
    path: join(app.getPath("userData"), ROUTINE_FEED_FILE),
    cipher: secretCipher,
    document: localRoutineFeedDocument(service, language.translate),
  });
  await Effect.runPromise(routineFeed.start());
  teardown.push(TEARDOWN_ORDER.routineFeed, "the routine feed", () => Effect.runPromise(routineFeed.stop()));
  // The host id is read when the Signal socket opens, and the team store is built further down, so
  // it starts as "no name yet".
  let ingressHostId: () => string | null = () => null;
  performance.mark("openbot:services.routines");
  // The repositories that the saved GitHub triggers watch. It holds the GitHub route of the ingress
  // socket, which is made next.
  const githubRelay = new GitHubRelay({
    account: centralAuth,
    githubToken: () => githubConnector.accessToken(),
    ingress: () => signalIngress,
  });
  // A server on this computer has no account session: the desktop app makes the Marketplace reads that
  // adding an agent needs, and the start of a Slack or Discord connect.
  const localServerMarketplace = new LocalServerMarketplace(
    (line) => process.stdout.write(line),
    (path) => centralAuth.resolveApiUrl(path),
  );
  const { messaging, signalIngress } = await createMessagingServices({
    teardown,
    secretCipher,
    centralAuth,
    accountSession: localServerChild ? localServerMarketplace : centralAuth,
    service,
    sidebarLayout,
    readHostId: () => ingressHostId(),
    issueGitHubRoute: (hostId) => githubRelay.issueRoute(hostId),
    openLink,
  });
  // A connect, a disconnect or an expiry changes the tools and the `gh` sign-in of every agent.
  const githubToolsReason = trackToolAdditions(() => (githubConnector.mcpServer() ? ["github"] : []));
  githubConnector.onAgentAccessChanged(() => {
    void runCauseEffect(service.notifyGitHubConnectorChanged(githubToolsReason())).catch((error) =>
      logger.warn("Provider tools did not refresh.", toLogValue(error)),
    );
  });
  // The capability and the tool list both follow the daemon, and nothing else can tell them: no
  // provider probe reaches the driver, because the driver is this process's child.
  // The held state first: the providers start at `unavailable`, and a listener hears only what
  // changes, so a computer that has the driver and neither grant would keep reporting a driver it
  // has until a grant moved.
  service.setComputerUseCapability(computerUseCapability(cuaDriver.lastState));
  cuaDriver.onStateChanged((state) => service.setComputerUseCapability(computerUseCapability(state)));
  // Only when a live session would hold the wrong tool set: this deactivates every agent's stored
  // provider session, so the driver stays quiet for a grant, for the warm-up below, and from the
  // moment Pokebots quits, where the sessions are being left for the next run.
  const computerUseReason = trackToolAdditions(() => (cuaDriver.mcpServerForProviders() ? ["computer-use"] : []));
  cuaDriver.onMcpServerChanged(() => {
    void runCauseEffect(service.notifyComputerUseChanged(computerUseReason())).catch((error) =>
      logger.warn("Provider tools did not refresh.", toLogValue(error)),
    );
  });
  // Sessions placed on a member's computer reach it through this host.
  service.setSessionRunners(sessionRunners);
  // A member's computer came, went or was renamed, so the agents of that member hold the wrong tools.
  const remoteComputersReason = trackToolAdditions(() => remoteComputers.mcpServers().map((config) => config.id));
  remoteComputers.onChanged(() => {
    void runCauseEffect(service.notifyComputerUseChanged(remoteComputersReason())).catch((error) =>
      logger.warn("Provider tools did not refresh.", toLogValue(error)),
    );
  });
  // The rim follows the daemon: it can show nothing while the agents hold no tools, and polling a
  // socket nothing answers would only log failures.
  /** The rim shows only where the agents share the user's display and the daemon gives them tools. */
  const startComputerUseHighlight = () => {
    if (drawsComputerUseHighlight && cuaDriver.mcpServerForProviders()) computerUseHighlight.start();
  };
  cuaDriver.onMcpServerChanged(() => {
    if (cuaDriver.mcpServerForProviders()) {
      startComputerUseHighlight();
    } else {
      computerUseHighlight.stop();
      // The daemon this connection was opened to is gone, so the socket behind it is too.
      void Effect.runPromise(computerUseReads.close());
    }
  });
  // A user who granted the permissions expects the tools after a restart without opening the panel,
  // and a remote request or a scheduled task opens no window at all. This starts the daemon once and
  // keeps it only when the grants are there; it raises no prompt, so a user who granted nothing sees
  // nothing. It also tells no listener, because the sessions read back from the database were
  // written by a run that had this same entry.
  //
  // The warm-up tells no listener on purpose, so the rim has to read the result itself: a user who
  // granted the permissions has a running daemon from here on, and nothing else would start it.
  // The fiber ends with an exit rather than a failure, because agent initialization waits for it
  // whether it worked or not.
  // Per-agent screens start their own driver on first use. The shared daemon would attach to
  // Pokebots's display, and every agent would be handed that one socket.
  const computerUseWarmUp = Effect.runFork(
    Effect.gen(function* () {
      if (perAgentScreensEnabled()) {
        service.setComputerUseCapability("ready");
        return;
      }
      yield* cuaDriver.warmUp().pipe(Effect.tap(() => Effect.sync(startComputerUseHighlight)));
    }).pipe(Effect.exit),
  );
  const screenBin = process.env.OPENBOT_AGENT_SCREEN_BIN;
  if (perAgentScreensEnabled() && screenBin) {
    const screenReap = setInterval(() => {
      execFile(screenBin, ["reap"], { timeout: 10_000 }, () => undefined);
    }, 30_000);
    teardown.push(TEARDOWN_ORDER.agentScreens, "agent screens", () => {
      clearInterval(screenReap);
    });
  }
  /*
   * Where the decision put the download: onboarding, which is the screen this start is about to
   * show. A user who finished onboarding before Pokebots downloaded a runtime at all is asked for
   * one here too, but only when this machine already has an MCP server to start.
   *
   * Nothing waits for it and nothing reports it. MCP is optional, so a failed download must not
   * reach onboarding; a server that cannot start is reported at hand-off like any other.
   */
  if (!setupState.completed || service.enabledMcpServers().length > 0)
    Effect.runFork(providerRuntimes.ensureToolRuntimes());
  // After `new AgentService`, which owns the channels: the layout files channels beside agents, and
  // reconciling against the agents alone would read every channel as gone and drop where it sits.
  performance.mark("openbot:services.messaging");
  await runCauseEffect(sidebarLayout.reconcileAgents(service.sidebarChatIds()));
  // Each saved folder change, from any source, reaches the Library of this window and of joined clients.
  libraryFolders.onChanged(() => service.notifyLibraryFoldersChanged());
  await runCauseEffect(libraryFolders.reconcileAgents(new Set(service.listAgents().map((agent) => agent.id))));
  await runCauseEffect(
    libraryFolders.reconcileFiles(new Set(mailbox.listStoredFiles().map((stored) => stored.attachment.id))),
  );

  /*
   * The runtime manager decides which provider has an update waiting, by comparing against the
   * latest upstream release. It knows the copies it downloaded itself; a CLI the user installed is
   * only ever reported in the agent status, so it is passed on from here. Its update offer installs
   * a managed copy and leaves the system installation untouched.
   *
   * A hosted server's image installs its own Claude and Codex CLIs, and updates them at boot. That
   * update can fail with no error, and the user cannot install a CLI on the server. When the CLI is
   * too old, the server downloads the managed copy itself, once per start: the provider showed as too
   * old, which the user read as uninstalled (#4995). A too-old row has no `cliSource`, as the
   * resolution failed; the download does nothing when the copy in the store is already the newest.
   * A failed download shows its error, and the user can retry it.
   *
   * A server (hosted, or self-hosted with `OPENBOT_SERVER=1`, the Docker image included) also
   * downloads the managed copy of the main provider CLIs that it does not have, so a new server
   * shows them ready for sign-in and not "Not downloaded". Only a provider that is on and that has
   * no CLI at all (`not-installed`), once per start: a CLI the user installed resolves and is kept.
   * The download waits for a disk restore, and a failed download shows its error for a retry.
   * Antigravity is installed only for new servers, including local server children.
   * A desktop downloads nothing here.
   */
  const finishAntigravityPreinstall = () => {
    if (!antigravityPreinstallPending) return;
    antigravityPreinstallPending = false;
    void rm(antigravityPreinstallMarker, { force: true }).catch((error: unknown) =>
      logger.warn("Could not clear the pending Antigravity installation.", toLogValue(error)),
    );
  };
  const startedServerDefaultClis = new Set<ManagedProviderId>();
  const replacedOutdatedSystemClis = new Set<ManagedProviderId>();
  const trackSystemCliVersions = (status: AgentStatus): void => {
    let copyInUse = false;
    for (const provider of status.providers ?? []) {
      if (!isManagedRuntimeProvider(provider.id)) continue;
      const version = provider.cliSource === "system" ? (provider.version ?? null) : null;
      if (providerRuntimes.setSystemVersion(provider.id, version, provider.cliIncomplete === true)) copyInUse = true;
      if (
        hostedServer !== null &&
        provider.state === "outdated" &&
        !replacedOutdatedSystemClis.has(provider.id) &&
        !providerUse.off().includes(provider.id)
      ) {
        replacedOutdatedSystemClis.add(provider.id);
        Effect.runFork(providerRuntimes.download(provider.id).pipe(Effect.ignore));
      }
      const runtimePhase = providerRuntimes.getStatus().providers[provider.id]?.phase;
      const isAntigravity = provider.id === "antigravity";
      if (isAntigravity && antigravityPreinstallPending && (provider.cliSource || runtimePhase === "ready")) {
        finishAntigravityPreinstall();
      }
      if (
        (isAntigravity ? antigravityPreinstallPending : downloadsServerDefaultClis) &&
        !startedServerDefaultClis.has(provider.id) &&
        !providerUse.off().includes(provider.id) &&
        needsServerDefaultCliDownload(provider, runtimePhase, antigravityPreinstallPending)
      ) {
        startedServerDefaultClis.add(provider.id);
        const id = provider.id;
        // Recheck because a disk restore can delay the start while the user changes provider settings.
        const install = isAntigravity
          ? providerRuntimes.downloadAndWait(id).pipe(Effect.tap(() => Effect.sync(finishAntigravityPreinstall)))
          : providerRuntimes.download(id).pipe(Effect.asVoid);
        const download = Effect.suspend(() =>
          providerUse.off().includes(id) || (isAntigravity && !antigravityPreinstallPending) ? Effect.void : install,
        ).pipe(
          Effect.catch((error) =>
            Effect.sync(() => logger.warn(`The ${id} CLI did not download on this server.`, toLogValue(error.cause))),
          ),
        );
        Effect.runFork(diskRestoring() ? diskRestoreEnded.pipe(Effect.andThen(download)) : download);
      }
    }
    if (copyInUse) Effect.runFork(providerRuntimes.providerUseChanged());
    // Hermes has a Download only while the agent status finds no Hermes.
    hermesInstaller.setProvider(status.providers?.find((provider) => provider.id === "hermes"));
  };
  trackSystemCliVersions(service.getStatus());
  service.on("event", (event) => {
    if (event.type === "status") trackSystemCliVersions(event.status);
  });
  providerRuntimes.on("status", forwardProviderRuntimeStatus);
  // After the status forward, so the offer a check finds reaches the renderer.
  const appBuild = providerCliAppBuild(app.getVersion(), [buildIdentity().commit, process.env.OPENBOT_IMAGE_REVISION]);
  const appUpgraded = providerCliAppUpgraded(providerCliAppVersion.get(), appBuild, Date.now());
  // A hosted server checks after its disk restore: the check reads and removes CLI versions, and the
  // start of the server waits for its own files first.
  if (diskRestoring()) {
    updateCheckWait = Effect.runFork(
      diskRestoreEnded.pipe(
        Effect.andThen(Effect.sync(() => providerRuntimes.startUpdateChecks({ updateInstalled: appUpgraded }))),
      ),
    );
  } else {
    providerRuntimes.startUpdateChecks({ updateInstalled: appUpgraded });
  }
  if (appUpgraded)
    void runCauseEffect(providerCliAppVersion.set({ appVersion: appBuild, upgradedAt: Date.now() })).catch((error) =>
      logger.warn("The provider CLI app version did not save.", toLogValue(error)),
    );
  // A tool runtime that becomes ready changes what the MCP servers resolve to, for every
  // provider: sessions that dropped their stdio servers before it finished downloading are
  // marked for refresh, and the deferred mechanism spends the mark before each agent's next
  // turn. Provider CLI updates change no MCP resolution, so only tool runtimes refresh.
  providerRuntimes.on("ready", (runtime) => {
    if (isManagedToolRuntime(runtime)) Effect.runFork(service.refreshAllAgentRuntimes("changed"));
  });
  // A deleted, created, renamed, or moved agent changes storage scopes. Turn activity ticks also
  // emit `agents-changed`, so only invalidate when agent identities/names/workspaces actually change.
  let storageAgentsKey = service
    .listAgents()
    .map((agent) => `${agent.id}\0${agent.name}\0${agent.workspacePath}`)
    .join("\n");
  service.on("event", (event) => {
    if (event.type !== "agents-changed") return;
    const nextKey = event.agents.map((agent) => `${agent.id}\0${agent.name}\0${agent.workspacePath}`).join("\n");
    if (nextKey === storageAgentsKey) return;
    storageAgentsKey = nextKey;
    storageUsage.invalidate();
  });
  // A grant changed on this computer must reach the phones and web clients that show it.
  approvalAutomation.subscribe(() => service.notifyAgentsChanged());
  const marketplaceAuth = localServerChild ? localServerMarketplace : centralAuth;
  const skills = new SkillMarketplaceService(
    marketplaceAuth,
    () => service.listAgents(),
    // Every skill change ends here: install, update, uninstall, turning one on or off, and a skill
    // an agent creates. The event reaches this computer's windows and the joined clients.
    (agentId) =>
      service
        .refreshAgentRuntime(agentId)
        .pipe(Effect.ensuring(Effect.sync(() => service.notifySkillsChanged(agentId)))),
    new LocalSkillLibrary(join(app.getPath("userData"), "local-skills"), () => service.listAgents()),
    githubSkillSource((url, init) => fetch(url, init)),
    (agent) => skillWorkspaces.ensure(agent),
  );
  const marketplaceAgents = new AgentMarketplaceService(marketplaceAuth, service, skills);
  const agentTemplates = new AgentTemplateService(centralAuth, service, {
    listTemplateSkills: (agentId) => skills.listTemplateSkills(agentId),
    installVersion: (input) => skills.installVersion(input),
    library: () => skills.requireLocalLibrary(),
    installLocal: (input) => skills.installLocal(input),
  });
  const teamStore = new TeamStore(
    join(app.getPath("userData"), TEAM_STORE_FILE),
    join(app.getPath("userData"), LEGACY_TEAM_STORE_FILE),
  );
  await runCauseEffect(teamStore.initialize());
  performance.mark("openbot:services.team");
  /*
   * The host settles the done and read chats of each person by itself, and wakes them on new work
   * (`thread-settlement-v1`). A development build can shorten the sweep interval.
   */
  const settlementPullRequests = new GitHubPullRequestStates({
    connectionToken: () => githubConnector.accessToken().pipe(Effect.orElseSucceed(() => null)),
  });
  const verifiedTarget = process.env.OPENBOT_VERIFIED_TARGET;
  const verifiedRevision = process.env.OPENBOT_IMAGE_REVISION ?? "";
  const verifiedWork =
    serverModeEnvironment && verifiedTarget && /^[a-f0-9]{9}(?:[a-f0-9]{31})?$/u.test(verifiedRevision)
      ? new VerifiedWork(join(app.getPath("userData"), "verified-work-v1.json"), verifiedTarget, verifiedRevision)
      : undefined;
  const releaseRefs = (id: string, at: number) => service.threadSettlementPullRequests(id, at);
  if (verifiedWork) {
    service.onHumanApproval = (approval) => {
      try {
        verifiedWork.observeApproval(service, approval);
      } catch {
        logger.warn("Could not count an approval response.");
      }
    };
    service.on("event", (event) => {
      if (event.type !== "turn-completed" || event.continues) return;
      if (event.status !== "completed" && event.status !== "failed" && event.status !== "interrupted") return;
      const task = service
        .threadSettlementFacts(new Set([event.agentId]))
        .find((fact) => fact.storageThreadId === event.threadId || fact.threadId === event.threadId)?.threadId;
      if (task) verifiedWork.observeTaskOutcome(event.agentId, task, event.status, event.turnId);
    });
    const timer = setInterval(() => {
      const facts = service.threadSettlementFacts();
      void (async () => {
        settlementPullRequests.beginSweep();
        for (const group of verifiedWork.releases(facts, releaseRefs)) {
          await verifiedWork.syncRelease(group, (ref) => runCauseEffect(settlementPullRequests.details(ref)));
        }
        await verifiedWork.tick(
          (agent, task) => facts.find((f) => f.agentId === agent && f.threadId === task)?.status,
          (agentId, taskId, clientMessageId, text) =>
            runCauseEffect(
              service
                .sendMessage(
                  { agentId, ...(taskId === "main" ? {} : { taskId }), text, clientMessageId },
                  VERIFIED_WORK_SENDER,
                )
                .pipe(Effect.asVoid),
            ),
        );
      })().catch(() => logger.warn("Could not process a verification event."));
    }, 60000);
    teardown.push(TEARDOWN_ORDER.serverMode, "verification timer", () => {
      clearInterval(timer);
    });
  }
  // Holds a coding request open until its pull requests are merged (`docs/coding-completion.md`).
  const codingCompletion = new CodingCompletionHost({
    service,
    userData: app.getPath("userData"),
    github: new CodingGitHubReader({
      connectionToken: () => githubConnector.accessToken().pipe(Effect.orElseSucceed(() => null)),
    }),
    translate: language.translate,
    ...(verifiedWork ? { verification: (agentId, taskId) => verifiedWork.status(agentId, taskId ?? "main") } : {}),
    enabled: CODING_COMPLETION_ON,
    sweepMs: appVariant === "dev" ? developmentDurationMs(process.env.OPENBOT_DEV_CODING_SWEEP_MS) : null,
    wakeDelayMs: appVariant === "dev" ? developmentDurationMs(process.env.OPENBOT_DEV_CODING_WAKE_MS) : null,
  });
  teardown.push(TEARDOWN_ORDER.codingCompletion, "the coding completion checks", () => codingCompletion.close());
  const threadSettlement = new ThreadSettlementService({
    store: threadSettlementStore,
    facts: (agentIds) => {
      const facts = service.threadSettlementFacts(agentIds);
      if (!verifiedWork) return facts;
      verifiedWork.releases(facts, releaseRefs);
      return facts.map((f) => verifiedWork.settlementFact(f));
    },
    readMarks: (threadId) => service.threadReadMarks(threadId),
    keyForReader: (readerId) => {
      // The owner reads as their member id, or as the signed-in account before the server has members.
      if (readerId === teamStore.getOwnerMemberId() || readerId.startsWith("local-user:")) return OWNER_SETTLEMENT_KEY;
      return teamStore.configured && teamStore.listMembers().some((member) => member.id === readerId) ? readerId : null;
    },
    legacyPinned: (key, agentId) =>
      sidebarPins
        .snapshot(key === OWNER_SETTLEMENT_KEY ? OWNER_PIN_KEY : key)
        .items.some((pin) => pin.kind === "agent" && pin.id === agentId),
    pullRequests: (threadId, activityAt) => service.threadSettlementPullRequests(threadId, activityAt),
    pullRequestDetails: settlementPullRequests.details,
    beginPullRequestSweep: () => settlementPullRequests.beginSweep(),
    // Archived and settled are one state (`thread-settlement-archived-v1`): an archived side thread reads
    // as settled, and an unsettle restores it.
    archived: (agentIds) => service.archivedThreads(agentIds),
    restoreArchived: (agentId, threadId) => service.restoreArchivedThread(agentId, threadId),
    personKeys: () =>
      teamStore.configured
        ? teamStore
            .listMembers()
            .map((member) => (member.id === teamStore.getOwnerMemberId() ? OWNER_SETTLEMENT_KEY : member.id))
        : [],
    ownerKey: OWNER_SETTLEMENT_KEY,
    preference: () => threadAutoArchive.get(),
    ...(devThreadIdleMs === null ? {} : { idleMs: devThreadIdleMs }),
    ...(devThreadSweepMs === null ? {} : { intervalMs: devThreadSweepMs }),
  });
  // The host settles side threads instead of archiving them, and a settled thread does not count toward
  // the open thread limit.
  service.useThreadSettlement({
    settled: (agentId, taskId) => threadSettlement.settledByAnyone(agentId, taskId),
    pending: (task) => threadSettlement.autoSettlePending(autoSettleThread(task, "idle")),
    settle: (entries) =>
      threadSettlement.settleThreads(entries.map(({ task, reason }) => autoSettleThread(task, reason))).pipe(
        Effect.map((settled) => {
          const ids = new Set<string>();
          for (const { task } of entries)
            if (settled.has(threadSettlementKey(task.agentId, task.taskId))) ids.add(task.taskId);
          return ids;
        }),
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            logger.warn("The automatic thread settle could not save.", { cause: String(cause) });
            return new Set<string>();
          }),
        ),
      ),
  });
  service.on("event", (event) => {
    const agentId = "agentId" in event && typeof event.agentId === "string" ? event.agentId : undefined;
    threadSettlement.notify(agentId);
  });
  // A pin of an agent keeps its main chat out of the automatic settle.
  sidebarPins.subscribe(() => threadSettlement.notify());
  threadSettlement.start();
  teardown.push(TEARDOWN_ORDER.threadAutoArchive, "the automatic thread settle", () =>
    Effect.runPromise(threadSettlement.close()),
  );
  const machineAlertStore = new MachineAlertPreferenceStore(
    join(app.getPath("userData"), MACHINE_ALERTS_PREFERENCE_FILE),
  );
  await runCauseEffect(machineAlertStore.load());
  // The same disk as the sidebar storage card: the one that holds the data folder.
  const machineMetrics = new MachineMetricsSampler(storageSources.roots.data);
  // Its own sampler, so a Storage panel that reads in between does not shorten its one-minute CPU window.
  const machineAlertMetrics = new MachineMetricsSampler(storageSources.roots.data);
  const machineAlerts = new MachineAlertMonitor({
    read: () => machineAlertMetrics.read(),
    display: () => machineMetrics.read(),
    store: machineAlertStore,
    members: () => teamStore.listMembers(),
    onError: (message, error) => logger.warn(message, toLogValue(error)),
  });
  teardown.push(TEARDOWN_ORDER.machineAlerts, "the machine alert check", () => machineAlerts.close());
  ingressHostId = () => teamStore.getIdentity()?.serverId ?? null;
  signalIngress.reconnect();
  const webhookRelay = new WebhookRelay({
    account: centralAuth,
    ingress: signalIngress,
    hostId: () => teamStore.getIdentity()?.serverId ?? null,
    // A route needs this computer registered for the account, also when it is not published (#6029).
    // The sync runs only while signed in, after `host` below exists.
    ensureHost: () => {
      const hostId = teamStore.getIdentity()?.serverId;
      if (hostId && centralAuth.hostSiteCredential(hostId)) return Effect.void;
      return host
        .register()
        .pipe(
          Effect.catch((failure) =>
            Effect.sync(() =>
              logger.warn("This host could not be registered for webhooks.", toLogValue(failure.cause)),
            ),
          ),
        );
    },
  });
  // The webhook routes belong to the signed-in account. A server on this computer has no account: its
  // routes follow the machine token that the desktop app gives it, as the Signal ingress does (#9716).
  const webhookPrincipal = (): string | null => {
    if (localServerChild) {
      const hostId = teamStore.getIdentity()?.serverId;
      return hostId && centralAuth.hostSiteCredential(hostId) ? hostId : null;
    }
    const state = centralAuth.getState();
    return state.status === "signed_in" ? state.user.id : null;
  };
  // Analytics starts later in this function. A request before then is not reported.
  let reportWebhookDelivery: ((report: WebhookDeliveryReport) => void) | null = null;
  const events = new HostEventsService({
    routines: service.routineRecords,
    agentKeys: hostAgentWebhookKeys(
      agentApiKeys,
      (agentId) => store.list().find((agent) => agent.id === agentId)?.name,
    ),
    workflows: {
      receive: (delivery) => workflowRuntime.receiveWebhook(delivery),
      changed: (workflowId) => service.notifyWorkflowsChanged(workflowId),
    },
    cipher: secretCipher,
    relay: webhookRelay,
    accountPrincipal: webhookPrincipal,
    onDelivery: (report) => reportWebhookDelivery?.(report),
  });
  const eventsRuntime = new HostEventsRuntime(events);
  signalIngress.handleWebhooks((input) => events.receive(input));
  const chatPulls = new ChatPulls(
    {
      connectionToken: () => githubConnector.accessToken().pipe(Effect.orElseSucceed(() => null)),
    },
    (owner, visible, requested) => service.chatPullKeys(owner, visible, requested),
  );
  githubRelay.handle({
    deliver: (delivery) => receiveGitHubDelivery(workflowRuntime, delivery, (body) => chatPulls.invalidate(body)),
    offline: (from, to) =>
      workflowRuntime
        .githubOffline(new Date(from), new Date(to))
        .pipe(
          Effect.catch((failure) =>
            Effect.sync(() =>
              logger.warn("The time without GitHub events was not recorded.", { cause: String(failure.cause) }),
            ),
          ),
        ),
  });
  await Effect.runPromise(
    workflowRuntime.githubRepositories().pipe(
      Effect.tap((repositories) => Effect.sync(() => githubRelay.setRepositories(repositories))),
      Effect.catch((failure) =>
        Effect.sync(() => logger.warn("The GitHub triggers were not read.", { cause: String(failure.cause) })),
      ),
    ),
  );
  teardown.push(TEARDOWN_ORDER.hostEvents, "the event service", async () => {
    webhookRelay.stop();
    githubRelay.stop();
    await Effect.runPromise(eventsRuntime.stop());
  });
  // After `teamStore.initialize()` and before `HostService`, which reads the account it activates.
  if (developmentRemoteRole) {
    await runCauseEffect(
      applyDevelopmentRemoteAccount({
        role: developmentRemoteRole,
        testClientEnabled: developmentTestClientEnabled,
        clientTransport: readDevelopmentClientTransport(process.env.OPENBOT_DEV_CLIENT_TRANSPORT),
        hostEmail: readDevelopmentHostEmail(process.env.OPENBOT_DEV_HOST_EMAIL),
        centralAuth,
        teamStore,
        setupFile,
        setupCompleted: setupState.completed,
      }),
    );
  }
  // At the same position. A failure leaves the host unconfigured and the app running, so the log
  // shows why; a throw here would make systemd restart the app with a claim that may be spent.
  let hostedServerSignedIn = false;
  const signInHostedServer = (
    environment: HostedServerEnvironment,
    initialization: Effect.Effect<CentralAuthState, RemoteWorkflowError>,
  ) =>
    applyHostedServerAccount({ environment, centralAuth, centralAuthInitialization: initialization, teamStore }).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          hostedServerSignedIn = true;
        }),
      ),
      // In the background, so the start does not wait for it. Until it answers, the agent instructions
      // name no disk limit.
      Effect.tap(() =>
        Effect.forkDetach(
          hostedServerStorageGb(centralAuth, environment.hostId).pipe(
            Effect.tap((storageGb) =>
              Effect.sync(() => {
                hostedStorageGb = storageGb;
              }),
            ),
            Effect.catch((error) =>
              Effect.sync(() =>
                logger.warn("Could not read the plan storage of the hosted server.", toLogValue(error)),
              ),
            ),
          ),
        ),
      ),
    );
  if (hostedServer) {
    await runCauseEffect(signInHostedServer(hostedServer, centralAuthInitialization)).catch((error) =>
      logger.error("The hosted server could not sign in:", toLogValue(error)),
    );
  }

  const teamChatStore = new TeamChatStore(store.database);
  performance.mark("openbot:services.hosted");
  const remoteDesktopRuntime = await Effect.runPromise(
    resolveRemoteDesktopRuntime({
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      sourceRoot: resolve(__dirname, "../.."),
      platform: process.platform === "darwin" || process.platform === "win32" ? process.platform : "linux",
      architecture: process.arch,
      ...(process.env.OPENBOT_REMOTE_DESKTOP_RUNTIME_PATH === undefined
        ? {}
        : { overrideRoot: process.env.OPENBOT_REMOTE_DESKTOP_RUNTIME_PATH }),
    }),
  );
  const agentAdminSettings = createAgentAdminSettings({ agents: service, approvalAutomation });
  const agentHostSettings = createAgentHostSettings({ agents: service, busyMessageMode, agentDefaults });
  const agentDefaultsSettings = createAgentDefaultsSettings({ agents: service, agentDefaults, busyMessageMode });
  const agentFolders = createAgentFolders({ service, userDataPath: app.getPath("userData") });
  const agentInstructions = createAgentInstructionsFiles(service);
  const browserProfiles = createBrowserProfileService({
    store: browserProfileStore,
    proxies: browserProxyStore,
    cipher: browserProxyCipher,
    agents: service,
    browser,
    memberName: (memberId) => {
      const member = teamStore.getMember(memberId);
      return member ? (member.name ?? member.username) : null;
    },
    computerOnline: (memberId) => browserEgress.online(memberId),
    onChanged: () => service.notifyBrowserProfilesChanged(),
  });
  browserProxyStatusChanged = () => service.notifyBrowserProfilesChanged();
  browserAgentWorking = (agentId) => service.isAgentWorking(agentId);
  agentBrowserProfiles = browserProfiles;
  // A computer that comes online or goes offline changes the proxy list.
  browserEgress.on("connected", (memberId) => browser.forgetComputerFailures(memberId));
  browserEgress.on("changed", () => service.notifyBrowserProfilesChanged());
  const customProviderChanges = createCustomProviderChanges({
    service,
    customProviders,
    providerRuntimes,
    refreshModelReasoning: () => modelReasoning.refresh().pipe(Effect.map(({ changed }) => changed)),
  });
  // The endpoints saved before this start. The start does not wait for their servers: an OpenCode
  // that started before the answer restarts with it, after a turn in progress. A server that starts
  // with the computer can come up after Pokebots, so the question is asked again a few times.
  modelReasoningWait = Effect.runFork(
    Effect.gen(function* () {
      for (const wait of MODEL_REASONING_RETRY_WAITS_MS) {
        yield* Effect.sleep(wait);
        const { changed, unreachable } = yield* modelReasoning.refresh();
        if (changed) yield* service.reloadCustomProviderConfig("opencode").pipe(Effect.ignore);
        if (!unreachable) return;
      }
    }),
  );
  const customAgentChanges = createCustomAgentChanges({ service, customAgents });
  const acpRegistry = createAcpRegistry({
    directory: app.getPath("userData"),
    customAgentChanges,
    withRuntimeRemoval: (ids, operation) =>
      service
        .withCustomAgentRuntimeRemoval(ids, () =>
          operation.pipe(
            Effect.mapError(
              (failure) => new AgentLifecycleFailed({ operation: "removeCustomAgentRuntime", cause: failure.cause }),
            ),
          ),
        )
        .pipe(toProviderRuntimeFailure),
  });
  teardown.push(TEARDOWN_ORDER.providerRuntimes - 1, "ACP registry installations", () =>
    runCauseEffect(acpRegistry.close()),
  );
  // The host comes before the updater, and the restart readiness reads the host. The routes reach
  // the schedule through this, and a request that arrives before it exists is refused.
  let requestedUpdate: RequestedUpdate | undefined;
  const installationMode =
    app.isPackaged && process.platform === "linux" ? await runCauseEffect(readInstallationMode()) : null;
  const hostRelease = new HostReleaseService({
    currentVersion: app.getVersion(),
    packaged: app.isPackaged,
    platform: process.platform,
    arch: process.arch,
    environment: process.env,
    installationMode,
    updateStatus: () => ({
      phase: requestedUpdate?.snapshot().phase ?? "unsupported",
      managedByHost: requestedUpdate?.snapshot().remoteUpdates === "managed",
    }),
  });
  const scheduledUpdate = (): RequestedUpdate => {
    if (!requestedUpdate) throw new RequestedUpdateRefusal("unsupported");
    return requestedUpdate;
  };
  // Imported channels are created by the local user, as when they create one by hand. A member who
  // imports from a joined client is named by the route instead. The host is read only on apply.
  const agentImport = new AgentImportService(
    service,
    {
      library: () => skills.requireLocalLibrary(),
      installLocal: (input) => skills.installLocal(input),
    },
    () => host.channelActor(),
    () => serverTimezone.effective(),
    join(app.getPath("userData"), "agent-import-uploads"),
  );
  // Hermes profiles become agents through the same services; MCP servers through the Marketplace.
  const hermesImport = new HermesImportService(
    {
      listAgents: () => service.listAgents(),
      createAgentProfile: (input) => service.createAgentProfile(input),
      updateAgent: (input) => service.updateAgent(input),
      deleteAgent: (agentId) => service.deleteAgent(agentId),
      createRoutine: (input, options) => service.createRoutine(input, options),
      listRoutines: (agentId) => service.listRoutines(agentId),
      createMemory: (input) => service.createMemory(input),
      listMemories: (agentId) => service.listMemories(agentId),
      memoryLimit: () => service.memoryLimit(),
      initializeMemorySelection: (agentId) => service.initializeMemorySelection(agentId),
      listMcpServers: () => service.listMcpServers(),
      saveMcpServer: (config) => service.saveMcpServer({ config }),
    },
    { library: () => skills.requireLocalLibrary(), installLocal: (input) => skills.installLocal(input) },
    join(app.getPath("userData"), HERMES_IMPORT_LINKS_FILE),
    () => serverTimezone.effective(),
  );
  // The same owners the Settings screens write through, so an import has their checks and restarts.
  const instanceTransfer = new InstanceTransferService({
    agents: service,
    skills: { library: () => skills.requireLocalLibrary(), installLocal: (input) => skills.installLocal(input) },
    sharedRoot: store.sharedRoot,
    channelActor: () => host.channelActor(),
    webhookRoutines: {
      list: (owner) => events.listRoutines({ owner }),
      save: (input) => events.saveRoutine(input),
    },
    preferences: {
      notificationLevel: (agentId) => agentNotificationLevels.levels(OWNER_NOTIFICATION_KEY).get(agentId) ?? null,
      setNotificationLevel: (agentId, level) => agentNotificationLevels.set(OWNER_NOTIFICATION_KEY, { agentId, level }),
      pinned: (agentId) =>
        sidebarPins.snapshot(OWNER_PIN_KEY).items.some((pin) => pin.kind === "agent" && pin.id === agentId),
      pin: (agentId) =>
        sidebarPins.set(OWNER_PIN_KEY, [...sidebarPins.snapshot(OWNER_PIN_KEY).items, { kind: "agent", id: agentId }]),
      autoApproves: (agentId) => approvalAutomation.autoApproves(agentId),
      setAutoApprove: (agentId, autoApprove) => approvalAutomation.set({ agentId, autoApprove }),
      // Only the agent's own keys: Vault keys belong to the computer.
      apiKeyNames: (agentId) =>
        agentApiKeys
          .list(agentId)
          .pipe(Effect.map((keys) => keys.filter((key) => key.source !== "vault").map((key) => key.name))),
    },
    ownerMemberId: () => (teamStore.configured ? teamStore.getOwnerMemberId() : null),
    // The owner's choices travel as the owner's (`preferences`, `serverPreferences`), so not here.
    memberPreferences: {
      read: () =>
        (teamStore.configured ? teamStore.memberAccounts() : [])
          .filter((member) => !member.owner)
          .map(({ memberId, accountId }) => ({
            accountId,
            server: agentNotificationLevels.serverLevel(memberId),
            agents: [...agentNotificationLevels.levels(memberId)].map(([agentId, level]) => ({ agentId, level })),
            pins: sidebarPins.snapshot(memberId).items,
          })),
      apply: (preferences, owner) =>
        Effect.gen(function* () {
          const member = (teamStore.configured ? teamStore.memberAccounts() : []).find(
            (candidate) => candidate.accountId === preferences.accountId,
          );
          // Only the owner changes the owner's own choices.
          if (!member || (member.owner && !owner)) return false;
          const levelKey = member.owner ? OWNER_NOTIFICATION_KEY : member.memberId;
          const pinKey = member.owner ? OWNER_PIN_KEY : member.memberId;
          if (preferences.server !== null) yield* agentNotificationLevels.setServer(levelKey, preferences.server);
          for (const choice of preferences.agents) yield* agentNotificationLevels.set(levelKey, choice);
          // The imported agents and channels are new here, so the member's own pins stay and these follow.
          const current = sidebarPins.snapshot(pinKey).items;
          const added = preferences.pins.filter(
            (pin) => !current.some((item) => item.kind === pin.kind && item.id === pin.id),
          );
          if (added.length > 0) yield* sidebarPins.set(pinKey, [...current, ...added]);
          return true;
        }),
    },
    sharedSkills: (() => {
      // A server without the local library has no shared skills; that is a failure, not a crash.
      const library = Effect.try({ try: () => skills.requireLocalLibrary(), catch: (cause) => cause });
      return {
        list: () =>
          library.pipe(
            Effect.flatMap((local) => local.listWithUnreadable()),
            Effect.map(({ skills, unreadable }) => ({
              skills: skills.map(({ id, slug, name, version }) => ({ id, slug, name, version })),
              unreadable: unreadable.map(({ skillId }) => skillId),
            })),
          ),
        assigned: (agentIds: readonly string[]) =>
          Effect.forEach(agentIds, (agentId) =>
            skills.lockedSkillIds(agentId).pipe(Effect.orElseSucceed(() => [])),
          ).pipe(Effect.map((ids) => new Set(ids.flat()))),
        bundle: (id: string, version: number) => library.pipe(Effect.flatMap((local) => local.bundle(id, version))),
        add: (bytes: Uint8Array) => library.pipe(Effect.flatMap((local) => local.createFromBundle(bytes))),
      };
    })(),
    serverIdentity: {
      read: () => {
        const identity = teamStore.configured ? teamStore.getIdentity() : null;
        if (!identity) return null;
        const logo = teamStore.resolveLogo();
        return { name: identity.serverName, logo: logo ? { path: logo.path, mimeType: logo.mimeType } : null };
      },
      // The save of Server settings > General: the account check, the event to clients and the account list.
      save: (input) => host.updateIdentity(input),
    },
    // The stores that Server settings and Agent defaults write, with the same follow-up steps.
    serverPreferences: {
      timezone: { get: () => serverTimezone.get().timezone, set: (timezone) => serverTimezone.set(timezone) },
      personality: { get: () => serverPersonality.get(), set: (personality) => serverPersonality.set(personality) },
      busyMessageMode: { get: () => busyMessageMode.get(), set: (mode) => busyMessageMode.set(mode) },
      agentDefaults: {
        get: () => agentDefaults.get(),
        set: (defaults) => {
          const previous = agentDefaults.get();
          return agentDefaults
            .set(defaults)
            .pipe(Effect.tap(() => Effect.sync(() => service.agentDefaultsChanged(previous))));
        },
      },
      memoryLimit: { get: () => agentMemoryLimit.get(), set: (limit) => agentMemoryLimit.set(limit) },
      memoryReview: { get: () => memoryReview.get(), set: (review) => memoryReview.set(review) },
      skillLearning: { get: () => skillLearning.get(), set: (mode) => skillLearning.set(mode) },
      promptCacheTtl: { get: () => promptCacheTtl.get().ttl, set: (ttl) => promptCacheTtl.set(ttl) },
      ownerNotificationLevel: {
        get: () => agentNotificationLevels.serverLevel(OWNER_NOTIFICATION_KEY),
        set: (level) => agentNotificationLevels.setServer(OWNER_NOTIFICATION_KEY, level),
      },
      // `onChange` of the store clears the browsing steps when the memory is turned off.
      browsingMemory: { get: () => browsingMemory.get(), set: (value) => browsingMemory.set(value) },
      claudeUserSetup: {
        get: () => claudeUserSetupSetting.get().enabled,
        set: (enabled) => claudeUserSetupSetting.set(enabled),
      },
      claudeCompactWindow: {
        get: () => claudeCompactWindowSetting.get().tokens,
        set: (tokens) => claudeCompactWindowSetting.set(tokens),
      },
      machineAlerts: { get: () => machineAlerts.alerts(), set: (settings) => machineAlerts.setAlerts(settings) },
      modelVisibility: {
        get: () => modelVisibility.hiddenModels(),
        set: (models) => modelVisibility.replaceHidden(models),
      },
      // `onChange` of the store starts the turns that a higher limit lets start.
      turnLimits: {
        get: () => {
          const { turnLimit, agentTaskLimit } = hostTurnLimits.get();
          return { turnLimit, agentTaskLimit };
        },
        set: (limits) => hostTurnLimits.set(limits),
      },
    },
    appVersion: app.getVersion(),
    uploadDirectory: join(app.getPath("userData"), "instance-transfer-uploads"),
    timezone: () => serverTimezone.effective(),
    settings: {
      mcpServers: () => service.listMcpServers(),
      saveMcpServer: (config) => service.saveMcpServer({ config }),
      customProviders: () => customProviderChanges.list(),
      saveCustomProvider: (input) => customProviderChanges.save(input),
      customAgents: () => customAgentChanges.list(),
      providersOff: () => providerUse.off(),
      sidebar: () => sidebarLayout.getSnapshot(),
      mutateSidebar: (action) => sidebarLayout.mutate(action, service.sidebarChatIds()),
      routineFlowLinks: (agentId) => routineFlowRuntime.canvas(agentId).pipe(Effect.map((canvas) => canvas.links)),
      connectRoutineFlow: (input) => routineFlowRuntime.connect(input),
      routineFlowPositions: (agentId) =>
        routineFlowRuntime.canvas(agentId).pipe(Effect.map((canvas) => canvas.positions)),
      saveRoutineFlowPosition: (input) => routineFlowRuntime.savePosition(input),
      workflows: {
        workflows: () =>
          workflowRuntime
            .listWithGraphs()
            .pipe(Effect.map((list) => list.map(({ summary, graph }) => ({ title: summary.title, graph })))),
        createWorkflow: (input) => workflowRuntime.create(input),
      },
      signedInProviders: () =>
        (service.getStatus().providers ?? [])
          .filter((provider) => provider.state === "available" && !provider.off)
          .map((provider) => provider.id),
    },
  });
  const mcpHostSignIns = new McpHostSignIns({ service, browser });
  const providerSignIns = new ProviderHostSignIns({ service, browser });
  const providerAccountsHost = new ProviderAccountsHost({ service, browser });
  // The flows end with the sign-ins they relay, which `mcpHostSignIns`, `providerSignIns` and
  // `providerAccountsHost` close.
  const signInRelayHost = new SignInRelayHost({
    mcp: mcpHostSignIns,
    providers: providerSignIns,
    accounts: providerAccountsHost,
    receiveMcpGrant: (state, code) => mcpOAuth.receiveAuthorizationCode(state, code),
    receiveMcpRefusal: (state) => mcpOAuth.refuseAuthorization(state),
    // The search ignores case, so the exact address is checked again on each agent message it finds.
    printedLink: (agentId, url) =>
      agentPrintedLink(
        service.searchConversationMessages(url, agentId, undefined, 20).results.map(({ message }) => message),
        url,
        Date.now(),
      ),
    // A server on this computer: only the desktop app here signs in with its owner password.
    atHost: (sessionId) => localServerChild !== null && teamStore.isStoredOwnerSession(sessionId),
  });
  teardown.push(TEARDOWN_ORDER.mcpHostSignIns, "MCP sign-ins of joined servers", () =>
    Effect.runPromise(mcpHostSignIns.close()),
  );
  teardown.push(TEARDOWN_ORDER.providerAccountsHost, "Provider account sign-ins of joined servers", () =>
    Effect.runPromise(providerAccountsHost.close()),
  );
  teardown.push(TEARDOWN_ORDER.providerHostSignIns, "Provider sign-ins of joined servers", () =>
    Effect.runPromise(providerSignIns.close()),
  );
  // The live view of a sign-in page in this host's browser: only on Linux, where the Gemini CLI has
  // always printed its page. The relay takes the page on every platform.
  const providerHostSignIns = process.platform === "linux" ? providerSignIns : undefined;
  const pushNotificationStore = new PushNotificationStore(join(app.getPath("userData"), PUSH_NOTIFICATION_FILE));
  await runCauseEffect(pushNotificationStore.load());
  // Set once the servers on this computer exist, which is after this host: they attach through the remote servers.
  let localServersForTeam: LocalServers | null = null;
  const availableLocalServers = () =>
    Effect.suspend(() =>
      localServersForTeam
        ? Effect.succeed(localServersForTeam)
        : Effect.fail(new RemoteWorkflowError({ cause: new Error(sourceText("error.team.localServersUnsupported")) })),
    );
  // Development only: a shorter or longer time without input before a phone notifies, to test it.
  const awaySeconds = app.isPackaged ? Number.NaN : Number(process.env.OPENBOT_DEV_AWAY_SECONDS);
  const awayAfterMs = Number.isInteger(awaySeconds) && awaySeconds > 0 ? awaySeconds * 1_000 : DESKTOP_USE_MS;
  const computerIdle = createComputerIdle((contents) =>
    [...windows.getFullWindows(), ...windows.getChatWindows()].some((window) => window.webContents === contents),
  );
  // A server on this computer has no account session: the desktop app reads its directory for it.
  const localServerMembers = new LocalServerMembers(() => process.stdout.write(formatLocalServerMembersRequest()));
  // A set that changes which agents get the server gives each agent a new provider session, as a saved
  // server does. A set that changes only the levels of members leaves the sessions as they are.
  const mcpAccess: McpAccessControl = {
    revision: () => mcpAccessStore.revision(),
    get: (mcpServerId) => mcpAccessStore.get(mcpServerId),
    set: (change, existing) =>
      Effect.suspend(() => {
        const before = mcpAccessStore.get(change.mcpServerId).agents;
        const after = change.access.agents;
        return mcpAccessStore
          .set(change, existing)
          .pipe(
            Effect.andThen(
              sameMcpAgents(before, after)
                ? Effect.void
                : service.refreshAllAgentRuntimes(mcpAgentsRefresh(before, after)),
            ),
          );
      }),
    remove: (mcpServerId) => mcpAccessStore.remove(mcpServerId),
  };
  // The login of the remote desktop runtime. Only this process uses it, on loopback, and each runtime
  // start gives it to Sunshine again. So it stays in memory: the remote desktop also starts when the
  // system keyring or the macOS Keychain is not available.
  const remoteDesktopRuntimeCredentials = { username: "openbot", password: randomBytes(32).toString("base64url") };
  const joinedIntegrationAccess =
    new URL(centralAuthApiUrl()).origin === "https://api.pokebots.xyz"
      ? new JoinedIntegrationAccess(teamStore, centralAuth, centralAuthApiUrl(), accountServiceFetch)
      : null;
  joinedIntegrations = joinedIntegrationAccess;
  integrationOwner = () => {
    try {
      const owner = teamStore.memberAccounts().find((member) => member.owner);
      return owner ? { memberId: owner.memberId, accountId: owner.accountId } : null;
    } catch {
      // A computer with no team yet has no owner.
      return null;
    }
  };
  /*
   * The agents get Second Brain, Rooms and the `computer_*` tools only while a token or a key can be
   * had. A change of the account here, or of the owner's grant on a server, gives every agent a fresh
   * provider session at its next turn. A sign-out or a removed grant closes the sessions at once.
   */
  const voiceDictionaryHolder: { store?: VoiceDictionaryStore } = {};
  const integrationCheck = createNativeIntegrationCheck({ access: nativeIntegrations, agents: service });
  let lastIntegrationUser = signedInUserId(centralAuth);
  const checkNativeIntegrations = () => {
    const user = signedInUserId(centralAuth);
    if (user !== lastIntegrationUser) {
      lastIntegrationUser = user;
      nativeIntegrations.clear();
    }
    const work = integrationCheck();
    if (!work) return;
    void runCauseEffect(work.pipe(Effect.ignore));
    roomsListener?.refresh();
  };
  teamStore.onIntegrationGrantRevoked = checkNativeIntegrations;
  centralAuth.on("changed", checkNativeIntegrations);
  const nativeIntegrationCheck = setInterval(checkNativeIntegrations, 60_000);
  nativeIntegrationCheck.unref?.();
  teardown.push(TEARDOWN_ORDER.nativeIntegrationCheck, "the Pokebots integration check", () => {
    clearInterval(nativeIntegrationCheck);
    centralAuth.off("changed", checkNativeIntegrations);
    teamStore.onIntegrationGrantRevoked = null;
  });
  /**
   * The Pokebots account credential of a person for Agent Computer: this computer's own signed-in
   * person, or a joined member through their integration grant. The tool router starts an
   * account-scoped machine with it, and the live view route lists that person's machines with it.
   */
  function memberComputerCredential(memberId: string) {
    if (host.conversationSender()?.id === memberId) return currentIntegrationCredential(centralAuth, "computer");
    const member = teamStore.memberAccounts().find((candidate) => candidate.memberId === memberId);
    return member && joinedIntegrationAccess && centralAuth.integrationAccountsAvailable()
      ? joinedIntegrationAccess.credentialForMember(member, { audience: "computer" })
      : undefined;
  }
  // Small copies of image attachments, for the cards of the Workflows canvas here and on joined clients.
  const attachmentPreviews = new AttachmentPreviews(join(app.getPath("userData"), "attachment-previews"));
  // Small pictures of video attachments, for the players of joined clients.
  const videoPosters = new VideoPosters({
    root: join(app.getPath("userData"), "video-posters"),
    resolve: (attachmentId) => mailbox.resolveAttachment(attachmentId),
    underLoad: () => hostMemory !== null && (hostMemory.level() !== "ok" || hostMemory.backgroundTurnLimit() !== null),
  });
  mailbox.onAttachmentStored = ({ id, mimeType }) => {
    if (mimeType.startsWith("video/")) videoPosters.prepare(id);
  };
  teardown.push(TEARDOWN_ORDER.videoPosters, "the video posters", () => videoPosters.dispose());
  const host = new HostService({
    chatPulls,
    appVersion: app.getVersion(),
    // Present when a simulator or a Limrun sign-in can serve devices, so the host advertises `device-view-v1`.
    ...(devices ? { devices, scaleDeviceFrame } : {}),
    // Present, so the host advertises `shiply-v1`: each member links their own Shiply account.
    shiply: shiply.service,
    store: teamStore,
    agents: service,
    // Defined below with the startup it waits for; a request runs only after this returns.
    agentsReady: () => agentInitialization.awaitRoster(),
    events,
    skills,
    sidebarLayout,
    mailbox,
    attachmentPreviews,
    attachmentPosters: videoPosters,
    browser,
    chat: teamChatStore,
    channels: service.channels,
    // Present, so the host advertises `mcp-servers-v1`. The routes are admin-only without `mcpServerOwners`.
    brain,
    mcpServers: service,
    // Present, so the host advertises `mcp-member-access-v1`. A member then uses the MCP routes too,
    // and changes only the servers that they added.
    mcpServerOwners,
    // Present, so the host advertises `mcp-access-v1`: the agents of each MCP server and the level of each role.
    mcpAccess,
    // Present, so the host advertises `mcp-sign-in-v1`. The routes are admin-only without `mcpServerOwners`.
    mcpSignIns: mcpHostSignIns,
    // Present, so the host advertises `sign-in-relay-v1`. The routes are admin-only, but for a member's
    // MCP sign-in with `mcpServerOwners`.
    signInRelay: signInRelayHost,
    // Present, so the host advertises `connectors-v1`. GitHub answers `available: false` when this
    // build has no GitHub App. The routes are admin-only.
    connectors: { github: githubConnector, messaging },
    // Present, so the host advertises `onepassword-connector-v1`. An owner or admin connects it with
    // a service account token, as a host with no screen cannot approve the 1Password app.
    onePasswordConnector,
    // Present, so the host advertises `bitwarden-connector-v1`. An owner or admin connects it with an
    // API key and the master password: a session key from their computer cannot open this vault.
    bitwardenConnector,
    ...(joinedIntegrationAccess
      ? {
          pokebotsIntegrations: {
            access: joinedIntegrationAccess,
            brain,
            rooms,
            available: () => centralAuth.integrationAccountsAvailable(),
          },
        }
      : {}),
    // Present, so the host advertises `integration-status-v1`: any member reads whether Second Brain,
    // Rooms and Agent Computer work on the host's Pokebots account.
    integrationStatus: () => nativeIntegrations.status(),
    voiceDictionary: {
      snapshot: () => {
        const store = voiceDictionaryHolder.store;
        const terms = store ? extractWorkspaceTerms(service.listAgents().map((a) => a.name)) : [];
        return store
          ? store.snapshot(terms)
          : {
              dictionary: { version: 1 as const, autoLearn: true, aiCleanup: false, entries: [] },
              workspaceTerms: terms,
              aiCleanupAvailable: voiceAiCleanupAvailable(),
            };
      },
      set: async (dictionary) => {
        const store = voiceDictionaryHolder.store;
        if (!store) throw new Error("Voice dictionary is not ready.");
        await runCauseEffect(store.set(dictionary));
        return store.snapshot(extractWorkspaceTerms(service.listAgents().map((a) => a.name)));
      },
      learn: async (raw, edited) => {
        const store = voiceDictionaryHolder.store;
        if (!store) throw new Error("Voice dictionary is not ready.");
        await runCauseEffect(store.learnFromEdit(raw, edited));
        return store.snapshot(extractWorkspaceTerms(service.listAgents().map((a) => a.name)));
      },
      cleanup: async (text) => {
        const store = voiceDictionaryHolder.store;
        if (!store) return { text };
        const terms = extractWorkspaceTerms(service.listAgents().map((a) => a.name));
        let out = applyVoiceDictionaryCleanup(text, store.get().entries, terms);
        const key = process.env.GEMINI_API_KEY?.trim();
        if (store.get().aiCleanup && key)
          out = await cleanupTranscriptWithGemini(fetch, key, out, store.vocabulary(terms));
        return { text: out };
      },
    },
    // Rooms uses the host's encrypted MCP account and is restricted to owners and admins.
    rooms,
    // Present, so the host advertises `channel-bridge-v1`: owners and admins link channels to rooms.
    channelBridge,
    // Present, so the host advertises `shared-rooms-v1`: only the owner uses it.
    sharedRooms,
    // Present, so the host advertises `agent-computer-v1`. An owner or admin connects it with an API key.
    agentComputer,
    // Present, so the host advertises `computer-live-view-v1`: the Open live view button of a chat card.
    // An owner or admin opens the key's machines; each member opens the machines of their own account.
    computerAccountCredential: memberComputerCredential,
    computerLiveView: (member, machineId) =>
      computerLiveViewUrl(
        agentComputer.api,
        { canAdminister: canAdministerServer(member.role), credential: memberComputerCredential(member.id) },
        machineId,
      ),
    // Present, so the host advertises `password-managers-v1`. An owner or admin connects Proton Pass
    // with a sign-in on the host or with an agent access key. The routes are admin-only.
    passwordManagers,
    // Present, so the host advertises `vault-v1`. The routes are admin-only.
    vault,
    // Present on Linux, so the host advertises `provider-host-sign-in-v1`. The routes are admin-only.
    providerHostSignIns,
    // Present, so the host advertises `provider-accounts-v1`. The routes are admin-only.
    providerAccounts: providerAccountsHost,
    // Present, so the host advertises `provider-usage-reset-v1`. The routes are admin-only.
    providerUsageResets: service,
    // Present, so the host advertises `provider-sign-out-v1`. The route is admin-only.
    providerSignOut: service,
    // Present, so the host advertises `storage-v1`. Members read; only admins delete or clear.
    storage: storageUsage,
    // Present, so the host advertises `library-folders-v1`. Each member reads and changes the folders.
    libraryFolders: libraryFoldersService,
    // Present, so the host advertises `machine-resources-v1`. The routes are admin-only.
    machine: machineAlerts,
    // Present, so the host advertises `remote-computer-use-v1`. A member offers only their own computer.
    remoteComputers,
    // Present, so the host advertises `session-runner-v1` and `agent-thread-placement-v1`. A member
    // offers only their own computer, and only for agents that only they can use.
    sessionRunners,
    // Present, so the host advertises `background-processes-v1`. The routes are admin-only. A Windows
    // host answers a null list, as this computer does there.
    backgroundProcesses: {
      list: () => listBackgroundProcesses(process.platform, service.listAgents()),
      stop: (id) => stopBackgroundProcess(process.platform, id),
    },
    // Present, so the host advertises `live-voice-v1`. A member's voice uses the Codex sign-in of this host.
    liveVoice: {
      gemini: {
        send: (...input) => service.sendGeminiVoiceRequest(...input),
        reply: (agentId, deliveryId) => service.geminiVoiceReply(agentId, deliveryId),
      },
      reserveVoiceThread: (input, memberId) => service.reserveVoiceThread(input, memberId),
      startLiveVoice: (input, voice, owner) => service.startLiveVoice(input, voice, owner),
      stopLiveVoice: (sessionId, memberId) => service.stopLiveVoice(sessionId, memberId),
      subscribe: (listener) => {
        service.on("liveVoice", listener);
        return () => service.off("liveVoice", listener);
      },
    },
    // Present, so the host advertises `hosted-sites-v1`. Members list; only admins delete.
    hostedSites,
    // Present, so the host advertises `agent-import-v1`. Any member can import.
    agentImport,
    // Present, so the host advertises `hermes-import-v1`. Only owners and admins. The host reads its own
    // Hermes folder: a joined client cannot name a folder.
    hermesImport: {
      read: () => hermesImport.stage(hermesRoot()),
      apply: (input) => hermesImport.apply(input),
      discard: (token) => hermesImport.discard(token),
    },
    // Present, so the host advertises `instance-transfer-v1`. Only owners and admins.
    instanceTransfer,
    // Present, so the host advertises `routine-flows-v1`. Any member who can see the agents.
    routineFlows: routineFlowRuntime,
    // Present, so the host advertises `workflows-v1`. Any member who can see and talk to the agents.
    workflows: {
      ...workflowRuntime,
      rotateWorkflowSecret: (input) => events.rotateWorkflowSecret(input),
      github: workflowGitHub,
    },
    // Present, so the host advertises `crm-v1`. Only owners and admins.
    crm,
    // Present, so the host advertises `agent-hidden-v1`. Any member can hide or restore an agent that they can see.
    hiddenAgents: service,
    // Present, so the host advertises `routine-run-place-v1` and `routine-pause-reasons-v1`. Any member reads
    // the places and the pause reasons; a change of place needs manage access.
    routineRunPlaces: service.routineRecords,
    // Present, so the host advertises `agent-notification-levels-v1`. Each member sets their own levels.
    agentNotificationLevels,
    // Present, so the host advertises `sidebar-pins-v1`. Each member saves their own pins.
    sidebarPins,
    // Present, so the host advertises `thread-settlement-v1`. Each member keeps their own chat shelves.
    threadSettlement,
    // Present, so the host advertises `agent-access-v1`. Only owners and admins change the roles.
    agentAccess,
    // Present, so the host advertises `server-audit-v1`. Only owners and admins read the log.
    serverAudit,
    // Present, so the host advertises `agent-tasks-v1`. Any member who can send a message to the agent.
    agentTasks: service,
    // Present, so the host advertises `browser-profiles-v1`. Only owners and admins change profiles;
    // any member reads the profile labels of the tabs they can see.
    browserProfiles,
    // True on a hosted server, so the host advertises `focus-use-v1`. Any member can send it.
    focusUse: hostedServer !== null,
    // Each member present advertises its admin capability. Every admin route requires an owner or admin.
    admin: {
      agents: agentAdminSettings,
      agentHost: agentHostSettings,
      agentDefaults: agentDefaultsSettings,
      folders: agentFolders,
      instructions: agentInstructions,
      sessionSettings: service,
      acpRegistry,
      customAgents: customAgentChanges,
      skills,
      sharedTables: service,
      marketplaceAgents,
      agentTemplates,
      providers: {
        service,
        credentials: providerCredentials,
        runtimes: providerRuntimes,
        customProviders: customProviderChanges,
        pasteSignIn: pasteCodeLoginSupported(),
      },
      release: hostRelease,
      ...(hostRunners ? { runners: hostRunners } : {}),
      update: {
        snapshot: () => scheduledUpdate().snapshot(),
        progress: () => scheduledUpdate().progress(),
        check: () => scheduledUpdate().check(),
        start: (member, mode) => scheduledUpdate().start(member, mode),
        requestWhenIdle: (member) => scheduledUpdate().requestWhenIdle(member),
        cancel: () => scheduledUpdate().cancel(),
        changeSettings: (change) => scheduledUpdate().changeSettings(change),
      },
      providerUpdate: {
        providerUpdates: () => scheduledUpdate().providerUpdates(),
        changeProviderUpdates: (enabled) => scheduledUpdate().changeProviderUpdates(enabled),
      },
      timezone: serverTimezone,
      turnLimits: hostTurnLimits,
      // A self-hosted server only: systemd (or the Docker restart policy) starts it again after the quit.
      // A desktop app has nothing that starts it again, and a hosted server restarts through the account
      // service. `app.relaunch` is not used: it would start the app outside the virtual display.
      ...(serverModeEnvironment
        ? {
            restart: {
              request: (memberId) => {
                logger.info(`Member ${memberId} asked this server to restart.`);
                // The answer leaves before the quit closes the connections.
                setImmediate(() => app.quit());
              },
            },
          }
        : {}),
      personality: serverPersonality,
      memoryLimit: agentMemoryLimitSetting,
      memoryReview,
      skillLearning,
      browsingMemory,
      promptCacheTtl,
      claudeUserSetup: claudeUserSetupSetting,
      homeAgentRules,
      brainContext,
      roomsListening,
      threadAutoArchive,
      claudeAiTools: claudeAiToolsSetting,
      claudeCompactWindow: claudeCompactWindowSetting,
      providerEnvironment: providerEnvironmentSetting,
      providerDetection: { detection: providerDetection, settings: providerDetectionSettings },
      modelVisibility,
      // The local Settings save does the same two steps (`saveSetup`).
      defaultProvider: {
        // The provider that a new agent starts on now, also before a setup choice: `preferredProvider` above.
        get: () =>
          readSetupState(setupFile).pipe(
            Effect.map((state) => ({
              provider: service.preferredProvider(),
              model: state.preferredProvider === service.preferredProvider() ? state.preferredModel : null,
            })),
          ),
        set: (input) =>
          readSetupState(setupFile).pipe(
            // As `saveSetup`: the analytics default is saved before the setup can complete.
            Effect.flatMap((before) => saveAnalyticsDefault(analyticsPreferenceFile, before.completed)),
            Effect.flatMap(() => writeSetupState(setupFile, input)),
            Effect.tap(() => service.setPreferredProvider(input.preferredProvider, input.preferredModel)),
            // The window read the setup once at start, so it gets the new choice.
            Effect.tap((state) =>
              Effect.sync(() => {
                for (const window of BrowserWindow.getAllWindows())
                  sendToRenderer(window, IPC_ENDPOINTS.app.setupState, state);
              }),
            ),
            Effect.map((state) => ({ provider: state.preferredProvider, model: state.preferredModel })),
          ),
      },
      routineResults: routineResultRuntime,
      routineRunCommand: service,
      // The desktop app's own server only. The servers are made below, after this host.
      ...(localServerChild || serverModeEnvironment || hostedServer
        ? {}
        : {
            localServers: {
              list: () => Effect.suspend(() => availableLocalServers().pipe(Effect.map((servers) => servers.list()))),
              create: (name: string) =>
                availableLocalServers().pipe(
                  Effect.flatMap((servers) =>
                    servers.create(name, "device").pipe(
                      Effect.mapError(({ cause }) => new RemoteWorkflowError({ cause })),
                      Effect.map(
                        (summary) =>
                          servers.list().servers.find((server) => server.serverId === summary.id) ?? {
                            serverId: summary.id,
                            name: summary.name,
                            published: false,
                          },
                      ),
                    ),
                  ),
                ),
              delete: (serverId: string) =>
                availableLocalServers().pipe(
                  Effect.flatMap((servers) =>
                    servers
                      .delete(serverId, "device")
                      .pipe(Effect.mapError(({ cause }) => new RemoteWorkflowError({ cause }))),
                  ),
                ),
            },
          }),
    },
    // The host's Team API routes share the IPC handlers' runtime preparation: a first server
    // saved, enabled, or tested remotely must start and await the managed download like a local one.
    mcpToolRuntimePreparation: {
      startToolRuntimes: () => {
        Effect.runFork(providerRuntimes.ensureToolRuntimes());
      },
      ensureToolRuntimesReady: () => providerRuntimes.ensureToolRuntimesReady(),
      toolRuntimes: () => providerRuntimes.mcpToolRuntimes(),
    },
    teamWebRtcBridge,
    peerMemberChanged: browserEgress.peerMemberChanged,
    privateNetwork: () => remoteNetworkRoute.get().route === "private",
    registerRemoteHost: (input) => centralAuth.registerRemoteHost(input).pipe(toRemoteWorkflowError),
    handOverRemoteHostKey: (hostId, handover) =>
      centralAuth.handOverRemoteHostKey(hostId, handover).pipe(toRemoteWorkflowError),
    // The server list carries the handover and its time, also for a change that another device asked for.
    onKeyRotated: () => remoteServers.requestDirectoryRefresh(),
    issueRemoteHostTicket: (hostId, home) =>
      centralAuth.issueRemoteHostTicket(hostId, home).pipe(toRemoteWorkflowError),
    sendLiveActivityPush: (hostId, push) => centralAuth.sendLiveActivityPush(hostId, push).pipe(toRemoteWorkflowError),
    sendPushNotification: (hostId, push) => centralAuth.sendPushNotification(hostId, push).pipe(toRemoteWorkflowError),
    pushNotificationStore,
    awayAfterMs,
    // The owner is at this computer only with recent input, also when the window was left in focus.
    // The desktop uses that to decide its own notification. A phone is told even then.
    hostComputerInUse: (event) => {
      const window = windows.getMainWindow();
      if (!window || window.isDestroyed()) return false;
      // Also a locked screen. In a Wayland session, `computerIdle` counts the input in Pokebots only.
      if (powerMonitor.getSystemIdleState(awayAfterMs / 1_000) !== "active") return false;
      if (computerIdle.seconds() * 1_000 >= awayAfterMs) return false;
      if (window.isFocused()) return true;
      // Without a notification service, as on Linux without a daemon, the desktop shows nothing.
      if (!Notification.isSupported()) return false;
      // Read when an event arrives, after the manager below exists.
      const local = remoteServers.list().find((server) => server.id === LOCAL_SERVER_ID);
      return desktopShowsAgentEvent(
        event,
        local,
        notificationPreference.get().desktopNotifications,
        agentNotificationLevels.levels(OWNER_NOTIFICATION_KEY),
      );
    },
    verifyRemoteSessionTicket: (ticket) => centralAuth.verifyRemoteSessionTicket(ticket).pipe(toRemoteWorkflowError),
    endRemoteSession: (sessionId) => centralAuth.endRemoteSession(sessionId).pipe(toRemoteWorkflowError),
    remoteControlPlaneUrl: centralAuth.resolveApiUrl("/"),
    createRemoteInvite: (hostId, input) => centralAuth.createRemoteInvite(hostId, input).pipe(toRemoteWorkflowError),
    listRemoteInvites: (hostId) => centralAuth.listRemoteInvites(hostId).pipe(toRemoteWorkflowError),
    revokeRemoteInvite: (inviteId) => centralAuth.revokeRemoteInvite(inviteId).pipe(toRemoteWorkflowError),
    listRemoteMembers: localServerChild
      ? () => localServerMembers.list()
      : (hostId) => centralAuth.listRemoteMembers(hostId).pipe(toRemoteWorkflowError),
    updateRemoteMember: (hostId, membershipId, role, reactivate) =>
      centralAuth.updateRemoteMember(hostId, membershipId, role, reactivate).pipe(toRemoteWorkflowError),
    removeRemoteMember: (hostId, membershipId) =>
      centralAuth.removeRemoteMember(hostId, membershipId).pipe(toRemoteWorkflowError),
    updateRemoteHostLogo: (hostId, image, version) =>
      centralAuth.updateRemoteHostLogo(hostId, image, version).pipe(toRemoteWorkflowError),
    updateRemoteHostAppearance: (hostId, appearance) =>
      centralAuth.updateRemoteHostAppearance(hostId, appearance).pipe(toRemoteWorkflowError),
    localDevelopmentHost: developmentRemoteRole === "host",
    passwordOwner: localServerChild !== null,
    logDirectory: join(app.getPath("userData"), "logs", "remote"),
    removeLegacyRemoteDesktopCredential: () =>
      Effect.tryPromise({
        try: async () => {
          const credentialPath = join(app.getPath("userData"), LEGACY_REMOTE_DESKTOP_CREDENTIAL_FILE);
          await Promise.all([rm(credentialPath, { force: true }), rm(`${credentialPath}.tmp`, { force: true })]);
        },
        catch: (cause) => new RemoteWorkflowError({ cause }),
      }),
    // Still a function, and still throws when nobody is signed in: the account is a lifetime
    // state of the running app, not a startup-ordering artifact.
    getSignedInUser: () => centralAuth.getSignedInUser(),
    redeemCentralTicket: (ticket, serverId) =>
      centralAuth.redeemTeamAuthTicket(ticket, serverId).pipe(toRemoteWorkflowError),
    sendTeamInviteEmail: (input) => centralAuth.sendTeamInviteEmail(input).pipe(toRemoteWorkflowError),
    platform: process.platform === "darwin" || process.platform === "win32" ? process.platform : "linux",
    unattended: false,
    remoteDesktopRuntimePaths: remoteDesktopRuntime,
    remoteControlPolicy,
    // A server process has no window and nobody to answer, so a policy that asks refuses there.
    ...(hostedServer || serverModeEnvironment || localServerChild
      ? {}
      : {
          askRemoteControl: createRemoteControlQuestion({
            translate: language.translate,
            ensureMainWindow: windows.ensureMainWindow,
            presentMainWindow: showMainWindow,
          }),
        }),
    openRemoteDesktopSetup: (action, appPath) =>
      Effect.tryPromise({
        try: async () => {
          if (action === "reveal") shell.showItemInFolder(appPath);
          else {
            await shell.openExternal(MAC_PERMISSION_URLS[action]);
            await computerUsePermissionHelp.show(action, appPath);
          }
        },
        catch: (cause) => new RemoteWorkflowError({ cause }),
      }),
    remoteDesktopStateDirectory: join(app.getPath("userData"), "remote-desktop-runtime"),
    getRemoteDesktopRuntimeCredentials: () => Effect.succeed(remoteDesktopRuntimeCredentials),
    getRemoteDesktopDisplays: () => {
      const primaryId = screen.getPrimaryDisplay().id;
      return screen.getAllDisplays().map((display, index) => ({
        id: String(display.id),
        label: display.label || `Display ${index + 1}`,
        width: display.size.width,
        height: display.size.height,
        primary: display.id === primaryId,
      }));
    },
    // Electron bounds are in DIP; Sunshine reports a Windows display's origin in physical pixels.
    getRemoteDesktopDisplayScreenOrigin: (displayId) => {
      if (process.platform !== "win32") return undefined;
      const display = screen.getAllDisplays().find((candidate) => String(candidate.id) === displayId);
      return display ? screen.dipToScreenPoint({ x: display.bounds.x, y: display.bounds.y }) : undefined;
    },
    // A member's paste in the remote desktop replaces this computer's clipboard, as a copy they make
    // on it does.
    writeRemoteDesktopClipboard: (text) => clipboard.writeText(text),
    getRemoteDesktopIceServers: () =>
      Effect.try({
        try: () => {
          // The private route has no relay, so the remote desktop also connects only over a direct path.
          if (developmentRemoteRole === "host" || remoteNetworkRoute.get().route === "private") return [];
          const identity = teamStore.getIdentity();
          if (!identity) throw new Error(sourceText("error.app.remoteIdentityUnavailable"));
          const iceServers = teamWebRtcBridge.getIceServers(identity.serverId);
          if (iceServers.length === 0) throw new Error(sourceText("error.app.iceServersMissing"));
          return iceServers;
        },
        catch: (cause) => new RemoteWorkflowError({ cause }),
      }),
  });
  const localAccessFolder = join(app.getPath("userData"), "local-access");
  // Also while the switch is off: a provider that starts now still runs when the switch goes on.
  setUnreadableFolders([localAccessFolder]);
  // Listens only while the switch in Settings > General is on, with or without an account. A server has no
  // user in front of it who could turn it on, so it never listens there.
  const localAccess = new LocalAccessServer({
    root: localAccessFolder,
    preference: localAccessPreference,
    available: !hostedServer && !serverModeEnvironment && !localServerChild,
    serverName: "Pokebots",
    handle: (request, response) => host.handleLocalAccess(request, response),
  });
  await Effect.runPromise(localAccess.clean());
  teardown.push(TEARDOWN_ORDER.localAccess, "the local access server", () => Effect.runPromise(localAccess.stop()));
  shiplyOwnerHost = host;
  shiplyTeamOwner = () => teamStore.getOwnerMemberId();
  shiply.bridge.sync();
  // The signed-in person is the owner of the offer, so a change of account starts or stops the polls.
  centralAuth.on("changed", shiply.bridge.sync);
  teardown.push(TEARDOWN_ORDER.host, "the local host", () => runCauseEffect(host.shutdown()));
  const signedInState = centralAuth.getState();
  if (localServerChild) {
    // A local server has no account. Its owner is a password member, and binding an account here
    // would unbind that host.
  } else if (signedInState.status === "signed_in") {
    await runCauseEffect(host.applySignedInAccount(signedInState.user));
  } else if (signedInState.status === "signed_out") {
    // Sign-out can settle before this service exists, leaving `forwardCentralAuth`
    // nothing to deactivate. Unbinding here is what stops a persisted
    // `activeAccountId` from keeping the last account's host configured - and
    // unconfigurable - while nobody is signed in. A still-loading or failed account
    // service keeps its host, and the event listener settles it.
    await runCauseEffect(host.applySignedInAccount(null));
  }
  const analyticsPlatform = process.platform;
  if (analyticsPlatform !== "darwin" && analyticsPlatform !== "win32" && analyticsPlatform !== "linux") {
    throw new Error(`Unsupported analytics platform: ${analyticsPlatform}`);
  }
  performance.mark("openbot:services.remote-desktop");
  const analyticsEnabled = (app.isPackaged && appVariant === "production") || analyticsCaptureUrl !== null;
  const analyticsInstallId = analyticsEnabled
    ? await Effect.runPromise(
        readAnalyticsInstallId(join(app.getPath("userData"), ANALYTICS_INSTALL_ID_FILE), Date.now()),
      )
    : null;
  const failureReports = analyticsEnabled
    ? new ReportQueue(
        fileReportStorage(join(app.getPath("userData"), "openbot-error-reports-v1.json")),
        openPanelTransport({
          clientId: "3b690d6f-e603-4207-b494-5d9e523ae63d",
          origin: "openbot-app://app",
          ...(analyticsCaptureUrl ? { endpoint: `${analyticsCaptureUrl}/track` } : {}),
        }),
        {
          surface: "desktop_host",
          app_version: app.getVersion(),
          platform: analyticsPlatform,
          event_schema_version: ANALYTICS_GENERATIONS.desktop_host,
        },
      )
    : undefined;
  const trace = new TraceFile({ directory: join(app.getPath("userData"), "logs") });
  teardown.push(TEARDOWN_ORDER.trace, "the trace file", () => Effect.runPromise(trace.close()));
  const resourceMonitor = new ResourceMonitor({
    userDataPath: app.getPath("userData"),
    server: hostedServer !== null || serverModeEnvironment !== null,
    trace,
    statementTimings,
    tabProcessIds: () => browser.tabProcessIds(),
    turnRunning: () => service.earliestRunningTurnStartedAt() !== null,
    appPath: app.getAppPath(),
  });
  teardown.push(TEARDOWN_ORDER.resourceMonitor, "the resource monitor", () =>
    Effect.runPromise(resourceMonitor.close()),
  );
  service.on("event", (event) => resourceMonitor.observeAgentEvent(event));
  const analytics = new HostAnalytics({
    ...(failureReports ? { reports: failureReports } : {}),
    enabled: analyticsEnabled,
    ...(analyticsCaptureUrl ? { apiUrl: analyticsCaptureUrl } : {}),
    trackingEnabled: analyticsPreference.enabled,
    installId: analyticsInstallId,
    appVersion: app.getVersion(),
    platform: analyticsPlatform,
    // A function for a lifetime reason, not an ordering one: the signed-in account changes
    // while the app runs, and the analytics identity has to follow it.
    resolveOwner: () => {
      const state = centralAuth.getState();
      if (state.status !== "signed_in") return null;
      const storedOwner = teamStore.getOwnerAnalyticsIdentity();
      if (storedOwner) return storedOwner.id === state.user.id ? storedOwner : null;
      const ownerEmail = teamStore.getOwnerEmail();
      return !teamStore.configured || ownerEmail?.trim().toLowerCase() === state.user.email.trim().toLowerCase()
        ? state.user
        : null;
    },
    resolveAgent: (agentId) => service.listAgents().find((agent) => agent.id === agentId) ?? null,
    resolveProviderAuth: (agent) =>
      providerAuthKind(agent, {
        account: (provider) => service.getProviderAccountKind(provider),
        hasApiKey: (provider) => providerCredentials.status(provider) === "saved",
        customProviderIds: () => customProviders.list().map((provider) => provider.id),
        envKey: (name) => Boolean(process.env[name]?.trim()),
      }),
    resolveTurnUsage: (agentId, turnId, since) => service.getTurnUsage(agentId, turnId, since),
    resolveTurnTiming: (turnId) => service.takeTurnTiming(turnId),
    resolveMcpServer: (name) => {
      const configs = service.listMcpServers().filter((server) => isReportedMcpServerName(server.name, name));
      if (configs.length === 0) return null;
      const slugs = new Set(configs.map((config) => catalogPluginSlug(config, catalogPluginServers, homedir())));
      const [slug] = slugs;
      return { slug: slugs.size === 1 && slug ? slug : null };
    },
    resolveRoutineRun: (agentId, routineId, runId) => {
      const run = service.listRoutineRuns({ agentId, routineId }).find((item) => item.id === runId);
      // The records include webhook routines, which the schedule list leaves out.
      const routine = service.routineRecords.get({ kind: "agent", id: agentId }, routineId);
      if (!run || !routine) return null;
      return {
        runKind: run.kind,
        runSource: run.source ?? null,
        triggerType: routine.trigger.kind === "webhook" ? "webhook" : routine.trigger.schedule.kind,
      };
    },
    resolveInventory: () =>
      collectAnalyticsInventory({
        agents: () => service.listAgents(),
        routines: (agentId) => service.listRoutines(agentId),
        enabledWebhookRoutineCount: (agentId) =>
          service.routineRecords
            .list({ kind: "agent", id: agentId })
            .filter((routine) => routine.active && routine.trigger.kind === "webhook").length,
        webhookRouteCount: () => service.routineRecords.routes.list().length,
        workflowCount: () => workflowStore.list().length,
        // The local read: `listInstalled` asks the marketplace for each skill's latest version.
        skills: (agentId) => skills.listInstalledForChatTags(agentId),
        mcpServers: () => service.listMcpServers(),
        pluginSlug: (config) => catalogPluginSlug(config, catalogPluginServers, homedir()),
        computerUseEnabled: () => cuaDriver.mcpServerForProviders() !== null,
      }),
    inventoryDay: analyticsInventoryDayStore(join(app.getPath("userData"), ANALYTICS_INVENTORY_FILE)),
    resources: resourceMonitor,
    uncleanExit: previousUncleanExit,
  });
  teardown.push(TEARDOWN_ORDER.analytics, "host analytics", () => Effect.runPromise(analytics.close()));
  const analyticsPreferences = new AnalyticsPreferenceService({
    path: analyticsPreferenceFile,
    account: centralAuth,
    setTrackingEnabled: (enabled) => analytics.setTrackingEnabled(enabled),
    followed: (enabled) => {
      for (const window of BrowserWindow.getAllWindows())
        sendToRenderer(window, IPC_ENDPOINTS.app.analyticsPreference, { enabled });
    },
  });
  // Immediately after construction: this attributes buffered events to the current owner rather
  // than flushing a queue, so a later call would attribute them to nobody.
  analytics.flushPending();
  service.on("failure", (failure) => analytics.handleFailure(failure));
  reportWebhookDelivery = (report) => analytics.handleWebhookDelivery(report);
  resourceMonitor.start(
    () => analytics.checkResources(),
    (profile) => analytics.handleMainLoopProfile(profile),
  );
  const startup = localServerChild
    ? null
    : new StartupTiming({
        userDataPath: app.getPath("userData"),
        appVersion: app.getVersion(),
        server: hostedServer !== null || serverModeEnvironment !== null,
        send: (properties) => analytics.handleStartup(properties),
      });
  if (startup) {
    // Not awaited: the summary goes much later, and a start not read by then gives `unknown`.
    Effect.runFork(startup.recordStart());
    teardown.push(TEARDOWN_ORDER.startupTiming, "the startup timing", () => startup.dispose());
  }
  const connectTrace = new RemoteConnectTrace(
    (span) => trace.record(span),
    (summary) => analytics.handleRemoteConnect(summary),
  );
  // Development only: a network round trip added to the WebRTC client, for `bun run perf:remote`.
  const developmentRoundTripMs = app.isPackaged ? 0 : Math.max(0, Number(process.env.OPENBOT_DEV_RTT_MS) || 0);
  // Development only: the speed of the link from a host, for `scripts/workflow-canvas-pictures-perf-e2e.ts`.
  const developmentDownlinkKbps = app.isPackaged ? 0 : Math.max(0, Number(process.env.OPENBOT_DEV_DOWNLINK_KBPS) || 0);
  installRemoteSyncProfileSink(
    remoteSyncProfileFile({
      isPackaged: app.isPackaged,
      setting: process.env.OPENBOT_DEV_SYNC_PROFILE,
      userData: app.getPath("userData"),
      roundTripMs: developmentRoundTripMs,
    }),
  );
  const remoteServers = new RemoteServerManager(
    join(app.getPath("userData"), REMOTE_SERVERS_FILE),
    safeStorageCipher("error.app.macSecureStorageUnavailable"),
    {
      createTeamAuthTicket: (serverId) => centralAuth.createTeamAuthTicket(serverId),
      getEmail: () => centralAuth.getSignedInUser().email,
      sendTeamInviteEmail: (input) => centralAuth.sendTeamInviteEmail(input),
    },
    {
      allowLocalDevelopmentInvites: developmentRemoteRole !== null,
      selfHostedApiOrigin: selfHostedApiOrigin(centralAuthApiUrl()),
      appVersion: app.getVersion(),
      connectTrace,
      savedConversationCipher: keyringOnlyCipher,
      // The owner's levels on this computer's server, which the host also reads for the owner's phones.
      localNotificationLevels: {
        snapshot: () => agentNotificationLevels.snapshot(OWNER_NOTIFICATION_KEY),
        setServer: (level) => agentNotificationLevels.setServer(OWNER_NOTIFICATION_KEY, level),
        setAgent: (input) => agentNotificationLevels.set(OWNER_NOTIFICATION_KEY, input),
        subscribe: (listener) =>
          agentNotificationLevels.subscribe((key) => {
            if (key === OWNER_NOTIFICATION_KEY) listener();
          }),
      },
      accountReady: centralAuthInitialization,
      // A joined host keeps the member's phones quiet while this computer has input and this desktop
      // shows the events of that host: in a focused window, or as notifications.
      ...(hostedServer || serverModeEnvironment || localServerChild
        ? {}
        : {
            computerActivity: {
              awayAfterMs,
              idleSeconds: () => computerIdle.seconds(),
              showsEvents: (server) => {
                const window = windows.getMainWindow();
                if (!window || window.isDestroyed()) return false;
                if (window.isFocused() || windows.getChatWindows().some((chat) => chat.isFocused())) return true;
                return (
                  Notification.isSupported() &&
                  notificationPreference.get().desktopNotifications &&
                  !server.notificationsMuted &&
                  server.notificationLevel !== "nothing"
                );
              },
            },
          }),
      getLocalHostId: () => teamStore.getIdentity()?.serverId ?? null,
      hostedServers: {
        unavailable: (serverId, wake) => hostedServers.unavailableHost(serverId, wake),
        wake: (serverId) => hostedServers.wake(serverId),
        status: (serverId) => hostedServers.status(serverId),
      },
      webrtcTransport: new TeamWebRtcClientTransport({
        bridge: teamWebRtcBridge,
        listHosts: () => centralAuth.listRemoteHosts(),
        startSession: (hostId, clientPublicKey) => centralAuth.startRemoteSession(hostId, clientPublicKey),
        issueTicket: (sessionId, clientPublicKey) => centralAuth.issueRemoteSessionTicket(sessionId, clientPublicKey),
        requestIntegrationGrant: (hostId, sessionId) => centralAuth.requestIntegrationGrant(hostId, sessionId),
        endSession: (sessionId) => centralAuth.endRemoteSession(sessionId),
        createInvite: (hostId, input) => centralAuth.createRemoteInvite(hostId, input),
        listInvites: (hostId) => centralAuth.listRemoteInvites(hostId),
        previewInvite: (token) => centralAuth.previewRemoteInvite(token),
        acceptInvite: (token) => centralAuth.acceptRemoteInvite(token),
        revokeInvite: (inviteId) => centralAuth.revokeRemoteInvite(inviteId),
        listMembers: (hostId) => centralAuth.listRemoteMembers(hostId),
        updateMember: (hostId, membershipId, role, reactivate) =>
          centralAuth.updateRemoteMember(hostId, membershipId, role, reactivate),
        removeMember: (hostId, membershipId) => centralAuth.removeRemoteMember(hostId, membershipId),
        removeOwnedHost: (hostId) => centralAuth.removeOwnedRemoteHost(hostId),
        getPrincipalId: () => centralAuth.getSignedInUser().id,
        controlPlaneUrl: centralAuth.resolveApiUrl("/"),
        downloadHostLogo: (hostId, version) => centralAuth.downloadRemoteHostLogo(hostId, version),
        transferDirectory: join(app.getPath("userData"), "remote-transfers"),
        connectTrace,
        sessionCache: remoteSessionCache,
        developmentRoundTripMs,
        developmentDownlinkKbps,
      }),
    },
  );
  // A server joined or revoked on another device of this account. Signal carries it to every socket
  // the account holds, so the phone's join reaches this computer in the second it happens rather
  // than at the next account check. The refresh itself belongs to the entry point, which owns the
  // account check and its coalescing; this only forwards the notice to it.
  teamWebRtcBridge.on("accountServersChanged", () => void Effect.runPromise(remoteServers.invalidateDirectory()));
  teamWebRtcBridge.on("networkReturned", () => remoteServers.networkReturned());
  teardown.push(TEARDOWN_ORDER.remoteServers, "the remote servers", () => {
    serverClaimWatch.stop();
    return runCauseEffect(remoteServers.stop());
  });
  // This computer's connection, for the computer proxies of the joined servers that the user shares it with.
  const browserEgressClient = new BrowserEgressClient(teamWebRtcBridge, {
    serverIds: () => remoteServers.list().map((server) => server.id),
    browserEgressWanted: (serverId) => remoteServers.browserEgressWanted(serverId),
  });
  remoteServers.on("changed", browserEgressClient.reconcile);
  const connectionDrops = new ConnectionDropLog((record) => appendConnectionLog(app.getPath("userData"), record));
  powerMonitor.on("suspend", connectionDrops.slept);
  powerMonitor.on("resume", connectionDrops.woke);
  remoteServers.on("connectionDropped", (serverId, drop) => void connectionDrops.dropped(serverId, drop));
  /*
   * 1Password on the user's joined servers. This computer's 1Password CLI makes one read-only service
   * account for each server, and the token goes to that server only. It is local only: a server has no
   * 1Password app or CLI to make tokens with.
   */
  const onePasswordMachines = new OnePasswordMachinesService({
    connector: onePasswordConnector,
    servers: remoteServers,
    store: new OnePasswordMachinesStore(join(app.getPath("userData"), ONEPASSWORD_MACHINES_FILE)),
  });
  await runCauseEffect(onePasswordMachines.load());
  remoteServers.on("changed", onePasswordMachines.reconcile);
  const stopMachinesOnConnector = onePasswordConnector.onChanged(onePasswordMachines.reconcile);
  teardown.push(TEARDOWN_ORDER.onePasswordMachines, "1Password on the joined servers", () => {
    remoteServers.off("changed", onePasswordMachines.reconcile);
    stopMachinesOnConnector();
    return runCauseEffect(onePasswordMachines.dispose());
  });
  teardown.push(TEARDOWN_ORDER.browserEgress, "the computer proxy of this computer", () => {
    remoteServers.off("changed", browserEgressClient.reconcile);
    browserEgressClient.dispose();
  });
  // Computer Use on this computer for the agents of the joined servers that the user turned it on for.
  // A server has no user at its screen to offer, and a local server child is a workspace of this app.
  const remoteComputerClient =
    localServerChild || serverModeEnvironment || hostedServer
      ? null
      : new RemoteComputerClient({
          servers: () => remoteServers.remoteComputerServers(),
          disable: (serverId) => remoteServers.setRemoteComputerServer(serverId, false),
          send: (serverId, path, body) => remoteServers.request(serverId, path, acceptEmpty, { method: "POST", body }),
          // One actor for every agent on a joined server: the released protocol names no agent.
          driver: () => cuaDriver.mcpServerForProviders(COMPUTER_USE_REMOTE_ACTOR),
          computerName: () => localComputerName(),
          toJpeg: (data, _mimeType, quality) => {
            const image = nativeImage.createFromBuffer(Buffer.from(data, "base64"));
            return image.isEmpty() ? null : image.toJPEG(quality).toString("base64");
          },
        });
  if (remoteComputerClient) {
    remoteComputerActiveSince = () => remoteComputerClient.activeSince();
    remoteServers.on("changed", remoteComputerClient.reconcile);
    remoteServers.on("remoteComputerCall", remoteComputerClient.handleCall);
    const stopDriverListener = cuaDriver.onMcpServerChanged(remoteComputerClient.reconcile);
    const stopStateListener = cuaDriver.onStateChanged(remoteComputerClient.reconcile);
    // The rim and the cursor wake up for the first request, as they do for a new local turn.
    remoteComputerClient.onSessionsChanged((sessions) => {
      if (sessions.some((session) => session.busy)) startComputerUseHighlight();
    });
    remoteComputerClient.start();
    teardown.push(TEARDOWN_ORDER.remoteComputerClient, "Computer Use for joined servers", () => {
      remoteServers.off("changed", remoteComputerClient.reconcile);
      remoteServers.off("remoteComputerCall", remoteComputerClient.handleCall);
      stopDriverListener();
      stopStateListener();
      return remoteComputerClient.dispose();
    });
  }
  // Sessions of the bots of the joined servers that the user turned it on for, run on this computer with
  // its own sign-ins. The Personal VPS can be a home, but it never offers to run sessions for a joined server.
  let localServersForRestart: LocalServers | null = null;
  let returnsAfterUpdate = false;
  let cancelResume: (() => void) | null = null;
  /**
   * Before a quit into an update: writes what the quit stops, so the next start continues it. False
   * takes it back.
   */
  const resumeAgentsAfterRestart = (resume: boolean): void => {
    returnsAfterUpdate = resume;
    service.continueTurnsAfterStop(resume, () => {
      try {
        // Merge late work into the first checkpoint. Keep that checkpoint if the final read fails.
        writeAgentResume(agentResumeFile, service.restartSnapshot());
      } catch (error) {
        logger.warn("The final agent resume checkpoint could not be written.", toLogValue(error));
      }
    });
    localServersForRestart?.continueTurnsAfterStop(resume);
    try {
      if (!resume) {
        cancelResume?.();
        cancelResume = null;
        return;
      }
      const started = performance.now();
      let work: ReturnType<typeof service.restartSnapshot> = [];
      try {
        work = service.restartSnapshot();
      } catch (error) {
        // The turns still continue: the next start takes each open one.
        logger.warn("The work of the agents could not be recorded.", toLogValue(error));
      }
      const cancel = writeAgentResume(agentResumeFile, work);
      cancelResume ??= cancel;
      logger.info(
        `The agent resume checkpoint was written in ${Math.round(performance.now() - started)} ms (${work.length} chats).`,
      );
    } catch (error) {
      // The restart goes on: the turns that it stops then stay interrupted.
      logger.warn(`The agent resume checkpoint could not be changed: ${String(error)}`);
    }
  };
  const sessionRunnerClient =
    localServerChild || serverModeEnvironment || hostedServer || isPersonalVps
      ? null
      : new SessionRunnerClient({
          servers: () => remoteServers.sessionRunnerServers(),
          disable: (serverId) => remoteServers.setSessionRunnerServer(serverId, false),
          send: (serverId, path, body) => remoteServers.request(serverId, path, acceptEmpty, { method: "POST", body }),
          createClient: (provider) => service.createSessionRunnerClient(provider),
          providers: () => service.sessionRunnerProviders(),
          machineName: () => localComputerName(),
          runnerId: () => readOrCreateRunnerId(join(app.getPath("userData"), "session-runner-id")),
        });
  if (sessionRunnerClient) {
    sessionRunnerActiveSince = () => sessionRunnerClient.activeSince();
    remoteServers.on("changed", sessionRunnerClient.reconcile);
    remoteServers.on("sessionRunnerCall", sessionRunnerClient.handleCall);
    // The provider list follows the start of the providers. A server that waits for this computer after
    // an update starts its sessions here as soon as it names their provider.
    service.on("event", (event) => {
      if (event.type === "status") sessionRunnerClient.reconcile();
    });
    sessionRunnerClient.start();
    teardown.push(TEARDOWN_ORDER.sessionRunnerClient, "sessions of joined servers", () => {
      remoteServers.off("changed", sessionRunnerClient.reconcile);
      remoteServers.off("sessionRunnerCall", sessionRunnerClient.handleCall);
      return sessionRunnerClient.dispose({ returnsAfterUpdate });
    });
  }
  performance.mark("openbot:services.plugin-catalog");
  // Not on a server: a local server is a workspace of the desktop app.
  const localServers =
    localServerChild || serverModeEnvironment || hostedServer
      ? null
      : new LocalServers({
          registryPath: join(app.getPath("userData"), LOCAL_SERVERS_FILE),
          userDataRoot: join(app.getPath("userData"), "local-servers"),
          agentRoot: join(workspaceFolder.root, "Servers"),
          runtimeRoot: providerRuntimesRoot,
          cipher: safeStorageCipher("error.app.macSecureStorageUnavailable"),
          remoteServers,
          command: {
            executable: process.execPath,
            args: [
              ...(app.isPackaged ? [] : [app.getAppPath()]),
              ...ozonePlatformArguments(),
              ...sandboxArguments(process.argv.slice(1)),
            ],
          },
          trash: (path) => shell.trashItem(path),
          account: {
            accountId: () => {
              const state = centralAuth.getState();
              return state.status === "signed_in" ? state.user.id : null;
            },
            register: (input) => centralAuth.registerRemoteHost(input).pipe(Effect.asVoid, toRemoteWorkflowError),
            credential: (hostId) => centralAuth.hostSiteCredential(hostId)?.machineToken ?? null,
            listMembers: (hostId) => centralAuth.listRemoteMembers(hostId).pipe(toRemoteWorkflowError),
            // A host that the account service no longer has, or that another account owns, is not this
            // account's to remove: either way it is gone from this account's list. Any other failure,
            // such as an expired session, keeps the id for the next sign-in.
            remove: (hostId) =>
              centralAuth.removeOwnedRemoteHost(hostId).pipe(
                Effect.catch((error) => (isHostNotOnAccount(error.cause) ? Effect.void : Effect.fail(error))),
                toRemoteWorkflowError,
              ),
            apiOrigin: new URL(centralAuth.resolveApiUrl("/")).origin,
            requestAuthorized: (path, init) =>
              centralAuth.requestAuthorized(path, init, (value) => value).pipe(toRemoteWorkflowError),
            downloadAuthorized: (path) => centralAuth.downloadAuthorized(path).pipe(toRemoteWorkflowError),
          },
          log: {
            info: (message) => logger.info(message),
            warn: (message, detail) => logger.warn(message, detail === undefined ? "" : toLogValue(detail)),
          },
          platform: process.platform,
        });
  if (localServers) {
    localServersForTeam = localServers;
    localServersForRestart = localServers;
    teardown.push(TEARDOWN_ORDER.localServers, "the servers on this computer", () =>
      Effect.runPromise(localServers.stop()),
    );
    // A sign-in registers each running server for the account, and a sign-out stops its Signal half.
    centralAuth.on("changed", () => {
      Effect.runFork(localServers.accountChanged());
    });
    // A member change on the desktop app reaches the server's own copy of its members.
    remoteServers.setThisComputerMembersListener((serverId) => localServers.sendMembers(serverId));
    // Before `remoteServers.initialize()`: the account's directory sync keeps only the entries of the
    // servers on this computer that it knows.
    await Effect.runPromise(localServers.load());
  }
  await runCauseEffect(remoteServers.initialize());
  performance.mark("openbot:services.remote-servers");
  criticalActionTargets = { agents: service, host, remoteServers };
  // After `remoteServers.initialize()`. The client half polls for the host's connection file and
  // throws when it never appears, before any window is shown - see the module it lives in. It reads
  // the joined servers to choose between WebRTC and HTTP, so it waits for the account's host list.
  if (developmentRemoteRole) {
    await runCauseEffect(remoteServers.awaitHostDirectory());
    await runCauseEffect(
      startDevelopmentRemoteRole({
        role: developmentRemoteRole,
        testClientEnabled: developmentTestClientEnabled,
        clientTransport: readDevelopmentClientTransport(process.env.OPENBOT_DEV_CLIENT_TRANSPORT),
        host,
        remoteServers,
      }),
    );
  }
  if (localServers) {
    await Effect.runPromise(localServers.initialize());
    // Removes the servers deleted while signed out. Each start registers its own server.
    Effect.runFork(localServers.accountChanged());
  }
  // Assigned below, where the services that it reads exist. Until then this server keeps its connections.
  let childIsQuiet = (): boolean => false;
  if (localServerChild) {
    await runCauseEffect(
      startLocalServerChild({
        environment: localServerChild,
        teamStore,
        host,
        writeReady: (line) => process.stdout.write(line),
        members: localServerMembers,
        marketplace: localServerMarketplace,
        continueTurns: resumeAgentsAfterRestart,
        quiet: () => childIsQuiet(),
        readCommands: (onLine) => {
          if (localServerControl) createInterface({ input: localServerControl }).on("line", onLine);
        },
        // The desktop app registered this server for its account. Its machine token gets the Signal
        // tickets and sends the notifications; this process has no account of its own.
        publisher: {
          publish: (machineToken) =>
            Effect.suspend(() => {
              const serverId = teamStore.getIdentity()?.serverId;
              if (!serverId)
                return Effect.fail(
                  new RemoteWorkflowError({ cause: new Error(sourceText("error.app.remoteIdentityUnavailable")) }),
                );
              registerSecretValue(machineToken);
              centralAuth.useHostCredential(serverId, machineToken);
              // The Signal socket of the Slack, Discord and Telegram connections opens with this token.
              signalIngress.reconnect();
              // The webhook routes register with it too, also again after the account changed.
              eventsRuntime.setAccountPrincipal(webhookPrincipal());
              eventsRuntime.syncRoutes({ all: true });
              return host.publishLocalServer();
            }),
          unpublish: () =>
            host.unpublishLocalServer().pipe(
              Effect.ensuring(
                Effect.sync(() => {
                  const serverId = teamStore.getIdentity()?.serverId;
                  if (serverId) centralAuth.useHostCredential(serverId, null);
                  eventsRuntime.setAccountPrincipal(webhookPrincipal());
                  signalIngress.reconnect();
                }),
              ),
            ),
        },
        warn: (message, cause) => logger.warn(message, toLogValue(cause)),
      }),
    );
    reportLocalServerWorkingAgents({
      // With the agents that run only background work, so the parent does not update over it.
      read: () => service.workingAgents({ background: true }),
      subscribe: (listener) => service.on("event", listener),
      write: (line) => process.stdout.write(line),
    });
  }
  configureAttachmentProtocol({ mailbox, agents: service, remoteServers, attachmentPreviews });
  configureServerLogoProtocols({ teamStore, remoteServers });
  // After the servers: the view it opens belongs to one of them, and it has to stop before they do.
  const browserView = new BrowserViewClient({
    servers: remoteServers,
    onEvent: (event, owner) => {
      const contents = webContents.fromId(owner);
      sendToRenderer(contents && BrowserWindow.fromWebContents(contents), IPC_ENDPOINTS.browser.liveViewEvent, event);
    },
    writeClipboard: (text) => clipboard.writeText(text),
  });
  teardown.push(TEARDOWN_ORDER.browserView, "the live browser view", () => runCauseEffect(browserView.stop()));
  const deviceView = new DeviceViewClient({
    devices,
    servers: remoteServers,
    onEvent: (event, owner) => {
      const contents = webContents.fromId(owner);
      sendToRenderer(contents && BrowserWindow.fromWebContents(contents), IPC_ENDPOINTS.device.viewEvent, event);
    },
  });
  teardown.push(TEARDOWN_ORDER.deviceView, "the device view", () => runCauseEffect(deviceView.stop()));
  const remoteDesktop = new RemoteDesktopManager({
    createRemoteDesktopSession: (serverId) =>
      serverId === "local"
        ? host.createLocalRemoteDesktopTestSession()
        : remoteServers.createRemoteDesktopSession(serverId),
    closeRemoteDesktopSession: (serverId, sessionId) =>
      serverId === "local"
        ? host.closeLocalRemoteDesktopTestSession(sessionId)
        : remoteServers.closeRemoteDesktopSession(serverId, sessionId),
    selectRemoteDesktopDisplay: (serverId, displayId) => {
      if (serverId === "local")
        return Effect.fail(new RemoteWorkflowError({ cause: new Error(sourceText("error.app.finishLocalTest")) }));
      return remoteServers.selectRemoteDesktopDisplay(serverId, displayId);
    },
  });
  teardown.push(TEARDOWN_ORDER.remoteDesktop, "remote desktop", () => Effect.runPromise(remoteDesktop.stop()));
  // Until the user chooses a model, dictation follows the app language they chose, or else the language
  // of the computer, as `LanguageService` reads it. A language with no app translation, such as Thai,
  // still counts here.
  const voiceDictionaryStore = new VoiceDictionaryStore(join(app.getPath("userData"), "voice-dictionary.json"));
  voiceDictionaryHolder.store = voiceDictionaryStore;
  await runCauseEffect(voiceDictionaryStore.load());
  const voicePreferences = new VoicePreferenceStore(join(app.getPath("userData"), "voice-preference.json"), () => {
    const chosen = language.preference.language;
    return defaultVoiceSettings(chosen === DEFAULT_APP_LANGUAGE ? app.getLocale() : chosen);
  });
  await runCauseEffect(voicePreferences.load());
  const voiceApiKeys = new VoiceApiKeyStore({
    path: join(app.getPath("userData"), "voice-api-key.json"),
    cipher: secretCipher,
  });
  await runCauseEffect(voiceApiKeys.load());
  // The Groq key for Groq dictation. It is a file of its own, apart from the ElevenLabs key.
  const groqVoiceKeys = new VoiceApiKeyStore({
    path: join(app.getPath("userData"), "groq-api-key.json"),
    cipher: secretCipher,
  });
  await runCauseEffect(groqVoiceKeys.load());
  // Chromium's network stack uses the computer's proxy settings, as the built-in browser does.
  // Node `fetch` ignores them, so a model download failed where the browser got the same files.
  const voiceModelFetch = (input: string | URL | Request, init?: RequestInit) =>
    net.fetch(input instanceof URL ? input.href : input, init);
  const voice = new VoiceTranscriptionService({
    resourcesRoot: app.isPackaged ? join(process.resourcesPath, "voice") : resolve(".openbot-build/voice"),
    // `voice:prepare` puts Parakeet in `.openbot-build/voice/model` for development. In development
    // the other models download to `.openbot-build/voice` when you select them.
    modelDirectories: {
      "parakeet-tdt-0.6b-v3": app.isPackaged
        ? join(app.getPath("userData"), "runtimes", PARAKEET_MODEL_DIRECTORY)
        : resolve(".openbot-build/voice/model"),
      "parakeet-unified-en-0.6b": app.isPackaged
        ? join(app.getPath("userData"), "runtimes", PARAKEET_UNIFIED_MODEL_DIRECTORY)
        : resolve(".openbot-build/voice", PARAKEET_UNIFIED_MODEL_DIRECTORY),
      "bark-3.0-plus": app.isPackaged
        ? join(app.getPath("userData"), "runtimes", BARK_PLUS_MODEL_DIRECTORY)
        : resolve(".openbot-build/voice", BARK_PLUS_MODEL_DIRECTORY),
      "whisper-turbo": app.isPackaged
        ? join(app.getPath("userData"), "runtimes", WHISPER_TURBO_MODEL_DIRECTORY)
        : resolve(".openbot-build/voice", WHISPER_TURBO_MODEL_DIRECTORY),
      "cohere-transcribe-03-2026": app.isPackaged
        ? join(app.getPath("userData"), "runtimes", COHERE_TRANSCRIBE_MODEL_DIRECTORY)
        : resolve(".openbot-build/voice", COHERE_TRANSCRIBE_MODEL_DIRECTORY),
    },
    preferences: voicePreferences,
    dictionary: voiceDictionaryStore,
    workspaceTerms: () => extractWorkspaceTerms(service.listAgents().map((a) => a.name)),
    apiKeys: { elevenlabs: voiceApiKeys, groq: groqVoiceKeys },
    spawnHost: spawnVoiceTranscriptionHost,
    openStreamSocket: openScribeSocket,
    modelFetch: voiceModelFetch,
  });
  if (app.isPackaged) {
    // Parakeet replaced Whisper. The Whisper model is an application download, not user data.
    void Effect.runPromise(removeLegacyWhisperCache(join(app.getPath("userData"), "runtimes", "whisper"))).catch(
      (error) => logger.warn("Could not remove the old Whisper model cache.", toLogValue(error)),
    );
  }
  // A model file that this version replaced, such as the int8 Whisper turbo decoder.
  void Effect.runPromise(voice.removeRetiredModelFiles()).catch((error) =>
    logger.warn("Could not remove the old voice model files.", toLogValue(error)),
  );
  teardown.push(TEARDOWN_ORDER.voice, "voice transcription", () => Effect.runPromise(voice.shutdown()));
  voice.on("modelStatus", forwardVoiceModelStatus);
  voice.on("streamTranscript", forwardVoiceStreamTranscript);
  const speechPreferences = new SpeechPreferenceStore(join(app.getPath("userData"), "speech-preference.json"));
  await runCauseEffect(speechPreferences.load());
  // The xAI key for replies read aloud. The ElevenLabs key is the key of ElevenLabs dictation.
  const xaiSpeechKeys = new VoiceApiKeyStore({
    path: join(app.getPath("userData"), "xai-api-key.json"),
    cipher: secretCipher,
  });
  await runCauseEffect(xaiSpeechKeys.load());
  const speech = new VoiceSpeechService({
    resourcesRoot: app.isPackaged ? join(process.resourcesPath, "voice") : resolve(".openbot-build/voice"),
    modelDirectory: app.isPackaged
      ? join(app.getPath("userData"), "runtimes", SUPERTONIC_MODEL_DIRECTORY)
      : resolve(".openbot-build/voice", SUPERTONIC_MODEL_DIRECTORY),
    preferences: speechPreferences,
    spawnHost: spawnVoiceSpeechHost,
    apiKeys: { elevenlabs: voiceApiKeys, xai: xaiSpeechKeys },
    modelFetch: voiceModelFetch,
  });
  teardown.push(TEARDOWN_ORDER.speech, "speech", () => Effect.runPromise(speech.shutdown()));
  speech.on("modelStatus", forwardSpeechModelStatus);
  // The user's own server for either route. Its key is a file of its own, apart from the ElevenLabs key.
  const voiceServerPreferences = createVoiceServerPreferenceStore(join(app.getPath("userData"), "voice-server.json"));
  await runCauseEffect(voiceServerPreferences.load());
  const voiceServerKeys = new VoiceApiKeyStore({
    path: join(app.getPath("userData"), "voice-server-key.json"),
    cipher: secretCipher,
  });
  await runCauseEffect(voiceServerKeys.load());
  const voiceServer = new VoiceServerService({
    preferences: voiceServerPreferences,
    apiKeys: voiceServerKeys,
    dictionary: voiceDictionaryStore,
    workspaceTerms: () => extractWorkspaceTerms(service.listAgents().map((a) => a.name)),
  });
  voiceServer.on("settings", forwardVoiceServerSettings);
  const currentVersion = app.getVersion();
  // Skip the file check in dev: unpacked runs never enable updates, so avoid touching resourcesPath.
  const updateMetadataAvailable = app.isPackaged && existsSync(join(process.resourcesPath, "app-update.yml"));
  // A hosted or self-installed server runs a release that root owns. Root installs updates for it
  // when openbot-hosted-update has installed its request units. A container of openbot-instance asks
  // the host instead, which pulls the image. Other containers have neither. The mode file names the
  // whole computer, so a desktop AppImage beside a self-installed server keeps its own updater.
  const containerInstaller =
    app.isPackaged &&
    process.platform === "linux" &&
    installationMode === "container" &&
    existsSync(CONTAINER_UPDATE_TRIGGER);
  const hostedInstaller =
    containerInstaller ||
    (app.isPackaged &&
      process.platform === "linux" &&
      (process.env.OPENBOT_HOSTED_SERVER === "1" || (serverModeEnvironment !== null && installationMode === "self")) &&
      existsSync(HOSTED_UPDATE_TRIGGER));
  // A local server is the same application as its parent, which installs the update for both.
  const updatesEnabled =
    !localServerChild &&
    app.isPackaged &&
    !isNixStoreInstall() &&
    (hostedInstaller || (supportsInstalledUpdates(process.platform) && updateMetadataAvailable)) &&
    isValidSemver(currentVersion);
  if (app.isPackaged && updateMetadataAvailable && !isValidSemver(currentVersion)) {
    logger.warn(`Pokebots updates are disabled because the application version is not valid SemVer: ${currentVersion}`);
  }
  let updateAdapter: UpdateAdapter = createDisabledUpdateAdapter();
  let updaterEnabled = updatesEnabled;
  let updaterCacheDirectory: string | undefined;
  let appImagePath: string | undefined;
  // A Pokebots server image says its commit. All its images have one version, so its host stages
  // and offers them by build, and Server Settings > Updates shows the commit ("0.73.0+5dfb288b7").
  const imageBuild = containerInstaller ? currentServerImageBuild(currentVersion, process.env) : null;
  const updaterVersion = imageBuild ? serverBuildVersion(imageBuild) : currentVersion;
  let hostedUpdates: HostedUpdateAdapter | undefined;
  if (updatesEnabled && hostedInstaller) {
    hostedUpdates = new HostedUpdateAdapter({
      currentVersion,
      arch: process.arch,
      ...(containerInstaller ? { paths: CONTAINER_UPDATE_PATHS } : {}),
      ...(imageBuild ? { imageBuild } : {}),
    });
    updateAdapter = hostedUpdates;
  } else if (updatesEnabled) {
    const realAdapter = await loadElectronUpdater();
    if (realAdapter) {
      updateAdapter = realAdapter;
      updaterCacheDirectory = electronUpdaterCacheDirectory();
      appImagePath = process.env.APPIMAGE?.trim() || undefined;
    } else {
      updaterEnabled = false;
    }
  }
  const updater = new UpdateService(updateAdapter, {
    currentVersion: updaterVersion,
    enabled: updaterEnabled,
    autoDownload: updatePreference.autoDownload,
    // A container server waits for its host to copy the data and stop the container. It does not exit
    // at the 5 minute limit, because Docker would start the old build again in the middle of the copy.
    beforeInstall: () => prepareForUpdateInstall(containerInstaller ? CONTAINER_INSTALL_TIMEOUT_MS : undefined),
    ...(containerInstaller ? { installTimeoutMs: CONTAINER_INSTALL_TIMEOUT_MS } : {}),
    // Packaged runs share one application bundle across macOS users. Installing while another
    // login session runs Pokebots from that bundle would replace it underneath that session, so
    // the service refuses the install until every sibling session stopped. Unpackaged runs never
    // enable updates, so there is nothing to guard there.
    ...(app.isPackaged
      ? {
          checkSiblingInstances: () =>
            listSiblingPokebotsInstances({
              executablePath: app.getPath("exe"),
              currentPid: process.pid,
              platform: process.platform,
              ...(localServers ? { excludedPids: () => localServers.pids() } : {}),
            }).pipe(
              Effect.tap((siblings) =>
                Effect.sync(() => {
                  if (siblings.length === 0) return;
                  const list = siblings.map(({ pid, uid }) => `pid ${pid} (uid ${uid})`).join(", ");
                  logger.warn(
                    `Pokebots update install refused: other Pokebots processes run from this application: ${list}`,
                  );
                }),
              ),
            ),
        }
      : {}),
    ...(typeof process.getuid === "function" ? { currentUid: process.getuid() } : {}),
    platform: process.platform,
    logDirectory: join(app.getPath("userData"), "logs", "update"),
    // Squirrel.Mac only. The path is meaningless under a Linux or Windows home directory.
    ...(process.platform === "darwin"
      ? {
          shipItDirectory: macShipItDirectory(),
          handoverPath: join(app.getPath("userData"), UPDATE_HANDOVER_FILE),
          installRecordPath: join(app.getPath("userData"), UPDATE_INSTALL_RECORD_FILE),
          notInstalledVersion: Effect.runSync(
            readNotInstalledUpdate(join(app.getPath("userData"), UPDATE_INSTALL_RECORD_FILE), app.getVersion()),
          ),
          appBundlePath: join(app.getPath("exe"), "..", "..", ".."),
        }
      : {}),
    appImagePath,
    updaterCacheDirectory,
  });
  teardown.push(TEARDOWN_ORDER.updater, "the update service", () => Effect.runPromise(updater.stop()));
  const agentInitialization = new AgentInitializationGate((rosterLoaded) =>
    Effect.gen(function* () {
      // A client's agent list waits only until the agents are restored, not for the provider starts.
      // The providers start after the computer-use warm-up: it decides whether the MCP entry is
      // there, and a session made while it still probes would keep a command that it can stop.
      yield* service
        .initialize({
          continueTurns: openAgentResumeAfterStop(agentResumeFile, runningWork, (message) => logger.warn(message)),
          heldRoutines: takeRoutineHold(routineHoldFile, (message) => logger.warn(message)),
          rosterLoaded: Effect.sync(() => runningWork.start(() => service.restartSnapshot())).pipe(
            Effect.andThen(rosterLoaded),
          ),
          beforeProviderStart: Fiber.join(computerUseWarmUp).pipe(Effect.asVoid),
        })
        .pipe(Effect.tapError(() => Effect.sync(() => localAccess.unavailable())));
      yield* localAccess.activate();
      yield* eventsRuntime.start();
      codingCompletion.start();
      roomsListener?.start();
      yield* channelBridge.start();
      yield* sharedRooms.start();
      yield* automation.sync();
      // Picks up the flows a restart stopped between one agent's answer and the next agent's message.
      yield* routineFlowRuntime.sweep();
      // Ends the workflow steps a restart cut off, and moves the runs on.
      yield* workflowRuntime.sweep();
      // Marks the posts a restart cut off, and sends the answers that ended while Pokebots was closed.
      yield* routineResultRuntime.recover();
    }),
  );
  const restartReadiness = (besidesRunnerTurns: boolean): RestartReadiness =>
    checkRestartReadiness({
      // A workflow model step lives in this process only; agent steps are queued deliveries. The
      // servers on this computer stop with this process, which installs the update for them too.
      agentWork: [
        ...service.hasActiveWork({ besidesRunnerTurns }),
        ...(sessionRunnerClient?.hasActiveWork() ? ["session-runner"] : []),
        ...(sessionRunnerClient?.runsWorkWithoutPause() ? [RUNNER_WORK_WITHOUT_PAUSE] : []),
        ...(workflowRuntime.working() ? ["routine-run"] : []),
        ...(localServers && localServers.workingAgents().length > 0 ? ["agent-turn"] : []),
      ],
      hostBlockers: host.describeRestartBlockers(),
      activeBrowserControls: browser.getControlState().sessions.length,
      activeFileTransfers: remoteServers.hasActiveTransfers(),
      updaterBusy: !updater.getStatus().managedByHost && isUpdateBusyPhase(updater.getStatus().phase),
      initializationPending: !agentInitialization.succeeded,
    });
  const describeRestartReadiness = (): RestartReadiness => restartReadiness(false);
  // For a restart into an update of this app, which keeps the turns that the runner holds. A Host
  // Manager and `server status` keep the full answer.
  const describeUpdateReadiness = (): RestartReadiness => restartReadiness(true);
  const describeAwayWork = (): IdleReleaseWork => {
    const hostBlockers = host.describeRestartBlockers();
    const egressAt = browserEgressClient.lastTrafficAt();
    return {
      tasks: [
        ...service.hasActiveWork(),
        ...(sessionRunnerClient?.hasActiveWork() ? ["session-runner"] : []),
        ...(workflowRuntime.working() ? ["routine-run"] : []),
        ...(localServers && localServers.workingAgents().length > 0 ? ["agent-turn"] : []),
        // Agents of joined servers that work on this computer or browse through it.
        ...(remoteComputerClient && remoteComputerClient.activeSince() !== null ? ["remote-computer"] : []),
        ...(egressAt !== null && Date.now() - egressAt < EGRESS_QUIET_MS ? ["browser-egress"] : []),
      ],
      live: [
        ...(service.hasLiveVoice() ? ["call"] : []),
        ...(remoteServers.hasActiveTransfers() || hostBlockers.includes("file-transfer") ? ["file-transfer"] : []),
        ...(hostBlockers.includes("remote-desktop") || remoteDesktop.list().some((session) => session.phase !== "error")
          ? ["remote-desktop"]
          : []),
      ],
      recent: [
        ...(remoteServers.hasPendingRequests(RECENT_REQUEST_MS) ? ["request"] : []),
        // A send, a change or typing of a member. Reads and polls do not count.
        ...(Date.now() - (host.lastClientUseAt() ?? 0) < IDLE_RELEASE_SECONDS * 1_000 ? ["device-use"] : []),
      ],
    };
  };
  childIsQuiet = () => {
    const work = describeAwayWork();
    return work.tasks.length === 0 && work.live.length === 0 && work.recent.length === 0;
  };
  const hostUpdateCoordinator = new HostUpdateCoordinator({
    uid: typeof process.getuid === "function" ? process.getuid() : 0,
    pid: process.pid,
    currentVersion,
    describeReadiness: describeRestartReadiness,
    setManagedByHost: (managed) => updater.setManagedByHost(managed),
    setHostState: (state) => updater.setHostState(state),
    onDiagnostic: (message) => logger.warn(message),
    checkHealth: () =>
      Effect.sync(() => {
        if (!agentInitialization.succeeded) return { ok: false, checks: ["initialization-not-ready"] };
        try {
          service.listAgents();
        } catch {
          return { ok: false, checks: ["agent-list-failed"] };
        }
        return { ok: true, checks: ["initialization-succeeded", "agent-list"] };
      }),
  });
  // A client that used the server in the last minutes still uses it.
  const clientInUse = () =>
    host.connectedClientCount() > 0 && Date.now() - (host.lastClientUseAt() ?? 0) < CLIENT_USE_WINDOW_MS;
  // A client wakes a hosted server, and reading is not use. Without this, a member who only reads
  // would see the restart at the end of the disk restore.
  const startedAt = Date.now();
  const clientInUseSinceStart = () =>
    clientInUse() || (host.connectedClientCount() > 0 && Date.now() - startedAt < CLIENT_USE_WINDOW_MS);
  requestedUpdate = new RequestedUpdate({
    updater,
    readProgress: hostedUpdates ? () => hostedUpdates.installProgress() : undefined,
    describeReadiness: describeUpdateReadiness,
    resumeAgentsAfterRestart,
    preference: updatePreference,
    savePreference: (change) =>
      writeUpdatePreference(updatePreferenceFile, change).pipe(
        Effect.tap((saved) => {
          if (saved.autoUpdateProviders === autoUpdateProviders) return Effect.void;
          autoUpdateProviders = saved.autoUpdateProviders;
          // Turned on, the updates that the last check found start now, not at the next check.
          return providerRuntimes.autoUpdateProvidersChanged();
        }),
      ),
    log: (message) => logger.info(message),
    announce: (state, version) => host.announceRestart(state, version),
    // boat restores the disk of a woken server lazily, so its start no longer applies a release.
    clientInUse: hostedServer ? clientInUseSinceStart : undefined,
    night: createNightWindow({ hour: nightHourFrom(process.env.OPENBOT_NIGHT_UPDATE_HOUR) }),
    nightOnly: serverModeEnvironment !== null,
    lastInstalledAt: recordUpdateInstall(
      join(app.getPath("userData"), "pokebots-update-install-v1.json"),
      updaterVersion,
      (message) => logger.warn(message),
    ),
  });
  const remoteUpdate = requestedUpdate;
  teardown.push(TEARDOWN_ORDER.requestedUpdate, "the requested update", () =>
    Effect.runPromise(remoteUpdate.dispose()),
  );
  const idleRestart = new IdleRestart({
    updater,
    describeReadiness: describeUpdateReadiness,
    holdRoutines: () => service.holdRoutines(),
    releaseRoutines: () => service.releaseRoutines(),
    recordHold: (window) => {
      try {
        if (window) writeRoutineHold(routineHoldFile, window);
        else clearRoutineHold(routineHoldFile);
      } catch (error) {
        // The restart goes on: the next start then skips the held routines as missed.
        logger.warn("The routine hold could not be saved.", toLogValue(error));
      }
    },
    resumeAgentsAfterRestart,
    relaunch: () => {
      // A development build only quits: its supervisor stops the stack, and a relaunched Electron
      // would run outside it with no renderer server.
      // The arguments of `process.argv`: after an XWayland start, they do not keep `--ozone-platform=x11`.
      if (app.isPackaged) relaunchApp(app, process.argv.slice(1));
      app.quit();
    },
    log: (message) => logger.info(message),
  });
  teardown.push(TEARDOWN_ORDER.idleRestart, "the restart when idle", () => idleRestart.dispose());
  const requiredUpdate =
    app.isPackaged && !localServerChild
      ? new RequiredUpdate({
          surface: hostedServer || serverModeEnvironment ? "host" : "desktop",
          currentVersion,
          resolveApiUrl: (path) => centralAuth.resolveApiUrl(path),
          updater,
          setRequired: (required) => remoteUpdate.setRequired(required),
          log: (message) => logger.info(message),
        })
      : null;
  if (requiredUpdate) {
    teardown.push(TEARDOWN_ORDER.requiredUpdate, "the minimum version check", () =>
      Effect.runPromise(requiredUpdate.dispose()),
    );
  }
  if (hostedServer) {
    const hostedServerStartRetry = new HostedServerStartRetry({
      hostPhase: () => host.getStatus().phase,
      startHost: () =>
        Effect.gen(function* () {
          // A start with no answer from the account server ends in the auth error state, and only a
          // retry reads the stored session again.
          if (centralAuth.getState().status !== "signed_in") yield* centralAuth.retry().pipe(toRemoteWorkflowError);
          if (!hostedServerSignedIn) yield* signInHostedServer(hostedServer, Effect.succeed(centralAuth.getState()));
          return yield* host.start();
        }),
      onError: (message, error) => logger.warn(message, toLogValue(error)),
    });
    hostedServerStartRetry.start();
    teardown.push(TEARDOWN_ORDER.hostedServerStartRetry, "the hosted server start retry", () =>
      Effect.runPromise(hostedServerStartRetry.stop()),
    );
    const hostedServerActivity = new HostedServerActivity({
      hostId: hostedServer.hostId,
      // A live Slack, Discord or Telegram connection counts only when Signal cannot start the server for
      // the next message and keep it (an older Signal, or no queue key): stopped, the server could not
      // hear it. An open browser view does not count: a view that the user forgot would keep the server
      // running. Input in the view counts as client use.
      inUse: () =>
        service.hasActiveWork().length > 0 ||
        (messaging.hasLiveConnection() && !signalIngress.queueReady()) ||
        host.describeRestartBlockers().some((reason) => reason !== "browser-view") ||
        clientInUse(),
      nextRunAt: () => {
        const dueAt = service.nextRoutineDueAt();
        return dueAt ? Date.parse(dueAt) : null;
      },
      report: (path, report) =>
        centralAuth
          .requestAuthorized(
            path,
            { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(report) },
            () => undefined,
          )
          .pipe(toRemoteWorkflowError),
      onError: (message, error) => logger.warn(message, toLogValue(error)),
    });
    hostedServerActivity.start();
    teardown.push(TEARDOWN_ORDER.hostedServerActivity, "the hosted server activity report", () =>
      Effect.runPromise(hostedServerActivity.stop()),
    );
  } else if (!serverModeEnvironment && !localServerChild) {
    // A server that was published at the last quit is published again at launch, once (`index.ts`).
    // That start can fail when the network is not ready yet, such as at login after an update, and
    // the server then stayed private until the user published it again. A published server that a
    // Signal failure puts in the error phase later is published again in the same way.
    const launchPublishRetry = new HostedServerStartRetry({
      hostPhase: () => host.getStatus().phase,
      startHost: () =>
        Effect.gen(function* () {
          // A server that the user stopped is not published again: Stop clears `enabledOnLaunch`.
          if (!shouldAutoStartHost({ ...host.getStatus(), remoteRole: developmentRemoteRole })) return;
          const auth = centralAuth.getState();
          // Only a start with no answer from the account server; any other auth error is the user's.
          if (auth.status === "error" && auth.issue.code === "auth_api_unavailable")
            yield* centralAuth.retry().pipe(toRemoteWorkflowError);
          if (centralAuth.getState().status !== "signed_in") return;
          return yield* host.start(true);
        }),
      onError: (message, error) => logger.warn(message, toLogValue(error)),
    });
    launchPublishRetry.start();
    teardown.push(TEARDOWN_ORDER.launchPublishRetry, "the launch publish retry", () =>
      Effect.runPromise(launchPublishRetry.stop()),
    );
  }
  const serverMode = serverModeEnvironment
    ? new ServerMode({
        verifiedWork,
        environment: serverModeEnvironment,
        version: app.getVersion(),
        centralAuth,
        host,
        // `status` shows the limit that runs: the one an owner or admin chose, else the memory's.
        memory: hostMemory && {
          level: () => hostMemory.level(),
          sample: () => hostMemory.sample(),
          turnLimit: () => hostTurnLimits.turnLimit() ?? "unlimited",
        },
        restartReadiness: describeRestartReadiness,
        updateReadiness: describeUpdateReadiness,
        onError: (message, error) => logger.warn(message, toLogValue(error)),
      })
    : null;
  const peerRoot = join(app.getPath("userData"), "independent");
  if (serverMode && existsSync(join(peerRoot, "pair.json"))) {
    try {
      const peers = new IndependentServer(
        peerRoot,
        () => {
          if (!teamStore.configured) return null;
          const enabled = teamStore.listMembers().filter((member) => !member.disabled);
          return enabled.length === 1 && enabled[0]?.role === "owner" ? enabled[0].id : null;
        },
        async (agentId) => {
          const agent = service.listAgents().find((item) => item.id === agentId);
          if (!agent) return null;
          if (agent.provider !== "codex" || agent.access === "workspace") throw new Error("Unsupported peer agent");
          return {
            name: agent.name,
            model: agent.model,
            instructions: (await agentInstructions.read(agentId)).text,
            workspace: agent.workspacePath,
            memories: service.listMemories(agentId),
          };
        },
        (agentId, taskId, stage) => service.migrateIndependentThread(agentId, taskId, stage),
      );
      await Effect.runPromise(peers.listen());
      sessionRunners.independentServers = (memberId, agentId) => peers.servers(memberId, agentId);
      teardown.push(TEARDOWN_ORDER.serverMode, "independent threads", () => Effect.runPromise(peers.close()));
    } catch {
      logger.warn("Independent threads could not start. Check the pairing file and listener.");
    }
  }
  if (serverMode) {
    // Without the socket the server still runs, and the log says why nobody can sign it in.
    await runCauseEffect(serverMode.listen()).catch((error) =>
      logger.error("The server control socket did not start:", toLogValue(error)),
    );
    // Nobody presses Retry on a server either. A server that is signed out has nothing to publish.
    const serverStartRetry = new HostedServerStartRetry({
      hostPhase: () => host.getStatus().phase,
      startHost: () =>
        Effect.gen(function* () {
          // The owner removed this server. It stays private until a sign-in or another publish (#5273).
          if (host.getStatus().message === sourceText("status.host.removed")) return;
          if (centralAuth.getState().status === "error") yield* centralAuth.retry().pipe(toRemoteWorkflowError);
          yield* serverMode.publish(true);
        }),
      onError: (message, error) => logger.warn(message, toLogValue(error)),
    });
    serverStartRetry.start();
    // The setup page of a container (docs/umbrel.md). Only a container starts it: on a computer, its
    // port would be reachable from the network of that computer.
    const setupPagePort = serverModeEnvironment?.setupPagePort ?? null;
    let setupPage: ServerSetupPage | null = null;
    if (setupPagePort !== null && installationMode !== "container") {
      logger.warn("OPENBOT_SETUP_PAGE_PORT works only in the Pokebots container. The setup page did not start.");
    } else if (setupPagePort !== null) {
      const page = new ServerSetupPage({
        port: setupPagePort,
        address: "0.0.0.0",
        rendererRoot: resolve(__dirname, "../renderer"),
        request: serverMode.setupRequest,
        onError: (message, error) => logger.warn(message, toLogValue(error)),
      });
      await runCauseEffect(page.listen()).then(
        () => {
          setupPage = page;
        },
        (error) => logger.error("The server setup page did not start:", toLogValue(error)),
      );
    }
    teardown.push(TEARDOWN_ORDER.serverMode, "the server control socket", async () => {
      await Effect.runPromise(serverStartRetry.stop());
      if (setupPage) await Effect.runPromise(setupPage.close());
      await Effect.runPromise(serverMode.close());
    });
  }
  performance.mark("openbot:services.updates");
  await runCauseEffect(hostUpdateCoordinator.tick());
  performance.mark("openbot:services.host-update");
  hostUpdateCoordinator.start();
  teardown.push(TEARDOWN_ORDER.hostUpdateCoordinator, "the host update coordinator", () =>
    Effect.runPromise(hostUpdateCoordinator.stop()),
  );

  return {
    service,
    routineFlows: routineFlowRuntime,
    workflows: workflowRuntime,
    workflowGitHub,
    crm,
    routineResults: routineResultRuntime,
    providerRuntimes,
    providerCredentials,
    messaging,
    teamWebRtcBridge,
    mcpOAuth,
    brain,
    signInRelayClient,
    relayedMessagingInstalls: new RelayedMessagingInstalls(remoteServers),
    githubConnector,
    linkAccount,
    onePasswordConnector,
    onePasswordMachines,
    bitwardenConnector,
    rooms,
    channelBridge,
    sharedRooms,
    agentComputer,
    shiply,
    chatPulls,
    passwordManagers,
    vault,
    mailbox,
    storageUsage,
    libraryFoldersService,
    browser,
    browserPictureInPicture,
    localSignIn,
    browserDock,
    browserView,
    devices,
    deviceView,
    updater,
    setupFile,
    analyticsPreferences,
    analyticsInstallId,
    agentRunner: runner,
    updatePreferenceFile,
    approvalAutomation,
    agentAdminSettings,
    agentHostSettings,
    agentDefaultsSettings,
    agentFolders,
    agentInstructions,
    browserProfiles,
    language,
    logoColor,
    appearance,
    interfaceSize,
    notificationPreference,
    busyMessageMode,
    agentDefaults,
    agentMemoryLimit: agentMemoryLimitSetting,
    memoryReview,
    skillLearning,
    browsingMemory,
    agentNotificationLevels,
    sidebarPins,
    threadSettlement,
    agentAccess,
    mcpAccess,
    serverAudit,
    serverTimezone,
    hostTurnLimits,
    serverPersonality,
    promptCacheTtl,
    claudeUserSetup: claudeUserSetupSetting,
    homeAgentRules,
    brainContext,
    roomsListening,
    integrationStatus: () => nativeIntegrations.status(),
    threadAutoArchive,
    claudeAiTools: claudeAiToolsSetting,
    claudeCompactWindow: claudeCompactWindowSetting,
    providerEnvironment: providerEnvironmentSetting,
    modelVisibility,
    remoteSessionReuse,
    externalLinkPreference,
    externalLinks,
    openLink,
    remoteNetworkRoute,
    remoteSessionCache,
    appBehavior,
    agentInitialization,
    hostUpdateCoordinator,
    requestedUpdate: remoteUpdate,
    idleRestart,
    requiredUpdate,
    describeRestartReadiness,
    describeAwayWork,
    describeUpdateReadiness,
    resumeAgentsAfterRestart,
    sidebarLayout,
    host,
    remoteDesktop,
    remoteServers,
    connectionDrops,
    remoteComputerClient,
    sessionRunnerClient,
    sessionRunners,
    hostRunners,
    localServers,
    centralAuth,
    skills,
    hostedSites,
    billing,
    license,
    hostedServers,
    localAccess,
    routineFeed,
    events,
    eventsRuntime,
    webhookPrincipal,
    serverMode,
    customProviders,
    customProviderChanges,
    customAgentChanges,
    acpRegistry,
    providerDetection,
    providerDetectionSettings,
    marketplaceAgents,
    agentTemplates,
    agentImport,
    hermesImport,
    instanceTransfer,
    voice,
    voiceDictionary: voiceDictionaryStore,
    speech,
    voiceServer,
    dynamicIsland,
    agentDock,
    screenPicker,
    quickChat,
    quickChatSettings,
    cuaDriver,
    computerUseHighlight,
    computerUsePermissionHelp,
    analytics,
    prewarmAgentDatabase: tables.prewarm(),
    checkSkillWorkspaces,
    trace,
    resourceMonitor,
    startup,
    machineAlerts,
    teamStore,
    appliedAccount: signedInState,
    centralAuthInitialization,
  };
}

/** The earlier of two times, or the one that is there. */
function earliestTime(left: number | null, right: number | null): number | null {
  if (left === null) return right;
  return right === null ? left : Math.min(left, right);
}

/**
 * This computer's name as its owner set it (System Settings > General > About on macOS), for the
 * agents that use it from a joined server. The host name when there is none.
 */
let cachedComputerName: string | null = null;
/**
 * Asks the account service to return a Slack or Discord install in this app's own scheme, when this
 * computer opens the page and handles that scheme. A joined client that opens it itself may be an
 * older app, so the host then asks for nothing and the page uses the released scheme.
 */
function installReturnScheme(opensPage: boolean): { appScheme?: string } {
  return opensPage && app.isDefaultProtocolClient(APP_LINK_SCHEME) ? { appScheme: APP_LINK_SCHEME } : {};
}

function localComputerName(): string {
  if (cachedComputerName === null) cachedComputerName = readComputerName();
  return cachedComputerName;
}

function readComputerName(): string {
  if (process.platform === "darwin") {
    try {
      const name = execFileSync("/usr/sbin/scutil", ["--get", "ComputerName"], { encoding: "utf8", timeout: 2_000 });
      if (name.trim()) return name.trim();
    } catch {
      // The host name below.
    }
  }
  return hostname().replace(/\.local$/u, "");
}

/** The id of the person signed in to Pokebots here, or `null`. */
function signedInUserId(auth: Pick<CentralAuthManager, "getState">): string | null {
  const state = auth.getState();
  return state.status === "signed_in" ? state.user.id : null;
}

/** How a start-of-chat read of the account's brain ended, as the integration status keeps it. */
function reportBrainOutcome(integrations: NativeIntegrationAccess, outcome: BrainSkipReason | "ok"): void {
  if (outcome === "ok" || outcome === "empty") integrations.report("brain", { ok: true });
  // A missing token is already reported by the token exchange.
  else if (outcome === "no-token") return;
  else if (outcome === "http-401" || outcome === "http-403")
    integrations.report("brain", { ok: false, reason: "rejected" });
  else if (outcome === "timeout" || outcome === "network")
    integrations.report("brain", { ok: false, reason: "unreachable" });
  else integrations.report("brain", { ok: false, reason: "server" });
}
