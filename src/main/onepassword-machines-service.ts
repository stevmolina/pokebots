// "All my machines": this computer sets up 1Password on each joined server that the user owns or
// administers. Each server gets its own read-only service account, made by this computer's 1Password
// CLI, so one server can be cut off alone. The token goes from the CLI to the server once, through
// the frozen `onepassword-connector-v1` connect route. This computer does not keep it.
//
// Local only, on purpose: the tokens come from this computer's 1Password app and CLI. A joined
// server or the web client has neither, so they get no remote path for this feature.

import {
  canAdministerServer,
  decodeHostOnePasswordConnectorStatus,
  type OnePasswordConnectorStatus,
  type OnePasswordMachine,
  type OnePasswordMachines,
  type ServerSummary,
} from "@pokebots/contracts/ipc";
import type { TeamCurrentCapability } from "@pokebots/contracts/team-protocol/current";
import {
  ONEPASSWORD_CONNECTOR_CAPABILITY,
  ONEPASSWORD_CONNECTOR_ROUTES,
} from "@pokebots/contracts/team-protocol/onepassword-connector-v1";
import { sourceText } from "@pokebots/i18n/source";
import { createPokebotsLogger, redactText, toLogValue } from "@pokebots/logging";
import { Effect, Fiber, Result, Semaphore } from "effect";
import { machineServiceAccountName, onePasswordErrorText } from "./onepassword-connector-service";
import type { OnePasswordOperationError } from "./onepassword-effects";
import type { OnePasswordMachinesStore } from "./onepassword-machines-store";
import type { ResponseDecoder } from "./remote-host-decoding";
import type { RemoteRequestInit } from "./remote-server-client";
import type { RemoteWorkflowError } from "./remote-service-effects";

const logger = createPokebotsLogger("onepassword-machines");

/** Server events come in bursts while a server connects; the automatic run waits for the burst to end. */
const AUTO_DEBOUNCE_MS = 1_500;
/** A host status older than this is read again when the list is read. */
const HOST_STATUS_MAX_AGE_MS = 30_000;
/** How many host statuses are read at the same time. */
const HOST_READ_CONCURRENCY = 4;

/** The part of the 1Password connection of this computer that this service uses. */
export interface OnePasswordMachinesConnector {
  connectedWithCli(): boolean;
  createMachineToken(machineName: string, signal: AbortSignal): Effect.Effect<string, OnePasswordOperationError>;
}

/** The part of the joined servers that this service uses. */
export interface OnePasswordMachinesServers {
  list(): ServerSummary[];
  supportsCapability(serverId: string, capability: TeamCurrentCapability): boolean;
  request<T>(
    serverId: string,
    path: string,
    decoder: ResponseDecoder<T>,
    init?: RemoteRequestInit,
  ): Effect.Effect<T, RemoteWorkflowError>;
}

export interface OnePasswordMachinesServiceOptions {
  connector: OnePasswordMachinesConnector;
  servers: OnePasswordMachinesServers;
  store: OnePasswordMachinesStore;
  debounceMs?: number;
  now?: () => number;
}

/** Why a server is not a target, or `target` when this computer can set it up now. */
type Availability = "target" | "member" | "offline" | "needs-update" | "checking";

interface HostRead {
  state: "connected" | "connecting" | "disconnected";
  loginCount: number | null;
  /** Why the read failed, as a sentence. */
  error: string | null;
  readAt: number;
}

type Step = { state: "setting-up" } | { state: "failed"; error: string };

function hostRead(status: OnePasswordConnectorStatus, readAt: number): HostRead {
  const state = status.state === "connected" || status.state === "connecting" ? status.state : "disconnected";
  return { state, loginCount: state === "connected" ? status.loginCount : null, error: null, readAt };
}

/** The text of a failed request to a joined server. Registered secrets are removed from it. */
function remoteErrorText(cause: unknown): string {
  return cause instanceof Error && cause.message
    ? redactText(cause.message)
    : sourceText("error.connector.onePasswordMachineUnreachable");
}

/**
 * Owns the list of the user's machines and their 1Password setup. Each setup runs one at a time:
 * the `op` calls run one at a time anyway, and a server gets at most one new service account per
 * run. The automatic run sets up a new target once, and never a server that the user removed.
 */
export class OnePasswordMachinesService {
  readonly #connector: OnePasswordMachinesConnector;
  readonly #servers: OnePasswordMachinesServers;
  readonly #store: OnePasswordMachinesStore;
  readonly #debounceMs: number;
  readonly #now: () => number;
  readonly #listeners = new Set<(machines: OnePasswordMachines) => void>();
  /** Lets one setup or removal run at a time. */
  readonly #turn = Semaphore.makeUnsafe(1);
  /** Stops a CLI run when the app quits. */
  readonly #stop = new AbortController();
  readonly #hosts = new Map<string, HostRead>();
  readonly #steps = new Map<string, Step>();
  #timer: ReturnType<typeof setTimeout> | null = null;
  #auto: Fiber.Fiber<void> | null = null;
  #autoRunning = false;
  #autoAgain = false;
  #lastEmitted = "";
  #disposed = false;

