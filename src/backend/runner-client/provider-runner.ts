/**
 * The switch "Keep agents running during updates", or `POKEBOTS_RUNNER`, a list of `codex`,
 * `claude` and `opencode` that wins over it: owns the `pokebots-runner` processes of this profile and gives the
 * clients of those providers that live in them. Off by default, and always off on Windows and on a
 * server with no keeper. A Docker server with a keeper (`runner-keeper.ts`) opts in with it.
 *
 * A restart into an update leaves the runner alive (`keepForRestart`). The next app finds it at its
 * start (`found`) and takes its sessions over (`adopt`) or stops it (`discard`), before it starts a
 * CLI of its own.
 *
 * An update that changes the runner drains the earlier one: new work goes to a runner of this build,
 * and the earlier one stops when the last client left it (`retire`). There are two folders, so at
 * most two runners. With both of an earlier build, the older one drains first and the newer one takes
 * the new work until then.
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { createPokebotsLogger, redactText } from "@pokebots/logging";
import { Effect } from "effect";
import type { AgentClient } from "../agent-client";
import { BrokerAgentClient, type RunnerSpawn } from "./broker-agent-client";
import { RUNNER_PROVIDERS, type RunnerConnection, type RunnerHello, type RunnerProvider } from "./runner-connection";
import { RunnerFronts } from "./runner-front";
import type { RunnerKeeper } from "./runner-keeper";
import {
  findLeftoverRunner,
  type RunnerCommand,
  removeRunnerCopy,
  removeUnusedRunners,
  runnerBuild,
  startRunner,
  stopLeftoverRunner,
} from "./runner-process";

/** A session of the runner that the next client takes over, and what the app does when it does. */
export interface RunnerAdoption {
  readonly provider: RunnerProvider;
  readonly session: string;
  /** The runner that holds it. */
  readonly epoch: string;
  /** The chats of the session that have a turn or background work. */
  readonly openThreads: readonly string[];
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
  /** The runners that an earlier app left, the older one first, until `adopt` or `discard`. */
  found(): RunnerHello[];
  /** The next client of the provider that starts takes this session over, in the order of the calls. */
  adopt(adoption: RunnerAdoption): void;
  /** The adoptions that wait for a client. */
  adopting(): RunnerAdoption[];
  /**
   * Stops the sessions of the providers that took none over, and drops their adoptions. A provider
   * that took one gets a second client for the other one, when the first runner starts to drain.
   */
  abandon(): Effect.Effect<RunnerAdoption[]>;
  /** Stops each found runner whose epoch is not in `keep`, and its CLIs, and waits for their end. */
  discard(keep?: ReadonlySet<string>): Effect.Effect<void>;
  /** Stops one session of a found runner and waits for the end of its CLI. */
  stopSession(session: string): Effect.Effect<void>;
  /** Stops each runner that new work does not go to and that no client is left in. */
  retire(): Effect.Effect<void>;
  /** The app restarts into an update: `close` leaves the runners alive. */
  keepForRestart(): void;
  /** Stops the runners and their CLIs, as at each end of the host that is not a restart into an update. */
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
   * container or the unit, and the runner with them, so without a `keeper` the runner gives nothing
   * there. It then stays off, also with the switch on.
   */
  readonly server?: boolean;
  /** The keeper of a Docker server, which starts the runner outside the container of the app. */
  readonly keeper?: RunnerKeeper | undefined;
  /** Null when this computer has no Bun for the runner yet, or the build has no script. */
  readonly command: RunnerCommand | null;
  /** More arguments of the runner, such as shorter leases for a test. */
  readonly flags?: readonly string[];
  readonly log?: (message: string) => void;
}

const logger = createPokebotsLogger("pokebots-runner");

const STOP_LIMIT_MS = 10_000;

/** The folders of the runners of a profile. The first is the only one until a change of build. */
function runnerDirs(dir: string): readonly [string, string] {
  return [dir, `${dir}-2`];
}

