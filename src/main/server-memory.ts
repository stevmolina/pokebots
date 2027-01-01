import { readdir, readFile, readlink, writeFile } from "node:fs/promises";
import { getPriority, setPriority } from "node:os";
import { Deferred, Effect, Fiber, Schema } from "effect";
import { causeHelpers } from "../backend/effect-boundary";
import type { HostMemory, HostMemoryLevel } from "../backend/host-memory";
import { providerProcessIds } from "../backend/provider-processes";
import { PressureGovernor, type PressureSample, readLinuxPressure } from "./server-pressure";

const SAMPLE_INTERVAL_MS = 5_000;
const MIB = 1024 * 1024;
const GIB = 1024 * MIB;
/** A turn that starts counts this much until its provider processes have grown. */
const TURN_RESERVE_BYTES = 300 * MIB;
const TURN_RESERVE_MS = 60_000;
/** A turn that started this short a time ago does not show in the CPU reading yet. */
const RECENT_START_MS = 15_000;
/** New turns wait at this average CPU use of the last minute, and start again below `CPU_RESUME_PERCENT`. */
const CPU_HIGH_PERCENT = 90;
const CPU_RESUME_PERCENT = 85;
/** The CPU that one more turn is expected to use. */
const TURN_CORES = 0.5;
/** A CPU or disk reading older than this limits nothing, so a sampler that stops cannot hold turns. */
const MACHINE_READING_MS = 60_000;
/** New turns wait below this free disk space, and start again `DISK_RECOVER_MARGIN_BYTES` above it. */
const DISK_LOW_BYTES = GIB;
const DISK_RECOVER_MARGIN_BYTES = 256 * MIB;
/**
 * A low level goes back to "ok" only this far above the low threshold, so it does not flap. A ceiling
 * below 2.5 GiB uses a tenth of the ceiling (`lowBytes`).
 */
const RECOVER_MARGIN_BYTES = 256 * MIB;
/** The page cache and the reclaimable slab of a cgroup that do not count as free: see `reclaimableBytes`. */
const RECLAIM_WORKING_SET_BYTES = 128 * MIB;
/**
 * `openbot.service` starts main at -500, and a container starts it at 0. Each process that main starts
 * gets this value, so the OOM killer picks a provider CLI, an MCP server or an agent tool before main.
 */
const CHILD_OOM_SCORE_ADJ = 500;
const PROC_READ_CONCURRENCY = 16;
/**
 * Every process that a provider starts for an agent on a server has this variable, and keeps it when
 * it leaves main's tree. Xvfb, D-Bus and the keyring of a container start before main and do not.
 */
export const AGENT_PROCESS_VARIABLE = "OPENBOT_AGENT_PROCESS";
const AGENT_PROCESS_ENTRY = `\0${AGENT_PROCESS_VARIABLE}=1\0`;
/** Agent processes run at this nice value, so main and the WebRTC host keep the CPU when builds fill it. */
const AGENT_PROCESS_NICE = 10;
/** An orphan that SIGTERM has not ended after this long gets SIGKILL. */
const STOP_GRACE_MS = 5_000;
/** A process younger than this is never stopped, such as the wake-up command that a stopped job's shell runs. */
const STOP_MIN_AGE_MS = 5_000;

export interface ServerMemoryOptions {
  /** True on a hosted server, whose plan sets the memory. */
  hostedPlan: boolean;
  /** Called one time when the memory files cannot be read (the level then stays "ok"), and when a listener fails. */
  onError: (message: string, error: unknown) => void;
  /** Called for each leftover agent process that the server signals to free memory. */
  onAgentProcessStopped?: (process: StoppedAgentProcess) => void;
  /** Called when the CPU or memory pressure changes the number of background turns. */
  onBackgroundTurnLimit?: (limit: number | null, sample: PressureSample | null) => void;
  /** Reads the memory and the pressure of the computer. A check gives its own readings. */
  readMemory?: () => Effect.Effect<MemorySample>;
  readPressure?: () => Effect.Effect<PressureSample | null>;
  /** Reads the CPU and the disk. Without it, neither limits a turn. */
  readMachine?: () => Effect.Effect<MachineSample>;
  now?: () => number;
}

