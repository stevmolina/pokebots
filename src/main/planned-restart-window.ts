import type { ServerSummary } from "@pokebots/contracts/ipc";

type HostRestart = NonNullable<ServerSummary["hostRestart"]>;

/**
 * How long one planned restart can show as "updating". A hosted server restarts its whole machine
 * and restores its disk; one took 18 minutes.
 */
export const PLANNED_RESTART_WINDOW_MS = 30 * 60_000;

interface Window {
  readonly since: number;
  /** The build that the host ran when it announced the restart. Null when the app did not know it. */
  readonly build: string | null;
  version: string | null;
}

/**
 * The time that a joined server is away for a planned update, as one window per server.
 *
 * A host that announced a restart can come back on the old build for a while, for example when it
 * backs up its files first, and then go away again. A host on the old build does not announce the
 * restart a second time, so without the window the notice goes and comes back. The window keeps
 * the notice through those reconnects. It ends when the host runs another build, when the host says
 * that no restart is planned, or after `PLANNED_RESTART_WINDOW_MS`.
 */
export class PlannedRestartWindow {
  readonly #windows = new Map<string, Window>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** The host said that it restarts. A second message keeps the first start and the first build. */
  announce(serverId: string, build: string | null, version: string | null): void {
    const current = this.#windows.get(serverId);
    if (current && !this.#expired(current)) current.version = version;
    else this.#windows.set(serverId, { since: this.#now(), build, version });
  }

  /** The host said that no restart is planned, or the server is gone. */
  end(serverId: string): void {
    this.#windows.delete(serverId);
  }

  /** A new connection. What to keep showing until the build of the host is known, or null. */
  onConnected(serverId: string): HostRestart | null {
    const current = this.#windows.get(serverId);
    if (!current) return null;
    if (this.#expired(current)) {
      this.#windows.delete(serverId);
      return null;
    }
    // Without a known first build, nothing says that the host runs another one later.
    if (current.build === null) return null;
    return { state: "restarting", version: current.version };
  }

  /** The build that a connection reported. False when the window ended: the host runs another build. */
  onBuild(serverId: string, hostAppVersion: string | null): boolean {
    const current = this.#windows.get(serverId);
    if (!current) return false;
    if (hostAppVersion === null || hostAppVersion === current.build) return !this.#expired(current);
    this.#windows.delete(serverId);
    return false;
  }

  #expired(window: Window): boolean {
    return this.#now() - window.since >= PLANNED_RESTART_WINDOW_MS;
  }
}
