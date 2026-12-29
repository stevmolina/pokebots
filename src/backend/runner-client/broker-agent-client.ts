/**
 * The host side of one Codex client that lives in `pokebots-runner`. It has the members of
 * `AgentClient` that `CodexAppServerClient` has, and a failure of the socket is the same `exit` as a
 * CLI that ended. When the runner cannot start, it runs the client in the host instead.
 */
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type { RunnerMember } from "@pokebots/contracts/runner-protocol";
import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "@pokebots/contracts/runtime-values";
import { Effect } from "effect";
import { type AgentClient, ProviderStoppedError, RequestTimeoutError } from "../agent-client";
import { readCodexHistory } from "../app-server-client";
import {
  type AppServerNotification,
  type AppServerRequest,
  isRecord,
  type RequestId,
  type ResponseDecoder,
  type RpcError,
} from "../protocol";
import { ProviderClientOperationError, providerFailure } from "../provider-client-effects";
import type { ProviderHistoryConsumer, ProviderHistoryRequest } from "../provider-history";
import { registerRunnerProviderProcess } from "../provider-processes";
import type { RunnerAdoption } from "./codex-runner";
import { lostRunnerError, type RunnerCommandInput, type RunnerConnection } from "./runner-connection";
import { decodeRunnerError } from "./runner-errors";

/** What a Codex CLI is started with. The environment is read at each spawn. */
export interface CodexRunnerSpawn {
  readonly executable: string;
  readonly requestTimeoutMs: number;
  readonly environment: () => NodeJS.ProcessEnv;
  readonly configOverrides: readonly string[];
  readonly modelAddressVariable: string | undefined;
  /** The client of the app's own sign-in, which can take over a session of an earlier app. */
  readonly shared?: boolean;
}

export interface RunnerSource {
  /** The connection of the running runner; it starts one when there is none. */
  connection(): Promise<RunnerConnection>;
  /** The runner cannot be used: stops it and its CLIs, and waits for their end. */
  fail(cause: unknown): Promise<void>;
  /** The session that this client takes over from an earlier app, one time. */
  takeAdoption(): RunnerAdoption | null;
}

/** Keeps the answer of a tool call, so that the next app can give it again. */
export type KeepRunnerAnswer = (call: string, result: unknown) => void;

interface ClientEvents {
  notification: [notification: AppServerNotification];
  request: [request: AppServerRequest];
  exit: [error: Error];
  diagnostic: [message: string];
}

/** How much longer than the runner's own limit a request waits before the runner counts as hung. */
const HUNG_RUNNER_MARGIN_MS = 10_000;
/** How many events the host gets before it tells the runner that it can drop them. */
const ACK_EVERY_EVENTS = 256;

/** A runner that does not start the CLI in this time counts as failed. */
const CREATE_LIMIT_MS = 10_000;

/** One start of the client. A stop or an exit ends it, and nothing of it acts after that. */
interface Life {
  readonly session: string;
  connection: RunnerConnection | null;
  /** Resolves when the client has its place: the runner or the host. */
  ready: Promise<void>;
  /** True when `ready` resolved. A command then goes out at once, in the order of the calls. */
  placed: boolean;
  /** The CLI runs, as the runner last said; true from `start`, as for a client in the host. */
  running: boolean;
  ended: boolean;
  unacknowledged: number;
  removeProcess: (() => void) | null;
  /** The pid of the CLI, to end it when the runner is lost. */
  pid: number | null;
  /** Set for a session of an earlier app. */
  adoption: RunnerAdoption | null;
  /** The newest event that this client gave to the app, or that the app had saved. */
  seq: number;
  /** Set from `prepareRestart`: the app restarts. */
  keep: KeepRunnerAnswer | null;
  /** True from `cut`: the next app gets each later event and callback. */
  cut: boolean;
  /** Requests and calls that wait for their result. */
  commands: number;
}

