import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { DEFAULT_MACHINE_ALERT_SETTINGS } from "@pokebots/contracts/ipc";
import {
  SESSION_RUNNER_NO_THREAD_LIMIT,
  type SessionRunnerLoad,
  type SessionRunnerReadiness,
} from "@pokebots/contracts/team-protocol/session-runner-v2";
import { Effect } from "effect";
import { MachineMetricsSampler } from "./machine-metrics";

const SAMPLE_INTERVAL_MS = 30_000;
const READINESS_INTERVAL_MS = 180_000;
const CPU_WINDOW_MS = 180_000;
const LOW_MEMORY_BYTES = 1_073_741_824;
const MIN_DISK_BYTES = 1_073_741_824;
const SAMPLE_GAP_MAX_MS = 60_000;
/** A turn that just started counts this much, because its processes are not in a reading yet. */
export const TURN_RESERVE_BYTES = 300 * 1_048_576;
const TURN_RESERVE_CPU_PERCENT = 5;
/** A machine under pressure stays there until it is this far inside the thresholds, so it does not flap. */
const RECOVER_CPU_PERCENT = 5;
const RECOVER_BYTES = 256 * 1_048_576;
const COMMAND_TIMEOUT_MS = 15_000;
const GITHUB_PROBE_URL = "https://github.com/stevmolina/pokebots.git";

/** Keep the desktop runner client off OVH, where the standalone runner handles sessions. */
export async function isOvhMachine(): Promise<boolean> {
  if (process.env.AGENTS_MACHINE?.trim().toLowerCase() === "ovh") return true;
  const marker = await readFile(join(homedir(), ".agents-machine"), "utf8").catch(() => "");
  return marker.trim().toLowerCase() === "ovh";
}

interface MachineReading {
  cpuPercent: number | null;
  memoryAvailableBytes: number | null;
  diskFreeBytes: number | null;
  /** Host PSI some avg10, Docker and native alike. Null/omitted: no pressure signal, never pressure. */
  hostCpuSomePercent?: number | null;
  hostMemorySomePercent?: number | null;
  /** Cgroup PSI full avg10: the process quota is exhausted. */
  cgroupCpuFullPercent?: number | null;
  /** CPU use against the cgroup quota, null on a native host with no quota. */
  quotaCpuPercent?: number | null;
}

/** PSI thresholds from `server-pressure`: at these, work already waits for CPU or memory. */
const PRESSURE_CPU_SOME_PERCENT = 60;
const PRESSURE_MEMORY_SOME_PERCENT = 20;
const PRESSURE_CPU_FULL_PERCENT = 20;

export interface ResourceSample extends MachineReading {
  at: number;
}

export interface SessionRunnerSnapshot {
  load: SessionRunnerLoad;
  readiness: SessionRunnerReadiness;
  busy: boolean;
}

export interface SessionRunnerMetricsDeps {
  readonly readMachine?: () => Promise<MachineReading>;
  readonly checkReadiness?: () => Promise<SessionRunnerReadiness>;
  readonly now?: () => number;
  /** Called once when the first sample lands, so the heartbeat can reannounce. */
  readonly onFirstSample?: () => void;
  /** Called when a sample starts or ends pressure, so nobody waits a heartbeat for a recovery. */
  readonly onBusyChanged?: () => void;
}

/**
 * The limit that the owner of this computer set with POKEBOTS_RUNNER_MAX_THREADS. Without one there is no
 * limit: CPU, memory and disk decide.
 */
export function runnerMaxThreads(): number {
  const raw = Number(process.env.POKEBOTS_RUNNER_MAX_THREADS);
  return Number.isInteger(raw) && raw > 0
    ? Math.min(raw, SESSION_RUNNER_NO_THREAD_LIMIT)
    : SESSION_RUNNER_NO_THREAD_LIMIT;
}

/** Released runners report a limit of 4 and refuse at it, so every reported limit below "none" counts. */
export function threadLimitReached(runningThreads: number, maxThreads: number): boolean {
  return maxThreads < SESSION_RUNNER_NO_THREAD_LIMIT && runningThreads >= maxThreads;
}

