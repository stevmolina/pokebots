import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { DEFAULT_MACHINE_ALERT_SETTINGS } from "@pokebots/contracts/ipc";
import type { SessionRunnerLoad, SessionRunnerReadiness } from "@pokebots/contracts/team-protocol/session-runner-v2";
import { Effect } from "effect";
import { MachineMetricsSampler } from "./machine-metrics";

const SAMPLE_INTERVAL_MS = 30_000;
const READINESS_INTERVAL_MS = 180_000;
const CPU_WINDOW_MS = 180_000;
const LOW_MEMORY_BYTES = 1_073_741_824;
const MIN_DISK_BYTES = 1_073_741_824;
const LOW_MEMORY_BUSY_MS = 300_000;
const SAMPLE_GAP_MAX_MS = 60_000;
const DEFAULT_MAX_THREADS = 4;
const COMMAND_TIMEOUT_MS = 15_000;
const GITHUB_PROBE_URL = "https://github.com/stevmolina/pokebots.git";

/** Honor the same machine restriction in the app and the standalone runner, even after a rename. */
export async function machineExcludedFromAuto(): Promise<boolean> {
  if (process.env.AGENTS_MACHINE?.trim().toLowerCase() === "ovh") return true;
  const marker = await readFile(join(homedir(), ".agents-machine"), "utf8").catch(() => "");
  return marker.trim().toLowerCase() === "ovh";
}

interface MachineReading {
  cpuPercent: number | null;
  memoryAvailableBytes: number | null;
  diskFreeBytes: number | null;
}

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
}

/** Per-runner thread limit from POKEBOTS_RUNNER_MAX_THREADS, a finite positive integer, default 4. */
export function runnerMaxThreads(): number {
  const raw = Number(process.env.POKEBOTS_RUNNER_MAX_THREADS);
  return Number.isInteger(raw) && Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_MAX_THREADS;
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

/** Prefer the machine with the most room on its tightest resource. One GiB is the reserve for RAM and disk. */
export function runnerPressure(load: RequiredRunnerLoad): number | undefined {
  const { runningThreads, maxThreads, cpuPercent, memoryAvailableBytes, diskFreeBytes } = load;
  if (
    runningThreads >= maxThreads ||
    cpuPercent >= DEFAULT_MACHINE_ALERT_SETTINGS.cpuPercent ||
    memoryAvailableBytes < LOW_MEMORY_BYTES ||
    diskFreeBytes < MIN_DISK_BYTES
  )
    return undefined;
  return Math.max(
    cpuPercent / 100,
    runningThreads / maxThreads,
    LOW_MEMORY_BYTES / memoryAvailableBytes,
    MIN_DISK_BYTES / diskFreeBytes,
  );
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

/** True only after five full minutes of contiguous low samples below 1 GiB. Gaps over 60 s break the spell. */
export function isLowMemoryBusy(samples: readonly ResourceSample[], nowMs: number): boolean {
  const windowStart = nowMs - LOW_MEMORY_BUSY_MS;
  const recent = samples
    .filter((sample) => sample.at >= windowStart - SAMPLE_INTERVAL_MS && sample.at <= nowMs)
    .sort((a, b) => a.at - b.at);
  if (recent.length < 2) return false;
  const latest = recent[recent.length - 1];
  if (!latest || nowMs - latest.at > SAMPLE_GAP_MAX_MS) return false;
  if (latest.at - (recent[0]?.at ?? latest.at) < LOW_MEMORY_BUSY_MS) return false;
  for (let index = 1; index < recent.length; index += 1) {
    const prev = recent[index - 1];
    const curr = recent[index];
    if (!prev || !curr || curr.at - prev.at > SAMPLE_GAP_MAX_MS) return false;
  }
  return recent.every(
    (sample) => sample.memoryAvailableBytes !== null && sample.memoryAvailableBytes < LOW_MEMORY_BYTES,
  );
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
    const latest = this.#samples[this.#samples.length - 1];
    // A heartbeat can still fire while sampling has stalled. Do not refresh old readings.
    const fresh = latest && at >= latest.at && at - latest.at <= SAMPLE_GAP_MAX_MS ? latest : null;
    const load: SessionRunnerLoad = {
      cpuPercent: fresh?.cpuPercent == null ? null : averageCpuPercent(this.#samples, at),
      memoryAvailableBytes: fresh?.memoryAvailableBytes ?? null,
      diskFreeBytes: fresh?.diskFreeBytes ?? null,
      runningThreads,
      maxThreads,
    };
    const busy = runningThreads >= maxThreads || isLowMemoryBusy(this.#samples, at);
    return { load, readiness: { ...this.#readiness }, busy };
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
      // Keep one extra sample before the cutoff so timer jitter cannot fake a full window.
      const cutoff = at - LOW_MEMORY_BUSY_MS - SAMPLE_INTERVAL_MS;
      this.#samples = this.#samples.filter((sample) => sample.at >= cutoff);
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
    return {
      cpuPercent: metrics.cpuPercent,
      memoryAvailableBytes: metrics.memoryAvailableBytes,
      diskFreeBytes: metrics.diskFreeBytes,
    };
  };
}
