// The parent process of a runner that runs from its own file. It starts the runner as a child, so an
// update does not depend on the service manager: the parent stays, and `Restart=on-failure` sees no exit.
//
// An update is a trial. The child ends and names a checked file. The parent starts that file. When the
// new program reaches the home, the parent keeps the old file as `<file>.previous` and puts the new one
// in its place with one rename. Otherwise it ends the new program and starts the old file again, which
// never left its place. A machine that stops in between also starts the old file. A runner keeps no
// database, so there is no other state to put back.
//
// Any other end of the child ends the parent with the same code, as if there was no parent.
import { type ChildProcess, spawn } from "node:child_process";
import { cp, readdir, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import type { RunnerProgramFailure } from "@pokebots/contracts/team-protocol/session-runner-v2";
import { createPokebotsLogger, toLogValue } from "@pokebots/logging";

const logger = createPokebotsLogger("runner-supervisor");

/** Set in the child only: the real program file, and `<id>:<reason>` of an update that did not take. */
const PROGRAM_ENV = "POKEBOTS_RUNNER_PROGRAM";
const FAILED_ENV = "POKEBOTS_RUNNER_FAILED";
/** How long a new program has to reach the home. The home waits 3 minutes for a runner that restarts. */
const CONNECT_MS = 90_000;
const STOP_MS = 10_000;
/** A file of an update that a power cut stopped. */
const STALE_MS = 24 * 60 * 60_000;

type ChildMessage = { type: "connected" } | { type: "replace"; id: string; file: string };

function childMessage(value: unknown): ChildMessage | null {
  if (!isDynamicRecord(value)) return null;
  if (value.type === "connected") return { type: "connected" };
  return value.type === "replace" && isString(value.id) && isString(value.file)
    ? { type: "replace", id: value.id, file: value.file }
    : null;
}

export interface SupervisedChild {
  readonly program: string;
  readonly failed: { id: string; reason: RunnerProgramFailure } | null;
  connected(): void;
  replace(id: string, file: string): void;
  onOrphaned(listener: () => void): void;
}

/** True in the child of a supervisor, before `supervisedChild` reads the marks. */
export function isSupervised(): boolean {
  return process.env[PROGRAM_ENV] !== undefined;
}

/** The link to the supervisor, or null in a process that has none. Removes its marks from the environment. */
export function supervisedChild(): SupervisedChild | null {
  const program = process.env[PROGRAM_ENV];
  const failed = process.env[FAILED_ENV];
  // The provider CLIs get this environment: they must not see the marks or the channel.
  for (const name of [PROGRAM_ENV, FAILED_ENV, "NODE_CHANNEL_FD", "NODE_CHANNEL_SERIALIZATION_MODE"])
    delete process.env[name];
  if (!program || !process.send) return null;
  const send = (message: ChildMessage) => void process.send?.(message);
  const [id, reason] = failed?.split(":") ?? [];
  return {
    program,
    failed: id ? { id, reason: reason === "write" ? "write" : "start" } : null,
    connected: () => send({ type: "connected" }),
    replace: (updateId, file) => send({ type: "replace", id: updateId, file }),
    onOrphaned: (listener) => void process.once("disconnect", listener),
  };
}

interface Trial {
  readonly id: string;
  readonly file: string;
}

export interface SuperviseOptions {
  /** The real path of `runner.js`. */
  program: string;
  args: readonly string[];
}

/** Runs the program until it ends for good, and gives its exit code. */
export async function superviseRunner({ program, args }: SuperviseOptions): Promise<number> {
  let child: ChildProcess | null = null;
  let stopping = false;
  for (const signal of ["SIGTERM", "SIGINT"] as const)
    process.on(signal, () => {
      stopping = true;
      child?.kill("SIGTERM");
    });

  /** Keeps the old program, and puts the tried one in its place. The rename leaves no moment without a file. */
  const promote = async (trial: Trial): Promise<void> => {
    const copy = `${program}.${trial.id}.previous`;
    await cp(program, copy);
    await rename(copy, `${program}.previous`);
    await rename(trial.file, program);
  };

  const run = (trial: Trial | null, failed: string | null) =>
    new Promise<{ code: number; next: Trial | null; failed: RunnerProgramFailure | null }>((resolve) => {
      const started = spawn(process.execPath, [...process.execArgv, trial?.file ?? program, ...args], {
        stdio: ["inherit", "inherit", "inherit", "ipc"],
        env: { ...process.env, [PROGRAM_ENV]: program, ...(failed ? { [FAILED_ENV]: failed } : {}) },
      });
      child = started;
      let next: Trial | null = null;
      let failure: RunnerProgramFailure | null = trial ? "start" : null;
      let promoting: Promise<void> = Promise.resolve();
      const end = () => {
        started.kill("SIGTERM");
        setTimeout(() => started.kill("SIGKILL"), STOP_MS).unref();
      };
      const timer = trial ? setTimeout(end, CONNECT_MS) : undefined;
      started.on("message", (value) => {
        const message = childMessage(value);
        if (message?.type === "replace") next = { id: message.id, file: message.file };
        if (message?.type !== "connected" || !trial || failure === null) return;
        clearTimeout(timer);
        failure = null;
        promoting = promote(trial).catch((error) => {
          logger.warn("The new runner program could not take the place of the old one.", toLogValue(error));
          failure = "write";
          end();
        });
      });
      let ended = false;
      const finish = (code: number) => {
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        void promoting.then(() => resolve({ code, next, failed: failure }));
      };
      started.on("error", (error) => {
        logger.warn("The runner program did not start.", toLogValue(error));
        finish(1);
      });
      started.on("exit", (code) => finish(code ?? 1));
      if (stopping) started.kill("SIGTERM");
    });

  await removeStale(program);
  let trial: Trial | null = null;
  let failed: string | null = null;
  for (;;) {
    const outcome = await run(trial, failed);
    failed = null;
    if (trial && outcome.failed) {
      logger.warn("The new runner program did not reach the home. The previous one starts again.");
      await rm(trial.file, { force: true });
      failed = `${trial.id}:${outcome.failed}`;
      trial = null;
      if (stopping) return 0;
      continue;
    }
    if (stopping || !outcome.next) return outcome.code;
    trial = outcome.next;
  }
}

async function removeStale(program: string): Promise<void> {
  const folder = dirname(program);
  for (const name of await readdir(folder).catch(() => [])) {
    if (!name.startsWith(`${basename(program)}.`) || !/\.[A-Za-z0-9-]{8,64}\.(next|previous)$/u.test(name)) continue;
    const file = join(folder, name);
    const age = await stat(file).then(
      ({ mtimeMs }) => Date.now() - mtimeMs,
      () => 0,
    );
    if (age > STALE_MS) await rm(file, { force: true });
  }
}
