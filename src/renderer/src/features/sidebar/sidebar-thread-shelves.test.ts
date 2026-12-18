import type { AgentTask } from "@pokebots/contracts/ipc";
import type { AgentProfile } from "@pokebots/ui/data";
import {
  retainReconnectingThread,
  type SidebarThreadActivity,
  type SidebarThreadPreference,
  sidebarLegacySnooze,
  sidebarSessionMark,
  sidebarShelfBotGroups,
  sidebarShelfGroupSessions,
  sidebarShelfOrder,
  sidebarShelfSortTime,
  sidebarStaleThreadPatch,
  sidebarThreadActivity,
  sidebarThreadPreference,
  sidebarThreadSettlePatch,
  sidebarThreadShelf,
  sidebarThreadShelfGroups,
  sidebarThreadSnoozePatch,
  sidebarThreadUndoSettlePatch,
  sidebarThreadUnsettlePatch,
  sidebarThreadWakePatch,
  threadSnoozeUntil,
} from "@pokebots/ui/features/sidebar/sidebar-thread-shelves";
import { describe, expect, it } from "vitest";
import { machineAgentActivity, mergeAllMachinesSidebar } from "../servers/all-machines-sidebar";

const now = Date.parse("2026-12-06T03:00:00Z");
const day = 24 * 60 * 60 * 1000;
const hour = 60 * 60 * 1000;

function activity(phase: SidebarThreadActivity["phase"], eventAt = now - 1000, unread = false): SidebarThreadActivity {
  return { phase, eventAt, unread };
}

function row(key: string, thread: SidebarThreadActivity, preference: SidebarThreadPreference = {}) {
  return { key, activity: thread, preference };
}

const shelvesOf = (
  rows: readonly { key: string; activity: SidebarThreadActivity; preference: SidebarThreadPreference }[],
) =>
  Object.fromEntries(
    sidebarThreadShelfGroups(rows, now).map((group) => [group.shelf, group.rows.map((item) => item.key)]),
  );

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

  it("sorts work by the latest activity, snoozes by wake time, and the other shelves by the newest relevant event", () => {
    const a = { ...activity("working", now), startedAt: now - 10_000 };
    const b = { ...activity("working", now - 1000), startedAt: now - 5000 };
    const settle = { settledAt: now - 500 };
    const snoozeA: SidebarThreadPreference = { snoozed: { at: now, until: now + day } };
    const snoozeB: SidebarThreadPreference = { snoozed: { at: now, until: now + 2 * day } };
    expect(sidebarShelfSortTime("working", a, {})).toBeGreaterThan(sidebarShelfSortTime("working", b, {}));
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

  it("wakes a snooze on the next Monday when today is Sunday", () => {
    const sunday = new Date(2026, 11, 6, 22).getTime();
    expect(threadSnoozeUntil("monday", sunday)).toBe(new Date(2026, 11, 7, 9).getTime());
    expect(threadSnoozeUntil("tomorrow", sunday)).toBe(new Date(2026, 11, 7, 9).getTime());
  });
});

describe("A session moves through the shelves", () => {
  it("goes to Working when it starts, to Done when its turn ends, and to Settled after three idle days", () => {
    let shown = sidebarThreadActivity(activity("idle", now - day), undefined, now);
    expect(sidebarThreadShelf(shown, {}, now)).toBe("settled");

    shown = sidebarThreadActivity({ ...activity("working", now - day), startedAt: now }, shown, now);
    expect(sidebarThreadShelf(shown, {}, now)).toBe("working");

    // The turn ends: the host still reports the old event time, and this client counts the change as an event.
    shown = sidebarThreadActivity(activity("done", now - day), shown, now);
    expect(shown.eventAt).toBe(now);
    expect(sidebarThreadShelf(shown, {}, now)).toBe("done");

    expect(sidebarThreadShelf(shown, {}, now + 72 * hour)).toBe("settled");
    expect(sidebarThreadShelf(shown, {}, now + 72 * hour - 1)).toBe("done");
  });

  it("keeps a session that needs the user out of Working and Done", () => {
    for (const phase of ["waiting", "failed", "limited"] as const) {
      expect(sidebarThreadShelf(activity(phase, now), {}, now)).toBe("needs");
      expect(sidebarThreadShelf(activity(phase, now), { reopenedAt: now }, now)).toBe("needs");
      expect(sidebarThreadShelf({ ...activity(phase, now), startedAt: now }, {}, now)).toBe("needs");
    }
  });

  it("lets a pin win over a question, a snooze and a settle", () => {
    const pinned = { pinned: true, settledAt: now, snoozed: { at: now, until: now + day } };
    for (const phase of ["waiting", "failed", "limited", "working", "done", "idle"] as const) {
      expect(sidebarThreadShelf(activity(phase, now), pinned, now)).toBe("pinned");
    }
    expect(shelvesOf([row("a", activity("waiting", now), pinned)])).toMatchObject({ pinned: ["a"] });
  });
});

