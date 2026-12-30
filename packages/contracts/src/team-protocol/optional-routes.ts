import { ACP_REGISTRY_CODECS } from "./acp-registry-v1";
// The optional admin routes, one table. `teamSideRouteCodec` in `side-routes.ts` asks here, so every
// HTTP and WebRTC transport encodes an admin route with its frozen codec. A path that is not listed
// goes to the protocol adapter.
import type { OptionalRouteCodec } from "./admin-wire";
import { AGENT_ACCESS_CODECS } from "./agent-access-v1";
import { AGENT_ACTIVE_QUEUES_CODECS } from "./agent-active-queues-v1";
import { AGENT_ADMIN_CODECS } from "./agent-admin-v1";
import { AGENT_BACKUP_MODELS_CODECS } from "./agent-backup-models-v1";
import { AGENT_COLORS_CODECS } from "./agent-colors-v1";
import { AGENT_COMPUTER_CODECS } from "./agent-computer-v1";
import { AGENT_DEFAULTS_CODECS } from "./agent-defaults-v1";
import { AGENT_FAST_MODE_CODECS } from "./agent-fast-mode-v1";
import { AGENT_FOLDERS_CODECS } from "./agent-folders-v1";
import { AGENT_HIDDEN_CODECS } from "./agent-hidden-v1";
import { AGENT_HOST_SETTINGS_CODECS } from "./agent-host-settings-v1";
import { AGENT_IMPORT_CODECS } from "./agent-import-v1";
import { AGENT_IMPORT_V2_CODECS } from "./agent-import-v2";
import { AGENT_INSTALL_CODECS } from "./agent-install-v1";
import { AGENT_INSTRUCTIONS_CODECS } from "./agent-instructions-v1";
import { AGENT_MEMORIES_CODECS } from "./agent-memories-v1";
import { AGENT_MEMORY_LIMIT_CODECS } from "./agent-memory-limit-v1";
import { AGENT_NEW_CHAT_CODECS } from "./agent-new-chat-v1";
import { AGENT_NOTIFICATION_LEVELS_CODECS } from "./agent-notification-levels-v1";
import { AGENT_PENDING_RUNTIME_CODECS } from "./agent-pending-runtime-v1";
import { AGENT_PLAN_CARD_CODECS } from "./agent-plan-card-v1";
import { AGENT_PUBLISH_CODECS } from "./agent-publish-v1";
import { AGENT_QUEUE_TASK_CODECS } from "./agent-queue-task-v1";
import { AGENT_QUEUE_WAITS_CODECS } from "./agent-queue-waits-v1";
import { AGENT_SESSION_SETTINGS_CODECS } from "./agent-session-settings-v1";
import { AGENT_SPEED_CODECS } from "./agent-speed-v1";
import { AGENT_STEER_WAITS_CODECS } from "./agent-steer-waits-v1";
import { AGENT_TASK_LIMIT_CODECS } from "./agent-task-limit-v1";
import { AGENT_TASKS_SUMMARIES_CODECS } from "./agent-tasks-summaries-v1";
import { AGENT_TASKS_SUMMARY_CODECS } from "./agent-tasks-summary-v1";
import { AGENT_TASKS_CODECS } from "./agent-tasks-v1";
import { AGENT_THREAD_ACCOUNT_CODECS } from "./agent-thread-account-v1";
import { AGENT_THREAD_BRANCHES_CODECS } from "./agent-thread-branches-v1";
import { AGENT_THREAD_FILES_CODECS } from "./agent-thread-files-v1";
import { AGENT_THREAD_LINEAGE_CODECS } from "./agent-thread-lineage-v1";
import { AGENT_THREAD_PAGES_CODECS } from "./agent-thread-pages-v1";
import { AGENT_THREAD_PENDING_RUNTIME_CODECS } from "./agent-thread-pending-runtime-v1";
import { AGENT_THREAD_AUTO_CODECS, AGENT_THREAD_PLACEMENT_CODECS } from "./agent-thread-placement-v1";
import { AGENT_THREAD_PURPOSE_CODECS } from "./agent-thread-purpose-v1";
import { AGENT_THREAD_QUEUE_CODECS } from "./agent-thread-queue-v1";
import { AGENT_THREAD_READS_CODECS } from "./agent-thread-reads-v1";
import { AGENT_THREAD_REPLIES_CODECS } from "./agent-thread-replies-v1";
import { AGENT_THREAD_REQUESTS_CODECS } from "./agent-thread-requests-v1";
import { AGENT_THREAD_RUNTIME_CODECS } from "./agent-thread-runtime-v1";
import { AGENT_THREADS_CODECS } from "./agent-threads-v1";
import { AGENT_UPDATE_CODECS } from "./agent-update-v1";
import { AGENT_USAGE_LIMIT_CODECS } from "./agent-usage-limit-v1";
import { AGENT_WAITS_CODECS } from "./agent-waits-v1";
import { AGENT_WORKERS_CODECS } from "./agent-workers-v1";
import { ARTIFACT_REQUEST_CODECS } from "./artifact-request-v1";
import { BACKGROUND_PROCESSES_CODECS } from "./background-processes-v1";
import { BITWARDEN_CONNECTOR_CODECS } from "./bitwarden-connector-v1";
import { BRAIN_CONTEXT_CODECS } from "./brain-context-v1";
import { BRAIN_CODECS } from "./brain-v1";
import { BROWSER_COLOR_SCHEME_CODECS } from "./browser-color-scheme-v1";
import { BROWSER_PAGE_STATE_CODECS } from "./browser-page-state-v1";
import { BROWSER_PROFILES_CODECS } from "./browser-profiles-v1";
import { BROWSER_PROXIES_CODECS } from "./browser-proxies-v1";
import { BROWSER_SECRET_VAULT_CODECS } from "./browser-secret-vault-v1";
import { BROWSER_SIGN_IN_STORAGE_CODECS } from "./browser-sign-in-storage-v1";
import { BROWSER_SIGN_IN_CODECS } from "./browser-sign-in-v1";
import { BROWSER_TEACH_CODECS } from "./browser-teach-v1";
import { BROWSER_USER_CONTROL_CODECS } from "./browser-user-control-v1";
import { BROWSING_MEMORY_CODECS } from "./browsing-memory-v1";
import { CHANNEL_BRIDGE_CODECS } from "./channel-bridge-v1";
import { CHAT_COLORS_CODECS } from "./chat-colors-v1";
import { CHAT_HISTORY_CODECS } from "./chat-history-v1";
import { CLAUDE_AI_TOOLS_CODECS } from "./claude-ai-tools-v1";
import { CLAUDE_COMPACT_WINDOW_CODECS } from "./claude-compact-window-v1";
import { CLAUDE_USER_SETUP_CODECS } from "./claude-user-setup-v1";
import { COMPUTER_ACTIVITY_CODECS } from "./computer-activity-v1";
import { COMPUTER_LIVE_VIEW_CODECS } from "./computer-live-view-v1";
import { COMPUTER_MANAGEMENT_CODECS } from "./computer-management-v1";
import { CONNECTORS_CODECS } from "./connectors-v1";
import { CONTEXT_COMPACT_CODECS } from "./context-compact-v1";
import { CONTEXT_RESET_CODECS } from "./context-reset-v1";
import { CONVERSATION_FILE_SEARCH_CODECS } from "./conversation-file-search-v1";
import { CONVERSATION_UNREAD_FROM_CODECS } from "./conversation-unread-from-v1";
import { CRM_CODECS } from "./crm-v1";
import { CUSTOM_AGENTS_CODECS } from "./custom-agents-v1";
import { CUSTOM_PROVIDER_EDIT_CODECS } from "./custom-provider-edit-v1";
import { CUSTOM_PROVIDER_HARNESS_CHOICE_CODECS } from "./custom-provider-harness-choice-v1";
import { CUSTOM_PROVIDER_HARNESS_CODECS } from "./custom-provider-harness-v1";
import { DEVICE_VIEW_CODECS } from "./device-view-v1";
import { DISCORD_ACCESS_CODECS } from "./discord-access-v1";
import { EVENTS_CODECS } from "./events-v1";
import { FEEDBACK_WITHDRAW_CODECS } from "./feedback-withdraw-v1";
import { FOCUS_USE_CODECS } from "./focus-use-v1";
import { GEMINI_LIVE_CODECS } from "./gemini-live-v1";
import { GITHUB_SKILLS_CODECS } from "./github-skills-v1";
import { HERMES_IMPORT_CODECS } from "./hermes-import-v1";
import { HOME_AGENT_RULES_CODECS } from "./home-agent-rules-v1";
import { HOME_AGENT_RULES_V2_CODECS } from "./home-agent-rules-v2";
import { HOST_ADMIN_CODECS } from "./host-admin-v1";
import { HOST_APPEARANCE_CODECS } from "./host-appearance-v1";
import { HOST_KEY_ROTATION_CODECS } from "./host-key-rotation-v1";
import { HOST_MEMBER_UPDATE_CODECS } from "./host-member-update-v1";
import { HOST_PERSONALITY_CODECS } from "./host-personality-v1";
import { HOST_PROVIDER_UPDATE_CODECS } from "./host-provider-update-v1";
import { HOST_RELEASE_CODECS } from "./host-release-v1";
import { HOST_RESTART_CODECS } from "./host-restart-v1";
import { HOST_RUNNERS_CODECS } from "./host-runners-v1";
import { HOST_TIMEZONE_CODECS } from "./host-timezone-v1";
import { HOST_TURN_LIMITS_CODECS } from "./host-turn-limits-v1";
import { HOST_UPDATE_PROGRESS_CODECS } from "./host-update-progress-v1";
import { HOST_UPDATE_TIMED_CODECS } from "./host-update-timed-v1";
import { HOST_UPDATE_CODECS } from "./host-update-v1";
import { HOSTED_SITES_CODECS } from "./hosted-sites-v1";
import { INSTANCE_TRANSFER_CHUNKS_CODECS } from "./instance-transfer-chunks-v1";
import { INSTANCE_TRANSFER_FULL_COPY_CODECS } from "./instance-transfer-full-copy-v1";
import { INSTANCE_TRANSFER_CODECS } from "./instance-transfer-v1";
import { INTEGRATION_STATUS_CODECS } from "./integration-status-v1";
import { LIBRARY_FOLDERS_CODECS } from "./library-folders-v1";
import { LIVE_ACTIVITY_PUSH_CODECS } from "./live-activity-push-v1";
import { LIVE_VOICE_DRAFT_CODECS } from "./live-voice-draft-v1";
import { LIVE_VOICE_THREAD_CODECS } from "./live-voice-thread-v1";
import { LIVE_VOICE_CODECS } from "./live-voice-v1";
import { LOCAL_SERVERS_CODECS } from "./local-servers-v1";
import { MACHINE_RESOURCES_CODECS } from "./machine-resources-v1";
import { MCP_ACCESS_CODECS } from "./mcp-access-v1";
import { MCP_SIGN_IN_APP_CODECS } from "./mcp-sign-in-app-v1";
import { MCP_SIGN_IN_CODECS } from "./mcp-sign-in-v1";
import { MEMORY_REVIEW_CODECS } from "./memory-review-v1";
import { MESSAGE_DELETE_CODECS } from "./message-delete-v1";
import { MESSAGE_PINS_CODECS } from "./message-pins-v1";
import { MESSAGE_QUEUE_ONLY_CODECS } from "./message-queue-only-v1";
import { MOBILE_CONNECTION_METRICS_CODECS } from "./mobile-connection-metrics-v1";
import { MOBILE_CONNECTION_METRICS_V2_CODECS } from "./mobile-connection-metrics-v2";
import { MODEL_STEERING_CODECS } from "./model-steering-v1";
import { MODEL_VISIBILITY_CODECS } from "./model-visibility-v1";
import { ONEPASSWORD_CONNECTOR_CODECS } from "./onepassword-connector-v1";
import { PASSWORD_MANAGERS_CODECS } from "./password-managers-v1";
import { PENDING_APPROVAL_CODECS } from "./pending-approval-v1";
import { PHONE_FEEDBACK_CODECS } from "./phone-feedback-v1";
import { POKEBOTS_INTEGRATIONS_CODECS } from "./pokebots-integrations-v1";
import { PROMPT_CACHE_TTL_CODECS } from "./prompt-cache-ttl-v1";
import { PROVIDER_ACCOUNT_CODE_CODECS } from "./provider-account-code-v1";
import { PROVIDER_ACCOUNT_KEYS_CODECS } from "./provider-account-keys-v1";
import { PROVIDER_ACCOUNT_MODELS_CODECS } from "./provider-account-models-v1";
import { PROVIDER_ACCOUNT_POOL_CODECS } from "./provider-account-pool-v1";
import { PROVIDER_ACCOUNT_RELAY_CODECS } from "./provider-account-relay-v1";
import { PROVIDER_ACCOUNT_RELAY_V2_CODECS } from "./provider-account-relay-v2";
import { PROVIDER_ACCOUNTS_CODECS } from "./provider-accounts-v1";
import { PROVIDER_DEFAULT_CODECS } from "./provider-default-v1";
import { PROVIDER_DETECTION_CODECS } from "./provider-detection-v1";
import { PROVIDER_ENVIRONMENT_CODECS } from "./provider-environment-v1";
import { PROVIDER_HOST_SIGN_IN_CODECS } from "./provider-host-sign-in-v1";
import { PROVIDER_MODEL_SOURCE_CODECS } from "./provider-model-source-v1";
import { PROVIDER_SIGN_OUT_CODECS } from "./provider-sign-out-v1";
import { PROVIDER_USAGE_RESET_CODECS } from "./provider-usage-reset-v1";
import { PROVIDER_USE_CODECS } from "./provider-use-v1";
import { PROVIDERS_ADMIN_CODECS } from "./providers-v1";
import { PROVIDERS_RUNTIMES_V2_CODECS } from "./providers-v2";
import { PROVIDERS_SIGN_IN_V3_CODECS } from "./providers-v3";
import { PROVIDERS_V4_CODECS } from "./providers-v4";
import { PROVIDERS_V5_CODECS } from "./providers-v5";
import { PROVIDERS_V8_CODECS } from "./providers-v8";
import { PULLS_CODEC, PULLS_ROUTE } from "./pulls-v1";
import { PUSH_NOTIFICATION_THREADS_CODECS } from "./push-notification-threads-v1";
import { ANDROID_PUSH_NOTIFICATIONS_CODECS } from "./push-notifications-android-v1";
import { PUSH_NOTIFICATIONS_CODECS } from "./push-notifications-v1";
import { WEB_PUSH_NOTIFICATIONS_CODECS } from "./push-notifications-web-v1";
import { REMOTE_COMPUTER_USE_CODECS } from "./remote-computer-use-v1";
import { ROOMS_LISTENING_CODECS } from "./rooms-listening-v1";
import { ROOMS_CODECS } from "./rooms-v1";
import { ROUTINE_FLOW_STOP_CODECS } from "./routine-flow-stop-v1";
import { ROUTINE_FLOWS_CODECS } from "./routine-flows-v1";
import { ROUTINE_PAUSE_REASONS_CODECS } from "./routine-pause-reasons-v1";
import { ROUTINE_RECOVERY_CODECS } from "./routine-recovery-v1";
import { ROUTINE_RESULTS_CODECS } from "./routine-results-v1";
import { ROUTINE_RUN_COMMAND_CODECS } from "./routine-run-command-v1";
import { ROUTINE_RUN_PLACE_CODECS } from "./routine-run-place-v1";
import { ROUTINES_ONCE_CODECS } from "./routines-once-v1";
import { SERVER_AUDIT_CODECS } from "./server-audit-v1";
import { SERVER_SAFE_MODE_CODECS } from "./server-safe-mode-v1";
import { SESSION_RUNNER_PAUSE_CODECS } from "./session-runner-pause-v1";
import { SESSION_RUNNER_CODECS } from "./session-runner-v1";
import { SESSION_RUNNER_V2_CODECS } from "./session-runner-v2";
import { SHARED_ROOMS_CODECS } from "./shared-rooms-v1";
import { SHARED_TABLES_CODECS } from "./shared-tables-v1";
import { SHIPLY_CODECS } from "./shiply-v1";
import { SIDE_QUESTION_CODECS } from "./side-question-v1";
import { SIDEBAR_FOLDERS_CODECS } from "./sidebar-folders-v1";
import { SIDEBAR_PINS_CODECS } from "./sidebar-pins-v1";
import { SIGN_IN_RELAY_DEEP_LINK_CODECS } from "./sign-in-relay-deep-link-v1";
import { SIGN_IN_RELAY_CODECS } from "./sign-in-relay-v1";
import { SKILL_LEARNING_CODECS } from "./skill-learning-v1";
import { SKILLS_ADMIN_CODECS } from "./skills-admin-v1";
import { STORAGE_CHANNEL_CODECS } from "./storage-channel-v1";
import { STORAGE_DISK_CODECS } from "./storage-disk-v1";
import { STORAGE_USER_FILES_CODECS } from "./storage-user-files-v1";
import { THREAD_AUTO_ARCHIVE_CODECS } from "./thread-auto-archive-v1";
import { THREAD_MESSAGE_SEARCH_CODECS } from "./thread-message-search-v1";
import { THREAD_SETTLEMENT_CODECS } from "./thread-settlement-v1";
import { USAGE_CREDITS_CODECS } from "./usage-credits-v1";
import { VAULT_IMPORT_CODECS } from "./vault-import-v1";
import { VAULT_CODECS } from "./vault-v1";
import { VAULT_V2_CODECS } from "./vault-v2";
import { VAULT_V3_CODECS } from "./vault-v3";
import { VAULT_V4_CODECS } from "./vault-v4";
import { VOICE_DICTIONARY_CODECS } from "./voice-dictionary-v1";
import { WEBHOOK_AGENT_SECRET_CODECS } from "./webhook-agent-secret-v1";
import { WEBHOOK_SENDER_SECRET_CODECS } from "./webhook-sender-secret-v1";
import { WEBHOOK_TESTS_CODECS } from "./webhook-tests-v1";
import { WHATSAPP_CONNECTOR_CODECS } from "./whatsapp-connector-v1";
import { WHATSAPP_STATUS_REACTIONS_CODECS } from "./whatsapp-status-reactions-v1";
import { WHATSAPP_WORKING_MESSAGE_CODECS } from "./whatsapp-working-message-v1";
import { WORKFLOWS_GITHUB_CODECS } from "./workflows-github-v1";
import { WORKFLOWS_HIGGSFIELD_CODECS } from "./workflows-higgsfield-v1";
import { WORKFLOWS_MEDIA_CATALOG_CODECS } from "./workflows-media-catalog-v1";
import { WORKFLOWS_MEDIA_CODECS } from "./workflows-media-v1";
import { WORKFLOWS_SUNRA_CODECS } from "./workflows-sunra-v1";
import { WORKFLOWS_CODECS } from "./workflows-v1";
import { WORKSPACE_BOOTSTRAP_CODECS } from "./workspace-bootstrap-v1";
import { WORKSPACE_DIRECTORY_CODECS } from "./workspace-directory-v1";

