/**
 * The host side of one provider client that lives in `pokebots-runner`. It has the members of
 * `AgentClient` that the client of its provider has, and a failure of the socket is the same `exit`
 * as a CLI that ended. When the runner cannot start, it runs the client in the host instead.
 */
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type { RunnerMember } from "@pokebots/contracts/runner-protocol";
import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "@pokebots/contracts/runtime-values";
import { Effect } from "effect";
import {
  type AgentClient,
  type ProviderBackgroundWork,
  ProviderStoppedError,
  RequestTimeoutError,
} from "../agent-client";
import { OPENCODE_ACP_FLAVOR } from "../acp-flavor-opencode";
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
import { ACP_READ_SESSION_SETTINGS, ACP_SET_SESSION_SETTING, decodeSessionSettings } from "./acp-setup";
import type { RunnerAdoption } from "./provider-runner";
import {
  lostRunnerError,
  type RunnerCommandInput,
  type RunnerConnection,
  type RunnerProvider,
} from "./runner-connection";
import { decodeRunnerError } from "./runner-errors";

/** What a client in the runner is made with. */
export interface RunnerSpawn {
  readonly provider: RunnerProvider;
  readonly requestTimeoutMs: number;
  /** The answer to `context/resolve`. It can hold secrets: it goes to the runner and nowhere else. */
  readonly context: () => DynamicRecord;
  readonly modelAddressVariable?: string | undefined;
  /** The client of the app's own sign-in, which can take over a session of an earlier app. */
  readonly shared?: boolean;
  /** A request of the app that the app answers without the runner. Null for each other one. */
  readonly local?: (method: string, params: unknown) => Effect.Effect<unknown, unknown> | null;
  /** A request that this client answers itself, so the app does not see it. Null for each other one. */
  readonly answer?: (method: string, params: unknown) => Effect.Effect<unknown, unknown> | null;
}

/** What differs between the providers on this side of the socket. */
const PROVIDERS = {
  opencode: {
    name: "OpenCode",
    server: "OpenCode",
    contextCompaction: OPENCODE_ACP_FLAVOR.contextCompaction ?? "unsupported",
    refreshesContext: true,
    // A session that opens can take minutes, and the client in the runner has its own limits.
    minimumWaitMs: 10 * 60_000,
  },
  codex: {
    name: "Codex",
    server: "Codex App Server",
    contextCompaction: "events",
    refreshesContext: false,
    minimumWaitMs: 0,
  },
  /** Claude reads its settings at each query, so each request brings them again. */
  claude: {
    name: "Claude",
    server: "Claude Agent SDK",
    contextCompaction: "native",
    refreshesContext: true,
    minimumWaitMs: 0,
  },
} as const;

export interface RunnerSource {
  /** The connection of the running runner; it starts one when there is none. */
  connection(): Promise<RunnerConnection>;
  /** The runner of an earlier app that holds an adopted session. */
  connectionFor(epoch: string): Promise<RunnerConnection>;
  /** True when the runner is of the build of this app, so it knows each provider of this app. */
  own(connection: RunnerConnection): boolean;
  /** True when new work does not go to this runner, so its sessions can leave it. */
  stale(connection: RunnerConnection): boolean;
  /** The runner cannot be used: stops it and its CLIs, and waits for their end. */
  fail(cause: unknown): Promise<void>;
  /** The session of the provider that this client takes over from an earlier app, one time. */
  takeAdoption(provider: RunnerProvider): RunnerAdoption | null;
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
  /** The pids of the CLIs, to end them when the runner is lost. */
  readonly processes: Map<number, () => void>;
  /** As the runner last said. Null for a provider with no background work. */
  background: BackgroundState | null;
  /** Set for a session of an earlier app. */
  adoption: RunnerAdoption | null;
  /** The newest event that this client gave to the app, or that the app had saved. */
  seq: number;
  /** The chats with a turn that has not completed. */
  readonly open: Set<string>;
  /** True until the replay of an adopted session ended: its turns are not all known. */
  replaying: boolean;
  /** Set from `prepareRestart`: the app restarts. */
  keep: KeepRunnerAnswer | null;
  /** True from `cut`: the next app gets each later event and callback. */
  cut: boolean;
  /** Requests and calls that wait for their result. */
  commands: number;
}

interface BackgroundState {
  readonly work: ReadonlyMap<string, ProviderBackgroundWork[]>;
  readonly holding: readonly string[];
  readonly releasable: boolean;
}

