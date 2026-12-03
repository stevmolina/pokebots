import { sourceText } from "@pokebots/i18n/source";

/** Includes time spent in the native bridge and account service. */
export const FOREGROUND_ATTEMPT_MS = 15_000;
export const KEPT_PATH_PROBE_MS = 2_500;

export async function finishForegroundAttempt(
  attempt: Promise<void>,
  expiresAt: number,
  isCurrent: () => boolean,
  cancel: () => void,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      attempt,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => {
            if (!isCurrent()) {
              reject(new Error(sourceText("error.remote.appInBackground")));
              return;
            }
            cancel();
            reject(new Error(sourceText("error.remote.desktopDidNotConnect")));
          },
          Math.max(0, expiresAt - Date.now()),
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

interface ConnectionWait {
  resolve: () => void;
  reject: (error: Error) => void;
}

/** The servers in the quiet time of a return to the app, and the requests that wait for each one. */
export class ConnectionWaits {
  readonly #resuming = new Set<string>();
  readonly #waits = new Map<string, Set<ConnectionWait>>();

  /** A request to a server in its quiet return waits for the connection, instead of failing at once. */
  whenConnected = (serverId: string): Promise<void> =>
    this.#resuming.has(serverId)
      ? new Promise<void>((resolve, reject) => {
          const waits = this.#waits.get(serverId) ?? new Set();
          waits.add({ resolve, reject });
          this.#waits.set(serverId, waits);
        })
      : Promise.resolve();

  setResuming(serverId: string, resuming: boolean): void {
    if (resuming) this.#resuming.add(serverId);
    else this.#resuming.delete(serverId);
  }

  /** Sends the waiting requests of a server, or fails them with `error`. */
  settle = (serverId: string, error: Error | null): void => {
    const waits = this.#waits.get(serverId);
    if (!waits) return;
    this.#waits.delete(serverId);
    for (const wait of waits) {
      if (error) wait.reject(error);
      else wait.resolve();
    }
  };

  /** Fails the waiting requests of a server that the list no longer has. */
  drop(serverId: string, error: Error): void {
    this.#resuming.delete(serverId);
    this.settle(serverId, error);
  }

  /** Fails every waiting request. The next return to the app starts a new quiet time. */
  dropAll(error: Error): void {
    for (const serverId of [...this.#waits.keys()]) this.settle(serverId, error);
    this.#resuming.clear();
  }
}