export class BrokerAgentClient extends EventEmitter<ClientEvents> {
  readonly provider = "codex";
  readonly contextCompaction = "events";
  readonly turnContext = true;
  readonly modelAddressVariable?: string;
  readonly #callbacks = new Map<RequestId, { controller: AbortController | null; tool: boolean }>();
  #life: Life | null = null;
  #host: AgentClient | null = null;

  readonly #runner: RunnerSource;
  readonly #spawn: CodexRunnerSpawn;
  readonly #inHost: () => AgentClient;

  constructor(runner: RunnerSource, spawn: CodexRunnerSpawn, inHost: () => AgentClient) {
    super();
    this.#runner = runner;
    this.#spawn = spawn;
    this.#inHost = inHost;
    if (spawn.modelAddressVariable) this.modelAddressVariable = spawn.modelAddressVariable;
  }

  get running(): boolean {
    if (this.#host) return this.#host.running;
    return this.#life !== null && !this.#life.ended && this.#life.running;
  }

  start(): void {
    if (this.#host) {
      this.#host.start();
      return;
    }
    if (this.#life && !this.#life.ended) return;
    // Only the client of the app's own sign-in ran the turns that an earlier app left.
    const adoption = this.#spawn.shared ? this.#runner.takeAdoption() : null;
    const life: Life = {
      session: adoption?.session ?? randomUUID(),
      adoption,
      seq: adoption?.seq ?? 0,
      keep: null,
      cut: false,
      commands: 0,
      connection: null,
      ready: Promise.resolve(),
      placed: false,
      running: true,
      ended: false,
      unacknowledged: 0,
      removeProcess: null,
      pid: null,
    };
    this.#life = life;
    // Before the first event of the session, which arrives after a later turn of the event loop.
    adoption?.attached(this);
    life.ready = this.#open(life).then(() => {
      life.placed = true;
    });
  }

