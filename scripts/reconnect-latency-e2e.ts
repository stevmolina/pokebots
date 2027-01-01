// Times a client rebuild after a short drop. A local host with a Germany round trip is
// 13 serial waits of OPENBOT_DEV_RTT_MS (default 280). This script does not open WebRTC:
// the ticket, Signal socket and ICE gather already overlap in connectPeer, and a closed
// data channel cannot reopen. It times the recovery waits around that rebuild, and the
// quiet window that hides "Reconnecting" and the outbox line.
//
// Run: bun scripts/reconnect-latency-e2e.ts
// Writes .openbot-build/reconnect-latency/report.json.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createPokebotsLogger } from "@pokebots/logging";
import { createRemoteConnectionRecovery } from "@pokebots/team-client/remote-recovery";
import { QUIET_RESUME_MS, quietDropFromOnline } from "../apps/mobile/src/features/workspace/model/quiet-window";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, ".openbot-build", "reconnect-latency");
const ROUND_TRIP_MS = Math.max(0, Number(process.env.OPENBOT_DEV_RTT_MS) || 280);
/** Bootstrap, Signal, offer, answer, ICE, four channels, auth, compatibility, agents, reads. */
const SERIAL_TRIPS = 13;
const REBUILD_MS = ROUND_TRIP_MS * SERIAL_TRIPS;

function sleep(ms: number): Promise<void> {
  return new Promise((resolveWait) => setTimeout(resolveWait, ms));
}

async function timeDrop(): Promise<{ startDelayMs: number; onlineMs: number }> {
  let online = false;
  let droppedAt = 0;
  let startedAt = 0;
  const recovery = createRemoteConnectionRecovery(
    async () => {
      if (!online) {
        online = true;
        return;
      }
      if (startedAt === 0) startedAt = Date.now();
      await sleep(REBUILD_MS);
    },
    () => undefined,
  );
  recovery.setActive(true);
  await sleep(30);
  assert.equal(online, true);
  droppedAt = Date.now();
  recovery.offline(Object.assign(new Error("drop"), { reference: "webrtc/channel/closed" }));
  const deadline = Date.now() + REBUILD_MS + 8_000;
  while (Date.now() < deadline) {
    await sleep(20);
    if (startedAt !== 0 && Date.now() - startedAt >= REBUILD_MS - 50) break;
  }
  recovery.dispose();
  assert.ok(startedAt > 0, "rebuild started");
  return { startDelayMs: startedAt - droppedAt, onlineMs: startedAt - droppedAt + REBUILD_MS };
}

async function timeFailedFirstAttempt(): Promise<number> {
  let calls = 0;
  const starts: number[] = [];
  const recovery = createRemoteConnectionRecovery(
    async () => {
      calls += 1;
      starts.push(Date.now());
      if (calls === 1) throw Object.assign(new Error("ice"), { reference: "webrtc/ice/failed" });
    },
    () => undefined,
  );
  recovery.setActive(true);
  const deadline = Date.now() + 6_000;
  while (calls < 2 && Date.now() < deadline) await sleep(20);
  recovery.dispose();
  assert.equal(calls >= 2, true, "second attempt ran");
  const first = starts[0];
  const second = starts[1];
  assert.ok(first !== undefined && second !== undefined);
  return second - first;
}

const drop = await timeDrop();
const failedGapMs = await timeFailedFirstAttempt();
const quietHidesDrop = quietDropFromOnline("online", "connecting");
const visibleReconnectingMs = quietHidesDrop ? Math.max(0, drop.onlineMs - QUIET_RESUME_MS) : drop.onlineMs;
const visibleOutboxLabelMs = visibleReconnectingMs;

const report = {
  roundTripMs: ROUND_TRIP_MS,
  serialTrips: SERIAL_TRIPS,
  rebuildMs: REBUILD_MS,
  dropStartDelayMs: drop.startDelayMs,
  dropToOnlineMs: drop.onlineMs,
  failedAttemptGapMs: failedGapMs,
  quietResumeMs: QUIET_RESUME_MS,
  quietHidesDrop,
  visibleReconnectingMs,
  visibleOutboxLabelMs,
  dataChannel:
    "onclose of an authenticated channel calls failPeer. A closed data channel cannot reopen, so the peer is replaced. The same rebuild time applies.",
  signalSocket:
    "A Signal close while the peer can recover waits 0.5 to 4 seconds before the next socket, so one Signal restart does not stampede. Close code 1008 still waits 60 seconds.",
  outboxFlush: "setOnline calls pump in the same turn. No timer sits between online and the send.",
};

assert.ok(drop.startDelayMs < 500, `drop rebuild waited ${drop.startDelayMs} ms`);
assert.ok(failedGapMs < 500, `first failed attempt waited ${failedGapMs} ms`);
assert.equal(quietHidesDrop, true);
assert.ok(visibleReconnectingMs < drop.onlineMs);

mkdirSync(OUT, { recursive: true });
const path = resolve(OUT, "report.json");
writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
createPokebotsLogger("reconnect-latency-e2e").info(`reconnect latency e2e ok, wrote ${path}`);
