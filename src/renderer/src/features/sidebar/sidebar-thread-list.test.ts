import type { ThreadItem, ThreadStatus } from "@pokebots/ui/features/conversation/threads/thread-types";
import {
  sidebarBotRowClick,
  sidebarThreadList,
  sidebarThreadListMode,
  sidebarTreeSessions,
  THREAD_CARD_OPEN_DELAY,
  threadCardRows,
  threadIsLive,
} from "@pokebots/ui/features/sidebar/sidebar-thread-list";
import { describe, expect, it } from "vitest";

function status(kind: ThreadStatus["kind"]): ThreadStatus {
  return kind === "waiting" ? { kind: "waiting", reason: "approval" } : { kind };
}

function thread(id: string, kind: ThreadStatus["kind"], unread = 0): ThreadItem {
  return { id, kind: "side", title: id, updatedAt: "2026-11-24T12:00:00.000Z", status: status(kind), unread };
}

const ids = (threads: readonly ThreadItem[]) => threads.map((item) => item.id);

describe("threadIsLive", () => {
  it("counts work, waits and unread replies, not idle or failed threads", () => {
    expect(threadIsLive(thread("a", "working"))).toBe(true);
    expect(threadIsLive(thread("b", "queued"))).toBe(true);
    expect(threadIsLive(thread("c", "waiting"))).toBe(true);
    expect(threadIsLive(thread("d", "awaiting"))).toBe(true);
    expect(threadIsLive(thread("e", "idle", 2))).toBe(true);
    expect(threadIsLive(thread("f", "idle"))).toBe(false);
    expect(threadIsLive(thread("g", "failed"))).toBe(false);
  });
});

describe("sidebarThreadListMode", () => {
  it("stays closed by default even when live threads exist", () => {
    expect(sidebarThreadListMode([thread("a", "idle"), thread("b", "failed")], false)).toBe("closed");
    expect(sidebarThreadListMode([thread("a", "idle"), thread("b", "working")], false)).toBe("closed");
    expect(sidebarThreadListMode([thread("a", "waiting"), thread("b", "idle", 2)], false)).toBe("closed");
  });

  it("opens all threads only when explicitly expanded", () => {
    expect(sidebarThreadListMode([thread("a", "idle")], true)).toBe("all");
    expect(sidebarThreadListMode([thread("a", "working")], true)).toBe("all");
    expect(sidebarThreadListMode([], true)).toBe("all");
  });
});

describe("THREAD_CARD_OPEN_DELAY", () => {
  it("opens the hover preview card quickly", () => {
    expect(THREAD_CARD_OPEN_DELAY).toBe(250);
  });
});

describe("sidebarBotRowClick", () => {
  const click = (over: Partial<Parameters<typeof sidebarBotRowClick>[0]> = {}) =>
    sidebarBotRowClick({ hasLanes: true, hasThreads: true, threadsOpen: true, ...over });

  it("flips the sessions of a bot that shows them, and shows them again", () => {
    expect(click()).toEqual({ target: "agent", threads: "toggle" });
    expect(click({ threadsOpen: false })).toEqual({ target: "agent", threads: "toggle" });
    expect(click({ waitThreadId: "main" })).toEqual({ target: "agent", threads: "toggle" });
    expect(click({ hasLanes: false })).toEqual({ target: "agent", threads: "toggle" });
  });

  it("opens a waiting side thread and only shows its sessions", () => {
    expect(click({ waitThreadId: "side-1" })).toEqual({ target: "wait-thread", threads: "open" });
    expect(click({ waitThreadId: "side-1", threadsOpen: false })).toEqual({ target: "wait-thread", threads: "open" });
    expect(click({ waitThreadId: "side-1", hasLanes: false })).toEqual({ target: "agent", threads: "toggle" });
  });

  it("does nothing with the sessions of a bot that has none", () => {
    expect(click({ hasThreads: false })).toEqual({ target: "agent", threads: "keep" });
    expect(click({ hasThreads: false, waitThreadId: "side-1" })).toEqual({ target: "wait-thread", threads: "keep" });
  });

  it("flips again and again with no stuck state", () => {
    let open = true;
    const seen: boolean[] = [];
    for (let round = 0; round < 4; round += 1) {
      const plan = click({ threadsOpen: open });
      if (plan.threads === "toggle") open = !open;
      seen.push(open);
    }
    expect(seen).toEqual([false, true, false, true]);
  });
});

