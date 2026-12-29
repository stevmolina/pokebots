// A stalled account connection must not block session start. The directory keeps the first
// request for its full budget and, after about 3 seconds, sends the same read on a second
// transport. This script runs the real directory client against a local account server.
// Each transport opens its own socket, so a silent first socket cannot answer for the second.
//
// Run: bun scripts/fresh-connection-retry-e2e.ts
// Writes .openbot-build/fresh-connection-retry/report.json.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { sourceText } from "@pokebots/i18n/source";
import { createOpenBotLogger } from "@pokebots/logging";
import { runTeamEffect } from "@pokebots/team-client";
import { RemoteDirectoryError, RemoteTeamDirectoryClient } from "@pokebots/team-client/remote-directory";
import {
  createRemoteConnectionRecovery,
  REMOTE_RETRY_COOLDOWN_MS,
  REMOTE_RETRY_INTERVAL_MS,
  REMOTE_RETRY_LIMIT,
} from "@pokebots/team-client/remote-recovery";
import { Effect } from "effect";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, ".openbot-build", "fresh-connection-retry");
const TOKEN = "directory-retry-token";
const HOST = "host-1";
const SIGNAL_URL = "ws://127.0.0.1/signal";

type Lane = "pooled" | "fresh";
type Kind = "session" | "ticket" | "write";
interface LanePlan {
  /** hang keeps the socket open. drop closes it. answer sends the account body. */
  mode: "hang" | "drop" | "answer";
  delayMs: number;
  authStatus?: 401 | 403;
}
interface Plans {
  session: Record<Lane, LanePlan>;
  ticket: Record<Lane, LanePlan>;
  write: Record<Lane, LanePlan>;
}
interface Trace {
  lane: Lane;
  kind: Kind;
  method: string;
  path: string;
  port: number;
  authorized: boolean;
  at: number;
  closed: boolean;
}

const answer = (delayMs = 0): LanePlan => ({ mode: "answer", delayMs });
const hang = (): LanePlan => ({ mode: "hang", delayMs: 0 });
const drop = (): LanePlan => ({ mode: "drop", delayMs: 0 });
const auth = (delayMs: number, authStatus: 401 | 403): LanePlan => ({ mode: "answer", delayMs, authStatus });

function plans(
  session: Record<Lane, LanePlan>,
  ticket = { pooled: answer(), fresh: answer() },
  write = { pooled: answer(), fresh: answer() },
): Plans {
  return { session, ticket, write };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveWait) => setTimeout(resolveWait, ms));
}

