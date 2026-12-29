import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import { ACP_REGISTRY_ROUTES } from "@pokebots/contracts/team-protocol/acp-registry-v1";
import { AGENT_FAST_MODE_ROUTES } from "@pokebots/contracts/team-protocol/agent-fast-mode-v1";
import {
  AGENT_MEMORIES_PAGE_ROUTE,
  AGENT_MEMORY_SELECTION_PAGE_ROUTE,
} from "@pokebots/contracts/team-protocol/agent-memories-v1";
import { AGENT_SPEED_ROUTES } from "@pokebots/contracts/team-protocol/agent-speed-v1";
import { AGENT_TASKS_SUMMARIES_ROUTES } from "@pokebots/contracts/team-protocol/agent-tasks-summaries-v1";
import { AGENT_TASKS_SUMMARY_ROUTES } from "@pokebots/contracts/team-protocol/agent-tasks-summary-v1";
import { AGENT_TASKS_ROUTES } from "@pokebots/contracts/team-protocol/agent-tasks-v1";
import { AGENT_THREAD_ACCOUNT_ROUTES } from "@pokebots/contracts/team-protocol/agent-thread-account-v1";
import { AGENT_THREAD_BRANCHES_ROUTES } from "@pokebots/contracts/team-protocol/agent-thread-branches-v1";
import { AGENT_THREAD_LINEAGE_ROUTES } from "@pokebots/contracts/team-protocol/agent-thread-lineage-v1";
import { AGENT_THREAD_PAGES_ROUTES } from "@pokebots/contracts/team-protocol/agent-thread-pages-v1";
import {
  AGENT_THREAD_AUTO_ROUTES,
  AGENT_THREAD_PLACEMENT_ROUTES,
} from "@pokebots/contracts/team-protocol/agent-thread-placement-v1";
import { AGENT_THREAD_PURPOSE_ROUTES } from "@pokebots/contracts/team-protocol/agent-thread-purpose-v1";
import { AGENT_THREAD_QUEUE_ROUTES } from "@pokebots/contracts/team-protocol/agent-thread-queue-v1";
import { AGENT_THREAD_REQUESTS_ROUTES } from "@pokebots/contracts/team-protocol/agent-thread-requests-v1";
import { AGENT_THREAD_RUNTIME_ROUTES } from "@pokebots/contracts/team-protocol/agent-thread-runtime-v1";
import { AGENT_WORKERS_ROUTES } from "@pokebots/contracts/team-protocol/agent-workers-v1";
import { BROWSER_PROFILES_ROUTES } from "@pokebots/contracts/team-protocol/browser-profiles-v1";
import { BROWSER_PROXIES_ROUTES } from "@pokebots/contracts/team-protocol/browser-proxies-v1";
import { CHANNEL_PICTURE_ROUTES } from "@pokebots/contracts/team-protocol/channel-picture-v1";
import { CHANNEL_ROUTES } from "@pokebots/contracts/team-protocol/channels-v1";
import { CONVERSATION_FILE_SEARCH_ROUTES } from "@pokebots/contracts/team-protocol/conversation-file-search-v1";
import { isConversationPreviewPath } from "@pokebots/contracts/team-protocol/conversation-preview-v1";
import { INSTANCE_TRANSFER_CHUNKS_ROUTES } from "@pokebots/contracts/team-protocol/instance-transfer-chunks-v1";
import { INSTANCE_TRANSFER_FULL_COPY_ROUTES } from "@pokebots/contracts/team-protocol/instance-transfer-full-copy-v1";
import { INSTANCE_TRANSFER_ROUTES } from "@pokebots/contracts/team-protocol/instance-transfer-v1";
import { MACHINE_RESOURCES_ROUTES } from "@pokebots/contracts/team-protocol/machine-resources-v1";
import { MESSAGE_PINS_ROUTES } from "@pokebots/contracts/team-protocol/message-pins-v1";
import { MODEL_STEERING_ROUTES } from "@pokebots/contracts/team-protocol/model-steering-v1";
import { MODEL_VISIBILITY_ROUTES } from "@pokebots/contracts/team-protocol/model-visibility-v1";
import { PROVIDER_ACCOUNT_MODELS_ROUTES } from "@pokebots/contracts/team-protocol/provider-account-models-v1";
import { PROVIDER_ACCOUNTS_ROUTES } from "@pokebots/contracts/team-protocol/provider-accounts-v1";
import { PROVIDER_DETECTION_ROUTES } from "@pokebots/contracts/team-protocol/provider-detection-v1";
import { PROVIDER_MODEL_SOURCE_ROUTES } from "@pokebots/contracts/team-protocol/provider-model-source-v1";
import { ROUTINE_PAUSE_REASONS_ROUTES } from "@pokebots/contracts/team-protocol/routine-pause-reasons-v1";
import { ROUTINE_RUN_PLACE_ROUTES } from "@pokebots/contracts/team-protocol/routine-run-place-v1";
import { ROUTINES_ONCE_ROUTES } from "@pokebots/contracts/team-protocol/routines-once-v1";
import { RPC_BULK_CAPABILITY } from "@pokebots/contracts/team-protocol/rpc-bulk-v1";
import { SERVER_AUDIT_ROUTES } from "@pokebots/contracts/team-protocol/server-audit-v1";
import { SESSION_RUNNER_V2_ROUTES } from "@pokebots/contracts/team-protocol/session-runner-v2";
import { STORAGE_CHANNEL_ROUTES } from "@pokebots/contracts/team-protocol/storage-channel-v1";
import { STORAGE_DISK_ROUTES } from "@pokebots/contracts/team-protocol/storage-disk-v1";
import { STORAGE_USER_FILES_ROUTES } from "@pokebots/contracts/team-protocol/storage-user-files-v1";
import { STORAGE_ROUTES } from "@pokebots/contracts/team-protocol/storage-v1";
import { THREAD_MESSAGE_SEARCH_ROUTES } from "@pokebots/contracts/team-protocol/thread-message-search-v1";
import { USAGE_CREDITS_ROUTES } from "@pokebots/contracts/team-protocol/usage-credits-v1";
import { WORKFLOWS_GITHUB_ROUTES } from "@pokebots/contracts/team-protocol/workflows-github-v1";
import { WORKFLOWS_MEDIA_CATALOG_ROUTES } from "@pokebots/contracts/team-protocol/workflows-media-catalog-v1";
import { WORKSPACE_DIRECTORY_ROUTES } from "@pokebots/contracts/team-protocol/workspace-directory-v1";

