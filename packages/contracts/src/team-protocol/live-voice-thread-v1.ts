// Frozen optional live-voice-thread-v1 wire contract.
//
// What it grants, recorded here because freezing it makes it permanent: all that `live-voice-v1`
// grants, for one side thread of the agent. The member starts the session with `start` of this
// contract and names the thread with `taskId`. Each spoken request then goes to that thread as the
// member's message, and the voice says the answers of that thread, not the answers of the agent's own
// chat. The host refuses a thread that is not a thread of the agent (404). The session, its stop, its
// limits and its `live-voice` events are the ones of `live-voice-v1`, so a host that serves this
// capability also serves `live-voice-v1`, and a client sends this start only to such a host. Widening
// any of it needs a second capability string.
import { isDynamicRecord, isString } from "../runtime-values";
import { adminRoute, fields, identifier, type OptionalRouteCodec, oneOf, string } from "./admin-wire";
import { decodeLiveVoiceStartRequest, LIVE_VOICE_NAMES, type LiveVoiceStartRequest } from "./live-voice-v1";

export const LIVE_VOICE_THREAD_CAPABILITY = "live-voice-thread-v1";

export const LIVE_VOICE_THREAD_ROUTES = {
  start: "/v1/live-voice/thread/start",
} as const;

const SDP_LIMIT = 65_536;

export const LIVE_VOICE_THREAD_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    LIVE_VOICE_THREAD_ROUTES.start,
    adminRoute(
      fields(
        { agentId: identifier, taskId: identifier, sdp: string(SDP_LIMIT) },
        { voice: oneOf(...LIVE_VOICE_NAMES) },
      ),
      fields({ sessionId: identifier, sdp: string(SDP_LIMIT) }),
    ),
  ],
]);

export interface LiveVoiceThreadStartRequest extends LiveVoiceStartRequest {
  taskId: string;
}

/** The request the host reads. The transport has already run it through the codec above. */
export function decodeLiveVoiceThreadStartRequest(value: unknown): LiveVoiceThreadStartRequest {
  const start = decodeLiveVoiceStartRequest(value);
  if (!isDynamicRecord(value) || !isString(value.taskId) || value.taskId.length === 0 || value.taskId.length > 128)
    throw new Error("Invalid live voice start.");
  return { ...start, taskId: value.taskId };
}