function isAccountBody(value: unknown): value is { hostId?: unknown; clientPublicKey?: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function accountBody(text: string): { hostId?: unknown; clientPublicKey?: unknown } {
  if (!text) return {};
  const value = JSON.parse(text);
  if (!isAccountBody(value)) return {};
  return { hostId: value.hostId, clientPublicKey: value.clientPublicKey };
}

function kindOf(path: string): Kind {
  if (path.endsWith("/ticket")) return "ticket";
  if (path.endsWith("/end") || path.includes("/members/")) return "write";
  return "session";
}

class AccountServer {
  readonly #sockets = new Set<IncomingMessage>();
  #plans: Plans = plans({ pooled: answer(), fresh: answer() });
  #sessions = new Map<string, string>();
  #trace: Trace[] = [];
  #ends = 0;
  #tickets = 0;
  readonly #server = createServer((req, res) => {
    void this.#handle(req, res);
  });
  port = 0;

  start(): Promise<void> {
    return new Promise((resolveListen, rejectListen) => {
      this.#server.once("error", rejectListen);
      this.#server.listen(0, "127.0.0.1", () => {
        const address = this.#server.address();
        if (!address || typeof address === "string") {
          rejectListen(new Error("The account server did not bind."));
          return;
        }
        this.port = address.port;
        resolveListen();
      });
    });
  }

  stop(): Promise<void> {
    this.reset();
    return new Promise((resolveClose) => this.#server.close(() => resolveClose()));
  }

  reset(): void {
    for (const req of this.#sockets) req.destroy();
    this.#sockets.clear();
    this.#sessions.clear();
    this.#trace = [];
    this.#ends = 0;
    this.#tickets = 0;
  }

  use(next: Plans): void {
    this.reset();
    this.#plans = next;
  }

  get activeSessions(): number {
    return this.#sessions.size;
  }

  get ends(): number {
    return this.#ends;
  }

  get tickets(): number {
    return this.#tickets;
  }

  get trace(): readonly Trace[] {
    return this.#trace;
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = req.url ?? "/";
    const lane = req.headers["x-lane"] === "fresh" ? "fresh" : "pooled";
    const kind = kindOf(path);
    const chunks: Buffer[] = [];
    const text = await new Promise<string>((resolveBody, rejectBody) => {
      req.on("data", (chunk: Buffer | string) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
      req.on("error", () => rejectBody(new Error("The account request body failed.")));
    });
    const body = accountBody(text);
    const header = req.headers.authorization;
    const row: Trace = {
      lane,
      kind,
      method: req.method ?? "GET",
      path,
      port: req.socket.remotePort ?? 0,
      authorized:
        typeof header === "string" && header.startsWith("Bearer ") && header.slice("Bearer ".length) === TOKEN,
      at: Date.now(),
      closed: false,
    };
    this.#trace.push(row);
    const markClosed = () => {
      row.closed = true;
      this.#sockets.delete(req);
    };
    // Bun destroys the socket without the `close` or `aborted` events. Watch the socket.
    const watch = setInterval(() => {
      if (req.aborted || req.socket.destroyed) markClosed();
      if (row.closed || res.writableEnded) clearInterval(watch);
    }, 15);
    req.on("aborted", markClosed);
    req.on("close", markClosed);
    if (path.endsWith("/end")) this.#ends += 1;
    const plan = this.#plans[kind][lane];
    if (plan.mode === "drop") {
      req.destroy();
      return;
    }
    if (plan.mode === "hang") {
      this.#sockets.add(req);
      // Two silent creates leave one row. A hang beside an answer commits only if that answer is sent.
      if (this.#silentPair(kind, lane)) this.#commit(path, body, plan);
      return;
    }
    await sleep(plan.delayMs);
    // Bun sets `destroyed` once the body is complete. `aborted` is the client going away.
    if (res.writableEnded || req.aborted || req.socket.destroyed) return;
    const payload = this.#commit(path, body, plan);
    const raw = JSON.stringify(payload);
    res.writeHead(plan.authStatus ?? 200, {
      "content-type": "application/json",
      "content-length": Buffer.byteLength(raw),
    });
    res.end(raw);
  }

  /** Both lanes of this call stay open, so the account service has accepted one create. */
  #silentPair(kind: Kind, lane: Lane): boolean {
    const other = lane === "pooled" ? "fresh" : "pooled";
    const sibling = this.#plans[kind][other];
    return sibling.mode === "hang" && sibling.authStatus === undefined;
  }

  #commit(path: string, body: { hostId?: unknown; clientPublicKey?: unknown }, plan: LanePlan): unknown {
    if (plan.authStatus) {
      return { error: { code: "session_inactive", message: "The account session has ended." } };
    }
    if (path.endsWith("/ticket")) {
      this.#tickets += 1;
      return { ticket: `ticket-${this.#tickets}`, expiresAt: Date.now() + 180_000, signalUrl: SIGNAL_URL };
    }
    if (!path.endsWith("/sessions/") && !path.endsWith("/sessions")) return {};
    const hostId = typeof body.hostId === "string" ? body.hostId : HOST;
    let sessionId = this.#sessions.get(hostId);
    if (!sessionId) {
      sessionId = `session-${this.#sessions.size + 1}`;
      this.#sessions.set(hostId, sessionId);
    }
    const session = { sessionId, hostId, expiresAt: Date.now() + 3_600_000 };
    if (typeof body.clientPublicKey !== "string") return session;
    this.#tickets += 1;
    return {
      ...session,
      ticket: { ticket: `ticket-${this.#tickets}`, expiresAt: Date.now() + 180_000, signalUrl: SIGNAL_URL },
    };
  }
}

function transport(lane: Lane, base: string): typeof fetch {
  return (input, init) =>
    new Promise((resolveResponse, rejectResponse) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const headers = new Headers(init?.headers);
      headers.set("x-lane", lane);
      const req = httpRequest(
        {
          hostname: url.hostname,
          port: url.port,
          path: `${url.pathname}${url.search}`,
          method: init?.method ?? "GET",
          headers: Object.fromEntries(headers),
          agent: false,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => {
            const responseHeaders = new Headers();
            for (const [key, value] of Object.entries(res.headers)) {
              if (typeof value === "string") responseHeaders.set(key, value);
              else if (Array.isArray(value)) for (const item of value) responseHeaders.append(key, item);
            }
            resolveResponse(
              new Response(Buffer.concat(chunks), { status: res.statusCode ?? 500, headers: responseHeaders }),
            );
          });
        },
      );
      const abort = () => {
        req.destroy();
        req.socket?.destroy();
        rejectResponse(Object.assign(new Error("The request was canceled."), { name: "AbortError" }));
      };
      if (init?.signal?.aborted) {
        abort();
        return;
      }
      init?.signal?.addEventListener("abort", abort, { once: true });
      req.on("error", () => {
        if (init?.signal?.aborted) abort();
        else rejectResponse(new Error("The account service could not be reached."));
      });
      if (typeof init?.body === "string") req.end(init.body);
      else req.end();
      void base;
    });
}

