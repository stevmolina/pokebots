import type { AgentTask } from "@pokebots/contracts/ipc";
import type { AgentProfile } from "@pokebots/ui/data";
import {
  retainReconnectingThread,
  type SidebarThreadActivity,
  type SidebarThreadPreference,
  sidebarShelfOrder,
  sidebarShelfSortTime,
  sidebarThreadShelf,
  threadSnoozeUntil,
} from "@pokebots/ui/features/sidebar/sidebar-thread-shelves";
import { describe, expect, it } from "vitest";
import { machineAgentActivity, mergeAllMachinesSidebar } from "../servers/all-machines-sidebar";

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
