/**
 * The app side of the proxy front. A loopback MCP proxy of the app listens through
 * `openLoopbackListener`. With a runner, the runner listens on the proxy's port and passes each
 * request here, and this sends it to a server of the proxy on a port of its own, so the proxy checks
 * and answers it as each other request. Without a runner, or with one that has no front, the proxy
 * listens itself.
 *
 * A port has one listener. With two runners, the one that holds it keeps it until it ends, and the
 * agents of both call it there: a request needs the bearer, not a runner. `leave` then moves it.
 */
import { type ClientRequest, createServer, request as httpRequest, type RequestListener, type Server } from "node:http";
import {
  decodeRunnerFrontHeaders,
  isRunnerFrontName,
  RUNNER_FRONT_SESSION,
  type RunnerFrontName,
} from "@pokebots/contracts/runner-front-protocol";
import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "@pokebots/contracts/runtime-values";
import type { RunnerConnection } from "./runner-connection";

const COMMAND_LIMIT_MS = 5_000;

export interface LoopbackListenerOptions {
  readonly name: RunnerFrontName;
  /** Taken when it is free; another port when it is not. */
  readonly port: number | null;
  /** The secret of the bearers of this port. The front checks a bearer with it, as the proxy does. */
  readonly secret: () => string;
  readonly handle: RequestListener;
  /** Absent when the app has no runner: the proxy listens itself. */
  readonly fronts?: RunnerFronts | undefined;
}

export interface LoopbackListener {
  /** The port that agents are given. */
  readonly port: number;
  /** The proxy can answer. A request of the front waits for this. */
  ready(): void;
  /** Gives the front the secret again, after it changed. */
  update(): Promise<void>;
  close(): Promise<void>;
}

function listen(handle: RequestListener, port: number): Promise<{ server: Server; port: number }> {
  return new Promise((done, reject) => {
    const server = createServer(handle);
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      const address = server.address();
      if (!address || isString(address)) {
        server.close();
        reject(new Error("The loopback server has no port."));
        return;
      }
      done({ server, port: address.port });
    });
  });
}

class Listener implements LoopbackListener {
  port = 0;
  /** Set while the proxy listens itself. */
  #direct: Server | null = null;
  /** Set while a front passes requests to the proxy. */
  #inner: { server: Server; port: number } | null = null;
  /** Each server that still has connections, so that `close` ends them. */
  readonly #servers = new Set<Server>();
  #connection: RunnerConnection | null = null;
  #held: (() => void)[] | null = [];
  #closed = false;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(readonly options: LoopbackListenerOptions) {}

  async open(): Promise<void> {
    // Before the claim: the first request of the front can come right after its result.
    this.options.fronts?.add(this);
    await this.#serial(async () => {
      const { port } = this.options;
      const connections = this.options.fronts?.connections ?? [];
      // The runner that holds the port first: a claim on another one gives another port.
      if (port !== null) {
        for (const connection of connections) if (await this.#claim(connection, port, true)) return;
      }
      const newest = connections.at(-1);
      if (newest && (await this.#claim(newest, port))) return;
      await this.#listenDirect(this.options.port).catch((error) =>
        this.options.port === null ? Promise.reject(error) : this.#listenDirect(null),
      );
    });
  }

  ready(): void {
    const held = this.#held;
    this.#held = null;
    for (const forward of held ?? []) forward();
  }

  /** A runner is there: it takes over the port, which stays the same, unless another one holds it. */
  attach(connection: RunnerConnection): Promise<void> {
    return this.#serial(async () => {
      if (this.#closed || this.#connection) return;
      const direct = this.#direct;
      this.#direct = null;
      // Stops to listen at once. Its open connections go on.
      direct?.close();
      if (await this.#claim(connection, this.port, true)) return;
      await this.#listenDirect(this.port);
    });
  }