/** Ordered WebRTC RPC data channels used for interactive (`rpc`) and heavy/bulk (`rpc-bulk`) requests. */
export type RpcChannelLane = "rpc" | "rpc-bulk";

const BULK_GET_PATHS: ReadonlySet<string> = new Set([
  TEAM_API_ROUTES.agents.models,
  TEAM_API_ROUTES.messages.search,
  TEAM_API_ROUTES.analytics,
  TEAM_API_ROUTES.agents.usage,
  TEAM_API_ROUTES.sharedFiles,
  TEAM_API_ROUTES.workspaceFiles,
  CHANNEL_PICTURE_ROUTES.image,
]);

const BULK_GET_PATTERNS: readonly RegExp[] = [
  // Conversation snapshots & pagination (explicitly excludes /conversation/read and /conversation/unread).
  /^\/v1\/agents\/[^/]+\/conversation(?:-page)?$/u,
  // Direct-message conversation snapshots & pagination (explicitly excludes /read).
  /^\/v1\/direct\/conversations\/[^/]+(?:\/page)?$/u,
  // Analytics, usage breakdowns, avatars, memories, and routine definitions/run history.
  /^\/v1\/agents\/[^/]+\/(?:analytics|usage|avatar|memories|routines|routines\/[^/]+\/runs)$/u,
  // Attachment metadata/downloads, previews, posters and parts (never DELETE or POST upload).
  /^\/v1\/attachments\/[^/]+(?:\/(?:preview|poster|bytes))?$/u,
];

