import type { PokebotsDesktopApi } from "@pokebots/contracts/ipc";

/**
 * What team presence reaches in main: who is online, and whether this member is typing.
 */
export interface TeamPort {
  servers: Pick<PokebotsDesktopApi["servers"], "onPresence" | "setTyping">;
}

/** Read on each call: tests and stories replace `window.pokebots` per case. */
export function teamPort(): TeamPort {
  return window.pokebots;
}
