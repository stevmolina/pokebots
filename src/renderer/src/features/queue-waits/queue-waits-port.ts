import type { OpenBotDesktopApi } from "@pokebots/contracts/ipc";

/** What the waits of the chats reach in main. */
export interface QueueWaitsPort {
  agent: Pick<OpenBotDesktopApi["agent"], "listQueueWaits" | "listSteerWaits" | "onScopedEvent" | "sendSteerNow">;
}

/** Read on each call: tests and stories replace `window.openbot` per case. */
export function queueWaitsPort(): QueueWaitsPort {
  return window.openbot;
}
