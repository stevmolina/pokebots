/**
 * The switch "Keep agents running during updates", or `POKEBOTS_RUNNER`, a list of `codex` and
 * `claude` that wins over it: owns the `pokebots-runner` of this profile and gives the clients of
 * those providers that live in it. Off by default, and always off on Windows and on a server.
 *
 * A restart into an update leaves the runner alive (`keepForRestart`). The next app finds it at its
 * start (`found`) and takes its sessions over (`adopt`) or stops it (`discard`), before it starts a
 * CLI of its own.
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { createOpenBotLogger, redactText } from "@pokebots/logging";
import { Effect } from "effect";
import type { AgentClient } from "../agent-client";
import { BrokerAgentClient, type RunnerSpawn } from "./broker-agent-client";
import { RUNNER_PROVIDERS, type RunnerConnection, type RunnerHello, type RunnerProvider } from "./runner-connection";
import { RunnerFronts } from "./runner-front";
import {
  findLeftoverRunner,
  type RunnerCommand,
  removeUnusedRunners,
  startRunner,
  stopLeftoverRunner,
} from "./runner-process";

/** A session of the runner that the next client takes over, and what the app does when it does. */
export interface RunnerAdoption {
  readonly provider: RunnerProvider;
  readonly session: string;
  /** The background work of the session, as the runner said at the `hello`. */
  readonly background?: unknown;
  /** The app saved all events up to here. */
  readonly seq: number;
  /** The turns of the runner that no chat knows. They are stopped. */
  readonly unknownTurns: readonly { threadId: string; turnId: string }[];
  /** Runs before the first event, so that the app knows the turns that the events name. */
  attached(client: AgentClient): void;
  /** The client stops without a restart, so its turns go the usual way. */
  stopped(client: AgentClient): void;
}

export interface ProviderRunner {
  /** Where the loopback MCP proxies of the app keep their ports while the runner lives. */
  readonly fronts: RunnerFronts;
  /** True when the switch puts the clients of the provider in the runner. */
  runs(provider: RunnerProvider): boolean;
  client(spawn: RunnerSpawn, inHost: () => AgentClient): AgentClient;
  /** The runner that an earlier app left, until `adopt` or `discard`. */
  found(): RunnerHello | null;
  /** The next client of the provider that starts takes this session over. */
  adopt(adoption: RunnerAdoption): void;
  /** The adoptions that wait for a client. */
  adopting(): RunnerAdoption[];
  /** Stops the sessions of the adoptions that still wait, and drops them. */
  abandon(): Effect.Effect<void>;
  /** Stops the found runner and its CLIs, and waits for their end. */
  discard(): Effect.Effect<void>;
  /** Stops one session of the found runner and waits for the end of its CLI. */
  stopSession(session: string): Effect.Effect<void>;
  /** The app restarts into an update: `close` leaves the runner alive. */
  keepForRestart(): void;
  /** Stops the runner and its CLIs, as at each end of the host that is not a restart into an update. */
  close(): Effect.Effect<void>;
}

export interface ProviderRunnerOptions {
  readonly environment?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  /** The private folder of the runner of this profile. */
  readonly dir: string;
  readonly installRoot?: string;
  readonly build: string;
  /** The switch of Settings. */
  readonly enabled?: boolean;
  /**
   * A server in a container or under a service manager. Its update stops all processes of the
   * container or the unit, and the runner with them, so the runner gives nothing there yet. It stays
   * off, also with the switch on.
   */
  readonly server?: boolean;
  /** Null when this computer has no Bun for the runner yet, or the build has no script. */
  readonly command: RunnerCommand | null;
  /** More arguments of the runner, such as shorter leases for a test. */
  readonly flags?: readonly string[];
  readonly log?: (message: string) => void;
}

const logger = createOpenBotLogger("pokebots-runner");

const STOP_LIMIT_MS = 10_000;