/** Auto cannot send a chat elsewhere based on an incomplete reading, even from the home. */
export function hasRunnerLoad(load: SessionRunnerLoad | undefined): load is RequiredRunnerLoad {
  return (
    load !== undefined &&
    load.cpuPercent !== null &&
    load.cpuPercent >= 0 &&
    load.cpuPercent <= 100 &&
    Number.isSafeInteger(load.runningThreads) &&
    load.runningThreads >= 0 &&
    Number.isSafeInteger(load.maxThreads) &&
    load.maxThreads > 0 &&
    Number.isFinite(load.memoryAvailableBytes) &&
    Number.isFinite(load.diskFreeBytes)
  );
}

type RequiredRunnerLoad = { [K in keyof SessionRunnerLoad]: NonNullable<SessionRunnerLoad[K]> };

/**
 * Whether CPU, memory or disk is too tight for one more turn. A missing reading is never pressure.
 * `reserved` counts the turns that the readings do not show yet.
 */
export function isResourcePressured(
  load: Pick<SessionRunnerLoad, "cpuPercent" | "memoryAvailableBytes" | "diskFreeBytes"> & Partial<MachineReading>,
  reserved = 0,
  wasPressured = false,
): boolean {
  const { cpuPercent, memoryAvailableBytes, diskFreeBytes } = load;
  const cpuMargin = wasPressured ? RECOVER_CPU_PERCENT : 0;
  const byteMargin = wasPressured ? RECOVER_BYTES : 0;
  const psiMargin = wasPressured ? RECOVER_CPU_PERCENT : 0;
  const over = (value: number | null | undefined, threshold: number) =>
    value !== null && value !== undefined && value >= threshold - psiMargin;
  return (
    (cpuPercent !== null &&
      cpuPercent + reserved * TURN_RESERVE_CPU_PERCENT >= DEFAULT_MACHINE_ALERT_SETTINGS.cpuPercent - cpuMargin) ||
    (load.quotaCpuPercent !== null &&
      load.quotaCpuPercent !== undefined &&
      load.quotaCpuPercent + reserved * TURN_RESERVE_CPU_PERCENT >=
        DEFAULT_MACHINE_ALERT_SETTINGS.cpuPercent - cpuMargin) ||
    over(load.hostCpuSomePercent, PRESSURE_CPU_SOME_PERCENT) ||
    over(load.hostMemorySomePercent, PRESSURE_MEMORY_SOME_PERCENT) ||
    over(load.cgroupCpuFullPercent, PRESSURE_CPU_FULL_PERCENT) ||
    (memoryAvailableBytes !== null &&
      memoryAvailableBytes - reserved * TURN_RESERVE_BYTES < LOW_MEMORY_BYTES + byteMargin) ||
    (diskFreeBytes !== null && diskFreeBytes < MIN_DISK_BYTES + byteMargin)
  );
}

/**
 * How busy the processor is, in percent points, so Auto can rank the machines that have room. Memory
 * and disk only say whether one more turn fits: they never rank. Undefined under pressure or at a limit
 * of the owner. A CPU pressure signal counts as its share of the threshold where it becomes pressure.
 * A reserved turn counts the same on each machine, because the heartbeat does not say how many cores
 * a runner has.
 */
export function runnerPressure(load: RequiredRunnerLoad & Partial<MachineReading>, reserved = 0): number | undefined {
  if (threadLimitReached(load.runningThreads, load.maxThreads) || isResourcePressured(load, reserved)) return undefined;
  const busiest = Math.max(
    load.cpuPercent,
    load.quotaCpuPercent ?? 0,
    ((load.hostCpuSomePercent ?? 0) * 100) / PRESSURE_CPU_SOME_PERCENT,
    ((load.cgroupCpuFullPercent ?? 0) * 100) / PRESSURE_CPU_FULL_PERCENT,
  );
  return busiest + reserved * TURN_RESERVE_CPU_PERCENT;
}

