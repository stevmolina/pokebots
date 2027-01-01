import { isAgentTaskRuntime, type StartAgentTaskInput } from "../ipc-agent-tasks";
import { AUTO_MACHINE_ID, HOME_MACHINE_ID } from "../ipc-session-runner";
import { isDynamicRecord } from "../runtime-values";
import { adminRoute, fields, identifier, type OptionalRouteCodec, string } from "./admin-wire";

// A member with chat access reserves a host task id for Gemini or GPT. Only this member and
// agent can use it before the first request. No message or thread is stored by this route.
export const LIVE_VOICE_DRAFT_CAPABILITY = "live-voice-draft-v1";
export const LIVE_VOICE_DRAFT_ROUTE = "/v1/live-voice/draft";
export const LIVE_VOICE_DRAFT_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    LIVE_VOICE_DRAFT_ROUTE,
    adminRoute(
      fields(
        { agentId: identifier },
        {
          runOn: identifier,
          runtime: fields(
            { provider: identifier, model: string(160), reasoningEffort: identifier },
            { providerAccountId: identifier },
          ),
        },
      ),
      fields({ taskId: identifier }),
    ),
  ],
]);

export type VoiceDraftInput = Pick<StartAgentTaskInput, "agentId" | "runtime" | "runOn">;

export function decodeVoiceDraftInput(value: unknown): VoiceDraftInput {
  if (!isDynamicRecord(value) || typeof value.agentId !== "string" || !value.agentId || value.agentId.length > 128)
    throw new Error("Invalid voice agent.");
  const { agentId, runOn, runtime } = value;
  if (
    runOn != null &&
    runOn !== AUTO_MACHINE_ID &&
    (typeof runOn !== "string" || runOn === HOME_MACHINE_ID || !/^[A-Za-z0-9_-]{1,128}$/u.test(runOn))
  )
    throw new Error("Invalid voice machine.");
  if (runtime !== undefined && (!isAgentTaskRuntime(runtime) || (runOn && runtime.providerAccountId)))
    throw new Error("Invalid voice runtime.");
  return { agentId, ...(runOn !== undefined ? { runOn } : {}), ...(runtime ? { runtime } : {}) };
}

export function voiceDraftBody({ agentId, runOn, runtime }: VoiceDraftInput) {
  // The released codec takes no null, so a chosen home is left out and the host applies its default.
  return { agentId, ...(runOn ? { runOn } : {}), ...(runtime ? { runtime: { ...runtime } } : {}) };
}

export function decodeVoiceDraft(value: unknown): string {
  if (!isDynamicRecord(value) || typeof value.taskId !== "string" || !value.taskId || value.taskId.length > 128)
    throw new Error("Invalid live voice thread.");
  return value.taskId;
}
