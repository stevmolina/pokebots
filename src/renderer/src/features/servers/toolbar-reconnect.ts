/**
 * Servers that are reconnecting on their own.
 *
 * The chat pane hides the "Reconnecting / Retry / Details" banner for the open server.
 * The sidebar top bar shows one button with the count. A click retries every server in the list.
 * A server that sleeps, updates, is blocked, or needs the user stays on the banner.
 */

export interface ToolbarReconnectServer {
  id: string;
  name: string;
  state: string;
  hostedSleep?: string | null | undefined;
  hostedIssue?: string | null | undefined;
  issue?: unknown;
  hostRestart?: { state: string } | null | undefined;
}

/** The open server failed and will try again, and the workspace was already on screen. */
export function isToolbarReconnectPhase(phase: string, issue: unknown): boolean {
  return phase === "waiting" && !issue;
}

/**
 * The open server counts only while `activeWaiting` is set (its banner would have shown).
 * Another server counts while it is connecting and does not need the user.
 */
export function toolbarReconnectServers<T extends ToolbarReconnectServer>(
  servers: readonly T[],
  activeId: string | undefined,
  activeWaiting: boolean,
): T[] {
  return servers.filter((server) => {
    if (server.hostedSleep || server.hostedIssue || server.issue) return false;
    if (server.hostRestart?.state === "restarting") return false;
    if (server.state === "incompatible") return false;
    if (server.id === activeId) return activeWaiting;
    return server.state === "connecting";
  });
}
