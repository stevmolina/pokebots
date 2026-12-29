import { execFile } from "node:child_process";
import { readFile, statfs } from "node:fs/promises";
import { cpus, freemem, totalmem } from "node:os";
import type { MachineMetrics } from "@pokebots/contracts/ipc";
import { Effect } from "effect";
import { readCgroupRoot, readLinuxMemory } from "./server-memory";

const VM_STAT_TIMEOUT_MS = 5_000;
/** A CPU reading needs two samples. A first read waits this long for the second one. */
const CPU_FIRST_SAMPLE_MS = 1_000;

/**
 * The CPU time used up to one moment. In a container or a service with a CPU limit it is the time of
 * its cgroup, measured against that limit; otherwise it is the time of every core of the machine.
 */
interface CpuSample {
  at: number;
  /** Microseconds of CPU time used. */
  busy: number;
  /** Microseconds of CPU time the cores gave, used or idle. Null for a cgroup: it follows from `cores`. */
  capacity: number | null;
  /** The CPUs the server can use: the cgroup limit, or every core. */
  cores: number;
}

interface DiskReading {
  usedBytes: number;
  freeBytes: number;
  totalBytes: number;
}

interface MemoryReading {
  availableBytes: number;
  totalBytes: number;
}

/**
 * Comparable pressure of this runner on Linux, in Docker or on a native host. `host*` is the whole
 * computer (PSI and host CPU), `quota*` is main's cgroup against `cpu.max`/`memory.max`, and
 * `effective*` is the tighter of the two. On a native host with no quota the quota fields are null
 * and effective equals host, so Auto compares the same numbers in both places.
 */
export interface HostPressureReading {
  hostCpuPercent: number | null;
  quotaCpuPercent: number | null;
  effectiveCpuPercent: number | null;
  cpuMillicores: number;
  hostCpuSomePercent: number | null;
  hostMemorySomePercent: number | null;
  /** Every cgroup task waited for CPU: the quota is exhausted, even when the host is idle. */
  cgroupCpuFullPercent: number | null;
  memoryAvailableBytes: number | null;
  memoryTotalBytes: number | null;
  /** Used share of the effective memory (cgroup limit when it binds, else the host). */
  memoryUsedPercent: number | null;
}

/** PSI `some`/`full` avg10 from a pressure file, or null when the shape is unknown. */
export function parsePressureAvg10(text: string | null, kind: "some" | "full"): number | null {
  if (text === null) return null;
  const value = new RegExp(`^${kind} avg10=(\\d+(?:\\.\\d+)?) `, "m").exec(text)?.[1];
  return value === undefined ? null : Number(value);
}

/** Effective quota in cores from `cpu.max` and a cpuset list, or null when it does not bind below the host. */
export function parseCpuQuotaCores(cpuMax: string | null, cpuset: string | null, machineCores: number): number | null {
  const allowed = cpuset === null || cpuset.trim() === "" ? null : cpuListSize(cpuset);
  const allowedCores = Math.min(allowed ?? Number.POSITIVE_INFINITY, machineCores || Number.POSITIVE_INFINITY);
  let quotaCores = Number.POSITIVE_INFINITY;
  if (cpuMax !== null) {
    const [quota, period] = cpuMax.trim().split(/\s+/u);
    quotaCores = quota === "max" || quota === undefined ? Number.POSITIVE_INFINITY : Number(quota) / Number(period);
  }
  const limit = Math.min(quotaCores, allowedCores);
  if (!Number.isFinite(limit) || limit <= 0 || (quotaCores === Number.POSITIVE_INFINITY && limit >= machineCores))
    return null;
  return limit;
}

/** The tighter CPU reading: quota saturation and host contention both leave no room for a turn. */
export function effectiveCpuPercent(host: number | null, quota: number | null): number | null {
  if (host === null) return quota;
  if (quota === null) return host;
  return Math.max(host, quota);
}

