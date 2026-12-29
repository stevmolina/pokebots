// The saved requests of "Update all", on desktop, web and phone. A click asks each server that the user
// can update, not only the ones that the client knows to be out of date. The servers update at the same
// time. A server that cannot answer keeps its request, and is asked when it is back.
//
// Only the click asks a server to restart now. A repeated ask, and the ask of a client as it restarts
// into its own update, wait for idle agents. One request ends when the server runs another version, so
// it cannot restart a server twice.

import type { ServerUpdateAnswer } from "./server-updates";

/** A server that is back later than this does not update by surprise. */
const REQUEST_LIMIT_MS = 7 * 24 * 60 * 60_000;
/**
 * The new version of the app can be out before the one for servers. A server that has no newer version
 * yet is asked again for this long.
 */
const NEW_VERSION_WAIT_MS = 60 * 60_000;
/** How often the servers that still have a request are asked. */
export const SERVER_UPDATE_RETRY_MS = 5 * 60_000;

/** When the user asked, and the version that the server ran at its first answer. */
export type ServerUpdateRequests = Record<string, { at: number; version?: string | undefined }>;

export interface ServerUpdateRequestCandidate {
  serverId: string;
  /** The user is an owner or admin of the server. */
  canManage: boolean;
  online: boolean;
  /** The connected host accepts updates from this user. Unknown while the server is offline. */
  accepts: boolean;
}

/** The requests of a stored value. A number is a request that an older app stored: only its time. */
export function decodeServerUpdateRequests(value: unknown): ServerUpdateRequests {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const requests: ServerUpdateRequests = {};
  for (const [serverId, entry] of Object.entries(value)) {
    if (!serverId) return {};
    if (typeof entry === "number") requests[serverId] = { at: entry };
    else if (typeof entry === "object" && entry !== null && "at" in entry && typeof entry.at === "number") {
      const version = "version" in entry ? entry.version : undefined;
      if (version !== undefined && typeof version !== "string") return {};
      requests[serverId] = version === undefined ? { at: entry.at } : { at: entry.at, version };
    } else return {};
  }
  return requests;
}

export interface ServerUpdateRequestPorts {
  read: () => ServerUpdateRequests;
  write: (requests: ServerUpdateRequests) => void;
  /** The servers of this client, or null until they are loaded. */
  candidates: () => readonly ServerUpdateRequestCandidate[] | null;
  /** `mode` is `timed` for the click of a user who can manage the server. */
  ask: (
    serverId: string,
    mode: "timed" | "when-idle",
    since: string | undefined,
  ) => Promise<{ answer: ServerUpdateAnswer; version: string | null }>;
  /** A request that the server refused stays, so the client can show the reason after its restart. */
  keepsRefused?: () => boolean;
}

export function createServerUpdateRequests(ports: ServerUpdateRequestPorts) {
  const asking = new Map<string, Promise<void>>();

  function save(change: (current: ServerUpdateRequests) => ServerUpdateRequests): void {
    ports.write(change(ports.read()));
  }

  function drop(serverId: string): void {
    save((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== serverId)));
  }

  /** The servers that the user administers, and those where a member can ask for an update. */
  function askable(): string[] {
    return (ports.candidates() ?? [])
      .filter((candidate) => candidate.canManage || candidate.accepts)
      .map((candidate) => candidate.serverId);
  }

  async function ask(candidate: ServerUpdateRequestCandidate, click: boolean): Promise<void> {
    const { serverId } = candidate;
    const request = ports.read()[serverId];
    if (!request) return;
    // A member can only ask for an update that waits for idle agents.
    const mode = click && candidate.canManage ? "timed" : "when-idle";
    const { answer, version } = await ports.ask(serverId, mode, request.version);
    if (
      answer === "started" ||
      answer === "updated" ||
      (answer === "refused" && !ports.keepsRefused?.()) ||
      (answer === "current" && Date.now() - request.at > NEW_VERSION_WAIT_MS)
    )
      drop(serverId);
    else if (version !== null && request.version === undefined)
      save((current) => (current[serverId] ? { ...current, [serverId]: { at: request.at, version } } : current));
  }

  /** `clicked` names the servers that a click asks now; the others wait for idle. */
  async function settle(clicked: ReadonlySet<string> = new Set()): Promise<void> {
    const list = ports.candidates();
    if (!list) return;
    const now = Date.now();
    await Promise.all(
      Object.entries(ports.read()).map(([serverId, request]) => {
        const candidate = list.find((item) => item.serverId === serverId);
        if (!candidate || now - request.at > REQUEST_LIMIT_MS) return drop(serverId);
        if (!candidate.online || !candidate.accepts) return undefined;
        const running = asking.get(serverId);
        const click = clicked.has(serverId);
        // A click does not take the answer of a retry, which waits for idle.
        if (running && !click) return running;
        // One failed server must not stop the others.
        const asked: Promise<void> = (running ?? Promise.resolve())
          .then(() => ask(candidate, click))
          .catch(() => undefined)
          .finally(() => {
            if (asking.get(serverId) === asked) asking.delete(serverId);
          });
        asking.set(serverId, asked);
        return asked;
      }),
    );
  }

  return {
    /** Asks each server that the user can update to update now. Resolves when each online one answered. */
    async updateAll(): Promise<void> {
      const list = askable();
      if (list.length === 0) return;
      const at = Date.now();
      save((current) => ({ ...current, ...Object.fromEntries(list.map((id) => [id, { at }])) }));
      await settle(new Set(list));
    },
    /**
     * Saves a request for each server that the user can update, and asks with a wait for idle. A
     * request that waits already keeps the version of its first answer.
     */
    async saveAll(): Promise<void> {
      const list = askable();
      const at = Date.now();
      save((current) => ({ ...Object.fromEntries(list.map((id) => [id, { at }])), ...current }));
      await settle();
    },
    /** Asks again the online servers whose request still waits. */
    settle: () => settle(),
    drop,
  };
}
