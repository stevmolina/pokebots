// The server updates of the phone: the list that the Updates sheet shows, and "Update all". It has no
// React or native code, so `scripts/mobile-update-all-e2e.ts` runs it against host processes.
//
// The words, the request rules and the ask are those of desktop and web (`server-updates.ts`,
// `server-update-requests.ts`). The host sends no progress event, so a server whose update runs is read
// again each second.
import type {
  HostUpdateProgress,
  HostUpdateStatus,
  HostUpdateStep,
  UpdateRestartRequest,
} from "@pokebots/contracts/ipc";
import {
  createServerUpdateRequests,
  SERVER_UPDATE_RETRY_MS,
  type ServerUpdateRequests,
} from "@pokebots/team-client/server-update-requests";
import {
  askServerUpdate,
  runningServerUpdate,
  updateAvailable,
  updateErrorRefusal,
} from "@pokebots/team-client/server-updates";

export interface PhoneUpdateServer {
  id: string;
  name: string;
  online: boolean;
  /** The user is an owner or admin of the server. */
  canManage: boolean;
  /** The route set of the user, or null when the connected host takes no update request from them. */
  access: "admin" | "member" | null;
  /** The host said that it restarts into an update. */
  hostRestarting: boolean;
}

export interface PhoneUpdateCalls {
  status: (serverId: string, access: "admin" | "member") => Promise<HostUpdateStatus>;
  check: (serverId: string, access: "admin" | "member") => Promise<HostUpdateStatus>;
  start: (serverId: string, access: "admin" | "member", mode: UpdateRestartRequest) => Promise<HostUpdateStatus>;
  /** Null for a host without `host-update-progress-v1`. */
  progress: (serverId: string) => Promise<HostUpdateProgress | null>;
}

export interface PhoneUpdateRow {
  id: string;
  name: string;
  state:
    | "available"
    | "scheduled"
    | "updating"
    | "restarting"
    | "updated"
    | "failed"
    | "refused"
    | "denied"
    | "offline"
    | "current";
  /** The button of the row and "Update all" start something here. */
  startable: boolean;
  step: HostUpdateStep | null;
  percent: number | null;
  /** The seconds until a restarting server is back, or null when the server never said. */
  secondsLeft: number | null;
}

interface Entry {
  status: HostUpdateStatus | null;
  progress: HostUpdateProgress | null;
  restartSeconds: number | null;
  /** When the server went away for its restart. */
  awaySince: number | null;
  /** The version that the running update installs; null while no update runs. */
  target: string | null;
  outcome: "updated" | "failed" | "refused" | "denied" | null;
  asking: boolean;
  reading: boolean;
}

/** A host that is not back online by then did not restart. */
const RESTART_LIMIT_MS = 10 * 60_000;
const POLL_MS = 1000;

const runs = (status: HostUpdateStatus) =>
  status.phase === "downloading" || status.phase === "installing" || status.restart !== null;