export function memoryUsedPercent(availableBytes: number | null, totalBytes: number | null): number | null {
  if (availableBytes === null || totalBytes === null || totalBytes <= 0) return null;
  return Math.round(Math.min(1, Math.max(0, (totalBytes - availableBytes) / totalBytes)) * 100);
}

/**
 * Reads the disk, memory and CPU use of this machine for Server settings and the machine alerts.
 * Each one is what the server can use: in a container, its memory and CPU limits.
 *
 * - Disk: the disk that holds the data folder, counted as `df` counts it. Space that the file system
 *   keeps for root is neither used nor free, so an empty ext4 disk does not read as 5% used.
 * - Memory: what programs can still use, as the system monitor of each platform counts it, so the
 *   file cache does not read as used.
 * - CPU: the use since the reading before, of the CPU limit or of all cores.
 */
interface CpuPair {
  host: CpuSample;
  quota: CpuSample | null;
}

function cpuPercentBetween(previous: CpuSample, current: CpuSample): number | null {
  const capacity =
    current.capacity !== null && previous.capacity !== null
      ? current.capacity - previous.capacity
      : (current.at - previous.at) * 1000 * current.cores;
  return capacity > 0 ? Math.round(Math.min(1, Math.max(0, (current.busy - previous.busy) / capacity)) * 100) : null;
}

export class MachineMetricsSampler {
  readonly #dataPath: string;
  readonly #platform: NodeJS.Platform;
  #previous: CpuPair | null = null;
  #lastPressure: HostPressureReading | null = null;

  constructor(dataPath: string, platform: NodeJS.Platform = process.platform) {
    this.#dataPath = dataPath;
    this.#platform = platform;
  }

