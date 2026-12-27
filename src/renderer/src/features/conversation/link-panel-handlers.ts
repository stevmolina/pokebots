import type { ServerSummary, TeamMemberSummary } from "@pokebots/contracts/ipc";

/** How long a cached sole-owner check stays valid before requiring a blocking refresh. */
export const SOLE_SERVER_OWNER_CACHE_TTL_MS = 60_000;
/** After this age, a cached hit triggers a non-blocking background refresh (stale-while-revalidate). */
export const SOLE_SERVER_OWNER_REVALIDATE_AFTER_MS = 15_000;

export type SoleServerOwnerTarget = Pick<ServerSummary, "role" | "state"> & {
  id?: string | undefined;
  connectionSequence?: number | undefined;
};

interface SoleOwnerCacheEntry {
  value: boolean | undefined;
  fetchedAt: number;
  connectionSequence: number | undefined;
  inFlight: Promise<boolean> | null;
}

const soleOwnerCache = new Map<string, SoleOwnerCacheEntry>();

function isSoleOwnerDirectory(members: readonly TeamMemberSummary[]): boolean {
  return members.length === 1 && members[0]?.role === "owner" && !members[0].disabled;
}

function refreshSoleOwner(
  serverId: string,
  connectionSequence: number | undefined,
  listMembers: () => Promise<TeamMemberSummary[]>,
  existing: SoleOwnerCacheEntry | undefined,
): Promise<boolean> {
  const entry: SoleOwnerCacheEntry =
    existing && existing.connectionSequence === connectionSequence
      ? existing
      : { value: undefined, fetchedAt: 0, connectionSequence, inFlight: null };
  if (entry.inFlight) return entry.inFlight;
  let request: Promise<boolean> | null = null;
  request = (async (): Promise<boolean> => {
    try {
      const members = await listMembers();
      const sole = isSoleOwnerDirectory(members);
      if (soleOwnerCache.get(serverId) === entry) {
        entry.value = sole;
        entry.fetchedAt = Date.now();
      }
      return sole;
    } catch {
      // If the directory is unavailable, keep the link off the host and avoid caching a transient error.
      if (soleOwnerCache.get(serverId) === entry && entry.value === undefined) {
        soleOwnerCache.delete(serverId);
      }
      return false;
    } finally {
      if (entry.inFlight === request) entry.inFlight = null;
    }
  })();
  entry.inFlight = request;
  soleOwnerCache.set(serverId, entry);
  return request;
}

/** Clears cached sole-owner status for one server, or all servers when `serverId` is omitted. */
export function invalidateSoleServerOwner(serverId?: string): void {
  if (serverId === undefined) soleOwnerCache.clear();
  else soleOwnerCache.delete(serverId);
}

/**
 * Warms the sole-owner cache in the background when a remote server comes online or a conversation
 * opens, so clicking a chat link does not wait on a remote directory roundtrip.
 */
export function prefetchSoleServerOwner(
  server: SoleServerOwnerTarget,
  listMembers: () => Promise<TeamMemberSummary[]>,
): void {
  if (server.role !== "owner" || server.state !== "online") {
    if (server.id) soleOwnerCache.delete(server.id);
    return;
  }
  const serverId = server.id;
  if (!serverId) return;
  const entry = soleOwnerCache.get(serverId);
  const now = Date.now();
  const sameConnection = entry !== undefined && entry.connectionSequence === server.connectionSequence;
  const fresh =
    sameConnection && entry.value !== undefined && now - entry.fetchedAt < SOLE_SERVER_OWNER_REVALIDATE_AFTER_MS;
  if (fresh || (sameConnection && entry.inFlight !== null)) return;
  void refreshSoleOwner(serverId, server.connectionSequence, listMembers, sameConnection ? entry : undefined);
}

/**
 * Whether this user is the sole enabled owner of `server`.
 *
 * Checks the directory safely with a short per-server TTL and background revalidation when `server.id`
 * is present; offline or non-owner states always return `false` immediately and clear cached entries.
 */