export interface MachineSample {
  cpuPercent: number | null;
  /** The CPUs the server can use. */
  cores: number | null;
  diskFreeBytes: number | null;
}

/** The name is the kernel's short process name. The command line can hold secrets, so it is never read. */
export interface StoppedAgentProcess {
  pid: number;
  name: string;
  rssBytes: number;
  signal: "SIGTERM" | "SIGKILL";
}

/**
 * The variables that each provider process on a server gets, and so every process an agent starts:
 * the marker of `AgentProcesses`, and `cpuLimitModule` (`resources/agent-runtime/cpu-limit.cjs`) in
 * NODE_OPTIONS after the options that Pokebots runs with. Node does not start when a `--require` file
 * is missing, so without the file NODE_OPTIONS stays as it is.
 */
export function agentProcessEnvironment(
  cpuLimitModule: string | null,
  inherited: NodeJS.ProcessEnv = process.env,
): Readonly<Record<string, string>> {
  // Node reads a quoted value in NODE_OPTIONS as one option, so a path with a space works.
  const preload = cpuLimitModule ? `--require=${JSON.stringify(cpuLimitModule)}` : null;
  return {
    [AGENT_PROCESS_VARIABLE]: "1",
    ...(preload ? { NODE_OPTIONS: inherited.NODE_OPTIONS ? `${inherited.NODE_OPTIONS} ${preload}` : preload } : {}),
  };
}

export interface MemorySample {
  /** The effective memory ceiling: the smaller of the machine memory and the cgroup limit. */
  total: number;
  available: number;
}

/**
 * Owns the memory reading of a hosted, self-hosted or container server. Every 5 seconds it reads the
 * memory of its cgroup (v2), such as the systemd unit or the container, and of the machine, and tunes
 * the agent processes (`AgentProcesses`). It also reads how long work waited for the CPU and the memory,
 * and lowers the number of background turns while that is high (`PressureGovernor`). The backend reads the level and the start room through
 * `HostMemory` and holds new turns while the memory, the CPU or the disk is short. It never counts chats.
 * The desktop app does not use it.
 */
export class ServerMemory implements HostMemory {
  readonly #options: ServerMemoryOptions;
  readonly #listeners = new Set<() => void>();
  /** The start times of the turns reserved in the last `TURN_RESERVE_MS`. Each one is its own object, so its release removes only it. */
  readonly #reservations = new Set<{ at: number }>();
  readonly #agentProcesses = new AgentProcesses();
  readonly #pressure = new PressureGovernor();
  #timer: ReturnType<typeof setInterval> | null = null;
  #pending: Deferred.Deferred<void> | null = null;
  #sample: MemorySample | null = null;
  #level: HostMemoryLevel = "ok";
  #readErrorLogged = false;
  #noCgroupLogged = false;
  #cpuReadings: Array<{ at: number; percent: number }> = [];
  #cores: number | null = null;
  #disk: { at: number; freeBytes: number } | null = null;
  #cpuHigh = false;
  #diskLow = false;
  /** The CPU and disk read in progress. A first CPU reading waits, so the memory tick does not wait for it. */
  #machineRead: Fiber.Fiber<void> | null = null;

  readonly hostedPlan: boolean;

  constructor(options: ServerMemoryOptions) {
    this.#options = options;
    this.hostedPlan = options.hostedPlan;
  }

