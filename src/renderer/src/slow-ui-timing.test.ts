import {
  evaluateSlowUiAction,
  formatSlowUiSummary,
  toSlowUiLogData,
  waitForNextPaint,
} from "@pokebots/team-client/slow-call-timing";
import { describe, expect, it } from "vitest";
import { connectionLogText, recordSlowWebDiagnostic } from "./features/web-client/connection-log";
import { markUiActionStart, reportSlowUiAction, takeUiActionStart } from "./renderer-timing";

describe("renderer click-to-paint slow-UI timing", () => {
  it("stays silent below the UI threshold and emits structured stage timings above it", () => {
    const fast = evaluateSlowUiAction({
      action: "open-agent",
      totalMs: 399,
      dataMs: 320,
      paintMs: 79,
    });
    expect(fast).toBeNull();

    const slow = evaluateSlowUiAction({
      action: "workspace-load",
      totalMs: 685.4,
      dataMs: 610,
      paintMs: 75.4,
      stagesMs: {
        statusMs: 120.2,
        modelsMs: 610,
        agentsMs: 185.5,
        readsMs: 210.1,
      },
    });
    expect(slow).toEqual({
      kind: "slow-ui",
      action: "workspace-load",
      totalMs: 685.4,
      dataMs: 610,
      paintMs: 75.4,
      stagesMs: {
        statusMs: 120.2,
        modelsMs: 610,
        agentsMs: 185.5,
        readsMs: 210.1,
      },
    });
    const summary = slow ? formatSlowUiSummary(slow) : "";
    expect(summary).toContain("action=workspace-load");
    expect(summary).toContain("modelsMs=610");
    expect(summary).toContain("paintMs=75.4");
    expect(slow ? toSlowUiLogData(slow) : null).toMatchObject({
      kind: "slow-ui",
      action: "workspace-load",
      totalMs: 685.4,
      paintMs: 75.4,
    });
  });

  it("measures next animation frame paint duration and short-circuits hidden pages", async () => {
    const hiddenPaint = await waitForNextPaint({ hidden: true });
    expect(hiddenPaint).toBe(0);

    const callbacks: Array<() => void> = [];
    const paintPromise = waitForNextPaint({
      hidden: false,
      schedule: (cb) => {
        callbacks.push(cb);
      },
    });
    expect(callbacks).toHaveLength(1);
    const frameCallback = callbacks[0];
    if (frameCallback) frameCallback();
    const paintMs = await paintPromise;
    expect(paintMs).toBeGreaterThanOrEqual(0);
  });

  it("tracks pending click starts without storing user IDs and appends sanitized web diagnostics", () => {
    const started = markUiActionStart("open-agent");
    expect(started).toBeGreaterThan(0);
    expect(takeUiActionStart("open-agent")).toBe(started);
    expect(takeUiActionStart("open-agent")).toBeNull();

    // Fast actions do not throw or emit warnings.
    reportSlowUiAction({ action: "switch-thread", totalMs: 42, dataMs: 30, paintMs: 12 });

    const slowReport = evaluateSlowUiAction({
      action: "open-agent",
      totalMs: 540,
      dataMs: 490,
      paintMs: 50,
    });
    if (!slowReport) throw new Error("Expected slow UI report.");
    recordSlowWebDiagnostic(`slow-ui ${formatSlowUiSummary(slowReport)}`);
    const text = connectionLogText();
    expect(text).toContain("Slow calls and actions:");
    expect(text).toContain("slow-ui action=open-agent totalMs=540 dataMs=490 paintMs=50");
  });
});