export async function soleServerOwner(
  server: SoleServerOwnerTarget,
  listMembers: () => Promise<TeamMemberSummary[]>,
): Promise<boolean> {
  if (server.role !== "owner" || server.state !== "online") {
    if (server.id) soleOwnerCache.delete(server.id);
    return false;
  }
  const serverId = server.id;
  if (!serverId) {
    try {
      return isSoleOwnerDirectory(await listMembers());
    } catch {
      // If the directory is unavailable, keep the link off the host.
      return false;
    }
  }
  const entry = soleOwnerCache.get(serverId);
  const sameConnection = entry !== undefined && entry.connectionSequence === server.connectionSequence;
  if (sameConnection && entry.value !== undefined) {
    const age = Date.now() - entry.fetchedAt;
    if (age < SOLE_SERVER_OWNER_CACHE_TTL_MS) {
      if (age >= SOLE_SERVER_OWNER_REVALIDATE_AFTER_MS && !entry.inFlight) {
        void refreshSoleOwner(serverId, server.connectionSequence, listMembers, entry);
      }
      return entry.value;
    }
  }
  return refreshSoleOwner(serverId, server.connectionSequence, listMembers, sameConnection ? entry : undefined);
}

/**
 * "Open Link in Side Panel" of a chat link's native menu. Main sends the address to the window, and the
 * newest mounted chat that can show it in its built-in browser takes it. A chat that cannot, such as
 * one with the browser turned off, passes it on.
 */

type LinkPanelHandler = (url: string) => Promise<boolean>;

const handlers: LinkPanelHandler[] = [];

/** Adds a chat's handler while the chat is mounted. Returns the removal. */
export function onOpenLinkInPanel(handler: LinkPanelHandler): () => void {
  handlers.push(handler);
  return () => {
    const index = handlers.indexOf(handler);
    if (index >= 0) handlers.splice(index, 1);
  };
}

/** Runs the newest handler that opens the link. False when no chat opened it. */
export async function openLinkInPanel(url: string): Promise<boolean> {
  for (const handler of handlers.toReversed()) {
    if (await handler(url).catch(() => false)) return true;
  }
  return false;
}

export interface BuiltInBrowserOpenFlow<Mode extends string> {
  canOpen: (url: string) => boolean;
  activePanel: () => Mode;
  hasBrowserPane: () => boolean;
  hasBrowserTabs: () => boolean;
  hasPendingOpens: () => boolean;
  openAddress: (url: string) => Promise<unknown>;
  openBrowserPanel: () => void;
  restorePanel: (mode: Mode) => void;
  removeBrowserPane: () => void;
  hideBrowserPanel: () => void;
}

/**
 * Opens a chat link in the built-in browser with immediate panel feedback: shows the browser side
 * panel right away (or keeps the expanded view open) before awaiting the host tab open, and reverts
 * cleanly if the open fails and this click was the sole reason the empty browser pane appeared.
 */
export async function openUrlInBrowserPanel<Mode extends string>(
  url: string,
  flow: BuiltInBrowserOpenFlow<Mode>,
): Promise<boolean> {
  if (!flow.canOpen(url)) return false;
  const previousPanel = flow.activePanel();
  const hadBrowserPane = flow.hasBrowserPane();
  const keepExpanded = previousPanel === "browser-expanded";
  if (!keepExpanded) flow.openBrowserPanel();
  const tab = await flow.openAddress(url);
  if (!tab) {
    if (
      !keepExpanded &&
      previousPanel !== "browser" &&
      flow.activePanel() === "browser" &&
      !flow.hasBrowserTabs() &&
      !flow.hasPendingOpens()
    ) {
      if (!hadBrowserPane) flow.removeBrowserPane();
      if (previousPanel === "none") flow.hideBrowserPanel();
      else flow.restorePanel(previousPanel);
    }
    return false;
  }
  if (!keepExpanded && flow.activePanel() !== "browser" && flow.activePanel() !== "browser-expanded") {
    flow.openBrowserPanel();
  }
  return true;
}
