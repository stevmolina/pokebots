import { type DynamicRecord, isDynamicRecord } from "@pokebots/contracts/runtime-values";

// What a runner lets a provider request of a home server say. The home is trusted to ask for turns, but
// not to name folders, MCP servers or files of this computer: the app rewrites every such field here.
// Pure and without Electron, so a test or a script can load it. It returns new objects, never edits its input.

export const RUNNER_DROPPED_NOTE = "[An attachment of the home server is not available on this computer.]";

const DROPPED_THREAD_KEYS: ReadonlySet<string> = new Set([
  "openbotAgentId",
  "openbotThreadId",
  "workspaceOnly",
  "excludedFolders",
  "mcpServers",
]);

function isMcpName(key: string): boolean {
  return key.toLowerCase().includes("mcp");
}

function sanitizeConfig(config: DynamicRecord): DynamicRecord {
  return Object.fromEntries(
    Object.entries(config).filter(
      ([key]) => key !== "mcp_servers" && !isMcpName(key) && !key.startsWith("shell_environment_policy.set."),
    ),
  );
}

function sanitizeThread(params: DynamicRecord, workFolder: string): DynamicRecord {
  const kept = Object.entries(params).filter(([key]) => !DROPPED_THREAD_KEYS.has(key) && !isMcpName(key));
  return {
    ...Object.fromEntries(kept),
    ...(isDynamicRecord(params.config) ? { config: sanitizeConfig(params.config) } : {}),
    cwd: workFolder,
    runtimeWorkspaceRoots: [workFolder],
    computerUse: false,
  };
}

function isHomeFile(item: DynamicRecord): boolean {
  const file = item.type === "localImage" || item.type === "image" || item.type === "mention" || item.type === "skill";
  return file && item.path !== undefined;
}

function sanitizeTurn(params: DynamicRecord, workFolder: string): DynamicRecord {
  const policy = params.sandboxPolicy;
  return {
    ...params,
    ...("cwd" in params ? { cwd: workFolder } : {}),
    ...(isDynamicRecord(policy) && "writableRoots" in policy
      ? { sandboxPolicy: { ...policy, writableRoots: [workFolder] } }
      : {}),
    ...(Array.isArray(params.input)
      ? {
          input: params.input.map((item) =>
            isDynamicRecord(item) && isHomeFile(item) ? { type: "text", text: RUNNER_DROPPED_NOTE } : item,
          ),
        }
      : {}),
  };
}

/** The provider request that this computer runs for `method`: no MCP entry, and every folder the work folder. */
export function sanitizeRunnerRequest(method: string, params: DynamicRecord, workFolder: string): DynamicRecord {
  if (method === "thread/start" || method === "thread/resume") return sanitizeThread(params, workFolder);
  if (method === "turn/start" || method === "turn/steer") return sanitizeTurn(params, workFolder);
  return params;
}
