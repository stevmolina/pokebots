/**
 * The request of a Claude client in `pokebots-runner` for what a query needs from the app: the MCP
 * servers, the screen of the agent and the `PATH` of the login shell. It reads the database and the
 * secret store, so the app answers it. Both ends are our own, over our private socket.
 */
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import type { ClaudeThreadSetup, ClaudeThreadSetupInput } from "../claude-client";

export const CLAUDE_THREAD_SETUP = "runner/claude-thread-setup";

function isTextOrNull(value: unknown): value is string | null {
  return value === null || isString(value);
}

export function isClaudeThreadSetupInput(value: unknown): value is ClaudeThreadSetupInput {
  if (!isDynamicRecord(value)) return false;
  const { agentId, threadId, computerUse, profileGeneration } = value;
  return (
    isTextOrNull(agentId) &&
    isTextOrNull(threadId) &&
    typeof computerUse === "boolean" &&
    typeof profileGeneration === "boolean"
  );
}

export function isClaudeThreadSetup(value: unknown): value is ClaudeThreadSetup {
  if (!isDynamicRecord(value)) return false;
  const { mcpServers, urlServerNames, display, launchPath } = value;
  return (
    (mcpServers === null || isDynamicRecord(mcpServers)) &&
    Array.isArray(urlServerNames) &&
    urlServerNames.every(isString) &&
    isTextOrNull(display) &&
    isTextOrNull(launchPath)
  );
}