type FreshRetry = (rescued: boolean) => void;

function directory(base: string, pooled: typeof fetch, fresh: typeof fetch | undefined): RemoteTeamDirectoryClient {
  return new RemoteTeamDirectoryClient({
    apiUrl: base,
    token: TOKEN,
    fetch: pooled,
    ...(fresh ? { freshFetch: fresh } : {}),
    verifyHostKeySignature: () => Effect.succeed(false),
  });
}

function startSession(client: RemoteTeamDirectoryClient, onFreshRetry?: FreshRetry, signal?: AbortSignal) {
  return runTeamEffect(client.startSession(HOST, onFreshRetry), signal);
}

function createBootstrap(
  client: RemoteTeamDirectoryClient,
  existingSessionId: string | null,
  onFreshRetry?: FreshRetry,
) {
  return runTeamEffect(client.createBootstrap(HOST, "client-key", existingSessionId, onFreshRetry));
}

function failureOf(error: unknown): { message: string; reference: string | null; status: number | null } {
  if (error instanceof RemoteDirectoryError)
    return { message: error.message, reference: error.reference, status: error.status };
  if (error instanceof Error) {
    const reference =
      "reference" in error && (typeof error.reference === "string" || error.reference === null)
        ? error.reference
        : null;
    return { message: error.message, reference, status: null };
  }
  throw error;
}

function ports(trace: readonly Trace[]): number[] {
  return [...new Set(trace.map((row) => row.port))];
}

async function retryGaps(): Promise<{ immediateMs: number; secondWaitMs: number }> {
  let calls = 0;
  const starts: number[] = [];
  const recovery = createRemoteConnectionRecovery(
    async () => {
      calls += 1;
      starts.push(Date.now());
      if (calls < 3) throw Object.assign(new Error("down"), { reference: "test/down" });
    },
    () => undefined,
  );
  recovery.setActive(true);
  const deadline = Date.now() + 8_000;
  while (calls < 3 && Date.now() < deadline) await sleep(20);
  recovery.dispose();
  assert.equal(calls, 3);
  const first = starts[0];
  const second = starts[1];
  const third = starts[2];
  assert.ok(first !== undefined && second !== undefined && third !== undefined);
  return { immediateMs: second - first, secondWaitMs: third - second };
}

const account = new AccountServer();
await account.start();
const base = `http://127.0.0.1:${account.port}`;
interface CheckDetail {
  sessionId?: string;
  activeSessions?: number;
  rescued?: boolean;
  ms?: number;
  status?: number | null;
  freshRequests?: number;
  requests?: number;
  ticketsMinted?: number;
  ends?: number;
  sessionPosts?: number;
  closed?: number;
  immediateMs?: number;
  secondWaitMs?: number;
}

