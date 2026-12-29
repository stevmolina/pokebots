import { type OpenBotDesktopApi, rankVoiceVocabulary } from "@pokebots/contracts/ipc";
import type { ManagedVoiceCorrection } from "@pokebots/contracts/managed-voice";
import type { GeminiLivePort } from "@pokebots/team-client/gemini-live-call";
import { useGeminiLiveTimings } from "./stores/gemini-live-preference";

type GeminiLiveCalls = Pick<
  OpenBotDesktopApi["voice"],
  | "geminiLiveAvailable"
  | "geminiLiveToken"
  | "geminiLiveAsk"
  | "geminiLiveReply"
  | "getDictionary"
  | "learnDictionaryEdit"
>;

/** Read on each call: tests and stories replace `window.openbot` per case. */
function calls(): GeminiLiveCalls {
  return window.openbot.voice;
}

export function desktopVoiceVocabulary(serverId: string): Promise<string[]> {
  return calls()
    .getDictionary(serverId)
    .then(({ dictionary }) => rankVoiceVocabulary(dictionary, [], 12))
    .catch(() => []);
}

export function recordDesktopVoiceCorrection(serverId: string, accountId: string, correction: ManagedVoiceCorrection) {
  return calls()
    .learnDictionaryEdit({ raw: correction.alias, edited: correction.term, managedAccountId: accountId }, serverId)
    .catch(() => undefined);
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
export function desktopGeminiLivePort(serverId: string, agentName?: string): GeminiLivePort {
  return {
    token: () => calls().geminiLiveToken(serverId),
    ask: ({ agentId, taskId }, text) =>
      calls().geminiLiveAsk({ agentId, text, ...(taskId ? { taskId } : {}) }, serverId),
    reply: (id) => calls().geminiLiveReply({ id }, serverId),
    vocabulary: async () => [...(agentName ? [agentName] : []), ...(await desktopVoiceVocabulary(serverId))],
    showTimings: useGeminiLiveTimings,
  };
}
