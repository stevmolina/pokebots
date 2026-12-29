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
import { lostRunnerError, type RunnerCommandInput, type RunnerConnection } from "./runner-connection";
import { decodeRunnerError } from "./runner-errors";

/** What a Codex CLI is started with. The environment is read at each spawn. */
export interface CodexRunnerSpawn {
  readonly executable: string;
  readonly requestTimeoutMs: number;
  readonly environment: () => NodeJS.ProcessEnv;
  readonly configOverrides: readonly string[];
  readonly modelAddressVariable: string | undefined;
}

export interface RunnerSource {
  /** The connection of the running runner; it starts one when there is none. */
  connection(): Promise<RunnerConnection>;
  /** The runner cannot be used: stops it and its CLIs, and waits for their end. */
  fail(cause: unknown): Promise<void>;
}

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
}

export class BrokerAgentClient extends EventEmitter<ClientEvents> {
  readonly provider = "codex";
  readonly contextCompaction = "events";
  readonly turnContext = true;
  readonly modelAddressVariable?: string;
  readonly #callbacks = new Map<RequestId, AbortController | null>();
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
    const life: Life = {
      session: randomUUID(),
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
      if (!life || life.ended || !life.connection) {
        const stopped = new ProviderStoppedError("Codex", "Codex App Server is not running.");
        resume(Effect.fail(providerFailure(stopped)));
        return;
      }
      const command: RunnerCommandInput = { ...input, session: life.session };
      life.connection.submit(
        command,
        (value) => resume(Effect.succeed(value)),
        (error) => resume(Effect.fail(providerFailure(error))),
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
    if (!this.#callbacks.delete(id) || !life?.connection) return;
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
    if (life.ended) return;
    if (message.type === "state") life.running = message.running === true;
    else if (message.type === "event") this.#event(life, message);
    else if (message.type === "callback") this.#request(message);
    else if (message.type === "callback/abort") {
      const id = message.callback;
      if (isString(id) || isNumber(id)) this.#callbacks.get(id)?.abort();
    } else if (message.type === "diagnostic" && isString(message.message)) {
      this.emit("diagnostic", message.message);
    } else if (message.type === "exit") {
      const error = decodeRunnerError(message.error);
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
    if (!isDynamicRecord(body) || !isString(body.method)) return;
    this.emit("notification", { method: body.method, params: body.params });
    life.unacknowledged += 1;
    if (!isNumber(seq) || (body.method !== "turn/completed" && life.unacknowledged < ACK_EVERY_EVENTS)) return;
    life.unacknowledged = 0;
    life.connection?.send({ type: "ack", session: life.session, seq });
  }

  #request(message: DynamicRecord): void {
    const { callback, method, params, detachAfterMs, answerBeforeMs } = message;
    if ((!isString(callback) && !isNumber(callback)) || !isString(method)) return;
    const controller = message.cancellable === true ? new AbortController() : null;
    if (message.aborted === true) controller?.abort();
    this.#callbacks.set(callback, controller);
    this.emit("request", {
      ...(controller ? { signal: controller.signal } : {}),
      ...(isNumber(detachAfterMs) ? { detachAfterMs } : {}),
      ...(isNumber(answerBeforeMs) ? { answerBeforeMs } : {}),
      ...(message.subagent === true ? { subagent: true as const } : {}),
      method,
      id: callback,
      params: isRecord(params) ? params : (params ?? undefined),
    });
  }

  /** Aborts the open tool calls and forgets the CLI of this start. */
  #end(life: Life): void {
    life.ended = true;
    for (const controller of this.#callbacks.values()) controller?.abort();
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
