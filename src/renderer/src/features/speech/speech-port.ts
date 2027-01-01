import type { PokebotsDesktopApi } from "@pokebots/contracts/ipc";

/**
 * What spoken replies reach in main: the speech model and settings, the synthesis, the finished
 * answer, the recording a voice turn keeps with its message, and the user's own voice server.
 */
export interface SpeechPort {
  voice: Pick<
    PokebotsDesktopApi["voice"],
    | "getSpeechSettings"
    | "setSpeechSettings"
    | "getSpeechModelStatus"
    | "downloadSpeechModel"
    | "onSpeechModelStatus"
    | "speak"
    | "warmSpeech"
    | "keepRecording"
    | "getServer"
    | "onServerSettings"
    | "learnDictionaryEdit"
  >;
  agent: Pick<PokebotsDesktopApi["agent"], "readConversationPage" | "readTask" | "discardDraftAttachment">;
}

/** Read on each call: tests and stories replace `window.pokebots` per case. */
export function speechPort(): SpeechPort {
  return window.pokebots;
}