/** Mean CPU over the trailing 3 minutes. Samples without a reading do not count. */
export function averageCpuPercent(samples: readonly ResourceSample[], nowMs: number): number | null {
  const recent = samples.filter(
    (sample) => sample.at >= nowMs - CPU_WINDOW_MS && sample.at <= nowMs && sample.cpuPercent !== null,
  );
  if (recent.length === 0) return null;
  let sum = 0;
  for (const sample of recent) sum += sample.cpuPercent ?? 0;
  return Math.round(sum / recent.length);
}

function runCheck(file: string, args: readonly string[]): Promise<boolean> {
  return new Promise((resolve) => {
    // No terminal is given to git: a credential prompt must fail fast, never hang.
    const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
    execFile(file, [...args], { timeout: COMMAND_TIMEOUT_MS, maxBuffer: 64 * 1024, env }, (error) => {
      // Only the exit status matters. Stdout and stderr are dropped, never logged.
      resolve(!error);
    });
  });
}

async function defaultCheckReadiness(): Promise<SessionRunnerReadiness> {
  const claude = process.env.OPENBOT_CLAUDE_PATH ?? "claude";
  const codex = process.env.OPENBOT_CODEX_PATH ?? "codex";
  const [claudeOk, codexOk, githubOk] = await Promise.all([
    runCheck(claude, ["auth", "status"]),
    runCheck(codex, ["login", "status"]),
    runCheck("git", ["ls-remote", GITHUB_PROBE_URL, "HEAD"]),
  ]);
  return { claude: claudeOk, codex: codexOk, github: githubOk };
}

/**
 * Samples resource use and AI program readiness for the session runner heartbeat.
 * The home measures itself with the same rules. Sampling runs in the background;
 * `snapshot` only reads the latest values and never blocks.
 */
export class SessionRunnerMetrics {
  readonly #dataPath: string;
  readonly #readMachine: () => Promise<MachineReading>;
  readonly #checkReadiness: () => Promise<SessionRunnerReadiness>;
  readonly #now: () => number;
  #sampler: MachineMetricsSampler | null = null;
  #samples: ResourceSample[] = [];
  #readiness: SessionRunnerReadiness = { claude: false, codex: false, github: false };
  #lastReadinessAt = 0;
  #timer: ReturnType<typeof setInterval> | null = null;
  #collecting = false;
  #onFirstSample: (() => void) | null;
  #firstSampleSent = false;
  #onBusyChanged: (() => void) | null;
  #pressured = false;

  constructor(dataPath: string, deps: SessionRunnerMetricsDeps = {}) {
    this.#dataPath = dataPath;
    try {
      mkdirSync(dataPath, { recursive: true, mode: 0o700 });
    } catch {
      // Disk readings report null when the path is unusable.
    }
    this.#readMachine = deps.readMachine ?? this.#defaultReadMachine;
    this.#checkReadiness = deps.checkReadiness ?? defaultCheckReadiness;
    this.#now = deps.now ?? Date.now;
    this.#onFirstSample = deps.onFirstSample ?? null;
    this.#onBusyChanged = deps.onBusyChanged ?? null;
  }

  /** True once a sample has landed and the heartbeat numbers mean something. */
  hasSamples(): boolean {
    return this.#samples.length > 0;
  }

