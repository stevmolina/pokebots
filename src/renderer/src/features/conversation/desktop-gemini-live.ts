import type { OpenBotDesktopApi } from "@pokebots/contracts/ipc";
import type { GeminiLivePort } from "./stores/gemini-live-conversation-store";
import { useGeminiLiveTimings } from "./stores/gemini-live-preference";

type GeminiLiveCalls = Pick<
  OpenBotDesktopApi["voice"],
  "geminiLiveAvailable" | "geminiLiveToken" | "geminiLiveAsk" | "geminiLiveReply"
>;

/** Read on each call: tests and stories replace `window.openbot` per case. */
function calls(): GeminiLiveCalls {
  return window.openbot.voice;
}

/** Whether the host of the chat serves Gemini 4 Live to this app. A failed check counts as no. */
export function desktopGeminiLiveAvailable(serverId: string): Promise<boolean> {
  return calls()
    .geminiLiveAvailable(serverId)
    .catch(() => false);
}

/**
 * Gemini 4 Live in the desktop app. Main asks the host of the chat for each token and request: this computer's
 * host, or a joined server with `gemini-live-v1`. The Gemini key stays on that host. The call polls for the
 * agent's answer, because the desktop gets no host events for it.
 */
export function desktopGeminiLivePort(serverId: string): GeminiLivePort {
  return {
    token: () => calls().geminiLiveToken(serverId),
    ask: ({ agentId, taskId }, text) =>
      calls().geminiLiveAsk({ agentId, text, ...(taskId ? { taskId } : {}) }, serverId),
    reply: (id) => calls().geminiLiveReply({ id }, serverId),
    showTimings: useGeminiLiveTimings,
  };
}
