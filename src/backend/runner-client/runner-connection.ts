/**
 * Owns one socket to `pokebots-runner`: the `hello`, the commands that wait for a result and the
 * handler of each session. A socket that closes fails all of them the same way.
 */
import { randomUUID } from "node:crypto";
import { createConnection, type Socket } from "node:net";
import {
  RUNNER_LINE_LIMIT_BYTES,
  RUNNER_PROTOCOL,
  RUNNER_PROTOCOL_OLDEST_PEER,
  type RunnerBrokerMessage,
  type RunnerHostMessage,
} from "@pokebots/contracts/runner-protocol";
import { type DynamicRecord, isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { AgentProcessExitError } from "../agent-client";
import { decodeRunnerError } from "./runner-errors";
import { readRunnerLines } from "./runner-lines";

export interface RunnerEndpoint {
  socket: string;
  token: string;
  pid: number;
  /** When the broker started. 0 for a broker that does not say it. */
  startedAt: number;
}

export type RunnerHello = Extract<RunnerBrokerMessage, { type: "hello" }>;

/** The broker is our own, over our private socket, so its sessions are not checked one by one. */
function isRunnerHello(message: unknown): message is RunnerHello {
  return isDynamicRecord(message) && isString(message.epoch) && Array.isArray(message.sessions);
}

export interface RunnerSessionHandler {
  readonly provider: RunnerProvider;
  receive(message: DynamicRecord): void;
  /** The socket closed: the broker and its CLIs are gone for this host. */
  lost(error: Error): void;
}

type CommandMessage = Extract<RunnerHostMessage, { commandId: string }>;
/** A command before the connection gives it its `commandId`. */
export type RunnerCommandInput = CommandMessage extends infer Message
  ? Message extends CommandMessage
    ? Omit<Message, "commandId">
    : never
  : never;

interface Waiting {
  session: string;
  resolve(value: unknown): void;
  reject(error: Error): void;
}

/** The providers whose clients can live in `pokebots-runner`. */
export const RUNNER_PROVIDERS = ["codex", "claude", "opencode"] as const;
export type RunnerProvider = (typeof RUNNER_PROVIDERS)[number];

const LOST_PROCESS: Record<RunnerProvider, string> = {
  codex: "Codex App Server exited with code unknown.",
  claude: "Claude Code process exited with code unknown.",
  opencode: "OpenCode process exited with code unknown.",
};

/** The error of a CLI that ended with no exit status, which a lost socket looks like. */
export function lostRunnerError(provider: RunnerProvider = "codex"): Error {
  return new AgentProcessExitError(LOST_PROCESS[provider]);
}

export class RunnerConnection {
  readonly closed: Promise<void>;
  readonly #source = randomUUID();
  readonly #waiting = new Map<string, Waiting>();
  readonly #sessions = new Map<string, RunnerSessionHandler>();
  #next = 0;
  #greeted: (() => void) | null = null;
  #hello: RunnerHello | null = null;
  #stopped = false;
  #front: ((message: DynamicRecord) => void) | null = null;
  #protocol: number | null = null;
  startedAt = 0;

  private constructor(private readonly socket: Socket) {
    this.closed = new Promise((done) => socket.once("close", () => done()));
    // `close` follows, and it fails what waits.
    socket.on("error", () => undefined);
    socket.once("close", () => this.#lost());
    readRunnerLines(
      socket,
      () => RUNNER_LINE_LIMIT_BYTES,
      (line) => this.#receive(line),
    );
  }

  /** Rejects when the broker does not answer `hello` in `timeoutMs`. */
  static open(endpoint: RunnerEndpoint, build: string, timeoutMs: number): Promise<RunnerConnection> {
    const connection = new RunnerConnection(createConnection(endpoint.socket));
    connection.startedAt = endpoint.startedAt;
    const { socket } = connection;
    return new Promise((done, reject) => {
      const fail = () => {
        clearTimeout(timer);
        socket.destroy();
        reject(new Error("The runner did not answer."));
      };
      const timer = setTimeout(fail, timeoutMs);
      socket.once("close", fail);
      let protocol = RUNNER_PROTOCOL;
      const greet = () => connection.send({ type: "hello", protocol, build, token: endpoint.token });
      connection.#greeted = () => {
        const [oldest, newest] = connection.hello?.protocolRange ?? [0, -1];
        // A broker of an earlier build: the host says `hello` again with the newest number of both.
        const shared = Math.min(RUNNER_PROTOCOL, newest);
        if (protocol !== shared && shared >= Math.max(RUNNER_PROTOCOL_OLDEST_PEER, oldest)) {
          protocol = shared;
          greet();
          return;
        }
        connection.#protocol = protocol >= oldest && protocol <= newest ? protocol : null;
        clearTimeout(timer);
        socket.off("close", fail);
        done(connection);
      };
      socket.once("connect", greet);
    });
  }

  /** What the broker said at the `hello`: its epoch and the sessions that it holds. */
  get hello(): RunnerHello | null {
    return this.#hello;
  }

  /** The protocol that both speak, or null when this app cannot use the broker. */
  get protocol(): number | null {
    return this.#protocol;
  }

  /** The build of the runner script that the broker runs. */
  get build(): string {
    return this.#hello?.build ?? "";
  }

  /** How many clients of this host have a session in the broker. */
  get sessionCount(): number {
    return this.#sessions.size;
  }

  send(message: RunnerHostMessage): void {
    if (!this.socket.destroyed) this.socket.write(`${JSON.stringify(message)}\n`);
  }

  /** Resolves with the value of the result. With `limitMs`, it rejects when no result comes in time. */
  command(input: RunnerCommandInput, limitMs?: number): Promise<unknown> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    return new Promise((resolve, reject) => {
      if (limitMs !== undefined) timer = setTimeout(() => reject(new Error("The runner did not answer.")), limitMs);
      this.submit(input, resolve, reject);
    }).finally(() => clearTimeout(timer));
  }

  /**
   * As `command`, but `resolve` runs while the result is read, before the events behind it. A promise
   * would run its reader after them.
   */
  submit(input: RunnerCommandInput, resolve: (value: unknown) => void, reject: (error: Error) => void): void {
    if (this.socket.destroyed || this.socket.writableEnded) {
      reject(this.#lostError(input.session));
      return;
    }
    this.#next += 1;
    const commandId = `${this.#source}.${this.#next}`;
    this.#waiting.set(commandId, { session: input.session, resolve, reject });
    this.send({ ...input, commandId });
  }

  /** Fails each command of the session that waits, as a CLI that stops fails its requests. */
  reject(session: string, error: Error): void {
    for (const [id, waiting] of this.#waiting) {
      if (waiting.session !== session) continue;
      this.#waiting.delete(id);
      waiting.reject(error);
    }
  }

  /** Takes the messages of the proxy front, which belong to no session. */
  onFront(handler: (message: DynamicRecord) => void): void {
    this.#front = handler;
  }

  attach(session: string, handler: RunnerSessionHandler): void {
    this.#sessions.set(session, handler);
  }

  detach(session: string): void {
    this.#sessions.delete(session);
  }

  /** Sends `stop` and waits for `stopped`. False when the broker did not say it in `timeoutMs`. */
  async stopBroker(timeoutMs: number): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>((done) => {
      timer = setTimeout(done, timeoutMs);
    });
    this.send({ type: "stop" });
    await Promise.race([this.closed, late]);
    clearTimeout(timer);
    this.socket.destroy();
    return this.#stopped;
  }

  close(): void {
    this.socket.destroy();
  }

  #receive(line: string): void {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      this.socket.destroy();
      return;
    }
    if (!isDynamicRecord(message)) return;
    if (message.type === "hello") {
      if (isRunnerHello(message)) this.#hello = message;
      this.#greeted?.();
      return;
    }
    if (message.type === "stopped") {
      this.#stopped = true;
      return;
    }
    if (message.type === "result" && isString(message.commandId)) {
      const waiting = this.#waiting.get(message.commandId);
      if (!waiting) return;
      this.#waiting.delete(message.commandId);
      if (message.ok === true) waiting.resolve(message.value);
      else {
        const error = isDynamicRecord(message.error) ? message.error : {};
        waiting.reject(error.cause === undefined ? new Error(String(error.message)) : decodeRunnerError(error.cause));
      }
      return;
    }
    if (message.type === "front/request" || message.type === "front/abort") {
      this.#front?.(message);
      return;
    }
    if (isString(message.session)) this.#sessions.get(message.session)?.receive(message);
  }

  #lostError(session: string): Error {
    return lostRunnerError(this.#sessions.get(session)?.provider);
  }

  #lost(): void {
    for (const waiting of this.#waiting.values()) waiting.reject(this.#lostError(waiting.session));
    this.#waiting.clear();
    const sessions = [...this.#sessions.values()];
    this.#sessions.clear();
    for (const session of sessions) session.lost(lostRunnerError(session.provider));
  }
}