  async #open(life: Life): Promise<void> {
    try {
      const connection = await this.#runner.connection();
      if (life.ended) return;
      life.connection = connection;
      connection.attach(life.session, {
        receive: (message) => this.#receive(life, message),
        lost: (error) => this.#lost(life, error),
      });
      if (life.adoption) {
        this.#takeOver(life, connection, life.adoption);
        return;
      }
      await connection.command(
        { type: "client/create", session: life.session, spec: { provider: "codex" } },
        CREATE_LIMIT_MS,
      );
    } catch (cause) {
      // The runner and each CLI that it started end before the host starts one.
      await this.#runner.fail(cause);
      if (!life.ended) this.#useHost();
    }
  }

  /** Asks for the events that the earlier app did not save, and for the open callbacks. */
  #takeOver(life: Life, connection: RunnerConnection, adoption: RunnerAdoption): void {
    connection.send({ type: "ack", session: life.session, seq: adoption.seq });
    connection.send({ type: "replay", session: life.session });
    for (const { threadId, turnId } of adoption.unknownTurns) {
      const params = { threadId, turnId };
      connection.command({ type: "request", session: life.session, method: "turn/interrupt", params }).catch(() => {});
    }
  }

  /** The epoch of the runner while this client lives in it, or null. */
  get runnerEpoch(): string | null {
    const life = this.#life;
    if (this.#host || !life || life.ended || !life.running) return null;
    return life.connection?.hello?.epoch ?? null;
  }

  get pendingCommands(): number {
    return this.#life?.commands ?? 0;
  }

  /** The tool calls that have no answer yet. */
  openToolCalls(): RequestId[] {
    return [...this.#callbacks].filter(([, callback]) => callback.tool).map(([id]) => id);
  }

  /** The app restarts: the runner keeps the session and holds each new callback. */
  prepareRestart(keep: KeepRunnerAnswer): void {
    const life = this.#life;
    if (!life) return;
    life.keep = keep;
    life.connection?.send({ type: "prepare-restart" });
  }

  /** From now on the next app gets each event. Gives how far this app read them. */
  cut(): { session: string; seq: number } | null {
    const life = this.#life;
    if (!life) return null;
    life.cut = true;
    return { session: life.session, seq: life.seq };
  }

  /** Leaves the session and its CLI in the runner. A later `stop` does not reach them. */
  release(): void {
    const life = this.#life;
    if (!life) return;
    this.#life = null;
    life.ended = true;
    // Not aborted: the provider still waits for these calls.
    this.#callbacks.clear();
    life.removeProcess?.();
    life.connection?.detach(life.session);
    life.connection?.reject(life.session, new ProviderStoppedError("Codex", "Codex App Server moved."));
  }

  /** The app saved what this event changed, so the runner can drop the turns before it. */
  handled(notification: AppServerNotification): void {
    const life = this.#life;
    const seq = notification.runnerSeq;
    if (!life || life.ended || life.cut || seq === undefined) return;
    life.unacknowledged += 1;
    if (notification.method !== "turn/completed" && life.unacknowledged < ACK_EVERY_EVENTS) return;
    life.unacknowledged = 0;
    life.connection?.send({ type: "ack", session: life.session, seq });
  }

  #useHost(): void {
    const host = this.#inHost();
    this.#host = host;
    host.on("notification", (notification) => this.emit("notification", notification));
    host.on("request", (request) => this.emit("request", request));
    host.on("diagnostic", (message) => this.emit("diagnostic", message));
    host.once("exit", (error) => this.emit("exit", error));
    host.start();
  }

  readonly stop = Effect.fn("BrokerAgent.stop")(function* (this: BrokerAgentClient) {
    const life = this.#life;
    this.#life = null;
    // Its turns are still the app's, which the adoption opened.
    if (life?.adoption && !life.ended) life.adoption.stopped(this);
    if (life && !this.#host) {
      this.#end(life);
      life.connection?.reject(life.session, new Error("Codex App Server stopped."));
      yield* Effect.promise(async () => {
        // A start that is still on its way ends first, so no CLI comes after the stop.
        await life.ready;
        if (!life.connection) return;
        await life.connection.command({ type: "client/stop", session: life.session }).catch(() => undefined);
        life.connection.detach(life.session);
      });
    }
    if (this.#host) yield* this.#host.stop();
  }, Effect.uninterruptible);

  /** Waits until the client has its place. */
  #placed(life: Life | null): Effect.Effect<void> {
    return !life || life.placed ? Effect.void : Effect.promise(() => life.ready);
  }

  readonly request = Effect.fn("BrokerAgent.request")(function* <T>(
    this: BrokerAgentClient,
    method: string,
    params: unknown,
    decoder: ResponseDecoder<T>,
    timeoutMs = this.#spawn.requestTimeoutMs,
  ) {
    const life = this.#life;
    yield* this.#placed(life);
    if (this.#host) return yield* this.#host.request(method, params, decoder, timeoutMs);
    // The CLI of an adopted session answered `initialize` to the earlier app, and refuses a second one.
    if (method === "initialize" && life?.adoption) {
      return yield* Effect.try({ try: () => decoder({}), catch: providerFailure });
    }
    const value = yield* this.#command(life, { type: "request", method, params, timeoutMs }).pipe(
      Effect.timeoutOrElse({
        duration: timeoutMs + HUNG_RUNNER_MARGIN_MS,
        orElse: () =>
          Effect.promise(() => this.#runner.fail(new Error("The runner stopped answering."))).pipe(
            Effect.andThen(
              Effect.fail(new ProviderClientOperationError({ cause: new RequestTimeoutError("Codex", method) })),
            ),
          ),
      }),
    );
    return yield* Effect.try({ try: () => decoder(value), catch: providerFailure });
  });

  notify(method: string, params: unknown = {}): void {
    if (this.#host) {
      this.#host.notify(method, params);
      return;
    }
    const life = this.#life;
    if (!life || life.ended) throw new ProviderStoppedError("Codex", "Codex App Server is not running.");
    if (method === "initialized" && life.adoption) return;
    const send = () => {
      if (this.#host) this.#host.notify(method, params);
      // The exit of the client reports a lost runner.
      else life.connection?.command({ type: "notify", session: life.session, method, params }).catch(() => undefined);
    };
    if (life.placed) send();
    else void life.ready.then(send);
  }

  respond(id: RequestId, result: unknown): void {
    if (this.#host) {
      this.#host.respond(id, result);
      return;
    }
    this.#answer(id, { type: "respond", callback: id, result });
  }

  respondError(id: RequestId, error: RpcError): void {
    if (this.#host) {
      this.#host.respondError(id, error);
      return;
    }
    this.#answer(id, { type: "respondError", callback: id, error });
  }

  readonly readHistory = (request: ProviderHistoryRequest, consume: ProviderHistoryConsumer) =>
    readCodexHistory(this, request, consume);

  readonly nativeHomeRuleDirectories = (cwd: string) =>
    this.#member("nativeHomeRuleDirectories", [cwd], (host) => host.nativeHomeRuleDirectories?.(cwd)).pipe(
      Effect.map((value) => (Array.isArray(value) ? value.filter(isString) : [])),
      Effect.orElseSucceed((): string[] => []),
    );

  readonly releaseThread = (threadId: string, resumes = false, waitForUnload = false) =>
    this.#member("releaseThread", [threadId, resumes, waitForUnload], (host) =>
      host.releaseThread?.(threadId, resumes, waitForUnload),
    ).pipe(Effect.asVoid);

  readonly holdsBackgroundWork = (threadId: string) =>
    this.#member("holdsBackgroundWork", [threadId], (host) => host.holdsBackgroundWork?.(threadId), true).pipe(
      Effect.map((value) => value === true),
    );

  readonly replaceForNextTurn = (threadIds: readonly string[]) =>
    this.#member("replaceForNextTurn", [threadIds], (host) => host.replaceForNextTurn?.(threadIds)).pipe(
      Effect.map((value) => value === true),
      Effect.orElseSucceed(() => false),
    );

  readonly archiveThread = (threadId: string) =>
    this.#member("archiveThread", [threadId], (host) => host.archiveThread?.(threadId)).pipe(Effect.asVoid);

  readonly nameThread = (threadId: string, name: string) =>
    this.#member("nameThread", [threadId, name], (host) => host.nameThread?.(threadId, name)).pipe(Effect.asVoid);

  /** A client that does not run has nothing to release or name; with `required` it fails as a request does. */
  #member(
    member: RunnerMember,
    args: unknown[],
    host: (client: AgentClient) => Effect.Effect<unknown, ProviderClientOperationError> | undefined,
    required = false,
  ): Effect.Effect<unknown, ProviderClientOperationError> {
    const life = this.#life;
    return this.#placed(life).pipe(
      Effect.andThen(
        Effect.suspend(() => {
          if (this.#host) return host(this.#host) ?? Effect.succeed(undefined);
          if (!required && (!life || life.ended)) return Effect.succeed(undefined);
          return this.#command(life, { type: "call", member, args });
        }),
      ),
    );
  }

  #command(
    life: Life | null,
    input:
      | { type: "request"; method: string; params: unknown; timeoutMs: number }
      | { type: "call"; member: RunnerMember; args: unknown[] },
  ): Effect.Effect<unknown, ProviderClientOperationError> {
    return Effect.callback<unknown, ProviderClientOperationError>((resume) => {
      if (!life || life.ended || life.cut || !life.connection) {
        const stopped = new ProviderStoppedError("Codex", "Codex App Server is not running.");
        resume(Effect.fail(providerFailure(stopped)));
        return;
      }
      const command: RunnerCommandInput = { ...input, session: life.session };
      life.commands += 1;
      life.connection.submit(
        command,
        (value) => {
          life.commands -= 1;
          resume(Effect.succeed(value));
        },
        (error) => {
          life.commands -= 1;
          resume(Effect.fail(providerFailure(error)));
        },
      );
    });
  }

  #answer(
    id: RequestId,
    message:
      | { type: "respond"; callback: RequestId; result: unknown }
      | { type: "respondError"; callback: RequestId; error: RpcError },
  ): void {
    const life = this.#life;
    const callback = this.#callbacks.get(id);
    if (!this.#callbacks.delete(id) || !life?.connection) return;
    // An answer that the socket loses in a restart is then given again.
    if (callback?.tool && message.type === "respond") life.keep?.(`${life.session}:${id}`, message.result);
    void life.connection.command({ ...message, session: life.session }).catch(() => undefined);
  }

  #receive(life: Life, message: DynamicRecord): void {
    if (message.type === "context/resolve") {
      this.#resolveContext(life);
      return;
    }
    if (message.type === "process" && isNumber(message.pid)) {
      life.removeProcess?.();
      life.pid = message.pid;
      life.removeProcess = registerRunnerProviderProcess(message.pid, "codex");
      return;
    }
    if (life.ended || life.cut) return;
    if (message.type === "state") life.running = message.running === true;
    else if (message.type === "event") this.#event(life, message);
    else if (message.type === "callback") this.#request(life, message);
    else if (message.type === "callback/abort") {
      const id = message.callback;
      if (isString(id) || isNumber(id)) this.#callbacks.get(id)?.controller?.abort();
    } else if (message.type === "diagnostic" && isString(message.message)) {
      this.emit("diagnostic", message.message);
    } else if (message.type === "exit" || (message.type === "not-replayable" && life.adoption && message.threadId)) {
      // A turn that passed the size limit cannot be adopted: it ends as with a CLI that exited.
      const error = message.type === "exit" ? decodeRunnerError(message.error) : lostRunnerError();
      this.#end(life);
      // As a CLI that ends: each request that waits fails with the exit.
      life.connection?.reject(life.session, error);
      // The next start is a new session, so the runner can free the events of this one.
      life.connection?.command({ type: "client/stop", session: life.session }).catch(() => undefined);
      life.connection?.detach(life.session);
      this.emit("exit", error);
    }
  }

  #resolveContext(life: Life): void {
    const { executable, requestTimeoutMs, environment, configOverrides, modelAddressVariable } = this.#spawn;
    life.connection?.send({
      type: "context",
      session: life.session,
      context: {
        executable,
        requestTimeoutMs,
        environment: environment(),
        configOverrides,
        ...(modelAddressVariable ? { modelAddressVariable } : {}),
      },
    });
  }

  #event(life: Life, message: DynamicRecord): void {
    const { body, seq } = message;
    if (!isDynamicRecord(body) || !isString(body.method) || !isNumber(seq)) return;
    // The earlier app saved it.
    if (seq <= life.seq) return;
    life.seq = seq;
    this.emit("notification", { method: body.method, params: body.params, runnerSeq: seq });
  }

  #request(life: Life, message: DynamicRecord): void {
    const { callback, method, params, detachAfterMs, answerBeforeMs } = message;
    if ((!isString(callback) && !isNumber(callback)) || !isString(method)) return;
    const controller = message.cancellable === true ? new AbortController() : null;
    if (message.aborted === true) controller?.abort();
    this.#callbacks.set(callback, { controller, tool: method === "item/tool/call" });
    this.emit("request", {
      ...(controller ? { signal: controller.signal } : {}),
      ...(isNumber(detachAfterMs) ? { detachAfterMs } : {}),
      ...(isNumber(answerBeforeMs) ? { answerBeforeMs } : {}),
      ...(message.subagent === true ? { subagent: true as const } : {}),
      ...(message.redelivered === true ? { redelivered: `${life.session}:${callback}` } : {}),
      method,
      id: callback,
      params: isRecord(params) ? params : (params ?? undefined),
    });
  }

  /** Aborts the open tool calls and forgets the CLI of this start. */
  #end(life: Life): void {
    life.ended = true;
    for (const { controller } of this.#callbacks.values()) controller?.abort();
    this.#callbacks.clear();
    life.removeProcess?.();
    life.removeProcess = null;
  }

  #lost(life: Life, error: Error = lostRunnerError()): void {
    if (life.ended) return;
    const { pid } = life;
    // The CLI gets the end of its input. Its group is killed too, so that it cannot run beside the next one.
    if (pid !== null && process.platform !== "win32") {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        // It already ended.
      }
    }
    this.#end(life);
    this.emit("exit", error);
  }
}