describe("Settle and Unsettle", () => {
  const settledAt = now - 1000;

  it("brings a settled session back for a new event, a new user message or a new turn", () => {
    expect(sidebarThreadShelf(activity("done", now - 2000), { settledAt }, now)).toBe("settled");
    expect(sidebarThreadShelf(activity("done", now), { settledAt }, now)).toBe("done");
    expect(sidebarThreadShelf({ ...activity("done", now - 2000), userAt: now }, { settledAt }, now)).toBe("done");
    expect(sidebarThreadShelf({ ...activity("done", now - 2000), startedAt: now }, { settledAt }, now)).toBe("done");
    expect(sidebarThreadShelf(activity("waiting", now), { settledAt }, now)).toBe("needs");
  });

  it("clears the settle that the activity left behind, and keeps the one that still holds", () => {
    expect(sidebarStaleThreadPatch({ activity: activity("done", now), settledAt, now })).toEqual({
      settledAt: undefined,
    });
    expect(sidebarStaleThreadPatch({ activity: activity("done", now - 2000), settledAt, now })).toBeUndefined();
    expect(sidebarStaleThreadPatch({ activity: activity("done", now), now })).toBeUndefined();
  });

  it("keeps an unsettled session in Done while it is recent, then lets it settle again", () => {
    const reopened = { reopenedAt: now };
    expect(sidebarThreadShelf(activity("done", now - 4 * day), reopened, now)).toBe("done");
    expect(sidebarThreadShelf(activity("idle", now - 4 * day), reopened, now)).toBe("done");
    expect(sidebarThreadShelf(activity("done", now - 4 * day), reopened, now + 72 * hour)).toBe("settled");
  });

  it("flips between Settled and Done as the user settles and unsettles the same session", () => {
    const session = activity("done", now - 2000);
    let preference: SidebarThreadPreference = {};
    const expectShelf = (shelf: string) => expect(sidebarThreadShelf(session, preference, now)).toBe(shelf);

    for (let round = 0; round < 3; round += 1) {
      preference = { ...preference, ...sidebarThreadSettlePatch(session, now) };
      expectShelf("settled");
      expect(sidebarStaleThreadPatch({ activity: session, ...preference, now })).toBeUndefined();

      preference = { ...preference, ...sidebarThreadUnsettlePatch(now) };
      expectShelf("done");
      expect(sidebarStaleThreadPatch({ activity: session, ...preference, now })).toBeUndefined();
    }
  });

  it("settles a session whose host clock runs ahead of this one", () => {
    // The host stamped its last event a minute into this client's future.
    const session = activity("done", now + 60_000);
    const patch = sidebarThreadSettlePatch(session, now);
    expect(patch.settledAt).toBe(now + 60_000);
    expect(sidebarThreadShelf(session, patch, now)).toBe("settled");
    expect(sidebarStaleThreadPatch({ activity: session, ...patch, now })).toBeUndefined();
  });

  it("settles a session that works, and brings it back when the turn goes on", () => {
    const working = { ...activity("working", now - 2000), startedAt: now - 2000 };
    const patch = sidebarThreadSettlePatch(working, now);
    expect(sidebarThreadShelf(working, patch, now)).toBe("settled");
    const later = { ...working, eventAt: now + 1 };
    expect(sidebarThreadShelf(later, patch, now)).toBe("working");
    expect(sidebarStaleThreadPatch({ activity: later, ...patch, now })).toEqual({ settledAt: undefined });
  });

  it("undoes a bulk settle back to the prior state without overwriting a pin added afterward", () => {
    const recentSession = activity("done", now - 2000);
    const reopenedSession = activity("done", now - 4 * day);
    const beforeRecent: SidebarThreadPreference = {};
    const beforeReopened: SidebarThreadPreference = { reopenedAt: now - 1000 };

    const settledRecent: SidebarThreadPreference = {
      ...beforeRecent,
      ...sidebarThreadSettlePatch(recentSession, now),
      pinned: true,
    };
    const settledReopened: SidebarThreadPreference = {
      ...beforeReopened,
      ...sidebarThreadSettlePatch(reopenedSession, now),
    };
    expect(sidebarThreadShelf(reopenedSession, settledReopened, now)).toBe("settled");

    const undoneRecent = { ...settledRecent, ...sidebarThreadUndoSettlePatch(beforeRecent) };
    const undoneReopened = { ...settledReopened, ...sidebarThreadUndoSettlePatch(beforeReopened) };
    expect(undoneRecent.pinned).toBe(true);
    expect(undoneRecent.settledAt).toBeUndefined();
    expect(sidebarThreadShelf(recentSession, { ...undoneRecent, pinned: false }, now)).toBe("done");
    expect(sidebarThreadShelf(reopenedSession, undoneReopened, now)).toBe("done");
  });
});

