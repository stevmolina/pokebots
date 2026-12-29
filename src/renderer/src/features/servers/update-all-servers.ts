import {
  createServerUpdateRequests,
  decodeServerUpdateRequests,
  SERVER_UPDATE_RETRY_MS,
  type ServerUpdateRequests,
} from "@pokebots/team-client/server-update-requests";
import { createSignal } from "solid-js";
import { requestServerUpdate, type ServerUpdateTarget } from "./server-update-flow";

/**
 * "Update all" for the joined servers, on desktop and web. The rules are those of
 * `server-update-requests.ts`; a request stays in this app's storage, also over the restart of the app
 * into its own update.
 */

export { SERVER_UPDATE_RETRY_MS };

const STORAGE_KEY = "pokebots:pending-server-updates:v1";
/** The app does not wait longer than this for the answers before it installs its own update. */
const APP_WAIT_MS = 10_000;

export interface ServerUpdateCandidate {
  target: ServerUpdateTarget;
  online: boolean;
  /** The connected host accepts updates from this user. Unknown while the server is offline. */
  accepts: boolean;
}

function readRequests(): ServerUpdateRequests {
  try {
    return decodeServerUpdateRequests(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}"));
  } catch {
    return {};
  }
}

const [requests, setRequests] = createSignal<ServerUpdateRequests>(readRequests());
/** The app restarts soon, so a refusal that shows now is gone in a moment. */
let appRestarts = false;
let candidates: (() => ServerUpdateCandidate[] | null) | null = null;

const store = createServerUpdateRequests({
  // Another window can have changed the stored requests.
  read: readRequests,
  write: (next) => {
    setRequests(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Blocked storage keeps the requests until the app restarts.
    }
  },
  candidates: () =>
    candidates?.()?.map((item) => ({
      serverId: item.target.serverId,
      canManage: item.target.canManage,
      online: item.online,
      accepts: item.accepts,
    })) ?? null,
  ask: async (serverId, mode, since) => {
    const target = candidates?.()?.find((item) => item.target.serverId === serverId)?.target;
    return target ? requestServerUpdate(target, mode, since) : { answer: "unreachable", version: null };
  },
  // The app asks again after its restart, so the user can read why the server refused.
  keepsRefused: () => appRestarts,
});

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
  await store.updateAll();
}

/**
 * The same, for the action that restarts this app: the requests stay saved, so the app waits a short time
 * only. The user asked for the app, not for a server restart now, so each server waits for idle.
 */
export async function updateAllServersBeforeRestart(): Promise<void> {
  appRestarts = true;
  await Promise.race([store.saveAll(), new Promise((done) => setTimeout(done, APP_WAIT_MS))]);
}

/** Asks again the online servers whose request still waits. */
export async function settleServerUpdates(): Promise<void> {
  await store.settle();
}
