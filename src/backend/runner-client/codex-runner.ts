/**
 * The switch `POKEBOTS_RUNNER=codex`: owns the `pokebots-runner` of this profile and gives the Codex
 * clients that live in it. Off by default, and always off on Windows.
 *
 * A restart into an update leaves the runner alive (`keepForRestart`). The next app finds it at its
 * start (`found`) and takes its session over (`adopt`) or stops it (`discard`), before it starts a
 * CLI of its own.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createOpenBotLogger, redactText } from "@pokebots/logging";
import { Effect } from "effect";
import type { AgentClient } from "../agent-client";
import { BrokerAgentClient, type CodexRunnerSpawn } from "./broker-agent-client";
import type { RunnerConnection, RunnerHello } from "./runner-connection";
import { findLeftoverRunner, type RunnerCommand, startRunner, stopLeftoverRunner } from "./runner-process";

/** The session of the runner that the next client takes over, and what the app does when it does. */
export interface RunnerAdoption {
  readonly session: string;
  /** The app saved all events up to here. */
  readonly seq: number;
  /** The turns of the runner that no chat knows. They are stopped. */
  readonly unknownTurns: readonly { threadId: string; turnId: string }[];
  /** Runs before the first event, so that the app knows the turns that the events name. */
  attached(client: AgentClient): void;
  /** The client stops without a restart, so its turns go the usual way. */
  stopped(client: AgentClient): void;
}

export interface CodexRunner {
  client(spawn: CodexRunnerSpawn, inHost: () => AgentClient): AgentClient;
  /** The runner that an earlier app left, until `adopt` or `discard`. */
  found(): RunnerHello | null;
  /** The next client that starts takes this session over. */
  adopt(adoption: RunnerAdoption): void;
  /** True while `adopt` waits for a client. */
  adopting(): boolean;
  /** Stops the found runner and its CLIs, and waits for their end. */
  discard(): Effect.Effect<void>;
  /** Stops one session of the found runner and waits for the end of its CLI. */
  stopSession(session: string): Effect.Effect<void>;
  /** The app restarts into an update: `close` leaves the runner alive. */
  keepForRestart(): void;
  /** Stops the runner and its CLIs, as at each end of the host that is not a restart into an update. */
  close(): Effect.Effect<void>;
}

export interface CodexRunnerOptions {
  readonly environment?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  /** The private folder of the runner of this profile. */
  readonly dir: string;
  readonly installRoot?: string;
  readonly build: string;
  /** Where the runner can be. The first that exists is used. */
  readonly commands: readonly RunnerCommand[];
  /** More arguments of the runner, such as shorter leases for a test. */
  readonly flags?: readonly string[];
  readonly log?: (message: string) => void;
}

const logger = createOpenBotLogger("pokebots-runner");

const STOP_LIMIT_MS = 10_000;

/** Null when the switch is off or no runner is there; Codex then runs in the host. */
export const openCodexRunner = Effect.fn("CodexRunner.open")(function* (options: CodexRunnerOptions) {
  const environment = options.environment ?? process.env;
  const log = options.log ?? ((message: string) => logger.warn(message));
  if ((options.platform ?? process.platform) === "win32") return null;
  const enabled = (environment.POKEBOTS_RUNNER ?? "").split(",").includes("codex");
  const command = enabled
    ? options.commands.find((candidate) => existsSync("binary" in candidate ? candidate.binary : candidate.script))
    : undefined;
  if (enabled && !command) log("The runner is not there. Codex runs in the app.");
  // Also with the switch off: a runner that a crashed host left must not run a session beside this host.
  const left = yield* Effect.tryPromise(async () => {
    if (command) return findLeftoverRunner(options.dir, options.build);
    await stopLeftoverRunner(options.dir, options.build);
    return null;
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        log(`An earlier runner did not stop: ${redactText(String(error))}`);
        return null;
      }),
    ),
  );
  return command ? codexRunner(options, command, log, left) : null;
});

function codexRunner(
  options: CodexRunnerOptions,
  command: RunnerCommand,
  log: (message: string) => void,
  left: RunnerConnection | null,
) {
  let current: Promise<RunnerConnection> | null = null;
  let failed: Promise<void> | null = null;
  let closed = false;
  let kept = false;
  let found = left;
  let adoption: RunnerAdoption | null = null;
  if (left) {
    current = Promise.resolve(left);
    const opened = current;
    void left.closed.then(() => {
      if (current === opened) current = null;
    });
  }

  const connection = (): Promise<RunnerConnection> => {
    if (failed || closed) return Promise.reject(new Error("The runner is not used."));
    if (current) return current;
    const next = startRunner({
      dir: options.dir,
      installRoot: options.installRoot ?? join(homedir(), ".openbot", "runner"),
      build: options.build,
      command,
      flags: options.flags,
    });
    current = next;
    const forget = () => {
      if (current === next) current = null;
    };
    // A runner that ends is started again by the next client.
    next.then((opened) => opened.closed.then(forget), forget);
    return next;
  };

  const stop = async () => {
    const running = current;
    current = null;
    const opened = await running?.catch(() => null);
    if (!opened) return;
    if (!(await opened.stopBroker(STOP_LIMIT_MS))) await stopLeftoverRunner(options.dir, options.build);
  };

  const fail = (cause: unknown): Promise<void> => {
    if (closed) return Promise.resolve();
    if (!failed) {
      log(`The runner failed. Codex runs in the app. ${redactText(cause instanceof Error ? cause.message : "")}`);
      failed = stop();
    }
    return failed;
  };

  const takeAdoption = () => {
    const taken = adoption;
    adoption = null;
    return taken;
  };
  const source = { connection, fail, takeAdoption };
  return {
    client: (spawn: CodexRunnerSpawn, inHost: () => AgentClient): AgentClient =>
      failed ? inHost() : new BrokerAgentClient(source, spawn, inHost),
    found: () => found?.hello ?? null,
    adopt: (next: RunnerAdoption) => {
      adoption = next;
      found = null;
    },
    adopting: () => adoption !== null,
    discard: () =>
      Effect.promise(async () => {
        if (!found && !adoption) return;
        found = null;
        adoption = null;
        await stop();
      }),
    stopSession: (session: string) =>
      Effect.promise(async () => {
        await found?.command({ type: "client/stop", session }, STOP_LIMIT_MS).catch(() => undefined);
      }),
    keepForRestart: () => {
      kept = true;
    },
    close: () =>
      Effect.promise(async () => {
        closed = true;
        await failed;
        if (!kept) {
          await stop();
          return;
        }
        (await current?.catch(() => null))?.close();
        current = null;
      }),
  } satisfies CodexRunner;
}
