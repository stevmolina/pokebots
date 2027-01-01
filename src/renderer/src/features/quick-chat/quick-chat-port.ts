import type { PokebotsDesktopApi } from "@pokebots/contracts/ipc";

/** What the Quick Chat window, its host and its settings reach in main. */
export type QuickChatPort = PokebotsDesktopApi["quickChat"];

/** Read on each call: stories replace `window.pokebots` per case. */
export function quickChatPort(): QuickChatPort {
  return window.pokebots.quickChat;
}
