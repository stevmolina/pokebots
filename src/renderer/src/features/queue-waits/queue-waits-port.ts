import type { PokebotsDesktopApi } from "@pokebots/contracts/ipc";

/** What the waits of the chats reach in main. */
export interface QueueWaitsPort {
  agent: Pick<PokebotsDesktopApi["agent"], "listQueueWaits" | "listSteerWaits" | "onScopedEvent" | "sendSteerNow">;
}

/** Read on each call: tests and stories replace `window.pokebots` per case. */
export function queueWaitsPort(): QueueWaitsPort {
  return window.pokebots;
}