describe("Snooze and Wake", () => {
  const snoozed = { snoozed: { at: now - 1000, until: now + hour } };

  it("keeps a session snoozed until the time comes", () => {
    expect(sidebarThreadShelf(activity("done", now - 2000), snoozed, now)).toBe("snoozed");
    expect(sidebarThreadShelf(activity("done", now - 2000), snoozed, now + hour - 1)).toBe("snoozed");
    expect(sidebarThreadShelf(activity("done", now - 2000), snoozed, now + hour)).toBe("done");
    expect(sidebarStaleThreadPatch({ activity: activity("done", now - 2000), ...snoozed, now: now + hour })).toEqual({
      snoozed: undefined,
    });
  });

  it("wakes early for a new user message and for a question, a failure or a limit that is newer", () => {
    expect(sidebarThreadShelf({ ...activity("done", now - 2000), userAt: now }, snoozed, now)).toBe("done");
    for (const phase of ["waiting", "failed", "limited"] as const) {
      expect(sidebarThreadShelf(activity(phase, now), snoozed, now)).toBe("needs");
      expect(sidebarThreadShelf(activity(phase, now - 2000), snoozed, now)).toBe("snoozed");
      expect(sidebarStaleThreadPatch({ activity: activity(phase, now), ...snoozed, now })).toEqual({
        snoozed: undefined,
      });
    }
  });

  it("does not wake for a background event, an unread reply or a turn that is still running", () => {
    for (const phase of ["working", "done", "idle"] as const) {
      expect(sidebarThreadShelf(activity(phase, now), snoozed, now)).toBe("snoozed");
      expect(sidebarThreadShelf(activity(phase, now, true), snoozed, now)).toBe("snoozed");
      expect(sidebarStaleThreadPatch({ activity: activity(phase, now, true), ...snoozed, now })).toBeUndefined();
    }
  });

  it("puts a snoozed session back in its own shelf when it wakes", () => {
    expect(sidebarThreadShelf(activity("done", now - 2000), sidebarThreadWakePatch(), now)).toBe("done");
    expect(sidebarThreadShelf(activity("waiting", now - 2000), sidebarThreadWakePatch(), now)).toBe("needs");
  });

  it("snoozes a session whose host clock runs ahead of this one", () => {
    const session = { ...activity("done", now + 60_000), userAt: now + 60_000 };
    const patch = sidebarThreadSnoozePatch("hour", session, now);
    expect(patch.snoozed?.at).toBe(now + 60_000);
    expect(patch.snoozed?.until).toBe(now + 60_000 + hour);
    expect(sidebarThreadShelf(session, patch, now)).toBe("snoozed");
    expect(sidebarStaleThreadPatch({ activity: session, ...patch, now })).toBeUndefined();
  });

  it("snoozes a settled session, and the snooze ends the settle", () => {
    const patch = sidebarThreadSnoozePatch("threeHours", activity("done", now - 2000), now);
    expect(patch).toEqual({ settledAt: undefined, snoozed: { at: now, until: now + 3 * hour } });
    expect(sidebarThreadShelf(activity("done", now - 2000), patch, now)).toBe("snoozed");
  });

  it("flips between Snoozed and its own shelf as the user snoozes and wakes the same session", () => {
    const session = activity("done", now - 2000);
    let preference: SidebarThreadPreference = {};
    for (let round = 0; round < 3; round += 1) {
      preference = { ...preference, ...sidebarThreadSnoozePatch("hour", session, now) };
      expect(sidebarThreadShelf(session, preference, now)).toBe("snoozed");
      expect(sidebarStaleThreadPatch({ activity: session, ...preference, now })).toBeUndefined();
      preference = { ...preference, ...sidebarThreadWakePatch() };
      expect(sidebarThreadShelf(session, preference, now)).toBe("done");
    }
  });

  it("orders Done by the reopen time when it is later than the event", () => {
    const a = row("a", activity("done", now - 9000), { reopenedAt: now - 500 });
    const b = row("b", activity("done", now - 1000), { reopenedAt: now - 9000 });
    expect(sidebarShelfSortTime("done", a.activity, a.preference)).toBe(now - 500);
    expect(sidebarShelfSortTime("done", b.activity, b.preference)).toBe(now - 1000);
    const groups = sidebarThreadShelfGroups([b, a], now);
    expect(groups.find((group) => group.shelf === "done")?.rows.map((item) => item.key)).toEqual(["a", "b"]);
  });
});

