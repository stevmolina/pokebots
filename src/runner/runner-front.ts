/**
 * The front of the loopback MCP proxies of the app. The runner listens on the port of each proxy,
 * checks the bearer and passes the request to the app over the socket. It holds no token and makes no
 * request to another computer: the app does both. While the app restarts, a request waits for the next
 * one. No header and no body is logged.
 *
 * A request that the app got and did not answer is not sent again, because its tool can have run.
 */
import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
  decodeRunnerFrontOpen,
  type RunnerFrontBrokerMessage,
  type RunnerFrontHeaders,
  type RunnerFrontHostMessage,
  type RunnerFrontName,
} from "@pokebots/contracts/runner-front-protocol";
import {
  allowedLoopbackHost,
  hasBearer,
  type JsonRpcId,
  jsonRpcRequests,
  mcpOAuthRequestPath,
  mcpOAuthRouteBearer,
} from "../backend/loopback-bearer";
import { runnerLog } from "./runner-log";

export interface RunnerFrontLimits {
  /** How long a request waits for an app. */
  readonly holdMs: number;
  /** How long a front of an earlier app waits for the next app to open it, before it closes. */
  readonly claimMs: number;
}

/** The same limit as the proxies of the app. */
const MAX_BODY_BYTES = 4 * 1024 * 1024;
/** Requests with no answer yet, and the bytes of their bodies. */
const MAX_PENDING = 64;
const MAX_PENDING_BYTES = 32 * 1024 * 1024;
/** Streams that a server keeps open are not in `MAX_PENDING`. */
const MAX_OPEN = 256;
/** A client that reads nothing must not make the runner keep the answer. */
const MAX_BUFFERED_BYTES = 64 * 1024 * 1024;
const ERROR_CODE = -32_000;
const RESTARTS = "Pokebots restarts. Try again.";
const RESULT_UNKNOWN = "Pokebots restarted during this call. The result is not known. Check before you repeat it.";

interface Front {
  readonly name: RunnerFrontName;
  readonly server: Server;
  port: number;
  secret: string;
  /** The current app opened it. */
  claimed: boolean;
  expiry: ReturnType<typeof setTimeout> | null;
}

interface Pending {
  readonly id: string;
  readonly front: Front;
  readonly response: ServerResponse;
  readonly method: string;
  readonly path: string;
  readonly headers: RunnerFrontHeaders;
  body: Buffer;
  /** `waiting`: for an app. `passed`: the app has it. `answering`: the status is out. */
  state: "waiting" | "passed" | "answering";
  hold: ReturnType<typeof setTimeout> | null;
}

export class RunnerFrontHost {
  readonly #fronts = new Map<RunnerFrontName, Promise<Front>>();
  readonly #open = new Map<RunnerFrontName, Front>();
  readonly #pending = new Map<string, Pending>();
  #pendingBytes = 0;
  #holding = false;

  constructor(
    private readonly limits: RunnerFrontLimits,
    /** Sends to the current app. */
    private readonly send: (message: RunnerFrontBrokerMessage) => void,
  ) {}