export function createPhoneUpdates({
  calls,
  requests,
  now = Date.now,
}: {
  calls: PhoneUpdateCalls;
  /** The saved requests of "Update all", loaded before the first `setServers`. */
  requests: { read: () => ServerUpdateRequests; write: (next: ServerUpdateRequests) => void };
  now?: () => number;
}) {
  const entries = new Map<string, Entry>();
  const listeners = new Set<() => void>();
  let servers: readonly PhoneUpdateServer[] | null = null;
  let rows: readonly PhoneUpdateRow[] = [];
  let poll: ReturnType<typeof setInterval> | null = null;
  let retry: ReturnType<typeof setInterval> | null = null;
  let disposed = false;

  const find = (id: string) => servers?.find((server) => server.id === id);

  function entry(id: string): Entry {
    let value = entries.get(id);
    if (!value) {
      value = {
        status: null,
        progress: null,
        restartSeconds: null,
        awaySince: null,
        target: null,
        outcome: null,
        asking: false,
        reading: false,
      };
      entries.set(id, value);
    }
    return value;
  }

  const running = (value: Entry) => value.target !== null || (value.asking && value.status !== null);

  function rowOf(server: PhoneUpdateServer): PhoneUpdateRow | null {
    const row = stateOf(server);
    if (!row) return null;
    // Only an owner or admin can skip the wait for a quiet time.
    const startable =
      row.state === "available" || row.state === "failed" || (row.state === "scheduled" && server.canManage);
    return { ...row, startable };
  }

  function stateOf(server: PhoneUpdateServer): Omit<PhoneUpdateRow, "startable"> | null {
    const value = entries.get(server.id);
    const row = { id: server.id, name: server.name, step: null, percent: null, secondsLeft: null };
    if (value && running(value)) {
      const update = runningServerUpdate({
        status: value.status,
        progress: value.progress,
        restartSeconds: value.restartSeconds,
        awaySeconds: value.awaySince === null ? null : Math.floor((now() - value.awaySince) / 1000),
      });
      return { ...row, ...update };
    }
    if (!server.online && requests.read()[server.id]) return { ...row, state: "offline" };
    if (value?.outcome === "refused" || value?.outcome === "denied") return { ...row, state: value.outcome };
    const status = value?.status;
    const failed =
      status?.phase === "error" && (status.errorCode === "download_failed" || status.errorCode === "install_failed");
    if (value?.outcome === "failed" || failed) return { ...row, state: "failed" };
    if (status && updateAvailable(status)) return { ...row, state: "available" };
    if (value?.outcome === "updated") return { ...row, state: "updated" };
    // A host that turned updates off, or that has none, is listed only after the user asked it.
    return status?.remoteUpdates === "allowed" && status.phase !== "unsupported" ? { ...row, state: "current" } : null;
  }

  function emit(): void {
    if (disposed) return;
    rows = (servers ?? []).flatMap((server) => rowOf(server) ?? []);
    const busy = [...entries.values()].some((value) => value.target !== null);
    if (busy && poll === null) poll = setInterval(tick, POLL_MS);
    else if (!busy && poll !== null) {
      clearInterval(poll);
      poll = null;
    }
    for (const listener of listeners) listener();
  }

  function settled(value: Entry, outcome: Entry["outcome"]): void {
    value.outcome = outcome;
    value.target = null;
    value.awaySince = null;
    value.progress = null;
  }

  function apply(id: string, status: HostUpdateStatus): void {
    const value = entry(id);
    const before = value.target;
    const refusedBefore = value.status !== null && value.status.remoteUpdates !== "allowed";
    // A short drop also reads as away. A host that still waits to restart did not restart.
    if (value.awaySince !== null && status.restart && status.phase !== "installing") value.awaySince = null;
    value.status = status;
    if (status.errorCode === "install_failed") settled(value, "failed");
    else if (runs(status)) {
      value.target = status.availableVersion ?? before ?? status.currentVersion;
      value.outcome = null;
    } else if (before !== null) {
      // The update ended. A version that did not change after a restart, or an error, is a failure;
      // otherwise a person cancelled it.
      const failed = value.awaySince !== null || status.phase === "error";
      settled(value, status.currentVersion === before ? "updated" : failed ? "failed" : null);
    } else if (refusedBefore && status.remoteUpdates === "allowed" && value.outcome === "refused") value.outcome = null;
    emit();
  }

  /** Reads the status of one server, and the step of a running update. One read at a time. */
  async function read(id: string): Promise<void> {
    const server = find(id);
    const value = entry(id);
    if (!server?.online || !server.access || value.reading) return;
    value.reading = true;
    try {
      apply(id, await calls.status(id, server.access));
      if (value.target !== null) {
        const progress = await calls.progress(id);
        value.progress = progress;
        value.restartSeconds = progress?.restartSeconds ?? value.restartSeconds;
        emit();
      }
    } catch {
      // A host that restarts or goes offline cannot answer. The last step stays.
    } finally {
      value.reading = false;
    }
  }

  /** Marks the servers that went away for their restart, and ends a restart that took too long. */
  function markAway(): void {
    for (const [id, value] of entries) {
      const server = find(id);
      if (!server || value.target === null) continue;
      if (!server.online || server.hostRestarting) value.awaySince ??= now();
      if (value.awaySince !== null && now() - value.awaySince > RESTART_LIMIT_MS) settled(value, "failed");
    }
  }

  function tick(): void {
    markAway();
    for (const [id, value] of entries) if (value.target !== null) void read(id);
    // The time left counts down with no answer.
    emit();
  }

  async function ask(id: string, mode: "timed" | "when-idle", since: string | undefined) {
    const server = find(id);
    const value = entry(id);
    const version = value.status?.currentVersion ?? null;
    const access = server?.access;
    if (!access) return { answer: "unreachable" as const, version };
    // A click also starts now an update that only waits for idle.
    const waits = mode === "timed" && value.status?.restart?.mode === "when-idle";
    if (value.target !== null && !waits) return { answer: "started" as const, version };
    value.asking = true;
    value.outcome = null;
    emit();
    const status = async (call: Promise<HostUpdateStatus>) => {
      const next = await call;
      apply(id, next);
      return next;
    };
    const verdict = await askServerUpdate(
      {
        getStatus: () => status(calls.status(id, access)),
        check: () => status(calls.check(id, access)),
        start: (restart) => status(calls.start(id, access, restart)),
        launch: async () => {
          try {
            await status(calls.start(id, access, mode));
            return "started";
          } catch (error) {
            const refusal = updateErrorRefusal(error);
            value.outcome = refusal ?? "failed";
            return refusal ? "refused" : "unreachable";
          }
        },
      },
      mode,
      since,
    );
    if (verdict.reason) {
      const { kind } = verdict.reason;
      value.outcome = kind === "denied" ? "denied" : kind === "install_failed" ? "failed" : "refused";
    } else if (verdict.answer === "updated") value.outcome = "updated";
    value.asking = false;
    emit();
    void read(id);
    return { answer: verdict.answer, version: verdict.version };
  }

  const store = createServerUpdateRequests({
    read: requests.read,
    write: (next) => {
      if (disposed) return;
      requests.write(next);
      emit();
    },
    candidates: () =>
      servers?.map((server) => ({
        serverId: server.id,
        canManage: server.canManage,
        online: server.online,
        accepts: server.access !== null,
      })) ?? null,
    ask,
  });

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    rows: () => rows,
    /** The servers of the account, or null until the list of the account service is here. */
    setServers(next: readonly PhoneUpdateServer[] | null): void {
      if (disposed) return;
      const before = servers;
      servers = next;
      if (!next) {
        emit();
        return;
      }
      for (const id of [...entries.keys()]) if (!next.some((server) => server.id === id)) entries.delete(id);
      markAway();
      emit();
      // A server that came online is read once, and gets the request that waited for it.
      const back = next.filter((server) => server.access && !before?.find((item) => item.id === server.id)?.access);
      for (const server of back) void read(server.id);
      const removed = before?.some((server) => !next.some((item) => item.id === server.id));
      if (back.length > 0 || removed || !before) void store.settle();
      retry ??= setInterval(() => void store.settle(), SERVER_UPDATE_RETRY_MS);
    },
    /** Reads each server that the user can update again. */
    async refresh(): Promise<void> {
      await Promise.all((servers ?? []).map((server) => read(server.id)));
    },
    /** Asks each server that the user can update. Each one fails alone. */
    updateAll: () => store.updateAll(),
    /** The button of one server. */
    async update(serverId: string): Promise<void> {
      const server = find(serverId);
      if (!server) return;
      store.drop(serverId);
      await ask(serverId, server.canManage ? "timed" : "when-idle", undefined);
    },
    dispose(): void {
      disposed = true;
      if (poll !== null) clearInterval(poll);
      if (retry !== null) clearInterval(retry);
      listeners.clear();
    },
  };
}

export type PhoneUpdates = ReturnType<typeof createPhoneUpdates>;

/** The reload of the phone does not wait longer than this for the answers of the servers. */
const SERVER_ANSWER_WAIT_MS = 45_000;

/**
 * "Update all": each server at the same time, and the update of this app last. `restarts` is true for
 * a downloaded bundle, whose install restarts the app: it does not run while `mayRestart` says no,
 * such as while the user writes a message. The answer is `held` then.
 */
export async function updateAllThenApp({
  servers,
  app,
  mayRestart,
  waitMs = SERVER_ANSWER_WAIT_MS,
}: {
  servers: Pick<PhoneUpdates, "updateAll">;
  app: { restarts: boolean; install: () => Promise<void> } | null;
  mayRestart: () => boolean;
  waitMs?: number;
}): Promise<"done" | "held"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A request that no answer came for stays saved, so the app asks again after its restart.
  await Promise.race([
    servers.updateAll(),
    new Promise<void>((done) => {
      timer = setTimeout(done, waitMs);
    }),
  ]);
  clearTimeout(timer);
  if (!app) return "done";
  if (app.restarts && !mayRestart()) return "held";
  await app.install();
  return "done";
}
