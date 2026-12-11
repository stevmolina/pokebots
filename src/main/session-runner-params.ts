import { type DynamicRecord, isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { withoutHomeValues } from "../backend/session-runner/runner-requests";

// What a runner lets a provider request of a home server say. The home is trusted to ask for turns, but
// not to name folders, MCP servers or files of this computer: the app rewrites every such field here.
// Pure and without Electron, so a test or a script can load it. It returns new objects, never edits its input.

export const RUNNER_DROPPED_NOTE = "[An attachment of the home server is not available on this computer.]";

function sanitizeThread(params: DynamicRecord, workFolder: string): DynamicRecord {
  return {
    ...withoutHomeValues("thread/start", params),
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
  // Any other folder that the home names is the work folder here too, as for a compaction.
  return "cwd" in params ? { ...params, cwd: workFolder } : params;
}
