import { EventEmitter } from "node:events";
import { lstat, readFile } from "node:fs/promises";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import type { SessionRunnerFailure, SessionRunnerOpened } from "@pokebots/contracts/team-protocol/session-runner-v1";
import { Effect } from "effect";
import {
  type AgentClient,
  type AgentProvider,
  type DiagnosticOrigin,
  MissingClaudeSessionError,
  ProviderSessionBusyError,
  ProviderStoppedError,
  ProviderTurnActiveError,
  RequestTimeoutError,
} from "../agent-client";
import type { AppServerNotification, AppServerRequest, RequestId, ResponseDecoder, RpcError } from "../protocol";
import { ProviderClientOperationError, providerFailure } from "../provider-client-effects";
import { inlineTurnAttachments, MAX_RUNNER_ATTACHMENT_BYTES, RunnerAttachmentError } from "./runner-attachments";
import { isRunnerRequestMethod, withoutHomeValues } from "./runner-requests";
import { RUNNER_FULL_MESSAGE } from "./session-runner-port";

// The home end of one session that runs on a runner (`session-runner-v1`): an `AgentClient` whose
// requests go to the member's desktop app and whose notifications and provider requests come back from
// it. The rest of the agent service treats it as the provider process of that one session: it binds it
// to the conversation routers, starts and resumes provider threads on it, and answers its approvals and
// tool calls on the home. Nothing here starts a process on the home.

/** What the host lends one session: a call that waits for the runner's answer, and a message that does not. */
export interface RemoteSessionTransport {
  /** Resolves with the parsed result, or fails with the runner's failure. */
  call(operation: "request" | "release" | "work-steps", payload: unknown, timeoutMs: number): Promise<unknown>;
  post(operation: "notify" | "respond" | "respond-error" | "close", payload: unknown): void;
}

/** A failure that the runner reported, or that the host made when the runner could not be reached. */
export class SessionRunnerCallFailed extends Error {
  constructor(readonly failure: SessionRunnerFailure) {
    super(failure.message);
    this.name = "SessionRunnerCallFailed";
  }
}

/** The runner runs as many turns as its owner allows. Nothing ran, so the turn waits. */
export class RunnerFullError extends Error {}

/** The runner restarts into an update and comes back, so the turns of this session wait for it. */
export class RunnerAwayError extends ProviderStoppedError {}

/** The error that a local client would have failed with, so the drain and the lifecycle treat it alike. */
function localError(providerName: string, method: string, error: unknown, threadId: string | null): Error {
  if (!(error instanceof SessionRunnerCallFailed)) return error instanceof Error ? error : new Error(String(error));
  const { kind, message } = error.failure;
  if (kind === "timeout") return new RequestTimeoutError(providerName, method);
  if (kind === "stopped") return new ProviderStoppedError(providerName, message);
  if (kind === "session-busy") return new ProviderSessionBusyError(providerName);
  if (kind === "turn-active") return new ProviderTurnActiveError(providerName);
  if (kind === "missing-session") return new MissingClaudeSessionError(threadId ?? "unknown");
  if (kind === "refused" && message === RUNNER_FULL_MESSAGE) return new RunnerFullError(message);
  return new Error(message);
}

const DEFAULT_TIMEOUT_MS = 120_000;

interface ClientEvents {
  notification: [notification: AppServerNotification];
  request: [request: AppServerRequest];
  diagnostic: [message: string, origin?: DiagnosticOrigin];
  exit: [error: Error];
}

export class RemoteSessionClient extends EventEmitter<ClientEvents> implements AgentClient {
  readonly provider: AgentProvider;
  readonly contextCompaction?: NonNullable<AgentClient["contextCompaction"]>;
  readonly compactsItself: boolean;
  readonly provisionalAnswers: boolean;
  readonly turnContext: boolean;
  readonly userInputNote: boolean;
  /** The runner that runs this session, and its folder there. */
  readonly runnerId: string;
  readonly workFolder: string;
  readonly #transport: RemoteSessionTransport;
  readonly #timeoutMs: number;
  #running = true;

  /**
   * Whether the home may serve one agent's MCP tools to this session: `true` only on a runner
   * the home trusts (`owner-server`), so the runner's Claude or Codex reaches the bot's tools
   * through the home while keys stay on it. The home wires it; absent it answers false, which
   * keeps today's strict behavior.
   */
  readonly canUseHomeMcp: (agentId: string) => boolean;

  /**
   * Whether the home may inline the files that a turn explicitly carries for this runner: `true`
   * only on a runner the home trusts (`owner-server`). Absent it answers false, so no file of the
   * home is read and the runner keeps dropping each named file to a note, as today. The home wires
   * it; this client reads only a path that an item of the current turn names.
   */
  readonly #canSendAttachments: () => boolean;

  constructor(options: {
    provider: AgentProvider;
    runnerId: string;
    opened: SessionRunnerOpened;
    transport: RemoteSessionTransport;
    requestTimeoutMs?: number;
    canUseHomeMcp?: ((agentId: string) => boolean) | undefined;
    canSendAttachments?: (() => boolean) | undefined;
  }) {
    super();
    this.provider = options.provider;
    this.runnerId = options.runnerId;
    this.workFolder = options.opened.workFolder;
    if (options.opened.contextCompaction !== null) this.contextCompaction = options.opened.contextCompaction;
    this.compactsItself = options.opened.compactsItself;
    this.provisionalAnswers = options.opened.provisionalAnswers;
    this.turnContext = options.opened.turnContext;
    this.userInputNote = options.opened.userInputNote;
    this.#transport = options.transport;
    this.#timeoutMs = options.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.canUseHomeMcp = options.canUseHomeMcp ?? (() => false);
    this.#canSendAttachments = options.canSendAttachments ?? (() => false);
  }

