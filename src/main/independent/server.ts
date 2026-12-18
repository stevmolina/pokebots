import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { sourceText } from "@pokebots/i18n/source";
import { registerSecretValue } from "@pokebots/logging";
import { Effect } from "effect";
import { z } from "zod";
import { readBodyWithin } from "../http-body";
import { clientHtml } from "./client";
import { matches, type PeerConfig, readConfig } from "./config";
import { type AgentSource, publishAgent } from "./publish";
import { PeerStorage } from "./storage";
import { PeerSync } from "./sync";
import { type NativeMigration, safeText, ThreadStore } from "./transfer";
import { localTurn, providerStopped } from "./turn";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/u);
const clean = (limit: number) => z.string().trim().min(1).max(limit).refine(safeText);
const MAX_PACKAGE = 48 * 1024 * 1024;
const OK = { ok: true };
type Peer = NonNullable<PeerConfig["peer"]>;

function json(response: ServerResponse, status: number, value: unknown) {
  const payload = JSON.stringify(value);
  response.writeHead(status, { "content-type": "application/json" });
  response.end(payload);
}

const exchange = Effect.fn("Independent.exchange")(function* (
  peer: Peer,
  route: "sync" | "accept",
  body: unknown,
  signal: AbortSignal,
) {
  return yield* Effect.tryPromise(async () => {
    const payload = JSON.stringify(body);
    if (Buffer.byteLength(payload) > MAX_PACKAGE) throw new Error("Peer package too large");
    const result = await fetch(peer.url + "/peer/" + route, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
      headers: { "content-type": "application/json", authorization: "Bearer " + peer.outboundToken },
      body: payload,
    });
    if (!result.ok) throw new Error("Peer rejected exchange");
    return z.json().parse(await result.json());
  });
});