  /** The `request` command of the front session. */
  async command(method: string, params: unknown): Promise<unknown> {
    if (method === "front/close") {
      const open = decodeRunnerFrontOpen(params);
      if (open) await this.#close(open.front);
      return {};
    }
    const open = method === "front/open" ? decodeRunnerFrontOpen(params) : null;
    if (!open) throw new Error("This is not a front command.");
    let front = this.#open.get(open.front);
    if (!front) {
      let starting = this.#fronts.get(open.front);
      if (!starting) {
        starting = this.#listen(open.front, open.port, open.secret);
        this.#fronts.set(open.front, starting);
        starting.catch(() => this.#fronts.delete(open.front));
      }
      front = await starting;
    }
    front.secret = open.secret;
    front.claimed = true;
    if (front.expiry) clearTimeout(front.expiry);
    front.expiry = null;
    // Behind the result of the command, so the app knows the port when the first request comes.
    setImmediate(() => this.#dispatchWaiting());
    return { port: front.port };
  }

  /** The app is gone, or another one came: each front waits to be opened again. */
  detach(): void {
    for (const pending of [...this.#pending.values()]) {
      if (pending.state === "passed") this.#fail(pending, RESULT_UNKNOWN);
      else if (pending.state === "answering") this.#cut(pending);
    }
    this.#holding = false;
    for (const front of this.#open.values()) {
      front.claimed = false;
      front.expiry ??= setTimeout(() => void this.#close(front.name), this.limits.claimMs);
    }
  }

  /** The app restarts: it finishes what it has, and the next app gets each new request. */
  hold(): void {
    this.#holding = true;
  }

  /** The restart did not happen. */
  resume(): void {
    this.#holding = false;
    this.#dispatchWaiting();
  }

  receive(message: RunnerFrontHostMessage): void {
    const pending = this.#pending.get(message.id);
    if (!pending || pending.state === "waiting") return;
    const { response } = pending;
    if (message.type === "front/head") {
      if (pending.state !== "passed") return;
      try {
        response.writeHead(message.status, message.headers);
      } catch {
        this.#fail(pending, RESULT_UNKNOWN);
        return;
      }
      response.flushHeaders();
      this.#release(pending);
      pending.state = "answering";
      return;
    }
    if (message.type === "front/fail") {
      if (pending.state === "passed") this.#fail(pending, RESULT_UNKNOWN);
      else this.#cut(pending);
      return;
    }
    if (pending.state !== "answering") return;
    if (message.type === "front/end") {
      this.#drop(pending);
      response.end();
      return;
    }
    response.write(Buffer.from(message.data, "base64"));
    if (response.writableLength > MAX_BUFFERED_BYTES) {
      this.#drop(pending);
      response.destroy();
    }
  }

  async close(): Promise<void> {
    await Promise.all([...this.#open.keys()].map((name) => this.#close(name)));
  }

  async #close(name: RunnerFrontName): Promise<void> {
    const front = this.#open.get(name);
    if (!front) return;
    this.#open.delete(name);
    this.#fronts.delete(name);
    if (front.expiry) clearTimeout(front.expiry);
    for (const pending of [...this.#pending.values()]) {
      if (pending.front !== front) continue;
      this.#drop(pending);
      pending.response.destroy();
    }
    // First: Bun keeps the open connections when `close` comes before.
    front.server.closeAllConnections();
    await new Promise<void>((done) => front.server.close(() => done()));
  }

  /** Listens on `port` when it is free and on another port when it is not, as the proxies do. */
  async #listen(name: RunnerFrontName, port: number | null, secret: string): Promise<Front> {
    const server = createServer((request, response) => {
      void this.#accept(front, request, response).catch(() => response.destroy());
    });
    const front: Front = { name, server, port: 0, secret, claimed: false, expiry: null };
    const listen = (at: number) =>
      new Promise<void>((done, reject) => {
        server.once("error", reject);
        // Loopback only.
        server.listen(at, "127.0.0.1", () => {
          server.off("error", reject);
          done();
        });
      });
    await listen(port ?? 0).catch((error) => (port === null ? Promise.reject(error) : listen(0)));
    server.on("error", (error) => runnerLog(`A front failed: ${error.message}`));
    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      throw new Error("The front has no loopback port.");
    }
    front.port = address.port;
    this.#open.set(name, front);
    return front;
  }

  /** The status that the app's own proxy gives for a request with no right to it, or null. */
  #refusal(front: Front, request: IncomingMessage): { status: number; error: string } | null {
    const header = request.headers.authorization;
    if (front.name === "github") return hasBearer(header, front.secret) ? null : { status: 401, error: "unauthorized" };
    const route = mcpOAuthRequestPath(request.url ?? "");
    const allowed =
      allowedLoopbackHost(request.headers.host, front.port) &&
      route !== null &&
      hasBearer(header, mcpOAuthRouteBearer(front.secret, route.path));
    return allowed ? null : { status: 403, error: "forbidden" };
  }

  async #accept(front: Front, request: IncomingMessage, response: ServerResponse): Promise<void> {
    // Before anything else is read, kept or passed on.
    const refused = this.#refusal(front, request);
    if (refused) {
      answer(response, refused.status, { error: refused.error });
      return;
    }
    let waiting = 0;
    for (const each of this.#pending.values()) if (each.state !== "answering") waiting += 1;
    if (waiting >= MAX_PENDING || this.#pending.size >= MAX_OPEN) {
      answer(response, 503, { error: "too_many_requests" });
      return;
    }
    const pending: Pending = {
      id: randomUUID(),
      front,
      response,
      method: request.method ?? "",
      path: request.url ?? "/",
      headers: headersOf(request),
      body: Buffer.alloc(0),
      state: "waiting",
      hold: null,
    };
    // Counted before the body is read, so that many slow bodies cannot pass the limit.
    this.#pending.set(pending.id, pending);
    response.once("close", () => {
      if (this.#pending.get(pending.id) !== pending) return;
      if (pending.state !== "waiting") this.send({ type: "front/abort", id: pending.id });
      this.#drop(pending);
    });
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
      const buffer = Buffer.from(chunk);
      size += buffer.length;
      if (size > MAX_BODY_BYTES || this.#pendingBytes + size > MAX_PENDING_BYTES) {
        this.#drop(pending);
        answer(response, 413, { error: "request_too_large" });
        request.destroy();
        return;
      }
      chunks.push(buffer);
    }
    // The client closed while the body came.
    if (this.#pending.get(pending.id) !== pending) return;
    pending.body = Buffer.concat(chunks);
    this.#pendingBytes += pending.body.length;
    pending.hold = setTimeout(() => this.#fail(pending, RESTARTS), this.limits.holdMs);
    this.#dispatch(pending);
  }

  #dispatchWaiting(): void {
    for (const pending of this.#pending.values()) {
      if (pending.state === "waiting" && pending.hold) this.#dispatch(pending);
    }
  }

  #dispatch(pending: Pending): void {
    if (this.#holding || !pending.front.claimed) return;
    if (pending.hold) clearTimeout(pending.hold);
    pending.hold = null;
    pending.state = "passed";
    const { id, method, path, headers, body } = pending;
    this.send({
      type: "front/request",
      front: pending.front.name,
      id,
      method,
      path,
      headers,
      body: body.toString("base64"),
    });
  }

  /** The body is not needed after the app answered. */
  #release(pending: Pending): void {
    this.#pendingBytes -= pending.body.length;
    pending.body = Buffer.alloc(0);
  }

  #drop(pending: Pending): void {
    if (!this.#pending.delete(pending.id)) return;
    if (pending.hold) clearTimeout(pending.hold);
    this.#release(pending);
  }

  /** An answer for a request that has none: an MCP client reads an error for each call in it. */
  #fail(pending: Pending, message: string): void {
    const { batch, requests } = jsonRpcRequests(pending.method === "POST" ? pending.body : null);
    this.#drop(pending);
    if (requests.length === 0) {
      answer(pending.response, 503, { error: "pokebots_restarts" });
      return;
    }
    const errors = requests.map((id) => jsonRpcError(id, message));
    answer(pending.response, 200, batch ? errors : errors[0]);
  }

  /** Ends a stream that stops in the middle as broken, so that the client opens it again. */
  #cut(pending: Pending): void {
    this.#drop(pending);
    pending.response.destroy();
  }
}

function jsonRpcError(id: JsonRpcId, message: string) {
  return { jsonrpc: "2.0", id, error: { code: ERROR_CODE, message } };
}

function answer(response: ServerResponse, status: number, body: unknown): void {
  if (response.destroyed || response.headersSent) return;
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

function headersOf(request: IncomingMessage): RunnerFrontHeaders {
  const headers: RunnerFrontHeaders = {};
  for (const [name, value] of Object.entries(request.headers)) if (value !== undefined) headers[name] = value;
  return headers;
}
