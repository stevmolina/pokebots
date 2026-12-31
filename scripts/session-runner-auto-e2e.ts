// Exercise the real host, pairing store, authorization and sampler with controlled machine readings.
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runnerSessionId, type SessionRunnerLoad } from "@pokebots/contracts/team-protocol/session-runner-v2";
import type { AutoPlacement, AutoPlacementRequest } from "../src/backend/session-runner/session-runner-port";
import { SessionRunnerHost, type SessionRunnerState } from "../src/main/session-runner-host";

const gib = 1_073_741_824;
const noLimit = 999;
const load: SessionRunnerLoad = {
  cpuPercent: 20,
  memoryAvailableBytes: 8 * gib,
  diskFreeBytes: 40 * gib,
  runningThreads: 0,
  maxThreads: noLimit,
};
const ready = (runOn: string | null): AutoPlacement => ({ state: "ready", runOn });
const busy: AutoPlacement = { state: "busy" };
const offline: AutoPlacement = { state: "offline" };
const unavailable: AutoPlacement = { state: "unavailable" };

delete process.env.POKEBOTS_RUNNER_MAX_THREADS;
const dir = mkdtempSync(join(tmpdir(), "runner-auto-"));
// The host queues writes to its known-runner file. Clean up after they drain.
process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
let now = 1_000_000;
let homeName = "Personal server";
let homeReady = true;
let allowed = true;
let active = 0;
let guard: number | null = null;
let holdSample = false;
let machine: {
  cpuPercent: number;
  memoryAvailableBytes: number;
  diskFreeBytes: number;
  hostCpuSomePercent?: number;
  quotaCpuPercent?: number;
} = { cpuPercent: 50, memoryAvailableBytes: 8 * gib, diskFreeBytes: 40 * gib };
let readings: Parameters<NonNullable<ConstructorParameters<typeof SessionRunnerHost>[0]>["onPlacement"] & {}>[0] = [];
const host = new SessionRunnerHost({
  onPlacement: (values) => {
    readings = values;
  },
  now: () => now,
  storePath: join(dir, "runners.json"),
  autoHomeServer: true,
  autoHomeName: () => homeName,
  autoHomeProviders: () => (homeReady ? ["codex"] : []),
  homeStartRoom: () => guard,
  metricsDeps: {
    readMachine: () => (holdSample ? new Promise(() => {}) : Promise.resolve(machine)),
    checkReadiness: async () => ({ claude: false, codex: false, github: false }),
  },
});
const pairing = host.runnerPairing();
if (!pairing) throw new Error("Missing pairing store.");
const store = pairing.store;
const facts: string[] = [];
function place(changes: Partial<AutoPlacementRequest> = {}): AutoPlacement {
  const request = { memberId: "owner", agentId: "agent", provider: "codex" as const, ...changes };
  return host.autoPlacement({ homeOnly: false, needsGitHub: false, ...request });
}
function check(label: string, expected: AutoPlacement, changes: Partial<AutoPlacementRequest> = {}): void {
  assert.deepEqual(place(changes), expected, label);
  facts.push(label);
}

function report(runnerId: string, changes: Partial<SessionRunnerState> = {}): void {
  const state: SessionRunnerState = {
    runnerId,
    available: true,
    machineName: runnerId,
    providers: ["codex"],
    kind: "server",
    load,
    readiness: { claude: false, codex: true, github: false },
    busy: false,
    ...changes,
  };
  assert(host.setState("owner", runnerSessionId(runnerId), state, { paired: true }));
}

async function pair(
  runnerId: string,
  trust: "strict" | "owner-server" = "owner-server",
  kind: "desktop" | "server" = "server",
) {
  const code = await store.issuePairingCode({ trust });
  await store.consumePairingCode({ code, runnerId, kind, name: runnerId, memberId: "owner" });
  report(runnerId, { kind });
}

/** Starts the sampler again, as after a restart of the server. */
async function restart(): Promise<void> {
  host.detach();
  const sampled = new Promise<void>((resolveSample) => host.onChanged(resolveSample));
  host.attach({ send: () => false, agentsOnlyFor: (memberId) => (allowed && memberId === "owner" ? ["agent"] : []) });
  if (!holdSample) await sampled;
}

