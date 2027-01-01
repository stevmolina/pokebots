/**
 * Lets a computer on battery power sleep while its user is away.
 *
 * An open WebRTC connection holds a macOS "no idle sleep" assertion (`WebRTC has active
 * PeerConnections`). The connections closed only on `suspend`, which that assertion prevents, so a
 * Mac with a joined server never slept and its battery drained.
 *
 * The computer is let go when all of these are true: it is on battery, the user did not choose to
 * keep it awake on battery, the screen is locked or the computer was idle for
 * {@link IDLE_RELEASE_SECONDS}, and no work runs. The connections come back when one of these stops
 * being true. On the power adapter nothing changes.
 *
 * While work runs on battery, one power save blocker holds the computer awake. It has a time limit:
 * after {@link WORK_HOLD_LIMIT_MS} with the user away, turns no longer hold the computer, so a turn
 * that never ends cannot empty the battery.
 */
export const IDLE_RELEASE_SECONDS = 10 * 60;
export const WORK_HOLD_LIMIT_MS = 2 * 60 * 60_000;
/** The connections stay this long after work ends, so that its last events reach the other devices. */
export const RELEASE_SETTLE_MS = 60_000;
const CHECK_MS = 15_000;
/** The connections are closed: a user who comes back must not wait for them. */
const RELEASED_CHECK_MS = 3_000;

export type IdleState = "active" | "idle" | "locked" | "unknown";

/** What runs now. Each entry is a short name for the log. */
export interface IdleReleaseWork {
  /** Turns and other background work. It holds the computer until the time limit. */
  tasks: readonly string[];
  /** Calls, transfers and remote desktop. A connection that carries one is never closed. */
  live: readonly string[];
  /** A request in flight or a device that was used a moment ago. It only delays the release. */
  recent: readonly string[];
}

export interface IdleReleaseOptions {
  onBattery: () => boolean;
  /** Electron `powerMonitor.getSystemIdleState`. */
  idleState: (idleSeconds: number) => IdleState;
  /** The user chose to keep this computer awake on battery power. */
  keepsAwake: () => boolean;
  work: () => Promise<IdleReleaseWork>;
  /** Closes the connections. Called again on each check, to close one that opened since. */
  release: () => Promise<void>;
  /** Connects again. */
  restore: () => Promise<void>;
  /** Electron `powerSaveBlocker.start("prevent-app-suspension")`. */
  startBlocker: () => number;
  stopBlocker: (id: number) => void;
  log: (message: string) => void;
  now?: () => number;
  workLimitMs?: number;
  settleMs?: number;
}

export class IdleRelease {
  readonly #options: IdleReleaseOptions;
  readonly #now: () => number;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #running: Promise<void> | null = null;
  #again = false;
  #released = false;
  /** Between `suspend` and `resume`, which includes the dark wakes. Nothing connects then. */
  #asleep = false;
  #disposed = false;
  #blocker: number | null = null;
  /** When work started to hold the computer with the user away. */
  #heldSince: number | null = null;
  #expired = false;
  /** Since when nothing kept the connections open. */
  #quietSince: number | null = null;

