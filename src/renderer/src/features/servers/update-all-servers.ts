import { createSignal } from "solid-js";
import { z } from "zod";
import { requestServerUpdate, type ServerUpdateTarget } from "./server-update-flow";

/**
 * "Update all" for the joined servers, on desktop and web. A click asks each server that the user can
 * update, not only the ones that this session knows to be out of date. The servers update at the same
 * time; a member's server waits for idle agents. A server that cannot answer keeps its request in this
 * app's storage, also over the restart of the app into its own update, and is asked when it is back.
 *
 * Only the click asks a server to restart now. A repeated ask, and the ask of the app as it restarts
 * into its own update, wait for idle agents, and the host also spaces them after its last install. One
 * request ends when the server runs another version, so it cannot restart a server twice.
 */

const STORAGE_KEY = "pokebots:pending-server-updates:v1";
/** A server that is back later than this does not update by surprise. */
const REQUEST_LIMIT_MS = 7 * 24 * 60 * 60_000;
/**
 * The new version of the app can be out before the one for servers. A server that has no newer version
 * yet is asked again for this long.
 */
const NEW_VERSION_WAIT_MS = 60 * 60_000;
/** How often the servers that still have a request are asked. */
export const SERVER_UPDATE_RETRY_MS = 5 * 60_000;
/** The app does not wait longer than this for the answers before it installs its own update. */
const APP_WAIT_MS = 10_000;

export interface ServerUpdateCandidate {
  target: ServerUpdateTarget;
  online: boolean;
  /** The connected host accepts updates from this user. Unknown while the server is offline. */
  accepts: boolean;
}

// A number is a request that an older app stored: only its time.
const requestsSchema = z.record(
  z.string().min(1),
  z.union([
    z.number().transform((at) => ({ at, version: undefined })),
    z.object({ at: z.number(), version: z.string().optional() }),
  ]),
);

/** When the user asked, and the version that the server ran at its first answer. */
type Requests = Record<string, { at: number; version?: string | undefined }>;

function readRequests(): Requests {
  try {
    const parsed = requestsSchema.safeParse(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}"));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

const [requests, setRequests] = createSignal<Requests>(readRequests());
const asking = new Map<string, Promise<void>>();
/** The app restarts soon, so a refusal that shows now is gone in a moment. */
let appRestarts = false;
let candidates: (() => ServerUpdateCandidate[] | null) | null = null;

function saveRequests(change: (current: Requests) => Requests): void {
  // Another window can have changed the stored requests.
  const next = change(readRequests());
  setRequests(next);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Blocked storage keeps the requests until the app restarts.
  }
}

function dropRequest(serverId: string): void {
  saveRequests((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== serverId)));
}

/** Tells which servers the user can update. The source answers null until the servers are loaded. */
export function setServerUpdateCandidates(source: (() => ServerUpdateCandidate[] | null) | null): void {
  candidates = source;
}

/** True while `serverId` has a request that waits for an answer. */
export function serverUpdateRequested(serverId: string): boolean {
  return requests()[serverId] !== undefined;
}

/** Asks each server that the user can update to update now. Resolves when each online one answered. */
export async function updateAllServers(): Promise<void> {
  const list = askable();
  if (list.length === 0) return;
  const at = Date.now();
  saveRequests((current) => ({ ...current, ...Object.fromEntries(list.map((id) => [id, { at }])) }));
  await settle(new Set(list));
}

/**
 * The same, for the action that restarts this app: the requests stay saved, so the app waits a short time
 * only. The user asked for the app, not for a server restart now, so each server waits for idle.
 */
export async function updateAllServersBeforeRestart(): Promise<void> {
  appRestarts = true;
  const list = askable();
  const at = Date.now();
  // A request that waits already keeps the version of its first answer.
  saveRequests((current) => ({ ...Object.fromEntries(list.map((id) => [id, { at }])), ...current }));
  await Promise.race([settle(new Set()), new Promise((done) => setTimeout(done, APP_WAIT_MS))]);
}

/** Asks again the online servers whose request still waits. */
export async function settleServerUpdates(): Promise<void> {
  await settle(new Set());
}

/** The servers that the user administers, and those where a member can ask for an update. */
function askable(): string[] {
  return (candidates?.() ?? [])
    .filter((candidate) => candidate.target.canManage || candidate.accepts)
    .map((candidate) => candidate.target.serverId);
}

/** `clicked` names the servers that a click asks now; the others wait for idle. */
async function settle(clicked: ReadonlySet<string>): Promise<void> {
  const list = candidates?.();
  if (!list) return;
  const now = Date.now();
  await Promise.all(
    Object.entries(readRequests()).map(([serverId, request]) => {
      const candidate = list.find((item) => item.target.serverId === serverId);
      if (!candidate || now - request.at > REQUEST_LIMIT_MS) return dropRequest(serverId);
      if (!candidate.online || !candidate.accepts) return undefined;
      const running = asking.get(serverId);
      const click = clicked.has(serverId);
      // A click does not take the answer of a retry, which waits for idle.
      if (running && !click) return running;
      const asked: Promise<void> = (running ?? Promise.resolve())
        .then(() => ask(candidate.target, click))
        .finally(() => {
          if (asking.get(serverId) === asked) asking.delete(serverId);
        });
      asking.set(serverId, asked);
      return asked;
    }),
  );
}

async function ask(target: ServerUpdateTarget, click: boolean): Promise<void> {
  const request = readRequests()[target.serverId];
  if (!request) return;
  // A member can only ask for an update that waits for idle agents.
  const mode = click && target.canManage ? "timed" : "when-idle";
  const { answer, version } = await requestServerUpdate(target, mode, request.version);
  if (
    answer === "started" ||
    answer === "updated" ||
    // The app asks again after its restart, so the user can read why the server refused.
    (answer === "refused" && !appRestarts) ||
    (answer === "current" && Date.now() - request.at > NEW_VERSION_WAIT_MS)
  )
    dropRequest(target.serverId);
  else if (version !== null && request.version === undefined)
    saveRequests((current) =>
      current[target.serverId] ? { ...current, [target.serverId]: { at: request.at, version } } : current,
    );
}