  constructor(options: OnePasswordMachinesServiceOptions) {
    this.#connector = options.connector;
    this.#servers = options.servers;
    this.#store = options.store;
    this.#debounceMs = options.debounceMs ?? AUTO_DEBOUNCE_MS;
    this.#now = options.now ?? Date.now;
  }

  /** Reads the stored records. A file that cannot be read is logged and starts empty. */
  readonly load = Effect.fn("OnePasswordMachines.load")(function* (
    this: OnePasswordMachinesService,
  ): Effect.fn.Return<void> {
    const error = yield* this.#store.load();
    if (error) logger.warn("The 1Password machines file could not be read.", { cause: toLogValue(error) });
  }).bind(this);

  onChanged(listener: (machines: OnePasswordMachines) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** The machines as known now, with no request. */
  snapshot(): OnePasswordMachines {
    const machines: OnePasswordMachine[] = [];
    for (const server of this.#servers.list()) {
      const availability = this.#availability(server);
      if (availability) machines.push(this.#machine(server, availability));
    }
    return { automatic: this.#store.automatic(), machines };
  }

  /** Reads the 1Password status of each target that has no recent one, then answers the list. */
  readonly machines = Effect.fn("OnePasswordMachines.machines")(function* (
    this: OnePasswordMachinesService,
  ): Effect.fn.Return<OnePasswordMachines> {
    yield* this.#readHosts(HOST_STATUS_MAX_AGE_MS);
    return this.#emit();
  }).bind(this);

  /** Sets up one server: a new service account, and its token sent to the server. */
  readonly connectMachine = Effect.fn("OnePasswordMachines.connectMachine")(function* (
    this: OnePasswordMachinesService,
    serverId: string,
  ): Effect.fn.Return<OnePasswordMachines> {
    yield* this.#turn.withPermit(this.#setUp(serverId, "manual"));
    return this.#emit();
  }).bind(this);

  /**
   * Sets up each target whose server has no 1Password connection, one at a time. A machine that the
   * user removed keeps its own Connect button: this button does not bring it back.
   */
  readonly connectAllMachines = Effect.fn("OnePasswordMachines.connectAllMachines")(function* (
    this: OnePasswordMachinesService,
  ): Effect.fn.Return<OnePasswordMachines> {
    yield* this.#readHosts(HOST_STATUS_MAX_AGE_MS);
    for (const server of this.#targets()) {
      if (this.#store.record(server.id)?.removed) continue;
      const host = this.#hosts.get(server.id);
      if (host?.state === "connected" || host?.state === "connecting") continue;
      yield* this.#turn.withPermit(this.#setUp(server.id, "all"));
    }
    return this.#emit();
  }).bind(this);

  /**
   * Tells the server to forget its token, and records the machine as removed so the automatic run
   * does not set it up again. 1Password has no CLI command that deletes a service account: the user
   * revokes it on 1Password.com, and the page says so.
   */
  readonly removeMachine = Effect.fn("OnePasswordMachines.removeMachine")(function* (
    this: OnePasswordMachinesService,
    serverId: string,
  ): Effect.fn.Return<OnePasswordMachines> {
    yield* this.#turn.withPermit(
      Effect.gen({ self: this }, function* () {
        const server = this.#target(serverId);
        if (!server) return;
        this.#steps.delete(serverId);
        const disconnected = yield* this.#servers
          .request(serverId, ONEPASSWORD_CONNECTOR_ROUTES.disconnect, decodeHostOnePasswordConnectorStatus, {
            method: "POST",
            body: {},
          })
          .pipe(
            Effect.map((status) => hostRead(status, this.#now())),
            Effect.catch(({ cause }) =>
              Effect.sync(() => {
                logger.warn("The 1Password machine could not be removed.", { serverId, outcome: "host-refused" });
                this.#steps.set(serverId, { state: "failed", error: remoteErrorText(cause) });
                return null;
              }),
            ),
          );
        if (!disconnected) return;
        this.#hosts.set(serverId, disconnected);
        yield* this.#store
          .markRemoved(serverId, machineServiceAccountName(server.name), this.#now())
          .pipe(
            Effect.catch(({ cause }) =>
              Effect.sync(() =>
                logger.warn("The removed 1Password machine was not saved.", { serverId, cause: toLogValue(cause) }),
              ),
            ),
          );
        logger.info("1Password machine removed", { serverId, outcome: "removed" });
      }),
    );
    return this.#emit();
  }).bind(this);

  /** Turns the automatic setup on or off. Turning it on sets up the new targets. */
  readonly setAutomatic = Effect.fn("OnePasswordMachines.setAutomatic")(function* (
    this: OnePasswordMachinesService,
    automatic: boolean,
  ): Effect.fn.Return<OnePasswordMachines, OnePasswordOperationError> {
    yield* this.#store.setAutomatic(automatic);
    if (automatic) this.reconcile();
    return this.#emit();
  }).bind(this);

  /**
   * Called when the server list, a server's connection or this computer's 1Password connection
   * changes. Bursts wait `debounceMs`, and one automatic run goes at a time.
   */
  readonly reconcile = (): void => {
    if (this.#disposed) return;
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.#startAutomatic();
    }, this.#debounceMs);
  };

  /** True while an automatic run or its wait is open. A test waits on this, not on time. */
  automaticPending(): boolean {
    return this.#timer !== null || this.#autoRunning;
  }

  readonly dispose = Effect.fn("OnePasswordMachines.dispose")(function* (
    this: OnePasswordMachinesService,
  ): Effect.fn.Return<void> {
    this.#disposed = true;
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    this.#stop.abort();
    this.#listeners.clear();
    const auto = this.#auto;
    this.#auto = null;
    if (auto) yield* Fiber.interrupt(auto);
  }).bind(this);

  #startAutomatic(): void {
    if (this.#disposed) return;
    if (this.#autoRunning) {
      this.#autoAgain = true;
      return;
    }
    this.#autoAgain = false;
    this.#autoRunning = true;
    const fiber = Effect.runFork(
      this.#automatic().pipe(
        Effect.ensuring(
          Effect.sync(() => {
            this.#autoRunning = false;
            this.#auto = null;
            if (this.#autoAgain) this.#startAutomatic();
          }),
        ),
      ),
    );
    // A run with nothing to do can end inside `runFork`, before this line.
    if (this.#autoRunning) this.#auto = fiber;
  }

  /** Sets up each target that has no record and whose server has no 1Password connection, once. */
  readonly #automatic = Effect.fn("OnePasswordMachines.automatic")(function* (
    this: OnePasswordMachinesService,
  ): Effect.fn.Return<void> {
    // A server that left the targets is read again when it comes back, so a new connection counts as new.
    const targets = new Set(this.#targets().map((server) => server.id));
    for (const serverId of this.#hosts.keys()) if (!targets.has(serverId)) this.#hosts.delete(serverId);
    if (this.#store.automatic() && this.#connector.connectedWithCli()) {
      yield* this.#readHosts(Number.POSITIVE_INFINITY);
      for (const server of this.#targets()) {
        if (!this.#wantsAutomatic(server.id)) continue;
        yield* this.#turn.withPermit(
          // Asked again with the turn: a manual setup can have run while this one waited.
          Effect.suspend(() => (this.#wantsAutomatic(server.id) ? this.#setUp(server.id, "automatic") : Effect.void)),
        );
      }
    }
    this.#emit();
  });

  #wantsAutomatic(serverId: string): boolean {
    const host = this.#hosts.get(serverId);
    return (
      this.#store.automatic() &&
      this.#connector.connectedWithCli() &&
      this.#store.record(serverId) === null &&
      !this.#steps.has(serverId) &&
      host?.state === "disconnected" &&
      host.error === null &&
      this.#target(serverId) !== null
    );
  }

  /** Reads the status of each target whose last read is older than `maxAgeMs`. */
  readonly #readHosts = Effect.fn("OnePasswordMachines.readHosts")(function* (
    this: OnePasswordMachinesService,
    maxAgeMs: number,
  ): Effect.fn.Return<void> {
    const now = this.#now();
    const stale = this.#targets().filter((server) => {
      if (this.#steps.get(server.id)?.state === "setting-up") return false;
      const read = this.#hosts.get(server.id);
      return !read || now - read.readAt >= maxAgeMs;
    });
    yield* Effect.forEach(stale, (server) => this.#readHost(server.id), { concurrency: HOST_READ_CONCURRENCY });
  });

  #readHost(serverId: string): Effect.Effect<void> {
    return this.#servers
      .request(serverId, ONEPASSWORD_CONNECTOR_ROUTES.status, decodeHostOnePasswordConnectorStatus, {
        method: "POST",
        body: {},
      })
      .pipe(
        Effect.map((status) => hostRead(status, this.#now())),
        Effect.catch(({ cause }) =>
          Effect.succeed<HostRead>({
            state: "disconnected",
            loginCount: null,
            error: remoteErrorText(cause),
            readAt: this.#now(),
          }),
        ),
        Effect.flatMap((read) =>
          Effect.sync(() => {
            this.#hosts.set(serverId, read);
          }),
        ),
      );
  }

  /**
   * Makes the service account and sends its token to the server. Runs with the turn held. The record
   * is saved as soon as the service account exists, so a failed send does not make the automatic run
   * create a second one. The token lives only in this function and in the request.
   */
  #setUp(serverId: string, reason: "manual" | "all" | "automatic"): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const server = this.#target(serverId);
      if (!server) return;
      this.#steps.set(serverId, { state: "setting-up" });
      this.#emit();
      const serviceAccountName = machineServiceAccountName(server.name);
      const result = yield* Effect.gen({ self: this }, function* () {
        const token = yield* this.#connector
          .createMachineToken(server.name, this.#stop.signal)
          .pipe(Effect.mapError(({ cause }) => ({ stage: "service-account", text: onePasswordErrorText(cause) })));
        yield* this.#store
          .setRecord(serverId, { serviceAccountName, createdAt: this.#now(), removed: false })
          .pipe(
            Effect.catch(({ cause }) =>
              Effect.sync(() =>
                logger.warn("The 1Password machine record was not saved.", { serverId, cause: toLogValue(cause) }),
              ),
            ),
          );
        const status = yield* this.#servers
          .request(serverId, ONEPASSWORD_CONNECTOR_ROUTES.connect, decodeHostOnePasswordConnectorStatus, {
            method: "POST",
            body: { token },
          })
          .pipe(Effect.mapError(({ cause }) => ({ stage: "send", text: remoteErrorText(cause) })));
        if (status.state !== "connected")
          return yield* Effect.fail({
            stage: "host-check",
            text: status.error ?? sourceText("error.connector.onePasswordMachineNotConnected"),
          });
        return status;
      }).pipe(Effect.result);
      if (Result.isSuccess(result)) {
        this.#steps.delete(serverId);
        this.#hosts.set(serverId, hostRead(result.success, this.#now()));
        logger.info("1Password machine set up", { serverId, reason, outcome: "connected" });
        return;
      }
      if (this.#stop.signal.aborted) {
        this.#steps.delete(serverId);
        return;
      }
      this.#steps.set(serverId, { state: "failed", error: result.failure.text });
      logger.warn("1Password machine setup failed", { serverId, reason, outcome: result.failure.stage });
    }).pipe(Effect.ensuring(Effect.sync(() => this.#emit())));
  }

  #targets(): ServerSummary[] {
    return this.#servers.list().filter((server) => this.#availability(server) === "target");
  }

  #target(serverId: string): ServerSummary | null {
    const server = this.#servers.list().find((candidate) => candidate.id === serverId);
    return server && this.#availability(server) === "target" ? server : null;
  }

  /** Null for a server that is not one of the user's machines: this computer, or its local server. */
  #availability(server: ServerSummary): Availability | null {
    if (server.kind !== "remote" || server.thisComputer) return null;
    if (!canAdministerServer(server.role)) return "member";
    if (server.state === "incompatible") return "needs-update";
    if (server.state !== "online") return "offline";
    if (server.capabilitiesPending || !server.compatibility || server.compatibility.negotiatedProtocol === null)
      return "checking";
    return this.#servers.supportsCapability(server.id, ONEPASSWORD_CONNECTOR_CAPABILITY) ? "target" : "needs-update";
  }

  #machine(server: ServerSummary, availability: Availability): OnePasswordMachine {
    const record = this.#store.record(server.id);
    const base = {
      serverId: server.id,
      name: server.name,
      loginCount: null,
      serviceAccountName: record?.serviceAccountName ?? null,
      error: null,
    };
    if (availability !== "target") return { ...base, state: availability };
    const step = this.#steps.get(server.id);
    if (step?.state === "setting-up") return { ...base, state: "setting-up" };
    if (step?.state === "failed") return { ...base, state: "failed", error: step.error };
    const host = this.#hosts.get(server.id);
    if (!host) return { ...base, state: "checking" };
    if (host.error) return { ...base, state: "failed", error: host.error };
    if (host.state === "connected") return { ...base, state: "connected", loginCount: host.loginCount };
    if (host.state === "connecting") return { ...base, state: "setting-up" };
    return { ...base, state: record?.removed ? "removed" : "not-set-up" };
  }

  /** Sends the list when it changed, and returns it. */
  #emit(): OnePasswordMachines {
    const machines = this.snapshot();
    const key = JSON.stringify(machines);
    if (key !== this.#lastEmitted) {
      this.#lastEmitted = key;
      for (const listener of this.#listeners) listener(machines);
    }
    return machines;
  }
}