export class IndependentServer {
  readonly #listener = createServer((request, response) => {
    void this.#handle(request, response).catch(() => {
      if (!response.headersSent) json(response, 409, { ok: false });
      else response.destroy();
    });
  });
  readonly #stop = new AbortController();
  readonly #interrupted = new Set<string>();
  readonly #turns = new Set<Promise<void>>();
  readonly #db: PeerStorage;
  readonly #store: ThreadStore;
  readonly #sync: PeerSync;
  readonly #machine: string;
  readonly #port: number;
  #timer?: ReturnType<typeof setInterval>;
  #syncing = false;

  constructor(
    private readonly root: string,
    private readonly singleOwner: () => string | null,
    private readonly source?: AgentSource,
    private readonly migrate?: NativeMigration,
  ) {
    const config = readConfig(root);
    this.#machine = config.machineId;
    this.#port = config.port;
    this.#db = new PeerStorage(root, this.#machine);
    try {
      this.#store = new ThreadStore(this.#db, join(root, "threads"), this.#machine);
      for (const thread of this.#store.directory()) if (thread.status === "busy") this.#interrupted.add(thread.id);
      this.#sync = new PeerSync(this.#db, this.#machine);
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  #access() {
    const config = readConfig(this.root);
    if (
      this.#stop.signal.aborted ||
      this.singleOwner() !== config.ownerMemberId ||
      config.machineId !== this.#machine ||
      config.port !== this.#port
    )
      throw new Error("Peer access disabled");
    return config;
  }

  servers(memberId: string, agentId: string) {
    try {
      const config = this.#access();
      if (memberId !== config.ownerMemberId || !this.#sync.agents().some((agent) => agent.id === agentId)) return [];
      return [{ id: this.#machine, url: config.url }, ...this.#others(config)];
    } catch {
      return [];
    }
  }

  #others({ peer }: PeerConfig) {
    return peer ? [{ id: peer.id, url: peer.url }] : [];
  }

  readonly listen = Effect.fn("Independent.listen")(function* (this: IndependentServer) {
    yield* Effect.tryPromise(
      () =>
        new Promise<void>((resolve, reject) => {
          this.#listener.once("error", reject);
          this.#listener.listen(this.#port, "127.0.0.1", () => {
            this.#listener.off("error", reject);
            resolve();
          });
        }),
    ).pipe(Effect.onError(() => Effect.sync(() => this.#db.close())));
    this.#timer = setInterval(() => this.#tick(), 3000);
    this.#tick();
  }).bind(this);

  readonly close = Effect.fn("Independent.close")(function* (this: IndependentServer) {
    clearInterval(this.#timer);
    this.#stop.abort();
    yield* Effect.promise(
      () =>
        new Promise<void>((resolve) => {
          this.#listener.close(() => resolve());
          this.#listener.closeAllConnections();
        }),
    );
    yield* Effect.promise(() => Promise.allSettled(this.#turns));
    this.#db.close();
  }).bind(this);

  #publish() {
    this.#sync.publish(this.#store.directory());
  }

  #tick() {
    if (this.#syncing) return;
    this.#syncing = true;
    void Effect.runPromise(this.#catchUp())
      .catch(() => {})
      .finally(() => {
        this.#syncing = false;
      });
  }

  readonly #catchUp = Effect.fn("Independent.catchUp")(function* (this: IndependentServer) {
    const config = this.#access();
    for (const threadId of this.#interrupted) {
      if (!providerStopped(this.#store.workspace(threadId))) continue;
      const last = this.#store.history(threadId).at(-1);
      if (last?.role !== "user") continue;
      this.#store.finish(threadId, last.requestId, sourceText("status.host.peer.Interrupted"));
      this.#interrupted.delete(threadId);
    }
    const source = this.source;
    if (source)
      for (const agentId of config.publishAgents) {
        // An unavailable or unsupported profile must not stall the other
        // agents or directory catch-up. Retry on the next publication tick.
        const agent = yield* Effect.option(Effect.tryPromise(() => source(agentId)));
        if (agent._tag === "Some" && this.#access().publishAgents.includes(agentId))
          yield* Effect.option(Effect.try(() => publishAgent(this.#db, this.#sync, agentId, agent.value)));
      }
    const peer = this.#access().peer;
    if (!peer) return;
    this.#publish();
    const snapshot = yield* exchange(peer, "sync", this.#sync.snapshot(), this.#stop.signal);
    const current = this.#access().peer;
    if (current?.id === peer.id && current.url === peer.url && current.outboundToken === peer.outboundToken)
      this.#sync.merge(snapshot, peer.id);
  }).bind(this);

  async #handle(request: IncomingMessage, response: ServerResponse) {
    response.setHeader("cache-control", "no-store");
    response.setHeader("x-content-type-options", "nosniff");
    response.setHeader("referrer-policy", "no-referrer");
    const route = request.url ?? "";
    if (request.method === "GET" && route === "/") {
      const nonce = randomBytes(18).toString("base64");
      response.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy":
          "default-src 'none'; script-src 'nonce-" +
          nonce +
          "'; style-src 'nonce-" +
          nonce +
          "'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      });
      response.end(clientHtml(nonce));
      return;
    }
    const origin = request.headers.origin;
    if (origin && route.startsWith("/threads/")) {
      const config = this.#access();
      if (origin !== config.url && !config.webOrigins.includes(origin)) return json(response, 403, { ok: false });
      response.setHeader("vary", "Origin");
      response.setHeader("access-control-allow-origin", origin);
      if (request.method === "OPTIONS") {
        response.writeHead(204, {
          "access-control-allow-methods": "POST",
          "access-control-allow-headers": "Authorization, Content-Type",
        });
        response.end();
        return;
      }
    }
    const token = request.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43,128})$/u)?.[1];
    const fromPeer = route.startsWith("/peer/");
    const authorized = () => {
      const config = this.#access();
      const hash = fromPeer ? config.peer?.inboundHash : config.ownerHash;
      return token && hash && matches(token, hash) ? config : null;
    };
    if (request.method !== "POST" || !token || !authorized()) return json(response, 401, { ok: false });
    registerSecretValue(token);
    const bytes = await readBodyWithin(request, fromPeer ? MAX_PACKAGE : 256 * 1024);
    if (!bytes) return json(response, 413, { ok: false });
    const config = authorized();
    if (!config) return json(response, 401, { ok: false });
    const input = z.json().parse(JSON.parse(bytes.toString("utf8")));
    const peer = config.peer;
    if (fromPeer && peer) {
      if (route === "/peer/sync") {
        this.#publish();
        this.#sync.merge(input, peer.id);
        return json(response, 200, this.#sync.snapshot());
      }
      if (route === "/peer/accept") {
        const info = this.#store.accept(input, peer.id);
        this.#publish();
        return json(response, 200, info);
      }
    }
    if (!fromPeer) {
      const result = await this.#owner(route, input, config);
      return json(response, 200, result);
    }
    json(response, 404, { ok: false });
  }

  async #owner(route: string, input: unknown, config: PeerConfig) {
    const machineId = this.#machine;
    const agents = this.#sync.agents();
    switch (route) {
      case "/threads/state":
        this.#publish();
        return {
          machineId,
          agents,
          peers: this.#others(config),
          threads: this.#sync.directory(),
          homeOnlyToolsAvailable: false,
          origins: this.#db.origins(),
          canMigrate: Boolean(this.migrate && config.publishAgents.length),
        };
      case "/threads/edit":
        this.#sync.edit(input);
        this.#tick();
        return OK;
      case "/threads/conflicts":
        return { conflicts: this.#sync.conflicts() };
      case "/threads/migrate": {
        const { agentId, taskId } = z.strictObject({ agentId: id, taskId: id.nullable() }).parse(input);
        if (!this.migrate || !config.publishAgents.includes(agentId) || !agents.some((a) => a.id === agentId))
          throw new Error("Migration unavailable");
        const info = this.#store.migrate(agentId, taskId, this.migrate);
        this.#tick();
        return info;
      }
      case "/threads/create": {
        const { agentId, title } = z.object({ agentId: id, title: clean(120) }).parse(input);
        if (!agents.some((a) => a.id === agentId)) throw new Error("Missing agent");
        const info = this.#store.create(agentId, title);
        this.#tick();
        return info;
      }
    }
    const { id: threadId } = z.object({ id }).parse(input);
    const info = this.#store.directory().find((thread) => thread.id === threadId);
    if (!info) throw new Error("Missing thread");
    if (route === "/threads/transfer") {
      const { target } = z.object({ target: id }).parse(input);
      if (!config.peer || config.peer.id !== target) throw new Error("No such peer");
      const bundle = this.#store.prepare(threadId, target);
      const ack = await Effect.runPromise(exchange(config.peer, "accept", bundle, this.#stop.signal));
      z.object({ id: z.literal(threadId), owner: z.literal(target), epoch: z.literal(bundle.thread.epoch + 1) }).parse(
        ack,
      );
      this.#store.confirm(threadId, target, bundle.ticket);
      this.#tick();
      return OK;
    }
    if (info.owner !== machineId || info.status === "moved") throw new Error("Not owner");
    if (route === "/threads/history") return { entries: this.#store.history(threadId) };
    if (route !== "/threads/send") throw new Error("Unknown operation");
    const { requestId, text } = z.object({ requestId: id, text: clean(64000) }).parse(input);
    const agent = agents.find((a) => a.id === info.agentId);
    if (!agent) throw new Error("Missing agent");
    const workspace = this.#store.workspace(threadId);
    if (!this.#store.begin(threadId, requestId, text)) return OK;
    const turn = Effect.runPromise(localTurn(workspace, agent, this.#store.history(threadId), this.#stop.signal))
      .catch(() => sourceText("status.host.peer.TurnFailed"))
      .then((reply) => {
        if (this.#stop.signal.aborted) return;
        this.#store.finish(threadId, requestId, reply);
        this.#tick();
      });
    this.#turns.add(turn);
    void turn.finally(() => this.#turns.delete(turn)).catch(() => {});
    return OK;
  }
}
