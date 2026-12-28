import {
  type AgentTask,
  decideThreadSettlement,
  isIndefiniteSnooze,
  THREAD_SNOOZE_INDEFINITE_UNTIL,
  threadSnoozeUntil,
} from "@pokebots/contracts/ipc";
import type { AgentProfile } from "@pokebots/ui/data";
import {
  retainReconnectingThread,
  type SidebarThreadActivity,
  type SidebarThreadPreference,
  sidebarShelfOrder,
  sidebarStaleThreadPatch,
  sidebarThreadActivity,
  sidebarThreadSettlePatch,
  sidebarThreadShelf,
  sidebarThreadSnoozePatch,
  sidebarThreadUndoSettlePatch,
  sidebarThreadUnsettlePatch,
  sidebarThreadUnsnoozePatch,
} from "@pokebots/ui/features/sidebar/sidebar-thread-shelves";
import { describe, expect, it } from "vitest";
import { machineAgentActivity, mergeAllMachinesSidebar } from "../servers/all-machines-sidebar";

const now = Date.parse("2026-12-06T03:00:00Z");
const day = 24 * 60 * 60 * 1000;
const hour = 60 * 60 * 1000;

function activity(phase: SidebarThreadActivity["phase"], eventAt = now - 1000, unread = false): SidebarThreadActivity {
  return { phase, eventAt, unread };
}

describe("Active thread shelves", () => {
  it("keeps shelves in the same order and puts questions and limits in Needs you", () => {
    expect(sidebarShelfOrder).toEqual(["pinned", "needs", "working", "done", "snoozed", "settled"]);
    for (const phase of ["waiting", "limited"] as const) {
      expect(sidebarThreadShelf(activity(phase), {}, now)).toBe("needs");
    }
    expect(sidebarThreadShelf(activity("failed"), {}, now)).toBe("done");
    expect(sidebarThreadShelf(activity("failed", now, true), {}, now)).toBe("done");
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
    expect(sidebarThreadShelf(activity("failed", now), snoozed, now)).toBe("done");
    expect(sidebarThreadShelf(activity("done", now), snoozed, now + day)).toBe("done");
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
    for (const phase of ["waiting", "limited"] as const) {
      expect(sidebarThreadShelf(activity(phase, now), {}, now)).toBe("needs");
      expect(sidebarThreadShelf(activity(phase, now), { reopenedAt: now }, now)).toBe("needs");
      expect(sidebarThreadShelf({ ...activity(phase, now), startedAt: now }, {}, now)).toBe("needs");
    }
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
      expect(sidebarThreadShelf(activity(phase, now), snoozed, now)).toBe(phase === "failed" ? "done" : "needs");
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

  it("supports indefinite snooze until woken by the user or a needs-user event", () => {
    const indefinite = sidebarThreadSnoozePatch(activity("done", now - 2000), THREAD_SNOOZE_INDEFINITE_UNTIL, now);
    expect(indefinite.settledAt).toBeUndefined();
    expect(indefinite.snoozed?.until).toBe(THREAD_SNOOZE_INDEFINITE_UNTIL);
    expect(isIndefiniteSnooze(indefinite.snoozed?.until ?? 0)).toBe(true);
    // Still snoozed a year later.
    expect(sidebarThreadShelf(activity("done", now - 2000), indefinite, now + 365 * day)).toBe("snoozed");
    expect(
      sidebarStaleThreadPatch({ activity: activity("done", now - 2000), ...indefinite, now: now + 365 * day }),
    ).toBeUndefined();
    // Wakes on user message or needs-user event.
    expect(sidebarThreadShelf({ ...activity("done", now - 2000), userAt: now + 1 }, indefinite, now + 1)).toBe("done");
    expect(sidebarThreadShelf(activity("waiting", now + 1), indefinite, now + 1)).toBe("needs");
    expect(sidebarThreadUnsnoozePatch()).toEqual({ snoozed: undefined });
  });

  it("computes preset snooze times and keeps indefinite snooze open in host settlement decisions", () => {
    const morning = new Date(2026, 11, 6, 10, 0, 0, 0).getTime();
    expect(threadSnoozeUntil("hour", morning)).toBe(morning + hour);
    expect(threadSnoozeUntil("week", morning)).toBe(morning + 7 * day);
    expect(threadSnoozeUntil("indefinite", morning)).toBe(THREAD_SNOOZE_INDEFINITE_UNTIL);
    expect(new Date(threadSnoozeUntil("evening", morning)).getHours()).toBe(18);
    expect(new Date(threadSnoozeUntil("evening", morning)).getDate()).toBe(6);
    const lateEvening = new Date(2026, 11, 6, 19, 0, 0, 0).getTime();
    expect(new Date(threadSnoozeUntil("evening", lateEvening)).getDate()).toBe(7);
    expect(new Date(threadSnoozeUntil("tomorrow", morning)).getDate()).toBe(7);
    expect(new Date(threadSnoozeUntil("tomorrow", morning)).getHours()).toBe(8);

    const state = {
      agentId: "a1",
      threadId: "main",
      snoozed: { at: now, until: THREAD_SNOOZE_INDEFINITE_UNTIL },
      updatedAt: now,
    };
    const quiet = decideThreadSettlement({
      state,
      read: null,
      idleMs: null,
      facts: { agentId: "a1", threadId: "main", status: "completed", activityAt: now, userAt: now, completedAt: now },
      now: now + 365 * day,
    });
    expect(quiet).toEqual({ kind: "none", dueAt: null, needsMerge: false });

    const woken = decideThreadSettlement({
      state,
      read: null,
      idleMs: null,
      facts: {
        agentId: "a1",
        threadId: "main",
        status: "needs-user",
        activityAt: now + 1000,
        userAt: now,
        completedAt: null,
      },
      now: now + 1000,
    });
    expect(woken.kind).toBe("change");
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