describe("A legacy snooze of the main chat", () => {
  it("keeps the time this client first saw the marker, so a new user message wakes it", () => {
    const quiet = activity("done", now - 2000);
    const first = sidebarLegacySnooze(undefined, now + hour, quiet);
    expect(first).toEqual({ at: now - 2000, until: now + hour });

    const afterSend = { ...quiet, userAt: now };
    const held = sidebarLegacySnooze(first, now + hour, afterSend);
    expect(held).toEqual(first);
    const preference = sidebarThreadPreference({ stored: {}, activity: afterSend, legacySnooze: held });
    expect(sidebarThreadShelf(afterSend, preference, now)).toBe("done");
  });

  it("starts again when the marker names another time", () => {
    const quiet = activity("done", now - 2000);
    const first = sidebarLegacySnooze(undefined, now + hour, quiet);
    expect(sidebarLegacySnooze(first, now + day, quiet)).toEqual({ at: now - 2000, until: now + day });
  });

  it("lets the stored preference win over the legacy pin and snooze", () => {
    const session = activity("done", now - 2000);
    const legacySnooze = { at: now - 2000, until: now + hour };
    expect(sidebarThreadPreference({ stored: {}, activity: session, legacyPinned: true, legacySnooze })).toEqual({
      pinned: true,
      snoozed: legacySnooze,
    });
    expect(
      sidebarThreadPreference({
        stored: { pinned: false, snoozed: { at: now, until: now + day } },
        activity: session,
        legacyPinned: true,
        legacySnooze,
      }),
    ).toEqual({ pinned: false, snoozed: { at: now, until: now + day } });
  });
});

