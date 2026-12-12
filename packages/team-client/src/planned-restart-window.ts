import type { ServerSummary } from "@pokebots/contracts/ipc";

type HostRestart = NonNullable<ServerSummary["hostRestart"]>;

/**
 * How long one planned restart can show as "updating". A hosted server restarts its whole machine
 * and restores its disk; one took 18 minutes.
 */
export const PLANNED_RESTART_WINDOW_MS = 30 * 60_000;

// The peer can report a closed channel before Signal reports the host offline.
// Keep protocol failures and access refusals visible.
const disconnects = new Set([
  "http/503/remote_disconnected",
  "signal/host_unavailable",
  "signal/disconnect",
  "transport/connect_failed",
  "webrtc/channel/closed",
  "webrtc/ice/closed",
  "webrtc/ice/disconnected",
]);

export function isHostDisconnect(reference: string | null | undefined): boolean {
  return Boolean(reference && (disconnects.has(reference) || reference.startsWith("network/")));
}

export interface PlannedRestart {
  readonly since: number;
  /** The build that the host ran when it announced the restart. Null when the app did not know it. */
  build: string | null;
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
  readonly #windows = new Map<string, PlannedRestart>();
  readonly #now: () => number;
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #onExpire: ((serverId: string) => void) | undefined;

  constructor(now: () => number = Date.now, onExpire?: (serverId: string) => void) {
    this.#now = now;
    this.#onExpire = onExpire;
  }

  /** The host said that it restarts. A second message keeps the first start and the first build. */
  announce(serverId: string, build: string | null, version: string | null): void {
    const current = this.#windows.get(serverId);
    if (current && !this.#expired(current)) current.version = version;
    else this.restore(serverId, { since: this.#now(), build, version });
  }

  /** A desktop update can restart the client while its host is still away. */
  snapshot(serverId: string): PlannedRestart | null {
    const current = this.#windows.get(serverId);
    return current && !this.#expired(current) ? { ...current } : null;
  }

  restore(serverId: string, saved: PlannedRestart): void {
    this.end(serverId);
    const elapsed = this.#now() - saved.since;
    if (elapsed < 0 || elapsed >= PLANNED_RESTART_WINDOW_MS) return;
    this.#windows.set(serverId, { ...saved });
    if (this.#onExpire)
      this.#timers.set(
        serverId,
        setTimeout(() => {
          this.end(serverId);
          this.#onExpire?.(serverId);
        }, PLANNED_RESTART_WINDOW_MS - elapsed),
      );
  }

  /** The host said that no restart is planned, or the server is gone. */
  end(serverId: string): void {
    this.#windows.delete(serverId);
    clearTimeout(this.#timers.get(serverId));
    this.#timers.delete(serverId);
  }

  dispose(): void {
    for (const serverId of this.#windows.keys()) this.end(serverId);
  }

  /** A new connection. What to keep showing until the build of the host is known, or null. */
  onConnected(serverId: string): HostRestart | null {
    const current = this.#windows.get(serverId);
    if (!current) return null;
    if (this.#expired(current)) {
      this.end(serverId);
      return null;
    }
    return { state: "restarting", version: current.version };
  }

  /** The build that a connection reported. False when the window ended: the host runs another build. */
  onBuild(serverId: string, hostAppVersion: string | null): boolean {
    const current = this.#windows.get(serverId);
    if (!current) return false;
    if (this.#expired(current)) {
      this.end(serverId);
      return false;
    }
    if (current.build === null && hostAppVersion !== null) current.build = hostAppVersion;
    if (hostAppVersion === null || hostAppVersion === current.build) return true;
    this.end(serverId);
    return false;
  }

  /** A release status can prove the target build only when it includes its commit. */
  onReleaseVersion(serverId: string, version: string): boolean {
    const current = this.#windows.get(serverId);
    if (!current) return false;
    if (current.version?.includes("+") && current.version === version) {
      this.end(serverId);
      return false;
    }
    return this.onConnected(serverId) !== null;
  }

  #expired(window: PlannedRestart): boolean {
    return this.#now() - window.since >= PLANNED_RESTART_WINDOW_MS;
  }
}
