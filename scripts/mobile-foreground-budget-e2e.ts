import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { sourceText } from "@pokebots/i18n/source";
import { createRemoteCommandMailbox } from "@pokebots/team-client/remote-peer";
import { createRemoteConnectionRecovery } from "@pokebots/team-client/remote-recovery";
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
const recovery = createRemoteConnectionRecovery(
  async () => {
    attempts += 1;
    if (hasNetwork) return;
    await finishForegroundAttempt(
      new Promise(() => {}),
      Date.now() + FOREGROUND_ATTEMPT_MS,
      () => true,
      () => {
        cancelled = true;
      },
    );
  },
  (error) => {
    assert.ok(error instanceof Error);
    assert.equal(error.message, sourceText("error.remote.desktopDidNotConnect"));
    timeoutMs = Math.round(performance.now() - started);
  },
  (status) => {
    if (status.phase === "waiting") waiting.resolve();
    if (status.phase === "online") online.resolve();
  },
);
try {
  const initial = mailbox.send({ id: "initial", type: "connect", hostId: "test", hostPublicKey: "test" });
  mailbox.receive({ commandId: "initial", ok: true });
  await initial;
  const write = mailbox.send({ id: "send", type: "request", method: "POST", path: "/message", body: {} });
  const slowRead = mailbox.send({ id: "read", type: "request", method: "GET", path: "/history", body: {} }, 100);
  recovery.setActive(true);
  assert.equal((await slowRead).error, sourceText("error.remote.desktopRequestTimeout"));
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
  hasNetwork = true;
  const restored = performance.now();
  recovery.networkRestored();
  await online.promise;
  assert.equal(attempts, 2);
  const report = { timeoutMs, networkRestoreMs: Math.round(performance.now() - restored), attempts };
  mkdirSync(".openbot-build/mobile-reconnect-e2e", { recursive: true });
  writeFileSync(".openbot-build/mobile-reconnect-e2e/foreground-budget.json", JSON.stringify(report, null, 2));
  process.stdout.write(`${JSON.stringify(report)}\n`);
} finally {
  mailbox.dispose();
  recovery.dispose();
}
