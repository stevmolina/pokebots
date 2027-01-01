import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { chmod, lstat, mkdir, readdir, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import type { LocalAccessStatus } from "@pokebots/contracts/ipc";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import { createPokebotsLogger, registerSecretValue, toLogValue } from "@pokebots/logging";
import { Effect, Result, Schema, Semaphore } from "effect";
import { writeFileAtomically } from "../backend/atomic-json-file";
import { causeHelpers } from "../backend/effect-boundary";
import { isMissingFileError } from "../backend/file-errors";
import { readBodyWithin } from "./http-body";
import { listenLoopback } from "./listen-loopback";
import { type LocalAccessPreferenceStore, localAccessBodyIssue, localAccessRoute } from "./local-access";
import { attachInternalJsonBody, JSON_LIMIT } from "./team-api/request-helpers";

const logger = createPokebotsLogger("local-access");

const TOKEN_FILE = "token";
const URL_FILE = "url";
/**
 * How long a stop waits for the requests that run. It is less than the limit of one quit step
 * (`TeardownRegistry`), so the port closes in that step.
 */
const DRAIN_LIMIT_MS = 5_000;
/** The two files, and what a crash in the middle of a write leaves beside them. */
const OWN_FILE = /^(?:token|url)(?:\.[0-9a-f-]{36}\.tmp)?$/u;

class LocalAccessServerFailed extends Schema.TaggedError<LocalAccessServerFailed>()("LocalAccessServerFailed", {
  cause: Schema.Defect(),
}) {}

const { io: localAccessIO, rewrap: toLocalAccessServerFailed } = causeHelpers(LocalAccessServerFailed);

export interface LocalAccessServerOptions {
  /** The folder of the token and URL files. Only the user can read it. */
  root: string;
  preference: LocalAccessPreferenceStore;
  /** False on a server, which has no user in front of it. The listener then never starts. */
  available: boolean;
  /** The app name that `/v1/identity` answers. */
  serverName: string;
  /** Runs an allowed request on the Team API routes as `LOCAL_ACCESS_PRINCIPAL`. */
  handle: (request: IncomingMessage, response: ServerResponse) => Promise<void>;
  /** How long a stop waits for the requests that run. */
  drainLimitMs?: number;
}

/**
 * The loopback API that lets a program on this computer, such as Bot OS, manage the agents of this app.
 *
 * It listens only while the switch in Settings > General is on. A caller proves that it runs as this OS
 * user by reading the token file; the token changes at each start. It is a listener of its own and not
 * a token of the Team API, because the requests of remote members also reach that API from `127.0.0.1`.
 * Only this class knows the token, so it opens nothing there, on the WebRTC gateway or on a WebSocket.
 */
export class LocalAccessServer {
  readonly #options: LocalAccessServerOptions;
  /** One state change at a time, in the order the calls came. */
  readonly #lock = Semaphore.makeUnsafe(1);
  #server: Server | null = null;
  #port = 0;
  /** The requests that the Team API routes work on, each until its answer is sent. */
  readonly #running = new Set<Promise<void>>();
  /** The hash of the token, or null while no token is valid. */
  #tokenHash: Buffer | null = null;
  #ready = false;
  #stopped = false;
  #failed = false;

  constructor(options: LocalAccessServerOptions) {
    this.#options = options;
  }

  /** Removes the files that a crash left. Call it at the app start, before the agents load. */
  readonly clean = Effect.fn("LocalAccessServer.clean")(function* (this: LocalAccessServer) {
    yield* this.#step(this.#close());
  }).bind(this);

  /** The agents are loaded: starts the listener when the switch is on. Never fails. */
  readonly activate = Effect.fn("LocalAccessServer.activate")(function* (this: LocalAccessServer) {
    yield* this.#step(
      Effect.suspend(() => {
        this.#ready = true;
        return this.#startWhenWanted();
      }),
    );
  }).bind(this);

  /** The agents did not load, so the listener does not start in this run. */
  unavailable(): void {
    this.#failed = true;
  }

  status(): LocalAccessStatus {
    const { enabled } = this.#options.preference.get();
    return {
      available: this.#options.available,
      enabled: this.#options.available && enabled,
      state: !this.#options.available || !enabled ? "off" : this.#server ? "on" : this.#failed ? "failed" : "starting",
    };
  }

  /**
   * Saves the switch and applies it. It fails only when the switch cannot be saved. A listener that
   * does not start shows as `failed` in the status, and setting the switch again tries again.
   */
  readonly setEnabled = Effect.fn("LocalAccessServer.setEnabled")(function* (
    this: LocalAccessServer,
    enabled: boolean,
  ) {
    const { preference, available } = this.#options;
    yield* this.#lock.withPermit(
      Effect.gen({ self: this }, function* () {
        if (!available) return;
        // Off closes the door first, so a failed save cannot leave it open.
        if (!enabled) yield* this.#logged(this.#close());
        const save = preference.set({ enabled, serverId: preference.get().serverId ?? `local-${randomUUID()}` });
        yield* save.pipe(
          Effect.tapError(() =>
            Effect.sync(() => {
              this.#failed = !enabled;
            }),
          ),
        );
        if (enabled) yield* this.#logged(this.#startWhenWanted());
      }).pipe(Effect.uninterruptible),
    );
    return this.status();
  }).bind(this);

  readonly stop = Effect.fn("LocalAccessServer.stop")(function* (this: LocalAccessServer) {
    this.#stopped = true;
    yield* this.#step(this.#close());
  }).bind(this);

  #step(step: Effect.Effect<void, LocalAccessServerFailed>): Effect.Effect<void> {
    // A step that started finishes, so the files and the listener always agree.
    return this.#lock.withPermit(this.#logged(step).pipe(Effect.uninterruptible));
  }

  #logged(step: Effect.Effect<void, LocalAccessServerFailed>): Effect.Effect<void> {
    return step.pipe(
      Effect.catch((error) =>
        Effect.sync(() => logger.warn("The local access server could not change state.", toLogValue(error.cause))),
      ),
    );
  }

  #startWhenWanted(): Effect.Effect<void, LocalAccessServerFailed> {
    const wanted = this.#options.available && this.#ready && !this.#stopped && this.#options.preference.get().enabled;
    if (!wanted || this.#server) return Effect.void;
    return this.#start();
  }

  readonly #start = Effect.fn("LocalAccessServer.start")(function* (this: LocalAccessServer) {
    this.#failed = false;
    const token = randomBytes(32).toString("base64url");
    registerSecretValue(token);
    const { root } = this.#options;
    yield* Effect.gen({ self: this }, function* () {
      const server: Server = createServer((request, response) => void this.#handle(server, request, response));
      // No WebSocket and no other protocol: nothing here reads an upgraded socket.
      server.on("upgrade", (_request, socket) => {
        socket.on("error", () => undefined);
        socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n", () => socket.destroy());
      });
      const port = yield* localAccessIO(() =>
        listenLoopback(server, () => new Error("Unable to bind the local access server.")),
      );
      server.on("error", (error) => logger.warn("The local access server reported an error.", toLogValue(error)));
      this.#server = server;
      this.#port = port;
      this.#tokenHash = hashOf(token);
      yield* localAccessIO(() => prepareFolder(root));
      // The token first: a program that finds the new URL also finds the token that goes with it.
      yield* writeFileAtomically(join(root, TOKEN_FILE), token).pipe(toLocalAccessServerFailed);
      yield* writeFileAtomically(join(root, URL_FILE), `http://127.0.0.1:${port}`).pipe(toLocalAccessServerFailed);
    }).pipe(
      Effect.tapError(() => {
        this.#failed = true;
        return this.#logged(this.#close());
      }),
    );
    logger.info(`The local access server listens on port ${this.#port}.`);
  }).bind(this);

  readonly #close = Effect.fn("LocalAccessServer.close")(function* (this: LocalAccessServer) {
    const server = this.#server;
    // From here no request starts: a new one has no valid token, and one that still sends its body is
    // refused before it reaches the routes.
    this.#server = null;
    this.#tokenHash = null;
    const removed = yield* Effect.result(localAccessIO(() => removeFiles(this.#options.root)));
    if (server) {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      yield* localAccessIO(() => this.#drain());
      server.closeAllConnections();
      yield* localAccessIO(() => closed);
      logger.info("The local access server stopped.");
    }
    // After the port is closed, so a file that cannot be removed does not keep it open.
    if (Result.isFailure(removed)) return yield* removed.failure;
  }).bind(this);

  /** Waits for the requests that run, up to the limit. A route cannot be stopped in the middle of its work. */
  async #drain(): Promise<void> {
    if (this.#running.size === 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, this.#options.drainLimitMs ?? DRAIN_LIMIT_MS);
    });
    await Promise.race([Promise.all(this.#running), limit]);
    clearTimeout(timer);
    if (this.#running.size > 0)
      logger.warn("The local access server stopped before a request ended.", { requests: this.#running.size });
  }

  /** Runs one request on the Team API routes, and counts it until its answer is sent. Never fails. */
  async #run(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const sent = new Promise<void>((resolve) => {
      if (response.closed) resolve();
      else response.once("close", resolve);
    });
    const work = this.#options
      .handle(request, response)
      .catch((error: unknown) => this.#fail(response, error))
      .then(() => sent);
    this.#running.add(work);
    await work;
    this.#running.delete(work);
  }

  async #handle(server: Server, request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      const { headers, socket } = request;
      if (!isLoopback(socket.remoteAddress)) return send(response, 403, { error: "forbidden" });
      // A web page can reach a loopback port. Its request has an `Origin`, or a foreign `Host` after
      // DNS rebinding, and it gets the same answer with a right token and with a wrong one.
      if (headers.host !== `127.0.0.1:${this.#port}`) return send(response, 403, { error: "forbidden" });
      if (headers.origin !== undefined) return send(response, 403, { error: "forbidden" });
      if (!this.#authorized(headers.authorization)) return send(response, 401, { error: "unauthorized" });
      const route = localAccessRoute(request.method ?? "", request.url ?? "");
      if (!route) return send(response, 404, { error: "not found" });
      if (route.path === TEAM_API_ROUTES.identity) {
        const { serverId } = this.#options.preference.get();
        return send(response, 200, { serverId, serverName: this.#options.serverName, local: true });
      }
      if (route.body) {
        const body = await readBodyWithin(request, JSON_LIMIT);
        if (body === null) return send(response, 413, { error: "The request is too large." });
        let value: unknown;
        try {
          value = JSON.parse(body.toString("utf8"));
        } catch {
          return send(response, 400, { error: "A valid JSON object is required." });
        }
        const issue = localAccessBodyIssue(route.body, value);
        if (issue) return send(response, 400, { error: issue });
        // The routes get the value that passed the check, not the text, so they cannot read it differently.
        attachInternalJsonBody(request, value, body.byteLength);
      }
      // The switch can go off while the body arrives.
      if (this.#server !== server) return send(response, 401, { error: "unauthorized" });
      await this.#run(request, response);
    } catch (error) {
      // A client that went away in the middle of its body also ends here.
      this.#fail(response, error);
    }
  }

  #fail(response: ServerResponse, error: unknown): void {
    logger.warn("A local access request failed.", toLogValue(error));
    if (response.headersSent) response.destroy();
    else send(response, 500, { error: "internal error" });
  }

  #authorized(header: string | undefined): boolean {
    const token = /^Bearer ([A-Za-z0-9_-]{1,512})$/u.exec(header ?? "")?.[1];
    // Hashes have one length, so the time does not depend on the token that the caller sent.
    return token !== undefined && this.#tokenHash !== null && timingSafeEqual(hashOf(token), this.#tokenHash);
  }
}

function hashOf(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}

/** The listener binds `127.0.0.1` only. This check stays true if the bind ever changes. */
function isLoopback(address: string | undefined): boolean {
  return address === "127.0.0.1" || address === "::ffff:127.0.0.1";
}

/** Refusals close the connection, so a body that nobody read does not stay on it. No CORS header, ever. */
function send(response: ServerResponse, status: number, value: Record<string, string | boolean | null>): void {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    "Cache-Control": "no-store",
    ...(status === 200 ? {} : { Connection: "close" }),
    "Content-Length": Buffer.byteLength(body),
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(body);
}

/** Whether `root` is a folder of its own, and not a link to another one. Null when nothing is there. */
async function isRealFolder(root: string): Promise<boolean | null> {
  try {
    return (await lstat(root)).isDirectory();
  } catch (error) {
    if (isMissingFileError(error)) return null;
    throw error;
  }
}

async function prepareFolder(root: string): Promise<void> {
  const folder = await isRealFolder(root);
  // A link here could send the token to a folder that others read. A file here is not ours to delete.
  if (folder === false) throw new Error("The local access folder is not a folder.");
  if (folder === null) await mkdir(root, { recursive: true, mode: 0o700 });
  // `mkdir` keeps the mode of a folder that already exists.
  if (process.platform !== "win32") await chmod(root, 0o700);
}

async function removeFiles(root: string): Promise<void> {
  // Through a link this would delete the files of another folder.
  if ((await isRealFolder(root)) !== true) return;
  const names = (await readdir(root)).filter((name) => OWN_FILE.test(name));
  await Promise.all(names.map((name) => rm(join(root, name), { force: true })));
}