describe("sidebarTreeSessions", () => {
  const five = ["t5", "t1", "t4", "t2", "t3"].map((id, index) => ({
    ...thread(id, "idle"),
    updatedAt: `2026-11-2${9 - index}T12:00:00.000Z`,
  }));
  const two = five.slice(0, 2);

  it("shows no session of a hidden bot, for a bot with few and a bot with many", () => {
    expect(sidebarTreeSessions({ threads: two, open: false, showAll: false }).shown).toEqual([]);
    expect(sidebarTreeSessions({ threads: five, open: false, showAll: false }).shown).toEqual([]);
    expect(sidebarTreeSessions({ threads: five, open: false, showAll: true }).shown).toEqual([]);
  });

  it("shows the newest three of an open bot, and all after Show more", () => {
    const cut = sidebarTreeSessions({ threads: five, open: true, showAll: false });
    expect(ids(cut.shown)).toEqual(["t5", "t1", "t4"]);
    expect(cut.hidden).toBe(2);
    expect(cut.pill).toBe(true);
    const all = sidebarTreeSessions({ threads: five, open: true, showAll: true });
    expect(all.shown).toHaveLength(5);
    expect(all.pill).toBe(true);
  });

  it("shows all sessions of a bot with few, with no pill", () => {
    const list = sidebarTreeSessions({ threads: two, open: true, showAll: false });
    expect(list.shown).toHaveLength(2);
    expect(list.pill).toBe(false);
  });
});

describe("sidebarThreadList", () => {
  const threads = [
    thread("w1", "working"),
    thread("w2", "working"),
    thread("ask", "waiting"),
    thread("w3", "working"),
    thread("done", "idle", 1),
    thread("old1", "idle"),
    thread("bad", "failed"),
    thread("old2", "idle"),
  ];

  it("shows 3 live threads, the one that needs the user first, and counts the rest", () => {
    const list = sidebarThreadList({ threads, mode: "live", openId: undefined, showAll: false });
    expect(ids(list.shown)).toEqual(["ask", "w1", "w2"]);
    expect(list.hidden).toBe(2);
    expect(list.pill).toBe(true);
  });

  it("shows every live thread after Show more, and keeps a Show less pill", () => {
    const list = sidebarThreadList({ threads, mode: "live", openId: undefined, showAll: true });
    expect(ids(list.shown)).toEqual(["ask", "w1", "w2", "w3", "done"]);
    expect(list.hidden).toBe(0);
    expect(list.pill).toBe(true);
  });

  it("has no pill when the live threads fit", () => {
    const list = sidebarThreadList({
      threads: [thread("a", "working"), thread("b", "idle")],
      mode: "live",
      openId: undefined,
      showAll: false,
    });
    expect(ids(list.shown)).toEqual(["a"]);
    expect(list.pill).toBe(false);
  });

  it("keeps the open thread in a cut list", () => {
    const list = sidebarThreadList({ threads, mode: "live", openId: "done", showAll: false });
    expect(ids(list.shown)).toEqual(["ask", "w1", "done"]);
  });

  it("adds the latest other threads when the chevron opens the list", () => {
    const list = sidebarThreadList({ threads, mode: "all", openId: undefined, showAll: false });
    expect(ids(list.shown)).toEqual(["ask", "w1", "w2", "old1", "old2"]);
    expect(list.hidden).toBe(3);
  });

  it("shows nothing when closed", () => {
    expect(sidebarThreadList({ threads, mode: "closed", openId: undefined, showAll: false })).toEqual({
      shown: [],
      hidden: 0,
      pill: false,
    });
  });
});

describe("threadCardRows", () => {
  const rows = ["a", "b", "c", "d", "e", "f"].map((id) => thread(id, "idle"));
  const history = [...rows, { ...thread("old", "waiting"), title: "Budget review" }];
  it("keeps up to five in the supplied order", () => {
    expect(ids(threadCardRows(history, null))).toEqual(["a", "b", "c", "d", "e"]);
    expect(threadCardRows(rows.slice(0, 2), null)).toEqual(rows.slice(0, 2));
  });
  it("searches all titles and restores the list on clear", () => {
    expect(ids(threadCardRows(history, " BUDGET "))).toEqual(["old"]);
    expect(threadCardRows(history, "old")).toEqual([]);
    expect(threadCardRows(history, "")).toEqual(history);
  });
});
