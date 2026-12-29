/**
 * What an ACP client in `pokebots-runner` asks the app for: the MCP servers of a session, the servers
 * that it could not give, and the save of a turn. Each reads or writes the database. The session
 * settings go the other way, as requests of the app. Both ends are our own, over our private socket.
 */
import type { AgentProviderId, AgentSessionSettingsSnapshot } from "@pokebots/contracts/ipc";
import { isDynamicRecord, isNumber, isString } from "@pokebots/contracts/runtime-values";
import { Effect } from "effect";
import type { AcpHistoryPersistence } from "../acp-client";
import {
  type McpDropReporter,
  type McpEndpointSource,
  type McpServerDrop,
  type McpServerSource,
  type McpToolRuntimeSource,
  type SessionMcpInput,
  sessionMcpServers,
  type UsableMcpServer,
} from "../mcp-provider-shapes";
import { type ProviderClientOperationError, providerFailure } from "../provider-client-effects";
import type { ProviderHistoryFragment } from "../provider-history";

export const ACP_MCP_SERVERS = "runner/acp-mcp-servers";
export const ACP_MCP_DROPS = "runner/acp-mcp-drops";
export const ACP_HISTORY_APPEND = "runner/acp-history-append";
export const ACP_READ_SESSION_SETTINGS = "runner/acp-session-settings/read";
export const ACP_SET_SESSION_SETTING = "runner/acp-session-settings/set";

export interface AcpRunnerSources {
  readonly mcpServers?: McpServerSource | undefined;
  readonly mcpToolRuntimes?: McpToolRuntimeSource | undefined;
  readonly mcpEndpoint?: McpEndpointSource | undefined;
  readonly reportMcpDrops?: McpDropReporter | undefined;
  readonly history?: AcpHistoryPersistence | undefined;
}

type AskHost = (method: string, params: unknown) => Effect.Effect<unknown, ProviderClientOperationError>;

function isTextOrNull(value: unknown): value is string | null {
  return value === null || isString(value);
}

function isSessionMcpInput(value: unknown): value is SessionMcpInput {
  if (!isDynamicRecord(value)) return false;
  const { agentId, threadId, computerUse } = value;
  return isTextOrNull(agentId) && isTextOrNull(threadId) && typeof computerUse === "boolean";
}

function isUsableMcpServers(value: unknown): value is UsableMcpServer[] {
  return Array.isArray(value) && value.every((server) => isDynamicRecord(server) && isDynamicRecord(server.config));
}

function isMcpDrops(value: unknown): value is McpServerDrop[] {
  return Array.isArray(value) && value.every((drop) => isDynamicRecord(drop) && isString(drop.name));
}

function isFragment(value: unknown): value is ProviderHistoryFragment {
  if (!isDynamicRecord(value)) return false;
  const { turnId, startedAt, items } = value;
  return isString(turnId) && (startedAt === undefined || isNumber(startedAt)) && Array.isArray(items);
}

/** The answer of the runner to a session settings request. */
export function decodeSessionSettings(value: unknown): AgentSessionSettingsSnapshot {
  if (!isSettingsSnapshot(value)) throw new Error("The runner sent no session settings.");
  return value;
}

function isSettingsSnapshot(value: unknown): value is AgentSessionSettingsSnapshot {
  return isDynamicRecord(value) && Array.isArray(value.options) && value.options.every(isDynamicRecord);
}

/** The sources of the client in the runner, which ask the app. */
export function acpRunnerSources(
  askHost: AskHost,
  provider: AgentProviderId,
): {
  mcpSetup: (input: SessionMcpInput) => Effect.Effect<UsableMcpServer[], ProviderClientOperationError>;
  reportMcpDrops: McpDropReporter;
  history: AcpHistoryPersistence;
} {
  return {
    mcpSetup: (input) =>
      askHost(ACP_MCP_SERVERS, input).pipe(
        Effect.flatMap((servers) =>
          isUsableMcpServers(servers)
            ? Effect.succeed(servers)
            : Effect.fail<ProviderClientOperationError>(providerFailure(new Error("The app sent no MCP servers."))),
        ),
      ),
    reportMcpDrops: (_provider, drops) => {
      Effect.runFork(askHost(ACP_MCP_DROPS, { provider, drops }).pipe(Effect.ignore));
    },
    history: {
      // The turn of the params places the call with the events of that turn in the runner.
      append: (threadId, fragment) =>
        askHost(ACP_HISTORY_APPEND, { threadId, turnId: fragment.turnId, fragment }).pipe(Effect.asVoid),
    },
  };
}

/** The answer of the app, or null when the request is not one of the above. */
export function answerAcpRunner(
  sources: AcpRunnerSources,
  provider: AgentProviderId,
  method: string,
  params: unknown,
): Effect.Effect<unknown, unknown> | null {
  if (method === ACP_MCP_SERVERS && isSessionMcpInput(params)) return sessionMcpServers(sources, params);
  if (!isDynamicRecord(params)) return null;
  if (method === ACP_MCP_DROPS) {
    const { drops } = params;
    if (!isMcpDrops(drops)) return null;
    return Effect.sync(() => {
      sources.reportMcpDrops?.(provider, drops);
      return {};
    });
  }
  const { threadId, fragment } = params;
  if (method !== ACP_HISTORY_APPEND || !isString(threadId) || !isFragment(fragment)) return null;
  const append = sources.history?.append;
  return append ? append(threadId, fragment).pipe(Effect.as({})) : Effect.succeed({});
}
