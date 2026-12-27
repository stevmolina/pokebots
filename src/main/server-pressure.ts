import { readFile } from "node:fs/promises";
import { Effect } from "effect";

/**
 * How long work waited for the CPU or the memory, as the percent of the last 10 seconds that the
 * kernel reports (pressure stall information). A field is null when this computer does not report it.
 */
export interface PressureSample {
  /** Some process of the server waited for the CPU. */
  cpuSome: number | null;
  /** Every process of the server waited for the CPU: the CPU quota of its container is used up. */
  cpuFull: number | null;
  /** Some process of the whole computer waited for the CPU, also for work outside the server. */
  hostCpuSome: number | null;
  /** Some process of the server waited for memory, such as a page that comes back from swap. */
  memorySome: number | null;
}

/** At one of these the server is under pressure. Main answers people, and it waits with the rest. */
const HIGH: Readonly<Record<keyof PressureSample, number>> = {
  cpuSome: 60,
  cpuFull: 20,
  hostCpuSome: 80,
  memorySome: 20,
};
/** Below all of these the server is calm. Between the two, the limit stays as it is. */
const CALM: Readonly<Record<keyof PressureSample, number>> = {
  cpuSome: 40,
  cpuFull: 10,
  hostCpuSome: 60,
  memorySome: 10,
};
const FIELDS = ["cpuSome", "cpuFull", "hostCpuSome", "memorySome"] as const;
/** The kernel averages over 10 seconds, so a second cut before that would read the old load. */
const CUT_INTERVAL_MS = 15_000;
const RECOVER_INTERVAL_MS = 30_000;

/**
 * Lowers the number of background turns while the computer is under pressure, and gives it back one
 * turn at a time. Each cut halves the number and leaves at least one, so background work continues.
 * Running turns are not stopped. Without a reading there is no limit from here: the memory guard and
 * the fixed number of turns still apply.
 */
export class PressureGovernor {
  #limit: number | null = null;
  /** The last sample was high too: one short spike does not cut. */
  #wasHigh = false;
  #cutAt = Number.NEGATIVE_INFINITY;
  /** When the calm period, or the last step back in it, began. */
  #calmSince: number | null = null;

  /** The most background turns, or null for no limit from the pressure. */
  limit(): number | null {
    return this.#limit;
  }

  /** `share` is the most background turns with no pressure. */
  update(sample: PressureSample | null, share: number, now: number): void {
    const known = sample ? FIELDS.filter((field) => sample[field] !== null) : [];
    if (!sample || known.length === 0) {
      this.#limit = null;
      this.#wasHigh = false;
      this.#calmSince = null;
      return;
    }
    const high = known.some((field) => (sample[field] ?? 0) >= HIGH[field]);
    const calm = known.every((field) => (sample[field] ?? 0) < CALM[field]);
    if (high && this.#wasHigh && now - this.#cutAt >= CUT_INTERVAL_MS) {
      this.#limit = Math.max(1, Math.floor(Math.min(this.#limit ?? share, share) / 2));
      this.#cutAt = now;
    }
    this.#wasHigh = high;
    if (!calm) {
      this.#calmSince = null;
      return;
    }
    this.#calmSince ??= now;
    if (this.#limit === null || now - this.#calmSince < RECOVER_INTERVAL_MS) return;
    this.#limit = this.#limit + 1 >= share ? null : this.#limit + 1;
    this.#calmSince = now;
  }
}

/** Reads the pressure of the server's cgroup and of the computer. A file that is missing gives null. */
export const readLinuxPressure = Effect.fn("ServerPressure.read")(function* (cgroupRoot: string | null) {
  const [cpu, memory, hostCpu] = yield* Effect.all(
    [
      cgroupRoot === null ? Effect.succeed(null) : readPressureFile(`${cgroupRoot}/cpu.pressure`),
      cgroupRoot === null ? Effect.succeed(null) : readPressureFile(`${cgroupRoot}/memory.pressure`),
      readPressureFile("/proc/pressure/cpu"),
    ],
    { concurrency: 3 },
  );
  return {
    cpuSome: average(cpu, "some"),
    cpuFull: average(cpu, "full"),
    hostCpuSome: average(hostCpu, "some"),
    memorySome: average(memory, "some"),
  } satisfies PressureSample;
});

/** A kernel without pressure information has no such file, or refuses the read. */
function readPressureFile(path: string): Effect.Effect<string | null> {
  return Effect.promise(() => readFile(path, "utf8").catch(() => null));
}

function average(text: string | null, kind: "some" | "full"): number | null {
  const value = text === null ? undefined : new RegExp(`^${kind} avg10=(\\d+(?:\\.\\d+)?) `, "m").exec(text)?.[1];
  return value === undefined ? null : Number(value);
}