export type { OptionalRouteCodec } from "./admin-wire";

const CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  ...BRAIN_CODECS,
  ...AGENT_ADMIN_CODECS,
  ...SHIPLY_CODECS,
  [PULLS_ROUTE, PULLS_CODEC],
  ...AGENT_MEMORIES_CODECS,
  ...SKILLS_ADMIN_CODECS,
  ...SHARED_TABLES_CODECS,
  ...AGENT_INSTALL_CODECS,
  ...AGENT_UPDATE_CODECS,
  ...PROVIDERS_ADMIN_CODECS,
  ...PROVIDERS_RUNTIMES_V2_CODECS,
  ...PROVIDERS_SIGN_IN_V3_CODECS,
  ...PROVIDERS_V4_CODECS,
  ...PROVIDERS_V5_CODECS,
  ...PROVIDERS_V8_CODECS,
  ...CUSTOM_PROVIDER_HARNESS_CODECS,
  ...CUSTOM_PROVIDER_EDIT_CODECS,
  ...CUSTOM_PROVIDER_HARNESS_CHOICE_CODECS,
  ...FEEDBACK_WITHDRAW_CODECS,
  ...CUSTOM_AGENTS_CODECS,
  ...AGENT_SESSION_SETTINGS_CODECS,
  ...ACP_REGISTRY_CODECS,
  ...HOST_ADMIN_CODECS,
  ...HOST_UPDATE_CODECS,
  ...HOST_TIMEZONE_CODECS,
  ...HOST_TURN_LIMITS_CODECS,
  ...HOST_PERSONALITY_CODECS,
  ...HOST_KEY_ROTATION_CODECS,
  ...LOCAL_SERVERS_CODECS,
  ...AGENT_MEMORY_LIMIT_CODECS,
  ...MEMORY_REVIEW_CODECS,
  ...SKILL_LEARNING_CODECS,
  ...BROWSING_MEMORY_CODECS,
  ...PROMPT_CACHE_TTL_CODECS,
  ...MOBILE_CONNECTION_METRICS_CODECS,
  ...MOBILE_CONNECTION_METRICS_V2_CODECS,
  ...MODEL_STEERING_CODECS,
  ...PROVIDER_MODEL_SOURCE_CODECS,
  ...MODEL_VISIBILITY_CODECS,
  ...SERVER_AUDIT_CODECS,
  ...PROVIDER_DEFAULT_CODECS,
  ...DISCORD_ACCESS_CODECS,
  ...HOST_RELEASE_CODECS,
  ...HOST_PROVIDER_UPDATE_CODECS,
  ...HOST_RESTART_CODECS,
  ...SERVER_SAFE_MODE_CODECS,
  ...HOST_APPEARANCE_CODECS,
  ...HOST_MEMBER_UPDATE_CODECS,
  ...HOST_UPDATE_TIMED_CODECS,
  ...HOST_UPDATE_PROGRESS_CODECS,
  ...HOST_RUNNERS_CODECS,
  ...CONTEXT_RESET_CODECS,
  ...EVENTS_CODECS,
  ...AGENT_IMPORT_CODECS,
  ...AGENT_IMPORT_V2_CODECS,
  ...INSTANCE_TRANSFER_CODECS,
  ...AGENT_PUBLISH_CODECS,
  ...LIVE_ACTIVITY_PUSH_CODECS,
  ...PUSH_NOTIFICATIONS_CODECS,
  ...ANDROID_PUSH_NOTIFICATIONS_CODECS,
  ...WEB_PUSH_NOTIFICATIONS_CODECS,
  ...PUSH_NOTIFICATION_THREADS_CODECS,
  ...HOSTED_SITES_CODECS,
  ...WORKSPACE_DIRECTORY_CODECS,
  ...AGENT_HOST_SETTINGS_CODECS,
  ...AGENT_BACKUP_MODELS_CODECS,
  ...AGENT_TASK_LIMIT_CODECS,
  ...AGENT_NEW_CHAT_CODECS,
  ...AGENT_FOLDERS_CODECS,
  ...AGENT_FAST_MODE_CODECS,
  ...AGENT_SPEED_CODECS,
  ...CONTEXT_COMPACT_CODECS,
  ...AGENT_INSTRUCTIONS_CODECS,
  ...MCP_SIGN_IN_CODECS,
  ...PROVIDER_HOST_SIGN_IN_CODECS,
  ...MCP_SIGN_IN_APP_CODECS,
  ...SIGN_IN_RELAY_CODECS,
  ...SIGN_IN_RELAY_DEEP_LINK_CODECS,
  ...FOCUS_USE_CODECS,
  ...COMPUTER_ACTIVITY_CODECS,
  ...CONNECTORS_CODECS,
  ...CONVERSATION_FILE_SEARCH_CODECS,
  ...THREAD_MESSAGE_SEARCH_CODECS,
  ...BACKGROUND_PROCESSES_CODECS,
  ...PROVIDER_USE_CODECS,
  ...ROUTINES_ONCE_CODECS,
  ...ROUTINE_RUN_COMMAND_CODECS,
  ...CLAUDE_USER_SETUP_CODECS,
  ...BRAIN_CONTEXT_CODECS,
  ...ROOMS_LISTENING_CODECS,
  ...INTEGRATION_STATUS_CODECS,
  ...CHANNEL_BRIDGE_CODECS,
  ...SHARED_ROOMS_CODECS,
  ...HOME_AGENT_RULES_CODECS,
  ...HOME_AGENT_RULES_V2_CODECS,
  ...THREAD_AUTO_ARCHIVE_CODECS,
  ...CLAUDE_AI_TOOLS_CODECS,
  ...ARTIFACT_REQUEST_CODECS,
  ...MESSAGE_QUEUE_ONLY_CODECS,
  ...CLAUDE_COMPACT_WINDOW_CODECS,
  ...PROVIDER_ENVIRONMENT_CODECS,
  ...PROVIDER_ACCOUNT_MODELS_CODECS,
  ...PROVIDER_ACCOUNT_POOL_CODECS,
  ...PROVIDER_ACCOUNT_KEYS_CODECS,
  ...PROVIDER_ACCOUNT_CODE_CODECS,
  ...GITHUB_SKILLS_CODECS,
  ...AGENT_THREAD_QUEUE_CODECS,
  ...AGENT_WORKERS_CODECS,
  ...AGENT_THREAD_LINEAGE_CODECS,
  ...AGENT_THREAD_REQUESTS_CODECS,
  ...AGENT_ACTIVE_QUEUES_CODECS,
  ...AGENT_QUEUE_WAITS_CODECS,
  ...AGENT_STEER_WAITS_CODECS,
  ...AGENT_USAGE_LIMIT_CODECS,
  ...AGENT_PENDING_RUNTIME_CODECS,
  ...HERMES_IMPORT_CODECS,
  ...PROVIDER_DETECTION_CODECS,
  ...AGENT_QUEUE_TASK_CODECS,
  ...AGENT_WAITS_CODECS,
  ...PENDING_APPROVAL_CODECS,
  ...PHONE_FEEDBACK_CODECS,
  ...MESSAGE_PINS_CODECS,
  ...ROUTINE_FLOWS_CODECS,
  ...ROUTINE_FLOW_STOP_CODECS,
  ...ROUTINE_RECOVERY_CODECS,
  ...ROUTINE_RUN_PLACE_CODECS,
  ...ROUTINE_PAUSE_REASONS_CODECS,
  ...ROUTINE_RESULTS_CODECS,
  ...WEBHOOK_TESTS_CODECS,
  ...WEBHOOK_SENDER_SECRET_CODECS,
  ...WEBHOOK_AGENT_SECRET_CODECS,
  ...STORAGE_DISK_CODECS,
  ...STORAGE_USER_FILES_CODECS,
  ...STORAGE_CHANNEL_CODECS,
  ...MACHINE_RESOURCES_CODECS,
  ...REMOTE_COMPUTER_USE_CODECS,
  ...PROVIDER_ACCOUNTS_CODECS,
  ...PROVIDER_ACCOUNT_RELAY_CODECS,
  ...PROVIDER_ACCOUNT_RELAY_V2_CODECS,
  ...PROVIDER_USAGE_RESET_CODECS,
  ...USAGE_CREDITS_CODECS,
  ...PROVIDER_SIGN_OUT_CODECS,
  ...ONEPASSWORD_CONNECTOR_CODECS,
  ...BITWARDEN_CONNECTOR_CODECS,
  ...AGENT_COMPUTER_CODECS,
  ...COMPUTER_MANAGEMENT_CODECS,
  ...COMPUTER_LIVE_VIEW_CODECS,
  ...DEVICE_VIEW_CODECS,
  ...ROOMS_CODECS,
  ...POKEBOTS_INTEGRATIONS_CODECS,
  ...BROWSER_COLOR_SCHEME_CODECS,
  ...AGENT_ACCESS_CODECS,
  ...MCP_ACCESS_CODECS,
  ...AGENT_HIDDEN_CODECS,
  ...AGENT_COLORS_CODECS,
  ...CHAT_COLORS_CODECS,
  ...WHATSAPP_CONNECTOR_CODECS,
  ...WHATSAPP_WORKING_MESSAGE_CODECS,
  ...WHATSAPP_STATUS_REACTIONS_CODECS,
  ...MESSAGE_DELETE_CODECS,
  ...CHAT_HISTORY_CODECS,
  ...CONVERSATION_UNREAD_FROM_CODECS,
  ...PASSWORD_MANAGERS_CODECS,
  ...BROWSER_PROXIES_CODECS,
  ...AGENT_NOTIFICATION_LEVELS_CODECS,
  ...SIDEBAR_PINS_CODECS,
  ...AGENT_PLAN_CARD_CODECS,
  ...AGENT_DEFAULTS_CODECS,
  ...BROWSER_USER_CONTROL_CODECS,
  ...BROWSER_TEACH_CODECS,
  ...BROWSER_PAGE_STATE_CODECS,
  ...BROWSER_SIGN_IN_CODECS,
  ...BROWSER_SIGN_IN_STORAGE_CODECS,
  ...AGENT_TASKS_CODECS,
  ...AGENT_THREADS_CODECS,
  ...AGENT_THREAD_READS_CODECS,
  ...AGENT_THREAD_FILES_CODECS,
  ...AGENT_THREAD_REPLIES_CODECS,
  ...AGENT_THREAD_BRANCHES_CODECS,
  ...AGENT_THREAD_PAGES_CODECS,
  ...SIDE_QUESTION_CODECS,
  ...LIVE_VOICE_CODECS,
  ...LIVE_VOICE_DRAFT_CODECS,
  ...LIVE_VOICE_THREAD_CODECS,
  ...AGENT_THREAD_RUNTIME_CODECS,
  ...AGENT_THREAD_PENDING_RUNTIME_CODECS,
  ...AGENT_THREAD_ACCOUNT_CODECS,
  ...AGENT_THREAD_PLACEMENT_CODECS,
  ...AGENT_THREAD_AUTO_CODECS,
  ...AGENT_THREAD_PURPOSE_CODECS,
  ...SESSION_RUNNER_CODECS,
  ...SESSION_RUNNER_V2_CODECS,
  ...SESSION_RUNNER_PAUSE_CODECS,
  ...GEMINI_LIVE_CODECS,
  ...BROWSER_PROFILES_CODECS,
  ...WORKFLOWS_CODECS,
  ...CRM_CODECS,
  ...WORKFLOWS_GITHUB_CODECS,
  ...WORKFLOWS_MEDIA_CODECS,
  ...WORKFLOWS_SUNRA_CODECS,
  ...WORKFLOWS_HIGGSFIELD_CODECS,
  ...WORKFLOWS_MEDIA_CATALOG_CODECS,
  ...SIDEBAR_FOLDERS_CODECS,
  ...LIBRARY_FOLDERS_CODECS,
  ...VAULT_CODECS,
  ...BROWSER_SECRET_VAULT_CODECS,
  ...VAULT_IMPORT_CODECS,
  ...VAULT_V2_CODECS,
  ...VAULT_V3_CODECS,
  ...VAULT_V4_CODECS,
  ...INSTANCE_TRANSFER_CHUNKS_CODECS,
  ...INSTANCE_TRANSFER_FULL_COPY_CODECS,
  ...VOICE_DICTIONARY_CODECS,
  ...THREAD_SETTLEMENT_CODECS,
  ...AGENT_TASKS_SUMMARY_CODECS,
  ...AGENT_TASKS_SUMMARIES_CODECS,
  ...WORKSPACE_BOOTSTRAP_CODECS,
]);

export function optionalRouteCodec(path: string): OptionalRouteCodec | undefined {
  return CODECS.get(new URL(path, "http://openbot.invalid").pathname);
}