describe("The order inside each shelf", () => {
  const groups = (rows: Parameters<typeof sidebarThreadShelfGroups>[0]) =>
    Object.fromEntries(sidebarThreadShelfGroups(rows, now).map((group) => [group.shelf, group.rows.map((r) => r.key)]));

  it("lists the shelves in their order, also the empty ones", () => {
    expect(sidebarThreadShelfGroups([], now).map((group) => group.shelf)).toEqual([...sidebarShelfOrder]);
  });

  it("puts the session worked on most recently on top of Working", () => {
    const long = { ...activity("working", now - 1000), startedAt: now - 3 * hour };
    const fresh = { ...activity("working", now - 2 * hour), startedAt: now - 60_000 };
    // The long turn still writes: it is the one worked on most recently, so it comes first.
    expect(groups([row("fresh", fresh), row("long", long)])).toMatchObject({ working: ["long", "fresh"] });
    // A turn that starts now, before its first event, sorts by its start.
    const justStarted = { ...activity("working", now - 2 * hour), startedAt: now };
    expect(groups([row("long", long), row("just-started", justStarted)])).toMatchObject({
      working: ["just-started", "long"],
    });
  });

  it("puts the latest event first in Needs you, Done, Pinned and Settled", () => {
    const older = row("older", activity("done", now - 5000));
    const newer = row("newer", activity("done", now - 1000));
    expect(groups([older, newer])).toMatchObject({ done: ["newer", "older"] });
    expect(
      groups([
        { ...older, preference: { pinned: true } },
        { ...newer, preference: { pinned: true } },
      ]),
    ).toMatchObject({ pinned: ["newer", "older"] });
    const waiting = (key: string, eventAt: number) => row(key, activity("waiting", eventAt));
    expect(groups([waiting("older", now - 5000), waiting("newer", now - 1000)])).toMatchObject({
      needs: ["newer", "older"],
    });
    // Settled by the user: the later settle comes first, whatever the event time of each row.
    const settled = (key: string, settledAt: number) => row(key, activity("done", now - 9000), { settledAt });
    expect(groups([settled("a", now - 5000), settled("b", now - 1000)])).toMatchObject({ settled: ["b", "a"] });
    // Settled by three idle days: the later event comes first.
    const quiet = (key: string, eventAt: number) => row(key, activity("done", eventAt));
    expect(groups([quiet("older", now - 4 * day), quiet("newer", now - 3 * day - 1)])).toMatchObject({
      settled: ["newer", "older"],
    });
  });

  it("puts the session that wakes soonest first in Snoozed", () => {
    const snooze = (key: string, until: number) =>
      row(key, activity("done", now - 2000), { snoozed: { at: now, until } });
    expect(
      groups([snooze("later", now + day), snooze("soonest", now + hour), snooze("later-still", now + 2 * day)]),
    ).toMatchObject({ snoozed: ["soonest", "later", "later-still"] });
  });

  it("keeps sessions with the same time in the order of their keys", () => {
    const same = activity("done", now - 1000);
    expect(groups([row("b", same), row("a", same), row("c", same)])).toMatchObject({ done: ["a", "b", "c"] });
  });
});

describe("Rows stay where they are", () => {
  it("does not move a session when nothing about it changed", () => {
    const host = { ...activity("working", now - 5000), startedAt: now - 5000 };
    const first = sidebarThreadActivity(host, undefined, now);
    const again = sidebarThreadActivity(host, first, now + 60_000);
    expect(again).toEqual(first);
    expect(sidebarThreadShelf(again, {}, now + 60_000)).toBe("working");
  });

  it("keeps the order of the shelf when another session changes", () => {
    const rows = [
      row("a", activity("done", now - 3000)),
      row("b", activity("done", now - 2000)),
      row("c", activity("done", now - 1000)),
    ];
    const before = shelvesOf(rows);
    const after = shelvesOf([...rows, row("d", activity("working", now))]);
    expect(after.done).toEqual(before.done);
  });

  it("starts the clock of a session that works again, when the host names no work", () => {
    const first = sidebarThreadActivity(activity("working", now - hour), undefined, now - hour);
    expect(first.startedAt).toBe(now - hour);
    const done = sidebarThreadActivity(activity("done", now - hour), first, now - 30 * 60_000);
    expect(done.startedAt).toBeUndefined();
    // The same thread works again an hour later. Its turn starts now, not when it first worked.
    const again = sidebarThreadActivity(activity("working", now - hour), done, now);
    expect(again.startedAt).toBe(now);
    expect(sidebarShelfSortTime("working", again, {})).toBe(now);
  });

  it("keeps the start of a turn that goes on, and takes a new start for a new turn", () => {
    const first = sidebarThreadActivity(
      { ...activity("working", now - 5000), workId: "turn-1" },
      undefined,
      now - 5000,
    );
    expect(first.startedAt).toBe(now - 5000);
    const same = sidebarThreadActivity({ ...activity("working", now), workId: "turn-1" }, first, now);
    expect(same.startedAt).toBe(now - 5000);
    expect(same.eventAt).toBe(now);
    const next = sidebarThreadActivity({ ...activity("working", now), workId: "turn-2" }, same, now + 1000);
    expect(next.startedAt).toBe(now + 1000);
  });

  it("counts a change of phase or of work as an event, and never goes back in time", () => {
    const first = sidebarThreadActivity(activity("done", now - 5000), undefined, now - 5000);
    const working = sidebarThreadActivity(activity("working", now - 5000), first, now);
    expect(working.eventAt).toBe(now);
    const older = sidebarThreadActivity(activity("working", now - 9000), working, now + 1000);
    expect(older.eventAt).toBe(now);
  });
});