  /** The files of this turn inlined for a trusted runner, or the params as they are. */
  async #withAttachments(method: string, params: unknown): Promise<unknown> {
    if (method !== "turn/start" && method !== "turn/steer") return params;
    if (!isDynamicRecord(params)) return params;
    let trusted = false;
    try {
      trusted = this.#canSendAttachments();
    } catch {
      trusted = false;
    }
    if (!trusted) return params;
    const result = await inlineTurnAttachments(params, async (path) => {
      const stat = await lstat(path).catch(() => null);
      if (!stat || stat.isSymbolicLink() || !stat.isFile())
        throw new RunnerAttachmentError(
          "An attachment of this turn cannot run on the computer: it is not a plain file.",
        );
      if (stat.size > MAX_RUNNER_ATTACHMENT_BYTES)
        throw new RunnerAttachmentError("An attachment of this turn cannot run on the computer: it is too large.");
      return readFile(path);
    });
    if (result !== params && !this.#canSendAttachments()) throw new RunnerAttachmentError("Access ended");
    return result;
  }

  get running(): boolean {
    return this.#running;
  }

  /** The runner opened the provider before this client was made. */
  start(): void {}

  stop(): Effect.Effect<void, ProviderClientOperationError> {
    return Effect.sync(() => {
      if (!this.#running) return;
      this.#running = false;
      this.#transport.post("close", {});
    });
  }

  /** The runner's provider ended, the runner went away, or the user pressed Stop there. */
  lost(reason: string, returns = false): void {
    if (!this.#running) return;
    this.#running = false;
    this.emit(
      "exit",
      returns ? new RunnerAwayError(this.provider, reason) : new ProviderStoppedError(this.provider, reason),
    );
  }

  /** A message that the runner's provider sent in this session. */
  receive(kind: "notification" | "request" | "diagnostic", value: unknown): void {
    if (!this.#running) return;
    if (kind === "diagnostic") {
      if (typeof value === "string") this.emit("diagnostic", value, { duringStop: false, stderr: true });
      return;
    }
    if (typeof value !== "object" || value === null || !("method" in value) || typeof value.method !== "string") return;
    const params = "params" in value ? value.params : undefined;
    if (kind === "notification") {
      this.emit("notification", { method: value.method, params } satisfies AppServerNotification);
      return;
    }
    if (!("id" in value) || (typeof value.id !== "string" && typeof value.id !== "number")) return;
    this.emit("request", { method: value.method, id: value.id, params } satisfies AppServerRequest);
  }

  releaseThread(
    externalThreadId: string,
    resumes = false,
    waitForUnload = false,
  ): Effect.Effect<void, ProviderClientOperationError> {
    if (!this.#running) return Effect.void;
    return Effect.tryPromise({
      try: () =>
        this.#transport.call("release", { externalThreadId, resumes, waitForUnload }, this.#timeoutMs).then(() => {}),
      catch: (error) => providerFailure(localError(this.provider, "release", error, externalThreadId)),
    });
  }

  captureWorkSteps(externalThreadId: string): Effect.Effect<string | null, ProviderClientOperationError> {
    return Effect.tryPromise({
      try: async () => {
        const result = await this.#transport.call("work-steps", { externalThreadId }, this.#timeoutMs);
        if (result === null || typeof result === "string") return result;
        throw new Error("Invalid work steps from the runner.");
      },
      catch: (error) => providerFailure(localError(this.provider, "work-steps", error, externalThreadId)),
    });
  }

  request<T>(
    method: string,
    params: unknown,
    decoder: ResponseDecoder<T>,
    timeoutMs?: number,
  ): Effect.Effect<T, ProviderClientOperationError> {
    if (!this.#running)
      return Effect.fail(
        new ProviderClientOperationError({
          cause: new ProviderStoppedError(this.provider, `${this.provider} on the runner stopped.`),
        }),
      );
    // Only session methods go to the computer, without the home's tool servers, bearers or environment.
    if (!isRunnerRequestMethod(method))
      return Effect.fail(
        new ProviderClientOperationError({
          cause: new Error(`${method} does not run on a member's computer.`),
        }),
      );
    const sent = isDynamicRecord(params) ? withoutHomeValues(method, params) : params;
    const wait = timeoutMs ?? this.#timeoutMs;
    const threadId =
      typeof params === "object" && params !== null && "threadId" in params && typeof params.threadId === "string"
        ? params.threadId
        : null;
    return Effect.tryPromise({
      // The runner has its own timeout of `wait`; the host waits a little longer for the answer to come back.
      // A file that this turn cannot carry fails here, before any call reaches the runner.
      try: async () =>
        this.#transport.call(
          "request",
          { method, params: await this.#withAttachments(method, sent), timeoutMs: wait },
          wait + 15_000,
        ),
      catch: (error) => providerFailure(localError(this.provider, method, error, threadId)),
    }).pipe(Effect.flatMap((result) => Effect.try({ try: () => decoder(result), catch: providerFailure })));
  }

  notify(method: string, params?: unknown): void {
    if (this.#running) this.#transport.post("notify", { method, params });
  }

  respond(id: RequestId, result: unknown): void {
    if (this.#running) this.#transport.post("respond", { id, result });
  }

  respondError(id: RequestId, error: RpcError): void {
    if (this.#running) this.#transport.post("respond-error", { id, error });
  }
}