const BULK_POST_PATHS: ReadonlySet<string> = new Set([
  // Conversation & thread history loads
  AGENT_THREAD_PAGES_ROUTES.readOlder,
  AGENT_THREAD_BRANCHES_ROUTES.list,
  AGENT_TASKS_ROUTES.read,
  AGENT_TASKS_ROUTES.list,
  AGENT_TASKS_SUMMARY_ROUTES.summary,
  AGENT_TASKS_SUMMARIES_ROUTES.list,
  AGENT_WORKERS_ROUTES.list,
  AGENT_THREAD_LINEAGE_ROUTES.list,
  AGENT_THREAD_PURPOSE_ROUTES.list,
  AGENT_THREAD_REQUESTS_ROUTES.list,
  AGENT_THREAD_RUNTIME_ROUTES.list,
  AGENT_THREAD_ACCOUNT_ROUTES.list,
  AGENT_THREAD_QUEUE_ROUTES.list,
  AGENT_THREAD_PLACEMENT_ROUTES.machines,
  SESSION_RUNNER_V2_ROUTES.machinesV2,
  AGENT_THREAD_PLACEMENT_ROUTES.list,
  AGENT_THREAD_AUTO_ROUTES.list,
  ROUTINE_RUN_PLACE_ROUTES.list,
  ROUTINE_PAUSE_REASONS_ROUTES.list,
  ROUTINES_ONCE_ROUTES.list,
  BROWSER_PROFILES_ROUTES.list,
  BROWSER_PROFILES_ROUTES.agent,
  BROWSER_PROFILES_ROUTES.tabs,
  BROWSER_PROXIES_ROUTES.list,
  CHANNEL_ROUTES.read,
  MESSAGE_PINS_ROUTES.readThread,
  AGENT_MEMORIES_PAGE_ROUTE,
  AGENT_MEMORY_SELECTION_PAGE_ROUTE,
  // Model & catalog discovery
  PROVIDER_MODEL_SOURCE_ROUTES.list,
  PROVIDER_ACCOUNT_MODELS_ROUTES.list,
  AGENT_FAST_MODE_ROUTES.models,
  AGENT_SPEED_ROUTES.models,
  MODEL_VISIBILITY_ROUTES.listing,
  MODEL_STEERING_ROUTES.list,
  PROVIDER_DETECTION_ROUTES.discoverModels,
  PROVIDER_DETECTION_ROUTES.scanModelServers,
  PROVIDER_DETECTION_ROUTES.scanAgents,
  WORKFLOWS_MEDIA_CATALOG_ROUTES.catalog,
  WORKFLOWS_GITHUB_ROUTES.catalog,
  WORKFLOWS_GITHUB_ROUTES.history,
  // Search
  THREAD_MESSAGE_SEARCH_ROUTES.search,
  CONVERSATION_FILE_SEARCH_ROUTES.search,
  ACP_REGISTRY_ROUTES.search,
  // Storage usage, disk diagnostics, audit, credits
  STORAGE_ROUTES.usage,
  STORAGE_CHANNEL_ROUTES.files,
  STORAGE_DISK_ROUTES.disk,
  STORAGE_USER_FILES_ROUTES.disk,
  SERVER_AUDIT_ROUTES.read,
  MACHINE_RESOURCES_ROUTES.metrics,
  USAGE_CREDITS_ROUTES.list,
  PROVIDER_ACCOUNTS_ROUTES.usage,
  // Exports & workspace directory listings
  INSTANCE_TRANSFER_ROUTES.export,
  INSTANCE_TRANSFER_CHUNKS_ROUTES.exportBegin,
  INSTANCE_TRANSFER_CHUNKS_ROUTES.exportChunk,
  INSTANCE_TRANSFER_CHUNKS_ROUTES.exportDone,
  INSTANCE_TRANSFER_FULL_COPY_ROUTES.exportBegin,
  WORKSPACE_DIRECTORY_ROUTES.list,
]);

function routePathname(path: string): string {
  const trimmed = path.trim();
  try {
    return new URL(trimmed, "http://openbot.invalid").pathname;
  } catch {
    return trimmed.split(/[?#]/u, 1)[0] ?? trimmed;
  }
}

/**
 * Classifies whether a Team API RPC request belongs on the secondary `rpc-bulk` channel when
 * negotiated.
 *
 * Interactive control calls (auth, compatibility, status, agent listing, message sending, queueing,
 * interrupts, read marks, approvals, thread mutations, and settings writes) always stay on `rpc` so
 * they never wait behind large history payloads or slow model/search/storage queries.
 */
export function isBulkRpcPath(path: string, method = "GET"): boolean {
  const verb = method.toUpperCase();
  const pathname = routePathname(path);
  if (verb === "GET") {
    // A preview is small, and the reader waits for it: it must not queue behind the full page.
    if (isConversationPreviewPath(path)) return false;
    return BULK_GET_PATHS.has(pathname) || BULK_GET_PATTERNS.some((pattern) => pattern.test(pathname));
  }
  if (verb === "POST") {
    return BULK_POST_PATHS.has(pathname);
  }
  return false;
}

/**
 * Picks `"rpc-bulk"` only when the request is classified as bulk, the host advertised
 * `RPC_BULK_CAPABILITY`, and the `rpc-bulk` channel is currently open; otherwise falls back to
 * `"rpc"`.
 */
export function selectRpcChannel(options: {
  path: string;
  method?: string;
  hostCapabilities?: readonly string[] | ReadonlySet<string>;
  rpcBulkOpen: boolean;
}): RpcChannelLane {
  if (!options.rpcBulkOpen || !options.hostCapabilities) return "rpc";
  const supportsBulk = Array.isArray(options.hostCapabilities)
    ? options.hostCapabilities.includes(RPC_BULK_CAPABILITY)
    : options.hostCapabilities instanceof Set
      ? options.hostCapabilities.has(RPC_BULK_CAPABILITY)
      : false;
  if (!supportsBulk) return "rpc";
  return isBulkRpcPath(options.path, options.method) ? "rpc-bulk" : "rpc";
}
