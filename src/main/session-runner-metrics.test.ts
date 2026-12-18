// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import type { ResourceSample } from "./session-runner-metrics";
import { averageCpuPercent, isLowMemoryBusy, SessionRunnerMetrics } from "./session-runner-metrics";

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

describe("isLowMemoryBusy", () => {
  it("stays false on a short low-memory spell", () => {
    const now = 1_000_000;
    const samples = [0, 30, 60, 90, 120, 150, 180, 210].map((s) => sample(now - s * 1_000, null, 0.5));
    expect(isLowMemoryBusy(samples, now)).toBe(false);
  });

  it("turns true after 5 continuous low minutes", () => {
    const now = 1_000_000;
    const samples = [330, 300, 270, 240, 210, 180, 150, 120, 90, 60, 30, 0].map((s) =>
      sample(now - s * 1_000, null, 0.5),
    );
    expect(isLowMemoryBusy(samples, now)).toBe(true);
  });

  it("recovers on the first healthy reading", () => {
    const now = 1_000_000;
    const low = [330, 300, 270, 240, 210, 180, 150, 120, 90, 60, 30].map((s) => sample(now - s * 1_000, null, 0.5));
    expect(isLowMemoryBusy([...low, sample(now, null, 8)], now)).toBe(false);
  });

  it("stays false at 270 low seconds and true at 300", () => {
    const now = 1_000_000;
    const low270 = [270, 240, 210, 180, 150, 120, 90, 60, 30, 0].map((s) => sample(now - s * 1_000, null, 0.5));
    expect(isLowMemoryBusy(low270, now)).toBe(false);
    const low300 = [300, 270, 240, 210, 180, 150, 120, 90, 60, 30, 0].map((s) => sample(now - s * 1_000, null, 0.5));
    expect(isLowMemoryBusy(low300, now)).toBe(true);
  });

  it("stays false when a gap over 60 s breaks the spell", () => {
    const now = 1_000_000;
    const samples = [330, 300, 270, 120, 90, 60, 30, 0].map((s) => sample(now - s * 1_000, null, 0.5));
    expect(isLowMemoryBusy(samples, now)).toBe(false);
  });

  it("treats a missing reading as a break in the spell", () => {
    const now = 1_000_000;
    const samples = [330, 300, 270, 240, 210, 180, 150, 120, 90, 60, 30, 0].map((s) =>
      sample(now - s * 1_000, null, s === 120 ? null : 0.5),
    );
    expect(isLowMemoryBusy(samples, now)).toBe(false);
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

  it("marks busy at the thread limit", () => {
    const metrics = new SessionRunnerMetrics("/tmp/data");
    expect(metrics.snapshot(4, 4).busy).toBe(true);
    expect(metrics.snapshot(5, 4).busy).toBe(true);
  });

  it("marks busy after sustained low memory and recovers", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    let gib = 0.5;
    const metrics = new SessionRunnerMetrics("/tmp/data", {
      now: () => Date.now(),
      readMachine: async () => ({
        cpuPercent: 10,
        memoryAvailableBytes: Math.round(gib * GIB),
        diskFreeBytes: 9_000_000_000,
      }),
      checkReadiness: async () => ({ claude: true, codex: false, github: true }),
    });
    metrics.start();
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(metrics.snapshot(0, 4).busy).toBe(false);
      expect(metrics.snapshot(0, 4).readiness).toEqual({ claude: true, codex: false, github: true });

      await vi.advanceTimersByTimeAsync(330_000);
      const busy = metrics.snapshot(0, 4);
      expect(busy.busy).toBe(true);
      expect(busy.load.cpuPercent).toBe(10);
      expect(busy.load.memoryAvailableBytes).toBe(Math.round(0.5 * GIB));

      gib = 8;
      await vi.advanceTimersByTimeAsync(30_000);
      expect(metrics.snapshot(0, 4).busy).toBe(false);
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
