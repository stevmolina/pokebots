// Replays the visits of one member through the real chat lists: the shared rule of the bot list and the
// phone (`chatListSections`) and the real grouping of the left workspace sidebar (`groupSidebarChats`).
// A chat that the member has open keeps its section and place. After the leave it is the first chat of
// Recent, and a settle of the host shows only when the idle time after the leave is over.
// Run: bun scripts/chat-visit-hold-e2e.ts
// Writes .openbot-build/chat-visit-hold-e2e/report.json.

import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { THREAD_SETTLE_IDLE_MS } from "@pokebots/contracts/ipc";
import {
  type ChatState,
  type ChatVisits,
  chatListSections,
  chatPlaceState,
  chatState,
  chatVisitsAfter,
} from "@pokebots/team-client/chat-state";
import {
  groupSidebarChats,
  type SidebarChatGroup,
  type SidebarChatSource,
  sidebarChatItem,
} from "@pokebots/ui/features/sidebar/sidebar-chat-sections";
import type {
  SidebarThreadActivity,
  SidebarThreadPreference,
} from "@pokebots/ui/features/sidebar/sidebar-thread-shelves";

const MINUTE = 60_000;
const start = Date.parse("2026-12-21T09:00:00.000Z");
const at = (minutes: number) => start + minutes * MINUTE;

/** The sections of the shared list, by the sidebar group that shows the same chats. */
type Section = "working" | "done" | "recent" | "settled";
const SIDEBAR_GROUPS = ["needsYou", "working", "doneUnread", "recent", "snoozed", "settled"] as const;
const sidebarSection: Record<SidebarChatGroup, Section | "snoozed"> = {
  needsYou: "working",
  working: "working",
  doneUnread: "done",
  recent: "recent",
  snoozed: "snoozed",
  settled: "settled",
};

/** The key of a chat as the sidebar makes it: the server, the agent and the thread. */
const chatKey = (serverId: string, agentId: string, threadId: string) => JSON.stringify([serverId, agentId, threadId]);

const done = (minutes: number, unread: boolean): SidebarThreadActivity => ({
  phase: "done",
  eventAt: at(minutes),
  unread,
});

/** One bot with five chats on a host that decides the settles (`thread-settlement-v1`). */
function botChats(): Map<string, SidebarChatSource> {
  const chats: [string, SidebarThreadActivity, SidebarThreadPreference][] = [
    ["main", done(-5, true), {}],
    ["report", done(-3, true), {}],
    ["notes", done(-20, false), {}],
    ["old", done(-120, false), { settledAt: at(-60), settledBy: "idle" }],
    ["draft", done(-200, false), {}],
  ];
  return new Map(
    chats.map(([thread, activity, preference]) => {
      const key = chatKey("server-1", "agent-1", thread);
      return [key, { key, activity, preference: { serverDecides: true, ...preference } }];
    }),
  );
}

interface Place {
  section: Section | "snoozed" | undefined;
  index: number;
  /** The state for the marks of the row: `doneUnread` shows the unread mark. */
  mark: ChatState | undefined;
}

/** One member on one device: the chats, the open chat and the visits, as the sidebar keeps them. */
class Member {
  visits: ChatVisits = new Map();
  open: string | undefined;
  constructor(readonly chats: Map<string, SidebarChatSource>) {}

  /** What the sidebar memo does when the open chat or its state changes. */
  sync(now: number) {
    const source = this.open ? this.chats.get(this.open) : undefined;
    const item = source && sidebarChatItem(source);
    this.visits = chatVisitsAfter(
      this.visits,
      item && { key: item.key, state: chatPlaceState(item, this.visits.get(item.key), now) },
      now,
    );
  }

  openChat(key: string | undefined, now: number) {
    this.open = key;
    this.sync(now);
  }

  change(
    key: string,
    patch: { activity?: Partial<SidebarThreadActivity>; preference?: SidebarThreadPreference },
    now: number,
  ) {
    const source = this.chats.get(key);
    assert.ok(source, `chat ${key} exists`);
    this.chats.set(key, {
      ...source,
      activity: { ...source.activity, ...patch.activity },
      preference: { ...source.preference, ...patch.preference },
    });
    this.sync(now);
  }

  /** The place of a chat in the shared list. */
  shared(key: string, now: number): Place {
    const sections = chatListSections([...this.chats.values()].map(sidebarChatItem), now, this.visits);
    for (const section of ["working", "done", "recent", "settled"] as const) {
      const index = sections[section].findIndex((row) => row.chat.key === key);
      if (index >= 0) return { section, index, mark: sections[section][index]?.state };
    }
    return { section: undefined, index: -1, mark: undefined };
  }

  /** The place of a chat in the left workspace sidebar. */
  sidebar(key: string, now: number): Place {
    const groups = groupSidebarChats([...this.chats.values()], now, this.visits);
    for (const group of SIDEBAR_GROUPS) {
      const index = groups[group].findIndex((row) => row.key === key);
      if (index < 0) continue;
      // As the row does: the state of the visited chat gives the marks.
      const item = groups[group][index];
      return { section: sidebarSection[group], index, mark: item && chatState(item) };
    }
    return { section: undefined, index: -1, mark: undefined };
  }

