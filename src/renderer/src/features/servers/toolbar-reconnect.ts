/**
 * Servers that are reconnecting on their own.
 *
 * The chat pane hides the "Reconnecting / Retry / Details" banner for the open server.
 * The sidebar top bar shows one button with the count. A click retries every server in the list.
 * A server that sleeps, is blocked, or needs the user stays on the banner. An updating
 * server with loaded content joins the count; a first load or an issue keeps its banner.
 */

export interface ToolbarReconnectServer {
  id: string;
  name: string;
  state: string;
  hostedSleep?: string | null | undefined;
  hostedIssue?: string | null | undefined;
  issue?: { code?: string } | null;
  hostRestart?: { state: string } | null | undefined;
}

/** The open server failed or updates and will try again, and the workspace was already on screen. */
export function isToolbarReconnectPhase(phase: string, issue: unknown): boolean {
  return (phase === "waiting" || phase === "updating") && !issue;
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
    if (server.hostedSleep || server.hostedIssue) return false;
    // A host that restarts into an update drops the connection on purpose; its transport issue is not news.
    if (server.issue && !(server.hostRestart?.state === "restarting" && server.issue.code === "network_unavailable"))
      return false;
    if (server.state === "incompatible") return false;
    if (server.id === activeId) return activeWaiting;
    return server.state === "connecting";
  });
}