function isBackgroundWork(value: unknown): value is ProviderBackgroundWork {
  if (!isDynamicRecord(value)) return false;
  const { kind, taskId, toolUseId, title } = value;
  return (
    (kind === "subagent" || kind === "command") &&
    isString(taskId) &&
    (toolUseId === null || isString(toolUseId)) &&
    isString(title)
  );
}

function readBackground(value: unknown): BackgroundState | null {
  if (!isDynamicRecord(value) || !isDynamicRecord(value.work) || !Array.isArray(value.holding)) return null;
  const work = new Map<string, ProviderBackgroundWork[]>();
  for (const [threadId, entries] of Object.entries(value.work)) {
    if (Array.isArray(entries)) work.set(threadId, entries.filter(isBackgroundWork));
  }
  return { work, holding: value.holding.filter(isString), releasable: value.releasable === true };
}

export class BrokerAgentClient extends EventEmitter<ClientEvents> {
  readonly provider: RunnerProvider;
  readonly contextCompaction: NonNullable<AgentClient["contextCompaction"]>;
  readonly turnContext = true;
  readonly modelAddressVariable?: string;
  // Only the members that the client of the provider has: the app asks which are there.
  readonly userInputNote?: boolean;
  readonly provisionalAnswers?: boolean;
  readonly readSessionSettings?: NonNullable<AgentClient["readSessionSettings"]>;
  readonly setSessionSetting?: NonNullable<AgentClient["setSessionSetting"]>;
  readonly replaceForNextTurn?: NonNullable<AgentClient["replaceForNextTurn"]>;
  readonly archiveThread?: NonNullable<AgentClient["archiveThread"]>;
  readonly nameThread?: NonNullable<AgentClient["nameThread"]>;
  readonly canReleaseProcess?: NonNullable<AgentClient["canReleaseProcess"]>;
  readonly runningBackgroundWork?: NonNullable<AgentClient["runningBackgroundWork"]>;
  readonly wakesAfterBackgroundWork?: NonNullable<AgentClient["wakesAfterBackgroundWork"]>;
  readonly releaseIdleThreads?: NonNullable<AgentClient["releaseIdleThreads"]>;
  readonly releaseQuietBackgroundThreads?: NonNullable<AgentClient["releaseQuietBackgroundThreads"]>;
  readonly #callbacks = new Map<
    RequestId,
    { controller: AbortController | null; tool: boolean; threadId: string | null }
  >();
  #life: Life | null = null;
  #host: AgentClient | null = null;
  /** Reads the files of a session in this process, which does not start a CLI. */
  #reader: AgentClient | null = null;

  readonly #runner: RunnerSource;
  readonly #spawn: RunnerSpawn;
  readonly #inHost: () => AgentClient;

