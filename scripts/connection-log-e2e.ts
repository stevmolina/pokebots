// Checks the connection log contract: safe records only, a bounded ring buffer,
// a pure summary, and one record per recovery attempt and per offline() drop.
//
// Run: bun scripts/connection-log-e2e.ts
// Writes .openbot-build/connection-log/report.json.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  MOBILE_CONNECTION_METRICS_CODECS,
  MOBILE_CONNECTION_METRICS_ROUTES,
} from "@pokebots/contracts/team-protocol/mobile-connection-metrics-v1";
import {
  MOBILE_CONNECTION_METRICS_V2_CODECS,
  MOBILE_CONNECTION_METRICS_V2_ROUTES,
} from "@pokebots/contracts/team-protocol/mobile-connection-metrics-v2";
import { createPokebotsLogger } from "@pokebots/logging";
import {
  type ConnectionLogRecord,
  createConnectionLogBuffer,
  hashServerId,
  sanitizeConnectionRecord,
  shortConnectionId,
  summarizeConnectionRecords,
} from "@pokebots/team-client/connection-log";
import { createRemoteConnectionRecovery } from "@pokebots/team-client/remote-recovery";
import { ConnectionDropLog } from "../src/main/connection-drop-log";
import { shortDevicePeerId } from "../src/main/device-peer-log";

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

const connectionId = "signal-connection-42";
assert.equal(shortConnectionId(connectionId), shortDevicePeerId(connectionId));
assert.equal(shortConnectionId(connectionId).length, 8);
assert.ok(!shortConnectionId(connectionId).includes("signal"));

const withPeer = sanitizeConnectionRecord({
  ...base,
  peer: shortConnectionId(connectionId),
  freshRetry: true,
  rescued: true,
  connectionId,
  ticket: "secret-ticket",
  stagesMs: { account: 40, signal: 80, ice: 300, auth: 20, reads: 15 },
});
assert.ok(withPeer);
assert.equal(withPeer.peer, shortConnectionId(connectionId));
assert.equal(withPeer.freshRetry, true);
assert.equal(withPeer.rescued, true);
assert.equal(withPeer.stagesMs.signal, 80);
assert.equal(withPeer.stagesMs.ice, 300);
const withPeerText = JSON.stringify(withPeer);
assert.ok(!withPeerText.includes(connectionId));
assert.ok(!withPeerText.includes("secret-ticket"));

const rescuedAlone = sanitizeConnectionRecord({ ...base, rescued: true, peer: connectionId });
assert.equal(rescuedAlone?.freshRetry, undefined);
assert.equal(rescuedAlone?.rescued, undefined);
assert.equal(rescuedAlone?.peer, undefined);
const oldRecord = sanitizeConnectionRecord({ ...base });
assert.equal(oldRecord?.peer, undefined);
assert.equal(oldRecord?.freshRetry, undefined);

const sample = {
  result: "failed",
  stage: "connection",
  reason: "ice_failed",
  foregroundReturn: false,
  durationMs: 100,
  attempt: 1,
  cached: false,
  blocked: false,
  endedAtMs: 10,
  peer: shortConnectionId(connectionId),
  message: "must-stay-on-device",
  connectionId,
  stagesMs: { signal: 12, account: 4_000_000 },
  freshRetry: true,
  rescued: false,
};
const v1Codec = MOBILE_CONNECTION_METRICS_CODECS.get(MOBILE_CONNECTION_METRICS_ROUTES.report);
const v2Codec = MOBILE_CONNECTION_METRICS_V2_CODECS.get(MOBILE_CONNECTION_METRICS_V2_ROUTES.report);
assert.ok(v1Codec && v2Codec);
const v1Projected = JSON.stringify(v1Codec.request({ device: "iphone", samples: [sample] }));
assert.ok(!v1Projected.includes("must-stay-on-device"));
assert.ok(!v1Projected.includes("peer"));
assert.ok(!v1Projected.includes(connectionId));
assert.ok(!v1Projected.includes("stagesMs"));
const v2Projected = JSON.stringify(
  v2Codec.request({ device: "iphone", samples: [{ ...sample, stagesMs: { signal: 12, account: 40 } }] }),
);
assert.ok(v2Projected.includes(shortConnectionId(connectionId)));
assert.ok(v2Projected.includes("signal"));
assert.ok(!v2Projected.includes("must-stay-on-device"));
assert.ok(!v2Projected.includes(connectionId));
assert.throws(() => v2Codec.request({ device: "iphone", samples: [{ ...sample, peer: connectionId }] }));
assert.throws(() => v2Codec.request({ device: "iphone", samples: [{ ...sample, stagesMs: { account: 4_000_000 } }] }));
assert.throws(() => v2Codec.request({ device: "private text", samples: [] }));

mkdirSync(OUT, { recursive: true });
const path = resolve(OUT, "report.json");
writeFileSync(
  path,
  `${JSON.stringify({ summary, relayShares, emitted: records.length, records, dropRecords }, null, 2)}\n`,
);
createPokebotsLogger("connection-log-e2e").info(
  `connection-log e2e ok: ${records.length} recovery records, wrote ${path}`,
);
