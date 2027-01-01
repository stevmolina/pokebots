// Drives the real `ApnsRelaySender` over `createApnsFetch` against a local mock HTTP/2 server
// (zero real pushes to Apple) and captures the real `installSelfHostedLogging` output from a child
// Bun process. Verifies:
// - 4-registration fanout (2 production + 2 development) with mixed 200, 400 TopicDisallowed,
//   400 BadDeviceToken, and 410 Unregistered responses;
// - 403 BadEnvironmentKeyInToken is logged verbatim as an allowlisted reason;
// - unknown arbitrary Apple reason string mapped to fixed category `unknown` with no secret leak;
// - 403 InvalidProviderToken clears cached JWT and logs allowlisted reason;
// - transport abort/disconnect logs `status=unavailable reason=transport_error` with no raw error;
// - Live Activity update emits no alert log line;
// - `createApnsFetch` preserves response body & status (including across harmless GOAWAY),
//   aborts cleanly on AbortSignal, blocks non-APNs origins, and caps response size.
// `bun run test:apns-diagnostics`. Writes .openbot-build/apns-diagnostics-e2e.json.
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { type ClientHttp2Session, connect, createServer, type Http2ServerResponse } from "node:http2";
import { resolve } from "node:path";
import type { LiveActivityRelayPush } from "@pokebots/contracts/live-activity-relay";
import type { NotificationRelayPush } from "@pokebots/contracts/notification-relay";
import { Effect } from "effect";
import { createApnsFetch } from "../src/self-hosted/apns-fetch";
import { installSelfHostedLogging } from "../src/self-hosted/logging";
import { type ApnsConfig, ApnsRelaySender } from "../src/server/live-activity-relay";

const OUT = resolve(import.meta.dirname, "../../../.openbot-build/apns-diagnostics-e2e.json");
const DEVICE_TOKEN_PROD_1 = "1111111111111111111111111111111111111111111111111111111111111111";
const DEVICE_TOKEN_PROD_2 = "2222222222222222222222222222222222222222222222222222222222222222";
const DEVICE_TOKEN_DEV_1 = "3333333333333333333333333333333333333333333333333333333333333333";
const DEVICE_TOKEN_DEV_2 = "4444444444444444444444444444444444444444444444444444444444444444";
const SESSION_ID = "session-e2e-secret-99";
const SEALED_BYTES = "U2VhbGVkRTJFQnl0ZXNTZWNyZXQ";
const SECRET_MARKER = "secret-marker-must-never-appear";
const TEST_KEY_ID = "E2EKEYID01";
const TEST_TEAM_ID = "E2ETEAM001";
const TEST_TOPIC = "com.example.e2e.mobile";

interface MockResponse {
  status: number;
  body?: string;
  destroyStream?: boolean;
  goawayBeforeResponse?: boolean;
  holdOpen?: boolean;
  resetSocketAfterEnd?: boolean;
  resetSocketOnClose?: boolean;
}