it("holds the displayed activity, unread mark and shelf clock until the server reconnects", () => {
  const previous = { activity: activity("working", now, true), title: "Review checklist", reconnectAt: undefined };
  const done = { activity: activity("done", now + 1), title: "Updated title", reconnectAt: undefined };
  const reconnecting = { ...done, activity: { ...done.activity, reconnecting: true } };
  const held = retainReconnectingThread(reconnecting, previous, now);
  expect(held.activity).toEqual({ ...previous.activity, reconnecting: true });
  expect(held.title).toBe(previous.title);
  expect(sidebarThreadShelf(held.activity, {}, held.reconnectAt ?? now)).toBe("working");

  const snoozed = { snoozed: { at: now, until: now + 10 } };
  const later = retainReconnectingThread(reconnecting, held, now + day);
  expect(sidebarThreadShelf(later.activity, snoozed, later.reconnectAt ?? now + day)).toBe("snoozed");

  const restored = retainReconnectingThread(done, later, now + day);
  expect(restored).toBe(done);
  expect(sidebarThreadShelf(restored.activity, snoozed, now + day)).toBe("done");
});

it("keeps a reconnecting session in its shelf and leaves its settle and snooze alone", () => {
  const previous = { activity: activity("working", now, true), title: "Review checklist", reconnectAt: undefined };
  const next = {
    activity: { ...activity("done", now + 1), reconnecting: true },
    title: "Review checklist",
    reconnectAt: undefined,
  };
  const held = retainReconnectingThread(next, previous, now);
  const rows = [{ key: "a", ...held, preference: { settledAt: now - 5000 } }];
  expect(sidebarThreadShelfGroups(rows, now + 4 * day)[2]).toMatchObject({ shelf: "working", rows: [{ key: "a" }] });
  expect(
    sidebarStaleThreadPatch({ activity: held.activity, settledAt: now - 5000, now: now + 4 * day }),
  ).toBeUndefined();
});

