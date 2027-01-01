// Replays the Personal VPS update of 2026-12-11 against the code of this tree.
// Writes .openbot-build/planned-restart-status/report.json.
//
// 1. A read that fails because the server is away shows no alert; a real error shows one alert, also
//    when both profile reads fail with it. The panel effect is cut from the source and run.
// 2. The planned-restart window keeps the "updating" status through a short return on the old build and a
//    second drop, and ends it when the host runs another build, says "none", or after 30 minutes.
//
// 3. Relaunch the desktop during a backup. Keep the update and the original retry deadline.
// Run: `bun scripts/planned-restart-status-e2e.ts`
import { setSystemTime } from "bun:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createPokebotsLogger } from "@pokebots/logging";
import { plugin } from "bun";
import { Effect } from "effect";

// Load the phone model at runtime. Its Expo aliases are outside the Node type project.
const mobileStatus = "../apps/mobile/src/features/workspace/model/server-status";
const {
  showsPlannedRestart,
}: {
  showsPlannedRestart(server: {
    state: string;
    hostRestart: { state: string };
    connectionFailure?: { message: string; reference: string };
  }): boolean;
} = await import(mobileStatus);

import { PLANNED_RESTART_WINDOW_MS, PlannedRestartWindow } from "../packages/team-client/src/planned-restart-window";
import { isServerAwayError } from "../src/renderer/src/features/servers/server-away";
import { toolbarReconnectServers } from "../src/renderer/src/features/servers/toolbar-reconnect";

const logger = createPokebotsLogger("planned-restart-status-e2e");
const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, ".openbot-build", "planned-restart-status");
mkdirSync(OUT, { recursive: true });

const panel = readFileSync(resolve(ROOT, "src/renderer/src/features/conversation/AgentSettingsPanel.tsx"), "utf8");
const start = panel.indexOf("let reported = false;");
const end = panel.indexOf("// A read after a change keeps");
assert.ok(start > 0 && end > start, "The panel effect moved. Update this script.");
const effect = panel.slice(start, end);
const run = new Function(
  "calls",
  "actionToast",
  "errorMessage",
  "t",
  "setHostChoice",
  "isServerAwayError",
  "store",
  "agentId",
  `let choiceRequest = 0;
   const local = false;
   ${new Bun.Transpiler({ loader: "ts" }).transformSync(effect)}`,
);

const drop = Object.assign(new Error("The connection to the server dropped."), {
  status: 503,
  code: "remote_disconnected",
});
const real = Object.assign(new Error("The host could not read the profile."), {
  status: 500,
  code: "profile_read_failed",
});
const settle = () => new Promise((done) => setImmediate(done));

async function alertsFor(error: unknown | null) {
  const messages: string[] = [];
  const reject = () => (error ? Promise.reject(error) : Promise.resolve({}));
  const store = { refresh: () => reject() };
  run(
    { readAgent: reject },
    { error: (message: string) => messages.push(message) },
    (caught: Error) => caught.message,
    (key: string) => key,
    () => undefined,
    isServerAwayError,
    store,
    "agent-1",
  );
  await settle();
  return messages.length;
}

interface TimelineEntry {
  minute: number;
  event: string;
  shown: string | null;
}
const alerts = {
  planned_restart_drop: await alertsFor(drop),
  real_error_while_connected: await alertsFor(real),
  both_reads_succeed: await alertsFor(null),
};
const awayErrors = {
  remote_disconnected: isServerAwayError(drop),
  host_unavailable: isServerAwayError(Object.assign(new Error("x"), { reference: "signal/host_unavailable" })),
  network_fetch: isServerAwayError(new TypeError("Failed to fetch")),
  real: isServerAwayError(real),
};

// 1. Alerts.
assert.equal(alerts.planned_restart_drop, 0);
assert.equal(alerts.real_error_while_connected, 1);
assert.equal(alerts.both_reads_succeed, 0);
assert.deepEqual(Object.values(awayErrors), [true, true, true, false]);