if (process.argv[2] === "run-child") {
  installSelfHostedLogging();
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const config: ApnsConfig = {
    privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    keyId: TEST_KEY_ID,
    teamId: TEST_TEAM_ID,
    topic: TEST_TOPIC,
  };

  const queue: MockResponse[] = [
    // 4-registration fanout: 2 production + 2 old development
    { status: 200 },
    { status: 400, body: JSON.stringify({ reason: "TopicDisallowed" }) },
    { status: 400, body: JSON.stringify({ reason: "BadDeviceToken" }) },
    { status: 410, body: JSON.stringify({ reason: "Unregistered", timestamp: 1_767_045_297 }) },
    // 403 BadEnvironmentKeyInToken allowlisted reason
    { status: 403, body: JSON.stringify({ reason: "BadEnvironmentKeyInToken" }) },
    // Unknown reason carrying arbitrary secret text
    { status: 400, body: JSON.stringify({ reason: `CustomLeak:${SECRET_MARKER}:${DEVICE_TOKEN_PROD_1}` }) },
    // Provider token invalidation + retry
    { status: 403, body: JSON.stringify({ reason: "InvalidProviderToken" }) },
    { status: 200 },
    // Transport stream abort
    { status: 200, destroyStream: true },
    // Live activity push (must not log)
    { status: 400, body: JSON.stringify({ reason: "TopicDisallowed" }) },
    // Direct createApnsFetch response-body preservation check
    { status: 400, body: JSON.stringify({ reason: "BadTopic" }) },
    // Harmless GOAWAY with an outstanding stream still resolves the response
    { status: 200, body: JSON.stringify({ reason: "ok" }), goawayBeforeResponse: true },
    // Mid-flight AbortSignal cancellation while stream stays open + TCP reset on close
    { status: 200, holdOpen: true, resetSocketOnClose: true },
    // Oversized body check (> 16 KiB)
    { status: 400, body: "x".repeat(20 * 1024) },
    // Immediate TCP RST after 200 response (verifies no uncaught ECONNRESET during teardown)
    { status: 200, body: "ok", resetSocketAfterEnd: true },
  ];

  const receivedHeaders: Array<{ path: string; pushType: string; topic: string; auth: string }> = [];
  const heldResponses: Http2ServerResponse[] = [];
  let heldReadyResolve: (() => void) | null = null;
  const heldReady = new Promise<void>((resolveReady) => {
    heldReadyResolve = resolveReady;
  });

  const server = createServer((req, res) => {
    receivedHeaders.push({
      path: String(req.headers[":path"] ?? ""),
      pushType: String(req.headers["apns-push-type"] ?? ""),
      topic: String(req.headers["apns-topic"] ?? ""),
      auth: String(req.headers.authorization ?? ""),
    });
    const next = queue.shift();
    if (!next) {
      res.writeHead(500);
      res.end();
      return;
    }
    if (next.destroyStream) {
      res.stream.close(0x8);
      return;
    }
    if (next.holdOpen) {
      heldResponses.push(res);
      res.writeHead(200, { "content-type": "application/json" });
      if (next.resetSocketOnClose) {
        req.stream.once("close", () => {
          req.stream.session?.socket?.resetAndDestroy();
        });
      }
      heldReadyResolve?.();
      return;
    }
    if (next.goawayBeforeResponse) {
      req.stream.session?.goaway(0, req.stream.id ?? 1);
    }
    res.writeHead(next.status, { "content-type": "application/json" });
    res.end(next.body ?? "");
    if (next.resetSocketAfterEnd) {
      req.stream.session?.socket?.resetAndDestroy();
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  assert(address && typeof address === "object");

  const requestedOrigins: string[] = [];
  const clientSessions: Array<{ session: ClientHttp2Session; closed: Promise<void> }> = [];
  const apnsFetch = createApnsFetch((authority) => {
    requestedOrigins.push(authority);
    const session = connect(`http://127.0.0.1:${address.port}`);
    const closed = session.closed
      ? Promise.resolve()
      : new Promise<void>((done) => session.once("close", () => done()));
    clientSessions.push({ session, closed });
    return session;
  });

  let nowMs = 1_767_045_297_000;
  const sender = new ApnsRelaySender(config, apnsFetch, () => nowMs);
  const notification = (token: string, environment: "production" | "development"): NotificationRelayPush => ({
    token,
    environment,
    sessionId: SESSION_ID,
    sealed: SEALED_BYTES,
    sound: "default",
    timestamp: 1_767_045_297,
  });
  const liveActivity: LiveActivityRelayPush = {
    token: DEVICE_TOKEN_PROD_1,
    environment: "production",
    event: "update",
    sealed: SEALED_BYTES,
    timestamp: 1_767_045_297,
    staleAt: 1_767_048_897,
    priority: 10,
    alert: null,
  };

  try {
    const fanout = [
      await Effect.runPromise(sender.sendNotification(notification(DEVICE_TOKEN_PROD_1, "production"))),
      await Effect.runPromise(sender.sendNotification(notification(DEVICE_TOKEN_PROD_2, "production"))),
      await Effect.runPromise(sender.sendNotification(notification(DEVICE_TOKEN_DEV_1, "development"))),
      await Effect.runPromise(sender.sendNotification(notification(DEVICE_TOKEN_DEV_2, "development"))),
    ];
    assert.deepEqual(fanout, ["sent", "rejected", "gone", "gone"]);

    const badEnvKeyResult = await Effect.runPromise(
      sender.sendNotification(notification(DEVICE_TOKEN_PROD_1, "production")),
    );
    assert.equal(badEnvKeyResult, "rejected");

    const unknownResult = await Effect.runPromise(
      sender.sendNotification(notification(DEVICE_TOKEN_PROD_1, "production")),
    );
    assert.equal(unknownResult, "rejected");

    const invalidTokenResult = await Effect.runPromise(
      sender.sendNotification(notification(DEVICE_TOKEN_PROD_1, "production")),
    );
    assert.equal(invalidTokenResult, "rejected");
    nowMs += 2_000;
    const retryResult = await Effect.runPromise(
      sender.sendNotification(notification(DEVICE_TOKEN_PROD_1, "production")),
    );
    assert.equal(retryResult, "sent");
    assert.notEqual(receivedHeaders[6]?.auth, receivedHeaders[7]?.auth);

    const transportResult = await Effect.runPromise(
      sender.sendNotification(notification(DEVICE_TOKEN_DEV_1, "development")),
    );
    assert.equal(transportResult, "unavailable");

    const liveActivityResult = await Effect.runPromise(sender.send(liveActivity));
    assert.equal(liveActivityResult, "rejected");

    // Verify response body preservation directly through createApnsFetch.
    const preserved = await apnsFetch(`https://api.push.apple.com/3/device/${DEVICE_TOKEN_PROD_1}`, {
      method: "POST",
      headers: { "apns-push-type": "alert", "content-type": "application/json" },
      body: JSON.stringify({ aps: { alert: { title: "Pokebots" } } }),
    });
    assert.equal(preserved.status, 400);
    assert.deepEqual(await preserved.json(), { reason: "BadTopic" });

    // Verify harmless GOAWAY with an outstanding stream preserves the completed response.
    const goawayResponse = await apnsFetch(`https://api.push.apple.com/3/device/${DEVICE_TOKEN_PROD_1}`, {
      method: "POST",
      headers: { "apns-push-type": "alert", "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(goawayResponse.status, 200);
    assert.deepEqual(await goawayResponse.json(), { reason: "ok" });

    // Verify mid-flight AbortSignal cancels cleanly while server holds the stream open.
    const abortController = new AbortController();
    const abortedRequest = apnsFetch(`https://api.push.apple.com/3/device/${DEVICE_TOKEN_PROD_1}`, {
      method: "POST",
      headers: { "apns-push-type": "alert" },
      body: "{}",
      signal: abortController.signal,
    });
    await heldReady;
    abortController.abort();
    await assert.rejects(abortedRequest, { message: "APNs request cancelled" });

    // Verify oversized response rejection.
    await assert.rejects(
      apnsFetch(`https://api.push.apple.com/3/device/${DEVICE_TOKEN_PROD_1}`, {
        method: "POST",
        headers: { "apns-push-type": "alert" },
        body: "{}",
      }),
      { message: "APNs response too large" },
    );

    // Verify immediate TCP reset after 200 and late session error after teardown do not crash the process.
    const resetResult = await apnsFetch(`https://api.push.apple.com/3/device/${DEVICE_TOKEN_PROD_1}`, {
      method: "POST",
      headers: { "apns-push-type": "alert" },
      body: "{}",
    }).catch((error: unknown) => error);
    if (resetResult instanceof Response) {
      assert.equal(resetResult.status, 200);
    } else {
      assert(resetResult instanceof Error);
    }
    const lastEntry = clientSessions.at(-1);
    assert(lastEntry);
    await lastEntry.closed;
    lastEntry.session.emit("error", new Error("late ECONNRESET after teardown"));

    // Verify non-APNs origin rejection.
    await assert.rejects(apnsFetch(`https://example.com/3/device/${DEVICE_TOKEN_PROD_1}`, { method: "POST" }), {
      message: "Unexpected APNs origin",
    });

    assert.deepEqual(requestedOrigins.slice(0, 4), [
      "https://api.push.apple.com",
      "https://api.push.apple.com",
      "https://api.sandbox.push.apple.com",
      "https://api.sandbox.push.apple.com",
    ]);
    assert.equal(queue.length, 0);
  } finally {
    for (const res of heldResponses) {
      if (!res.stream.destroyed) res.stream.destroy();
    }
    await new Promise<void>((done) => server.close(() => done()));
  }
} else {
  const child = Bun.spawn([process.execPath, import.meta.filename, "run-child"], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  assert.equal(exitCode, 0, `Child process failed (exit=${exitCode}):\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`);

  const infoLines = stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.includes("APNs alert response:"));
  const warnLines = stderr
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.includes("APNs alert response:"));

  const expectedInfoSuffixes = [
    "INFO [self-hosted-framework] APNs alert response: production status=200 reason=none",
    "INFO [self-hosted-framework] APNs alert response: production status=200 reason=none",
  ];
  const expectedWarnSuffixes = [
    "ERROR [self-hosted-framework] APNs alert response: production status=400 reason=TopicDisallowed",
    "ERROR [self-hosted-framework] APNs alert response: development status=400 reason=BadDeviceToken",
    "ERROR [self-hosted-framework] APNs alert response: development status=410 reason=Unregistered",
    "ERROR [self-hosted-framework] APNs alert response: production status=403 reason=BadEnvironmentKeyInToken",
    "ERROR [self-hosted-framework] APNs alert response: production status=400 reason=unknown",
    "ERROR [self-hosted-framework] APNs alert response: production status=403 reason=InvalidProviderToken",
    "ERROR [self-hosted-framework] APNs alert response: development status=unavailable reason=transport_error",
  ];

  assert.equal(infoLines.length, expectedInfoSuffixes.length, `Unexpected info lines:\n${infoLines.join("\n")}`);
  assert.equal(warnLines.length, expectedWarnSuffixes.length, `Unexpected warn lines:\n${warnLines.join("\n")}`);
  for (const [index, suffix] of expectedInfoSuffixes.entries()) {
    assert(
      infoLines[index]?.endsWith(suffix),
      `Expected info line ${index} to end with "${suffix}", got "${infoLines[index]}"`,
    );
  }
  for (const [index, suffix] of expectedWarnSuffixes.entries()) {
    assert(
      warnLines[index]?.endsWith(suffix),
      `Expected warn line ${index} to end with "${suffix}", got "${warnLines[index]}"`,
    );
  }

  const combinedLogs = `${stdout}\n${stderr}`;
  for (const forbidden of [
    DEVICE_TOKEN_PROD_1,
    DEVICE_TOKEN_PROD_2,
    DEVICE_TOKEN_DEV_1,
    DEVICE_TOKEN_DEV_2,
    SESSION_ID,
    SEALED_BYTES,
    SECRET_MARKER,
    TEST_KEY_ID,
    TEST_TEAM_ID,
    TEST_TOPIC,
    "api.push.apple.com",
    "api.sandbox.push.apple.com",
    "CustomLeak",
    "bearer ",
    "PRIVATE KEY",
  ]) {
    assert(!combinedLogs.includes(forbidden), `Sensitive value leaked into logs: ${forbidden}`);
  }

  const report = {
    passed: true,
    checks: [
      "4-registration fanout (2 production, 2 development) returns exact outcomes and bounded APNs alert log lines",
      "403 BadEnvironmentKeyInToken logs allowlisted reason verbatim",
      "unknown Apple reason maps to fixed category unknown without leaking arbitrary text",
      "403 InvalidProviderToken clears cached JWT and logs allowlisted reason",
      "HTTP/2 stream abort logs status=unavailable reason=transport_error with no raw error",
      "Live Activity push emits zero alert log lines",
      "createApnsFetch preserves response body and status including across harmless GOAWAY, aborts cleanly, caps response size, survives TCP reset and late teardown errors without crashing, and rejects non-APNs origins",
      "self-hosted logging output contains zero tokens, IDs, secrets, URLs, payloads, or raw errors",
    ],
    infoLinesCount: infoLines.length,
    warnLinesCount: warnLines.length,
  };
  await mkdir(resolve(OUT, ".."), { recursive: true });
  await writeFile(OUT, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`PASS: ${OUT}\n`);
}