/** Null when the switch is off or no runner is there; the providers then run in the host. */
export const openProviderRunner = Effect.fn("ProviderRunner.open")(function* (options: ProviderRunnerOptions) {
  const environment = options.environment ?? process.env;
  const log = options.log ?? ((message: string) => logger.warn(message));
  if ((options.platform ?? process.platform) === "win32") return null;
  const variable = environment.POKEBOTS_RUNNER;
  const asked = options.keeper;
  const keeper = asked && (yield* Effect.promise(() => asked.answers())) ? asked : undefined;
  if (asked && !keeper) log("The keeper does not answer. The providers run in the app.");
  const listed = variable === undefined ? (options.enabled || keeper ? RUNNER_PROVIDERS : []) : variable.split(",");
  const providers = new Set(
    options.server && !keeper ? [] : RUNNER_PROVIDERS.filter((provider) => listed.includes(provider)),
  );
  const enabled = providers.size > 0;
  const { command } = options;
  const installRoot = options.installRoot ?? join(homedir(), ".openbot", "runner");
  const dirs = runnerDirs(options.dir);
  // Also with the switch off: a runner that a crashed host left must not run a session beside this host.
  const left = yield* Effect.tryPromise(async () => {
    if (enabled) return Promise.all(dirs.map((dir) => findLeftoverRunner(dir, options.build, log)));
    for (const dir of dirs) await stopLeftoverRunner(dir, options.build);
    await removeUnusedRunners(installRoot);
    return [];
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        log(`An earlier runner did not stop: ${redactText(String(error))}`);
        return [];
      }),
    ),
  );
  if (!enabled) return null;
  // A runner that still runs turns is used also while this app has no Bun to start a new one.
  if (!command && !left.some(Boolean)) {
    log("The runner is not there. The providers run in the app.");
    return null;
  }
  const build = command
    ? yield* Effect.tryPromise(() => runnerBuild(command)).pipe(Effect.orElseSucceed(() => null))
    : null;
  return providerRunner({ ...options, installRoot, keeper }, providers, build ? command : null, build, log, left);
});

/** How long a runner can drain before the log names it. It is not stopped: its work still runs. */
const DRAIN_WARNING_MS = 24 * 60 * 60_000;

interface Slot {
  readonly dir: string;
  readonly opening: Promise<RunnerConnection>;
  /** Null while it starts. */
  opened: RunnerConnection | null;
  /** Since when new work does not go to it, from `performance.now()`. */
  draining: number | null;
  warned: boolean;
}