  constructor(options: IdleReleaseOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  get released(): boolean {
    return this.#released;
  }

  /** Checks now, then on a timer until `dispose`. */
  start(): void {
    void this.check();
  }

  /**
   * Reads the power, the user and the work, and releases or restores. Called on a timer and on each
   * power event. Checks do not overlap: a call during a check runs one more check after it.
   */
  check(): Promise<void> {
    if (this.#running) {
      this.#again = true;
      return this.#running;
    }
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    const running = (async () => {
      do {
        this.#again = false;
        try {
          await this.#check();
        } catch (error) {
          this.#options.log(`The battery check failed: ${error instanceof Error ? error.message : "unknown error"}`);
        }
      } while (this.#again && !this.#disposed);
      this.#running = null;
      if (this.#disposed) return;
      this.#timer = setTimeout(() => void this.check(), this.#released ? RELEASED_CHECK_MS : CHECK_MS);
      this.#timer.unref?.();
    })();
    this.#running = running;
    return running;
  }

  /** The computer goes to sleep. */
  suspend(): void {
    this.#asleep = true;
    this.#dropBlocker();
  }

  /** The user can see the computer again: it woke, or the screen unlocked. It connects again. */
  async resume(): Promise<void> {
    this.#asleep = false;
    this.#quietSince = null;
    this.#heldSince = null;
    this.#expired = false;
    await this.#restore("the computer woke or unlocked");
    await this.check();
  }

  async dispose(): Promise<void> {
    this.#disposed = true;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    await this.#running;
    this.#dropBlocker();
  }

  async #check(): Promise<void> {
    if (this.#disposed) return;
    // A missed `resume` must not leave the computer without connections while a user works on it.
    if (this.#asleep && this.#options.idleState(IDLE_RELEASE_SECONDS) === "active") this.#asleep = false;
    if (this.#asleep) return;
    if (!this.#eligible()) return this.#stayConnected();
    const work = await this.#options.work();
    // The answer took a moment: the computer can sleep or get its power adapter in that time.
    if (this.#disposed || this.#asleep) return;
    if (!this.#eligible()) return this.#stayConnected();
    const idle = this.#options.idleState(IDLE_RELEASE_SECONDS);
    const away = idle === "idle" || idle === "locked";
    const working = this.#holdFor(work, away);
    if (!away || working) {
      this.#quietSince = null;
      await this.#restore(working ? `work runs (${[...work.live, ...work.tasks].join(", ")})` : "the user is back");
      return;
    }
    if (work.recent.length > 0 && !this.#released) {
      this.#quietSince = null;
      return;
    }
    // A request that started after the release is not cut. The next check closes its connection.
    if (work.recent.length > 0) return;
    const now = this.#now();
    this.#quietSince ??= now;
    if (!this.#released && now - this.#quietSince < (this.#options.settleMs ?? RELEASE_SETTLE_MS)) return;
    if (!this.#released) {
      this.#released = true;
      this.#options.log(`On battery and ${idle}: closing idle connections so this computer can sleep.`);
    }
    await this.#options.release();
  }

  #eligible(): boolean {
    return this.#options.onBattery() && !this.#options.keepsAwake();
  }

  /** Takes or drops the blocker, and tells if the work keeps the connections open. */
  #holdFor(work: IdleReleaseWork, away: boolean): boolean {
    const busy = work.tasks.length > 0 || work.live.length > 0;
    if (!busy || !away) {
      this.#heldSince = null;
      this.#expired = false;
    } else {
      this.#heldSince ??= this.#now();
      if (!this.#expired && this.#now() - this.#heldSince >= (this.#options.workLimitMs ?? WORK_HOLD_LIMIT_MS)) {
        this.#expired = true;
        this.#options.log(
          `Work ran too long on battery (${[...work.live, ...work.tasks].join(", ")}). This computer can sleep.`,
        );
      }
    }
    if (busy && !this.#expired) this.#takeBlocker();
    else this.#dropBlocker();
    return work.live.length > 0 || (work.tasks.length > 0 && !this.#expired);
  }

  #takeBlocker(): void {
    if (this.#blocker !== null) return;
    this.#blocker = this.#options.startBlocker();
    this.#options.log("Keeping this computer awake while work runs on battery.");
  }

  #dropBlocker(): void {
    if (this.#blocker === null) return;
    this.#options.stopBlocker(this.#blocker);
    this.#blocker = null;
  }

  async #stayConnected(): Promise<void> {
    this.#dropBlocker();
    this.#heldSince = null;
    this.#expired = false;
    this.#quietSince = null;
    await this.#restore(this.#options.onBattery() ? "kept awake by choice" : "on power");
  }

  async #restore(reason: string): Promise<void> {
    if (!this.#released) return;
    this.#released = false;
    this.#options.log(`Connecting again: ${reason}.`);
    await this.#options.restore();
  }
}

type PowerEvent = "suspend" | "resume" | "lock-screen" | "unlock-screen" | "on-ac" | "on-battery";

/** The part of Electron `powerMonitor` that {@link watchPower} listens to. */
export interface PowerEvents {
  on(event: PowerEvent | "user-did-become-active", listener: () => void): unknown;
  off(event: PowerEvent | "user-did-become-active", listener: () => void): unknown;
}

/** Checks on each power event, and starts the timer. Returns what stops it all. */
export function watchPower(idleRelease: IdleRelease, power: PowerEvents): () => Promise<void> {
  const check = () => void idleRelease.check();
  const resume = () => void idleRelease.resume();
  const listeners = [
    ["suspend", () => idleRelease.suspend()],
    ["resume", resume],
    ["unlock-screen", resume],
    ["user-did-become-active", resume],
    ["lock-screen", check],
    ["on-ac", check],
    ["on-battery", check],
  ] as const;
  for (const [event, listener] of listeners) power.on(event, listener);
  idleRelease.start();
  return () => {
    for (const [event, listener] of listeners) power.off(event, listener);
    return idleRelease.dispose();
  };
}
