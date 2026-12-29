// Comparable host pressure and quota metrics for Auto: Docker quota vs native host.
// Run: bun scripts/session-runner-pressure-e2e.ts
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import {
  effectiveCpuPercent,
  MachineMetricsSampler,
  memoryUsedPercent,
  parseCpuQuotaCores,
  parsePressureAvg10,
} from "../src/main/machine-metrics";
import { isResourcePressured, runnerPressure, SessionRunnerMetrics } from "../src/main/session-runner-metrics";

const gib = 1_073_741_824;
const facts: string[] = [];
const check = (label: string, fn: () => void) => {
  fn();
  facts.push(label);
};

check("PSI parser reads some and full avg10", () => {
  const text = "some avg10=53.55 avg60=57.49 avg300=37.65 total=1\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n";
  assert.equal(parsePressureAvg10(text, "some"), 53.55);
  assert.equal(parsePressureAvg10(text, "full"), 0);
  assert.equal(parsePressureAvg10(null, "some"), null);
  assert.equal(parsePressureAvg10("garbage", "some"), null);
});

check("cpu.max quota parses to cores, native max stays unbounded", () => {
  assert.equal(parseCpuQuotaCores("150000 100000", null, 8), 1.5);
  assert.equal(parseCpuQuotaCores("max 100000", null, 8), null);
  assert.equal(parseCpuQuotaCores("max 100000", "0,2-4", 8), 4);
  assert.equal(parseCpuQuotaCores(null, null, 8), null);
  assert.equal(parseCpuQuotaCores("800000 100000", null, 8), 8);
});

check("effective CPU is the tighter of host and quota", () => {
  assert.equal(effectiveCpuPercent(20, 98), 98);
  assert.equal(effectiveCpuPercent(97, 10), 97);
  assert.equal(effectiveCpuPercent(42, null), 42);
  assert.equal(effectiveCpuPercent(null, null), null);
  assert.equal(memoryUsedPercent(2 * gib, 8 * gib), 75);
  assert.equal(memoryUsedPercent(null, 8 * gib), null);
});

const base = {
  cpuPercent: 20,
  memoryAvailableBytes: 8 * gib,
  diskFreeBytes: 40 * gib,
  runningThreads: 0,
  maxThreads: 999,
};

check("Docker quota saturation and native saturation are both pressure", () => {
  assert.equal(isResourcePressured({ ...base, cpuPercent: effectiveCpuPercent(20, 98), quotaCpuPercent: 98 }), true);
  assert.equal(isResourcePressured({ ...base, cpuPercent: 98 }), true);
  assert.equal(isResourcePressured({ ...base, cpuPercent: effectiveCpuPercent(20, 30), quotaCpuPercent: 30 }), false);
});

check("host PSI contention pressures Docker and native alike, missing PSI never does", () => {
  for (const extra of [{ hostCpuSomePercent: 70 }, { hostMemorySomePercent: 25 }, { cgroupCpuFullPercent: 30 }]) {
    assert.equal(isResourcePressured({ ...base, ...extra }), true, JSON.stringify(extra));
  }
  assert.equal(
    isResourcePressured({ ...base, hostCpuSomePercent: null, hostMemorySomePercent: null, cgroupCpuFullPercent: null }),
    false,
  );
  assert.equal(isResourcePressured(base), false);
});

check("pressure recovers only inside the hysteresis margin", () => {
  assert.equal(isResourcePressured({ ...base, hostCpuSomePercent: 56 }, 0, true), true);
  assert.equal(isResourcePressured({ ...base, hostCpuSomePercent: 50 }, 0, true), false);
});

check("runnerPressure ranks a contended Docker host above a calm native host", () => {
  const docker = runnerPressure({ ...base, hostCpuSomePercent: 45 });
  const native = runnerPressure({ ...base, hostCpuSomePercent: 5 });
  assert.ok(docker !== undefined && native !== undefined && docker > native);
  assert.equal(runnerPressure({ ...base, hostCpuSomePercent: 70 }), undefined);
});

async function busyWith(readMachine: () => Promise<Record<string, number | null>>): Promise<boolean> {
  const dir = mkdtempSync(join(tmpdir(), "pressure-"));
  const first = Promise.withResolvers<void>();
  const metrics = new SessionRunnerMetrics(dir, {
    onFirstSample: first.resolve,
    readMachine: async () => ({
      diskFreeBytes: 40 * gib,
      memoryAvailableBytes: 8 * gib,
      cpuPercent: 20,
      ...(await readMachine()),
    }),
    checkReadiness: async () => ({ claude: true, codex: true, github: true }),
  });
  metrics.start();
  try {
    await first.promise;
    const snapshot = metrics.snapshot(0, 999);
    assert.deepEqual(Object.keys(snapshot.load).sort(), [
      "cpuPercent",
      "diskFreeBytes",
      "maxThreads",
      "memoryAvailableBytes",
      "runningThreads",
    ]);
    return snapshot.busy;
  } finally {
    metrics.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}

assert.equal(await busyWith(async () => ({ quotaCpuPercent: 98, cgroupCpuFullPercent: 44 })), true);
facts.push("snapshot stays busy on quota pressure and keeps the released load shape");
assert.equal(await busyWith(async () => ({ hostCpuSomePercent: 72 })), true);
facts.push("snapshot stays busy on host PSI pressure");
assert.equal(await busyWith(async () => ({ hostCpuSomePercent: 4, quotaCpuPercent: 12 })), false);
facts.push("snapshot is free when host and quota are calm");

if (process.platform === "linux") {
  const dir = mkdtempSync(join(tmpdir(), "pressure-real-"));
  try {
    const sampler = new MachineMetricsSampler(dir);
    const metrics = await Effect.runPromise(sampler.read());
    const pressure = await Effect.runPromise(sampler.readPressure());
    assert.ok(metrics.cpuMillicores > 0);
    assert.equal(pressure.effectiveCpuPercent, metrics.cpuPercent);
    assert.equal(pressure.cpuMillicores, metrics.cpuMillicores);
    assert.equal(pressure.effectiveCpuPercent, effectiveCpuPercent(pressure.hostCpuPercent, pressure.quotaCpuPercent));
    for (const value of [pressure.hostCpuSomePercent, pressure.hostMemorySomePercent, pressure.memoryUsedPercent]) {
      assert.ok(value === null || (value >= 0 && value <= 100), `pressure range ${value}`);
    }
    facts.push(
      `real Linux sampler: effective=${pressure.effectiveCpuPercent} host=${pressure.hostCpuPercent} quota=${pressure.quotaCpuPercent} psiCpuSome=${pressure.hostCpuSomePercent} millicores=${pressure.cpuMillicores}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const output = resolve(import.meta.dirname, "../.openbot-build");
mkdirSync(output, { recursive: true });
writeFileSync(join(output, "session-runner-pressure.json"), JSON.stringify({ passed: facts }, null, 2));
