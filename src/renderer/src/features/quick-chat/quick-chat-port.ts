import type { OpenBotDesktopApi } from "@pokebots/contracts/ipc";

/** What the Quick Chat window, its host and its settings reach in main. */
export type QuickChatPort = OpenBotDesktopApi["quickChat"];

/** Read on each call: stories replace `window.openbot` per case. */
export function quickChatPort(): QuickChatPort {
  return window.openbot.quickChat;
}