  start(): void {
    if (this.#timer) return;
    void Effect.runPromise(this.tick());
    this.#timer = setInterval(() => void Effect.runPromise(this.tick()), SAMPLE_INTERVAL_MS);
    this.#timer.unref();
  }

  stop(): Effect.Effect<void> {
    return Effect.suspend(() => {
      if (this.#timer) clearInterval(this.#timer);
      this.#timer = null;
      const machineRead = this.#machineRead ? Fiber.interrupt(this.#machineRead) : Effect.void;
      return machineRead.pipe(Effect.andThen(this.#pending ? Deferred.await(this.#pending) : Effect.void));
    });
  }

  level(): HostMemoryLevel {
    return this.#level;
  }

  /** The last reading, or null before the first one and when the memory files cannot be read. */
  sample(): MemorySample | null {
    return this.#sample;
  }

  startRoom(): number {
    this.#expireReservations();
    const now = this.#now();
    const cpu = this.#cpuReadings.findLast((reading) => now - reading.at <= MACHINE_READING_MS);
    if (!cpu) this.#cpuHigh = false;
    if (!this.#disk || now - this.#disk.at > MACHINE_READING_MS) this.#diskLow = false;
    if (this.#level !== "ok" || this.#cpuHigh || this.#diskLow) return 0;
    let recent = 0;
    for (const reservation of this.#reservations) if (now - reservation.at < RECENT_START_MS) recent += 1;
    const sample = this.#sample;
    const memoryRoom = sample
      ? Math.floor(
          (sample.available - this.#reservations.size * TURN_RESERVE_BYTES - lowBytes(sample)) / TURN_RESERVE_BYTES,
        )
      : Number.POSITIVE_INFINITY;
    const cpuRoom =
      cpu && this.#cores !== null
        ? Math.floor((((CPU_HIGH_PERCENT - cpu.percent) / 100) * this.#cores) / TURN_CORES) - recent
        : Number.POSITIVE_INFINITY;
    // A small machine under no pressure can always run one more, when the last start had time to show.
    return Math.max(recent === 0 ? 1 : 0, Math.min(memoryRoom, cpuRoom));
  }

  backgroundTurnLimit(): number | null {
    return this.#pressure.limit();
  }

  reserveTurn(): () => void {
    const reservation = { at: this.#now() };
    this.#reservations.add(reservation);
    this.#level = this.#nextLevel();
    return () => {
      if (this.#reservations.delete(reservation)) this.#level = this.#nextLevel();
    };
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  tick(): Effect.Effect<void> {
    return Effect.suspend(() => {
      if (this.#pending) return Deferred.await(this.#pending);
      const pending = Deferred.makeUnsafe<void>();
      this.#pending = pending;
      return this.#tick().pipe(
        Effect.onExit((exit) =>
          Effect.gen({ self: this }, function* () {
            this.#pending = null;
            yield* Deferred.done(pending, exit);
          }),
        ),
      );
    }).pipe(Effect.uninterruptible);
  }

  #tick = Effect.fn("ServerMemory.tick")(function* (this: ServerMemory) {
    this.#sample = yield* this.#read();
    this.#level = this.#nextLevel();
    this.#startMachineRead();
    yield* this.#readPressure();
    const stopped = yield* this.#agentProcesses.update(this.#bytesToFree(), this.#now());
    for (const agentProcess of stopped) this.#options.onAgentProcessStopped?.(agentProcess);
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch (error) {
        this.#options.onError("A server memory listener failed.", error);
      }
    }
  });

  #readPressure = Effect.fn("ServerMemory.readPressure")(function* (this: ServerMemory) {
    const read = this.#options.readPressure ?? readServerPressure;
    const sample = yield* read();
    const before = this.#pressure.limit();
    this.#pressure.update(sample, this.#pressureShare(), this.#now());
    const limit = this.#pressure.limit();
    if (limit !== before) this.#options.onBackgroundTurnLimit?.(limit, sample);
  });

  /** Where a cut for pressure starts. It is not a limit: with no pressure, nothing counts turns. */
  #pressureShare(): number {
    const size = this.#cores ?? (this.#sample?.total ?? 0) / GIB / 2;
    return Math.max(2, Math.floor(size * 1.5));
  }

  #startMachineRead(): void {
    const read = this.#options.readMachine;
    if (!read || this.#machineRead) return;
    const fiber = Effect.runFork(
      read().pipe(
        Effect.tap((machine) => Effect.sync(() => this.#recordMachine(machine))),
        Effect.catchCause((cause) =>
          Effect.sync(() => this.#options.onError("The server could not read its CPU and disk use.", cause)),
        ),
        Effect.ensuring(Effect.sync(() => (this.#machineRead = null))),
        Effect.asVoid,
      ),
    );
    // A read that needs no wait has ended already, and has cleared the field.
    if (fiber.pollUnsafe() === undefined) this.#machineRead = fiber;
  }

  #recordMachine({ cpuPercent, cores, diskFreeBytes }: MachineSample): void {
    const at = this.#now();
    this.#cores = cores;
    this.#cpuReadings = this.#cpuReadings.filter((reading) => at - reading.at < MACHINE_READING_MS);
    if (cpuPercent !== null) this.#cpuReadings.push({ at, percent: cpuPercent });
    if (this.#cpuReadings.length > 0) {
      const average = this.#cpuReadings.reduce((sum, reading) => sum + reading.percent, 0) / this.#cpuReadings.length;
      this.#cpuHigh = average >= (this.#cpuHigh ? CPU_RESUME_PERCENT : CPU_HIGH_PERCENT);
    } else this.#cpuHigh = false;
    this.#disk = diskFreeBytes === null ? null : { at, freeBytes: diskFreeBytes };
    this.#diskLow =
      diskFreeBytes !== null && diskFreeBytes < DISK_LOW_BYTES + (this.#diskLow ? DISK_RECOVER_MARGIN_BYTES : 0);
  }

  #read = Effect.fn("ServerMemory.read")(function* (this: ServerMemory) {
    if (this.#options.readMemory) return yield* this.#options.readMemory();
    const result = yield* Effect.result(readLinuxMemory());
    if (result._tag === "Success") {
      if (result.success.unit === "unknown" && !this.#noCgroupLogged) {
        this.#noCgroupLogged = true;
        // In a container on cgroup v1, the machine memory is the memory of the host, not the limit.
        this.#options.onError(
          "The server has no cgroup v2 memory limit to read. The memory guard uses the machine memory.",
          null,
        );
      }
      return result.success.sample;
    }
    if (!this.#readErrorLogged) {
      this.#readErrorLogged = true;
      this.#options.onError("The server could not read its memory use.", result.failure.cause);
    }
    return null;
  });

  #nextLevel(): HostMemoryLevel {
    const sample = this.#sample;
    if (!sample) return "ok";
    this.#expireReservations();
    if (sample.available < criticalBytes(sample)) return "critical";
    const free = sample.available - this.#reservations.size * TURN_RESERVE_BYTES;
    const low = lowBytes(sample);
    if (free < low) return "low";
    if (this.#level !== "ok" && free < low + Math.min(RECOVER_MARGIN_BYTES, sample.total * 0.1)) return "low";
    return "ok";
  }

  #expireReservations(): void {
    const now = this.#now();
    for (const reservation of this.#reservations) {
      if (now - reservation.at >= TURN_RESERVE_MS) this.#reservations.delete(reservation);
    }
  }

  /** At the critical level, the memory that brings it back above that level by the recover margin. */
  #bytesToFree(): number {
    const sample = this.#sample;
    if (this.#level !== "critical" || !sample) return 0;
    return criticalBytes(sample) + RECOVER_MARGIN_BYTES - sample.available;
  }

  #now(): number {
    return this.#options.now?.() ?? Date.now();
  }
}

/**
 * Below a ceiling of 2.5 GiB, 512 MiB is more than a fifth of the memory. Pokebots and two agents can
 * then leave less than 512 MiB plus `RECOVER_MARGIN_BYTES` free: a turn's own reservation makes the
 * level "low", and it never goes back to "ok", so no tab opens and no new turn starts (#10311). There
 * the low limit is a fifth of the ceiling, and the recover margin a tenth of it. A larger ceiling keeps
 * 512 MiB and 256 MiB. The low limit stays 64 MiB above the critical one, so a ceiling below 1.6 GiB
 * also goes through "low" before "critical".
 */
function lowBytes(sample: MemorySample): number {
  return Math.max(criticalBytes(sample) + 64 * MIB, sample.total * 0.12, Math.min(512 * MIB, sample.total * 0.2));
}

function criticalBytes(sample: MemorySample): number {
  return Math.max(256 * MIB, sample.total * 0.06);
}

/**
 * The memory of a Linux machine, or of main's cgroup when it has a smaller limit. `unit` says which
 * one limits it. Server settings read it too, for the machine part of Storage.
 */
export const readLinuxMemory = Effect.fn("ServerMemory.readLinux")(function* () {
  const text = yield* memoryIO(() => readFile("/proc/meminfo", "utf8"));
  const machine = yield* Effect.try({
    try: () => parseMeminfo(text),
    catch: (cause) => new HostMemoryFailure({ cause }),
  });
  const unit = yield* readUnitMemory();
  if (typeof unit === "string") return { sample: machine, unit };
  return {
    sample: {
      total: Math.min(machine.total, unit.max),
      available: Math.min(machine.available, Math.max(0, unit.max - unit.current)),
    },
    unit: "limited" as const,
  };
});

function parseMeminfo(text: string): MemorySample {
  const kib = (name: string): number => {
    const match = new RegExp(`^${name}:\\s+(\\d+) kB$`, "m").exec(text);
    if (!match?.[1]) throw new Error(`/proc/meminfo has no ${name}.`);
    return Number(match[1]) * 1024;
  };
  return { total: kib("MemTotal"), available: kib("MemAvailable") };
}

/** The cgroup v2 folder of main, or null on cgroup v1 or a hybrid hierarchy. */
export const readCgroupRoot = Effect.fn("ServerMemory.readCgroupRoot")(function* () {
  const cgroup = (yield* memoryIO(() => readFile("/proc/self/cgroup", "utf8")))
    .split("\n")
    .find((line) => line.startsWith("0::"));
  // A container with its own cgroup namespace sees "0::/", and its limits at /sys/fs/cgroup.
  return cgroup ? `/sys/fs/cgroup${cgroup.slice(3)}` : null;
});

/** Null when the cgroup of main cannot be read, so the pressure then limits nothing. */
const readServerPressure = () =>
  readCgroupRoot().pipe(
    Effect.flatMap(readLinuxPressure),
    Effect.catch(() => Effect.succeed(null)),
  );

/**
 * The limit and the use of main's cgroup, with no reclaimable file cache. "unlimited" when the cgroup
 * has no limit, and "unknown" when there is no cgroup v2 memory controller to read (cgroup v1 or a
 * hybrid hierarchy).
 */
const readUnitMemory = Effect.fn("ServerMemory.readUnit")(function* () {
  const root = yield* readCgroupRoot();
  if (!root) return "unknown";
  // Only a missing file means no memory controller. Another failure is a read error.
  const max = (yield* memoryIO(() => readFile(`${root}/memory.max`, "utf8")).pipe(
    Effect.catchIf(
      ({ cause }) => cause instanceof Error && "code" in cause && cause.code === "ENOENT",
      () => Effect.succeed(null),
    ),
  ))?.trim();
  if (max === undefined) return "unknown";
  if (max === "max") return "unlimited";
  // The two files are not read at one instant. The statistics come first: a cache that grows between
  // the reads then counts as used. Program memory (`anon`) is never free, also when a cache that the
  // kernel took back between the reads makes the difference smaller.
  const stat = yield* memoryIO(() => readFile(`${root}/memory.stat`, "utf8"));
  const current = Number((yield* memoryIO(() => readFile(`${root}/memory.current`, "utf8"))).trim());
  return { max: Number(max), current: Math.max(current - reclaimableBytes(stat), statBytes(stat, "anon")) };
});

function statBytes(memoryStat: string, name: string): number {
  return Number(new RegExp(`^${name} (\\d+)$`, "m").exec(memoryStat)?.[1] ?? 0);
}

/**
 * The part of a cgroup's `memory.current` that the kernel takes back before the OOM killer acts, with
 * the rule of `MemAvailable` (`si_mem_available` in `mm/show_mem.c`): the page cache on both file
 * LRU lists and the reclaimable slab, each less the smaller of its half and a working-set floor. The
 * kernel moves active file pages to the inactive list when the cgroup reaches its limit, so the
 * active part is reclaimable too. Counting only `inactive_file` made a cgroup with a warm cache stay
 * "low" with little program memory in use. Tmpfs and shared memory (`shmem`) are on the anon lists,
 * not the file lists, so they never count. A cgroup has no low watermark of its own, so the floor is
 * fixed; it keeps the binaries and libraries that the processes read from being counted as free.
 */
function reclaimableBytes(memoryStat: string): number {
  const pageCache = statBytes(memoryStat, "active_file") + statBytes(memoryStat, "inactive_file");
  const slab = statBytes(memoryStat, "slab_reclaimable");
  return (
    pageCache -
    Math.min(pageCache / 2, RECLAIM_WORKING_SET_BYTES) +
    slab -
    Math.min(slab / 2, RECLAIM_WORKING_SET_BYTES)
  );
}

interface ProcessEntry {
  pid: number;
  parent: number;
  name: string;
  /** Z for a zombie, which holds no memory. */
  state: string;
  /** The start time in clock ticks since boot. With the pid, it names one process: a pid is reused. */
  start: string;
}

interface Classification {
  start: string;
  exe: string | null;
  marked: boolean;
  /** When this pass first saw the program. */
  seenAt: number;
  /** True once the process had a child: a shell or a build that runs others is never stopped. */
  parent: boolean;
}

/**
 * Tunes the processes that agents start on a server, and stops leftover ones when memory runs out.
 *
 * Main's descendants, other than the Electron processes, get at least `CHILD_OOM_SCORE_ADJ`. A
 * process with `AGENT_PROCESS_VARIABLE` gets it too, and each of its threads gets the nice value
 * `AGENT_PROCESS_NICE`. The variable is the test because a job that an agent detaches, and the
 * workers of a build whose parent the OOM killer took, leave main's tree: the kernel gives them to
 * PID 1. Such an orphan is not part of a provider that runs. When the level is critical, this stops
 * the largest orphans that never had a child and that run for at least `STOP_MIN_AGE_MS`. A shell or
 * a build that runs other programs is never stopped, so the shell of a detached job runs its next
 * command, such as the one that wakes the agent with the exit status, and that new short command is
 * too young to be stopped. A job of one process, such as a preview server, is stopped.
 * A process can end during the pass, so each read, write and signal can fail and is ignored.
 *
 * An Electron process runs the same binary as main. Chromium sets the values of its renderers and GPU
 * process itself, and the zygotes and the GPU broker keep the value of main (-500 in the unit, 0 in a
 * container). `app.getAppMetrics()` does not list the zygotes or the broker, so the binary is the
 * test: with 500, the OOM killer could kill a zygote, and then no new renderer can start. The WebRTC
 * host is a renderer, so the Electron processes also keep their nice value.
 */
class AgentProcesses {
  readonly #known = new Map<number, Classification>();
  /** The orphans that got SIGTERM, when, and whether they got SIGKILL after it. */
  readonly #stopping = new Map<number, { start: string; at: number; killed: boolean }>();

  /** `neededBytes` is the memory to free, 0 when the level is not critical. Returns the processes it signalled. */
  update = Effect.fn("ServerMemory.agentProcesses")(function* (this: AgentProcesses, neededBytes: number, now: number) {
    const electron = yield* optionalMemoryIO(() => readlink("/proc/self/exe"));
    if (electron === null) return [];
    const entries = (yield* Effect.forEach(
      (yield* optionalMemoryIO(() => readdir("/proc"))) ?? [],
      (entry) => (/^\d+$/.test(entry) ? readProcessEntry(Number(entry)) : Effect.succeed(null)),
      // A self-hosted machine can have thousands of processes. Each read holds a file descriptor.
      { concurrency: PROC_READ_CONCURRENCY },
    )).filter((entry) => entry !== null);
    const children = new Map<number, number[]>();
    for (const entry of entries) {
      const siblings = children.get(entry.parent) ?? [];
      siblings.push(entry.pid);
      children.set(entry.parent, siblings);
    }
    const descendants = new Set<number>();
    // A CLI that `pokebots-runner` owns is not a leftover, also after the runner left main's tree.
    const owned = [...providerProcessIds().keys()];
    for (const pid of owned) descendants.add(pid);
    const pending = [...(children.get(process.pid) ?? []), ...owned.flatMap((pid) => children.get(pid) ?? [])];
    for (let pid = pending.pop(); pid !== undefined; pid = pending.pop()) {
      descendants.add(pid);
      pending.push(...(children.get(pid) ?? []));
    }
    const current = new Map(entries.map((entry) => [entry.pid, entry.start]));
    for (const [pid, known] of this.#known) if (current.get(pid) !== known.start) this.#known.delete(pid);
    for (const [pid, stopping] of this.#stopping) if (current.get(pid) !== stopping.start) this.#stopping.delete(pid);

    const classified = yield* Effect.forEach(
      entries.filter((entry) => entry.pid !== process.pid),
      (entry) =>
        Effect.gen({ self: this }, function* () {
          // A new program replaces the environment too. Between its fork and its exec, a child of main
          // still runs Electron with main's environment.
          const exe = yield* optionalMemoryIO(() => readlink(`/proc/${entry.pid}/exe`));
          let known = this.#known.get(entry.pid);
          if (known?.start !== entry.start || known.exe !== exe) {
            // Another user's process cannot be read, and is not an agent's.
            const environment = yield* optionalMemoryIO(() => readFile(`/proc/${entry.pid}/environ`, "latin1"));
            known = {
              start: entry.start,
              exe,
              marked: environment !== null && `\0${environment}`.includes(AGENT_PROCESS_ENTRY),
              seenAt: now,
              parent: false,
            };
            this.#known.set(entry.pid, known);
          }
          if (children.has(entry.pid)) known.parent = true;
          return { entry, known };
        }),
      { concurrency: PROC_READ_CONCURRENCY },
    );
    const agents = classified.filter(
      ({ entry, known }) => known.exe !== electron && (known.marked || descendants.has(entry.pid)),
    );
    yield* Effect.forEach(
      agents,
      ({ entry, known }) =>
        Effect.gen(function* () {
          const path = `/proc/${entry.pid}/oom_score_adj`;
          const text = yield* optionalMemoryIO(() => readFile(path, "utf8"));
          if (text !== null && Number(text.trim()) < CHILD_OOM_SCORE_ADJ) {
            yield* optionalMemoryIO(() => writeFile(path, String(CHILD_OOM_SCORE_ADJ)));
          }
          // Only a marked process: main also starts the Computer Use driver and remote desktop, which
          // answer the user. The nice value belongs to each thread, and a new thread copies the one of
          // the thread that starts it, so each tick looks at every thread again.
          if (!known.marked) return;
          for (const thread of (yield* optionalMemoryIO(() => readdir(`/proc/${entry.pid}/task`))) ?? []) {
            const tid = Number(thread);
            if ((optionalSync(() => getPriority(tid)) ?? AGENT_PROCESS_NICE) < AGENT_PROCESS_NICE) {
              optionalSync(() => setPriority(tid, AGENT_PROCESS_NICE));
            }
          }
        }),
      { concurrency: PROC_READ_CONCURRENCY, discard: true },
    );

    const stopped: StoppedAgentProcess[] = [];
    const orphans = agents.filter(({ entry, known }) => known.marked && !descendants.has(entry.pid));
    let freeing = 0;
    for (const { entry } of orphans) {
      const stopping = this.#stopping.get(entry.pid);
      if (!stopping) continue;
      const rssBytes = (yield* readRssBytes(entry.pid)) ?? 0;
      freeing += rssBytes;
      // One SIGKILL: a process in uninterruptible sleep or a zombie stays listed for a while after it.
      if (!stopping.killed && now - stopping.at >= STOP_GRACE_MS && signal(entry.pid, "SIGKILL")) {
        stopping.killed = true;
        stopped.push({ pid: entry.pid, name: entry.name, rssBytes, signal: "SIGKILL" });
      }
    }
    if (neededBytes <= freeing) return stopped;
    const leaves = yield* Effect.forEach(
      orphans.filter(
        ({ entry, known }) =>
          entry.state !== "Z" &&
          !known.parent &&
          now - known.seenAt >= STOP_MIN_AGE_MS &&
          !this.#stopping.has(entry.pid),
      ),
      ({ entry }) => Effect.map(readRssBytes(entry.pid), (rssBytes) => ({ entry, rssBytes: rssBytes ?? 0 })),
      { concurrency: PROC_READ_CONCURRENCY },
    );
    for (const { entry, rssBytes } of leaves.sort((left, right) => right.rssBytes - left.rssBytes)) {
      if (freeing >= neededBytes) break;
      if (!signal(entry.pid, "SIGTERM")) continue;
      this.#stopping.set(entry.pid, { start: entry.start, at: now, killed: false });
      freeing += rssBytes;
      stopped.push({ pid: entry.pid, name: entry.name, rssBytes, signal: "SIGTERM" });
    }
    return stopped;
  });
}

const readProcessEntry = Effect.fn("ServerMemory.readProcess")(function* (pid: number) {
  const stat = yield* optionalMemoryIO(() => readFile(`/proc/${pid}/stat`, "utf8"));
  if (stat === null) return null;
  // The name can hold spaces and parentheses, so the fields start after the last ")". After it come
  // field 3 (the state), field 4 (the parent) and, at index 19, field 22 (the start time).
  const close = stat.lastIndexOf(")");
  const fields = stat.slice(close + 2).split(" ");
  const state = fields[0];
  const parent = Number(fields[1]);
  const start = fields[19];
  if (state === undefined || !Number.isInteger(parent) || start === undefined) return null;
  return { pid, parent, name: stat.slice(stat.indexOf("(") + 1, close), state, start } satisfies ProcessEntry;
});

const readRssBytes = Effect.fn("ServerMemory.readRss")(function* (pid: number) {
  const status = yield* optionalMemoryIO(() => readFile(`/proc/${pid}/status`, "utf8"));
  const kib = status === null ? undefined : /^VmRSS:\s+(\d+) kB$/m.exec(status)?.[1];
  return kib === undefined ? null : Number(kib) * 1024;
});

/** False when the process is gone or is not this user's. */
function signal(pid: number, name: "SIGTERM" | "SIGKILL"): boolean {
  return optionalSync(() => process.kill(pid, name)) !== null;
}

function optionalSync<A>(operation: () => A): A | null {
  try {
    return operation();
  } catch {
    return null;
  }
}

class HostMemoryFailure extends Schema.TaggedError<HostMemoryFailure>()("HostMemoryFailure", {
  cause: Schema.Defect(),
}) {}

const { io: memoryIO } = causeHelpers(HostMemoryFailure);

function optionalMemoryIO<A>(operation: () => Promise<A>): Effect.Effect<A | null> {
  return memoryIO(operation).pipe(Effect.catch(() => Effect.succeed(null)));
}
