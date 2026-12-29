/**
 * The identity and the state of one process of this computer. A pid alone is not an identity: the system
 * gives it to a new process later, so the start time belongs to it.
 */

import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { Effect, Schema } from "effect";
import { causeHelpers } from "../effect-boundary";
import { isMissingFileError } from "../file-errors";

class JobProcessFailure extends Schema.TaggedError<JobProcessFailure>()("JobProcessFailure", {
  cause: Schema.Defect(),
}) {}

const { io } = causeHelpers(JobProcessFailure);

const COMMAND_TIMEOUT_MS = 5_000;

/** `startedAt` compares only with another value of the same computer. */
export type ProcessReading = { state: "running"; startedAt: string } | { state: "ended" } | { state: "unknown" };

/** `unknown` when this computer cannot tell. It never means that the job ended. */
export type JobState = "alive" | "ended" | "unknown";

const UNKNOWN: ProcessReading = { state: "unknown" };
const ENDED: ProcessReading = { state: "ended" };

function run(command: string, args: readonly string[]): Promise<{ code: unknown; stdout: string }> {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      {
        encoding: "utf8",
        timeout: COMMAND_TIMEOUT_MS,
        windowsHide: true,
        // `ps` writes a local time: a change of the time zone or of the language must not change it.
        env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
      },
      (error, stdout) => resolve({ code: error ? error.code : 0, stdout: stdout.trim() }),
    );
  });
}

/** The state and the start time, in clock ticks after the boot. The boot id tells two boots apart. */
async function readLinux(pid: number): Promise<ProcessReading> {
  const boot = (await readFile("/proc/sys/kernel/random/boot_id", "utf8")).trim();
  let text: string;
  try {
    text = await readFile(`/proc/${pid}/stat`, "utf8");
  } catch (error) {
    const missing = isMissingFileError(error) || (error instanceof Error && "code" in error && error.code === "ESRCH");
    return missing ? ENDED : UNKNOWN;
  }
  // The command name is in parentheses and can hold spaces and parentheses.
  const fields = text.slice(text.lastIndexOf(")") + 2).split(" ");
  const [state] = fields;
  const ticks = fields[19];
  // A container without an init keeps an ended process as a zombie.
  if (state === "Z" || state === "X") return ENDED;
  return ticks ? { state: "running", startedAt: `${boot}:${ticks}` } : UNKNOWN;
}

async function readUnix(pid: number): Promise<ProcessReading> {
  const { code, stdout } = await run("ps", ["-o", "stat=,lstart=", "-p", String(pid)]);
  // `ps` exits with 1 and writes nothing when it knows no such process.
  if (code === 1 && stdout === "") return ENDED;
  const [, state, startedAt] = /^(\S+)\s+(.+)$/u.exec(stdout) ?? [];
  if (code !== 0 || !state || !startedAt) return UNKNOWN;
  return state.startsWith("Z") ? ENDED : { state: "running", startedAt };
}

async function readWindows(pid: number): Promise<ProcessReading> {
  const script = `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p) { $p.StartTime.ToUniversalTime().Ticks } else { 'none' }`;
  const { code, stdout } = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script]);
  if (code !== 0) return UNKNOWN;
  if (stdout === "none") return ENDED;
  return /^\d+$/u.test(stdout) ? { state: "running", startedAt: stdout } : UNKNOWN;
}

export function readProcess(pid: number, platform: NodeJS.Platform = process.platform): Effect.Effect<ProcessReading> {
  return io(() =>
    platform === "linux" ? readLinux(pid) : platform === "win32" ? readWindows(pid) : readUnix(pid),
  ).pipe(Effect.orElseSucceed(() => UNKNOWN));
}

export function jobState(job: { pid: number; startedAt: string }): Effect.Effect<JobState> {
  return readProcess(job.pid).pipe(
    Effect.map((reading) => {
      if (reading.state === "unknown") return "unknown";
      return reading.state === "running" && reading.startedAt === job.startedAt ? "alive" : "ended";
    }),
  );
}

/** Null when the log cannot be read. */
export function logSize(path: string): Effect.Effect<number | null> {
  return io(() => stat(path)).pipe(
    Effect.map((file) => file.size),
    Effect.orElseSucceed(() => null),
  );
}
