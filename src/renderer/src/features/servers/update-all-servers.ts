import { createSignal } from "solid-js";
import { z } from "zod";
import { requestServerUpdate, type ServerUpdateTarget } from "./server-update-flow";

/**
 * "Update all" for the joined servers. A click asks each server that the user administers, not only the
 * ones that this session knows to be out of date. A server that cannot answer keeps its request in this
 * app's storage, also over the restart of the app into its own update, and is asked when it is back.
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

const requestsSchema = z.record(z.string().min(1), z.number());

function readRequests(): Record<string, number> {
  try {
    const parsed = requestsSchema.safeParse(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}"));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

const [requests, setRequests] = createSignal<Record<string, number>>(readRequests());
const asking = new Map<string, Promise<void>>();
/** The app restarts soon, so a refusal that shows now is gone in a moment. */
let appRestarts = false;
let candidates: (() => ServerUpdateCandidate[] | null) | null = null;

function saveRequests(change: (current: Record<string, number>) => Record<string, number>): void {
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

/** Asks each server that the user administers to update now. Resolves when each online one answered. */
export async function updateAllServers(): Promise<void> {
  const list = (candidates?.() ?? []).filter((candidate) => candidate.target.canManage);
  if (list.length === 0) return;
  const now = Date.now();
  saveRequests((current) => ({
    ...current,
    ...Object.fromEntries(list.map((candidate) => [candidate.target.serverId, now])),
  }));
  await settleServerUpdates();
}

/** The same, for the action that restarts this app: the requests stay saved, so the app waits a short time only. */
export async function updateAllServersBeforeRestart(): Promise<void> {
  appRestarts = true;
  await Promise.race([updateAllServers(), new Promise((done) => setTimeout(done, APP_WAIT_MS))]);
}

/** Asks the online servers whose request still waits. */
export async function settleServerUpdates(): Promise<void> {
  const list = candidates?.();
  if (!list) return;
  const now = Date.now();
  await Promise.all(
    Object.entries(readRequests()).map(([serverId, requestedAt]) => {
      const candidate = list.find((item) => item.target.serverId === serverId);
      if (!candidate || now - requestedAt > REQUEST_LIMIT_MS) return dropRequest(serverId);
      if (!candidate.online || !candidate.accepts) return undefined;
      const running = asking.get(serverId);
      if (running) return running;
      const asked = ask(candidate.target, requestedAt).finally(() => asking.delete(serverId));
      asking.set(serverId, asked);
      return asked;
    }),
  );
}

async function ask(target: ServerUpdateTarget, requestedAt: number): Promise<void> {
  const answer = await requestServerUpdate(target);
  if (
    answer === "started" ||
    // The app asks again after its restart, so the user can read why the server refused.
    (answer === "refused" && !appRestarts) ||
    (answer === "current" && Date.now() - requestedAt > NEW_VERSION_WAIT_MS)
  )
    dropRequest(target.serverId);
}
