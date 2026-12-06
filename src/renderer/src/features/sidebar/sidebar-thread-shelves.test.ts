import {
  type SidebarThreadActivity,
  type SidebarThreadPreference,
  sidebarShelfOrder,
  sidebarShelfSortTime,
  sidebarThreadShelf,
  threadSnoozeUntil,
} from "@pokebots/ui/features/sidebar/sidebar-thread-shelves";
import { describe, expect, it } from "vitest";

const now = Date.parse("2026-12-06T03:00:00Z");
const day = 24 * 60 * 60 * 1000;

function activity(phase: SidebarThreadActivity["phase"], eventAt = now - 1000, unread = false): SidebarThreadActivity {
  return { phase, eventAt, unread };
}

describe("Active thread shelves", () => {
  it("keeps shelves in the same order and puts questions, failures and limits in Needs you", () => {
    expect(sidebarShelfOrder).toEqual(["pinned", "needs", "working", "done", "snoozed", "settled"]);
    for (const phase of ["waiting", "failed", "limited"] as const) {
      expect(sidebarThreadShelf(activity(phase), {}, now)).toBe("needs");
    }
    expect(sidebarThreadShelf(activity("working"), {}, now)).toBe("working");
    expect(sidebarThreadShelf(activity("waiting"), { pinned: true }, now)).toBe("pinned");
  });

  it("keeps a read reply in Done for three days and keeps old unread replies in Done", () => {
    expect(sidebarThreadShelf(activity("done", now - day, true), {}, now)).toBe("done");
    expect(sidebarThreadShelf(activity("done", now - day), {}, now)).toBe("done");
    expect(sidebarThreadShelf(activity("done", now - 3 * day), {}, now)).toBe("settled");
    expect(sidebarThreadShelf(activity("done", now - 4 * day, true), {}, now)).toBe("done");
  });

  it("settles immediately, reopens on new activity, and brings back an old thread when unsettled", () => {
    const settled = { settledAt: now - 500 };
    expect(sidebarThreadShelf(activity("done"), settled, now)).toBe("settled");
    expect(sidebarThreadShelf(activity("done", now), settled, now)).toBe("done");
    expect(sidebarThreadShelf(activity("working", now), settled, now)).toBe("working");
    expect(sidebarThreadShelf(activity("done", now - 4 * day), { reopenedAt: now }, now)).toBe("done");
  });

  it("wakes a snooze for a user send, a question, or a failure, but keeps a background completion snoozed", () => {
    const snoozed = { snoozed: { at: now - 500, until: now + day } };
    expect(sidebarThreadShelf(activity("done", now, true), snoozed, now)).toBe("snoozed");
    expect(sidebarThreadShelf({ ...activity("working"), userAt: now }, snoozed, now)).toBe("working");
    expect(sidebarThreadShelf(activity("waiting", now), snoozed, now)).toBe("needs");
    expect(sidebarThreadShelf(activity("failed", now), snoozed, now)).toBe("needs");
    expect(sidebarThreadShelf(activity("done", now), snoozed, now + day)).toBe("done");
  });

  it("sorts work by start time, snoozes by wake time, and the other shelves by the newest relevant event", () => {
    const a = { ...activity("working", now), startedAt: now - 10_000 };
    const b = { ...activity("working", now - 1000), startedAt: now - 5000 };
    const settle = { settledAt: now - 500 };
    const snoozeA: SidebarThreadPreference = { snoozed: { at: now, until: now + day } };
    const snoozeB: SidebarThreadPreference = { snoozed: { at: now, until: now + 2 * day } };
    expect(sidebarShelfSortTime("working", b, {})).toBeGreaterThan(sidebarShelfSortTime("working", a, {}));
    expect(sidebarShelfSortTime("snoozed", b, snoozeB)).toBeLessThan(sidebarShelfSortTime("snoozed", a, snoozeA));
    for (const shelf of ["needs", "done", "settled"] as const) {
      expect(sidebarShelfSortTime(shelf, a, {})).toBeGreaterThan(sidebarShelfSortTime(shelf, b, {}));
    }
    expect(sidebarShelfSortTime("settled", b, settle)).toBe(now - 500);
  });

  it("uses the local clock for morning presets, including next Monday when today is Monday", () => {
    const monday = new Date(2026, 11, 7, 17).getTime();
    expect(threadSnoozeUntil("hour", monday)).toBe(new Date(2026, 11, 7, 18).getTime());
    expect(threadSnoozeUntil("threeHours", monday)).toBe(new Date(2026, 11, 7, 20).getTime());
    expect(threadSnoozeUntil("tomorrow", monday)).toBe(new Date(2026, 11, 8, 9).getTime());
    expect(threadSnoozeUntil("monday", monday)).toBe(new Date(2026, 11, 14, 9).getTime());
  });
});