/** Null when the switch is off or no runner is there; the providers then run in the host. */
export const openProviderRunner = Effect.fn("ProviderRunner.open")(function* (options: ProviderRunnerOptions) {
  const environment = options.environment ?? process.env;
  const log = options.log ?? ((message: string) => logger.warn(message));
  if ((options.platform ?? process.platform) === "win32") return null;
  const variable = environment.POKEBOTS_RUNNER;
  const listed = variable === undefined ? (options.enabled ? RUNNER_PROVIDERS : []) : variable.split(",");
  const providers = new Set(options.server ? [] : RUNNER_PROVIDERS.filter((provider) => listed.includes(provider)));
  const enabled = providers.size > 0;
  const { command } = options;
  const installRoot = options.installRoot ?? join(homedir(), ".openbot", "runner");
  // Also with the switch off: a runner that a crashed host left must not run a session beside this host.
  const left = yield* Effect.tryPromise(async () => {
    if (enabled) return findLeftoverRunner(options.dir, options.build, log);
    await stopLeftoverRunner(options.dir, options.build);
    await removeUnusedRunners(installRoot);
    return null;
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        log(`An earlier runner did not stop: ${redactText(String(error))}`);
        return null;
      }),
    ),
  );
  if (!enabled) return null;
  // A runner that still runs turns is used also while this app has no Bun to start a new one.
  if (!command && !left) {
    log("The runner is not there. The providers run in the app.");
    return null;
  }
  return providerRunner({ ...options, installRoot }, providers, command, log, left);
});

function providerRunner(
  options: ProviderRunnerOptions & { installRoot: string },
  providers: ReadonlySet<RunnerProvider>,
  command: RunnerCommand | null,
  log: (message: string) => void,
  left: RunnerConnection | null,
) {
  let current: Promise<RunnerConnection> | null = null;
  let failed: Promise<void> | null = null;
  let closed = false;
  let kept = false;
  let found = left;
  const fronts = new RunnerFronts();
  const adoptions = new Map<RunnerProvider, RunnerAdoption>();
  if (left) {
    current = Promise.resolve(left);
    const opened = current;
    fronts.connected(left);
    void left.closed.then(() => {
      if (current === opened) current = null;
    });
  }

  const connection = (): Promise<RunnerConnection> => {
    if (failed || closed) return Promise.reject(new Error("The runner is not used."));
    if (current) return current;
    if (!command) return Promise.reject(new Error("The runner cannot start again."));
    const next = startRunner({
      dir: options.dir,
      installRoot: options.installRoot,
      build: options.build,
      command,
      flags: options.flags,
    });
    current = next;
    const forget = () => {
      if (current === next) current = null;
    };
    // A runner that ends is started again by the next client.
    next.then((opened) => {
      fronts.connected(opened);
      return opened.closed.then(forget);
    }, forget);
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
      log(
        `The runner failed. The providers run in the app. ${redactText(cause instanceof Error ? cause.message : "")}`,
      );
      failed = stop();
    }
    return failed;
  };

  const takeAdoption = (provider: RunnerProvider) => {
    const taken = adoptions.get(provider) ?? null;
    adoptions.delete(provider);
    return taken;
  };
  const source = { connection, fail, takeAdoption };
  return {
    fronts,
    runs: (provider: RunnerProvider) => providers.has(provider),
    client: (spawn: RunnerSpawn, inHost: () => AgentClient): AgentClient =>
      failed ? inHost() : new BrokerAgentClient(source, spawn, inHost),
    found: () => found?.hello ?? null,
    adopt: (next: RunnerAdoption) => {
      adoptions.set(next.provider, next);
      found = null;
    },
    adopting: () => [...adoptions.values()],
    abandon: () =>
      Effect.promise(async () => {
        const unused = [...adoptions.values()];
        adoptions.clear();
        const opened = await current?.catch(() => null);
        for (const { session } of unused)
          await opened?.command({ type: "client/stop", session }, STOP_LIMIT_MS).catch(() => undefined);
      }),
    discard: () =>
      Effect.promise(async () => {
        if (!found && adoptions.size === 0) return;
        found = null;
        adoptions.clear();
        await stop();
      }),
    stopSession: (session: string) =>
      Effect.promise(async () => {
        await found?.command({ type: "client/stop", session }, STOP_LIMIT_MS).catch(() => undefined);
      }),
    keepForRestart: () => {
      kept = true;
      fronts.keep();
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
  } satisfies ProviderRunner;
}