const mobileServer = {
  id: "vps",
  name: "VPS",
  logoKey: null,
  kind: "remote" as const,
  state: "offline" as const,
  initialConnectionPending: false,
  connectionMessage: null,
  address: null,
  accent: "blue",
  publicKey: "key",
  membershipId: "member",
  role: "member" as const,
  hostRestart: { state: "restarting" as const, version: "v1" },
};
assert.equal(showsPlannedRestart(mobileServer), true);
for (const reference of [
  "signal/disconnect",
  "webrtc/channel/closed",
  "webrtc/ice/closed",
  "webrtc/ice/disconnected",
]) {
  assert.equal(
    showsPlannedRestart({ ...mobileServer, connectionFailure: { message: "Disconnected", reference } }),
    true,
  );
  assert.equal(await alertsFor(Object.assign(new Error("Disconnected"), { reference })), 0);
}
assert.equal(await alertsFor(Object.assign(new Error("Access ended"), { reference: "signal/session_revoked" })), 1);
assert.equal(showsPlannedRestart({ ...mobileServer, state: "error" }), false);
assert.equal(
  showsPlannedRestart({
    ...mobileServer,
    connectionFailure: { message: "Bad frame", reference: "protocol/invalid_json" },
  }),
  false,
);

// 2. The window. Clock in minutes after 18:48 Buenos Aires.
let minutes = 0;
const planned = new PlannedRestartWindow(() => minutes * 60_000);
const timeline: TimelineEntry[] = [];
const note = (event: string, shown: string | null) => timeline.push({ minute: minutes, event, shown });

planned.announce("vps", "be16964fe", "a6df27d02");
note("host announces restart", "updating");
minutes = 5;
const back = planned.onConnected("vps");
note("old build is back (18:53)", back?.state ?? null);
assert.equal(back?.state, "restarting");
assert.equal(planned.onBuild("vps", "be16964fe"), true);
note("build read: same build", "updating");
minutes = 7.5;
const again = planned.onConnected("vps");
note("second drop and return (18:55)", again?.state ?? null);
assert.equal(again?.state, "restarting");
minutes = 11.7;
assert.equal(planned.onConnected("vps")?.state, "restarting");
assert.equal(planned.onBuild("vps", "a6df27d02"), false);
note("new build online (18:59)", null);
assert.equal(planned.onConnected("vps"), null);

planned.announce("noBuild", null, null);
assert.equal(planned.onConnected("noBuild")?.state, "restarting");
assert.equal(planned.onBuild("noBuild", "b1"), true);
assert.equal(planned.onBuild("noBuild", "b1"), true);
assert.equal(planned.onBuild("noBuild", "b2"), false);

planned.announce("targetBuild", "0.1", "0.1+new");
assert.equal(planned.onReleaseVersion("targetBuild", "0.1+old"), true);
assert.equal(planned.onReleaseVersion("targetBuild", "0.1+new"), false);
planned.announce("sameVersion", "b1", "b1");
assert.equal(planned.onBuild("sameVersion", "b1"), true);
assert.equal(planned.onReleaseVersion("sameVersion", "b1"), true);
assert.equal(planned.onConnected("sameVersion")?.state, "restarting");
planned.end("sameVersion");
assert.equal(planned.onConnected("sameVersion"), null);

const errors = [
  {
    id: "away",
    name: "Away",
    state: "connecting",
    hostRestart: { state: "restarting" },
    issue: { code: "network_unavailable" },
  },
  {
    id: "protocol",
    name: "Error",
    state: "connecting",
    hostRestart: { state: "restarting" },
    issue: { code: "protocol_error" },
  },
];
assert.deepEqual(
  toolbarReconnectServers(errors, undefined, false).map((server) => server.id),
  ["away"],
);

planned.announce("none", "b1", null);
planned.end("none");
assert.equal(planned.onConnected("none"), null);

minutes = 100;
planned.announce("slow", "b1", null);
minutes = 100 + PLANNED_RESTART_WINDOW_MS / 60_000 + 1;
assert.equal(planned.onConnected("slow"), null);

