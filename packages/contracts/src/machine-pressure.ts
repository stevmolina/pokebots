/**
 * How Pokebots ranks computers: whether one has room for one more turn, and how busy its processor
 * is. Auto uses it for chats on the host, and the window uses it to choose the computer of a new agent.
 */
import { DEFAULT_MACHINE_ALERT_SETTINGS } from "./ipc";
import { SESSION_RUNNER_NO_THREAD_LIMIT, type SessionRunnerLoad } from "./team-protocol/session-runner-v2";

export const LOW_MEMORY_BYTES = 1_073_741_824;
const MIN_DISK_BYTES = 1_073_741_824;
/** A turn that just started counts this much, because its processes are not in a reading yet. */
export const TURN_RESERVE_BYTES = 300 * 1_048_576;
const TURN_RESERVE_CPU_PERCENT = 5;
/** A machine under pressure stays there until it is this far inside the thresholds, so it does not flap. */
const RECOVER_CPU_PERCENT = 5;
export const RECOVER_BYTES = 256 * 1_048_576;

export interface MachineReading {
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

/** Released runners report a limit of 4 and refuse at it, so every reported limit below "none" counts. */
export function threadLimitReached(runningThreads: number, maxThreads: number): boolean {
  return maxThreads < SESSION_RUNNER_NO_THREAD_LIMIT && runningThreads >= maxThreads;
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