interface AttemptReport extends CheckDetail {
  name: string;
  ms: number;
}

const results: AttemptReport[] = [];

async function check(name: string, run: () => Promise<CheckDetail>): Promise<void> {
  const started = Date.now();
  const detail = await run();
  const row = { name, ms: Date.now() - started, ...detail };
  assert.equal(JSON.stringify(row).includes(TOKEN), false);
  results.push(row);
}

try {
  await check("silent pooled connection loses to a fresh one", async () => {
    account.use(plans({ pooled: hang(), fresh: answer() }));
    const events: boolean[] = [];
    const client = directory(base, transport("pooled", base), transport("fresh", base));
    const started = Date.now();
    const sessionId = await startSession(client, (rescued) => events.push(rescued));
    const ms = Date.now() - started;
    assert.equal(sessionId, "session-1");
    assert.equal(account.activeSessions, 1);
    assert.equal(account.ends, 0);
    assert.equal(account.tickets, 0);
    assert.deepEqual(events, [true]);
    assert.ok(ms >= 2_500 && ms < 8_000, `rescued start took ${ms} ms`);
    const seen = account.trace;
    assert.equal(seen.filter((row) => row.lane === "fresh").length, 1);
    assert.ok(seen.every((row) => row.authorized));
    assert.ok(ports(seen).length >= 2, "the fresh request reused the silent socket");
    const freshAt = seen.find((row) => row.lane === "fresh")?.at ?? 0;
    const pooledAt = seen.find((row) => row.lane === "pooled")?.at ?? 0;
    assert.ok(freshAt - pooledAt >= 2_500 && freshAt - pooledAt <= 5_000);
    const closedBy = Date.now() + 500;
    while (!seen.find((row) => row.lane === "pooled")?.closed && Date.now() < closedBy) await sleep(20);
    assert.equal(account.activeSessions, 1);
    assert.equal(seen.find((row) => row.lane === "pooled")?.closed, true);
    return { sessionId, activeSessions: account.activeSessions, rescued: events[0] === true, ms };
  });

  await check("a fast answer does not open a second connection", async () => {
    account.use(plans({ pooled: answer(), fresh: answer() }));
    const events: boolean[] = [];
    const client = directory(base, transport("pooled", base), transport("fresh", base));
    const sessionId = await startSession(client, (rescued) => events.push(rescued));
    assert.equal(sessionId, "session-1");
    assert.deepEqual(events, []);
    assert.equal(account.trace.filter((row) => row.lane === "fresh").length, 0);
    assert.equal(account.activeSessions, 1);
    return { freshRequests: 0 };
  });

  await check("a fast auth error is kept and not sent again", async () => {
    account.use(plans({ pooled: auth(0, 401), fresh: answer() }));
    const events: boolean[] = [];
    const client = directory(base, transport("pooled", base), transport("fresh", base));
    const error = await startSession(client, (rescued) => events.push(rescued)).then(
      () => {
        throw new Error("The auth error was ignored.");
      },
      (caught: unknown) => failureOf(caught),
    );
    assert.equal(error.status, 401);
    assert.equal(error.message, sourceText("error.remote.accountSessionInactive"));
    assert.deepEqual(events, []);
    assert.equal(account.trace.filter((row) => row.lane === "fresh").length, 0);
    assert.equal(account.activeSessions, 0);
    return { status: error.status };
  });

  await check("a slow working original beats a failed fresh connection", async () => {
    account.use(plans({ pooled: answer(4_000), fresh: drop() }));
    const events: boolean[] = [];
    const client = directory(base, transport("pooled", base), transport("fresh", base));
    const started = Date.now();
    const sessionId = await startSession(client, (rescued) => events.push(rescued));
    const ms = Date.now() - started;
    assert.equal(sessionId, "session-1");
    assert.deepEqual(events, [false]);
    assert.equal(account.activeSessions, 1);
    assert.equal(account.ends, 0);
    assert.ok(ms >= 3_500 && ms < 7_000, `slow original took ${ms} ms`);
    assert.equal(account.trace.filter((row) => row.lane === "fresh").length, 1);
    return { sessionId, rescued: false, ms };
  });

  await check("a slow working original beats a slower fresh connection", async () => {
    account.use(plans({ pooled: answer(4_000), fresh: answer(7_000) }));
    const events: boolean[] = [];
    const client = directory(base, transport("pooled", base), transport("fresh", base));
    const started = Date.now();
    const sessionId = await startSession(client, (rescued) => events.push(rescued));
    const ms = Date.now() - started;
    assert.equal(sessionId, "session-1");
    assert.deepEqual(events, [false]);
    assert.equal(account.activeSessions, 1);
    assert.ok(ms < 6_000, `the slower fresh connection was kept: ${ms} ms`);
    await sleep(100);
    assert.equal(account.trace.find((row) => row.lane === "fresh")?.closed, true);
    return { sessionId, ms };
  });

  await check("an auth error on the original wins over a later fresh success", async () => {
    account.use(plans({ pooled: auth(3_500, 403), fresh: answer(6_000) }));
    const events: boolean[] = [];
    const client = directory(base, transport("pooled", base), transport("fresh", base));
    const error = await startSession(client, (rescued) => events.push(rescued)).then(
      () => {
        throw new Error("The fresh success hid the auth error.");
      },
      (caught: unknown) => failureOf(caught),
    );
    assert.equal(error.status, 403);
    assert.deepEqual(events, [false]);
    assert.equal(account.activeSessions, 0);
    await sleep(100);
    assert.equal(account.trace.find((row) => row.lane === "fresh")?.closed, true);
    return { status: error.status };
  });

  await check("an auth error on the fresh connection is kept", async () => {
    account.use(plans({ pooled: hang(), fresh: auth(0, 401) }));
    const events: boolean[] = [];
    const client = directory(base, transport("pooled", base), transport("fresh", base));
    const started = Date.now();
    const error = await startSession(client, (rescued) => events.push(rescued)).then(
      () => {
        throw new Error("The fresh auth error became a timeout.");
      },
      (caught: unknown) => failureOf(caught),
    );
    const ms = Date.now() - started;
    assert.equal(error.status, 401);
    assert.deepEqual(events, [true]);
    assert.ok(ms < 8_000, `auth from the fresh connection took ${ms} ms`);
    assert.equal(account.activeSessions, 0);
    return { status: error.status, ms };
  });

  await check("a slow write is not sent again", async () => {
    account.use(plans({ pooled: hang(), fresh: answer() }, undefined, { pooled: answer(4_000), fresh: answer() }));
    const client = directory(base, transport("pooled", base), transport("fresh", base));
    await runTeamEffect(client.leaveHost(HOST, "member-1"));
    assert.equal(account.trace.length, 1);
    assert.equal(account.trace[0]?.lane, "pooled");
    assert.equal(account.trace[0]?.kind, "write");
    assert.equal(account.activeSessions, 0);
    return { requests: account.trace.length };
  });

  await check("bootstrap keeps one session when the fresh connection wins", async () => {
    account.use(plans({ pooled: hang(), fresh: answer() }));
    const events: boolean[] = [];
    const client = directory(base, transport("pooled", base), transport("fresh", base));
    const bootstrap = await createBootstrap(client, null, (rescued) => events.push(rescued));
    assert.equal(bootstrap.sessionId, "session-1");
    assert.equal(bootstrap.signalUrl, SIGNAL_URL);
    assert.equal(typeof bootstrap.ticket, "string");
    assert.equal(account.activeSessions, 1);
    assert.equal(account.ends, 0);
    assert.deepEqual(events, [true]);
    assert.equal(account.trace.filter((row) => row.kind === "session").length, 2);
    assert.equal(account.trace.filter((row) => row.kind === "ticket").length, 0);
    return { activeSessions: 1, ends: 0, ticketsMinted: account.tickets };
  });

  await check("an existing session ticket does not create another session", async () => {
    account.use(plans({ pooled: answer(), fresh: answer() }, { pooled: hang(), fresh: answer() }));
    const events: boolean[] = [];
    const client = directory(base, transport("pooled", base), transport("fresh", base));
    const bootstrap = await createBootstrap(client, "session-kept", (rescued) => events.push(rescued));
    assert.equal(bootstrap.sessionId, "session-kept");
    assert.deepEqual(events, [true]);
    assert.equal(account.trace.filter((row) => row.kind === "session").length, 0);
    assert.equal(account.activeSessions, 0);
    assert.equal(account.ends, 0);
    return { sessionPosts: 0 };
  });

  await check("interruption closes both connections", async () => {
    account.use(plans({ pooled: hang(), fresh: hang() }));
    const client = directory(base, transport("pooled", base), transport("fresh", base));
    const stop = new AbortController();
    const running = startSession(client, undefined, stop.signal).catch((error: unknown) => error);
    const deadline = Date.now() + 6_000;
    while (account.trace.filter((row) => row.lane === "fresh").length < 1 && Date.now() < deadline) await sleep(20);
    assert.equal(account.trace.filter((row) => row.lane === "pooled").length, 1);
    assert.equal(account.trace.filter((row) => row.lane === "fresh").length, 1);
    stop.abort();
    await running;
    await sleep(200);
    assert.equal(account.trace.filter((row) => !row.closed).length, 0);
    assert.equal(account.ends, 0);
    assert.equal(account.activeSessions, 1);
    return { closed: account.trace.length };
  });

  await check("the original request keeps its 15 second budget", async () => {
    account.use(plans({ pooled: hang(), fresh: hang() }));
    const events: boolean[] = [];
    const client = directory(base, transport("pooled", base), transport("fresh", base));
    const started = Date.now();
    const error = await startSession(client, (rescued) => events.push(rescued)).then(
      () => {
        throw new Error("Two silent connections succeeded.");
      },
      (caught: unknown) => failureOf(caught),
    );
    const ms = Date.now() - started;
    assert.equal(error.message, sourceText("error.remote.directoryTimeout"));
    assert.equal(error.reference, "timeout/directory");
    assert.deepEqual(events, [false]);
    assert.ok(ms >= 14_000 && ms <= 18_000, `budget ended at ${ms} ms`);
    assert.equal(account.trace.filter((row) => row.lane === "fresh").length, 1);
    assert.equal(account.activeSessions, 1);
    assert.equal(account.ends, 0);
    return { ms, activeSessions: account.activeSessions };
  });

  await check("without a fresh transport the first request still waits 15 seconds", async () => {
    account.use(plans({ pooled: hang(), fresh: answer() }));
    const client = directory(base, transport("pooled", base), undefined);
    const started = Date.now();
    const error = await startSession(client).then(
      () => {
        throw new Error("A missing fresh transport still answered.");
      },
      (caught: unknown) => failureOf(caught),
    );
    const ms = Date.now() - started;
    assert.equal(error.reference, "timeout/directory");
    assert.ok(ms >= 14_000 && ms <= 18_000, `fallback budget ended at ${ms} ms`);
    assert.equal(account.trace.filter((row) => row.lane === "fresh").length, 0);
    assert.equal(account.trace.length, 1);
    return { ms, requests: 1 };
  });

  await check("later recovery waits are shorter and the first retry stays immediate", async () => {
    assert.equal(REMOTE_RETRY_INTERVAL_MS, 2_000);
    assert.equal(REMOTE_RETRY_LIMIT, 5);
    assert.equal(REMOTE_RETRY_COOLDOWN_MS, 30_000);
    const gaps = await retryGaps();
    assert.ok(gaps.immediateMs < 500, `first retry waited ${gaps.immediateMs} ms`);
    assert.ok(gaps.secondWaitMs >= 1_600 && gaps.secondWaitMs < 3_800, `second wait was ${gaps.secondWaitMs} ms`);
    return gaps;
  });

  mkdirSync(OUT, { recursive: true });
  const path = resolve(OUT, "report.json");
  writeFileSync(path, `${JSON.stringify({ results }, null, 2)}\n`);
  createOpenBotLogger("fresh-connection-retry-e2e").info(`fresh connection retry e2e ok, wrote ${path}`);
} finally {
  await account.stop();
}
