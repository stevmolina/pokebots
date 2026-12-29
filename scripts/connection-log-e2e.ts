// Checks the connection log contract: safe records only, a bounded ring buffer,
// a pure summary, and one record per recovery attempt and per offline() drop.
//
// Run: bun scripts/connection-log-e2e.ts
// Writes .openbot-build/connection-log/report.json.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createOpenBotLogger } from "@pokebots/logging";
import {
  type ConnectionLogRecord,
  createConnectionLogBuffer,
  hashServerId,
  sanitizeConnectionRecord,
  summarizeConnectionRecords,
} from "@pokebots/team-client/connection-log";
import { createRemoteConnectionRecovery } from "@pokebots/team-client/remote-recovery";
import { ConnectionDropLog } from "../src/main/connection-drop-log";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, ".openbot-build", "connection-log");

const base: ConnectionLogRecord = {
  at: new Date().toISOString(),
  client: "desktop",
  serverHash: hashServerId("server-123"),
  trigger: "cold_start",
  stagesMs: { ticket: 120, signalOpen: 80, iceConnected: 300, compatibility: 40, agents: 90, reads: 150 },
  durationMs: 780,
  iceCandidate: "relay",
  result: "online",
  attempt: 1,
  errorCode: null,
  blocked: false,
  cached: true,
};

assert.equal(hashServerId("server-123"), hashServerId("server-123"));
assert.notEqual(hashServerId("server-123"), hashServerId("server-456"));
assert.ok(!hashServerId("server-123").includes("server"));

// Free text, tokens and unsafe error text never survive sanitizing.
const dirty = sanitizeConnectionRecord({
  ...base,
  errorCode: "Bearer secret-token-value",
  stagesMs: { ticket: 10, evil: 999, reads: -5 },
  extra: "https://example.test/?ticket=secret",
});
assert.ok(dirty);
assert.equal(dirty.errorCode, null);
assert.deepEqual(dirty.stagesMs, { ticket: 10 });
assert.equal(sanitizeConnectionRecord({ ...base, client: "watch" }), null);
assert.equal(sanitizeConnectionRecord({ ...base, serverHash: "server-123" }), null);

const buffer = createConnectionLogBuffer(3);
for (let index = 0; index < 5; index += 1) buffer.push({ ...base, attempt: index, durationMs: 100 * (index + 1) });
assert.equal(buffer.list().length, 3);
assert.equal(buffer.list()[0]?.attempt, 2);

const summary = summarizeConnectionRecords([
  base,
  {
    ...base,
    trigger: "foreground_return",
    iceCandidate: "host",
    durationMs: 200,
    result: "failed",
    errorCode: "webrtc/ice/failed",
  },
  { ...base, trigger: "foreground_return", iceCandidate: "unknown", durationMs: 400, blocked: true },
]);
assert.equal(summary.total, 3);
assert.equal(summary.byTrigger.foreground_return, 2);
assert.equal(summary.relayShare, 0.5);
assert.equal(summary.timeToUsableMs.count, 2);
assert.equal(summary.stages.ticket?.count, 3);
assert.equal(summary.blockedCount, 1);

// The recovery emits one record for a failed attempt, one for offline(), one for success.
const records: ConnectionLogRecord[] = [];
const failed = Promise.withResolvers<void>();
const online = Promise.withResolvers<void>();
let shouldFail = true;
const recovery = createRemoteConnectionRecovery(
  async () => {
    if (shouldFail) throw Object.assign(new Error("boom"), { reference: "webrtc/ice/failed" });
  },
  () => undefined,
  () => undefined,
  () => null,
  false,
  {
    client: "mobile",
    serverId: "server-123",
    onRecord: (record) => {
      records.push(record);
      if (record.result === "failed") failed.resolve();
      if (record.result === "online") online.resolve();
    },
  },
);
recovery.setActive(true);
await failed.promise;
recovery.offline(Object.assign(new Error("drop"), { reference: "signal/closed" }));
shouldFail = false;
recovery.refresh();
await online.promise;
recovery.dispose();
assert.ok(
  records.some((r) => r.result === "failed"),
  "failed attempt emits a record",
);
assert.ok(
  records.some((r) => r.result === "interrupted"),
  "offline() emits a record",
);
assert.ok(
  records.some((r) => r.result === "online"),
  "successful attempt emits a record",
);
assert.ok(records.every((r) => r.serverHash === hashServerId("server-123")));
assert.ok(records.every((r) => !JSON.stringify(r).includes("boom")));

// Mobile recovery can finish without a candidate report. Only known paths count.
const relayShares = {
  empty: summarizeConnectionRecords([]).relayShare,
  unmeasured: summarizeConnectionRecords(records).relayShare,
  direct: summarizeConnectionRecords([...records, { ...base, iceCandidate: "host" }]).relayShare,
  relayed: summarizeConnectionRecords([...records, base]).relayShare,
  mixed: summary.relayShare,
};
assert.deepEqual(relayShares, { empty: null, unmeasured: null, direct: 0, relayed: 1, mixed: 0.5 });

// Main writes the cause of each drop, and the load that follows a drop gets the same cause.
const dropRecords: Array<{ trigger: string; result: string; errorCode: string | null }> = [];
let clock = Date.parse("2026-12-22T13:00:00Z");
const drops = new ConnectionDropLog(
  async ({ trigger, result, errorCode }) => {
    dropRecords.push({ trigger, result, errorCode });
  },
  () => clock,
);
const loaded = (trigger: string) => drops.record({ ...base, trigger, stagesMs: {} });
const drop = { hostRestarting: false, iceCandidate: "srflx" };
await loaded("cold_start");
await loaded("cold_start");
await drops.dropped("server-123", { ...drop, reason: "remote-close" });
await loaded("unknown");
await drops.dropped("server-123", { ...drop, reason: "remote-close", hostRestarting: true });
await loaded("cold_start");
drops.slept();
drops.woke();
await drops.dropped("server-123", { ...drop, reason: "path-lost-grace" });
await loaded("unknown");
clock += 120_000;
await drops.dropped("server-123", { ...drop, reason: "path-lost-grace" });
await loaded("unknown");
await loaded("unknown");
assert.deepEqual(
  dropRecords.map((record) => [record.trigger, record.result, record.errorCode]),
  [
    ["cold_start", "online", null],
    ["workspace_open", "online", null],
    ["host_closed", "interrupted", "peer/remote-close"],
    ["host_closed", "online", null],
    ["host_restart", "interrupted", "peer/remote-close"],
    ["host_restart", "online", null],
    ["foreground_return", "interrupted", "peer/path-lost-grace"],
    ["foreground_return", "online", null],
    ["ice_failed", "interrupted", "peer/path-lost-grace"],
    ["ice_failed", "online", null],
    ["unknown", "online", null],
  ],
);

mkdirSync(OUT, { recursive: true });
const path = resolve(OUT, "report.json");
writeFileSync(
  path,
  `${JSON.stringify({ summary, relayShares, emitted: records.length, records, dropRecords }, null, 2)}\n`,
);
createOpenBotLogger("connection-log-e2e").info(
  `connection-log e2e ok: ${records.length} recovery records, wrote ${path}`,
);