  constructor(runner: RunnerSource, spawn: RunnerSpawn, inHost: () => AgentClient) {
    super();
    this.#runner = runner;
    this.#spawn = spawn;
    this.#inHost = inHost;
    this.provider = spawn.provider;
    this.contextCompaction = PROVIDERS[spawn.provider].contextCompaction;
    if (spawn.modelAddressVariable) this.modelAddressVariable = spawn.modelAddressVariable;
    if (spawn.provider === "codex") {
      this.replaceForNextTurn = (threadIds) =>
        this.#member("replaceForNextTurn", [threadIds], (host) => host.replaceForNextTurn?.(threadIds)).pipe(
          Effect.map((value) => value === true),
          Effect.orElseSucceed(() => false),
        );
      this.archiveThread = (threadId) =>
        this.#member("archiveThread", [threadId], (host) => host.archiveThread?.(threadId)).pipe(Effect.asVoid);
      this.nameThread = (threadId, name) =>
        this.#member("nameThread", [threadId, name], (host) => host.nameThread?.(threadId, name)).pipe(Effect.asVoid);
      return;
    }
    if (spawn.provider === "claude") {
      this.userInputNote = true;
      this.runningBackgroundWork = (threadId) =>
        this.#host
          ? (this.#host.runningBackgroundWork?.(threadId) ?? [])
          : (this.#life?.background?.work.get(threadId) ?? []);
      this.wakesAfterBackgroundWork = (threadId) =>
        this.#member(
          "wakesAfterBackgroundWork",
          [threadId],
          (host) => host.wakesAfterBackgroundWork?.(threadId),
          true,
        ).pipe(Effect.map((value) => value === true));
    } else {
      this.provisionalAnswers =
        OPENCODE_ACP_FLAVOR.streamAnswerBeforePromptReturns === true &&
        !OPENCODE_ACP_FLAVOR.promptOpenForBackgroundTasks;
      this.readSessionSettings = (threadId) =>
        this.request(ACP_READ_SESSION_SETTINGS, { threadId }, decodeSessionSettings);
      this.setSessionSetting = (threadId, configId, value) =>
        this.request(ACP_SET_SESSION_SETTING, { threadId, configId, value }, decodeSessionSettings);
    }
    this.canReleaseProcess = () =>
      this.#host ? (this.#host.canReleaseProcess?.() ?? true) : (this.#life?.background?.releasable ?? true);
    this.releaseIdleThreads = () =>
      this.#member("releaseIdleThreads", [], (host) => host.releaseIdleThreads?.()).pipe(Effect.asVoid);
    this.releaseQuietBackgroundThreads = () =>
      this.#member("releaseQuietBackgroundThreads", [], (host) => host.releaseQuietBackgroundThreads?.()).pipe(
        Effect.asVoid,
      );
  }

  /** The threads that have work after their turn, which an app restart must keep. */
  backgroundThreads(): string[] {
    const background = this.#life?.background;
    return background ? [...new Set([...background.holding, ...background.work.keys()])] : [];
  }

  /** True when each chat has a process of its own, so two runners can hold chats of one provider. */
  get perChat(): boolean {
    return this.provider === "claude";
  }

  /** True while the client lives in a runner that new work does not go to. */
  get stale(): boolean {
    const life = this.#life;
    if (this.#host || !life || life.ended || !life.connection) return false;
    return this.#runner.stale(life.connection);
  }

  /** The chats that this client still works for: a turn, background work or an open callback. */
  busyThreads(): string[] {
    const open = [...(this.#life?.open ?? [])];
    const asking = [...this.#callbacks.values()].flatMap(({ threadId }) => threadId ?? []);
    return [...new Set([...open, ...asking, ...this.backgroundThreads()])];
  }

  /** True when no chat needs this client. */
  quiet(): boolean {
    const life = this.#life;
    if (!life) return true;
    return !life.replaying && life.commands === 0 && this.#callbacks.size === 0 && this.busyThreads().length === 0;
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
    const adoption = this.#spawn.shared ? this.#runner.takeAdoption(this.provider) : null;
    const life: Life = {
      session: adoption?.session ?? randomUUID(),
      adoption,
      seq: adoption?.seq ?? 0,
      keep: null,
      cut: false,
      commands: 0,
      open: new Set(adoption?.openThreads),
      replaying: adoption !== null,
      connection: null,
      ready: Promise.resolve(),
      placed: false,
      running: true,
      ended: false,
      unacknowledged: 0,
      processes: new Map(),
      background: readBackground(adoption?.background),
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
      const connection = await (life.adoption
        ? this.#runner.connectionFor(life.adoption.epoch)
        : this.#runner.connection());
      if (life.ended) return;
      life.connection = connection;
      // A runner of an earlier build may not know this provider, and runs its turns all the same.
      if (this.provider === "opencode" && !life.adoption && !this.#runner.own(connection)) {
        this.#useHost();
        return;
      }
      connection.attach(life.session, {
        provider: this.provider,
        receive: (message) => this.#receive(life, message),
        lost: (error) => this.#lost(life, error),
      });
      if (life.adoption) {
        this.#takeOver(life, connection, life.adoption);
        return;
      }
      await connection.command(
        { type: "client/create", session: life.session, spec: { provider: this.provider } },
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
    this.#forgetProcesses(life);
    life.connection?.detach(life.session);
    life.connection?.reject(life.session, this.#stopped("moved"));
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
      life.connection?.reject(life.session, new Error(`${PROVIDERS[this.provider].server} stopped.`));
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
    const local = this.#spawn.local?.(method, params);
    if (local) {
      const answer = yield* local.pipe(Effect.mapError(providerFailure));
      return yield* Effect.try({ try: () => decoder(answer), catch: providerFailure });
    }
    if (PROVIDERS[this.provider].refreshesContext) this.#sendContext(life);
    // The CLI of an adopted session answered `initialize` to the earlier app, and refuses a second one.
    if (method === "initialize" && life?.adoption) {
      return yield* Effect.try({ try: () => decoder({}), catch: providerFailure });
    }
    const value = yield* this.#command(life, { type: "request", method, params, timeoutMs }).pipe(
      Effect.timeoutOrElse({
        duration: Math.max(timeoutMs, PROVIDERS[this.provider].minimumWaitMs) + HUNG_RUNNER_MARGIN_MS,
        orElse: () =>
          Effect.promise(() => this.#runner.fail(new Error("The runner stopped answering."))).pipe(
            Effect.andThen(
              Effect.fail(
                new ProviderClientOperationError({
                  cause: new RequestTimeoutError(PROVIDERS[this.provider].name, method),
                }),
              ),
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
    if (!life || life.ended) throw this.#stopped("is not running");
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

  readonly readHistory = (request: ProviderHistoryRequest, consume: ProviderHistoryConsumer) => {
    if (this.provider === "codex") return readCodexHistory(this, request, consume);
    this.#reader ??= this.#inHost();
    // Called on the reader: the ACP reader uses its own options.
    return (
      this.#reader.readHistory?.(request, consume) ??
      Effect.fail(providerFailure(new Error("This provider has no history reader.")))
    );
  };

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
        resume(Effect.fail(providerFailure(this.#stopped("is not running"))));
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

  #stopped(what: "moved" | "is not running"): ProviderStoppedError {
    const { name, server } = PROVIDERS[this.provider];
    return new ProviderStoppedError(name, `${server} ${what}.`);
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
      this.#sendContext(life);
      return;
    }
    if (message.type === "process" && isNumber(message.pid)) {
      const { pid } = message;
      life.processes.get(pid)?.();
      life.processes.delete(pid);
      if (message.ended !== true) life.processes.set(pid, registerRunnerProviderProcess(pid, this.provider));
      return;
    }
    if (life.ended || life.cut) return;
    if (message.type === "state") {
      life.running = message.running === true;
      if (message.background !== undefined) life.background = readBackground(message.background);
    } else if (message.type === "event") this.#event(life, message);
    else if (message.type === "callback") this.#request(life, message);
    else if (message.type === "callback/abort") {
      const id = message.callback;
      if (isString(id) || isNumber(id)) this.#callbacks.get(id)?.controller?.abort();
    } else if (message.type === "replayed") life.replaying = false;
    else if (message.type === "diagnostic" && isString(message.message)) {
      this.emit("diagnostic", message.message);
    } else if (message.type === "exit" || (message.type === "not-replayable" && life.adoption && message.threadId)) {
      // A turn that passed the size limit cannot be adopted: it ends as with a CLI that exited.
      const error = message.type === "exit" ? decodeRunnerError(message.error) : lostRunnerError(this.provider);
      this.#end(life);
      // As a CLI that ends: each request that waits fails with the exit.
      life.connection?.reject(life.session, error);
      // The next start is a new session, so the runner can free the events of this one.
      life.connection?.command({ type: "client/stop", session: life.session }).catch(() => undefined);
      life.connection?.detach(life.session);
      this.emit("exit", error);
    }
  }

  #sendContext(life: Life | null): void {
    if (!life || life.ended || life.cut) return;
    life.connection?.send({ type: "context", session: life.session, context: this.#spawn.context() });
  }

  #event(life: Life, message: DynamicRecord): void {
    const { body, seq } = message;
    if (!isDynamicRecord(body) || !isString(body.method) || !isNumber(seq)) return;
    const threadId = isDynamicRecord(body.params) ? body.params.threadId : undefined;
    // Also for an event that the earlier app saved: it can be the start of a turn that still runs.
    if (isString(threadId) && body.method === "turn/started") life.open.add(threadId);
    else if (isString(threadId) && body.method === "turn/completed") life.open.delete(threadId);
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
    const threadId = isDynamicRecord(params) && isString(params.threadId) ? params.threadId : null;
    this.#callbacks.set(callback, { controller, tool: method === "item/tool/call", threadId });
    const answer = this.#spawn.answer?.(method, params);
    if (answer) {
      Effect.runFork(
        answer.pipe(
          Effect.matchCause({
            onSuccess: (result) => this.respond(callback, result),
            // The cause can name a server of the user, so it stays in the app.
            onFailure: () => this.respondError(callback, { code: -32603, message: "The app could not answer." }),
          }),
        ),
      );
      return;
    }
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
    this.#forgetProcesses(life);
  }

  #forgetProcesses(life: Life): void {
    for (const remove of life.processes.values()) remove();
    life.processes.clear();
  }

  #lost(life: Life, error: Error = lostRunnerError(this.provider)): void {
    if (life.ended) return;
    // Each CLI gets the end of its input. Its group is killed too, so that it cannot run beside the next one.
    for (const pid of process.platform === "win32" ? [] : life.processes.keys()) {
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