function providerRunner(
  options: ProviderRunnerOptions & { installRoot: string },
  providers: ReadonlySet<RunnerProvider>,
  command: RunnerCommand | null,
  /** The build of `command`. */
  build: string | null,
  log: (message: string) => void,
  left: readonly (RunnerConnection | null)[],
) {
  const dirs = runnerDirs(options.dir);
  const slots: (Slot | null)[] = [null, null];
  let failed: Promise<void> | null = null;
  let closed = false;
  let kept = false;
  const fronts = new RunnerFronts();
  /** A runner of this build did not start: the earlier one then keeps the new work. */
  let cannotStart = false;
  const adoptions: RunnerAdoption[] = [];
  const took = new Set<RunnerProvider>();

  const fill = (index: number, opening: Promise<RunnerConnection>, opened: RunnerConnection | null): Slot => {
    const slot: Slot = { dir: dirs[index] ?? options.dir, opening, opened, draining: null, warned: false };
    slots[index] = slot;
    const forget = () => {
      if (slots[index] === slot) slots[index] = null;
    };
    // A runner that ends is started again by the next client.
    opening.then((connection) => {
      slot.opened = connection;
      fronts.connected(connection);
      return connection.closed.then(forget);
    }, forget);
    return slot;
  };
  for (const [index, connection] of left.entries()) {
    if (connection) fill(index, Promise.resolve(connection), connection);
  }
  let found = left.flatMap((connection) => connection ?? []).sort((a, b) => a.startedAt - b.startedAt);
  // Before the proxies start, the older one first: it is the one that most probably holds their ports.
  for (const connection of found) fronts.connected(connection);

  const live = () => slots.flatMap((slot) => slot ?? []);

  /** The slot that new work goes to, or null when a runner of this build has to start for it. */
  const target = (): Slot | null => {
    const running = live();
    const own = running.find((slot) => slot.opened !== null && slot.opened.build === build);
    // A slot that starts is of this build.
    const starting = running.find((slot) => slot.opened === null);
    if (own ?? starting) return own ?? starting ?? null;
    if (command && !cannotStart && slots.includes(null)) return null;
    return running.sort((a, b) => (b.opened?.startedAt ?? 0) - (a.opened?.startedAt ?? 0))[0] ?? null;
  };

  const connection = (): Promise<RunnerConnection> => {
    if (failed || closed) return Promise.reject(new Error("The runner is not used."));
    const current = target();
    if (current) return current.opening;
    const index = slots.indexOf(null);
    if (!command || index < 0) return Promise.reject(new Error("The runner cannot start again."));
    const starting = startRunner({
      dir: dirs[index] ?? options.dir,
      installRoot: options.installRoot,
      build: options.build,
      command,
      flags: options.flags,
      keeper: options.keeper,
    });
    const slot = fill(index, starting, null);
    return slot.opening.catch((error: unknown) => {
      if (slots[index] === slot) slots[index] = null;
      if (live().length === 0) throw error;
      // The earlier runner has turns that run. It keeps the new work too, as before this update.
      cannotStart = true;
      log(`A new runner did not start. ${redactText(error instanceof Error ? error.message : "")}`);
      return connection();
    });
  };

  const stopSlot = async (slot: Slot) => {
    const index = slots.indexOf(slot);
    if (index >= 0) slots[index] = null;
    const opened = await slot.opening.catch(() => null);
    if (!opened) return;
    if (!(await opened.stopBroker(STOP_LIMIT_MS))) await stopLeftoverRunner(slot.dir, options.build);
  };

  const stopAll = () => Promise.all(live().map(stopSlot));

  const fail = (cause: unknown): Promise<void> => {
    if (closed) return Promise.resolve();
    if (!failed) {
      log(
        `The runner failed. The providers run in the app. ${redactText(cause instanceof Error ? cause.message : "")}`,
      );
      failed = stopAll().then(() => undefined);
    }
    return failed;
  };

  const connectionFor = (epoch: string): Promise<RunnerConnection> => {
    const slot = live().find((candidate) => candidate.opened?.hello?.epoch === epoch);
    return slot ? slot.opening : Promise.reject(new Error("The runner of this session is gone."));
  };

  const stale = (opened: RunnerConnection): boolean => {
    if (opened.build === build) return false;
    const current = target();
    return current === null || current.opened !== opened;
  };

  const takeAdoption = (provider: RunnerProvider) => {
    const index = adoptions.findIndex((adoption) => adoption.provider === provider);
    const [taken = null] = index < 0 ? [] : adoptions.splice(index, 1);
    if (taken) took.add(provider);
    return taken;
  };

  const stopSessionsIn = async (session: string, connections: readonly RunnerConnection[]) => {
    for (const each of connections) {
      if (!each.hello?.sessions.some((candidate) => candidate.session === session)) continue;
      await each.command({ type: "client/stop", session }, STOP_LIMIT_MS).catch(() => undefined);
    }
  };
  const openConnections = () => live().flatMap((slot) => slot.opened ?? []);

  const own = (opened: RunnerConnection) => opened.build === build;
  const source = { connection, connectionFor, own, stale, fail, takeAdoption };
  return {
    fronts,
    runs: (provider: RunnerProvider) => providers.has(provider),
    client: (spawn: RunnerSpawn, inHost: () => AgentClient): AgentClient =>
      failed ? inHost() : new BrokerAgentClient(source, spawn, inHost),
    found: () => found.flatMap((each) => each.hello ?? []),
    adopt: (next: RunnerAdoption) => {
      adoptions.push(next);
      found = [];
    },
    adopting: () => [...adoptions],
    abandon: () =>
      Effect.promise(async () => {
        const unused = adoptions.filter((adoption) => !took.has(adoption.provider));
        for (const adoption of unused) adoptions.splice(adoptions.indexOf(adoption), 1);
        for (const { session } of unused) await stopSessionsIn(session, openConnections());
        return unused;
      }),
    discard: (keep: ReadonlySet<string> = new Set()) =>
      Effect.promise(async () => {
        const unused = live().filter((slot) => {
          const epoch = slot.opened?.hello?.epoch;
          return found.some((each) => each === slot.opened) && !keep.has(epoch ?? "");
        });
        found = found.filter((each) => keep.has(each.hello?.epoch ?? ""));
        await Promise.all(unused.map(stopSlot));
      }),
    stopSession: (session: string) => Effect.promise(() => stopSessionsIn(session, found)),
    retire: () =>
      Effect.promise(async () => {
        for (const slot of live()) {
          const { opened } = slot;
          if (!opened || closed || !stale(opened)) {
            slot.draining = null;
            continue;
          }
          const epoch = opened.hello?.epoch;
          if (
            opened.sessionCount === 0 &&
            !adoptions.some((adoption) => adoption.epoch === epoch) &&
            !fronts.busy(opened)
          ) {
            // Its proxy ports serve the agents of both runners, so they move before it stops.
            await fronts.leave(opened);
            await stopSlot(slot);
            await removeRunnerCopy(options.installRoot, opened.build).catch(() => undefined);
            log("The runner of an earlier build ended its last work and stopped.");
            continue;
          }
          slot.draining ??= performance.now();
          if (!slot.warned && performance.now() - slot.draining > DRAIN_WARNING_MS) {
            slot.warned = true;
            log(`A runner of an earlier build still has work after 24 hours: build ${opened.build.slice(0, 12)}.`);
          }
        }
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
          await stopAll();
          return;
        }
        for (const slot of live()) (await slot.opening.catch(() => null))?.close();
        slots.fill(null);
      }),
  } satisfies ProviderRunner;
}
