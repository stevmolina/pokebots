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
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type Socket } from "node:net";
import {
  decodeRunnerHostMessage,
  RUNNER_HELLO_LIMIT_BYTES,
  RUNNER_LINE_LIMIT_BYTES,
  RUNNER_PROTOCOL,
  RUNNER_PROTOCOL_RANGE,
  type RunnerBrokerMessage,
  type RunnerErrorCode,
  type RunnerHostMessage,
} from "@pokebots/contracts/runner-protocol";
import type { DynamicRecord } from "@pokebots/contracts/runtime-values";
import { Effect } from "effect";
import { openRunnerFiles, type RunnerFiles } from "./runner-files";
import { runnerLog } from "./runner-log";
import { type RunnerClient, type RunnerRingLimits, type RunnerRingUsage, RunnerSession } from "./runner-session";

export interface RunnerBrokerOptions {
  readonly dir: string;
  readonly build: string;
  /** Makes the provider client of a `client/create`. The broker starts and stops it. */
  readonly createClient: (spec: DynamicRecord) => RunnerClient;
  readonly toolHoldMs: number;
  readonly updateLeaseMs: number;
  readonly disconnectLeaseMs: number;
  readonly idleExitMs: number;
  readonly limits: RunnerRingLimits;
}

export interface RunnerBroker {
  /** Resolves when all provider children ended and the broker files are gone. */
  readonly closed: Promise<void>;
  stop(): void;
}

/** How many command results a repeat can still get. */
const STORED_RESULTS_LIMIT = 10_000;
const FLUSH_LIMIT_MS = 2_000;
const NEWLINE = 0x0a;

type Outcome = { ok: true; value: unknown } | { ok: false; error: { code: RunnerErrorCode; message: string } };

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

function sameSecret(given: string, expected: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

/** Calls `onLine` for each line, and closes the socket when a line passes the limit. */
function readLines(connection: Connection, onLine: (line: string) => void): void {
  let parts: Buffer[] = [];
  let held = 0;
  connection.socket.on("data", (chunk: Buffer) => {
    let start = 0;
    while (!connection.socket.destroyed) {
      const newline = chunk.indexOf(NEWLINE, start);
      const piece = chunk.subarray(start, newline < 0 ? chunk.length : newline);
      const limit = connection.generation === null ? RUNNER_HELLO_LIMIT_BYTES : RUNNER_LINE_LIMIT_BYTES;
      if (held + piece.length > limit) {
        connection.socket.destroy();
        return;
      }
      parts.push(piece);
      held += piece.length;
      if (newline < 0) return;
      const line = Buffer.concat(parts).toString("utf8");
      parts = [];
      held = 0;
      start = newline + 1;
      onLine(line);
    }
  });
}

class Broker implements RunnerBroker {
  readonly closed: Promise<void>;
  readonly #resolveClosed: () => void;
  readonly #epoch = randomUUID();
  readonly #sessions = new Map<string, RunnerSession>();
  readonly #results = new Map<string, Promise<Outcome>>();
  readonly #usage: RunnerRingUsage = { bytes: 0 };
  readonly #connections = new Set<Connection>();
  readonly #stopRequests: Connection[] = [];
  readonly #server = createServer((socket) => this.#accept(socket));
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
    const closed = Promise.withResolvers<void>();
    this.closed = closed.promise;
    this.#resolveClosed = closed.resolve;
    this.#server.on("error", (error) => {
      runnerLog(`The socket failed: ${error.message}`);
      this.stop();
    });
    this.#server.listen(files.socketPath, () => {
      files.protectSocket();
      files.publish({ pid: process.pid, build: options.build, protocol: RUNNER_PROTOCOL });
      this.#reviewIdle();
    });
  }

  stop(): void {
    if (this.#stopping) return;
    this.#stopping = true;
    if (this.#lease) clearTimeout(this.#lease);
    if (this.#idle) clearTimeout(this.#idle);
    this.#server.close();
    void this.#shutDown();
  }

  async #shutDown(): Promise<void> {
    const sessions = [...this.#sessions.values()];
    for (const result of await Promise.allSettled(sessions.map((session) => session.stop()))) {
      if (result.status === "rejected") runnerLog(`A provider did not stop: ${String(result.reason)}`);
    }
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
    readLines(connection, (line) => this.#receive(connection, line));
  }

  #disconnected(connection: Connection): void {
    this.#connections.delete(connection);
    if (this.#host !== connection) return;
    this.#host = null;
    if (this.#stopping) return;
    for (const session of this.#sessions.values()) session.detach();
    // The lease of `prepare-restart` stays as it is.
    this.#lease ??= this.#startLease(this.options.disconnectLeaseMs);
    this.#reviewIdle();
  }

  #startLease(ms: number): ReturnType<typeof setTimeout> {
    return setTimeout(() => {
      this.#lease = null;
      if (!this.#host) this.stop();
      // A host that is still connected did not restart.
      else for (const session of this.#sessions.values()) session.resumeCallbacks();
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
    if (this.#lease) clearTimeout(this.#lease);
    this.#lease = null;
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
        return;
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

  /** A repeated `commandId` gets the stored result, with no second write to the provider. */
  #command(connection: Connection, commandId: string, run: () => Promise<unknown>): void {
    let outcome = this.#results.get(commandId);
    if (!outcome) {
      this.#running += 1;
      outcome = run()
        .then(
          (value): Outcome => ({ ok: true, value }),
          (error: unknown): Outcome => ({
            ok: false,
            error:
              error instanceof CommandError
                ? { code: error.code, message: error.message }
                : { code: "request-failed", message: error instanceof Error ? error.message : String(error) },
          }),
        )
        .finally(() => {
          this.#running -= 1;
          this.#reviewIdle();
        });
      this.#results.set(commandId, outcome);
      const oldest = this.#results.keys().next().value;
      if (this.#results.size > STORED_RESULTS_LIMIT && oldest !== undefined) this.#results.delete(oldest);
    }
    void outcome.then((result) => send(connection, { type: "result", commandId, ...result }));
  }

  async #run(connection: Connection, message: Extract<RunnerHostMessage, { commandId: string }>): Promise<unknown> {
    if (this.#stopping) throw new CommandError("stopping");
    const current = this.#sessions.get(message.session);
    if (message.type === "client/create") {
      if (current && !current.exited) throw new CommandError("session-exists");
      const client = this.options.createClient(message.spec);
      const session = new RunnerSession(message.session, client, {
        toolHoldMs: this.options.toolHoldMs,
        limits: this.options.limits,
        usage: this.#usage,
        changed: () => this.#reviewIdle(),
      });
      session.attach((line) => write(connection, line));
      client.start();
      // Frees the kept events of an exited client that this one replaces.
      current?.acknowledge(Number.MAX_SAFE_INTEGER);
      this.#sessions.set(message.session, session);
      return { provider: client.provider, running: client.running };
    }
    if (!current) throw new CommandError("unknown-session");
    if (message.type === "request") {
      return Effect.runPromise(
        current.client.request(message.method, message.params, (value) => value, message.timeoutMs),
      );
    }
    const reply = message.type === "respond" ? { result: message.result } : { error: message.error };
    return { accepted: current.answer(message.callback, reply) };
  }
}

/** Null when another broker already serves this folder. */
export function startRunnerBroker(options: RunnerBrokerOptions): RunnerBroker | null {
  const files = openRunnerFiles(options.dir);
  return files ? new Broker(options, files) : null;
}