  readonly read = Effect.fn("MachineMetrics.read")(function* (this: MachineMetricsSampler) {
    const [disk, memory, cpu, psi] = yield* Effect.all(
      [readDisk(this.#dataPath), readMemory(this.#platform), this.#cpu(), readPsi(this.#platform)],
      { concurrency: "unbounded" },
    );
    const available = memory?.availableBytes ?? null;
    const total = memory?.totalBytes ?? null;
    this.#lastPressure = {
      hostCpuPercent: cpu.hostPercent,
      quotaCpuPercent: cpu.quotaPercent,
      effectiveCpuPercent: cpu.percent,
      cpuMillicores: Math.round(cpu.cores * 1000),
      hostCpuSomePercent: psi.hostCpuSome,
      hostMemorySomePercent: psi.hostMemorySome,
      cgroupCpuFullPercent: psi.cgroupCpuFull,
      memoryAvailableBytes: available,
      memoryTotalBytes: total,
      memoryUsedPercent: memoryUsedPercent(available, total),
    };
    return {
      diskUsedBytes: disk?.usedBytes ?? null,
      diskFreeBytes: disk?.freeBytes ?? null,
      diskTotalBytes: disk?.totalBytes ?? null,
      memoryAvailableBytes: available,
      memoryTotalBytes: total,
      cpuPercent: cpu.percent,
      cpuMillicores: Math.round(cpu.cores * 1000),
      checkedAt: new Date().toISOString(),
    } satisfies MachineMetrics;
  });

  /** Last pressure from `read`, or a fresh `read` when none exists yet. */
  readonly readPressure = Effect.fn("MachineMetrics.readPressure")(function* (this: MachineMetricsSampler) {
    if (this.#lastPressure) return this.#lastPressure;
    yield* this.read();
    return (
      this.#lastPressure ?? {
        hostCpuPercent: null,
        quotaCpuPercent: null,
        effectiveCpuPercent: null,
        cpuMillicores: 0,
        hostCpuSomePercent: null,
        hostMemorySomePercent: null,
        cgroupCpuFullPercent: null,
        memoryAvailableBytes: null,
        memoryTotalBytes: null,
        memoryUsedPercent: null,
      }
    );
  });

  #cpu = Effect.fn("MachineMetrics.cpu")(function* (this: MachineMetricsSampler) {
    let previous = this.#previous;
    let current = yield* readCpuPair(this.#platform);
    // A first reading, a reading right after another, or a limit that changed needs a new pair.
    if (
      !previous ||
      current.host.at - previous.host.at < CPU_FIRST_SAMPLE_MS ||
      (current.quota?.cores ?? null) !== (previous.quota?.cores ?? null)
    ) {
      previous = current;
      yield* Effect.sleep(CPU_FIRST_SAMPLE_MS);
      current = yield* readCpuPair(this.#platform);
    }
    this.#previous = current;
    const hostPercent = cpuPercentBetween(previous.host, current.host);
    const quotaPercent = previous.quota && current.quota ? cpuPercentBetween(previous.quota, current.quota) : null;
    return {
      percent: effectiveCpuPercent(hostPercent, quotaPercent),
      hostPercent,
      quotaPercent,
      cores: current.quota?.cores ?? current.host.cores,
    };
  });
}

interface PsiReading {
  hostCpuSome: number | null;
  hostMemorySome: number | null;
  cgroupCpuFull: number | null;
}

function readPsi(platform: NodeJS.Platform): Effect.Effect<PsiReading> {
  if (platform !== "linux") return Effect.succeed({ hostCpuSome: null, hostMemorySome: null, cgroupCpuFull: null });
  const text = (path: string) => Effect.promise(() => readFile(path, "utf8").catch(() => null));
  return Effect.gen(function* () {
    const root = yield* readCgroupRoot().pipe(Effect.catch(() => Effect.succeed(null)));
    const [hostCpu, hostMemory, cgroupCpu] = yield* Effect.all(
      [
        text("/proc/pressure/cpu"),
        text("/proc/pressure/memory"),
        root ? text(`${root}/cpu.pressure`) : Effect.succeed(null),
      ],
      { concurrency: 3 },
    );
    return {
      hostCpuSome: parsePressureAvg10(hostCpu, "some"),
      hostMemorySome: parsePressureAvg10(hostMemory, "some"),
      cgroupCpuFull: parsePressureAvg10(cgroupCpu, "full"),
    };
  }).pipe(Effect.catch(() => Effect.succeed({ hostCpuSome: null, hostMemorySome: null, cgroupCpuFull: null })));
}

function readCpuPair(platform: NodeJS.Platform): Effect.Effect<CpuPair> {
  const host = Effect.sync((): CpuPair => ({ host: machineCpu(), quota: null }));
  if (platform !== "linux") return host;
  return readCgroupCpu().pipe(
    Effect.map((quota): CpuPair => ({ host: machineCpu(), quota })),
    Effect.catch(() => host),
  );
}

function machineCpu(): CpuSample {
  let idle = 0;
  let total = 0;
  const cores = cpus();
  for (const { times } of cores) {
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  // `os.cpus()` counts milliseconds.
  return { at: Date.now(), busy: (total - idle) * 1000, capacity: total * 1000, cores: Math.max(1, cores.length) };
}

/**
 * The CPU time of main's cgroup and its limit. Two limits apply, and the smaller one counts: the
 * quota in `cpu.max` ("150000 100000" is 1.5 CPUs, from `docker run --cpus`) and the CPUs in
 * `cpuset.cpus.effective` ("0,2-4" is 4 CPUs, from `docker run --cpuset-cpus`). Null when neither
 * limits the server: it can then use every core, and the machine reading applies.
 * `os.availableParallelism` is not used: it rounds a quota of 1.5 down to 1.
 */
const readCgroupCpu = Effect.fn("MachineMetrics.cgroupCpu")(function* () {
  const root = yield* readCgroupRoot();
  if (!root) return null;
  const machineCores = cpus().length;
  const read = (name: string) =>
    Effect.tryPromise(() => readFile(`${root}/${name}`, "utf8")).pipe(Effect.catch(() => Effect.succeed(null)));
  const [cpuset, cpuMax] = yield* Effect.all([read("cpuset.cpus.effective"), read("cpu.max")], { concurrency: 2 });
  const limit = parseCpuQuotaCores(cpuMax, cpuset, machineCores);
  if (limit === null) return null;
  const stat = yield* Effect.tryPromise(() => readFile(`${root}/cpu.stat`, "utf8"));
  const usage = /^usage_usec (\d+)$/mu.exec(stat)?.[1];
  if (usage === undefined) return null;
  return { at: Date.now(), busy: Number(usage), capacity: null, cores: limit };
});

/** The number of CPUs in a Linux CPU list such as "0,2-4", or null for an empty or unknown list. */
function cpuListSize(list: string): number | null {
  let size = 0;
  for (const part of list.trim().split(",")) {
    const [first, end] = part.split("-").map(Number);
    const last = end ?? first;
    if (
      first === undefined ||
      last === undefined ||
      !Number.isInteger(first) ||
      !Number.isInteger(last) ||
      last < first
    )
      return null;
    size += last - first + 1;
  }
  return size > 0 ? size : null;
}

const readDisk = Effect.fn("MachineMetrics.disk")((path: string) =>
  Effect.tryPromise(() => statfs(path)).pipe(
    Effect.map((filesystem): DiskReading | null => {
      const usedBytes = (filesystem.blocks - filesystem.bfree) * filesystem.bsize;
      const freeBytes = filesystem.bavail * filesystem.bsize;
      const totalBytes = filesystem.blocks * filesystem.bsize;
      return [usedBytes, freeBytes, totalBytes].every((value) => Number.isSafeInteger(value) && value >= 0)
        ? { usedBytes, freeBytes, totalBytes }
        : null;
    }),
    Effect.catch(() => Effect.succeed(null)),
  ),
);

function readMemory(platform: NodeJS.Platform): Effect.Effect<MemoryReading | null> {
  if (platform === "linux")
    return readLinuxMemory().pipe(
      Effect.map(({ sample }) => ({ availableBytes: sample.available, totalBytes: sample.total })),
      Effect.catch(() => Effect.succeed(null)),
    );
  if (platform === "darwin")
    return readVmStat.pipe(
      Effect.map((text) => darwinMemory(text, totalmem())),
      Effect.catch(() => Effect.succeed(null)),
    );
  // Windows reports the memory that programs can still use as free.
  return Effect.sync(() => ({ availableBytes: freemem(), totalBytes: totalmem() }));
}

const readVmStat = Effect.callback<string, Error>((resume) => {
  const child = execFile("vm_stat", [], { encoding: "utf8", timeout: VM_STAT_TIMEOUT_MS }, (error, stdout) => {
    resume(error ? Effect.fail(error) : Effect.succeed(stdout));
  });
  return Effect.sync(() => {
    child.kill();
  });
});

/**
 * Used memory as Activity Monitor counts it: app memory (anonymous pages that cannot be purged),
 * wired memory, and the compressor. The rest, with the file cache, is available. Null when the
 * output has an unknown shape.
 */
function darwinMemory(text: string, totalBytes: number): MemoryReading | null {
  const pageSize = Number(/page size of (\d+) bytes/u.exec(text)?.[1]);
  const pages = (label: string): number => Number(new RegExp(`^${label}:\\s+(\\d+)\\.`, "mu").exec(text)?.[1]);
  const used =
    (pages("Anonymous pages") -
      pages("Pages purgeable") +
      pages("Pages wired down") +
      pages("Pages occupied by compressor")) *
    pageSize;
  if (!Number.isFinite(used) || used < 0 || totalBytes <= 0) return null;
  return { availableBytes: Math.max(0, Math.round(totalBytes - used)), totalBytes };
}