try {
  holdSample = true;
  await restart();
  check("restart waits for the first reading", busy);
  check("restart waits for the GitHub check too", busy, { needsGitHub: true });
  now += 61_000;
  check("missing readings stay usable after the wait", ready(null));
  holdSample = false;
  await restart();
  host.setLocalActiveTurnCounter((runOn) => (runOn === "east" || runOn === undefined ? active : 0));

  assert.equal(host.machines("owner", "agent")[0]?.name, "Personal server");
  check("solo stays home", ready(null));
  for (const turns of [5, 6, 20]) {
    active = turns;
    check(`${turns} active turns with healthy readings`, ready(null));
  }
  active = 0;
  homeReady = false;
  check("solo missing provider", unavailable);
  homeReady = true;
  for (const [label, change] of Object.entries({
    soloCPU: { cpuPercent: 95 },
    soloMemory: { memoryAvailableBytes: gib - 1 },
    soloDisk: { diskFreeBytes: gib - 1 },
  })) {
    machine = { cpuPercent: 50, memoryAvailableBytes: 8 * gib, diskFreeBytes: 40 * gib, ...change };
    for (const turns of [0, 1]) {
      active = turns;
      await restart();
      check(`${label} with ${turns} turns is busy`, busy);
    }
  }
  active = 0;
  guard = 3;
  check("free memory cannot override disk pressure", busy);
  guard = 0;
  machine = { cpuPercent: 50, memoryAvailableBytes: 8 * gib, diskFreeBytes: 40 * gib };
  await restart();
  check("the memory guard holds a healthy home", busy);
  guard = null;

  await pair("strict", "strict");
  await pair("desktop", "owner-server", "desktop");
  check("strict and desktop are manual only", ready(null));
  await pair("OVH-Personal-VPS");
  check("a quieter trusted OVH server can run the chat", ready("OVH-Personal-VPS"));
  await store.revokeRunner("OVH-Personal-VPS");
  await pair("east");
  check("quieter trusted server", ready("east"));
  assert.equal(readings.find((item) => item.reason === "selected")?.score, 20);
  assert.equal(readings.find((item) => item.machine === 0)?.score, 50);
  check("home only work stays home", ready(null), { homeOnly: true, homeReason: "attachments" });
  assert(readings.some((item) => item.reason === "attachments"));
  check("provider without a tool bridge", unavailable, { provider: "pi" });
  assert(readings.some((item) => item.reason === "provider-tools"));
  for (const provider of ["muse", "grok", "antigravity"] as const) {
    check(`${provider} requires a live provider`, unavailable, { provider });
    report("east", { providers: [provider] });
    check(`${provider} on a trusted server`, ready("east"), { provider });
    check(`${provider} cannot bypass GitHub readiness`, unavailable, { provider, needsGitHub: true });
    check(`${provider} cannot bypass workspace restrictions`, unavailable, { provider, homeOnly: true });
    report("east");
  }
  check("an old runner does not get attachments", ready(null), { needsAttachments: true });
  report("east", { readiness: { codex: true, claude: false, github: false, managedAttachments: true } });
  check("a capable trusted runner can receive attachments", ready("east"), { needsAttachments: true });
  report("east");
  check("GitHub work waits for a machine with GitHub access", unavailable, { needsGitHub: true });
  report("east", { readiness: { claude: false, codex: true, github: true } });
  check("GitHub work goes to the machine with access", ready("east"), { needsGitHub: true });
  check("sign-in missing on each machine", unavailable, { provider: "claude" });
  check("another member stays home", ready(null), { memberId: "guest" });
  check("unmanaged agent stays home", ready(null), { agentId: "unmanaged" });
  allowed = false;
  check("member lost access", ready(null));
  allowed = true;
  report("east", { load: { ...load, cpuPercent: 50 } });
  check("equal readings prefer the runner despite a failed CLI probe", ready("east"));
  homeReady = false;
  check("unavailable managed provider", ready("east"));
  report("east", { providers: ["claude"] });
  check("provider missing", unavailable);
  report("east", { readiness: { claude: true, codex: false, github: true } });
  check("provider signed out", unavailable);
  report("east", { available: false });
  check("offline", offline);
  report("east", { busy: true });
  check("released runner that says busy", busy);
  report("east", { load: { ...load, runningThreads: 4, maxThreads: 4 } });
  check("released runner reporting 4/4 is full", busy);
  assert.equal(host.startRoom("east"), 0);
  report("east", { load: { ...load, runningThreads: 3, maxThreads: 4 } });
  assert.equal(host.startRoom("east"), 1);
  active = 4;
  check("new active turns before the next heartbeat", busy);
  active = 0;
  for (const turns of [5, 6, 20]) {
    active = turns;
    report("east", { load: { ...load, runningThreads: turns } });
    check(`${turns} runner turns with healthy readings`, ready("east"));
  }
  active = 0;
  for (const [label, change] of Object.entries({
    saturatedCPU: { cpuPercent: 95 },
    lowMemory: { memoryAvailableBytes: gib - 1 },
    lowDisk: { diskFreeBytes: gib - 1 },
  })) {
    for (const runningThreads of [0, 1]) {
      report("east", { load: { ...load, ...change, runningThreads } });
      check(`${label} with ${runningThreads} turns is busy`, busy);
      assert.equal(host.startRoom("east"), 0);
    }
  }
  report("east");
  check("recovery", ready("east"));
  for (const [label, change] of Object.entries({
    missingCPU: { cpuPercent: null },
    missingMemory: { memoryAvailableBytes: null },
    missingDisk: { diskFreeBytes: null },
  })) {
    report("east", { load: { ...load, ...change } });
    check(`${label} is usable`, ready("east"));
    assert.equal(host.startRoom("east"), Number.POSITIVE_INFINITY);
  }
  homeReady = true;
  check("missing readings rank last", ready(null));
  homeReady = false;
  report("east");

  host.turnRefusedAsFull("east");
  check("refused as full waits", busy);
  now += 30_000;
  check("refused as full ends", ready("east"));

  await pair("west");
  check("consistent server tie", ready("east"));
  report("east", { load: { ...load, cpuPercent: 85 } });
  check("a busier processor loses", ready("west"));
  for (const [label, change] of Object.entries({
    lessMemory: { memoryAvailableBytes: 2 * gib },
    lessDisk: { diskFreeBytes: 2 * gib },
  })) {
    report("east", { load: { ...load, ...change } });
    check(`${label} with room for a turn does not rank`, ready("east"));
  }
  report("east", { load: { ...load, memoryAvailableBytes: 2 * gib } });
  report("west", { load: { ...load, memoryAvailableBytes: 2 * gib } });
  const release = [host.reserveTurn("east")];
  check("a reservation moves work to another machine", ready("west"));
  release.push(host.reserveTurn("east"), host.reserveTurn("east"), host.reserveTurn("east"));
  assert.equal(host.startRoom("east"), 0);
  for (let turn = 0; turn < 4; turn += 1) host.reserveTurn("west");
  check("a burst of reservations is busy", busy);
  for (const drop of release) {
    drop();
    drop();
  }
  check("released reservations free the machine", ready("east"));
  now += 60_000;
  report("east");
  report("west");
  assert(host.startRoom("west") > 1);
  check("reservations expire after 60 s", ready("east"));

  await store.revokeRunner("west");
  check("revocation", ready("east"));
  now += 121_000;
  host.touchRunner("east");
  homeName = "OVH";
  homeReady = false;
  check("poll does not renew load", offline);
  assert.equal(host.startRoom("east"), Number.POSITIVE_INFINITY);
  report("east");
  check("fresh report, home provider unavailable", ready("east"));
  report("east", { load: { ...load, cpuPercent: 95 } });
  check("all pressured", busy);
  homeReady = true;
  await restart();
  report("east", { load: { ...load, cpuPercent: 95 } });
  check("loaded runner leaves the healthy OVH home", ready(null));
  machine = { ...machine, cpuPercent: 95 };
  await restart();
  report("east", { load: { ...load, cpuPercent: 95 } });
  check("home and runner pressured", busy);
  report("east");
  check("loaded home goes to the healthy trusted runner", ready("east"));

  // The home and one runner as equals.
  report("east");
  const mib = 1_048_576;
  /** Restarts the home with these readings and reports the runner with those. No turn is reserved. */
  async function compare(
    homeReading: Partial<typeof machine>,
    runner: Partial<SessionRunnerLoad>,
    changes: Partial<SessionRunnerState> = {},
  ): Promise<void> {
    now += 61_000;
    machine = { cpuPercent: 54, memoryAvailableBytes: 8 * gib, diskFreeBytes: 40 * gib, ...homeReading };
    await restart();
    report("east", { load: { ...load, cpuPercent: 10, ...runner }, ...changes });
  }
  const reasons = () => readings.filter((item) => item.memoryMiB !== undefined).map((item) => item.reason);

  await compare({}, { memoryAvailableBytes: 1331 * mib });
  check("home at 54% CPU loses to an idle runner with 1.3 GiB free", ready("east"));
  assert.deepEqual(reasons(), ["rank", "selected"]);
  assert.deepEqual(
    readings.find((item) => item.reason === "selected"),
    {
      machine: host.machines("owner", "agent").findIndex((entry) => entry.id === "east"),
      reason: "selected",
      score: 10,
      cpuPercent: 10,
      memoryMiB: 1331,
      diskMiB: 40960,
      reserved: 0,
    },
  );
  // 1331 MiB less 300 MiB is 1031 MiB, above the 1 GiB gate. A second reserved turn leaves 731 MiB.
  host.reserveTurn("east");
  check("1.3 GiB takes a second turn", ready("east"));
  host.reserveTurn("east");
  check("1.3 GiB does not take a third turn before its next reading", ready(null));
  assert.deepEqual(reasons(), ["selected", "busy"]);

  await compare({ cpuPercent: 20 }, { cpuPercent: 30 });
  check("10 points above the home is a near tie for the runner", ready("east"));
  assert.deepEqual(reasons(), ["near-tie", "selected"]);
  await compare({ cpuPercent: 20 }, { cpuPercent: 31 });
  check("11 points above the home is not a tie", ready(null));
  await compare({ cpuPercent: 30 }, { cpuPercent: 20 });
  check("a runner 10 points below the home wins", ready("east"));
  await compare({ cpuPercent: 10 }, { cpuPercent: 80 });
  check("an idle home beats a busy runner", ready(null));
  await compare({ cpuPercent: 54 }, { cpuPercent: 95 });
  check("a full runner is skipped", ready(null));
  await compare({ cpuPercent: 54 }, { memoryAvailableBytes: gib - 1 });
  check("a runner short of memory is skipped", ready(null));
  await compare({ cpuPercent: 54 }, {}, { busy: true });
  check("a runner that says busy is skipped", ready(null));
  assert.equal(readings.find((item) => item.reason === "busy")?.reportsBusy, true);
  await compare({ hostCpuSomePercent: 45 }, { cpuPercent: 60 });
  check("CPU pressure on the home counts as busy CPU", ready("east"));
  await compare({ cpuPercent: 20, quotaCpuPercent: 80 }, { cpuPercent: 50 });
  check("quota CPU on the home counts as busy CPU", ready("east"));

  await compare({ cpuPercent: 20 }, { cpuPercent: 20 });
  const starts: (string | null)[] = [];
  for (let turn = 0; turn < 8; turn += 1) {
    const placed = place();
    assert(placed.state === "ready");
    starts.push(placed.runOn);
    host.reserveTurn(placed.runOn);
  }
  assert.deepEqual(starts, ["east", "east", "east", null, "east", null, "east", null]);
  facts.push("several starts in a row spread out, the runner first");

  report("east");
  // The queue asks before the Team API runs, as at each start of the server.
  const booted = new SessionRunnerHost({ now: () => now, storePath: join(dir, "runners.json"), autoHomeServer: true });
  const request = { memberId: "owner", agentId: "agent", provider: "codex" as const, needsGitHub: false };
  assert.deepEqual(booted.autoPlacement({ ...request, homeOnly: false }), offline);
  assert.deepEqual(booted.autoPlacement({ ...request, homeOnly: true }), ready(null));
  now += 31_000;
  assert.deepEqual(booted.autoPlacement({ ...request, homeOnly: false }), ready(null));
  facts.push("a start waits for the trusted servers, and not for ever");
} finally {
  host.stop();
}

const output = resolve(import.meta.dirname, "../.openbot-build");
mkdirSync(output, { recursive: true });
writeFileSync(join(output, "session-runner-auto.json"), JSON.stringify({ passed: facts }, null, 2));
