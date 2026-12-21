import type { ChatWindowTarget } from "@pokebots/contracts/ipc";

/**
 * The chat that this window shows alone (#2964), or null in the main window. Main opens a chat
 * window at the app URL with `?window=chat&server=<id>&agent=<id>`.
 */
export function readChatWindowTarget(search: string): ChatWindowTarget | null {
  const query = new URLSearchParams(search);
  const serverId = query.get("server");
  const agentId = query.get("agent");
  if (query.get("window") !== "chat" || !serverId || !agentId) return null;
  return { serverId, agentId };
}

/** Extra full windows keep their own navigation and leave the first window's overlays alone. */
export function isAdditionalWindow(): boolean {
  return new URLSearchParams(window.location.search).get("window") === "additional";
}

/** Preserve the first window's saved view while extra windows keep theirs across reloads. */
export function windowNavigationStorage(): Storage {
  return isAdditionalWindow() ? window.sessionStorage : window.localStorage;
}
