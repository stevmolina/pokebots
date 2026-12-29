/**
 * The switch `POKEBOTS_RUNNER=codex`: owns the `pokebots-runner` of this profile and gives the Codex
 * clients that live in it. Off by default, and always off on Windows.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createOpenBotLogger, redactText } from "@pokebots/logging";
import { Effect } from "effect";
import type { AgentClient } from "../agent-client";
import { BrokerAgentClient, type CodexRunnerSpawn } from "./broker-agent-client";
import type { RunnerConnection } from "./runner-connection";
import { type RunnerCommand, startRunner, stopLeftoverRunner } from "./runner-process";

export interface CodexRunner {
  client(spawn: CodexRunnerSpawn, inHost: () => AgentClient): AgentClient;
  /** Stops the runner and its CLIs, as at each end or restart of the host. */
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
  // Also with the switch off: a runner that a crashed host left must not run a session beside this host.
  yield* Effect.tryPromise(() => stopLeftoverRunner(options.dir, options.build)).pipe(
    Effect.catch((error) => Effect.sync(() => log(`An earlier runner did not stop: ${redactText(String(error))}`))),
  );
  if (!(environment.POKEBOTS_RUNNER ?? "").split(",").includes("codex")) return null;
  const command = options.commands.find((candidate) =>
    existsSync("binary" in candidate ? candidate.binary : candidate.script),
  );
  if (!command) {
    log("The runner is not there. Codex runs in the app.");
    return null;
  }
  return codexRunner(options, command, log);
});

function codexRunner(options: CodexRunnerOptions, command: RunnerCommand, log: (message: string) => void) {
  let current: Promise<RunnerConnection> | null = null;
  let failed: Promise<void> | null = null;
  let closed = false;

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

  const source = { connection, fail };
  return {
    client: (spawn: CodexRunnerSpawn, inHost: () => AgentClient): AgentClient =>
      failed ? inHost() : new BrokerAgentClient(source, spawn, inHost),
    close: () =>
      Effect.promise(async () => {
        closed = true;
        await failed;
        await stop();
      }),
  } satisfies CodexRunner;
}