it("merges side threads from each machine even when agent and thread IDs match", () => {
  const agent = {
    id: "builder",
    name: "Builder",
    updatedAt: new Date(now).toISOString(),
    title: "",
    description: "",
    notifications: false,
    provider: "codex",
    model: "gpt-5.5",
    reasoningEffort: "low",
    threadId: null,
    avatarSeed: "builder",
    avatarHue: null,
    avatarUrl: null,
    time: "",
    preview: "",
  } satisfies AgentProfile;
  const task = {
    id: "thread",
    agentId: agent.id,
    threadId: "thread",
    origin: "user",
    title: "Review checklist",
    state: "running",
    outcome: null,
    hold: null,
    activeTurnId: "turn",
    progress: null,
    error: null,
    queuedMessages: [],
    createdAt: agent.updatedAt,
    updatedAt: agent.updatedAt,
    closedAt: null,
  } satisfies AgentTask;
  const machine = (serverId: string, tasks: AgentTask[], reconnecting = false) => ({
    serverId,
    agents: [agent],
    layout: null,
    reconnecting,
    ...machineAgentActivity({
      agents: [agent],
      activity: null,
      unreadReplies: {},
      lists: { snapshots: { builder: { agentId: agent.id, limit: 3, tasks } }, unread: { builder: { thread: 1 } } },
    }),
  });
  const sources = [
    machine("local", []),
    machine("personal", [task]),
    machine(
      "team",
      [
        { ...task, state: "idle", outcome: "completed" },
        { ...task, id: "closed", state: "closed" },
      ],
      true,
    ),
  ];
  const all = mergeAllMachinesSidebar({ sources, activeServerId: "local", filter: null });
  expect(all.sideThreads.get("builder")).toEqual([]);
  expect(all.sideThreads.get("machine:personal:builder")?.[0]?.activity.phase).toBe("working");
  expect(all.mainThreads.get("machine:personal:builder")?.phase).toBe("idle");
  expect(all.sideThreads.get("machine:team:builder")).toMatchObject([
    { id: "thread", activity: { phase: "done", unread: true } },
  ]);
  expect(all.agentServers.get("machine:team:builder")).toMatchObject({ reconnecting: true });
  const filtered = mergeAllMachinesSidebar({ sources, activeServerId: "local", filter: "team" });
  expect([...filtered.sideThreads.keys()]).toEqual(["machine:team:builder"]);
});

test("sidebarShelfBotGroups groups rows by bot and server while preserving first-seen and within-bot order", () => {
  const rows = [
    { serverId: "vps", agentId: "pokebot", id: "t1" },
    { serverId: "vps", agentId: "chief", id: "c1" },
    { serverId: "vps", agentId: "pokebot", id: "t2" },
    { serverId: "mac", agentId: "pokebot", id: "m1" },
    { serverId: "vps", agentId: "chief", id: "c2" },
  ];
  const groups = sidebarShelfBotGroups(rows);
  expect(groups.map((g) => g.rows.map((r) => `${r.serverId}:${r.agentId}:${r.id}`))).toEqual([
    ["vps:pokebot:t1", "vps:pokebot:t2"],
    ["vps:chief:c1", "vps:chief:c2"],
    ["mac:pokebot:m1"],
  ]);
});

test("sidebarShelfGroupSessions respects collapse, limit, active session retention, and showAll", () => {
  const rows = [
    { id: "s1", current: false },
    { id: "s2", current: false },
    { id: "s3", current: false },
    { id: "s4", current: true },
    { id: "s5", current: false },
  ];
  expect(sidebarShelfGroupSessions({ rows, open: false, showAll: false, limit: 3 })).toEqual({
    shown: [],
    hidden: 0,
    pill: false,
  });
  const limited = sidebarShelfGroupSessions({ rows, open: true, showAll: false, limit: 3 });
  expect(limited.shown.map((r) => r.id)).toEqual(["s1", "s2", "s4"]);
  expect(limited.hidden).toBe(2);
  expect(limited.pill).toBe(true);

  const expanded = sidebarShelfGroupSessions({ rows, open: true, showAll: true, limit: 3 });
  expect(expanded.shown.map((r) => r.id)).toEqual(["s1", "s2", "s3", "s4", "s5"]);
  expect(expanded.hidden).toBe(0);
  expect(expanded.pill).toBe(true);
});

describe("sidebarSessionMark", () => {
  it("gives each shelf session the quiet mark of its state, Done included", () => {
    expect(sidebarSessionMark({ phase: "working" })).toBe("working");
    expect(sidebarSessionMark({ phase: "waiting" })).toBe("waiting");
    expect(sidebarSessionMark({ phase: "limited" })).toBe("waiting");
    expect(sidebarSessionMark({ phase: "failed" })).toBe("failed");
    expect(sidebarSessionMark({ phase: "done" })).toBe("idle");
    expect(sidebarSessionMark({ phase: "idle" })).toBe("idle");
    expect(sidebarSessionMark({ phase: "working", reconnecting: true })).toBe("idle");
  });
});
