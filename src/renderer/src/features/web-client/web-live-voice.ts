import type { AgentEvent, TeamRealtimeEvent } from "@pokebots/contracts/ipc";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { GEMINI_LIVE_ROUTES, geminiLiveField } from "@pokebots/contracts/team-protocol/gemini-live-v1";
import { runTeamEffect } from "@pokebots/team-client";
import {
  startLiveVoice,
  startLiveVoiceThread,
  stopLiveVoice,
  type TeamApiRequest,
} from "@pokebots/team-client/team-api-requests";
import { Effect } from "effect";
import { createSignal } from "solid-js";
import type { CodexLivePort } from "../conversation/stores/codex-live-conversation-store";
import type { GeminiLivePort } from "../conversation/stores/gemini-live-conversation-store";
import { useGeminiLiveTimings } from "../conversation/stores/gemini-live-preference";

const WEB_LIVE_VOICE_STORAGE_KEY = "openbot:web-live-voice";

/** The choice for this page after the browser did not save it. It wins over an older saved value. */
let unsavedPreference: boolean | undefined;

/**
 * Whether voice conversations in this browser use Codex live voice of the connected host. It is off
 * until the user turns it on, as on the desktop, because the voice then goes to OpenAI. Reading
 * `window.localStorage` throws when the browser blocks storage, so it is read inside the guard.
 */
function readWebLiveVoice(): boolean {
  if (unsavedPreference !== undefined) return unsavedPreference;
  try {
    return window.localStorage.getItem(WEB_LIVE_VOICE_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

const [webLiveVoice, setWebLiveVoiceSignal] = createSignal(readWebLiveVoice());

function readStorageIntoSignal(event: StorageEvent): void {
  if (event.key !== null && event.key !== WEB_LIVE_VOICE_STORAGE_KEY) return;
  setWebLiveVoiceSignal(readWebLiveVoice());
}

if (typeof window !== "undefined") {
  // One registration per page: addEventListener ignores the same listener twice, and HMR
  // disposal removes it when this module is replaced.
  window.addEventListener("storage", readStorageIntoSignal);
  import.meta.hot?.dispose(() => {
    window.removeEventListener("storage", readStorageIntoSignal);
  });
}

/** The shared reactive preference: a Settings change reaches every open chat at once. */
export function useWebLiveVoice(): () => boolean {
  return webLiveVoice;
}

export function setWebLiveVoice(enabled: boolean): void {
  try {
    window.localStorage.setItem(WEB_LIVE_VOICE_STORAGE_KEY, String(enabled));
    unsavedPreference = undefined;
  } catch {
    // Blocked or full storage keeps the choice for this page only.
    unsavedPreference = enabled;
  }
  setWebLiveVoiceSignal(enabled);
}

/**
 * Codex live voice with `live-voice-v1` of the connected host, and for a side thread with
 * `live-voice-thread-v1`. The host's Codex answers the WebRTC
 * offer of this page, so the audio goes from this browser to OpenAI and does not pass the host. The
 * transcript and the end come as `live-voice` events of this member's event connection.
 */
export function webLiveVoicePort(
  request: () => TeamApiRequest,
  onHostEvent: (listener: (event: AgentEvent | TeamRealtimeEvent) => void) => () => void,
): CodexLivePort {
  return {
    // A side thread start goes only to a host with `live-voice-thread-v1`; the chat hides it otherwise.
    startLive: (input) =>
      runTeamEffect(
        (input.taskId
          ? startLiveVoiceThread(request(), { agentId: input.agentId, taskId: input.taskId, sdp: input.sdp })
          : startLiveVoice(request(), { agentId: input.agentId, sdp: input.sdp })
        ).pipe(Effect.mapError((error) => error.cause)),
      ),
    stopLive: (input) =>
      runTeamEffect(stopLiveVoice(request(), input.sessionId).pipe(Effect.mapError((error) => error.cause))),
    onLiveEvent: (listener) =>
      onHostEvent((event) => {
        if (event.type !== "live-voice") return;
        listener(
          event.kind === "transcript"
            ? { type: "transcript", sessionId: event.sessionId, role: event.role, text: event.text, final: event.final }
            : { type: "ended", sessionId: event.sessionId, error: event.error },
        );
      }),
  };
}

export function geminiLivePort(
  request: () => TeamApiRequest,
  onHostEvent?: (listener: (event: AgentEvent | TeamRealtimeEvent) => void) => () => void,
): GeminiLivePort {
  // Keep the request bound to the host on which the call started.
  const call = request();
  return {
    token: () =>
      call(
        "POST",
        GEMINI_LIVE_ROUTES.token,
        (value) => ({
          token: geminiLiveField(value, "token"),
          taskSetup: isDynamicRecord(value) && value.taskSetup === true,
        }),
        { taskSetup: true },
      ),
    ...(onHostEvent
      ? {
          onReplyReady: ({ agentId, taskId }, listener) =>
            onHostEvent((event) => {
              if (
                taskId
                  ? event.type === "thread-turn-completed" && event.taskId === taskId && event.turn.agentId === agentId
                  : event.type === "turn-completed" && event.agentId === agentId
              )
                listener();
            }),
          onAgentText: ({ agentId, taskId }, listener) =>
            onHostEvent((event) => {
              // The first streamed text, or the first step of the turn when the provider does not stream text.
              if (
                taskId
                  ? event.type === "agent-task-conversation-delta" &&
                    event.taskId === taskId &&
                    event.agentId === agentId
                  : (event.type === "conversation-delta" || event.type === "turn-progress") && event.agentId === agentId
              )
                listener();
            }),
        }
      : {}),
    showTimings: useGeminiLiveTimings,
    ask: ({ agentId, taskId }, text) =>
      call("POST", GEMINI_LIVE_ROUTES.ask, (value) => geminiLiveField(value, "id"), {
        agentId,
        text,
        ...(taskId ? { taskId } : {}),
      }),
    reply: (id) =>
      call(
        "POST",
        GEMINI_LIVE_ROUTES.reply,
        (value) => {
          if (isDynamicRecord(value) && (value.answer === null || typeof value.answer === "string"))
            return value.answer;
          throw new Error("Invalid Gemini Live reply.");
        },
        { id },
      ),
  };
}
