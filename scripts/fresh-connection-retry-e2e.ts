// Run with bun scripts/fresh-connection-retry-e2e.ts.
// Warm a real HTTP socket, then withhold its next reply. Only another socket can rescue it.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { Socket } from "node:net";
import { resolve } from "node:path";
import { createPokebotsLogger } from "@pokebots/logging";
import { runTeamEffect } from "@pokebots/team-client";
import { RemoteDirectoryError, RemoteTeamDirectoryClient } from "@pokebots/team-client/remote-directory";
import { createRemoteConnectionRecovery } from "@pokebots/team-client/remote-recovery";
import { Effect } from "effect";

const out = resolve(import.meta.dirname, "../.openbot-build/fresh-connection-retry");
const results: object[] = [];
const ticket = { ticket: "fixture", signalUrl: "wss://example.test", expiresAt: Date.now() + 180_000 };
type Reply = "hang" | "partial" | "drop" | "invalid" | 401 | 503 | number;

async function check(
  name: string,
  primary: Reply,
  retry: Reply | null,
  expected: "primary" | "fresh" | "denied" | "timeout" | "cancel" | "create" | "write",
) {
  let warmed: Socket | undefined;
  let creates = 0;
  let writes = 0;
  let reused = false;
  const requests: Socket[] = [];
  const observed: boolean[] = [];
  const second = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const server = createServer((request, response) => {
    request.resume();
    if (request.url === "/warm") {
      warmed = request.socket;
      response.end("ok");
      return;
    }
    const index = requests.length;
    requests.push(request.socket);
    if (!index) reused = request.socket === warmed;
    if (index === 1) second.resolve();
    request.socket.once("close", () => {
      if (requests.every((socket) => socket.destroyed)) closed.resolve();
    });
    const create = request.url === "/v2/remote/sessions/";
    if (create) creates++;
    else if (!request.url?.endsWith("/ticket")) writes++;
    const reply = index === 0 ? primary : retry;
    if (reply === "hang" || reply === null) return;
    if (reply === "partial") {
      response.writeHead(200, { "content-type": "application/json" });
      response.write("{");
      return;
    }
    if (reply === "drop") return request.socket.destroy();
    if (reply === "invalid") return response.end("invalid");
    if (reply === 401 || reply === 503) {
      response.writeHead(reply);
      response.end(JSON.stringify({ error: { code: "session_inactive" } }));
      return;
    }
    const answer = () =>
      response.end(
        JSON.stringify(
          create ? { sessionId: "created", hostId: "host", expiresAt: Date.now() + 60_000, ticket } : ticket,
        ),
      );
    if (reply) timers.add(setTimeout(answer, reply));
    else answer();
  });
  await new Promise<void>((ready, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", ready);
  });
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const apiUrl = `http://127.0.0.1:${address.port}`;
    const client = new RemoteTeamDirectoryClient({
      apiUrl,
      token: "fixture",
      fetch,
      ...(retry === null ? {} : { freshFetch: fetch }),
      verifyHostKeySignature: () => Effect.succeed(false),
    });
    await (await fetch(`${apiUrl}/warm`)).text();
    const started = Date.now();
    const stop = new AbortController();
    const running =
      expected === "write"
        ? runTeamEffect(client.leaveHost("host", "member"))
        : runTeamEffect(
            client.createBootstrap("host", "key", expected === "create" ? null : "kept", (rescued) =>
              observed.push(rescued),
            ),
            stop.signal,
          );
    if (expected === "cancel") {
      await Promise.race([second.promise, running]);
      stop.abort();
      await assert.rejects(running);
      await Promise.race([
        closed.promise,
        new Promise<void>((_, reject) => {
          timers.add(setTimeout(() => reject(new Error("Sockets stayed open")), 2000));
        }),
      ]);
    } else if (expected === "denied") {
      await assert.rejects(running, (error: unknown) => error instanceof RemoteDirectoryError && error.status === 401);
    } else if (expected === "timeout") {
      await assert.rejects(
        running,
        (error: unknown) => error instanceof Error && "reference" in error && error.reference === "timeout/directory",
      );
      assert.ok(Date.now() - started >= 14_000);
    } else {
      const result = await running;
      if (expected !== "write") {
        assert.ok(result);
        assert.equal(result.sessionId, expected === "create" ? "created" : "kept");
        assert.equal(result.ticket, ticket.ticket);
      }
    }
    const ms = Date.now() - started;
    const raced = retry !== null && expected !== "create" && expected !== "write" && primary !== 0 && primary !== 401;
    assert.equal(requests.length, raced ? 2 : 1);
    assert.equal(creates, expected === "create" ? 1 : 0);
    assert.equal(writes, expected === "write" ? 1 : 0);
    if (raced) {
      assert.ok(reused);
      assert.notEqual(requests[0], requests[1]);
      assert.ok(ms >= 2_500);
    }
    if (expected === "fresh") assert.ok(ms < 8_000);
    if (expected !== "cancel") assert.deepEqual(observed, raced ? [expected === "fresh"] : []);
    results.push({ name, ms, requests: requests.length, reused, creates, writes, rescued: observed[0] });
  } finally {
    for (const timer of timers) clearTimeout(timer);
    server.closeAllConnections();
    server.close();
  }
}

await check("silent pooled connection", "hang", 0, "fresh");
await check("partial body", "partial", 0, "fresh");
await check("fast ticket", 0, 0, "primary");
await check("fast refusal", 401, 0, "denied");
await check("fresh refusal", "hang", 401, "denied");
await check("slow working original", 4000, "drop", "primary");
await check("malformed fresh response", 4000, "invalid", "primary");
await check("slower fresh connection", 4000, 7000, "primary");
await check("one session creation", 4000, 0, "create");
await check("one membership change", 4000, 0, "write");
await check("interrupt both", "hang", "hang", "cancel");
await check("shared deadline", "hang", "hang", "timeout");
await check("older client", "hang", null, "timeout");

const starts: number[] = [];
const online = Promise.withResolvers<void>();
const recovery = createRemoteConnectionRecovery(
  async () => {
    starts.push(Date.now());
    if (starts.length < 3) throw new Error("offline");
  },
  () => undefined,
  (status) => {
    if (status.phase === "online") online.resolve();
  },
);
try {
  recovery.setActive(true);
  await online.promise;
  const [first, second, third] = starts;
  assert.ok(first !== undefined && second !== undefined && third !== undefined);
  assert.ok(second - first < 500);
  assert.ok(third - second >= 900 && third - second < 2500);
  results.push({ name: "recovery", immediateMs: second - first, secondWaitMs: third - second });
} finally {
  recovery.dispose();
}
mkdirSync(out, { recursive: true });
writeFileSync(resolve(out, "report.json"), JSON.stringify({ results }, null, 2));
createPokebotsLogger("fresh-connection-retry-e2e").info("All account retry cases passed.");
