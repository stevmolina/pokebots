import { type DynamicRecord, isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { RUNNER_ATTACHMENT_FIELD } from "../backend/session-runner/runner-attachments";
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

function sanitizeTurn(
  params: DynamicRecord,
  workFolder: string,
  attachmentPaths?: ReadonlyMap<number, string>,
): DynamicRecord {
  const policy = params.sandboxPolicy;
  const replacements = new Map<string, string>();
  if (Array.isArray(params.input))
    for (const [index, path] of attachmentPaths ?? []) {
      const item = params.input[index];
      if (isDynamicRecord(item) && typeof item.path === "string" && /^attachment-[a-f0-9]{64}$/u.test(item.path))
        replacements.set(item.path, path);
    }
  return {
    ...params,
    ...("cwd" in params ? { cwd: workFolder } : {}),
    ...(isDynamicRecord(policy) && "writableRoots" in policy
      ? { sandboxPolicy: { ...policy, writableRoots: [workFolder] } }
      : {}),
    ...(Array.isArray(params.input)
      ? {
          input: params.input.map((item, index) => {
            if (!isDynamicRecord(item)) return item;
            if (item.type === "text" && typeof item.text === "string") {
              let text = item.text;
              for (const [marker, path] of replacements) text = text.replaceAll(marker, () => path);
              return { ...item, text };
            }
            if (!isHomeFile(item)) return item;
            // A file that this turn carried in, already written in a private folder: the item
            // points there, with no home path and no inlined bytes left. Without a written file
            // (an old runner, or no trust on the home) the item drops to the note, as today.
            const local = attachmentPaths?.get(index);
            if (local !== undefined && RUNNER_ATTACHMENT_FIELD in item) {
              const { [RUNNER_ATTACHMENT_FIELD]: _carried, ...rest } = item;
              return { ...rest, path: local };
            }
            return { type: "text", text: RUNNER_DROPPED_NOTE };
          }),
        }
      : {}),
  };
}

/**
 * The provider request that this computer runs for `method`: no MCP entry, and every folder the work
 * folder. `attachmentPaths` maps an input index to the file that the runner wrote for it from the
 * bytes the turn carried; without it, every home file drops to a note.
 */
export function sanitizeRunnerRequest(
  method: string,
  params: DynamicRecord,
  workFolder: string,
  attachmentPaths?: ReadonlyMap<number, string>,
): DynamicRecord {
  if (method === "thread/start" || method === "thread/resume") return sanitizeThread(params, workFolder);
  if (method === "turn/start" || method === "turn/steer") return sanitizeTurn(params, workFolder, attachmentPaths);
  // Any other folder that the home names is the work folder here too, as for a compaction.
  return "cwd" in params ? { ...params, cwd: workFolder } : params;
}
