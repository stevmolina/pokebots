/**
 * The broker of `pokebots-runner`: the socket, the one current host, the leases and `stop`. It owns
 * the provider children, so they continue when the app that started the broker ends. It does not open
 * `openbot.db`.
 *
 * Each valid `hello` gets a higher generation, and only that connection can act. A lease ends the
 * broker and its children: after `prepare-restart`, after a socket that closed with no message, and
 * when no host is there and nothing runs. Timers use the monotonic clock, so a change of the system
 * time does not move a lease.
 */
import { randomUUID } from "node:crypto";
import { createServer, type Socket } from "node:net";
import { RUNNER_FRONT_SESSION } from "@pokebots/contracts/runner-front-protocol";
import {
  decodeRunnerHostMessage,
  RUNNER_COMMAND_ID,
  RUNNER_HELLO_LIMIT_BYTES,
  RUNNER_LINE_LIMIT_BYTES,
  RUNNER_PROTOCOL,
  RUNNER_PROTOCOL_RANGE,
  type RunnerBrokerMessage,
  type RunnerErrorCode,
  type RunnerHostMessage,
  type RunnerMember,
  type RunnerResultError,
} from "@pokebots/contracts/runner-protocol";
import { type DynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { Cause, Effect } from "effect";
import { encodeRunnerError } from "../backend/runner-client/runner-errors";
import { readRunnerLines } from "../backend/runner-client/runner-lines";
import { openRunnerFiles, type RunnerFiles, sameSecret } from "./runner-files";
import { RunnerFrontHost, type RunnerFrontLimits } from "./runner-front";
import { runnerLog } from "./runner-log";
import { type RunnerClient, type RunnerRingLimits, type RunnerRingUsage, RunnerSession } from "./runner-session";

export interface RunnerBrokerOptions {
  readonly dir: string;
  readonly build: string;
  /**
   * Makes the provider client of a `client/create` from the host's answer to `context/resolve`. The
   * broker starts and stops it.
   */
  readonly createClient: (spec: DynamicRecord, context: DynamicRecord) => RunnerClient;
  readonly toolHoldMs: number;
  readonly updateLeaseMs: number;
  readonly disconnectLeaseMs: number;
  readonly idleExitMs: number;
  readonly limits: RunnerRingLimits;
  readonly front: RunnerFrontLimits;
  /** How many command results, and how many bytes of them, a repeat can still get. */
  readonly resultLimit: number;
  readonly resultLimitBytes: number;
}

export interface RunnerBroker {
  /** Resolves when all provider children ended and the broker files are gone. */
  readonly closed: Promise<void>;
  stop(): void;
}

const FLUSH_LIMIT_MS = 2_000;

type Outcome = { ok: true; value: unknown } | { ok: false; error: RunnerResultError };

interface StoredResult {
  /** The result message as sent; null while the command runs. */
  line: string | null;
  bytes: number;
  /** The connections that asked again while it ran. */
  readonly waiting: Connection[];
}

class CommandError extends Error {
  constructor(readonly code: RunnerErrorCode) {
    super(code);
  }
}

interface Connection {
  readonly socket: Socket;
  /** Null before a valid `hello`. */
  generation: number | null;
  supported: boolean;
}

function write(connection: Connection, line: string): void {
  if (!connection.socket.destroyed) connection.socket.write(`${line}\n`);
}

function send(connection: Connection, message: RunnerBrokerMessage): void {
  write(connection, JSON.stringify(message));
}

class Broker implements RunnerBroker {
  readonly closed: Promise<void>;
  readonly #resolveClosed: () => void;
  readonly #epoch = randomUUID();
  readonly #sessions = new Map<string, RunnerSession>();
  readonly #results = new Map<string, StoredResult>();
  /** The highest command number of each source whose result was dropped. */
  readonly #dropped = new Map<string, number>();
  #resultBytes = 0;
  /** The `client/create` commands that wait for the host's environment. */
  readonly #contexts = new Map<string, (context: DynamicRecord | null) => void>();
  readonly #usage: RunnerRingUsage = { bytes: 0 };
  readonly #connections = new Set<Connection>();
  readonly #stopRequests: Connection[] = [];
  readonly #server = createServer((socket) => this.#accept(socket));
  readonly #fronts: RunnerFrontHost;
  #generation = 0;
  #host: Connection | null = null;
  #lease: ReturnType<typeof setTimeout> | null = null;
  #idle: ReturnType<typeof setTimeout> | null = null;
  #running = 0;
  #stopping = false;

  constructor(
    private readonly options: RunnerBrokerOptions,
    private readonly files: RunnerFiles,
  ) {
    this.#fronts = new RunnerFrontHost(options.front, (message) => {
      if (this.#host) send(this.#host, message);
    });
    const closed = Promise.withResolvers<void>();
    this.closed = closed.promise;
    this.#resolveClosed = closed.resolve;
    this.#server.on("error", (error) => {
      runnerLog(`The socket failed: ${error.message}`);
      this.stop();
    });
    this.#server.listen(files.socketPath, () => {
      files.protectSocket();
      // `startedAt` orders the runners of a profile: during a change of build there are two.
      files.publish({ pid: process.pid, build: options.build, protocol: RUNNER_PROTOCOL, startedAt: Date.now() });
      this.#reviewIdle();
    });
  }

  stop(): void {
    if (this.#stopping) return;
    this.#stopping = true;
    if (this.#lease) clearTimeout(this.#lease);
    if (this.#idle) clearTimeout(this.#idle);
    this.#server.close();
    this.#dropContexts();
    void this.#shutDown();
  }

  async #shutDown(): Promise<void> {
    const sessions = [...this.#sessions.values()];
    for (const result of await Promise.allSettled(sessions.map((session) => session.stop()))) {
      if (result.status === "rejected") runnerLog(`A provider did not stop: ${String(result.reason)}`);
    }
    // Before `stopped`, so the app can listen on the ports again.
    await this.#fronts.close();
    this.files.remove();
    for (const connection of this.#stopRequests) send(connection, { type: "stopped" });
    // The process exits next, so each host gets its last lines first. A host that does not read
    // them cannot keep the broker.
    const flushed = [...this.#connections].map(
      (connection) => new Promise<void>((done) => connection.socket.end(() => done())),
    );
    const giveUp = new Promise<void>((done) => setTimeout(done, FLUSH_LIMIT_MS).unref());
    await Promise.race([Promise.all(flushed), giveUp]);
    this.#resolveClosed();
  }

  #accept(socket: Socket): void {
    const connection: Connection = { socket, generation: null, supported: false };
    this.#connections.add(connection);
    socket.on("error", (error) => runnerLog(`A host connection failed: ${error.message}`));
    socket.on("close", () => this.#disconnected(connection));
    readRunnerLines(
      socket,
      () => (connection.generation === null ? RUNNER_HELLO_LIMIT_BYTES : RUNNER_LINE_LIMIT_BYTES),
      (line) => this.#receive(connection, line),
    );
  }

  #disconnected(connection: Connection): void {
    this.#connections.delete(connection);
    if (this.#host !== connection) return;
    this.#host = null;
    this.#dropContexts();
    if (this.#stopping) return;
    this.#fronts.detach();
    for (const session of this.#sessions.values()) session.detach();
    // The lease of `prepare-restart` stays as it is.
    this.#lease ??= this.#startLease(this.options.disconnectLeaseMs);
    this.#reviewIdle();
  }

  /** The host that was asked is gone, so no CLI starts for it. */
  #dropContexts(): void {
    for (const resolve of this.#contexts.values()) resolve(null);
    this.#contexts.clear();
  }

  #startLease(ms: number): ReturnType<typeof setTimeout> {
    return setTimeout(() => {
      this.#lease = null;
      if (!this.#host) this.stop();
      // A host that is still connected did not restart.
      else {
        for (const session of this.#sessions.values()) session.resumeCallbacks();
        this.#fronts.resume();
      }
    }, ms);
  }

  #reviewIdle(): void {
    const busy =
      this.#host !== null || this.#running > 0 || [...this.#sessions.values()].some((session) => session.busy);
    if (busy) {
      if (this.#idle) clearTimeout(this.#idle);
      this.#idle = null;
      return;
    }
    if (this.#stopping) return;
    this.#idle ??= setTimeout(() => this.stop(), this.options.idleExitMs);
  }

  #receive(connection: Connection, line: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      parsed = null;
    }
    const message = decodeRunnerHostMessage(parsed);
    if (!message) {
      runnerLog("A host sent a line that is not a message.");
      connection.socket.destroy();
      return;
    }
    if (message.type === "hello") {
      this.#hello(connection, message);
      return;
    }
    const commandId = "commandId" in message ? { commandId: message.commandId } : {};
    if (connection.generation === null) {
      send(connection, { type: "error", code: "unauthorized", ...commandId });
      connection.socket.end();
      return;
    }
    if (connection.generation !== this.#generation) {
      send(connection, { type: "error", code: "stale-generation", ...commandId });
      return;
    }
    if (message.type === "stop") {
      this.#stopRequests.push(connection);
      this.stop();
      return;
    }
    if (!connection.supported) {
      send(connection, { type: "error", code: "unsupported-protocol", ...commandId });
      return;
    }
    this.#act(connection, message);
  }

  #hello(connection: Connection, message: Extract<RunnerHostMessage, { type: "hello" }>): void {
    if (this.#stopping || !sameSecret(message.token, this.files.token)) {
      send(connection, { type: "error", code: this.#stopping ? "stopping" : "unauthorized" });
      connection.socket.end();
      return;
    }
    this.#generation += 1;
    connection.generation = this.#generation;
    const [oldest, newest] = RUNNER_PROTOCOL_RANGE;
    connection.supported = message.protocol >= oldest && message.protocol <= newest;
    this.#host = connection;
    this.#dropContexts();
    if (this.#lease) clearTimeout(this.#lease);
    this.#lease = null;
    // The new host opens each front again.
    this.#fronts.detach();
    // The new host gets the events of a session when it asks for the replay.
    for (const session of this.#sessions.values()) session.detach();
    this.#reviewIdle();
    send(connection, {
      type: "hello",
      epoch: this.#epoch,
      build: this.options.build,
      generation: this.#generation,
      protocolRange: RUNNER_PROTOCOL_RANGE,
      sessions: [...this.#sessions.values()].map((session) => session.state()),
    });
  }

  #act(connection: Connection, message: Exclude<RunnerHostMessage, { type: "hello" | "stop" }>): void {
    switch (message.type) {
      case "prepare-restart":
        if (this.#lease) clearTimeout(this.#lease);
        this.#lease = this.#startLease(this.options.updateLeaseMs);
        for (const session of this.#sessions.values()) session.holdCallbacks();
        this.#fronts.hold();
        return;
      case "front/head":
      case "front/chunk":
      case "front/end":
      case "front/fail":
        this.#fronts.receive(message);
        return;
      case "context": {
        const waiting = this.#contexts.get(message.session);
        if (waiting) {
          this.#contexts.delete(message.session);
          waiting(message.context);
        } else this.#sessions.get(message.session)?.client.updateContext?.(message.context);
        return;
      }
      case "ack":
        this.#sessions.get(message.session)?.acknowledge(message.seq);
        return;
      case "replay": {
        const session = this.#sessions.get(message.session);
        if (!session) send(connection, { type: "error", code: "unknown-session" });
        else session.replay((line) => write(connection, line));
        return;
      }
      default:
        this.#command(connection, message.commandId, () => this.#run(connection, message));
    }
  }

  /**
   * A repeated `commandId` gets the stored result, with no second write to the provider. A result goes
   * out in the same turn of the event loop as the client gets it, so it keeps its place among the
   * events: a turn's events must follow the result of its `turn/start`.
   */
  #command(connection: Connection, commandId: string, run: () => Effect.Effect<unknown, unknown>): void {
    const stored = this.#results.get(commandId);
    if (stored) {
      if (stored.line === null) stored.waiting.push(connection);
      else write(connection, stored.line);
      return;
    }
    const [, source = "", number = "0"] = RUNNER_COMMAND_ID.exec(commandId) ?? [];
    if (Number(number) <= (this.#dropped.get(source) ?? -1)) {
      send(connection, {
        type: "result",
        commandId,
        ok: false,
        error: { code: "result-unknown", message: "The result of this command is not known." },
      });
      return;
    }
    this.#running += 1;
    const entry: StoredResult = { line: null, bytes: 0, waiting: [connection] };
    this.#results.set(commandId, entry);
    this.#dropResults();
    Effect.runFork(
      Effect.suspend(run).pipe(
        Effect.matchCause({
          onSuccess: (value): Outcome => ({ ok: true, value }),
          onFailure: (cause): Outcome => {
            const error = Cause.squash(cause);
            return {
              ok: false,
              error:
                error instanceof CommandError
                  ? { code: error.code, message: error.message }
                  : { code: "request-failed", message: "The provider failed.", cause: encodeRunnerError(error) },
            };
          },
        }),
        Effect.map((outcome) => this.#finish(commandId, entry, outcome)),
      ),
    );
  }

  #finish(commandId: string, entry: StoredResult, outcome: Outcome): void {
    const line = JSON.stringify({ type: "result", commandId, ...outcome } satisfies RunnerBrokerMessage);
    this.#running -= 1;
    entry.line = line;
    for (const connection of entry.waiting.splice(0)) write(connection, line);
    if (this.#results.get(commandId) === entry) {
      entry.bytes = Buffer.byteLength(line);
      this.#resultBytes += entry.bytes;
      this.#dropResults();
    }
    this.#reviewIdle();
  }

  /** Drops the oldest results until both limits hold. */
  #dropResults(): void {
    for (const [commandId, entry] of this.#results) {
      const { resultLimit, resultLimitBytes } = this.options;
      if (this.#results.size <= resultLimit && this.#resultBytes <= resultLimitBytes) return;
      this.#results.delete(commandId);
      this.#resultBytes -= entry.bytes;
      const [, source = "", number = "0"] = RUNNER_COMMAND_ID.exec(commandId) ?? [];
      this.#dropped.set(source, Math.max(Number(number), this.#dropped.get(source) ?? -1));
    }
  }

  #run(
    connection: Connection,
    message: Extract<RunnerHostMessage, { commandId: string }>,
  ): Effect.Effect<unknown, unknown> {
    if (this.#stopping) return Effect.fail(new CommandError("stopping"));
    if (message.type === "request" && message.session === RUNNER_FRONT_SESSION)
      return Effect.tryPromise(() => this.#fronts.command(message.method, message.params));
    if (message.type === "client/create") return Effect.promise(() => this.#create(connection, message));
    const current = this.#sessions.get(message.session);
    if (message.type === "client/stop") {
      if (!current) return Effect.succeed({ stopped: false });
      return Effect.promise(() => current.stop()).pipe(
        Effect.map(() => {
          current.dispose();
          this.#sessions.delete(message.session);
          return { stopped: true };
        }),
      );
    }
    if (!current) return Effect.fail(new CommandError("unknown-session"));
    const { client } = current;
    switch (message.type) {
      case "request":
        return client.request(message.method, message.params, (value) => value, message.timeoutMs);
      case "notify":
        return Effect.sync(() => {
          client.notify(message.method, message.params);
          return {};
        });
      case "call":
        return callMember(client, message.member, message.args);
      default: {
        const reply = message.type === "respond" ? { result: message.result } : { error: message.error };
        return Effect.sync(() => ({ accepted: current.answer(message.callback, reply) }));
      }
    }
  }

  /** Asks the host for the environment, then starts the client. */
  async #create(
    connection: Connection,
    message: Extract<RunnerHostMessage, { type: "client/create" }>,
  ): Promise<unknown> {
    const previous = this.#sessions.get(message.session);
    if ((previous && !previous.exited) || this.#contexts.has(message.session)) throw new CommandError("session-exists");
    const resolved = new Promise<DynamicRecord | null>((done) => this.#contexts.set(message.session, done));
    send(connection, { type: "context/resolve", session: message.session });
    const context = await resolved;
    // A stop or another host can come while the host answers.
    if (!context || this.#stopping || this.#host !== connection) throw new CommandError("stopping");
    const client = this.options.createClient(message.spec, context);
    const session = new RunnerSession(message.session, client, {
      toolHoldMs: this.options.toolHoldMs,
      limits: this.options.limits,
      usage: this.#usage,
      changed: () => this.#reviewIdle(),
    });
    session.attach((line) => write(connection, line));
    client.start();
    // Frees the kept events of an exited client that this one replaces.
    previous?.dispose();
    this.#sessions.set(message.session, session);
    session.started();
    return { provider: client.provider, running: client.running };
  }
}

function callMember(client: RunnerClient, member: RunnerMember, args: unknown[]): Effect.Effect<unknown, unknown> {
  const [first, second, third] = args;
  const text = isString(first) ? first : "";
  if (member === "releaseIdleThreads") return client.releaseIdleThreads?.() ?? Effect.void;
  if (member === "releaseQuietBackgroundThreads") return client.releaseQuietBackgroundThreads?.() ?? Effect.void;
  const effect =
    member === "wakesAfterBackgroundWork"
      ? client.wakesAfterBackgroundWork?.(text)
      : member === "releaseThread"
        ? client.releaseThread?.(text, second === true, third === true)
        : member === "holdsBackgroundWork"
          ? client.holdsBackgroundWork?.(text)
          : member === "replaceForNextTurn"
            ? client.replaceForNextTurn?.(Array.isArray(first) ? first.filter(isString) : [])
            : member === "archiveThread"
              ? client.archiveThread?.(text)
              : member === "nameThread"
                ? client.nameThread?.(text, isString(second) ? second : "")
                : client.nativeHomeRuleDirectories?.(text);
  return effect ?? Effect.void;
}

/** Null when another broker already serves this folder. */
export function startRunnerBroker(options: RunnerBrokerOptions): RunnerBroker | null {
  const files = openRunnerFiles(options.dir);
  return files ? new Broker(options, files) : null;
}
