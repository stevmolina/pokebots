import { sourceText } from "@pokebots/i18n/source";
import type { RemoteRecoveryStatus } from "@pokebots/team-client";

/** Bound both the connection and the following workspace reads. Each gets one window. */
export const FOREGROUND_ATTEMPT_MS = 15_000;
export const KEPT_PATH_PROBE_MS = 2_500;

export async function finishForegroundAttempt(
  attempt: Promise<void>,
  expiresAt: number,
  isCurrent: () => boolean,
  cancel: () => void,
  connectedAt?: () => number | undefined,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      attempt,
      new Promise<never>((_, reject) => {
        const expire = () => {
          if (!isCurrent()) {
            reject(new Error(sourceText("error.remote.appInBackground")));
            return;
          }
          cancel();
          reject(new Error(sourceText("error.remote.desktopDidNotConnect")));
        };
        timer = setTimeout(
          () => {
            // A slow connect must not use up the time for the first reads. Only a completed
            // handshake can extend the deadline, once. Other traffic cannot keep it alive.
            const connected = connectedAt?.();
            if (connected !== undefined && isCurrent()) {
              const remaining = Math.min(connected, expiresAt) + FOREGROUND_ATTEMPT_MS - Date.now();
              if (remaining > 0) {
                timer = setTimeout(expire, remaining);
                return;
              }
            }
            expire();
          },
          Math.max(0, expiresAt - Date.now()),
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const REQUEST_RECONNECT_WAIT_MS = 60_000;

interface ConnectionWait {
  timer: ReturnType<typeof setTimeout>;
  resolve: () => void;
  reject: (error: Error) => void;
}

/** Requests that have not reached the host wait across reconnect attempts. */
export class ConnectionWaits {
  readonly #phases = new Map<string, RemoteRecoveryStatus["phase"]>();
  readonly #waits = new Map<string, Set<ConnectionWait>>();

  whenConnected(serverId: string): Promise<void> {
    const phase = this.#phases.get(serverId);
    if (!phase || phase === "online") return Promise.resolve();
    if (phase === "suspended") return Promise.reject(new Error(sourceText("error.remote.selectedServerOffline")));
    return new Promise<void>((resolve, reject) => {
      const waits = this.#waits.get(serverId) ?? new Set();
      const wait = {
        resolve,
        reject,
        timer: setTimeout(() => {
          waits.delete(wait);
          if (!waits.size) this.#waits.delete(serverId);
          reject(new Error(sourceText("error.remote.selectedServerOffline")));
        }, REQUEST_RECONNECT_WAIT_MS),
      };
      waits.add(wait);
      this.#waits.set(serverId, waits);
    });
  }

  update(serverId: string, phase: RemoteRecoveryStatus["phase"]): void {
    this.#phases.set(serverId, phase);
    if (phase === "online") this.settle(serverId, null);
    if (phase === "suspended") this.settle(serverId, new Error(sourceText("error.remote.selectedServerOffline")));
  }

  private settle(serverId: string, error: Error | null): void {
    const waits = this.#waits.get(serverId);
    if (!waits) return;
    this.#waits.delete(serverId);
    for (const wait of waits) {
      clearTimeout(wait.timer);
      if (error) wait.reject(error);
      else wait.resolve();
    }
  }

  /** Fails the waiting requests of a server that the list no longer has. */
  drop(serverId: string, error: Error): void {
    this.#phases.delete(serverId);
    this.settle(serverId, error);
  }

  /** Fails every waiting request. The next recovery status can start a new wait. */
  dropAll(error: Error): void {
    for (const serverId of [...this.#waits.keys()]) this.settle(serverId, error);
    this.#phases.clear();
  }
}
