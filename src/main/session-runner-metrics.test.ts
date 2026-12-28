// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import type { ResourceSample } from "./session-runner-metrics";
import { averageCpuPercent, runnerMaxThreads, SessionRunnerMetrics } from "./session-runner-metrics";

const GIB = 1_073_741_824;

function sample(at: number, cpuPercent: number | null, gib: number | null): ResourceSample {
  return {
    at,
    cpuPercent,
    memoryAvailableBytes: gib === null ? null : Math.round(gib * GIB),
    diskFreeBytes: 9_000_000_000,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("averageCpuPercent", () => {
  it("averages the trailing 3 minutes and skips missing readings", () => {
    const now = 1_000_000;
    const samples = [
      sample(now - 120_000, 10, 8),
      sample(now - 60_000, null, 8),
      sample(now - 30_000, 20, 8),
      sample(now - 300_000, 90, 8),
    ];
    expect(averageCpuPercent(samples, now)).toBe(15);
  });

  it("returns null with no usable reading", () => {
    const now = 1_000_000;
    expect(averageCpuPercent([], now)).toBe(null);
    expect(averageCpuPercent([sample(now - 10_000, null, 8)], now)).toBe(null);
    expect(averageCpuPercent([sample(now - 600_000, 50, 8)], now)).toBe(null);
  });
});

describe("SessionRunnerMetrics", () => {
  it("reports unknown load and no readiness before start", () => {
    const metrics = new SessionRunnerMetrics("/tmp/data");
    const snapshot = metrics.snapshot(0, 4);
    expect(snapshot.load).toEqual({
      cpuPercent: null,
      memoryAvailableBytes: null,
      diskFreeBytes: null,
      runningThreads: 0,
      maxThreads: 4,
    });
    expect(snapshot.readiness).toEqual({ claude: false, codex: false, github: false });
    expect(snapshot.busy).toBe(false);
  });

  it("has no thread limit unless the owner sets one", () => {
    const metrics = new SessionRunnerMetrics("/tmp/data");
    vi.stubEnv("POKEBOTS_RUNNER_MAX_THREADS", "");
    expect(metrics.snapshot(20, runnerMaxThreads()).busy).toBe(false);
    vi.stubEnv("POKEBOTS_RUNNER_MAX_THREADS", "4");
    expect(metrics.snapshot(3, runnerMaxThreads()).busy).toBe(false);
    expect(metrics.snapshot(4, runnerMaxThreads()).busy).toBe(true);
  });

  it("is busy under memory pressure, recovers with a margin and reports each change", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    let gib = 0.5;
    let changes = 0;
    const metrics = new SessionRunnerMetrics("/tmp/data", {
      now: () => Date.now(),
      readMachine: async () => ({
        cpuPercent: 10,
        memoryAvailableBytes: Math.round(gib * GIB),
        diskFreeBytes: 9_000_000_000,
      }),
      checkReadiness: async () => ({ claude: true, codex: false, github: true }),
      onBusyChanged: () => {
        changes += 1;
      },
    });
    metrics.start();
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(metrics.snapshot(0, 999).busy).toBe(true);
      expect(metrics.snapshot(0, 999).readiness).toEqual({ claude: true, codex: false, github: true });
      expect(changes).toBe(1);

      // Above the threshold, but inside the margin.
      gib = 1.1;
      await vi.advanceTimersByTimeAsync(30_000);
      expect(metrics.snapshot(0, 999).busy).toBe(true);
      expect(changes).toBe(1);

      gib = 8;
      await vi.advanceTimersByTimeAsync(30_000);
      expect(metrics.snapshot(0, 999).busy).toBe(false);
      expect(changes).toBe(2);
    } finally {
      metrics.stop();
    }
  });

  it("ignores a second start", async () => {
    vi.useFakeTimers();
    let reads = 0;
    const metrics = new SessionRunnerMetrics("/tmp/data", {
      now: () => Date.now(),
      readMachine: async () => {
        reads += 1;
        return { cpuPercent: 10, memoryAvailableBytes: 8 * GIB, diskFreeBytes: 9_000_000_000 };
      },
      checkReadiness: async () => ({ claude: false, codex: false, github: false }),
    });
    metrics.start();
    metrics.start();
    try {
      await vi.advanceTimersByTimeAsync(60_000);
      expect(reads).toBe(3);
    } finally {
      metrics.stop();
    }
  });
});
