import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import type { MobileConnectionSample } from "@pokebots/contracts/team-protocol/mobile-connection-metrics-v1";
import { sourceText } from "@pokebots/i18n/source";
import { createRemoteCommandMailbox } from "@pokebots/team-client/remote-peer";
import { createRemoteConnectionRecovery, remoteWorkspaceReadTimeout } from "@pokebots/team-client/remote-recovery";
import {
  connectionFailureReason,
  connectionMetrics,
} from "../apps/mobile/src/features/workspace/model/connection-metrics";
import {
  FOREGROUND_ATTEMPT_MS,
  finishForegroundAttempt,
} from "../apps/mobile/src/features/workspace/model/connection-waits";

const mailbox = createRemoteCommandMailbox(() => {});
const started = performance.now();
const waiting = Promise.withResolvers<void>();
const online = Promise.withResolvers<void>();
let cancelled = false;
let hasNetwork = false;
let attempts = 0;
let timeoutMs = 0;
const metrics = connectionMetrics("ipad");
let reason: MobileConnectionSample["reason"] = "failed";
const recovery = createRemoteConnectionRecovery(
  async () => {
    attempts += 1;
    if (hasNetwork) return;
    // The first retry starts in the same recovery run, before a restored network can wake a wait.
    if (attempts === 2) {
      const offline = new Error(sourceText("error.remote.desktopOffline"));
      reason = connectionFailureReason(offline);
      throw offline;
    }
    await finishForegroundAttempt(
      new Promise(() => {}),
      Date.now() + FOREGROUND_ATTEMPT_MS,
      () => true,
      () => {
        cancelled = true;
        reason = "foreground_timeout";
      },
    );
  },
  (error) => {
    assert.ok(error instanceof Error);
    if (attempts === 2) {
      assert.equal(error.message, sourceText("error.remote.desktopOffline"));
      return;
    }
    assert.equal(error.message, sourceText("error.remote.desktopDidNotConnect"));
    timeoutMs = Math.round(performance.now() - started);
  },
  (status) => {
    if (status.phase === "waiting" && status.remainingSeconds > 0) waiting.resolve();
    if (status.phase === "online") online.resolve();
  },
  undefined,
  true,
  {
    client: "mobile",
    serverId: "test",
    onRecord(record) {
      metrics.record(record, "connection", record.result === "online" ? "ready" : reason, attempts === 1);
    },
  },
);
try {
  const initial = mailbox.send({ id: "initial", type: "connect", hostId: "test", hostPublicKey: "test" });
  mailbox.receive({ commandId: "initial", ok: true });
  await initial;
  // The bridge finished connecting at the end of the original window. The host has the
  // workspace request but answers it only after the other read has timed out.
  const path = TEAM_API_ROUTES.agents.all;
  const connectedAt = Date.now();
  const pending = mailbox.send(
    { id: "agents", type: "request", method: "GET", path, body: {} },
    remoteWorkspaceReadTimeout("GET", path),
  );
  let disconnected = false;
  const workspace = finishForegroundAttempt(
    pending.then((reply) => {
      assert.ok(reply.ok);
    }),
    connectedAt,
    () => true,
    () => {
      disconnected = true;
      mailbox.dispose();
    },
    () => connectedAt,
  );
  const write = mailbox.send({ id: "send", type: "request", method: "POST", path: "/message", body: {} });
  const slowRead = mailbox.send({ id: "read", type: "request", method: "GET", path: "/history", body: {} }, 100);
  recovery.setActive(true);
  assert.equal((await slowRead).error, sourceText("error.remote.desktopRequestTimeout"));
  mailbox.receive({ commandId: "agents", ok: true });
  await workspace;
  assert.equal(disconnected, false, "A slow connection leaves time for the first read.");

  // An authenticated peer with a stuck read must still reach a finite deadline.
  const lost = mailbox.send({ id: "lost", type: "request", method: "GET", path, body: {} });
  const deadline = Date.now() - FOREGROUND_ATTEMPT_MS;
  let expired = false;
  await assert.rejects(
    finishForegroundAttempt(
      lost.then(() => undefined),
      deadline,
      () => true,
      () => {
        expired = true;
      },
      () => deadline,
    ),
    { message: sourceText("error.remote.desktopDidNotConnect") },
  );
  assert.ok(expired);
  const staleConnect = mailbox.send({ id: "connect", type: "connect", hostId: "test", hostPublicKey: "test" });
  mailbox.cancelReads();
  assert.equal((await staleConnect).error, sourceText("error.remote.appInBackground"));
  assert.deepEqual(
    mailbox.outstanding().map(({ id }) => id),
    ["send"],
  );
  mailbox.receive({ commandId: "send", ok: true });
  assert.equal((await write).ok, true);
  await waiting.promise;
  assert.ok(cancelled);
  assert.ok(timeoutMs >= FOREGROUND_ATTEMPT_MS && timeoutMs < FOREGROUND_ATTEMPT_MS + 1_000);
  assert.equal(attempts, 2, "The first retry already ran without the network.");
  hasNetwork = true;
  const restored = performance.now();
  recovery.networkRestored();
  await online.promise;
  assert.equal(attempts, 3, "The restored network ends the retry wait.");
  const networkRestoreMs = Math.round(performance.now() - restored);
  const reasons: string[] = [];
  await metrics.flush(async ({ samples }) => {
    reasons.push(...samples.map((sample) => sample.reason));
    throw new Error("The report lost its reply.");
  });
  assert.deepEqual(reasons, ["foreground_timeout", "host_offline", "ready"]);
  let repeated = false;
  await metrics.flush(async () => {
    repeated = true;
  });
  assert.equal(repeated, false);
  const report = { timeoutMs, networkRestoreMs, attempts, reasons, disconnected, expired };
  mkdirSync(".openbot-build/mobile-reconnect-e2e", { recursive: true });
  writeFileSync(".openbot-build/mobile-reconnect-e2e/foreground-budget.json", JSON.stringify(report, null, 2));
  process.stdout.write(`${JSON.stringify(report)}\n`);
} finally {
  mailbox.dispose();
  recovery.dispose();
}
