import type { PokebotsDesktopApi } from "@pokebots/contracts/ipc";

/** What the Voice tab reaches in main: the dictation models and the dictation settings. */
export interface VoicePort {
  voice: PokebotsDesktopApi["voice"];
}

/** Read on each call: tests and stories replace `window.pokebots` per case. */
export function voicePort(): VoicePort {
  return window.pokebots;
}