  /** The runner is gone: another runner or the proxy itself listens on the port again. */
  lost(connection: RunnerConnection): Promise<void> {
    return this.#serial(async () => {
      if (this.#connection !== connection) return;
      this.#connection = null;
      if (!this.#closed && !this.options.fronts?.kept) await this.#move();
    });
  }

  /** The runner ends soon: it gives the port up, and another one takes it. */
  leave(connection: RunnerConnection): Promise<void> {
    return this.#serial(async () => {
      if (this.#closed || this.#connection !== connection) return;
      this.#connection = null;
      await this.#frontCommand(connection, "front/close", this.port);
      await this.#move();
    });
  }

  async #move(): Promise<void> {
    for (const connection of (this.options.fronts?.connections ?? []).toReversed()) {
      if (await this.#claim(connection, this.port, true)) return;
    }
    await this.#listenDirect(this.port);
  }

  /** Runs `forward` with the port of the proxy, when the proxy can answer. */
  accept(forward: (port: number) => void): void {
    const run = () => {
      if (this.#inner) forward(this.#inner.port);
    };
    if (this.#held) this.#held.push(run);
    else run();
  }

  update(): Promise<void> {
    return this.#serial(async () => {
      if (this.#connection) await this.#claim(this.#connection, this.port, true);
    });
  }

  close(): Promise<void> {
    this.options.fronts?.remove(this);
    return this.#serial(async () => {
      this.#closed = true;
      const connection = this.#connection;
      this.#connection = null;
      // A restart into an update leaves the front for the next app.
      if (connection && !this.options.fronts?.kept) await this.#frontCommand(connection, "front/close", this.port);
      const servers = [...this.#servers];
      this.#servers.clear();
      this.#direct = null;
      this.#inner = null;
      await Promise.all(
        servers.map(
          (server) =>
            new Promise<void>((done) => {
              // First: Bun keeps the open connections when `close` comes before.
              server.closeAllConnections();
              // A server that stopped to listen gave its `close` event already, or gives none now.
              if (server.listening) server.close(() => done());
              else done();
            }),
        ),
      );
    });
  }

  #serial<T>(run: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(run);
    this.#queue = next.catch(() => undefined);
    return next;
  }

  async #listenDirect(port: number | null): Promise<void> {
    const listening = await listen(this.options.handle, port ?? 0);
    this.#servers.add(listening.server);
    this.#direct = listening.server;
    this.port = listening.port;
  }

  /** False when this runner cannot listen for the proxy. With `exact`, also for another port. */
  async #claim(connection: RunnerConnection, port: number | null, exact = false): Promise<boolean> {
    if (!this.#inner) {
      this.#inner = await listen(this.options.handle, 0);
      this.#servers.add(this.#inner.server);
    }
    const value = await this.#frontCommand(connection, "front/open", port);
    const opened = isDynamicRecord(value) && isNumber(value.port) ? value.port : null;
    if (opened === null) return false;
    if (exact && opened !== port) {
      await this.#frontCommand(connection, "front/close", opened);
      return false;
    }
    this.port = opened;
    this.#connection = connection;
    return true;
  }

  /** Null when the runner did not do it, such as a runner with no front. */
  #frontCommand(connection: RunnerConnection, method: string, port: number | null): Promise<unknown> {
    const params = { front: this.options.name, port, secret: this.options.secret() };
    return connection
      .command({ type: "request", session: RUNNER_FRONT_SESSION, method, params }, COMMAND_LIMIT_MS)
      .catch(() => null);
  }
}

export async function openLoopbackListener(options: LoopbackListenerOptions): Promise<LoopbackListener> {
  const listener = new Listener(options);
  await listener.open();
  return listener;
}

/** The listeners of the app, and the runner that they can use now. */
export class RunnerFronts {
  readonly #listeners = new Map<RunnerFrontName, Listener>();
  /** The requests that the app answers now, by the id of the front. */
  readonly #forwarded = new Map<string, { connection: RunnerConnection; request: ClientRequest }>();
  /** The live runners, in the order of their connections. One that ends soon is not in it. */
  readonly #connections = new Set<RunnerConnection>();
  #kept = false;