  /** The place in both lists. The two lists must agree on the section. */
  place(key: string, now: number): { shared: Place; sidebar: Place } {
    const shared = this.shared(key, now);
    const sidebar = this.sidebar(key, now);
    assert.equal(sidebar.section, shared.section, `${key}: the sidebar and the shared list agree`);
    return { shared, sidebar };
  }
}

const report = new Map<string, unknown>();
const MAIN = chatKey("server-1", "agent-1", "main");
const OLD = chatKey("server-1", "agent-1", "old");
const NOTES = chatKey("server-1", "agent-1", "notes");

// 1. A Done chat that the member opens and reads keeps its section and index, without the unread mark.
const member = new Member(botChats());
let now = at(0);
const before = member.place(MAIN, now);
assert.equal(before.shared.section, "done");
assert.equal(before.shared.mark, "doneUnread");
member.openChat(MAIN, now);
now = at(1);
member.change(MAIN, { activity: { unread: false } }, now);
const read = member.place(MAIN, now);
report.set("read", read);
assert.equal(read.shared.section, "done", "1: a read Done chat stays in Done while open");
assert.equal(read.shared.index, before.shared.index, "1: same index in the shared list");
assert.equal(read.sidebar.index, before.sidebar.index, "1: same index in the sidebar");
assert.equal(read.shared.mark, "quiet", "1: no unread mark in the shared list");
assert.equal(read.sidebar.mark, "quiet", "1: no unread mark in the sidebar");

// 2. The host settles it while it is open: it does not go to Settled.
now = at(31);
member.change(MAIN, { preference: { settledAt: at(31), settledBy: "idle" } }, now);
const hostSettled = member.place(MAIN, now);
report.set("hostSettledWhileOpen", hostSettled);
assert.notEqual(hostSettled.shared.section, "settled", "2: a host settle does not show while open");
assert.equal(hostSettled.shared.section, "done", "2: it stays in Done");

// 3. A settle by the member while it is open shows at once (on a copy, so the replay goes on).
{
  const copy = new Member(new Map(member.chats));
  copy.visits = member.visits;
  copy.open = member.open;
  copy.change(MAIN, { preference: { settledAt: at(32), settledBy: "user" } }, at(32));
  const own = copy.place(MAIN, at(32));
  report.set("memberSettledWhileOpen", own);
  assert.equal(own.shared.section, "settled", "3: the member's own settle shows at once");
}

// 4. The member leaves at L (opens another chat): the chat is the first row of Recent, with no mark.
const leave = at(40);
member.openChat(NOTES, leave);
const left = member.place(MAIN, leave);
report.set("afterLeave", left);
assert.equal(left.shared.section, "recent", "4: after the leave the chat is in Recent");
assert.equal(left.shared.index, 0, "4: the first row of Recent in the shared list");
assert.equal(left.sidebar.index, 0, "4: the first row of Recent in the sidebar");
assert.equal(left.shared.mark, "quiet", "4: no unread mark");

// 5. The host settle shows only when the idle time after the leave is over.
const early = member.place(MAIN, leave + THREAD_SETTLE_IDLE_MS - MINUTE);
const late = member.place(MAIN, leave + THREAD_SETTLE_IDLE_MS + MINUTE);
report.set("holdEnd", { early, late });
assert.notEqual(early.shared.section, "settled", "5: not settled 1 minute before the end of the hold");
assert.equal(late.shared.section, "settled", "5: settled 1 minute after the end of the hold");

// 6. A chat opened from Settled stays in Settled while open and after the leave.
now = at(50);
assert.equal(member.place(OLD, now).shared.section, "settled");
member.openChat(OLD, now);
const openSettled = member.place(OLD, now);
member.openChat(NOTES, at(51));
const leftSettled = member.place(OLD, at(51));
report.set("settledVisit", { open: openSettled, left: leftSettled });
assert.equal(openSettled.shared.section, "settled", "6: a Settled chat stays in Settled while open");
assert.equal(leftSettled.shared.section, "settled", "6: and after the leave");

// 7. New work on a visited chat puts it in Working.
now = at(60);
member.change(MAIN, { activity: { phase: "working", eventAt: now, workId: "turn-2" } }, now);
const working = member.place(MAIN, now);
report.set("newWork", working);
assert.equal(working.shared.section, "working", "7: new work puts a visited chat in Working");

// The visit key holds the server and the agent: the main chat of the same agent id on another server
// does not get the hold of this one.
{
  const other = chatKey("server-2", "agent-1", "main");
  const chats = botChats();
  chats.set(other, { key: other, activity: done(-4, true), preference: { serverDecides: true } });
  const two = new Member(chats);
  two.openChat(MAIN, at(0));
  two.change(other, { activity: { unread: false } }, at(1));
  assert.equal(two.place(other, at(1)).shared.section, "recent", "keys: a read on another server is not held");
}

const output = resolve(import.meta.dirname, "../.openbot-build/chat-visit-hold-e2e");
await mkdir(output, { recursive: true });
await writeFile(
  join(output, "report.json"),
  `${JSON.stringify({ passed: true, ...Object.fromEntries(report) }, null, 2)}\n`,
);
process.stdout.write(`Passed. After leave: ${JSON.stringify(report.get("afterLeave"))}\n`);
