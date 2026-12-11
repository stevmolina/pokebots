import { type DynamicRecord, isDynamicRecord } from "@pokebots/contracts/runtime-values";

// What a provider request for a member's computer may carry. The home applies it before it sends a
// request, so its MCP bearers and environment never leave it. The computer applies it again before it
// runs one, so a home cannot read or change the provider's own sign-in or configuration there.
// Pure and without Electron, so both ends, tests and scripts load it.

/** The provider methods that a session on a member's computer runs. Each other method is refused. */
const RUNNER_REQUEST_METHODS: ReadonlySet<string> = new Set([
  "initialize",
  "thread/start",
  "thread/resume",
  "thread/fork",
  "thread/read",
  "thread/turns/list",
  "thread/items/list",
  "thread/compact/start",
  "thread/name/set",
  "thread/archive",
  "thread/unarchive",
  "thread/unsubscribe",
  "turn/start",
  "turn/steer",
  "turn/interrupt",
  "model/list",
  "session/set_model",
  "session/set_config_option",
]);

export function isRunnerRequestMethod(method: string): boolean {
  return RUNNER_REQUEST_METHODS.has(method);
}

/** Thread parameters that name the home's agent, its folders or its tool servers. */
const HOME_THREAD_KEYS: ReadonlySet<string> = new Set([
  "openbotAgentId",
  "openbotThreadId",
  "workspaceOnly",
  "excludedFolders",
  "mcpServers",
  "env",
  "environment",
]);

/**
 * The Codex configuration keys a session on a member's computer gets. All others stay on the home:
 * MCP servers and their bearers, environment variables, model providers and their URLs, `notify`
 * commands, and the home's sandbox folders.
 */
function isRunnerConfigKey(key: string): boolean {
  if (key.toLowerCase().includes("mcp")) return false;
  return (
    key === "tools" ||
    key === "project_doc_max_bytes" ||
    key === "model_reasoning_summary" ||
    key === "skills" ||
    key.startsWith("features.")
  );
}

function isHomeThreadKey(key: string): boolean {
  return HOME_THREAD_KEYS.has(key) || key.toLowerCase().includes("mcp");
}

/**
 * The parameters of `method` without what belongs to the home. Only `thread/start` and `thread/resume`
 * carry such values; other methods come back as they are. It returns a new object and never edits its input.
 */
export function withoutHomeValues(method: string, params: DynamicRecord): DynamicRecord {
  if (method !== "thread/start" && method !== "thread/resume") return params;
  const kept = Object.fromEntries(Object.entries(params).filter(([key]) => !isHomeThreadKey(key)));
  const config = params.config;
  if (!isDynamicRecord(config)) return kept;
  return { ...kept, config: Object.fromEntries(Object.entries(config).filter(([key]) => isRunnerConfigKey(key))) };
}
