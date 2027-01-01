// The host log for a device peer: connect, ICE recovery, close, and a failed attempt.
// It drives the same function the WebRTC bridge calls after it checks the message.
// Run: bun scripts/device-peer-log-e2e.ts
// Writes .openbot-build/device-peer-log-e2e/report.json.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createPokebotsLogger, teeLogLines } from "@pokebots/logging";
import { shortConnectionId } from "@pokebots/team-client/connection-log";
import {
  applyDevicePeerNotice,
  noteDevicePeerAuthenticated,
  noteDevicePeerAuthFailed,
  noteDevicePeerConnection,
  shortDevicePeerId,
} from "../src/main/device-peer-log";

const OUT = resolve(import.meta.dirname, "../.openbot-build/device-peer-log-e2e");
const lines: string[] = [];
const stop = teeLogLines(["device-peer"], (line) => lines.push(line));

const connectedId = "peer-connected-e2e";
const signalId = "independent-signal-connection";
noteDevicePeerConnection(connectedId, signalId);
applyDevicePeerNotice({
  peerId: connectedId,
  deviceEvent: "channels",
  msSinceOffer: 120,
  localCandidate: "srflx",
  remoteCandidate: "host",
  client: "mobile",
});
noteDevicePeerAuthenticated(connectedId);
applyDevicePeerNotice({
  peerId: connectedId,
  deviceEvent: "recovery",
  trigger: "ice-restart",
  connectionState: "disconnected",
  iceRestarts: 1,
});
applyDevicePeerNotice({
  peerId: connectedId,
  deviceEvent: "closed",
  reason: "remote-close",
  stage: "channels",
  durationMs: 4_000,
  iceRestarts: 1,
  iceState: "closed",
  connectionState: "closed",
});

const failedId = "peer-failed-e2e";
applyDevicePeerNotice({ peerId: failedId, deviceEvent: "channels", remoteCandidate: "relay" });
noteDevicePeerAuthFailed(failedId, "verify-proof");
noteDevicePeerAuthFailed(failedId, "unexpected-frame");
applyDevicePeerNotice({
  peerId: failedId,
  deviceEvent: "closed",
  reason: "unknown",
  stage: "offer",
  durationMs: 800,
  connectionState: "failed",
});

stop();

const text = lines.join("\n");
assert.match(text, /A device peer connected\./);
assert.match(text, /A device peer started ICE recovery\./);
assert.match(text, /A device peer closed\./);
assert.match(text, /A device peer attempt failed\./);
assert.match(text, new RegExp(shortDevicePeerId(connectedId)));
assert.doesNotMatch(text, /peer-connected-e2e/);
assert.doesNotMatch(text, /peer-failed-e2e/);
assert.doesNotMatch(text, /ticket|sdp|password|@/i);
assert.match(text, /"msToConnected":/);
assert.match(text, /"localCandidate":"srflx"/);
assert.match(text, /"remoteCandidate":"host"/);
assert.match(text, /"client":"mobile"/);
assert.match(text, /"reason":"remote-close"/);
assert.match(text, /"stage":"auth"/);
assert.ok(lines.some((line) => line.includes("device peer connected") && line.includes(shortConnectionId(signalId))));
assert.ok(!text.includes(signalId));
assert.match(text, /"authStep":"verify-proof"/);
assert.doesNotMatch(text, /unexpected-frame/);
assert.match(text, /"remoteCandidate":"relay"/);
assert.match(text, /WARN \[device-peer\]/);

mkdirSync(OUT, { recursive: true });
const report = {
  ok: true,
  lines,
  connectedId: shortDevicePeerId(connectedId),
  failedId: shortDevicePeerId(failedId),
};
writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
createPokebotsLogger("device-peer-log-e2e").info(`device-peer log e2e ok: ${lines.length} lines`);