// The desktop updated itself while the host was still making its backup. Reopen the
// same profile with a new manager and deliver Signal's error before the directory loads.
const profile = resolve(OUT, "desktop");
mkdirSync(profile, { recursive: true });
const path = resolve(profile, "servers.json");
writeFileSync(
  path,
  JSON.stringify({
    version: 3,
    activeServerId: "vps",
    servers: [
      {
        id: "vps",
        name: "VPS",
        role: "owner",
        transport: "webrtc-v2",
        apiUrl: "webrtc://vps",
        fingerprint: "",
        username: "owner",
        encryptedToken: "",
        plannedRestart: { since: "invalid" },
      },
    ],
  }),
);
plugin({
  name: "planned-restart-electron",
  setup(build) {
    build.module("electron", () => ({
      loader: "object",
      exports: {
        app: { getPath: () => profile, getVersion: () => "1.0.0", on: () => undefined },
        BrowserWindow: class {},
        ipcMain: {},
        net: {},
        safeStorage: {},
        session: {},
        shell: {},
        nativeImage: {},
        webContents: {},
        screen: {},
        clipboard: {},
        desktopCapturer: {},
        dialog: {},
        systemPreferences: {},
        powerMonitor: { on: () => undefined },
        Notification: class {},
        MessageChannelMain: class {},
      },
    }));
  },
});
const { RemoteServerManager } = await import("../src/main/remote-server-manager");
const { TeamWebRtcBridge } = await import("../src/main/team-webrtc-bridge");
const { TeamWebRtcClientTransport } = await import("../src/main/team-webrtc-client-transport");
const unused = () => Effect.die(new Error("Unexpected network call"));
class DesktopTransport extends TeamWebRtcClientTransport {
  returnDeadline: number | null = null;
  override setHostReturnWait(id: string, until: number | null): void {
    super.setHostReturnWait(id, until);
    if (id === "vps") this.returnDeadline = until;
  }
}
async function openDesktop() {
  const transport = new DesktopTransport({
    bridge: new TeamWebRtcBridge(),
    listHosts: unused,
    startSession: unused,
    issueTicket: unused,
    endSession: unused,
    createInvite: unused,
    listInvites: unused,
    previewInvite: unused,
    acceptInvite: unused,
    revokeInvite: unused,
    listMembers: unused,
    updateMember: unused,
    removeMember: unused,
    removeOwnedHost: unused,
    getPrincipalId: () => "owner",
    controlPlaneUrl: "https://example.invalid",
    downloadHostLogo: unused,
    transferDirectory: profile,
  });
  const manager = new RemoteServerManager(
    path,
    { encrypt: (value) => Buffer.from(value), decrypt: (value) => value.toString() },
    { createTeamAuthTicket: unused, getEmail: () => "owner@example.invalid" },
    { webrtcTransport: transport, accountReady: Effect.never },
  );
  await Effect.runPromise(manager.initialize());
  return { transport, manager, current: () => manager.list().find((server) => server.id === "vps") };
}
const started = Date.now();
setSystemTime(started);
const restart = { state: "restarting", version: "1.0+new" } as const;
const first = await openDesktop();
assert.equal(first.current()?.hostRestart, null, "An invalid notice must leave the server usable");
first.transport.emit("event", "vps", { type: "host-restart", ...restart });
assert.deepEqual(first.current()?.hostRestart, restart);
await Effect.runPromise(first.manager.stop());
setSystemTime(started + 3 * 60_000);
const second = await openDesktop();
second.transport.emit("error", "vps", "host_unavailable", "The host is offline.");
const during = second.current();
assert.equal(during?.issue?.reference, "signal/host_unavailable");
assert.deepEqual(during.hostRestart, restart, "Desktop relaunch lost the planned restart during the backup");
assert.equal(second.transport.returnDeadline, started + PLANNED_RESTART_WINDOW_MS);
assert.equal(during.issue.code, "network_unavailable");
second.transport.emit("error", "vps", "protocol_error", "Invalid frame");
assert.equal(second.current()?.issue?.code, "protocol_error");
await Effect.runPromise(second.manager.stop());
setSystemTime(started + PLANNED_RESTART_WINDOW_MS + 1000);
const third = await openDesktop();
assert.equal(third.transport.returnDeadline, null);
assert.equal(third.current()?.hostRestart, null, "A relaunch must not extend the original deadline");
third.transport.emit("event", "vps", { type: "host-restart", ...restart });
third.transport.emit("event", "vps", { type: "host-restart", state: "none", version: null });
await Effect.runPromise(third.manager.stop());
const fourth = await openDesktop();
assert.equal(fourth.current()?.hostRestart, null, "A cancelled update must stay cancelled");
await Effect.runPromise(fourth.manager.stop());
setSystemTime();
const report = {
  desktopRelaunch: {
    reference: during.issue.reference,
    status: during.hostRestart.state,
    expired: true,
    cancelled: true,
  },
  alerts,
  awayErrors,
  window: timeline,
  windowCases: [
    "unknown build is backfilled",
    "same version remains until removal",
    "target commit ends it",
    "real errors remain visible",
    "none ends it",
    "30 minutes ends it",
  ],
};

writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
logger.info("planned restart status e2e passed", report);