  get connections(): RunnerConnection[] {
    return [...this.#connections];
  }

  /** The app restarts into an update: a lost connection then leaves the fronts to the next app. */
  get kept(): boolean {
    return this.#kept;
  }

  keep(): void {
    this.#kept = true;
  }

  connected(connection: RunnerConnection): void {
    if (this.#connections.has(connection)) return;
    this.#connections.add(connection);
    connection.onFront((message) => this.#receive(connection, message));
    for (const listener of this.#listeners.values()) void listener.attach(connection).catch(() => undefined);
    void connection.closed.then(() => {
      this.#connections.delete(connection);
      for (const [id, forwarded] of this.#forwarded) {
        if (forwarded.connection !== connection) continue;
        forwarded.request.destroy();
        this.#forwarded.delete(id);
      }
      for (const listener of this.#listeners.values()) void listener.lost(connection).catch(() => undefined);
    });
  }

  /**
   * True while the app answers a call of this runner's front, which the end of the runner would cut.
   * A stream that a client keeps open (`GET`) does not count: the client opens it again.
   */
  busy(connection: RunnerConnection): boolean {
    return [...this.#forwarded.values()].some(
      (forwarded) => forwarded.connection === connection && forwarded.request.method !== "GET",
    );
  }

  /** Moves the ports of this runner to another one, before it stops. */
  async leave(connection: RunnerConnection): Promise<void> {
    this.#connections.delete(connection);
    await Promise.all([...this.#listeners.values()].map((listener) => listener.leave(connection)));
  }

  add(listener: Listener): void {
    this.#listeners.set(listener.options.name, listener);
  }

  remove(listener: Listener): void {
    if (this.#listeners.get(listener.options.name) === listener) this.#listeners.delete(listener.options.name);
  }

  #receive(connection: RunnerConnection, message: DynamicRecord): void {
    const { type, id, front, method, path, body } = message;
    if (!isString(id)) return;
    if (type === "front/abort") {
      this.#forwarded.get(id)?.request.destroy();
      this.#forwarded.delete(id);
      return;
    }
    if (type !== "front/request" || !isString(method) || !isString(path) || !isString(body)) return;
    const listener = isRunnerFrontName(front) ? this.#listeners.get(front) : undefined;
    if (!listener) {
      connection.send({ type: "front/fail", id });
      return;
    }
    const headers = decodeRunnerFrontHeaders(message.headers);
    listener.accept((port) => this.#forward(connection, id, port, method, path, headers, Buffer.from(body, "base64")));
  }

  #forward(
    connection: RunnerConnection,
    id: string,
    port: number,
    method: string,
    path: string,
    headers: Record<string, string | string[]>,
    body: Buffer,
  ): void {
    delete headers.connection;
    delete headers["transfer-encoding"];
    if (body.length > 0 || method === "POST") headers["content-length"] = String(body.length);
    const fail = () => {
      if (this.#forwarded.delete(id)) connection.send({ type: "front/fail", id });
    };
    const request = httpRequest({ host: "127.0.0.1", port, method, path, headers, agent: false }, (response) => {
      const answered = { ...response.headers };
      delete answered.connection;
      delete answered["keep-alive"];
      delete answered["transfer-encoding"];
      connection.send({
        type: "front/head",
        id,
        status: response.statusCode ?? 502,
        headers: decodeRunnerFrontHeaders(answered),
      });
      response.on("data", (chunk: Buffer) =>
        connection.send({ type: "front/chunk", id, data: chunk.toString("base64") }),
      );
      response.on("end", () => {
        if (this.#forwarded.delete(id)) connection.send({ type: "front/end", id });
      });
      // The `close` events of Bun and Node come at other times, so only a broken answer fails here.
      response.on("error", fail);
      response.on("aborted", fail);
    });
    request.on("error", fail);
    this.#forwarded.set(id, { connection, request });
    request.end(body);
  }
}
