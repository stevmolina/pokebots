// Exercise the real host, pairing store, authorization and sampler with controlled machine readings.
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runnerSessionId, type SessionRunnerLoad } from "@pokebots/contracts/team-protocol/session-runner-v2";
import { SessionRunnerHost, type SessionRunnerState } from "../src/main/session-runner-host";

const gib = 1_073_741_824;
const load: SessionRunnerLoad = {
  cpuPercent: 20,
  memoryAvailableBytes: 8 * gib,
  diskFreeBytes: 40 * gib,
  runningThreads: 0,
  maxThreads: 4,
};
const dir = mkdtempSync(join(tmpdir(), "runner-auto-"));
// The host queues writes to its known-runner file. Clean up after they drain.
process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
let now = 1_000_000;
let homeName = "Personal server";
let homeReady = true;
let allowed = true;
let active = 0;
const host = new SessionRunnerHost({
  now: () => now,
  storePath: join(dir, "runners.json"),
  autoHomeServer: true,
  autoHomeName: () => homeName,
  autoHomeProviders: () => (homeReady ? ["codex"] : []),
  metricsDeps: {
    readMachine: async () => ({ ...load, cpuPercent: 50 }),
    checkReadiness: async () => ({ claude: false, codex: false, github: false }),
  },
});
const pairing = host.runnerPairing();
if (!pairing) throw new Error("Missing pairing store.");
const store = pairing.store;
const facts: string[] = [];
function check(label: string, expected: string | null | undefined): void {
  assert.equal(host.autoRunOn("owner", "agent", "codex"), expected, label);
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

try {
  const sampled = new Promise<void>((resolveSample) => host.onChanged(resolveSample));
  host.attach({ send: () => false, agentsOnlyFor: (memberId) => (allowed && memberId === "owner" ? ["agent"] : []) });
  host.setLocalActiveTurnCounter((runOn) => (runOn === "east" ? active : 0));
  await sampled;
  assert.equal(host.machines("owner", "agent")[0]?.name, "Personal server");
  check("solo stays home", null);
  homeReady = false;
  check("solo missing provider", undefined);
  homeReady = true;
  await pair("strict", "strict");
  await pair("desktop", "owner-server", "desktop");
  await pair("oVh-backup");
  check("strict, desktop and OVH are manual only", null);
  await pair("east");
  check("quieter trusted server", "east");
  assert.equal(host.autoRunOn("owner", "agent", "codex", false, true), undefined);
  report("east", { readiness: { claude: false, codex: true, github: true } });
  assert.equal(host.autoRunOn("owner", "agent", "codex", false, true), "east");
  facts.push("GitHub work waits for a machine with GitHub access");
  assert.equal(host.autoRunOn("owner", "agent", "claude"), undefined);
  assert.equal(host.autoRunOn("guest", "agent", "codex"), null);
  assert.equal(host.autoRunOn("owner", "unmanaged", "codex"), null);
  allowed = false;
  check("member lost access", null);
  allowed = true;
  active = 4;
  check("new active turns before the next heartbeat", null);
  active = 0;
  report("east", { load: { ...load, cpuPercent: 50 } });
  check("equal readings prefer home despite a failed CLI probe", null);
  homeReady = false;
  check("unavailable managed provider", "east");
  report("east", { providers: ["claude"] });
  check("provider missing", undefined);
  report("east", { readiness: { claude: true, codex: false, github: true } });
  check("provider signed out", undefined);
  report("east", { busy: true });
  check("busy", undefined);
  report("east", { available: false });
  check("offline", undefined);
  for (const [label, change] of Object.entries({
    full: { runningThreads: 4 },
    invalidCount: { runningThreads: -1 },
    invalidLimit: { maxThreads: 0 },
    missingCPU: { cpuPercent: null },
    missingMemory: { memoryAvailableBytes: null },
    missingDisk: { diskFreeBytes: null },
    saturatedCPU: { cpuPercent: 95 },
    lowMemory: { memoryAvailableBytes: gib - 1 },
    lowDisk: { diskFreeBytes: gib - 1 },
  })) {
    report("east", { load: { ...load, ...change } });
    check(label, undefined);
  }
  report("east");
  await pair("west");
  check("consistent server tie", "east");
  for (const [label, change] of Object.entries({
    higherCPU: { cpuPercent: 85 },
    lessMemory: { memoryAvailableBytes: 2 * gib },
    lessDisk: { diskFreeBytes: 2 * gib },
    activeChats: { runningThreads: 3 },
  })) {
    report("east", { load: { ...load, ...change } });
    check(label, "west");
  }
  await store.revokeRunner("west");
  check("revocation", "east");
  now += 121_000;
  host.touchRunner("east");
  homeName = "OVH";
  homeReady = true;
  check("poll does not renew load", undefined);
  report("east");
  check("fresh report, OVH home excluded", "east");
  homeName = "Personal server";
  check("stale home cannot trigger offload", undefined);
  host.detach();
  const sampledAgain = new Promise<void>((resolveSample) => host.onChanged(resolveSample));
  host.attach({ send: () => false, agentsOnlyFor: () => ["agent"] });
  await sampledAgain;
  check("home recovers", null);
} finally {
  host.stop();
}

const output = resolve(import.meta.dirname, "../.openbot-build");
mkdirSync(output, { recursive: true });
writeFileSync(join(output, "session-runner-auto.json"), JSON.stringify({ passed: facts }, null, 2));