  /** Starts sampling now and every 30 s. Safe to call twice. */
  start(): void {
    if (this.#timer !== null) return;
    void this.#collect();
    const timer = setInterval(() => {
      void this.#collect();
    }, SAMPLE_INTERVAL_MS);
    if (typeof timer === "object" && typeof timer.unref === "function") timer.unref();
    this.#timer = timer;
  }

  stop(): void {
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
  }

  snapshot(runningThreads: number, maxThreads: number): SessionRunnerSnapshot {
    const at = this.#now();
    const reading = this.#reading(at);
    // Pressure fields stay local: the wire load keeps its released shape.
    const load: SessionRunnerLoad = {
      cpuPercent: reading.cpuPercent,
      memoryAvailableBytes: reading.memoryAvailableBytes,
      diskFreeBytes: reading.diskFreeBytes,
      runningThreads,
      maxThreads,
    };
    this.#updatePressure(reading);
    const busy = threadLimitReached(runningThreads, maxThreads) || this.#pressured;
    return { load, readiness: { ...this.#readiness }, busy };
  }

  /** The CPU signals of the latest sample that stay local, so only this computer can rank with them. */
  cpuSignals(): Pick<MachineReading, "quotaCpuPercent" | "hostCpuSomePercent" | "cgroupCpuFullPercent"> {
    const { quotaCpuPercent, hostCpuSomePercent, cgroupCpuFullPercent } = this.#reading(this.#now());
    return {
      quotaCpuPercent: quotaCpuPercent ?? null,
      hostCpuSomePercent: hostCpuSomePercent ?? null,
      cgroupCpuFullPercent: cgroupCpuFullPercent ?? null,
    };
  }

  /** Whether memory holds new turns now. */
  lowMemory(): boolean {
    const { memoryAvailableBytes } = this.#reading(this.#now());
    return memoryAvailableBytes !== null && memoryAvailableBytes < LOW_MEMORY_BYTES + RECOVER_BYTES;
  }

  #reading(at: number): MachineReading {
    const latest = this.#samples[this.#samples.length - 1];
    // A heartbeat can still fire while sampling has stalled. Do not refresh old readings.
    const fresh = latest && at >= latest.at && at - latest.at <= SAMPLE_GAP_MAX_MS ? latest : null;
    return {
      cpuPercent: fresh?.cpuPercent == null ? null : averageCpuPercent(this.#samples, at),
      memoryAvailableBytes: fresh?.memoryAvailableBytes ?? null,
      diskFreeBytes: fresh?.diskFreeBytes ?? null,
      hostCpuSomePercent: fresh?.hostCpuSomePercent ?? null,
      hostMemorySomePercent: fresh?.hostMemorySomePercent ?? null,
      cgroupCpuFullPercent: fresh?.cgroupCpuFullPercent ?? null,
      quotaCpuPercent: fresh?.quotaCpuPercent ?? null,
    };
  }

  #updatePressure(reading: MachineReading): boolean {
    const before = this.#pressured;
    this.#pressured = isResourcePressured(reading, 0, before);
    return this.#pressured !== before;
  }

  async #collect(): Promise<void> {
    if (this.#collecting) return;
    this.#collecting = true;
    try {
      const at = this.#now();
      let machine: MachineReading;
      try {
        machine = await this.#readMachine();
      } catch {
        machine = { cpuPercent: null, memoryAvailableBytes: null, diskFreeBytes: null };
      }
      this.#samples.push({ at, ...machine });
      this.#samples = this.#samples.filter((sample) => sample.at >= at - CPU_WINDOW_MS);
      if (this.#updatePressure(this.#reading(at)) && this.#timer !== null) this.#onBusyChanged?.();
      if (!this.#firstSampleSent || at - this.#lastReadinessAt >= READINESS_INTERVAL_MS) {
        this.#lastReadinessAt = at;
        try {
          this.#readiness = await this.#checkReadiness();
        } catch {
          this.#readiness = { claude: false, codex: false, github: false };
        }
      }
      if (!this.#firstSampleSent && this.#timer !== null) {
        this.#firstSampleSent = true;
        this.#onFirstSample?.();
      }
    } finally {
      this.#collecting = false;
    }
  }

  #defaultReadMachine = async (): Promise<MachineReading> => {
    this.#sampler ??= new MachineMetricsSampler(this.#dataPath);
    const metrics = await Effect.runPromise(this.#sampler.read());
    const pressure = await Effect.runPromise(this.#sampler.readPressure());
    return {
      cpuPercent: metrics.cpuPercent,
      memoryAvailableBytes: metrics.memoryAvailableBytes,
      diskFreeBytes: metrics.diskFreeBytes,
      hostCpuSomePercent: pressure.hostCpuSomePercent,
      hostMemorySomePercent: pressure.hostMemorySomePercent,
      cgroupCpuFullPercent: pressure.cgroupCpuFullPercent,
      quotaCpuPercent: pressure.quotaCpuPercent,
    };
  };
}
